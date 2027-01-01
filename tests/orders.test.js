'use strict';
/* Orders and payments. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');

let server, base, db, dir;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kx-cat-'));
  const created = createApp({ dbPath: path.join(dir, 't.db'), appUrl: 'http://127.0.0.1', secureCookies: false,
    mailer: { via: 'test', async sendEmail() { return { delivered: true }; } } });
  db = created.db;
  server = created.app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function user(email) {
  const jar = {};
  let csrf = '';
  async function call(method, url, body, type) {
    const headers = { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') };
    if (method !== 'GET') { headers['x-csrf-token'] = csrf; headers['content-type'] = type || 'application/json'; }
    const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : type ? body : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    if (json && json.csrfToken) csrf = json.csrfToken;
    return { status: res.status, json };
  }
  await call('GET', '/api/csrf');
  assert.equal((await call('POST', '/api/auth/signup', { fullName: 'Test User', email, password: 'Password123!', country: 'NG' })).status, 201);
  db.prepare('UPDATE users SET email_verified = 1 WHERE email = ?').run(email);
  assert.equal((await call('POST', '/api/business', { businessName: 'Shop', country: 'NG', currency: 'NGN', whatTheySell: 'Bags', whatsappNumber: '+2348012345678' })).status, 201);
  return call;
}

test('orders, payments, delivery, privacy and trial end', async () => {
  const a = await user('a@example.com');
  const b = await user('b@example.com');
  const product = (await a('POST', '/api/products', { name: 'Bag', price: '10.50' })).json.item;
  const customer = (await a('POST', '/api/customers', { name: 'Chi' })).json.item;
  const theirs = (await b('POST', '/api/products', { name: 'Hat', price: '1' })).json.item;

  assert.equal((await a('POST', '/api/orders', { customerId: customer.id, items: [] })).json.code, 'need_items');
  assert.equal((await a('POST', '/api/orders', { customerId: customer.id, items: [{ productId: theirs.id, qty: 1 }] })).status, 400);
  assert.equal((await b('POST', '/api/orders', { customerId: customer.id, items: [{ productId: theirs.id, qty: 1 }] })).status, 400);
  const made = await a('POST', '/api/orders', { customerId: customer.id, items: [{ productId: product.id, qty: 3 }], total: 1 });
  assert.equal(made.status, 201);
  assert.equal(made.json.item.total, 31.5);
  const id = made.json.item.id;

  assert.equal((await b('GET', '/api/orders')).json.items.length, 0);
  assert.equal((await b('PUT', `/api/orders/${id}`, { status: 'delivered' })).status, 404);
  assert.equal((await b('POST', `/api/orders/${id}/payments`, { amount: '1', method: 'cash' })).status, 404);
  assert.equal((await b('DELETE', `/api/orders/${id}`)).status, 404);

  assert.equal((await a('POST', `/api/orders/${id}/payments`, { amount: '40', method: 'cash' })).json.code, 'bad_amount');
  assert.equal((await a('POST', `/api/orders/${id}/payments`, { amount: '10', method: 'bank' })).json.item.payment, 'part');
  assert.equal((await a('PUT', `/api/orders/${id}`, { status: 'cancelled' })).json.code, 'has_payments');
  assert.equal((await a('POST', `/api/orders/${id}/payments`, { amount: '21.50', method: 'card' })).json.item.payment, 'paid');
  assert.equal((await a('PUT', `/api/orders/${id}`, { status: 'delivered' })).json.item.status, 'delivered');

  const stats = (await a('GET', '/api/dashboard/home')).json.stats;
  assert.equal(stats.orders, 1);
  assert.equal(stats.paymentsReceivedCents, 3150);
  const pays = (await a('GET', '/api/payments')).json.items;
  assert.equal(pays.length, 2);
  assert.equal((await b('DELETE', `/api/payments/${pays[0].id}`)).status, 404);

  db.prepare("UPDATE businesses SET trial_ends_at = '2020-01-01T00:00:00.000Z'").run();
  assert.equal((await a('PUT', `/api/orders/${id}`, { status: 'pending' })).json.code, 'trial_ended');
  assert.equal((await a('DELETE', `/api/orders/${id}`)).status, 200);
  assert.equal((await a('GET', '/api/payments')).json.items.length, 0);
});
