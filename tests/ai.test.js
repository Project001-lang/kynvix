'use strict';
/* AI assistant (Meta and the AI are both faked). */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');
const { readAi, ask, transcribe } = require('../src/ai');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kx-ai-'));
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

test('auto reply, handover, takeover, draft, errors and privacy', async () => {
  const owner = await user('owner@example.com');
  const other = await user('other@example.com');
  await owner('POST', '/api/products', { name: 'Red bag', price: '15000' });
  await other('POST', '/api/products', { name: 'Secret hat', price: '1' });
  const inbox = async () => (await owner('GET', '/api/inbox')).json;

  await hook('s3cret', 'a1'); await wait();
  assert.equal(sent.length, 0, 'off by default');
  assert.equal((await other('PUT', '/api/inbox/ai', { mode: 'auto' })).status, 403);
  assert.equal((await owner('PUT', '/api/inbox/ai', { mode: 'auto', notes: 'Delivery in Lagos only' })).status, 200);

  await hook('s3cret', 'a2'); await hook('s3cret', 'a3'); await wait();
  assert.equal(sent.length, 1, 'quick messages get one answer');
  assert.equal(asked[0].model, 'claude-haiku-5-5');
  assert.ok(asked[0].system.includes('Red bag') && asked[0].system.includes('Delivery in Lagos only'));
  assert.ok(!asked[0].system.includes('Secret hat'));
  assert.equal((await inbox()).items.filter((m) => m.ai).length, 1);

  next = { reply: 'The owner will confirm shortly.', handover: true, reason: 'says they paid' };
  await hook('s3cret', 'a4', '111', 'I have paid'); await wait();
  assert.equal(sent.length, 2);
  assert.equal((await inbox()).chats[0].needs, 'says they paid');
  await hook('s3cret', 'a5'); await wait();
  assert.equal(sent.length, 2, 'stays quiet after handover');

  await owner('POST', '/api/inbox/chat', { phone: '234800', paused: false });
  await owner('PUT', '/api/inbox/ai', { mode: 'draft' });
  next = { reply: 'Draft answer', handover: false };
  await hook('s3cret', 'a6'); await wait();
  assert.equal(sent.length, 2, 'draft mode never sends');
  assert.equal((await inbox()).chats[0].draft, 'Draft answer');

  await owner('PUT', '/api/inbox/ai', { mode: 'auto' });
  assert.equal((await owner('POST', '/api/inbox/reply', { phone: '234800', text: 'Me here' })).status, 201);
  assert.equal((await inbox()).chats[0].paused, 1, 'owner takes over');

  await owner('POST', '/api/inbox/chat', { phone: '234800', paused: false });
  aiOk = false;
  await hook('s3cret', 'a7'); await wait();
  assert.ok((await inbox()).ai.error.includes('credit balance'));
  assert.equal(sent.length, 3);
});

test('the owner account does not expire, others do', async () => {
  const owner = await user('owner2@example.com');
  created.db.prepare("UPDATE businesses SET trial_ends_at = '2020-01-01T00:00:00.000Z'").run();
  assert.equal((await owner('POST', '/api/products', { name: 'Item', price: '1' })).status, 403);
  created.db.prepare("UPDATE users SET email = 'gone@example.com' WHERE email = 'owner@example.com'").run();
  created.db.prepare("UPDATE users SET email = 'owner@example.com' WHERE email = 'owner2@example.com'").run();
  assert.equal((await owner('POST', '/api/products', { name: 'Item', price: '1' })).status, 201);
  assert.equal((await owner('GET', '/api/dashboard/home')).json.trial.status, 'owner');
});

