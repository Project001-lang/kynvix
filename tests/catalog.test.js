'use strict';
/* Products and customers: privacy between businesses, limits, trial end, photos. */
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

test('add, search, edit, privacy, limits, photos and trial end', async () => {
  const a = await user('a@example.com');
  const b = await user('b@example.com');

  const p = await a('POST', '/api/products', { name: 'Red bag', price: '2500.50' });
  assert.equal(p.status, 201);
  assert.equal(p.json.item.price, 2500.5);
  const id = p.json.item.id;
  const c = await a('POST', '/api/customers', { name: 'Chi', phone: '+234 801 000 0000' });
  assert.equal(c.status, 201);
  assert.equal((await a('POST', '/api/products', { name: 'x', price: '-1' })).status, 400);
  assert.equal((await a('GET', '/api/products?q=red')).json.items.length, 1);
  assert.equal((await a('GET', '/api/products?q=%25')).json.items.length, 0);

  // another business cannot see or touch them
  assert.equal((await b('GET', '/api/products')).json.items.length, 0);
  assert.equal((await b('GET', '/api/customers')).json.items.length, 0);
  assert.equal((await b('PUT', `/api/products/${id}`, { name: 'Stolen', price: '1' })).status, 404);
  assert.equal((await b('DELETE', `/api/products/${id}`)).status, 404);
  assert.equal((await b('DELETE', `/api/customers/${c.json.item.id}`)).status, 404);

  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(32)]);
  assert.equal((await a('POST', `/api/products/${id}/photo`, Buffer.from('<script>not a picture</script>'), 'image/png')).status, 400);
  assert.equal((await a('POST', `/api/products/${id}/photo`, png, 'image/png')).status, 200);
  assert.equal((await a('GET', `/api/products/${id}/photo`)).status, 200);
  assert.equal((await b('GET', `/api/products/${id}/photo`)).status, 404);

  for (let i = 2; i <= 10; i++) assert.equal((await a('POST', '/api/products', { name: `Item ${i}`, price: '1' })).status, 201);
  const over = await a('POST', '/api/products', { name: 'Eleventh', price: '1' });
  assert.equal(over.json.code, 'limit_reached');
  assert.equal((await a('PUT', `/api/products/${id}`, { name: 'Red bag XL', price: '3000' })).status, 200);

  db.prepare("UPDATE businesses SET trial_ends_at = '2020-01-01T00:00:00.000Z'").run();
  assert.equal((await a('POST', '/api/customers', { name: 'Late' })).json.code, 'trial_ended');
  assert.equal((await a('PUT', `/api/products/${id}`, { name: 'No', price: '1' })).status, 403);
  assert.equal((await a('GET', '/api/products')).json.total, 10);
  assert.equal((await a('DELETE', `/api/products/${id}`)).status, 200);
  assert.equal(fs.readdirSync(path.join(dir, 'uploads')).length, 0);
});
