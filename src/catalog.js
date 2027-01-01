'use strict';
/* Products and customers. Every query is limited to the logged-in user (user_id). */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const LIMITS = {
  trial: { products: 10, customers: 10 },
  small: { products: 50, customers: 200 },
  business: { products: 500, customers: 2000 },
  company: { products: null, customers: null }, // null = no limit
};
const PHOTO_TYPES = {
  'image/jpeg': { ext: 'jpg', ok: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/png': { ext: 'png', ok: (b) => b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
  'image/webp': { ext: 'webp', ok: (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
};
const clean = (v) => (typeof v === 'string' ? v.trim() : '');

function validateProduct(body) {
  const fields = {};
  const name = clean(body.name).replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120) fields.name = 'name';
  const price = clean(String(body.price ?? ''));
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(price)) fields.price = 'price';
  const description = clean(body.description);
  if (description.length > 500) fields.description = 'long';
  // Lowest price the AI may bargain down to. Empty = no bargaining.
  const low = clean(String(body.minPrice ?? ''));
  if (low && (!/^\d{1,10}(\.\d{1,2})?$/.test(low) || !(Number(low) > 0) || !(Number(low) < Number(price)))) fields.minPrice = 'min';
  return { fields, value: { name, priceCents: Math.round(Number(price) * 100), description, minCents: Math.round(Number(low || 0) * 100) } };
}

function validateCustomer(body) {
  const fields = {};
  const name = clean(body.name).replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120) fields.name = 'name';
  const rawPhone = clean(body.phone);
  const digits = rawPhone.replace(/\D/g, '');
  if (rawPhone && (!/^\+?[0-9\s\-().]+$/.test(rawPhone) || digits.length < 7 || digits.length > 15)) fields.phone = 'phone';
  const email = clean(body.email).toLowerCase();
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) fields.email = 'email';
  const notes = clean(body.notes);
  if (notes.length > 500) fields.notes = 'long';
  const phone = rawPhone ? (rawPhone.startsWith('+') ? '+' : '') + digits : '';
  return { fields, value: { name, phone, email, notes } };
}

