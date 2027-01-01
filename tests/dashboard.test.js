'use strict';

/*
 * Tests for business setup, the 2-day trial, dashboard access rules,
 * trial-end write gating, plan-preference handling and DB migration.
 * Run with:  npm test
 * Uses its own temporary database + fake mailer (fresh rate-limit state).
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createApp } = require('../src/app');
const { openDatabase } = require('../src/db');

let server;
let base;
let db;
let tmpDir;
let sentMail = [];

function makeClient() {
  const jar = new Map();
  async function request(method, urlPath, { body, csrf = true, redirect = 'follow' } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (csrf && method === 'POST') {
      if (!client.csrfToken) await client.getCsrf();
      if (client.csrfToken) headers['x-csrf-token'] = client.csrfToken;
    }
    if (jar.size) headers.cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(base + urlPath, {
      method, headers,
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
    try { json = JSON.parse(text); } catch { /* html */ }
    if (json && json.csrfToken) client.csrfToken = json.csrfToken;
    return { status: res.status, json, text, location: res.headers.get('location') };
  }
  const client = {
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
  };
  return client;
}

function extractToken(mail) {
  const m = /token=([A-Za-z0-9_-]+)/.exec(mail.text || '');
  assert.ok(m, 'email should contain a token link');
  return m[1];
}

function latestVerifyMail(email, fromIndex = 0) {
  const mails = sentMail.slice(fromIndex).filter((m) => m.to === email && /verify-email/.test(m.text));
  assert.ok(mails.length, `a verification email for ${email} should exist`);
  return mails[mails.length - 1];
}

async function signup(client, overrides = {}) {
  const start = sentMail.length;
  const body = {
    fullName: 'Adaeze Obi', email: 'ada@example.com', password: 'Password123!',
    country: 'NG', plan: 'company', ...overrides,
  };
  const r = await client.post('/api/auth/signup', body);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { body, start, response: r };
}

async function verifyLatest(client, email, fromIndex) {
  const token = extractToken(latestVerifyMail(email, fromIndex));
  const r = await client.get(`/verify-email?token=${token}`, { redirect: 'manual', csrf: false });
  assert.equal(r.status, 302);
  assert.match(r.location || '', /verified=1/);
}

const validBusiness = {
  businessName: 'Ada Fashion House',
  country: 'NG',
  currency: 'NGN',
  whatTheySell: 'Handmade bags and shoes',
  whatsappNumber: '+234 801-234 5678',
};

let adaClient;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kynvix-dash-test-'));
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

test('dashboard page is served, but its API requires login', async () => {
  const client = makeClient();
  const page = await client.get('/dashboard');
  assert.equal(page.status, 200);
  assert.match(page.text, /Products/);
  assert.match(page.text, /id="setupForm"/);
  assert.match(page.text, /id="statProducts"/);

  const home = await client.get('/api/dashboard/home');
  assert.equal(home.status, 401);
  assert.equal(home.json.code, 'auth_required');

  const biz = await client.get('/api/business');
  assert.equal(biz.status, 401);
});

test('unverified users cannot open the dashboard or save a business; resend-verification works', async () => {
  adaClient = makeClient();
  const { start } = await signup(adaClient, { email: 'ada@example.com', plan: 'company' });

  const home = await adaClient.get('/api/dashboard/home');
  assert.equal(home.status, 403);
  assert.equal(home.json.code, 'email_not_verified');

  const bizPost = await adaClient.post('/api/business', validBusiness);
  assert.equal(bizPost.status, 403);
  assert.equal(bizPost.json.code, 'email_not_verified');

  const beforeResend = sentMail.length;
  const resend = await adaClient.post('/api/auth/resend-verification', {});
  assert.equal(resend.status, 200, JSON.stringify(resend.json));
  assert.ok(sentMail.length > beforeResend, 'a new verification email was sent');

  await verifyLatest(adaClient, 'ada@example.com', start);

  const after = await adaClient.get('/api/dashboard/home');
  assert.equal(after.status, 200, JSON.stringify(after.json));
  assert.equal(after.json.setupRequired, true);
  assert.equal(after.json.business, null);
  assert.equal(after.json.trial.status, 'needs-setup');
  assert.deepEqual(after.json.stats, { products: 0, customers: 0, orders: 0, payments: 0, paymentsReceivedCents: 0 });
});

test('business setup validates input on the server', async () => {
  const r = await adaClient.post('/api/business', {
    businessName: 'A', country: 'Nigeria', currency: 'NG', whatTheySell: 'hi', whatsappNumber: 'abc',
  });
  assert.equal(r.status, 400);
  assert.ok(r.json.fields.businessName);
  assert.ok(r.json.fields.country);
  assert.ok(r.json.fields.currency);
  assert.ok(r.json.fields.whatTheySell);
  assert.ok(r.json.fields.whatsappNumber);
  const count = db.prepare('SELECT COUNT(*) AS c FROM businesses').get().c;
  assert.equal(count, 0);
});

