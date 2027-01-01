'use strict';

/*
 * Tests for sign-up / login / verify / lockout / forgot-reset / admin.
 * Run with:  npm test
 * Uses Node's built-in test runner + fetch — no extra test framework.
 * A temporary SQLite file and a fake mailer are used, so no real email
 * is sent and your real database is never touched.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createApp } = require('../src/app');

let server;
let base;
let db;
let tmpDir;
let sentMail = [];
let jarSeq = 0;

/** Tiny cookie jar client (keeps cookies per "browser"). */
function makeClient() {
  const jar = new Map();
  const id = ++jarSeq;

  async function request(method, urlPath, { body, csrf = true, redirect = 'follow' } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (csrf && method === 'POST') {
      if (!client.csrfToken) await client.getCsrf();
      if (client.csrfToken) headers['x-csrf-token'] = client.csrfToken;
    }
    if (jar.size) headers.cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(base + urlPath, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect,
    });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const pair = sc.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html pages */ }
    if (json && json.csrfToken) client.csrfToken = json.csrfToken; // server rotates token after auth
    return { status: res.status, json, text, headers: res.headers, location: res.headers.get('location') };
  }

  const client = {
    id,
    csrfToken: null,
    jar,
    request,
    get: (p, o) => request('GET', p, o),
    post: (p, body, o) => request('POST', p, { ...o, body }),
    async getCsrf() {
      const r = await request('GET', '/api/csrf', { csrf: false });
      if (r.json && r.json.csrfToken) client.csrfToken = r.json.csrfToken;
      return r;
    },
    cookie(name) { return jar.get(name); },
  };
  return client;
}

function extractToken(mail) {
  const m = /token=([A-Za-z0-9_-]+)/.exec(mail.text || '');
  assert.ok(m, 'email should contain a token link');
  return m[1];
}

const validUser = {
  fullName: 'Adaeze Obi',
  email: 'ada@example.com',
  password: 'Password123!',
  country: 'NG',
  plan: 'business',
};

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kynvix-test-'));
  const created = createApp({
    dbPath: path.join(tmpDir, 'test.db'),
    adminEmail: 'owner@example.com',
    appUrl: 'http://127.0.0.1',
    secureCookies: false,
    mailer: {
      via: 'test',
      async sendEmail(mail) { sentMail.push(mail); return { delivered: true, printed: false }; },
    },
  });
  db = created.db;
  server = created.app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
  if (db) db.close();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('landing page is served', async () => {
  const client = makeClient();
  const r = await client.get('/');
  assert.equal(r.status, 200);
  assert.match(r.text, /Kynvix/);
  assert.match(r.text, /id="authModal"/);
  assert.match(r.text, /data-plan="business"/);
});

test('sign up validates input on the server', async () => {
  const client = makeClient();
  const r = await client.post('/api/auth/signup', {
    fullName: 'A', email: 'not-an-email', password: 'short', country: 'Nigeria', plan: 'gold',
  });
  assert.equal(r.status, 400);
  assert.ok(r.json.fields.fullName);
  assert.ok(r.json.fields.email);
  assert.ok(r.json.fields.password);
  assert.ok(r.json.fields.country);
  assert.ok(r.json.fields.plan);
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  assert.equal(count, 0);
});

test('sign up succeeds, hashes the password, emails verification + owner notification', async () => {
  sentMail = [];
  const client = makeClient();
  const r = await client.post('/api/auth/signup', validUser);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.user.email, validUser.email);
  assert.equal(r.json.user.plan, 'business');
  assert.equal(r.json.user.country, 'NG');
  assert.equal(r.json.user.emailVerified, false);
  assert.ok(client.cookie('kx_session'), 'session cookie set');

  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(validUser.email);
  assert.ok(row.password_hash.startsWith('$argon2id'), 'password is Argon2-hashed');
  assert.ok(!row.password_hash.includes(validUser.password), 'plain password is not stored');

  const verifyMail = sentMail.find((m) => m.to === validUser.email);
  assert.ok(verifyMail, 'verification email sent to the new user');
  const ownerMail = sentMail.find((m) => m.to === 'owner@example.com');
  assert.ok(ownerMail, 'owner notification email sent');
  assert.match(ownerMail.text, /business/);
});

test('duplicate sign up is rejected', async () => {
  const client = makeClient();
  const r = await client.post('/api/auth/signup', validUser);
  assert.equal(r.status, 409);
  assert.match(r.json.error, /already exists/i);
});

test('email verification link marks the account verified', async () => {
  const mail = sentMail.find((m) => m.to === validUser.email);
  const token = extractToken(mail);
  const client = makeClient();
  const r = await client.get(`/verify-email?token=${token}`, { redirect: 'manual', csrf: false });
  assert.equal(r.status, 302);
  assert.match(r.location || '', /verified=1/);

  const row = db.prepare('SELECT email_verified FROM users WHERE email = ?').get(validUser.email);
  assert.equal(row.email_verified, 1);

  // reuse of the same link now fails
  const again = await client.get(`/verify-email?token=${token}`, { redirect: 'manual', csrf: false });
  assert.match(again.location || '', /verified=error/);
});

