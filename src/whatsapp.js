'use strict';
/* WhatsApp inbox (Meta Cloud API). One number, set in .env, belonging to the owner account (ADMIN_EMAIL). */
const crypto = require('crypto');
const express = require('express');
const { readAi, createAssistant } = require('./ai');

const DAY_MS = 24 * 60 * 60 * 1000;
const RANK = { sent: 1, delivered: 2, read: 3, failed: 4 };

function readConfig(o = {}) {
  const pick = (name) => String(o[name] ?? process.env[name] ?? '').trim();
  return {
    token: pick('WHATSAPP_TOKEN'),
    phoneId: pick('WHATSAPP_PHONE_ID'),
    appSecret: pick('WHATSAPP_APP_SECRET'),
    verifyToken: pick('WHATSAPP_VERIFY_TOKEN'),
    version: pick('WHATSAPP_API_VERSION') || 'v25.0',
  };
}

const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

function textOf(m) {
  if (m.type === 'text') return m.text && m.text.body;
  if (m.type === 'button') return m.button && m.button.text;
  const caption = m[m.type] && m[m.type].caption;
  return `[${m.type}]${caption ? ` ${caption}` : ''}`; // voice notes are written out later by the AI
}

/* Meta calls these. Must be mounted before express.json so the signature can be checked on the raw bytes. */
function mountWebhook(app, { db, config, ownerEmail, onMessage, onHost = () => {} }) {
  app.get('/webhooks/whatsapp', (req, res) => {
    const q = req.query;
    if (config.verifyToken && q['hub.mode'] === 'subscribe' && same(q['hub.verify_token'] || '', config.verifyToken)) {
      console.log('WhatsApp: Meta verified the webhook.');
      return res.type('text/plain').send(String(q['hub.challenge'] || ''));
    }
    return res.sendStatus(403);
  });

  app.post('/webhooks/whatsapp', express.raw({ type: () => true, limit: '1mb' }), (req, res) => {
    const expected = `sha256=${crypto.createHmac('sha256', config.appSecret).update(Buffer.isBuffer(req.body) ? req.body : '').digest('hex')}`;
    if (!config.appSecret || !same(req.get('x-hub-signature-256') || '', expected)) {
      console.log('WhatsApp: rejected a message with a wrong signature (check WHATSAPP_APP_SECRET).');
      return res.sendStatus(401);
    }
    onHost(req.get('host'));
    let body;
    try { body = JSON.parse(req.body.toString('utf8')); } catch { return res.sendStatus(400); }
    const owner = db.prepare('SELECT id FROM users WHERE lower(email) = ? AND email_verified = 1').get(ownerEmail);
    if (!owner) {
      console.log('WhatsApp: no verified account matches ADMIN_EMAIL, so the message was not saved.');
      return res.sendStatus(200);
    }
    const add = db.prepare('INSERT OR IGNORE INTO wa_messages (user_id, wa_id, phone, name, direction, body, status, at, media) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const status = db.prepare("SELECT status FROM wa_messages WHERE wa_id = ? AND direction = 'out'");
    const setStatus = db.prepare('UPDATE wa_messages SET status = ? WHERE wa_id = ?');
    for (const entry of [].concat(body.entry || [])) {
      for (const change of [].concat((entry && entry.changes) || [])) {
        const v = (change && change.value) || {};
        if (!v.metadata || v.metadata.phone_number_id !== config.phoneId) continue;
        for (const m of [].concat(v.messages || [])) {
          if (!m || !m.id || !m.from) continue;
          const contact = [].concat(v.contacts || []).find((c) => c.wa_id === m.from);
          const metaTime = Number(m.timestamp) > 0 ? Number(m.timestamp) * 1000 : Date.now();
          // Meta's times are whole seconds; for fresh messages use our own clock so they stay after our replies.
          const fresh = Date.now() - metaTime < 10 * 60 * 1000;
          const at = fresh ? Date.now() : metaTime;
          const added = add.run(owner.id, m.id, String(m.from), String((contact && contact.profile && contact.profile.name) || '').slice(0, 100),
            'in', String(textOf(m) || '').slice(0, 4096), 'received', at, m.type === 'audio' ? String((m.audio && m.audio.id) || '') : '').changes;
          if (added) {
            console.log('WhatsApp: a new message arrived.');
            // Old messages that Meta delivers late are not answered automatically.
            if (fresh) onMessage(owner.id, String(m.from));
          }
        }
        for (const s of [].concat(v.statuses || [])) {
          const row = s && status.get(s.id);
          if (row && (RANK[s.status] || 0) > (RANK[row.status] || 0)) setStatus.run(s.status, s.id);
        }
      }
    }
    return res.sendStatus(200);
  });
}

/* One way of sending, used by both the owner and the AI. */
function createSender({ db, config, fetchFn }) {
  return async function send(phone, text, { userId, ai } = {}) {
    let data;
    let ok;
    try {
      const r = await fetchFn(`https://graph.facebook.com/${config.version}/${encodeURIComponent(config.phoneId)}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${config.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: phone, type: 'text', text: { body: text } }),
        signal: AbortSignal.timeout(15000),
      });
      ok = r.ok;
      data = await r.json();
    } catch {
      throw Object.assign(new Error('Could not reach WhatsApp'), { code: 'offline' });
    }
    const id = data && data.messages && data.messages[0] && data.messages[0].id;
    if (!ok || !id) {
      const err = (data && data.error) || {};
      console.log(`WhatsApp: Meta refused a message (${err.code || '?'}: ${err.message || 'no reason given'}).`);
      throw Object.assign(new Error(err.message || 'WhatsApp refused the message'), { code: err.code === 190 ? 'token_expired' : 'refused' });
    }
    if (userId) {
      db.prepare("INSERT OR IGNORE INTO wa_messages (user_id, wa_id, phone, name, direction, body, status, at, ai) VALUES (?, ?, ?, '', 'out', ?, 'sent', ?, ?)")
        .run(userId, id, phone, text, Date.now(), ai ? 1 : 0);
    }
  };
}

/* Downloads a voice note from Meta. */
function createMediaFetcher({ config, fetchFn }) {
  return async function fetchMedia(id) {
    const opts = () => ({ headers: { authorization: `Bearer ${config.token}` }, signal: AbortSignal.timeout(20000) });
    const info = await fetchFn(`https://graph.facebook.com/${config.version}/${encodeURIComponent(id)}`, opts());
    const meta = await info.json();
    if (!info.ok || !/^https:\/\//.test(meta.url || '')) throw new Error((meta.error && meta.error.message) || 'WhatsApp did not give the file');
    if (Number(meta.file_size) > 10 * 1024 * 1024) throw new Error('The voice note is too long');
    const file = await fetchFn(meta.url, opts());
    if (!file.ok) throw new Error('Could not download the voice note');
    return { data: Buffer.from(await file.arrayBuffer()), type: meta.mime_type };
  };
}

/* The dashboard calls these. */
function mountInbox(app, { db, config, ownerEmail, send, assistant, ai, requireUser, requireCsrf, preview = false }) {
  const isOwner = (u) => ownerEmail !== '' && u.email.toLowerCase() === ownerEmail && u.email_verified === 1;
  const connected = () => preview || Boolean(config.token && config.phoneId && config.appSecret && config.verifyToken);
  const fail = (res, code, status = 400, detail) => res.status(status).json({ code, detail, error: 'That did not work.' });
  const ownerOnly = (req, res, next) => (isOwner(req.currentUser) ? next() : fail(res, 'not_connected', 403));
  const settings = (id) => db.prepare('SELECT mode, notes, error FROM ai_settings WHERE user_id = ?').get(id) || { mode: 'off', notes: '', error: '' };
  const lastIn = (id, phone) => db.prepare("SELECT MAX(at) AS at FROM wa_messages WHERE user_id = ? AND phone = ? AND direction = 'in'").get(id, phone).at;

  app.get('/api/inbox', requireUser, (req, res) => {
    const owner = isOwner(req.currentUser);
    const id = req.currentUser.id;
    const rows = owner
      ? db.prepare('SELECT id, phone, name, direction, body, status, at, ai FROM wa_messages WHERE user_id = ? ORDER BY at DESC, id DESC LIMIT 500').all(id).reverse()
      : [];
    res.json({
      owner, connected: owner && connected(), canEdit: true, items: rows,
      ai: owner ? { ...settings(id), ready: preview || Boolean(ai.key), model: ai.model } : null,
      chats: owner ? db.prepare('SELECT phone, paused, needs, draft FROM wa_chats WHERE user_id = ?').all(id) : [],
    });
  });

  app.put('/api/inbox/ai', requireCsrf, requireUser, ownerOnly, (req, res) => {
    const id = req.currentUser.id;
    const body = req.body || {};
    const old = settings(id);
    const mode = body.mode === undefined ? old.mode : body.mode;
    if (!['off', 'draft', 'auto'].includes(mode)) return fail(res, 'bad_mode');
    if (mode !== 'off' && !ai.key) return fail(res, 'ai_no_key');
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 4000) : old.notes;
    db.prepare("INSERT INTO ai_settings (user_id, mode, notes) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET mode = excluded.mode, notes = excluded.notes, error = ''").run(id, mode, notes);
    return res.json({ ok: true });
  });

  app.post('/api/inbox/chat', requireCsrf, requireUser, ownerOnly, (req, res) => {
    const phone = String((req.body && req.body.phone) || '').replace(/\D/g, '');
    if (!phone) return fail(res, 'empty');
    assistant.set(req.currentUser.id, phone, req.body.paused ? { paused: 1, draft: '' } : { paused: 0, needs: '' });
    return res.json({ ok: true });
  });

  app.post('/api/inbox/draft', requireCsrf, requireUser, ownerOnly, async (req, res) => {
    const phone = String((req.body && req.body.phone) || '').replace(/\D/g, '');
    try {
      const answer = await assistant.generate(req.currentUser.id, phone);
      if (!answer) return fail(res, 'nothing_to_answer');
      assistant.set(req.currentUser.id, phone, { draft: answer.reply, needs: answer.handover ? answer.reason || 'check this one' : '' });
      return res.json({ ok: true });
    } catch (e) {
      return fail(res, e.code || 'ai_refused', 502, e.message);
    }
  });

  app.post('/api/inbox/reply', requireCsrf, requireUser, async (req, res, next) => {
    try {
      if (!isOwner(req.currentUser) || !connected()) return fail(res, 'not_connected', 403);
      const id = req.currentUser.id;
      const phone = String((req.body && req.body.phone) || '');
      const text = String((req.body && req.body.text) || '').trim();
      if (!text || text.length > 4096) return fail(res, 'empty');
      const last = lastIn(id, phone);
      if (!last || Date.now() - last > DAY_MS) return fail(res, 'window_closed');
      const chat = db.prepare('SELECT draft FROM wa_chats WHERE user_id = ? AND phone = ?').get(id, phone);
      try {
        await send(phone, text, { userId: id, ai: Boolean(chat && chat.draft === text) });
      } catch (e) {
        return fail(res, e.code || 'refused', 502, e.message);
      }
      // When the AI answers on its own and the owner steps in, the owner has taken over this chat.
      assistant.set(id, phone, settings(id).mode === 'auto' ? { paused: 1, needs: '', draft: '' } : { needs: '', draft: '' });
      return res.status(201).json({ ok: true });
    } catch (e) {
      return next(e);
    }
  });

  app.post('/api/products/suggest-name', requireUser, requireCsrf, ownerOnly, express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '2mb' }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) return fail(res, 'photo_type');
    try {
      return res.json(await assistant.suggestName(req.body, req.get('content-type')));
    } catch (e) {
      return fail(res, e.code || 'ai_refused', 502, e.message);
    }
  });
}

module.exports = { readConfig, readAi, createAssistant, createSender, createMediaFetcher, mountWebhook, mountInbox };
