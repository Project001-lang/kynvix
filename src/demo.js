'use strict';
/* Preview mode for the public website (DEMO_MODE=true): a made-up shop that visitors can
   look around but cannot change. Nothing here runs on your own computer unless you switch it on. */
const fs = require('fs');
const path = require('path');
const { hashPassword, randomToken } = require('./security');

const DEMO_EMAIL = 'demo@kynvix.invalid';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/* Nobody can change anything, sign up or send messages. Logging out still works. */
function readOnly(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path === '/api/auth/logout') return next();
  return res.status(403).json({ code: 'preview', error: 'This is a preview of Kynvix, so changes are switched off.' });
}

async function seed(db) {
  const found = db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL);
  if (found) return found.id;
  const hash = await hashPassword(randomToken(32)); // nobody knows it: visitors come in through /demo
  return db.transaction(() => {
    const again = db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL);
    if (again) return again.id;
    const add = (sql, ...v) => Number(db.prepare(sql).run(...v).lastInsertRowid);
    const now = Date.now();
    const u = add("INSERT INTO users (full_name, email, password_hash, country, plan, email_verified) VALUES ('Ada (demo)', ?, ?, 'NG', 'trial', 1)", DEMO_EMAIL, hash);
    add(`INSERT INTO businesses (user_id, business_name, country, currency, what_they_sell, whatsapp_number, trial_started_at, trial_ends_at, slug, shop_on, bank_name, bank_account_name, bank_account_number)
         VALUES (?, 'Ada Bags', 'NG', 'NGN', 'Handmade bags and wallets', '', ?, ?, 'ada-bags', 1, 'Demo Bank', 'Ada Bags (demo)', '0000000000')`,
    u, new Date(now).toISOString(), new Date(now + 30 * 86400000).toISOString());
    const product = (name, cents, text) => add('INSERT INTO products (user_id, name, price_cents, currency, description) VALUES (?, ?, ?, ?, ?)', u, name, cents, 'NGN', text);
    const red = product('Red leather bag', 1500000, 'Hand stitched, with a long strap.');
    db.prepare('UPDATE products SET min_price_cents = 1200000 WHERE id = ?').run(red);
    const wallet = product('Black wallet', 450000, 'Slim, with six card slots.');
    product('Brown tote', 1200000, 'Roomy everyday bag.');
    const customer = (name) => add("INSERT INTO customers (user_id, name, phone, email, notes) VALUES (?, ?, '', '', 'Made-up demo customer')", u, name);
    const chidi = customer('Chidi (demo)');
    const bola = customer('Bola (demo)');
    const order = (n, c, cname, p, pname, cents, status, paid) => {
      const o = add("INSERT INTO orders (user_id, customer_id, customer_name, number, total_cents, currency, status) VALUES (?, ?, ?, ?, ?, 'NGN', ?)", u, c, cname, n, cents, status);
      add('INSERT INTO order_items (order_id, product_id, name, price_cents, qty) VALUES (?, ?, ?, ?, 1)', o, p, pname, cents);
      if (paid) add("INSERT INTO payments (user_id, order_id, amount_cents, currency, status, method) VALUES (?, ?, ?, 'NGN', 'paid', 'bank')", u, o, paid);
    };
    order(1, chidi, 'Chidi (demo)', red, 'Red leather bag', 1500000, 'delivered', 1500000);
    order(2, bola, 'Bola (demo)', wallet, 'Black wallet', 450000, 'pending', 200000);
    const chat = [
      ['in', 'Good morning, how much is the red bag?'],
      ['out', 'Good morning! I am the shop assistant. The red leather bag is NGN 15,000.'],
      ['in', 'Ah, too cost. I get 12k'],
      ['out', 'I understand. For you I can do NGN 14,250.'],
      ['in', '🎤 Okay. You dey deliver to Ikeja?'],
      ['out', 'Yes, we deliver in Lagos. Delivery na NGN 2,000. You want one?'],
      ['in', 'Yes. Send your account'],
      ['out', 'Bank: Demo Bank\nAccount name: Ada Bags (demo)\nAccount number: 0000000000'],
    ];
    chat.forEach(([direction, body], i) => add("INSERT INTO wa_messages (user_id, wa_id, phone, name, direction, body, status, at, ai) VALUES (?, ?, '2340000000000', 'Chidi (demo)', ?, ?, ?, ?, ?)",
      u, `demo-${i}`, direction, body, direction === 'in' ? 'received' : 'read', now - (chat.length - i) * 60000, direction === 'out' ? 1 : 0));
    add("INSERT INTO ai_settings (user_id, mode, notes) VALUES (?, 'auto', 'We deliver in Lagos for NGN 2,000. Payment by bank transfer.')", u);
    return u;
  })();
}

/* The landing page and dashboard, with a note saying this is a preview. */
function page(file, contact, dashboard) {
  const pill = 'display:inline-block;padding:7px 14px;border-radius:999px;font-weight:700;text-decoration:none;';
  const mail = contact ? `<a style="${pill}background:#fff;color:#15123A" href="mailto:${esc(contact)}?subject=Kynvix%20investment">Talk to us</a>` : '';
  const demo = dashboard ? '' : `<a style="${pill}background:#D9432D;color:#fff" href="/demo">Open live demo</a>`;
  const banner = `<div id="kxPreview" style="position:fixed;left:8px;right:8px;bottom:8px;z-index:${dashboard ? 40 : 60};display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;padding:10px 12px;border-radius:18px;background:#15123A;color:#fff;font:14px/1.4 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.3)"><span>${dashboard ? 'Demo shop with made-up data. Changes are off.' : 'Preview: Kynvix is still being built. Some features and prices shown are planned.'}</span>${demo}${mail}</div><div style="height:110px"></div>`;
  const html = fs.readFileSync(file, 'utf8');
  const at = html.lastIndexOf('</body>');
  return html.slice(0, at) + banner + html.slice(at);
}

module.exports = { DEMO_EMAIL, readOnly, seed, page };
