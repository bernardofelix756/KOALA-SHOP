// PIX direto na conta do lojista (ex.: Nubank): gera o "copia e cola" no padrão BR Code do Banco Central.
// Não há confirmação automática: o administrador confere o extrato e aprova o pedido.
import { createRequire } from 'node:module';
const qrcode = createRequire(import.meta.url)('./vendor-qrcode.cjs'); // qrcode-generator (MIT)

const clean = (s, max) => String(s || '').normalize('NFD').replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, max).toUpperCase();
const config = () => ({ key: (process.env.PIX_KEY || '').trim(), name: clean(process.env.PIX_NAME, 25), city: clean(process.env.PIX_CITY, 15) });
export const pixReady = () => { const c = config(); return !!(c.key && c.key.length <= 77 && c.name && c.city); };

const field = (id, v) => id + String(v.length).padStart(2, '0') + v;
export function crc16(s) {
  let c = 0xffff;
  for (const byte of Buffer.from(s)) {
    c ^= byte << 8;
    for (let i = 0; i < 8; i++) c = (c & 0x8000 ? (c << 1) ^ 0x1021 : c << 1) & 0xffff;
  }
  return c.toString(16).toUpperCase().padStart(4, '0');
}
export function createPix(orderId, cents) {
  const { key, name, city } = config();
  const body = field('00', '01') + field('26', field('00', 'br.gov.bcb.pix') + field('01', key)) + field('52', '0000') +
    field('53', '986') + field('54', (cents / 100).toFixed(2)) + field('58', 'BR') + field('59', name) + field('60', city) +
    field('62', field('05', 'KOALA' + orderId)) + '6304';
  const code = body + crc16(body);
  const qr = qrcode(0, 'M'); qr.addData(code); qr.make();
  return { code, image: qr.createDataURL(6, 12), receiver: name };
}
