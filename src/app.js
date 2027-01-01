'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');

const { openDatabase, PLANS } = require('./db');
const { createMailer } = require('./mailer');
const { mountCatalog } = require('./catalog');
const { mountOrders } = require('./orders');
const demoMode = require('./demo');
const { mountShop, validatePayment, savePayment, publicBase } = require('./shop');
const { readConfig, readAi, createAssistant, createSender, createMediaFetcher, mountWebhook, mountInbox } = require('./whatsapp');
const {
  hashPassword,
  verifyPassword,
  randomToken,
  hashToken,
  safeEqual,
  parseCookies,
  setCookie,
  clearCookie,
  SESSION_COOKIE,
  CSRF_COOKIE,
} = require('./security');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SESSION_DAYS = 7;
const VERIFY_HOURS = 24;
const RESET_HOURS = 1;

/* ------------------------------------------------------------------ */
/* small date helpers                                                  */
/* ------------------------------------------------------------------ */
const nowIso = () => new Date().toISOString();
function addHours(date, hours) {
  return new Date(date.getTime() + hours * 3600 * 1000).toISOString();
}
function isFuture(isoString, now = new Date()) {
  if (!isoString) return false;
  return new Date(isoString).getTime() > now.getTime();
}

/* ------------------------------------------------------------------ */
/* validation (always on the server, whatever the browser sent)        */
/* ------------------------------------------------------------------ */
function validateSignup(body) {
  const fields = {};
  const value = {};

  const fullName = typeof body.fullName === 'string' ? body.fullName.trim().replace(/\s+/g, ' ') : '';
  if (fullName.length < 2 || fullName.length > 100) fields.fullName = 'Please enter your full name (at least 2 characters).';
  value.fullName = fullName;

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !EMAIL_RE.test(email)) fields.email = 'Please enter a valid email address.';
  value.email = email;

  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 8 || password.length > 128) fields.password = 'Your password must be at least 8 characters long.';
  value.password = password;

  const country = typeof body.country === 'string' ? body.country.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(country)) fields.country = 'Please choose your country from the list.';
  value.country = country;

  const plan = typeof body.plan === 'string' && body.plan ? body.plan : 'trial';
  if (!PLANS.includes(plan)) fields.plan = 'Please choose a valid plan.';
  value.plan = plan;

  return { value, fields, ok: Object.keys(fields).length === 0 };
}

function validatePassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128;
}

function normalizeWhatsApp(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^\+?[0-9][0-9\s\-().]*$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return (trimmed.startsWith('+') ? '+' : '') + digits;
}

function validateBusiness(body) {
  const fields = {};
  const value = {};

  const businessName = typeof body.businessName === 'string' ? body.businessName.trim().replace(/\s+/g, ' ') : '';
  if (businessName.length < 2 || businessName.length > 100) fields.businessName = 'Please enter your business name (at least 2 characters).';
  value.businessName = businessName;

  const country = typeof body.country === 'string' ? body.country.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(country)) fields.country = 'Please choose your country from the list.';
  value.country = country;

  const currency = typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(currency)) fields.currency = 'Please choose a currency.';
  value.currency = currency;

  const whatTheySell = typeof body.whatTheySell === 'string' ? body.whatTheySell.trim() : '';
  if (whatTheySell.length < 3 || whatTheySell.length > 500) fields.whatTheySell = 'Tell customers briefly what you sell (at least 3 characters).';
  value.whatTheySell = whatTheySell;

  const whatsappNumber = normalizeWhatsApp(body.whatsappNumber);
  if (!whatsappNumber) fields.whatsappNumber = 'Please enter a valid WhatsApp number (country code + number).';
  value.whatsappNumber = whatsappNumber || '';

  return { value, fields, ok: Object.keys(fields).length === 0 };
}

