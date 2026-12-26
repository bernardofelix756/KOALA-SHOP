import { randomBytes } from 'node:crypto';
import { db, tx } from './db.js';
import * as pix from './pix.js';

export class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (msg, s = 400) => { throw new HttpError(s, msg); };
const PIX_MINUTES = 60;

export const effectivePrice = (p) =>
  p.promo_cents && p.promo_cents < p.price_cents && (!p.promo_until || p.promo_until > new Date().toISOString())
    ? p.promo_cents : p.price_cents;

export const getOrder = (id) => db.prepare('SELECT * FROM orders WHERE id=?').get(id);
export const itemsOf = (id) => db.prepare('SELECT product_id,name,price_cents,qty FROM order_items WHERE order_id=?').all(id);

function release(o) {
  if (!o.reserved) return;
  for (const i of itemsOf(o.id)) db.prepare('UPDATE products SET stock=stock+? WHERE id=?').run(i.qty, i.product_id);
  db.prepare('UPDATE orders SET reserved=0 WHERE id=?').run(o.id);
}

export function cancel(id, paymentStatus, note = '') {
  tx(() => {
    const o = getOrder(id);
    if (!o || o.status === 'cancelado' || o.status === 'entregue') return;
    release(o);
    db.prepare("UPDATE orders SET status='cancelado', payment_status=?, delivery_status='cancelada', note=? WHERE id=?")
      .run(paymentStatus ?? o.payment_status, note || o.note, id);
  });
}

export function createOrder(body, ip) {
  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  const customer = text(body.customer, 80), roblox = text(body.roblox, 20), contact = text(body.contact, 60);
  const key = text(body.idemKey, 64);
  if (!/^[\w-]{16,64}$/.test(key)) fail('Pedido inválido. Recarregue a página.');
  const repeated = db.prepare('SELECT * FROM orders WHERE idem_key=?').get(key);
  if (repeated) return repeated;

  if (customer.length < 3) fail('Informe seu nome.');
  if (!/^(?!_)(?!.*_$)[A-Za-z0-9_]{3,20}$/.test(roblox)) fail('Usuário do Roblox inválido.');
  if (body.payment !== 'pix') fail('Forma de pagamento inválida.');
  if (!pix.pixReady()) fail('Pagamento PIX indisponível no momento. Fale com o suporte.', 503);
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 50) fail('Carrinho vazio ou inválido.');
  if (db.prepare("SELECT COUNT(*) n FROM orders WHERE ip=? AND status='aguardando_pagamento'").get(ip).n >= 3)
    fail('Você já tem 3 pedidos aguardando pagamento. Pague ou aguarde expirar.', 429);

  const qtys = new Map();
  for (const i of body.items) {
    if (!Number.isInteger(i?.id) || !Number.isInteger(i?.qty) || i.qty < 1 || i.qty > 100) fail('Quantidade inválida.');
    qtys.set(i.id, (qtys.get(i.id) || 0) + i.qty);
  }

  // Preços e estoque vêm sempre do banco; a reserva é atômica.
  const id = tx(() => {
    let total = 0; const lines = [];
    for (const [pid, qty] of qtys) {
      const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1 AND deleted=0 AND price_cents IS NOT NULL').get(pid);
      if (!p) fail('Um produto do carrinho não está mais disponível.', 409);
      const r = db.prepare('UPDATE products SET stock=stock-? WHERE id=? AND stock>=?').run(qty, pid, qty);
      if (!r.changes) fail(`${p.name}: estoque insuficiente (disponível: ${p.stock}).`, 409);
      const price = effectivePrice(p); total += price * qty; lines.push([pid, p.name, price, qty]);
    }
    if (Number.isInteger(body.expectedTotal) && body.expectedTotal !== total) fail('Os preços mudaram. Revise o carrinho.', 409);
    const now = Date.now();
    const oid = Number(db.prepare('INSERT INTO orders(token,idem_key,customer,roblox,email,contact,total_cents,ip,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(randomBytes(24).toString('base64url'), key, customer, roblox, '', contact, total, ip,
        new Date(now).toISOString(), new Date(now + PIX_MINUTES * 60000).toISOString()).lastInsertRowid);
    for (const l of lines) db.prepare('INSERT INTO order_items(order_id,product_id,name,price_cents,qty) VALUES(?,?,?,?,?)').run(oid, ...l);
    return oid;
  });

  const p = pix.createPix(id, getOrder(id).total_cents);
  db.prepare('UPDATE orders SET qr_code=?, qr_base64=? WHERE id=?').run(p.code, p.image, id);
  return getOrder(id);
}

// O cliente avisa que pagou: o pedido para de expirar, mas NÃO é aprovado.
export function reportPaid(id) {
  db.prepare("UPDATE orders SET payment_status='em análise' WHERE id=? AND status='aguardando_pagamento'").run(id);
}

// Só o administrador, depois de conferir o extrato do banco.
export function confirmPayment(id) {
  tx(() => {
    const o = getOrder(id);
    const lateOk = o?.status === 'cancelado' && o.payment_status === 'expirado';
    if (!o || (o.status !== 'aguardando_pagamento' && !lateOk)) fail('Este pedido não pode ser confirmado.', 409);
    if (!o.reserved) {
      for (const i of itemsOf(id)) {
        const r = db.prepare('UPDATE products SET stock=stock-? WHERE id=? AND stock>=?').run(i.qty, i.product_id, i.qty);
        if (!r.changes) fail(`Sem estoque de ${i.name}. Ajuste o estoque ou devolva o dinheiro.`, 409);
      }
      db.prepare('UPDATE orders SET reserved=1 WHERE id=?').run(id);
    }
    db.prepare("UPDATE orders SET status='pago', payment_status='aprovado', delivery_status='pendente' WHERE id=?").run(id);
  });
}

// Expira pedidos sem aviso de pagamento e devolve o estoque.
export function sweep() {
  const late = db.prepare("SELECT id FROM orders WHERE status='aguardando_pagamento' AND payment_status='pendente' AND expires_at<?").all(new Date().toISOString());
  for (const o of late) cancel(o.id, 'expirado');
}
