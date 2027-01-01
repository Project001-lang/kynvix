'use strict';
/* Bargaining (Meta and the AI are both faked). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { nextPrice, undercuts } = require('../src/bargain');
const { createAssistant, readAi } = require('../src/ai');
const { openDatabase } = require('../src/db');

const item = { list: 500000, floor: 300000, current: 500000 };

test('the price comes down in steps and stops at the lowest', () => {
  const seen = [];
  let current = item.list;
  for (let i = 0; i < 6; i += 1) { current = nextPrice({ ...item, current }, null); seen.push(current / 100); }
  assert.deepEqual(seen, [4500, 4000, 3500, 3000, 3000, 3000]);
  assert.equal(nextPrice(item, 4800), 480000); // a better offer than our step is taken
  assert.equal(nextPrice(item, 1000), 450000); // a low offer only moves one step
  assert.equal(nextPrice({ ...item, current: 300000 }, 100), 300000);
});

test('a lower price written by the AI is caught; delivery fees are not', () => {
  const state = [{ ...item, current: 450000 }];
  assert.equal(undercuts('Okay, 3k is fine', state, []), true);
  assert.equal(undercuts('I can give it for 2,900', state, []), true);
  assert.equal(undercuts('Delivery is 2,000', state, [200000]), false);
  assert.equal(undercuts('You want 2 of them?', state, []), false);
});

test('a whole haggle: the server picks every price and the AI never sees the lowest', async () => {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO users (id, full_name, email, password_hash, country, plan) VALUES (1,'A','a@b.co','x','NG','trial')").run();
  db.prepare("INSERT INTO products (user_id, name, price_cents, currency, min_price_cents) VALUES (1,'Red bag',500000,'NGN',300000)").run();
  const say = db.prepare("INSERT INTO wa_messages (user_id, wa_id, phone, direction, body, status, at) VALUES (1,?,'234','in',?,'received',?)");
  let next;
  const prompts = [];
  const ai = createAssistant({ db, cfg: readAi({ ANTHROPIC_API_KEY: 'k', AI_PROVIDER: 'anthropic' }), send: async () => {},
    fetchFn: async (u, o) => { prompts.push(JSON.parse(o.body).system); return { ok: true, json: async () => ({ content: [{ type: 'text', text: JSON.stringify(next) }] }) }; } });
  const haggle = { reply: 'For you I can do {{PRICE}}.', handover: false, reason: '', bargain: { product: 'Red bag', customerOffer: 2000 } };
  const got = [];
  for (let i = 1; i <= 5; i += 1) {
    say.run(`m${i}`, 'Reduce am', Date.now() + i);
    next = haggle;
    got.push((await ai.generate(1, '234')).reply);
  }
  assert.deepEqual(got.map((r) => r.match(/NGN ([\d,]+)/)[1]), ['4,500', '4,000', '3,500', '3,000', '3,000']);
  assert.equal((await ai.generate(1, '234')).reply, 'For you I can do NGN 3,000.'); // asking again does not move it
  assert.ok(!prompts[0].includes('3000') && !prompts[0].includes('3,000'));
  say.run('m9', 'Do 2k', Date.now() + 9);
  next = { reply: 'Okay, NGN 2,000 it is.', handover: false, reason: '' };
  const bad = await ai.generate(1, '234');
  assert.equal(bad.handover, true);
  assert.ok(!bad.reply.includes('2,000'));
});
