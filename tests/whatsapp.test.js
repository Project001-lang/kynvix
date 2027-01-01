'use strict';
/* WhatsApp webhook and inbox (Meta itself is faked). */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kx-wa-'));
const sent = [];
const created = createApp({
  dbPath: path.join(dir, 't.db'), appUrl: 'http://127.0.0.1', secureCookies: false, adminEmail: 'owner@example.com',
  mailer: { via: 'test', async sendEmail() { return { delivered: true }; } },
  whatsapp: { WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_ID: '111', WHATSAPP_APP_SECRET: 's3cret', WHATSAPP_VERIFY_TOKEN: 'word' },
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

function hook(secret, id = 'wamid.1', phoneId = '111') {
  const body = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: phoneId }, contacts: [{ wa_id: '234800', profile: { name: 'Chi' } }],
    messages: [{ id, from: '234800', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'How much is the bag?' } }] } }] }] });
  const signature = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
  return fetch(`${base()}/webhooks/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature }, body });
}

test('webhook, inbox, reply and privacy', async () => {
  const owner = await user('owner@example.com');
  const other = await user('other@example.com');

  const ok = await fetch(`${base()}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=word&hub.challenge=123`);
  assert.equal(await ok.text(), '123');
  assert.equal((await fetch(`${base()}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status, 403);
  assert.equal((await hook('wrong')).status, 401);
  assert.equal((await hook('s3cret', 'wamid.x', '999')).status, 200);
  assert.equal((await owner('GET', '/api/inbox')).json.items.length, 0);
  assert.equal((await hook('s3cret')).status, 200);
  assert.equal((await hook('s3cret')).status, 200);
  const inbox = (await owner('GET', '/api/inbox')).json;
  assert.equal(inbox.items.length, 1);
  assert.equal(inbox.items[0].name, 'Chi');

  assert.equal((await other('GET', '/api/inbox')).json.items.length, 0);
  assert.equal((await other('POST', '/api/inbox/reply', { phone: '234800', text: 'hi' })).status, 403);
  assert.equal((await owner('POST', '/api/inbox/reply', { phone: '999', text: 'hi' })).json.code, 'window_closed');
  assert.equal((await owner('POST', '/api/inbox/reply', { phone: '234800', text: 'NGN 15,000' })).status, 201);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.to, '234800');
  assert.ok(sent[0].url.endsWith('/111/messages'));
  assert.equal((await owner('GET', '/api/inbox')).json.items.length, 2);
});
