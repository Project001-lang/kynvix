'use strict';
/* Orders, payments received and delivery status. Every query is limited to user_id. */
const METHODS = ['cash', 'bank', 'card', 'paypal', 'crypto', 'other'];
const STATUSES = ['pending', 'delivered', 'cancelled'];
const toCents = (v) => (/^\d{1,10}(\.\d{1,2})?$/.test(String(v ?? '').trim()) ? Math.round(Number(v) * 100) : NaN);

function mountOrders(app, { db, requireUser, requireCsrf, access, blockedReason }) {
  const s = {
    customer: db.prepare('SELECT id, name FROM customers WHERE id = ? AND user_id = ?'),
    product: db.prepare('SELECT * FROM products WHERE id = ? AND user_id = ?'),
    nextNumber: db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM orders WHERE user_id = ?'),
    addOrder: db.prepare('INSERT INTO orders (user_id, customer_id, customer_name, number, total_cents, currency, note) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    addItem: db.prepare('INSERT INTO order_items (order_id, product_id, name, price_cents, qty) VALUES (?, ?, ?, ?, ?)'),
    orders: db.prepare(`SELECT o.*, COALESCE((SELECT SUM(amount_cents) FROM payments p WHERE p.order_id = o.id AND p.user_id = o.user_id AND p.status = 'paid'), 0) AS paid_cents
                          FROM orders o WHERE o.user_id = ? ORDER BY o.id DESC LIMIT 500`),
    order: db.prepare(`SELECT o.*, COALESCE((SELECT SUM(amount_cents) FROM payments p WHERE p.order_id = o.id AND p.user_id = o.user_id AND p.status = 'paid'), 0) AS paid_cents
                         FROM orders o WHERE o.id = ? AND o.user_id = ?`),
    items: db.prepare('SELECT name, price_cents, qty FROM order_items WHERE order_id = ?'),
    setStatus: db.prepare('UPDATE orders SET status = ? WHERE id = ? AND user_id = ?'),
    delOrder: db.prepare('DELETE FROM orders WHERE id = ? AND user_id = ?'),
    delOrderPayments: db.prepare('DELETE FROM payments WHERE order_id = ? AND user_id = ?'),
    addPayment: db.prepare("INSERT INTO payments (user_id, order_id, amount_cents, currency, status, method) VALUES (?, ?, ?, ?, 'paid', ?)"),
    payments: db.prepare(`SELECT p.*, o.number, o.customer_name FROM payments p LEFT JOIN orders o ON o.id = p.order_id
                           WHERE p.user_id = ? AND p.status = 'paid' ORDER BY p.id DESC LIMIT 500`),
    delPayment: db.prepare('DELETE FROM payments WHERE id = ? AND user_id = ?'),
  };

  const view = (o) => ({
    id: o.id, number: o.number, customer: o.customer_name, status: o.status, note: o.note, createdAt: o.created_at, currency: o.currency,
    total: o.total_cents / 100, paid: o.paid_cents / 100,
    payment: o.paid_cents <= 0 ? 'unpaid' : o.paid_cents < o.total_cents ? 'part' : 'paid',
    items: s.items.all(o.id).map((i) => ({ name: i.name, price: i.price_cents / 100, qty: i.qty })),
  });
  const notFound = (res) => res.status(404).json({ error: 'Not found.' });
  const bad = (res, code) => res.status(400).json({ code, error: 'Please check the order details.' });
  function editable(req, res) {
    const a = access(req.currentUser.id);
    const blocked = blockedReason(a);
    if (blocked) { res.status(403).json(blocked); return null; }
    return a;
  }
  const findOrder = (req) => s.order.get(Number(req.params.id) || 0, req.currentUser.id);

  app.get('/api/orders', requireUser, (req, res) => {
    const a = access(req.currentUser.id);
    res.json({ items: s.orders.all(req.currentUser.id).map(view), canEdit: !blockedReason(a), currency: a.business ? a.business.currency : 'USD' });
  });

  const create = db.transaction((userId, customer, lines, currency, note) => {
    const total = lines.reduce((sum, l) => sum + l.product.price_cents * l.qty, 0);
    const id = Number(s.addOrder.run(userId, customer.id, customer.name, s.nextNumber.get(userId).n, total, currency, note).lastInsertRowid);
    for (const l of lines) s.addItem.run(id, l.product.id, l.product.name, l.product.price_cents, l.qty);
    return id;
  });

  app.post('/api/orders', requireCsrf, requireUser, (req, res) => {
    const a = editable(req, res);
    if (!a) return undefined;
    const userId = req.currentUser.id;
    const body = req.body || {};
    const customer = s.customer.get(Number(body.customerId) || 0, userId);
    if (!customer) return bad(res, 'need_customer');
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 50) return bad(res, 'need_items');
    const lines = [];
    for (const item of body.items) {
      const product = s.product.get(Number(item && item.productId) || 0, userId);
      const qty = Number(item && item.qty);
      if (!product || !Number.isInteger(qty) || qty < 1 || qty > 9999) return bad(res, 'need_items');
      if (product.currency !== a.business.currency) return bad(res, 'currency_changed');
      // A bargained price can be recorded instead of the normal one.
      const typed = item.price === undefined || item.price === '' ? product.price_cents : toCents(item.price);
      if (!(typed >= 0)) return bad(res, 'need_items');
      lines.push({ product: { ...product, price_cents: typed }, qty });
    }
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';
    const id = create(userId, customer, lines, a.business.currency, note);
    return res.status(201).json({ item: view(s.order.get(id, userId)) });
  });

  app.put('/api/orders/:id', requireCsrf, requireUser, (req, res) => {
    if (!editable(req, res)) return undefined;
    const order = findOrder(req);
    if (!order) return notFound(res);
    const status = req.body && req.body.status;
    if (!STATUSES.includes(status)) return bad(res, 'bad_status');
    if (status === 'cancelled' && order.paid_cents > 0) return bad(res, 'has_payments');
    s.setStatus.run(status, order.id, req.currentUser.id);
    return res.json({ item: view(findOrder(req)) });
  });

  app.delete('/api/orders/:id', requireCsrf, requireUser, (req, res) => {
    const order = findOrder(req);
    if (!order) return notFound(res);
    db.transaction(() => { s.delOrderPayments.run(order.id, req.currentUser.id); s.delOrder.run(order.id, req.currentUser.id); })();
    return res.json({ ok: true });
  });

  app.post('/api/orders/:id/payments', requireCsrf, requireUser, (req, res) => {
    if (!editable(req, res)) return undefined;
    const order = findOrder(req);
    if (!order) return notFound(res);
    if (order.status === 'cancelled') return bad(res, 'cancelled');
    const cents = toCents(req.body && req.body.amount);
    const method = req.body && req.body.method;
    if (!(cents > 0) || cents > order.total_cents - order.paid_cents) return bad(res, 'bad_amount');
    if (!METHODS.includes(method)) return bad(res, 'bad_method');
    s.addPayment.run(req.currentUser.id, order.id, cents, order.currency, method);
    return res.status(201).json({ item: view(findOrder(req)) });
  });

  app.get('/api/payments', requireUser, (req, res) => {
    const a = access(req.currentUser.id);
    res.json({
      items: s.payments.all(req.currentUser.id).map((p) => ({ id: p.id, number: p.number, customer: p.customer_name || '', amount: p.amount_cents / 100, currency: p.currency, method: p.method, createdAt: p.created_at })),
      canEdit: !blockedReason(a),
      currency: a.business ? a.business.currency : 'USD',
    });
  });

  app.delete('/api/payments/:id', requireCsrf, requireUser, (req, res) => {
    const done = s.delPayment.run(Number(req.params.id) || 0, req.currentUser.id).changes;
    return done ? res.json({ ok: true }) : notFound(res);
  });
}

module.exports = { mountOrders };
