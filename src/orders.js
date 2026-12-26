import { randomBytes } from 'node:crypto';
import { db, tx } from './db.js';
import * as mp from './mp.js';

export class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (msg, s = 400) => { throw new HttpError(s, msg); };
const PIX_MINUTES = 31;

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

export async function createOrder(body, ip) {
  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  const customer = text(body.customer, 80), roblox = text(body.roblox, 20), email = text(body.email, 120), contact = text(body.contact, 60);
  const key = text(body.idemKey, 64);
  if (!/^[\w-]{16,64}$/.test(key)) fail('Pedido inválido. Recarregue a página.');
  const repeated = db.prepare('SELECT * FROM orders WHERE idem_key=?').get(key);
  if (repeated) return repeated;

  if (customer.length < 3) fail('Informe seu nome.');
  if (!/^(?!_)(?!.*_$)[A-Za-z0-9_]{3,20}$/.test(roblox)) fail('Usuário do Roblox inválido.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('E-mail inválido.');
  if (body.payment !== 'pix') fail('Forma de pagamento inválida.');
  if (!mp.pixReady()) fail('Pagamento PIX indisponível no momento. Fale com o suporte.', 503);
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
      .run(randomBytes(24).toString('base64url'), key, customer, roblox, email, contact, total, ip,
        new Date(now).toISOString(), new Date(now + PIX_MINUTES * 60000).toISOString()).lastInsertRowid);
    for (const l of lines) db.prepare('INSERT INTO order_items(order_id,product_id,name,price_cents,qty) VALUES(?,?,?,?,?)').run(oid, ...l);
    return oid;
  });

  try {
    const pay = await mp.createPix(getOrder(id));
    const d = pay.point_of_interaction?.transaction_data;
    if (!d?.qr_code) throw new Error('resposta sem QR Code');
    db.prepare('UPDATE orders SET mp_id=?, qr_code=?, qr_base64=? WHERE id=?').run(String(pay.id), d.qr_code, d.qr_code_base64 || '', id);
  } catch (e) {
    console.error('Falha ao criar PIX:', e.message);
    cancel(id, 'erro', 'Falha ao gerar o PIX');
    fail('Não foi possível gerar o PIX. Tente novamente.', 502);
  }
  return getOrder(id);
}

// Única porta de entrada para "pagamento aprovado": dados consultados direto no Mercado Pago.
export function applyPayment(pay) {
  tx(() => {
    const o = getOrder(Number(pay.external_reference));
    if (!o || String(pay.id) !== o.mp_id) return;
    if (pay.status === 'approved') {
      if (o.payment_status === 'aprovado' || o.payment_status === 'divergente') return;
      if (Math.round(pay.transaction_amount * 100) !== o.total_cents || (pay.currency_id && pay.currency_id !== 'BRL')) {
        db.prepare("UPDATE orders SET payment_status='divergente', note='Valor pago diferente do pedido. Verifique no Mercado Pago.' WHERE id=?").run(o.id);
        return;
      }
      let note = o.note;
      if (!o.reserved) { // pago depois de expirar/cancelar
        const items = itemsOf(o.id);
        const ok = items.every((i) => db.prepare('SELECT stock FROM products WHERE id=?').get(i.product_id).stock >= i.qty);
        if (ok) for (const i of items) db.prepare('UPDATE products SET stock=stock-? WHERE id=?').run(i.qty, i.product_id);
        note = ok ? 'Pago após o cancelamento; estoque reservado novamente.' : 'PAGO SEM ESTOQUE: combine a entrega ou faça o reembolso.';
        db.prepare('UPDATE orders SET reserved=? WHERE id=?').run(ok ? 1 : 0, o.id);
      }
      db.prepare("UPDATE orders SET status='pago', payment_status='aprovado', delivery_status='pendente', note=? WHERE id=?").run(note, o.id);
    } else if (['cancelled', 'rejected', 'refunded', 'charged_back'].includes(pay.status)) {
      const ps = ['refunded', 'charged_back'].includes(pay.status) ? 'estornado' : 'cancelado';
      if (o.status === 'entregue') { db.prepare('UPDATE orders SET payment_status=? WHERE id=?').run(ps, o.id); return; }
      if (o.status !== 'cancelado') release(o);
      db.prepare("UPDATE orders SET status='cancelado', payment_status=?, delivery_status='cancelada' WHERE id=?").run(ps, o.id);
    }
  });
}

const lastCheck = new Map();
export async function refresh(o, force = false) {
  if (!o?.mp_id || !mp.pixReady()) return;
  if (!force && Date.now() - (lastCheck.get(o.id) || 0) < 8000) return;
  lastCheck.set(o.id, Date.now());
  try { applyPayment(await mp.getPayment(o.mp_id)); } catch (e) { console.error('Consulta de pagamento:', e.message); }
}

// Expira pedidos não pagos e devolve o estoque (consultando o pagamento antes).
export async function sweep() {
  const late = db.prepare("SELECT * FROM orders WHERE status='aguardando_pagamento' AND expires_at<?").all(new Date().toISOString());
  for (const o of late) {
    if (o.mp_id) {
      try {
        applyPayment(await mp.getPayment(o.mp_id));
        if (getOrder(o.id).status !== 'aguardando_pagamento') continue;
        await mp.cancelPayment(o.mp_id);
      } catch (e) { console.error('Expiração adiada:', e.message); continue; }
    }
    cancel(o.id, 'expirado');
  }
}