function mountCatalog(app, { db, uploadDir, requireUser, requireCsrf, isOwnerId = () => false }) {
  fs.mkdirSync(uploadDir, { recursive: true });
  const business = db.prepare('SELECT * FROM businesses WHERE user_id = ?');

  /* Paid plans cannot be bought yet, so everyone is on the free trial. */
  function access(userId) {
    const b = business.get(userId);
    const active = Boolean(b) && new Date(b.trial_ends_at).getTime() > Date.now();
    if (b && isOwnerId(userId)) return { business: b, active: true, limits: LIMITS.company };
    return { business: b, active, limits: LIMITS.trial };
  }
  function blockedReason(a) {
    if (!a.business) return { code: 'setup_required', error: 'Set up your business first.' };
    if (!a.active) return { code: 'trial_ended', error: 'Your free trial has ended. Upgrade to add or change information.' };
    return null;
  }
  const photoPath = (file) => path.join(uploadDir, path.basename(file));
  const removePhoto = (file) => { if (file) fs.rmSync(photoPath(file), { force: true }); };

  function resource(name, { validate, columns, searchable, toPublic, insert, update }) {
    const count = db.prepare(`SELECT COUNT(*) AS c FROM ${name} WHERE user_id = ?`);
    const one = db.prepare(`SELECT * FROM ${name} WHERE id = ? AND user_id = ?`);
    const where = searchable.map((c) => `${c} LIKE @like ESCAPE '\\'`).join(' OR ');
    const list = db.prepare(`SELECT ${columns} FROM ${name} WHERE user_id = @user AND (${where}) ORDER BY id DESC LIMIT 500`);
    const del = db.prepare(`DELETE FROM ${name} WHERE id = ? AND user_id = ?`);

    app.get(`/api/${name}`, requireUser, (req, res) => {
      const id = req.currentUser.id;
      const term = clean(req.query.q).slice(0, 100).replace(/[\\%_]/g, '\\$&');
      const a = access(id);
      res.json({
        items: list.all({ user: id, like: `%${term}%` }).map(toPublic),
        total: count.get(id).c,
        limit: a.limits[name],
        canEdit: !blockedReason(a),
        currency: a.business ? a.business.currency : 'USD',
      });
    });

    function save(req, res, existingId) {
      const userId = req.currentUser.id;
      const a = access(userId);
      const blocked = blockedReason(a);
      if (blocked) return res.status(403).json(blocked);
      if (existingId !== null && !one.get(existingId, userId)) return res.status(404).json({ error: 'Not found.' });
      const { fields, value } = validate(req.body || {});
      if (Object.keys(fields).length) return res.status(400).json({ error: 'Please fix the highlighted fields.', fields });
      if (existingId === null && a.limits[name] !== null && count.get(userId).c >= a.limits[name]) {
        return res.status(403).json({ code: 'limit_reached', limit: a.limits[name], error: 'You have reached the limit for your plan.' });
      }
      const id = existingId === null ? insert(userId, value, a.business) : (update(existingId, userId, value), existingId);
      return res.status(existingId === null ? 201 : 200).json({ item: toPublic(one.get(id, userId)) });
    }

    app.post(`/api/${name}`, requireCsrf, requireUser, (req, res) => save(req, res, null));
    app.put(`/api/${name}/:id`, requireCsrf, requireUser, (req, res) => save(req, res, Number(req.params.id) || 0));
    app.delete(`/api/${name}/:id`, requireCsrf, requireUser, (req, res) => {
      const row = one.get(Number(req.params.id) || 0, req.currentUser.id);
      if (!row) return res.status(404).json({ error: 'Not found.' });
      del.run(row.id, req.currentUser.id);
      removePhoto(row.photo_file);
      return res.json({ ok: true });
    });
    return { one };
  }

  const insProduct = db.prepare('INSERT INTO products (user_id, name, price_cents, currency, description, min_price_cents) VALUES (?, ?, ?, ?, ?, ?)');
  const updProduct = db.prepare('UPDATE products SET name = ?, price_cents = ?, description = ?, min_price_cents = ? WHERE id = ? AND user_id = ?');
  const products = resource('products', {
    validate: validateProduct,
    columns: '*',
    searchable: ['name', 'description'],
    toPublic: (r) => ({ id: r.id, name: r.name, price: r.price_cents / 100, currency: r.currency, description: r.description, minPrice: r.min_price_cents ? r.min_price_cents / 100 : '', photo: r.photo_file ? `/api/products/${r.id}/photo?v=${r.photo_file.slice(0, 8)}` : null }),
    insert: (u, v, b) => Number(insProduct.run(u, v.name, v.priceCents, b.currency, v.description, v.minCents).lastInsertRowid),
    update: (id, u, v) => updProduct.run(v.name, v.priceCents, v.description, v.minCents, id, u),
  });

  const insCustomer = db.prepare('INSERT INTO customers (user_id, name, phone, email, notes) VALUES (?, ?, ?, ?, ?)');
  const updCustomer = db.prepare('UPDATE customers SET name = ?, phone = ?, email = ?, notes = ? WHERE id = ? AND user_id = ?');
  resource('customers', {
    validate: validateCustomer,
    columns: '*',
    searchable: ['name', 'phone', 'email'],
    toPublic: (r) => ({ id: r.id, name: r.name, phone: r.phone, email: r.email, notes: r.notes }),
    insert: (u, v) => Number(insCustomer.run(u, v.name, v.phone, v.email, v.notes).lastInsertRowid),
    update: (id, u, v) => updCustomer.run(v.name, v.phone, v.email, v.notes, id, u),
  });

  /* ---------- product photos (private to their owner) ---------- */
  const setPhoto = db.prepare('UPDATE products SET photo_file = ? WHERE id = ? AND user_id = ?');
  const rawPhoto = express.raw({ type: Object.keys(PHOTO_TYPES), limit: '2mb' });
  app.post('/api/products/:id/photo', requireCsrf, requireUser, (req, res, next) => {
    rawPhoto(req, res, (err) => (err ? res.status(413).json({ code: 'photo_too_big', error: 'That photo is too large.' }) : next()));
  }, (req, res) => {
    const blocked = blockedReason(access(req.currentUser.id));
    if (blocked) return res.status(403).json(blocked);
    const row = products.one.get(Number(req.params.id) || 0, req.currentUser.id);
    if (!row) return res.status(404).json({ error: 'Not found.' });
    const type = PHOTO_TYPES[String(req.headers['content-type']).split(';')[0]];
    if (!type || !Buffer.isBuffer(req.body) || req.body.length < 12 || !type.ok(req.body)) {
      return res.status(400).json({ code: 'photo_type', error: 'Please choose a JPG, PNG or WebP photo.' });
    }
    const file = `${crypto.randomBytes(16).toString('hex')}.${type.ext}`;
    fs.writeFileSync(photoPath(file), req.body);
    setPhoto.run(file, row.id, req.currentUser.id);
    removePhoto(row.photo_file);
    return res.json({ ok: true });
  });
  app.get('/api/products/:id/photo', requireUser, (req, res) => {
    const row = products.one.get(Number(req.params.id) || 0, req.currentUser.id);
    if (!row || !row.photo_file || !fs.existsSync(photoPath(row.photo_file))) return res.status(404).end();
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.sendFile(path.resolve(photoPath(row.photo_file)), { dotfiles: 'allow' });
  });
  return { access, blockedReason };
}

module.exports = { mountCatalog, LIMITS };
