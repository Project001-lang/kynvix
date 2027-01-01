'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const PLANS = ['trial', 'small', 'business', 'company'];

function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name       TEXT NOT NULL,
      email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash   TEXT NOT NULL,
      country         TEXT NOT NULL,
      plan            TEXT NOT NULL CHECK (plan IN ('trial','small','business','company')),
      email_verified  INTEGER NOT NULL DEFAULT 0,
      created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      last_login_at   TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS email_tokens (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      purpose    TEXT NOT NULL CHECK (purpose IN ('verify','reset')),
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at    TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON email_tokens(user_id, purpose);

    CREATE TABLE IF NOT EXISTS login_attempts (
      email        TEXT NOT NULL,
      ip           TEXT NOT NULL,
      failures     INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      PRIMARY KEY (email, ip)
    );

    CREATE TABLE IF NOT EXISTS businesses (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id          INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      business_name    TEXT NOT NULL,
      country          TEXT NOT NULL,
      currency         TEXT NOT NULL,
      what_they_sell   TEXT NOT NULL,
      whatsapp_number  TEXT NOT NULL,
      trial_started_at TEXT NOT NULL,
      trial_ends_at    TEXT NOT NULL,
      created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name        TEXT NOT NULL,
      price_cents INTEGER NOT NULL DEFAULT 0,
      currency    TEXT NOT NULL DEFAULT '',
      is_active   INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_products_user ON products(user_id);

    CREATE TABLE IF NOT EXISTS customers (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name       TEXT NOT NULL,
      phone      TEXT NOT NULL DEFAULT '',
      email      TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_customers_user ON customers(user_id);

    CREATE TABLE IF NOT EXISTS orders (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      customer_id  INTEGER REFERENCES customers(id) ON DELETE SET NULL,
      total_cents  INTEGER NOT NULL DEFAULT 0,
      currency     TEXT NOT NULL DEFAULT '',
      status       TEXT NOT NULL DEFAULT 'pending',
      created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);

    CREATE TABLE IF NOT EXISTS payments (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      order_id     INTEGER REFERENCES orders(id) ON DELETE SET NULL,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      currency     TEXT NOT NULL DEFAULT '',
      status       TEXT NOT NULL DEFAULT 'pending',
      method       TEXT NOT NULL DEFAULT '',
      created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);
  `);

  /* columns added after the first version: existing data is kept */
  const addColumn = (table, column, type) => {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  };
  addColumn('products', 'description', "TEXT NOT NULL DEFAULT ''");
  addColumn('products', 'photo_file', "TEXT NOT NULL DEFAULT ''");
  for (const c of ['slug', 'bank_name', 'bank_account_name', 'bank_account_number', 'bank_note']) addColumn('businesses', c, "TEXT NOT NULL DEFAULT ''");
  addColumn('businesses', 'shop_on', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('products', 'min_price_cents', 'INTEGER NOT NULL DEFAULT 0'); // lowest price the AI may go to; 0 = no bargaining
  db.exec(`CREATE TABLE IF NOT EXISTS bargains (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    phone TEXT NOT NULL, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    price_cents INTEGER NOT NULL, msg_id INTEGER NOT NULL, at INTEGER NOT NULL
  );`);
  addColumn('customers', 'notes', "TEXT NOT NULL DEFAULT ''");

  addColumn('orders', 'number', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('orders', 'customer_name', "TEXT NOT NULL DEFAULT ''");
  addColumn('orders', 'note', "TEXT NOT NULL DEFAULT ''");
  db.exec(`CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    name TEXT NOT NULL, price_cents INTEGER NOT NULL, qty INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);`);

  db.exec(`CREATE TABLE IF NOT EXISTS wa_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    wa_id TEXT NOT NULL UNIQUE,
    phone TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', direction TEXT NOT NULL,
    body TEXT NOT NULL, status TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_wa_user ON wa_messages(user_id, at);`);

  addColumn('wa_messages', 'ai', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('wa_messages', 'media', "TEXT NOT NULL DEFAULT ''");
  db.exec(`CREATE TABLE IF NOT EXISTS ai_settings (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT NOT NULL DEFAULT 'off', notes TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS wa_chats (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    phone TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0, needs TEXT NOT NULL DEFAULT '', draft TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, phone)
  );`);

  return db;
}

module.exports = { openDatabase, PLANS };
