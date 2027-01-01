'use strict';
/* Bargaining. The AI only chats: this file decides every price, so it can never go below the
   owner's lowest price. The AI is never even told what that lowest price is. */
const STEPS = 4; // 5,000 down to 3,000 goes 4,500, 4,000, 3,500, 3,000
const LASTS = 48 * 60 * 60 * 1000;

const money = (currency, cents) => `${currency} ${(cents / 100).toLocaleString('en-US')}`;

/* Products this owner allows bargaining on, with the price this customer has reached. */
function bargainState(db, userId, phone, msgId) {
  const rows = db.prepare('SELECT id, name, price_cents, min_price_cents, currency FROM products WHERE user_id = ? AND min_price_cents > 0 AND min_price_cents < price_cents').all(userId);
  const last = db.prepare('SELECT MIN(price_cents) AS p FROM bargains WHERE user_id = ? AND phone = ? AND product_id = ? AND msg_id != ? AND at > ?');
  return rows.map((p) => {
    const reached = last.get(userId, phone, p.id, msgId, Date.now() - LASTS).p;
    const current = reached === null ? p.price_cents : Math.max(p.min_price_cents, Math.min(reached, p.price_cents));
    return { id: p.id, name: p.name, currency: p.currency, list: p.price_cents, floor: p.min_price_cents, current };
  });
}

function nextPrice(p, customerOffer) {
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(p.list)) - 2);
  let next = Math.round((p.current - (p.list - p.floor) / STEPS) / unit) * unit;
  if (next >= p.current) next = p.floor;
  next = Math.max(p.floor, next);
  // A customer who offers more than our next step gets their own figure.
  const offer = Math.round(Number(customerOffer) * 100);
  return offer >= next ? Math.min(offer, p.current) : next;
}

/* Amounts of money written in a text: 3500, 3,500, 3.5k */
const amounts = (text) => [...String(text).matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k\b)?/gi)]
  .map((m) => Math.round(Number(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1) * 100));

/* True if the AI's own words contain a price lower than it is allowed to give. */
function undercuts(reply, state, known) {
  const ok = new Set(known);
  for (const p of state) ok.add(p.current);
  return amounts(reply).some((v) => !ok.has(v) && state.some((p) => v < p.current && v >= p.floor / 2));
}

module.exports = { money, bargainState, nextPrice, amounts, undercuts };
