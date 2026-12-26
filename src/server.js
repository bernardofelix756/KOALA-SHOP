import http from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

try { process.loadEnvFile(); } catch {}
const { db, DATA_DIR } = await import('./db.js');
const O = await import('./orders.js');
const mp = await import('./mp.js');
const { HttpError } = O;
const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const PROD = (process.env.BASE_URL || '').startsWith('https://');
const fail = (msg, s = 400) => { throw new HttpError(s, msg); };

const password = process.env.ADMIN_PASSWORD || '';
const salt = randomBytes(16);
const passHash = password.length >= 10 ? scryptSync(password, salt, 64) : null;
if (!passHash) console.warn('AVISO: defina ADMIN_PASSWORD (mín. 10 caracteres). Painel desativado.');
if (!mp.pixReady()) console.warn('AVISO: MP_ACCESS_TOKEN não definido. Checkout PIX desativado.');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const SEC = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  ...(PROD && { 'Strict-Transport-Security': 'max-age=31536000' }),
};
const send = (res, status, data, headers = {}) => {
  res.writeHead(status, { ...SEC, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(data));
};
async function readJson(req, max = 20000) {
  if (!String(req.headers['content-type']).startsWith('application/json')) fail('Formato inválido.', 415);
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > max) fail('Conteúdo grande demais.', 413); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString() || '{}') ?? {}; } catch { fail('JSON inválido.'); }
}
const ipOf = (req) => (process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket.remoteAddress;
const hits = new Map();
function limit(key, max, ms) {
  const now = Date.now(), list = (hits.get(key) || []).filter((t) => now - t < ms);
  if (list.length >= max) fail('Muitas tentativas. Aguarde alguns minutos.', 429);
  list.push(now); hits.set(key, list);
}
const sha = (s) => createHash('sha256').update(s).digest('hex');
const cookie = (req) => /(?:^|;\s*)ks_admin=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
const isAdmin = (req) => !!cookie(req) && !!db.prepare('SELECT 1 FROM sessions WHERE hash=? AND expires>?').get(sha(cookie(req)), Date.now());
const sessionCookie = (v, age) => `ks_admin=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${PROD ? '; Secure' : ''}`;

const SETTINGS = ['whatsapp', 'discord', 'banner_title', 'banner_text'];
const settings = () => Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map((r) => [r.key, r.value]));
const categories = () => db.prepare('SELECT * FROM categories ORDER BY position,id').all();

function catalog() {
  // "Mais vendidos" usa apenas vendas pagas de verdade.
  const sold = Object.fromEntries(db.prepare("SELECT product_id id, SUM(qty) n FROM order_items JOIN orders ON orders.id=order_id WHERE payment_status='aprovado' AND status<>'cancelado' GROUP BY product_id").all().map((r) => [r.id, r.n]));
  const products = db.prepare('SELECT * FROM products WHERE active=1 AND deleted=0 AND price_cents IS NOT NULL ORDER BY id').all().map((p) => {
    const final = O.effectivePrice(p);
    return { id: p.id, category: p.category_id, name: p.name, description: p.description, image: p.image, stock: p.stock, featured: !!p.featured, price: final, oldPrice: final < p.price_cents ? p.price_cents : null, sold: sold[p.id] || 0 };
  });
  return { categories: categories(), products, settings: settings(), pix: mp.pixReady() };
}

const publicOrder = (o) => ({
  id: o.id, token: o.token, customer: o.customer, roblox: o.roblox, total: o.total_cents, status: o.status,
  payment: o.payment_status, delivery: o.delivery_status, createdAt: o.created_at, expiresAt: o.expires_at,
  qrCode: o.status === 'aguardando_pagamento' ? o.qr_code : null,
  qrImage: o.status === 'aguardando_pagamento' ? o.qr_base64 : null,
  items: O.itemsOf(o.id),
});

