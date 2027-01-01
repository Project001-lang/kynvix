'use strict';
/* Payment details, and each business's public product page. */
const fs = require('fs');
const path = require('path');
const { verifyPassword } = require('./security');

const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, max) : '');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/* All three main fields, or all empty. */
function validatePayment(body = {}) {
  const value = { bankName: clean(body.bankName, 80), accountName: clean(body.accountName, 100), accountNumber: clean(body.accountNumber, 40), note: clean(body.paymentNote, 200) };
  const fields = {};
  if (value.bankName || value.accountName || value.accountNumber) {
    if (value.bankName.length < 2) fields.bankName = 'Enter the bank name.';
    if (value.accountName.length < 2) fields.accountName = 'Enter the name on the account.';
    if (!/^[A-Za-z0-9][A-Za-z0-9 -]{4,38}$/.test(value.accountNumber)) fields.accountNumber = 'Enter a valid account number.';
  }
  return { fields, value };
}

function savePayment(db, userId, v) {
  db.prepare('UPDATE businesses SET bank_name = ?, bank_account_name = ?, bank_account_number = ?, bank_note = ? WHERE user_id = ?')
    .run(v.bankName, v.accountName, v.accountNumber, v.note, userId);
}

/* The exact text customers receive. The AI never writes it. */
function paymentText(b) {
  if (!b || !b.bank_account_number) return '';
  return `Bank: ${b.bank_name}\nAccount name: ${b.bank_account_name}\nAccount number: ${b.bank_account_number}${b.bank_note ? `\n${b.bank_note}` : ''}`;
}

/* The address customers can open. A "localhost" APP_URL is no use to them, so then
   use the public address that WhatsApp last reached us on. */
function publicBase(appUrl, host) {
  if (appUrl && !/\/\/(localhost|127\.|\[::1\])/.test(appUrl)) return appUrl.replace(/\/+$/, '');
  if (host && /^[a-z0-9.-]+(:\d+)?$/i.test(host) && !/^(localhost|127\.)/.test(host)) return `https://${host}`;
  return '';
}

function makeSlug(db, business) {
  const base = business.business_name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'shop';
  const taken = db.prepare('SELECT 1 FROM businesses WHERE slug = ? AND id != ?');
  let slug = base;
  for (let n = 2; taken.get(slug, business.id); n += 1) slug = `${base}-${n}`;
  return slug;
}

