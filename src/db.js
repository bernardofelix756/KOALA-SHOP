import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { CATEGORIES, PRODUCTS } from './seed.js';

export const DATA_DIR = process.env.DATA_DIR || './data';
mkdirSync(join(DATA_DIR, 'uploads'), { recursive: true });
export const db = new DatabaseSync(join(DATA_DIR, 'koala.db'));

db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, position INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id),
  name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', image TEXT NOT NULL DEFAULT '',
  price_cents INTEGER CHECK(price_cents>0), stock INTEGER NOT NULL DEFAULT 0 CHECK(stock>=0),
  promo_cents INTEGER CHECK(promo_cents>0), promo_until TEXT,
  featured INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS orders(
  id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, idem_key TEXT NOT NULL UNIQUE,
  customer TEXT NOT NULL, roblox TEXT NOT NULL, email TEXT NOT NULL, contact TEXT NOT NULL DEFAULT '',
  total_cents INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'aguardando_pagamento',
  payment_status TEXT NOT NULL DEFAULT 'pendente', delivery_status TEXT NOT NULL DEFAULT 'pendente',
  mp_id TEXT, qr_code TEXT, qr_base64 TEXT, reserved INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT '', ip TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS order_items(
  order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL, price_cents INTEGER NOT NULL, qty INTEGER NOT NULL CHECK(qty>0));
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
`);

export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Catálogo inicial: só é inserido em um banco vazio.
if (!db.prepare('SELECT 1 FROM categories').get()) tx(() => {
  CATEGORIES.forEach((n, i) => db.prepare('INSERT INTO categories(id,name,position) VALUES(?,?,?)').run(i + 1, n, i));
  const ins = db.prepare('INSERT INTO products(category_id,name,description,image,price_cents,stock,featured,active) VALUES(?,?,?,?,?,?,?,?)');
  for (const p of PRODUCTS) ins.run(...p);
});