test('Gemini uses its own address, key and model', async () => {
  const none = { AI_PROVIDER: '', AI_MODEL: '', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '' };
  assert.equal(readAi({ ...none, GEMINI_API_KEY: 'g' }).provider, 'gemini');
  const cfg = readAi({ ...none, AI_PROVIDER: 'Gemini', GEMINI_API_KEY: 'g' });
  let seen;
  const fake = async (url, o) => { seen = { url, headers: o.headers, body: JSON.parse(o.body) }; return { ok: true, json: async () => ({ choices: [{ message: { content: 'OK' } }] }) }; };
  assert.equal(await ask(cfg, fake, 'sys', [{ role: 'user', text: 'What is this?', image: { type: 'image/png', base64: 'AAAA' } }]), 'OK');
  assert.ok(seen.url.startsWith('https://generativelanguage.googleapis.com/v1beta/openai/'));
  assert.equal(seen.headers.authorization, 'Bearer g');
  assert.equal(seen.body.model, 'gemini-3.5-flash-lite');
  assert.equal(seen.body.max_tokens, 2000);
  assert.equal(seen.body.messages[1].content[0].image_url.url, 'data:image/png;base64,AAAA');
  const refused = async () => ({ ok: false, status: 429, json: async () => [{ error: { message: 'Quota exceeded' } }] });
  await assert.rejects(ask(cfg, refused, 'sys', [{ role: 'user', text: 'Hi' }]), /Quota exceeded/);
});

test('voice notes are written out, for Gemini and OpenAI', async () => {
  const none = { AI_PROVIDER: '', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', GEMINI_API_KEY: '' };
  assert.equal(readAi({ ...none, ANTHROPIC_API_KEY: 'a' }).voice, null);
  assert.equal(readAi({ ...none, ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o' }).voice.provider, 'openai');
  let seen;
  const fake = (json) => async (url, o) => { seen = { url, o }; return { ok: true, json: async () => json }; };
  const g = readAi({ ...none, GEMINI_API_KEY: 'g' }).voice;
  assert.equal(await transcribe(g, fake({ candidates: [{ content: { parts: [{ text: 'How much?' }] } }] }), Buffer.from('x'), 'audio/ogg; codecs=opus'), 'How much?');
  assert.equal(JSON.parse(seen.o.body).contents[0].parts[1].inline_data.mime_type, 'audio/ogg');
  assert.equal(await transcribe({ provider: 'openai', key: 'o' }, fake({ text: 'Hello' }), Buffer.from('x'), 'audio/ogg'), 'Hello');
  assert.equal(seen.o.body.get('file').name, 'voice.ogg');
});

test('a voice note from a customer gets an answer', async () => {
  const { createAssistant } = require('../src/ai');
  const db = created.db;
  const id = db.prepare('SELECT user_id AS id FROM wa_messages LIMIT 1').get().id;
  db.prepare("UPDATE ai_settings SET mode = 'auto' WHERE user_id = ?").run(id);
  const out = [];
  let prompt;
  const assistant = createAssistant({ db, cfg: readAi({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'g' }), send: async (p, text) => out.push(text),
    fetchMedia: async (media) => { if (media === 'bad') throw new Error('gone'); return { data: Buffer.from('x'), type: 'audio/ogg' }; },
    fetchFn: async (url, o) => {
      if (url.includes(':generateContent')) return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'How much is the bag' }] } }] }) };
      prompt = JSON.parse(o.body).messages;
      return { ok: true, json: async () => ({ choices: [{ message: { content: '{"reply":"NGN 15,000","handover":false}' } }] }) };
    } });
  const add = (phone, media) => db.prepare("INSERT INTO wa_messages (user_id, wa_id, phone, name, direction, body, status, at, media) VALUES (?, ?, ?, '', 'in', '[audio]', 'received', ?, ?)").run(id, phone + media, phone, Date.now(), media);
  add('2347001', 'm1');
  await assistant.respond(id, '2347001');
  assert.deepEqual(out, ['NGN 15,000']);
  assert.equal(prompt.at(-1).content, '🎤 How much is the bag');
  add('2347002', 'bad');
  await assistant.respond(id, '2347002');
  assert.equal(out.length, 1);
  assert.match(db.prepare("SELECT needs FROM wa_chats WHERE phone = '2347002'").get().needs, /could not hear/);
});