function shopPage(business, products) {
  const phone = String(business.whatsapp_number || '').replace(/\D/g, '');
  const order = (text) => (phone ? `<a class="btn" href="https://wa.me/${phone}?text=${encodeURIComponent(text)}" rel="noopener">Order on WhatsApp</a>` : '');
  const price = (p) => {
    try { return new Intl.NumberFormat('en', { style: 'currency', currency: p.currency, minimumFractionDigits: p.price_cents % 100 ? 2 : 0 }).format(p.price_cents / 100); }
    catch { return `${p.currency} ${p.price_cents / 100}`; }
  };
  const cards = products.map((p) => `<article>${p.photo_file
    ? `<img src="/shop/${business.slug}/photo/${p.id}" alt="${esc(p.name)}" loading="lazy">` : `<div class="nopic">${esc(p.name.slice(0, 1).toUpperCase())}</div>`}
<h2>${esc(p.name)}</h2><p class="price">${esc(price(p))}</p>${p.description ? `<p>${esc(p.description)}</p>` : ''}${order(`Hello, I would like to order: ${p.name}`)}</article>`).join('\n');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(business.business_name)}</title><style>
*{box-sizing:border-box;margin:0}body{font-family:"Segoe UI",system-ui,sans-serif;background:#F7F4EE;color:#524D6F;line-height:1.5;padding:24px 16px}
main{max-width:1000px;margin:0 auto}h1,h2{color:#15123A;line-height:1.2}header{margin-bottom:22px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}
article{background:#fff;border:1px solid rgba(21,18,58,.1);border-radius:20px;padding:14px;display:flex;flex-direction:column;gap:8px;overflow-wrap:anywhere;min-width:0}
img,.nopic{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:12px;background:#ECE8FF}.nopic{display:grid;place-items:center;font-size:44px;font-weight:800;color:#3B2BC8}
h2{font-size:18px}.price{font-weight:800;color:#3B2BC8;font-size:19px}
.btn{margin-top:auto;display:block;text-align:center;background:#D9432D;color:#fff;border-radius:999px;padding:11px;font-weight:800;text-decoration:none}
footer{margin-top:28px;font-size:13px;text-align:center}</style></head><body><main>
<header><h1>${esc(business.business_name)}</h1><p>${esc(business.what_they_sell)}</p></header>
<div class="grid">${cards || '<p>No products yet.</p>'}</div>
<footer>Powered by Kynvix</footer></main></body></html>`;
}

function mountShop(app, { db, uploadDir, requireUser, requireCsrf, limit }) {
  const mine = db.prepare('SELECT * FROM businesses WHERE user_id = ?');
  const bySlug = db.prepare("SELECT * FROM businesses WHERE slug = ? AND slug != '' AND shop_on = 1");
  const view = (b) => ({
    payment: { bankName: b.bank_name, accountName: b.bank_account_name, accountNumber: b.bank_account_number, paymentNote: b.bank_note },
    shop: { enabled: b.shop_on === 1, path: b.shop_on === 1 ? `/shop/${b.slug}` : '' },
  });
  const needBusiness = (res) => res.status(403).json({ error: 'Set up your business first.' });

  app.get('/api/settings', requireUser, (req, res) => {
    const b = mine.get(req.currentUser.id);
    return b ? res.json(view(b)) : needBusiness(res);
  });

  // Changing where money goes needs the password again.
  app.put('/api/settings/payment', requireCsrf, requireUser, limit('payment', 20), async (req, res, next) => {
    try {
      const id = req.currentUser.id;
      if (!mine.get(id)) return needBusiness(res);
      const { fields, value } = validatePayment(req.body || {});
      if (Object.keys(fields).length) return res.status(400).json({ error: Object.values(fields)[0], fields });
      const password = String((req.body && req.body.password) || '');
      if (!(await verifyPassword(req.currentUser.password_hash, password))) return res.status(403).json({ code: 'bad_password', error: 'That password is not correct.' });
      savePayment(db, id, value);
      return res.json(view(mine.get(id)));
    } catch (e) {
      return next(e);
    }
  });

  app.put('/api/settings/shop', requireCsrf, requireUser, (req, res) => {
    const b = mine.get(req.currentUser.id);
    if (!b) return needBusiness(res);
    const on = req.body && req.body.enabled === true;
    db.prepare('UPDATE businesses SET shop_on = ?, slug = ? WHERE id = ?').run(on ? 1 : 0, b.slug || makeSlug(db, b), b.id);
    return res.json(view(mine.get(req.currentUser.id)));
  });

  app.get('/shop/:slug', (req, res) => {
    const b = bySlug.get(req.params.slug);
    if (!b) return res.status(404).type('text').send('This shop page was not found.');
    const products = db.prepare('SELECT * FROM products WHERE user_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 500').all(b.user_id);
    return res.type('html').send(shopPage(b, products));
  });

  app.get('/shop/:slug/photo/:id', (req, res) => {
    const b = bySlug.get(req.params.slug);
    const p = b && db.prepare('SELECT photo_file FROM products WHERE id = ? AND user_id = ? AND is_active = 1').get(Number(req.params.id) || 0, b.user_id);
    const file = p && p.photo_file && path.resolve(uploadDir, path.basename(p.photo_file));
    if (!file || !fs.existsSync(file)) return res.status(404).end();
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.sendFile(file, { dotfiles: 'allow' });
  });
}

module.exports = { mountShop, validatePayment, savePayment, paymentText, publicBase };