/* ------------------------------------------------------------------ */
/* application factory (used by server.js and by the tests)            */
/* ------------------------------------------------------------------ */
function createApp(options = {}) {
  const rootDir = options.rootDir || path.join(__dirname, '..');
  const config = {
    adminEmail: String(options.adminEmail ?? process.env.ADMIN_EMAIL ?? '').trim().toLowerCase(),
    appUrl: String(options.appUrl ?? process.env.APP_URL ?? '').trim().replace(/\/+$/, ''),
    secureCookies: options.secureCookies ?? (process.env.NODE_ENV === 'production'),
    loginMaxAttempts: options.loginMaxAttempts ?? 5,
    loginLockMinutes: options.loginLockMinutes ?? 15,
    demo: options.demo ?? (process.env.DEMO_MODE === 'true'),
    contact: String(options.contactEmail ?? process.env.CONTACT_EMAIL ?? '').trim(),
  };
  // Render gives every service its public address.
  if (!config.appUrl) config.appUrl = String(process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');

  const db = openDatabase(options.dbPath || process.env.DATABASE_PATH || path.join(rootDir, 'data', 'kynvix.db'));
  const mailer = options.mailer || createMailer(options.smtp || {
    smtpHost: process.env.SMTP_HOST || '',
    smtpPort: process.env.SMTP_PORT || 587,
    smtpSecure: process.env.SMTP_SECURE === 'true',
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
    mailFrom: process.env.MAIL_FROM || 'Kynvix <no-reply@example.com>',
  });

  /* Prepared statements — every query is parameterised (no SQL injection). */
  const q = {
    userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    insertUser: db.prepare(
      'INSERT INTO users (full_name, email, password_hash, country, plan) VALUES (?, ?, ?, ?, ?)'
    ),
    markVerified: db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?'),
    updateLastLogin: db.prepare("UPDATE users SET last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"),
    setPassword: db.prepare('UPDATE users SET password_hash = ? WHERE id = ?'),
    insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
    sessionUser: db.prepare(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?`
    ),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    deleteExpiredSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    insertToken: db.prepare(
      'INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, ?)'
    ),
    tokenByHash: db.prepare('SELECT * FROM email_tokens WHERE token_hash = ? AND purpose = ?'),
    markTokenUsed: db.prepare("UPDATE email_tokens SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"),
    invalidateUserTokens: db.prepare(
      "UPDATE email_tokens SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = ? AND purpose = ? AND used_at IS NULL"
    ),
    deleteUserTokens: db.prepare('DELETE FROM email_tokens WHERE user_id = ?'),
    getAttempt: db.prepare('SELECT * FROM login_attempts WHERE email = ? AND ip = ?'),
    upsertAttempt: db.prepare(`
      INSERT INTO login_attempts (email, ip, failures, locked_until, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(email, ip) DO UPDATE SET
        failures = excluded.failures,
        locked_until = excluded.locked_until,
        updated_at = excluded.updated_at
    `),
    clearAttempt: db.prepare('DELETE FROM login_attempts WHERE email = ? AND ip = ?'),
    allUsers: db.prepare(
      `SELECT id, full_name, email, country, plan, email_verified, created_at, last_login_at
         FROM users ORDER BY created_at DESC, id DESC`
    ),
    businessByUser: db.prepare('SELECT * FROM businesses WHERE user_id = ?'),
    insertBusiness: db.prepare(
      `INSERT INTO businesses (user_id, business_name, country, currency, what_they_sell, whatsapp_number, trial_started_at, trial_ends_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ),
    updateBusiness: db.prepare(
      `UPDATE businesses
          SET business_name = ?, country = ?, currency = ?, what_they_sell = ?, whatsapp_number = ?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE user_id = ?`
    ),
    productsCount: db.prepare('SELECT COUNT(*) AS c FROM products WHERE user_id = ?'),
    customersCount: db.prepare('SELECT COUNT(*) AS c FROM customers WHERE user_id = ?'),
    ordersCount: db.prepare('SELECT COUNT(*) AS c FROM orders WHERE user_id = ?'),
    paymentsTotals: db.prepare(
      `SELECT COUNT(*) AS c, COALESCE(SUM(amount_cents), 0) AS total_cents
         FROM payments WHERE user_id = ? AND status = 'paid'`
    ),
  };

  const app = express();
  app.disable('x-powered-by');
  // Behind Render's proxy, use the visitor's own address for rate limits.
  app.set('trust proxy', process.env.RENDER ? 1 : false);
  if (config.demo) app.use(demoMode.readOnly);
  const whatsapp = readConfig(options.whatsapp);
  const ai = readAi(options.ai);
  const send = createSender({ db, config: whatsapp, fetchFn: options.waFetch || fetch });
  let publicHost = ''; // the address WhatsApp reaches us on
  const assistant = createAssistant({ db, cfg: ai, baseUrl: () => publicBase(config.appUrl, publicHost), fetchFn: options.aiFetch || fetch, send,
    fetchMedia: createMediaFetcher({ config: whatsapp, fetchFn: options.waFetch || fetch }),
    ownerAlert: String(options.ownerAlert ?? process.env.OWNER_ALERT_NUMBER ?? ''), delayMs: options.aiDelayMs });
  mountWebhook(app, { db, config: whatsapp, ownerEmail: config.adminEmail, onMessage: assistant.schedule, onHost: (h) => { publicHost = h; } });
  app.use(express.json({ limit: '16kb' }));

  /* Security headers (CSP still allows the landing page's own inline
     script/style and its two currency APIs). */
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "font-src 'self'",
        "connect-src 'self' https://api.country.is https://open.er-api.com",
        "frame-ancestors 'none'",
      ].join('; ')
    );
    next();
  });

  /* ------------------------------ helpers ------------------------------ */
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  function baseUrl(req) {
    if (config.appUrl) return config.appUrl;
    return `${req.protocol}://${req.get('host')}`;
  }

  function publicUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      fullName: row.full_name,
      email: row.email,
      country: row.country,
      plan: row.plan,
      emailVerified: row.email_verified === 1,
      isAdmin: config.adminEmail !== '' && row.email.toLowerCase() === config.adminEmail && row.email_verified === 1,
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at,
    };
  }

  function getSessionUser(req) {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE];
    if (!token) return null;
    q.deleteExpiredSessions.run(nowIso());
    return q.sessionUser.get(hashToken(token), nowIso()) || null;
  }

  function createSession(req, res, userId) {
    const token = randomToken(32);
    q.insertSession.run(hashToken(token), userId, addHours(new Date(), SESSION_DAYS * 24));
    setCookie(res, SESSION_COOKIE, token, {
      httpOnly: true,
      secure: config.secureCookies,
      maxAge: SESSION_DAYS * 24 * 3600,
    });
    return token;
  }

  function destroySession(req, res) {
    const cookies = parseCookies(req);
    if (cookies[SESSION_COOKIE]) q.deleteSession.run(hashToken(cookies[SESSION_COOKIE]));
    clearCookie(res, SESSION_COOKIE, { httpOnly: true, secure: config.secureCookies });
  }

  function issueCsrfToken(res) {
    const token = randomToken(32);
    setCookie(res, CSRF_COOKIE, token, { httpOnly: false, secure: config.secureCookies, maxAge: SESSION_DAYS * 24 * 3600 });
    return token;
  }

  function validCsrfToken(req) {
    const cookies = parseCookies(req);
    const fromCookie = cookies[CSRF_COOKIE] || '';
    const fromHeader = req.get('x-csrf-token') || '';
    return fromCookie.length >= 32 && safeEqual(fromCookie, fromHeader);
  }

  function requireCsrf(req, res, next) {
    if (!validCsrfToken(req)) {
      return res.status(403).json({ error: 'Security check failed. Please refresh the page and try again.' });
    }
    return next();
  }

  function makeEmailToken(userId, purpose, ttlHours) {
    const token = randomToken(32);
    q.insertToken.run(userId, purpose, hashToken(token), addHours(new Date(), ttlHours));
    return token;
  }

  async function safeSend(mail) {
    try {
      return await mailer.sendEmail(mail);
    } catch (err) {
      console.error('Failed to send email:', err.message);
      return { delivered: false, printed: false, error: err.message };
    }
  }

  function clientIp(req) {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }

  function recordFailedLogin(email, ip) {
    const now = new Date();
    const row = q.getAttempt.get(email, ip);
    let failures = 1;
    if (row && new Date(row.updated_at).getTime() > now.getTime() - config.loginLockMinutes * 60 * 1000) {
      failures = row.failures + 1;
    }
    const lockedUntil = failures >= config.loginMaxAttempts ? addHours(now, config.loginLockMinutes / 60) : null;
    q.upsertAttempt.run(email, ip, failures, lockedUntil, now.toISOString());
    return { failures, lockedUntil };
  }

  function requireAdmin(req, res, next) {
    const user = getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in first.' });
    if (!config.adminEmail || user.email.toLowerCase() !== config.adminEmail || user.email_verified !== 1) {
      return res.status(403).json({ error: 'This page is only for the site owner.' });
    }
    req.currentUser = user;
    return next();
  }

  function requireVerifiedUser(req, res, next) {
    const user = getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in first.', code: 'auth_required' });
    if (user.email_verified !== 1) {
      return res.status(403).json({ error: 'Please verify your email address before opening your dashboard.', code: 'email_not_verified' });
    }
    req.currentUser = user;
    return next();
  }

  function publicBusiness(row) {
    if (!row) return null;
    return {
      id: row.id,
      businessName: row.business_name,
      country: row.country,
      currency: row.currency,
      whatTheySell: row.what_they_sell,
      whatsappNumber: row.whatsapp_number,
      trialStartedAt: row.trial_started_at,
      trialEndsAt: row.trial_ends_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // The owner (ADMIN_EMAIL, verified) runs the site, so their trial never ends.
  function isOwnerId(userId) {
    const u = db.prepare('SELECT email, email_verified FROM users WHERE id = ?').get(userId);
    return Boolean(u) && config.adminEmail !== '' && u.email.toLowerCase() === config.adminEmail && u.email_verified === 1;
  }

  function trialInfo(business, userId) {
    if (!business) return { status: 'needs-setup', startedAt: null, endsAt: null, daysLeft: 0 };
    if (isOwnerId(userId)) return { status: 'owner', startedAt: business.trialStartedAt, endsAt: null, daysLeft: 0 };
    const ends = new Date(business.trialEndsAt);
    const now = new Date();
    const active = ends.getTime() > now.getTime();
    return {
      status: active ? 'active' : 'ended',
      startedAt: business.trialStartedAt,
      endsAt: business.trialEndsAt,
      daysLeft: active ? Math.max(0, Math.ceil((ends.getTime() - now.getTime()) / 86400000)) : 0,
    };
  }

  function dashboardStats(userId) {
    const totals = q.paymentsTotals.get(userId);
    return {
      products: q.productsCount.get(userId).c,
      customers: q.customersCount.get(userId).c,
      orders: q.ordersCount.get(userId).c,
      payments: totals.c,
      paymentsReceivedCents: totals.total_cents,
    };
  }

  const hits = new Map();
  const limit = (name, max) => (req, res, next) => {
    const key = `${name}:${clientIp(req)}`;
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((t) => now - t < 3600 * 1000);
    if (recent.length >= max) return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    hits.set(key, [...recent, now]);
    return next();
  };

  /* ------------------------------ pages ------------------------------ */
  const sendPage = (res, name, dashboard) => (config.demo
    ? res.type('html').send(demoMode.page(path.join(rootDir, name), config.contact, dashboard))
    : res.sendFile(path.join(rootDir, name)));
  app.get('/', (req, res) => sendPage(res, 'index.html', false));
  if (config.demo) {
    app.get('/demo', wrap(async (req, res) => {
      const userId = await demoMode.seed(db);
      issueCsrfToken(res);
      createSession(req, res, userId);
      res.redirect('/dashboard');
    }));
  }
  app.get('/admin', (req, res) => res.sendFile(path.join(rootDir, 'admin.html')));
  app.get('/dashboard', (req, res) => sendPage(res, 'dashboard.html', true));
  app.get('/favicon.ico', (req, res) => res.status(204).end());

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  app.get('/api/csrf', (req, res) => {
    const cookies = parseCookies(req);
    const existing = cookies[CSRF_COOKIE] || '';
    const token = /^[A-Za-z0-9_-]{32,}$/.test(existing) ? existing : issueCsrfToken(res);
    res.json({ csrfToken: token });
  });

  /* ------------------------------ sign up ------------------------------ */
  app.post('/api/auth/signup', requireCsrf, limit('signup', 10), wrap(async (req, res) => {
    const { value, fields, ok } = validateSignup(req.body || {});
    if (!ok) {
      return res.status(400).json({ error: 'Please fix the highlighted fields.', fields });
    }

    if (q.userByEmail.get(value.email)) {
      return res.status(409).json({
        error: 'An account with this email already exists. Try logging in instead.',
        fields: { email: 'This email is already registered.' },
      });
    }

    const passwordHash = await hashPassword(value.password);
    let userId;
    try {
      const info = q.insertUser.run(value.fullName, value.email, passwordHash, value.country, value.plan);
      userId = Number(info.lastInsertRowid);
    } catch (err) {
      if (String(err.code || '').startsWith('SQLITE_CONSTRAINT')) {
        return res.status(409).json({
          error: 'An account with this email already exists. Try logging in instead.',
          fields: { email: 'This email is already registered.' },
        });
      }
      throw err;
    }

    const user = q.userById.get(userId);
    const verifyToken = makeEmailToken(userId, 'verify', VERIFY_HOURS);
    const verifyLink = `${baseUrl(req)}/verify-email?token=${verifyToken}`;

    const mailResult = await safeSend({
      to: user.email,
      subject: 'Verify your Kynvix email',
      text: [
        `Hello ${user.full_name},`,
        '',
        'Welcome to Kynvix! Please verify your email address by opening this link:',
        '',
        verifyLink,
        '',
        `This link expires in ${VERIFY_HOURS} hours. If you did not create a Kynvix account, ignore this email.`,
      ].join('\n'),
    });

    if (config.adminEmail && config.adminEmail !== user.email) {
      await safeSend({
        to: config.adminEmail,
        subject: 'New Kynvix sign-up',
        text: [
          'A new user just signed up for Kynvix:',
          '',
          `Name:    ${user.full_name}`,
          `Email:   ${user.email}`,
          `Country: ${user.country}`,
          `Plan:    ${user.plan}`,
          `Date:    ${user.created_at}`,
          '',
          'See all sign-ups on the admin page: ' + `${baseUrl(req)}/admin`,
        ].join('\n'),
      });
    }

    const csrfToken = issueCsrfToken(res);
    createSession(req, res, userId);
    return res.status(201).json({
      message: 'Account created. Please check your email to verify your address.',
      emailMode: mailer.via === 'printed' ? 'printed' : 'sent',
      mailDelivered: Boolean(mailResult && mailResult.delivered),
      csrfToken,
      user: publicUser(user),
    });
  }));

  /* ------------------------------ verify email ------------------------------ */
  app.get('/verify-email', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const row = token ? q.tokenByHash.get(hashToken(token), 'verify') : null;
    if (!row || row.used_at || !isFuture(row.expires_at)) {
      return res.redirect('/?auth=login&verified=error');
    }
    const tx = db.transaction(() => {
      q.markTokenUsed.run(row.id);
      q.markVerified.run(row.user_id);
    });
    tx();
    return res.redirect('/?auth=login&verified=1');
  });

  app.post('/api/auth/resend-verification', requireCsrf, limit('verify-resend', 3), wrap(async (req, res) => {
    const user = getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in first.', code: 'auth_required' });
    if (user.email_verified === 1) return res.json({ message: 'Your email is already verified.' });
    q.invalidateUserTokens.run(user.id, 'verify');
    const token = makeEmailToken(user.id, 'verify', VERIFY_HOURS);
    const link = `${baseUrl(req)}/verify-email?token=${token}`;
    const mailResult = await safeSend({
      to: user.email,
      subject: 'Verify your Kynvix email',
      text: [
        `Hello ${user.full_name},`,
        '',
        'Please verify your email address by opening this link:',
        '',
        link,
        '',
        `This link expires in ${VERIFY_HOURS} hours. If you did not create a Kynvix account, ignore this email.`,
      ].join('\n'),
    });
    return res.json({
      message: 'Verification email sent. Please check your inbox.',
      emailMode: mailer.via === 'printed' ? 'printed' : 'sent',
      mailDelivered: Boolean(mailResult && mailResult.delivered),
    });
  }));

  /* ------------------------------ log in ------------------------------ */
  app.post('/api/auth/login', requireCsrf, wrap(async (req, res) => {
    const body = req.body || {};
    const fields = {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!EMAIL_RE.test(email) || email.length > 254) fields.email = 'Please enter a valid email address.';
    if (!password) fields.password = 'Please enter your password.';
    if (Object.keys(fields).length > 0) {
      return res.status(400).json({ error: 'Please fix the highlighted fields.', fields });
    }

    const ip = clientIp(req);
    const attempt = q.getAttempt.get(email, ip);
    if (attempt && attempt.locked_until && isFuture(attempt.locked_until)) {
      res.setHeader('Retry-After', Math.max(1, Math.ceil((new Date(attempt.locked_until) - new Date()) / 1000)));
      return res.status(429).json({ error: 'Too many failed login attempts. Please wait a few minutes and try again.' });
    }

    const user = q.userByEmail.get(email);
    const ok = user ? await verifyPassword(user.password_hash, password) : false;

    if (!ok) {
      const { failures, lockedUntil } = recordFailedLogin(email, ip);
      if (lockedUntil) {
        res.setHeader('Retry-After', Math.max(1, Math.ceil((new Date(lockedUntil) - new Date()) / 1000)));
        return res.status(429).json({ error: 'Too many failed login attempts. Please wait a few minutes and try again.' });
      }
      void failures;
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    q.clearAttempt.run(email, ip);
    q.updateLastLogin.run(user.id);
    const cookies = parseCookies(req);
    if (cookies[SESSION_COOKIE]) q.deleteSession.run(hashToken(cookies[SESSION_COOKIE]));
    const csrfToken = issueCsrfToken(res);
    createSession(req, res, user.id);
    const fresh = q.userById.get(user.id);
    return res.json({ message: 'Logged in.', csrfToken, user: publicUser(fresh) });
  }));

  /* ------------------------------ log out / me ------------------------------ */
  app.post('/api/auth/logout', requireCsrf, (req, res) => {
    destroySession(req, res);
    const csrfToken = issueCsrfToken(res);
    res.json({ message: 'Logged out.', csrfToken });
  });

  app.get('/api/auth/me', (req, res) => {
    const user = getSessionUser(req);
    if (!user) return res.status(401).json({ user: null });
    return res.json({ user: publicUser(user) });
  });

  /* ------------------------------ forgot / reset password ------------------------------ */
  app.post('/api/auth/forgot-password', requireCsrf, limit('forgot', 5), wrap(async (req, res) => {
    const body = req.body || {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !EMAIL_RE.test(email)) {
      return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: { email: 'Please enter a valid email address.' } });
    }

    const generic = { message: 'If an account exists for that email, a password reset link has been sent.' };
    const user = q.userByEmail.get(email);
    if (!user) return res.json(generic);

    q.invalidateUserTokens.run(user.id, 'reset');
    const token = makeEmailToken(user.id, 'reset', RESET_HOURS);
    const link = `${baseUrl(req)}/?auth=reset&token=${token}`;
    const mailResult = await safeSend({
      to: user.email,
      subject: 'Reset your Kynvix password',
      text: [
        `Hello ${user.full_name},`,
        '',
        'You asked to reset your Kynvix password. Open this link:',
        '',
        link,
        '',
        `This link expires in ${RESET_HOURS} hour. If you did not request this, ignore this email — your password will not change.`,
      ].join('\n'),
    });

    return res.json({ ...generic, emailMode: mailer.via === 'printed' ? 'printed' : 'sent', mailDelivered: Boolean(mailResult && mailResult.delivered) });
  }));

  app.post('/api/auth/reset-password', requireCsrf, wrap(async (req, res) => {
    const body = req.body || {};
    const fields = {};
    const token = typeof body.token === 'string' ? body.token : '';
    if (!token) fields.token = 'This reset link is missing its code. Please request a new link.';
    if (!validatePassword(body.password)) fields.password = 'Your password must be at least 8 characters long.';
    if (Object.keys(fields).length > 0) {
      return res.status(400).json({ error: 'Please fix the highlighted fields.', fields });
    }

    const row = q.tokenByHash.get(hashToken(token), 'reset');
    if (!row || row.used_at || !isFuture(row.expires_at)) {
      return res.status(400).json({ error: 'This reset link is invalid or has expired. Please request a new one.' });
    }

    const passwordHash = await hashPassword(body.password);
    const tx = db.transaction(() => {
      q.setPassword.run(passwordHash, row.user_id);
      q.markTokenUsed.run(row.id);
      q.deleteUserSessions.run(row.user_id);
      q.deleteUserTokens.run(row.user_id);
    });
    tx();
    const csrfToken = issueCsrfToken(res);
    return res.json({ message: 'Your password has been reset. Please log in with your new password.', csrfToken });
  }));

  /* -------------------- business setup, trial & dashboard -------------------- */
  app.get('/api/business', requireVerifiedUser, (req, res) => {
    const business = publicBusiness(q.businessByUser.get(req.currentUser.id));
    res.json({ business, trial: trialInfo(business, req.currentUser.id) });
  });

  app.post('/api/business', requireCsrf, requireVerifiedUser, wrap(async (req, res) => {
    const { value, fields, ok } = validateBusiness(req.body || {});
    if (!ok) return res.status(400).json({ error: 'Please fix the highlighted fields.', fields });

    const existing = publicBusiness(q.businessByUser.get(req.currentUser.id));
    if (existing) {
      const trial = trialInfo(existing, req.currentUser.id);
      if (trial.status === 'ended') {
        return res.status(403).json({
          error: 'Your free trial has ended. You can still view your data, but adding or changing information needs an upgrade.',
          code: 'trial_ended',
          trial,
        });
      }
      q.updateBusiness.run(value.businessName, value.country, value.currency, value.whatTheySell, value.whatsappNumber, req.currentUser.id);
      const business = publicBusiness(q.businessByUser.get(req.currentUser.id));
      return res.json({ message: 'Business updated.', business, trial: trialInfo(business, req.currentUser.id), setupComplete: true });
    }

    const payment = validatePayment(req.body || {});
    if (Object.keys(payment.fields).length) return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: payment.fields });

    const started = new Date();
    const ends = addHours(started, 48); // addHours already returns an ISO string
    q.insertBusiness.run(
      req.currentUser.id, value.businessName, value.country, value.currency,
      value.whatTheySell, value.whatsappNumber, started.toISOString(), ends
    );
    savePayment(db, req.currentUser.id, payment.value);
    const business = publicBusiness(q.businessByUser.get(req.currentUser.id));
    return res.status(201).json({
      message: 'Business saved. Your 2-day free trial has started.',
      business,
      trial: trialInfo(business, req.currentUser.id),
      setupComplete: true,
    });
  }));

  app.get('/api/dashboard/home', requireVerifiedUser, (req, res) => {
    const user = req.currentUser;
    const business = publicBusiness(q.businessByUser.get(user.id));
    const trial = trialInfo(business, user.id);
    return res.json({
      user: publicUser(user),
      business,
      setupRequired: !business,
      trial,
      entitlement: {
        // The plan chosen at sign-up is only a preference. It never grants
        // paid access by itself — paid access stays false until real
        // payment/subscription handling exists.
        planPreference: user.plan,
        hasPaidAccess: false,
        canAdd: !business || trial.status === 'active',
      },
      stats: dashboardStats(user.id),
    });
  });

  /* ------------------------------ admin ------------------------------ */
  app.get('/api/admin/users', requireAdmin, (req, res) => {
    const users = q.allUsers.all().map(publicUser);
    res.json({ users });
  });
  app.get('/api/admin/signups', requireAdmin, (req, res) => {
    const users = q.allUsers.all().map(publicUser);
    res.json({ users });
  });

  app.get('/dashboard-data.js', (req, res) => res.sendFile(path.join(rootDir, 'dashboard-data.js')));
  const dbFile = options.dbPath || process.env.DATABASE_PATH || path.join(rootDir, 'data', 'kynvix.db');
  const uploadDir = path.join(path.dirname(path.resolve(dbFile)), 'uploads');
  app.get('/dashboard-settings.js', (req, res) => res.sendFile(path.join(rootDir, 'dashboard-settings.js')));
  mountShop(app, { db, uploadDir, requireUser: requireVerifiedUser, requireCsrf, limit });
  const catalog = mountCatalog(app, {
    isOwnerId,
    db,
    uploadDir,
    requireUser: requireVerifiedUser,
    requireCsrf,
  });

  app.get('/dashboard-orders.js', (req, res) => res.sendFile(path.join(rootDir, 'dashboard-orders.js')));
  mountOrders(app, { db, requireUser: requireVerifiedUser, requireCsrf, ...catalog });

  app.get('/dashboard-inbox.js', (req, res) => res.sendFile(path.join(rootDir, 'dashboard-inbox.js')));
  mountInbox(app, { db, config: whatsapp, ownerEmail: config.demo ? demoMode.DEMO_EMAIL : config.adminEmail, preview: config.demo, send, assistant, ai, requireUser: requireVerifiedUser, requireCsrf });

  app.get('/privacy', (req, res) => {
    const contact = String(process.env.CONTACT_EMAIL || config.adminEmail || '').replace(/[&<>"]/g, '');
    res.type('html').send(fs.readFileSync(path.join(rootDir, 'privacy.html'), 'utf8').split('{{CONTACT}}').join(contact));
  });

  /* ------------------------------ 404 + errors ------------------------------ */
  app.use((req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found.' });
    return res.status(404).type('text').send('Not found.');
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'The server could not read that request. Please try again.' });
    }
    console.error(err);
    if (res.headersSent) return;
    return res.status(500).json({ error: 'Something went wrong on the server. Please try again in a moment.' });
  });

  // Build the demo shop at start-up, so its product page works straight away.
  const ready = config.demo ? demoMode.seed(db).catch((e) => console.error('Demo setup failed:', e.message)) : Promise.resolve();

  return {
    ready,
    app,
    db,
    config,
    close: () => db.close(),
  };
}

module.exports = { createApp, PLANS };