function productFields(b) {
  const cents = (v) => v === null || v === '' || v === undefined ? null : Number.isInteger(v) && v > 0 && v < 1e8 ? v : fail('Preço inválido.');
  const name = String(b.name || '').trim().slice(0, 80) || fail('Informe o nome.');
  if (!db.prepare('SELECT 1 FROM categories WHERE id=?').get(b.category_id ?? 0)) fail('Categoria inválida.');
  const image = String(b.image || '');
  if (image && !/^\/(img|uploads)\/[\w./-]+$/.test(image)) fail('Imagem inválida.');
  const until = b.promo_until ? new Date(b.promo_until) : null;
  if (until && isNaN(until)) fail('Data da promoção inválida.');
  const price = cents(b.price_cents), promo = cents(b.promo_cents);
  if (promo && (!price || promo >= price)) fail('O preço promocional deve ser menor que o preço.');
  return { category_id: b.category_id, name, description: String(b.description || '').slice(0, 600), image, price_cents: price, promo_cents: promo, promo_until: until?.toISOString() ?? null, featured: b.featured ? 1 : 0, active: b.active ? 1 : 0 };
}
const stockValue = (v) => Number.isInteger(v) && v >= 0 && v <= 1e6 ? v : fail('Estoque inválido.');

async function admin(req, res, path, method) {
  if (path === '/api/admin/login' && method === 'POST') {
    limit('login:' + ipOf(req), 5, 15 * 60000);
    const b = await readJson(req);
    if (!passHash) fail('Painel desativado: configure ADMIN_PASSWORD.', 503);
    const ok = timingSafeEqual(scryptSync(String(b.password || ''), salt, 64), passHash);
    if (!ok || b.user !== (process.env.ADMIN_USER || 'admin')) fail('Usuário ou senha incorretos.', 401);
    const token = randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES(?,?)').run(sha(token), Date.now() + 8 * 3600000);
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(token, 8 * 3600) });
  }
  if (!isAdmin(req)) fail('Faça login.', 401);
  const body = ['POST', 'PUT'].includes(method) ? await readJson(req, 3e6) : {};
  const [, what, rawId] = /^\/api\/admin\/(\w+)(?:\/(\d+))?$/.exec(path) || [];
  const id = rawId ? Number(rawId) : null;

  if (what === 'logout') { db.prepare('DELETE FROM sessions WHERE hash=?').run(sha(cookie(req))); return send(res, 200, {}, { 'Set-Cookie': sessionCookie('', 0) }); }
  if (what === 'data' && method === 'GET') return send(res, 200, {
    products: db.prepare('SELECT * FROM products WHERE deleted=0 ORDER BY category_id,id').all(),
    categories: categories(), settings: settings(), pix: mp.pixReady(),
    orders: db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 500').all().map((o) => ({ ...publicOrder(o), email: o.email, contact: o.contact, note: o.note, mpId: o.mp_id })),
  });
  if (what === 'products' && method === 'POST') {
    const f = { ...productFields(body), stock: stockValue(body.stock) };
    db.prepare(`INSERT INTO products(${Object.keys(f)}) VALUES(${Object.keys(f).map(() => '?')})`).run(...Object.values(f));
    return send(res, 201, {});
  }
  if (what === 'products' && method === 'PUT') {
    const f = productFields(body);
    if (body.stock !== undefined) f.stock = stockValue(body.stock); // só quando o admin alterou
    db.prepare(`UPDATE products SET ${Object.keys(f).map((k) => k + '=?')} WHERE id=?`).run(...Object.values(f), id);
    return send(res, 200, {});
  }
  if (what === 'products' && method === 'DELETE') { db.prepare('UPDATE products SET deleted=1, active=0 WHERE id=?').run(id); return send(res, 200, {}); }
  if (what === 'categories') {
    if (method === 'DELETE') {
      if (db.prepare('SELECT 1 FROM products WHERE category_id=?').get(id)) fail('Categoria com produtos (ou histórico) não pode ser excluída.');
      db.prepare('DELETE FROM categories WHERE id=?').run(id);
    } else {
      const name = String(body.name || '').trim().slice(0, 40) || fail('Informe o nome.');
      if (db.prepare('SELECT 1 FROM categories WHERE name=? AND id<>?').get(name, id ?? 0)) fail('Essa categoria já existe.');
      if (id) db.prepare('UPDATE categories SET name=? WHERE id=?').run(name, id);
      else db.prepare('INSERT INTO categories(name,position) VALUES(?,99)').run(name);
    }
    return send(res, 200, {});
  }
  if (what === 'settings' && method === 'PUT') {
    for (const k of SETTINGS) {
      const v = String(body[k] || '').trim().slice(0, 200);
      if (v && ['whatsapp', 'discord'].includes(k) && !/^https:\/\/(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|discord\.gg|discord\.com)\//.test(v)) fail('Use um link https do WhatsApp (wa.me) ou Discord.');
      db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);
    }
    return send(res, 200, {});
  }
  if (what === 'upload' && method === 'POST') {
    const buf = Buffer.from(String(body.data || '').split(',').pop(), 'base64');
    const ext = buf.subarray(0, 4).toString('hex') === '89504e47' ? 'png' : buf.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpg' : buf.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
    if (!ext || buf.length > 2e6) fail('Envie PNG, JPG ou WEBP de até 2 MB.');
    const name = `${randomBytes(12).toString('hex')}.${ext}`;
    await writeFile(join(DATA_DIR, 'uploads', name), buf);
    return send(res, 201, { url: '/uploads/' + name });
  }
  if (what === 'orders' && method === 'PUT') {
    let o = O.getOrder(id) || fail('Pedido não encontrado.', 404);
    if (body.action === 'verificar') await O.refresh(o, true);
    else if (body.action === 'processando' && o.status === 'pago') db.prepare("UPDATE orders SET status='processando', delivery_status='em andamento' WHERE id=?").run(id);
    else if (body.action === 'entregue' && ['pago', 'processando'].includes(o.status)) db.prepare("UPDATE orders SET status='entregue', delivery_status='entregue' WHERE id=?").run(id);
    else if (body.action === 'cancelado' && !['entregue', 'cancelado'].includes(o.status)) {
      if (o.status === 'aguardando_pagamento' && o.mp_id) {
        await O.refresh(o, true); o = O.getOrder(id);
        if (o.status !== 'aguardando_pagamento') fail('O status do pagamento mudou. Atualize a lista.', 409);
        await mp.cancelPayment(o.mp_id);
      }
      O.cancel(id, o.payment_status === 'pendente' ? 'cancelado' : o.payment_status,
        o.payment_status === 'aprovado' ? 'Cancelado após pagamento: faça o reembolso no Mercado Pago.' : '');
    } else fail('Mudança de status não permitida.', 409);
    return send(res, 200, {});
  }
  fail('Não encontrado.', 404);
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://x'), path = url.pathname, method = req.method;
  if (path === '/api/catalog' && method === 'GET') return send(res, 200, catalog());
  if (path === '/api/orders' && method === 'POST') {
    limit('order:' + ipOf(req), 10, 10 * 60000);
    return send(res, 201, publicOrder(await O.createOrder(await readJson(req), ipOf(req))));
  }
  const m = /^\/api\/orders\/([\w-]{32})$/.exec(path);
  if (m && method === 'GET') {
    const find = () => db.prepare('SELECT * FROM orders WHERE token=?').get(m[1]);
    const o = find() || fail('Pedido não encontrado.', 404);
    if (o.status === 'aguardando_pagamento') await O.refresh(o);
    return send(res, 200, publicOrder(find()));
  }
  if (path === '/api/webhook/mercadopago' && method === 'POST') {
    const dataId = url.searchParams.get('data.id');
    if (!dataId || !mp.validSignature(req.headers, dataId)) fail('Assinatura inválida.', 401);
    O.applyPayment(await mp.getPayment(dataId)); // erro aqui => o Mercado Pago reenvia
    return send(res, 200, {});
  }
  if (path.startsWith('/api/admin/')) return admin(req, res, path, method);
  if (path.startsWith('/api/') || !['GET', 'HEAD'].includes(method)) fail('Não encontrado.', 404);

  const uploads = path.startsWith('/uploads/');
  const rel = normalize(uploads ? path.slice(8) : path === '/' ? '/index.html' : path === '/admin' ? '/admin.html' : path);
  const file = join(uploads ? join(DATA_DIR, 'uploads') : PUBLIC, rel);
  const data = await readFile(file).catch(() => fail('Não encontrado.', 404));
  res.writeHead(200, { ...SEC, 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': /\.(png|jpg|webp)$/.test(file) ? 'public, max-age=86400' : 'no-cache' });
  res.end(method === 'HEAD' ? undefined : data);
}

export const server = http.createServer((req, res) => handle(req, res).catch((e) => {
  if (!(e instanceof HttpError)) console.error(e);
  if (!res.headersSent) send(res, e.status || 500, { error: e instanceof HttpError ? e.message : 'Erro interno.' });
}));
setInterval(() => O.sweep().catch(console.error), 60000).unref();
server.listen(Number(process.env.PORT ?? 3000), () => console.log('KOALA SHOP na porta ' + server.address().port));
