// Testa o fluxo completo contra um Mercado Pago de mentira (só nos testes).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';

const payments = new Map(); let seq = 100;
const fake = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : {};
  let p;
  if (req.method === 'POST') {
    p = { id: ++seq, status: 'pending', currency_id: 'BRL', ...body, point_of_interaction: { transaction_data: { qr_code: 'TESTE', qr_code_base64: '' } } };
    payments.set(String(p.id), p);
  } else { p = payments.get(req.url.split('/').pop()); if (req.method === 'PUT') p.status = body.status; }
  res.end(JSON.stringify(p));
});
await new Promise((r) => fake.listen(0, r));
Object.assign(process.env, { DATA_DIR: mkdtempSync(join(tmpdir(), 'ks-')), PORT: '0', MP_ACCESS_TOKEN: 't', MP_WEBHOOK_SECRET: 's', MP_API_URL: `http://127.0.0.1:${fake.address().port}`, ADMIN_PASSWORD: 'senha-de-teste-123', BASE_URL: '' });
const { server } = await import('../src/server.js');
await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => { server.close(); fake.close(); });

const call = async (path, body, headers = {}, method) => {
  const r = await fetch(base + path, { method: method || (body ? 'POST' : 'GET'), headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
  return { status: r.status, cookie: r.headers.get('set-cookie'), body: await r.json() };
};
const stock = async (name) => (await call('/api/catalog')).body.products.find((p) => p.name === name);
const order = (id, key, qty = 1) => call('/api/orders', { customer: 'Cliente Teste', roblox: 'jogador_1', email: 'a@b.com', contact: 'x', payment: 'pix', idemKey: key.padEnd(20, '0'), items: [{ id, qty }] });
const hook = (id) => call(`/api/webhook/mercadopago?data.id=${id}`, {}, { 'x-request-id': 'r', 'x-signature': `ts=1,v1=${createHmac('sha256', 's').update(`id:${id};request-id:r;ts:1;`).digest('hex')}` });

test('catálogo inicial', async () => {
  const { products } = (await call('/api/catalog')).body;
  assert.equal(products.length, 46);
  assert.equal(products.filter((p) => p.sold).length, 0);
});
test('esgotado e compra duplicada', async () => {
  assert.equal((await order((await stock('DRAGON INVENTARIO')).id, 'esg')).status, 409);
  const k = await stock('KITSUNE INVENTARIO');
  const [a, b] = await Promise.all([order(k.id, 'dup'), order(k.id, 'dup')]);
  assert.equal(a.body.id, b.body.id);
  assert.equal((await stock('KITSUNE INVENTARIO')).stock, 0);
  assert.equal((await order(k.id, 'outro')).status, 409);
});
test('só confirma com pagamento verificado', async () => {
  const p = await stock('2X MONEY');
  const o = (await order(p.id, 'pago', 2)).body;
  assert.equal(o.status, 'aguardando_pagamento');
  assert.equal(o.total, 3600);
  const pay = [...payments.values()].at(-1);
  assert.equal((await call(`/api/webhook/mercadopago?data.id=${pay.id}`, {})).status, 401);
  await hook(pay.id);
  assert.equal((await call('/api/orders/' + o.token)).body.status, 'aguardando_pagamento');
  pay.status = 'approved';
  await hook(pay.id); await hook(pay.id);
  assert.equal((await call('/api/orders/' + o.token)).body.status, 'pago');
  assert.equal((await stock('2X MONEY')).stock, 98);
});
test('painel protegido; cancelar devolve estoque', async () => {
  assert.equal((await call('/api/admin/data')).status, 401);
  assert.equal((await call('/api/admin/login', { user: 'admin', password: 'errada' })).status, 401);
  const cookie = (await call('/api/admin/login', { user: 'admin', password: 'senha-de-teste-123' })).cookie.split(';')[0];
  const p = await stock('DARK BLADE');
  const o = (await order(p.id, 'cancela')).body;
  assert.equal((await call('/api/admin/orders/' + o.id, { action: 'cancelado' }, { cookie }, 'PUT')).status, 200);
  assert.equal((await stock('DARK BLADE')).stock, 100);
  const save = await call('/api/admin/products/' + p.id, { name: p.name, category_id: p.category, price_cents: 4800, promo_cents: 4000, image: p.image, active: true }, { cookie }, 'PUT');
  assert.equal(save.status, 200);
  assert.equal((await stock('DARK BLADE')).price, 4000);
});
test('arquivos fora da pasta pública são bloqueados', async () => {
  for (const u of ['/..%2f.env', '/uploads/..%2fkoala.db']) assert.equal((await fetch(base + u)).status, 404);
});