test('login with wrong password fails, then correct password works and /me returns the user', async () => {
  const client = makeClient();
  const wrong = await client.post('/api/auth/login', { email: validUser.email, password: 'WrongPass123!' });
  assert.equal(wrong.status, 401);
  assert.match(wrong.json.error, /invalid email or password/i);

  const ok = await client.post('/api/auth/login', { email: validUser.email, password: validUser.password });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.user.email, validUser.email);
  assert.ok(client.cookie('kx_session'), 'httpOnly session cookie set on login');

  const me = await client.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.json.user.email, validUser.email);

  const out = await client.post('/api/auth/logout', {});
  assert.equal(out.status, 200);
  const meAfter = await client.get('/api/auth/me');
  assert.equal(meAfter.status, 401);
});

test('login is locked after too many failed attempts', async () => {
  const signupClient = makeClient();
  const su = await signupClient.post('/api/auth/signup', {
    fullName: 'Lock Test', email: 'lock@example.com', password: 'Password123!', country: 'GH', plan: 'trial',
  });
  assert.equal(su.status, 201);

  const client = makeClient();
  let last;
  for (let i = 0; i < 5; i++) {
    last = await client.post('/api/auth/login', { email: 'lock@example.com', password: 'nope-nope-nope' });
  }
  assert.equal(last.status, 429);
  // even the correct password is refused while locked
  const locked = await client.post('/api/auth/login', { email: 'lock@example.com', password: 'Password123!' });
  assert.equal(locked.status, 429);
});

test('requests without a CSRF token are rejected', async () => {
  const client = makeClient();
  const r = await client.post('/api/auth/login', { email: validUser.email, password: validUser.password }, { csrf: false });
  assert.equal(r.status, 403);
});

test('forgot password + reset password flow works end to end', async () => {
  sentMail = [];
  const client = makeClient();
  const su = await client.post('/api/auth/signup', {
    fullName: 'Reset Test', email: 'reset@example.com', password: 'OldPassword1!', country: 'KE', plan: 'small',
  });
  assert.equal(su.status, 201);

  const forgot = await client.post('/api/auth/forgot-password', { email: 'reset@example.com' });
  assert.equal(forgot.status, 200);
  const mail = sentMail.filter((m) => m.to === 'reset@example.com').pop();
  assert.ok(mail, 'reset email sent');
  const token = extractToken(mail);

  const reset = await client.post('/api/auth/reset-password', { token, password: 'NewPassword2!' });
  assert.equal(reset.status, 200, JSON.stringify(reset.json));

  // old password no longer works, new one does
  const c2 = makeClient();
  const oldLogin = await c2.post('/api/auth/login', { email: 'reset@example.com', password: 'OldPassword1!' });
  assert.equal(oldLogin.status, 401);
  const newLogin = await c2.post('/api/auth/login', { email: 'reset@example.com', password: 'NewPassword2!' });
  assert.equal(newLogin.status, 200);

  // token cannot be reused
  const reuse = await c2.post('/api/auth/reset-password', { token, password: 'AnotherPass3!' });
  assert.equal(reuse.status, 400);
});

test('forgot password does not reveal whether an email exists', async () => {
  const client = makeClient();
  const r = await client.post('/api/auth/forgot-password', { email: 'nobody@example.com' });
  assert.equal(r.status, 200);
  assert.match(r.json.message, /If an account exists/);
});

test('admin page API: only the owner account can list sign-ups', async () => {
  // anonymous -> 401
  const anon = makeClient();
  const r1 = await anon.get('/api/admin/users');
  assert.equal(r1.status, 401);

  // regular user -> 403
  const regular = makeClient();
  const login = await regular.post('/api/auth/login', { email: validUser.email, password: validUser.password });
  assert.equal(login.status, 200);
  const r2 = await regular.get('/api/admin/users');
  assert.equal(r2.status, 403);

  // owner -> 200 with all sign-ups, including prior plans/dates
  const owner = makeClient();
  const su = await owner.post('/api/auth/signup', {
    fullName: 'Site Owner', email: 'owner@example.com', password: 'OwnerPass123!', country: 'NG', plan: 'company',
  });
  assert.equal(su.status, 201);
  // owner address is not trusted until its email is verified
  const early = await owner.get('/api/admin/users');
  assert.equal(early.status, 403);
  const ownerMail = sentMail.find((m) => m.to === 'owner@example.com' && /verify-email/.test(m.text));
  await owner.get(`/verify-email?token=${extractToken(ownerMail)}`, { redirect: 'manual', csrf: false });
  const r3 = await owner.get('/api/admin/users');
  assert.equal(r3.status, 200, JSON.stringify(r3.json));
  const emails = r3.json.users.map((u) => u.email);
  assert.ok(emails.includes('ada@example.com'));
  assert.ok(emails.includes('owner@example.com'));
  const ada = r3.json.users.find((u) => u.email === 'ada@example.com');
  assert.equal(ada.plan, 'business');
  assert.ok(ada.createdAt, 'sign-up date is returned');
  assert.equal(ada.emailVerified, true);
});
