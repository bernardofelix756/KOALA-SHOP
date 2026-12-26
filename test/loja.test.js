// Testa o fluxo completo com uma chave PIX fictícia (só nos testes).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

Object.assign(process.env, { DATA_DIR: mkdtempSync(join(tmpdir(), 'ks-')), PORT: '0', PIX_KEY: '123e4567-e89b-12d3-a456-426614174000', PIX_NAME: 'Loja Teste', PIX_CITY: 'São Paulo', ADMIN_PASSWORD: 'senha-de-teste-123', BASE_URL: '' });
const { server } = await import('../src/server.js');
await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => { server.close(); });

const call = async (path, body, headers = {}, method) => {
  const r = await fetch(base + path, { method: method || (body ? 'POST' : 'GET'), headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
  return { status: r.status, cookie: r.headers.get('set-cookie'), body: await r.json() };
};
const stock = async (name) => (await call('/api/catalog')).body.products.find((p) => p.name === name);
const order = (id, key, qty = 1) => call('/api/orders', { customer: 'Cliente Teste', roblox: 'jogador_1', contact: 'x', payment: 'pix', idemKey: key.padEnd(20, '0'), items: [{ id, qty }] });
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
const login = async () => ({ cookie: (await call('/api/admin/login', { user: 'admin', password: 'senha-de-teste-123' })).cookie.split(';')[0] });
test('BR Code: CRC padrão', async () => {
  const { crc16 } = await import('../src/pix.js');
  assert.equal(crc16('123456789'), '29B1');
});
test('só o administrador confirma o pagamento', async () => {
  const p = await stock('2X MONEY');
  const o = (await order(p.id, 'pago', 2)).body;
  assert.equal(o.total, 3600);
  assert.match(o.qrCode, /540536\.00.*6304[0-9A-F]{4}$/);
  assert.match(o.qrImage, /^data:image\/gif;base64,/);
  const told = (await call(`/api/orders/${o.token}/paguei`, {})).body;
  assert.equal(told.status, 'aguardando_pagamento');
  assert.equal(told.payment, 'em análise');
  assert.equal((await call('/api/admin/orders/' + o.id, { action: 'pago' }, {}, 'PUT')).status, 401);
  assert.equal((await call('/api/admin/orders/' + o.id, { action: 'pago' }, await login(), 'PUT')).status, 200);
  assert.equal((await call('/api/orders/' + o.token)).body.status, 'pago');
  assert.equal((await stock('2X MONEY')).stock, 98);
});
test('painel protegido; cancelar devolve estoque', async () => {
  assert.equal((await call('/api/admin/data')).status, 401);
  assert.equal((await call('/api/admin/login', { user: 'admin', password: 'errada' })).status, 401);
  const auth = await login();
  const p = await stock('DARK BLADE');
  const o = (await order(p.id, 'cancela')).body;
  assert.equal((await call('/api/admin/orders/' + o.id, { action: 'cancelado' }, auth, 'PUT')).status, 200);
  assert.equal((await stock('DARK BLADE')).stock, 100);
  const save = await call('/api/admin/products/' + p.id, { name: p.name, category_id: p.category, price_cents: 4800, promo_cents: 4000, image: p.image, active: true }, auth, 'PUT');
  assert.equal(save.status, 200);
  assert.equal((await stock('DARK BLADE')).price, 4000);
});
test('arquivos fora da pasta pública são bloqueados', async () => {
  for (const u of ['/..%2f.env', '/uploads/..%2fkoala.db']) assert.equal((await fetch(base + u)).status, 404);
});