test('saving business setup starts a 2-day trial; plan preference grants no paid access', async () => {
  const startedBefore = Date.now();
  const r = await adaClient.post('/api/business', validBusiness);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.setupComplete, true);
  assert.equal(r.json.business.businessName, 'Ada Fashion House');
  assert.equal(r.json.business.country, 'NG');
  assert.equal(r.json.business.currency, 'NGN');
  assert.equal(r.json.business.whatTheySell, 'Handmade bags and shoes');
  assert.equal(r.json.business.whatsappNumber, '+2348012345678', 'WhatsApp number is normalised');
  assert.equal(r.json.trial.status, 'active');
  assert.equal(r.json.trial.daysLeft, 2);

  const ends = new Date(r.json.trial.endsAt).getTime();
  assert.ok(ends > startedBefore + 47 * 3600 * 1000, 'trial ends about 48h after setup');
  assert.ok(ends <= Date.now() + 48 * 3600 * 1000 + 5000, 'trial ends about 48h after setup');

  const home = await adaClient.get('/api/dashboard/home');
  assert.equal(home.status, 200);
  assert.equal(home.json.entitlement.planPreference, 'company', 'sign-up plan is kept as a preference');
  assert.equal(home.json.entitlement.hasPaidAccess, false, 'preference alone unlocks nothing paid');
  assert.equal(home.json.entitlement.canAdd, true);
  assert.deepEqual(home.json.stats, { products: 0, customers: 0, orders: 0, payments: 0, paymentsReceivedCents: 0 });

  const biz = await adaClient.get('/api/business');
  assert.equal(biz.json.business.businessName, 'Ada Fashion House');

  // editing while the trial is active works, and does NOT extend the trial
  const upd = await adaClient.post('/api/business', { ...validBusiness, businessName: 'Ada Fashion House Ltd' });
  assert.equal(upd.status, 200, JSON.stringify(upd.json));
  assert.equal(upd.json.business.businessName, 'Ada Fashion House Ltd');
  assert.equal(upd.json.trial.endsAt, r.json.trial.endsAt, 'trial end date is unchanged by edits');
  assert.equal(upd.json.trial.startedAt, r.json.trial.startedAt, 'trial start date is unchanged by edits');
});

test('after the trial ends the user can still view data but cannot add/change until upgrade', async () => {
  // simulate the passage of time by moving trial_ends_at into the past
  db.prepare("UPDATE businesses SET trial_ends_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')").run();

  const home = await adaClient.get('/api/dashboard/home');
  assert.equal(home.status, 200, 'dashboard stays viewable after trial ends');
  assert.equal(home.json.trial.status, 'ended');
  assert.equal(home.json.trial.daysLeft, 0);
  assert.equal(home.json.entitlement.canAdd, false);
  assert.equal(home.json.entitlement.hasPaidAccess, false, 'even a Company preference does not unlock paid features');
  assert.equal(home.json.business.businessName, 'Ada Fashion House Ltd', 'saved data is still visible');

  const edit = await adaClient.post('/api/business', { ...validBusiness, businessName: 'Should Not Save' });
  assert.equal(edit.status, 403);
  assert.equal(edit.json.code, 'trial_ended');

  const biz = await adaClient.get('/api/business');
  assert.equal(biz.json.business.businessName, 'Ada Fashion House Ltd', 'blocked edit did not change stored data');
});

test('each verified user only sees their own business', async () => {
  const client = makeClient();
  const { start } = await signup(client, {
    fullName: 'Brian Otieno', email: 'brian@example.com', password: 'Password123!', country: 'KE', plan: 'trial',
  });
  await verifyLatest(client, 'brian@example.com', start);

  const home = await client.get('/api/dashboard/home');
  assert.equal(home.status, 200);
  assert.equal(home.json.setupRequired, true);
  assert.equal(home.json.business, null, 'must not see another user\u2019s business');

  const save = await client.post('/api/business', {
    businessName: 'Brian Electronics', country: 'KE', currency: 'KES',
    whatTheySell: 'Phones and accessories', whatsappNumber: '+254712345678',
  });
  assert.equal(save.status, 201, JSON.stringify(save.json));

  const again = await client.get('/api/dashboard/home');
  assert.equal(again.json.business.businessName, 'Brian Electronics');
  assert.equal(again.json.trial.status, 'active');
});

test('opening a new-schema database preserves existing users (migration is additive)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kynvix-migrate-test-'));
  const file = path.join(dir, 'old.db');
  try {
    // create a database with ONLY the old users table and one existing user
    const Database = require('better-sqlite3');
    const old = new Database(file);
    old.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT, full_name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL,
        country TEXT NOT NULL, plan TEXT NOT NULL,
        email_verified INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        last_login_at TEXT
      );`);
    old.prepare('INSERT INTO users (full_name, email, password_hash, country, plan, email_verified) VALUES (?, ?, ?, ?, ?, 1)')
      .run('Existing User', 'existing@example.com', '$argon2id$fake', 'NG', 'small');
    old.close();

    // now open it with the new code — old data must survive, new tables appear
    const migrated = openDatabase(file);
    const user = migrated.prepare('SELECT email, plan FROM users WHERE email = ?').get('existing@example.com');
    assert.deepEqual(user, { email: 'existing@example.com', plan: 'small' });
    const tables = migrated.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    for (const t of ['businesses', 'products', 'customers', 'orders', 'payments']) {
      assert.ok(tables.includes(t), `${t} table created by migration`);
    }
    assert.equal(migrated.prepare('SELECT COUNT(*) AS c FROM businesses').get().c, 0);
    migrated.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
