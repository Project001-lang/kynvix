'use strict';

const crypto = require('crypto');
const argon2 = require('argon2');

/** Argon2id password hashing (never store plain passwords). */
async function hashPassword(password) {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456, // ~19 MB
    timeCost: 2,
    parallelism: 1,
  });
}

async function verifyPassword(hash, password) {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

/** Random opaque token (sessions, email links, CSRF). */
function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

/** We only store SHA-256 hashes of tokens in the database. */
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

function buildCookie(name, value, { httpOnly = false, maxAge = 0, secure = false } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Lax'];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (maxAge !== undefined) parts.push(`Max-Age=${Math.floor(maxAge)}`);
  return parts.join('; ');
}

function setCookie(res, name, value, options) {
  res.append('Set-Cookie', buildCookie(name, value, options));
}

function clearCookie(res, name, options = {}) {
  res.append('Set-Cookie', buildCookie(name, '', { ...options, maxAge: 0 }));
}

const SESSION_COOKIE = 'kx_session';
const CSRF_COOKIE = 'kx_csrf';

module.exports = {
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
};
