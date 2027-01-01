'use strict';
/* Product page and payment details (Meta and the AI are both faked). */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kx-shop-'));
const sent = [];
const asked = [];
let aiOk = true;
let next = { reply: 'The bag is NGN 15,000.', handover: false, reason: '' };
const created = createApp({
  dbPath: path.join(dir, 't.db'), appUrl: 'http://127.0.0.1', secureCookies: false, adminEmail: 'owner@example.com',
  mailer: { via: 'test', async sendEmail() { return { delivered: true }; } },
  whatsapp: { WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_ID: '111', WHATSAPP_APP_SECRET: 's3cret', WHATSAPP_VERIFY_TOKEN: 'word' },
  ai: { ANTHROPIC_API_KEY: 'k', AI_PROVIDER: 'anthropic' }, aiDelayMs: 20, ownerAlert: '',
  aiFetch: async (url, o) => { asked.push(JSON.parse(o.body)); return { ok: aiOk, status: aiOk ? 200 : 400, json: async () => (aiOk ? { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(next) }] } : { error: { message: 'Your credit balance is too low' } }) }; },
  waFetch: async (url, o) => { sent.push({ url, body: JSON.parse(o.body) }); return { ok: true, json: async () => ({ messages: [{ id: `wamid.out${sent.length}` }] }) }; },
});
const server = created.app.listen(0);
const base = () => `http://127.0.0.1:${server.address().port}`;
after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); created.db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function user(email) {
  const jar = {};
  let csrf = '';
  async function call(method, url, body) {
    const headers = { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') };
    if (method !== 'GET') { headers['x-csrf-token'] = csrf; headers['content-type'] = 'application/json'; }
    const res = await fetch(base() + url, { method, headers, body: body && JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
    const json = await res.json();
    if (json.csrfToken) csrf = json.csrfToken;
    return { status: res.status, json };
  }
  await call('GET', '/api/csrf');
  await call('POST', '/api/auth/signup', { fullName: 'Test User', email, password: 'Password123!', country: 'NG' });
  created.db.prepare('UPDATE users SET email_verified = 1 WHERE email = ?').run(email);
  await call('POST', '/api/business', { businessName: 'Shop', country: 'NG', currency: 'NGN', whatTheySell: 'Bags', whatsappNumber: '+2348012345678' });
  return call;
}

function hook(secret, id = 'wamid.1', phoneId = '111', text = 'How much is the bag?') {
  const body = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: phoneId }, contacts: [{ wa_id: '234800', profile: { name: 'Chi' } }],
    messages: [{ id, from: '234800', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] } }] }] });
  const signature = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
  return fetch(`${base()}/webhooks/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature }, body });
}

const wait = () => new Promise((r) => setTimeout(r, 120));

const get = async (url) => { const r = await fetch(base() + url); return { status: r.status, text: await r.text() }; };

test('shop page, payment details and what the AI sends', async () => {
  const owner = await user('owner@example.com');
  await owner('POST', '/api/products', { name: 'Red <b>bag</b>', price: '15000' });
  const bank = { bankName: 'Test Bank', accountName: 'Shop Ltd', accountNumber: '0000 11111', password: 'wrong-password' };
  assert.equal((await owner('PUT', '/api/settings/payment', bank)).status, 403);
  assert.equal((await owner('PUT', '/api/settings/payment', { ...bank, accountNumber: 'x', password: 'Password123!' })).status, 400);
  assert.equal((await owner('PUT', '/api/settings/payment', { ...bank, password: 'Password123!' })).status, 200);

  assert.equal((await get('/shop/shop')).status, 404, 'off by default');
  assert.equal((await owner('PUT', '/api/settings/shop', { enabled: true })).json.shop.path, '/shop/shop');
  const page = await get('/shop/shop');
  assert.equal(page.status, 200);
  assert.ok(page.text.includes('Red &#60;b&#62;bag') && !page.text.includes('<b>bag'), 'names are escaped');
  assert.ok(page.text.includes('wa.me/2348012345678') && !page.text.includes('0000 11111'), 'no bank details on the page');

  await owner('PUT', '/api/inbox/ai', { mode: 'auto' });
  next = { reply: 'Here you go:\n{{PAYMENT_DETAILS}}', handover: false };
  await hook('s3cret', 'p1', '111', 'Send your account'); await wait();
  assert.equal(sent.at(-1).body.text.body, 'Here you go:\nBank: Test Bank\nAccount name: Shop Ltd\nAccount number: 0000 11111');
  assert.ok(!JSON.stringify(asked.at(-1)).includes('0000 11111'), 'the AI is not given the number');

  next = { reply: 'See everything here:\n{{SHOP_LINK}}', handover: false };
  await hook('s3cret', 'p2', '111', 'What do you sell?'); await wait();
  assert.ok(!JSON.stringify(asked.at(-1)).includes('0000 11111'), 'earlier details are hidden from the AI');
  // The test runs on 127.0.0.1, which customers cannot open, so the owner is asked to help.
  assert.match(sent.at(-1).body.text.body, /owner will send/);
});

test('the link uses a public address only', () => {
  const { publicBase } = require('../src/shop');
  assert.equal(publicBase('http://localhost:3000', 'abc.trycloudflare.com'), 'https://abc.trycloudflare.com');
  assert.equal(publicBase('https://kynvix.example/', 'other.example'), 'https://kynvix.example');
  assert.equal(publicBase('http://localhost:3000', '127.0.0.1:5000'), '');
});
