// Mercado Pago (PIX). O token fica somente no servidor.
import { createHmac, timingSafeEqual } from 'node:crypto';
const API = process.env.MP_API_URL || 'https://api.mercadopago.com';
export const pixReady = () => !!process.env.MP_ACCESS_TOKEN;

async function call(path, { method = 'GET', body, idem } = {}) {
  const r = await fetch(API + path, {
    method, signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`, 'Content-Type': 'application/json', ...(idem && { 'X-Idempotency-Key': idem }) },
    body: body && JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Mercado Pago ${r.status}: ${data.message || 'erro'}`);
  return data;
}
export const createPix = (o) => call('/v1/payments', {
  method: 'POST', idem: o.idem_key,
  body: {
    transaction_amount: o.total_cents / 100, payment_method_id: 'pix',
    description: `KOALA SHOP - pedido #${o.id}`, external_reference: String(o.id),
    date_of_expiration: o.expires_at.replace('Z', '+00:00'),
    payer: { email: o.email, first_name: o.customer },
    ...(process.env.BASE_URL?.startsWith('https://') && { notification_url: `${process.env.BASE_URL.replace(/\/$/, '')}/api/webhook/mercadopago` }),
  },
});
export const getPayment = (id) => call(`/v1/payments/${encodeURIComponent(id)}`);
export const cancelPayment = (id) => call(`/v1/payments/${encodeURIComponent(id)}`, { method: 'PUT', body: { status: 'cancelled' } });

export function validSignature(headers, dataId) {
  const secret = process.env.MP_WEBHOOK_SECRET;
  if (!secret) return false;
  const sig = Object.fromEntries(String(headers['x-signature'] || '').split(',').map((s) => s.trim().split('=')));
  if (!sig.ts || !sig.v1) return false;
  const manifest = `id:${String(dataId).toLowerCase()};request-id:${headers['x-request-id']};ts:${sig.ts};`;
  const a = Buffer.from(createHmac('sha256', secret).update(manifest).digest('hex'));
  const b = Buffer.from(sig.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}
