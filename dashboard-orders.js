/* Orders and Payments screens */
(function () {
  'use strict';
  var T = {
    en: { newOrder: 'New order', search: 'Search customer or order number', all: 'All orders', unpaid: 'Not fully paid', undelivered: 'Not delivered', empty: 'No orders yet.', noMatch: 'Nothing matches.', order: 'Order', total: 'Total', paid: 'Paid', balance: 'Balance', unpaidB: 'Unpaid', partB: 'Part paid', paidB: 'Paid', pending: 'Not delivered', delivered: 'Delivered', cancelled: 'Cancelled',
      recordPay: 'Record payment', markDelivered: 'Mark delivered', undoDelivery: 'Mark not delivered', cancelOrder: 'Cancel order', reopen: 'Reopen', del: 'Delete', confirmDel: 'Delete order {n}? Its recorded payments are deleted too.', confirmCancel: 'Cancel order {n}?',
      customer: 'Customer', choose: 'Choose…', product: 'Product', each: 'Price each', qty: 'Qty', addLine: 'Add another product', remove: 'Remove', note: 'Note (optional)', create: 'Create order', cancel: 'Cancel', needFirst: 'Add at least one customer and one product first.',
      amount: 'Amount', method: 'Paid by', savePay: 'Save payment', cash: 'Cash', bank: 'Bank transfer', card: 'Card', paypal: 'PayPal', crypto: 'Cryptocurrency', other: 'Other',
      received: 'Total received', noPay: 'No payments recorded yet. Open Orders and press “Record payment”.', removePay: 'Remove', confirmPay: 'Remove this payment?', hint: 'This records money you have received. It does not charge anyone.',
      need_customer: 'Choose a customer.', need_items: 'Choose a product and a quantity of 1 or more.', currency_changed: 'A product is priced in your old currency. Edit its price first.', has_payments: 'Remove this order’s payments before cancelling it.', bad_amount: 'Enter an amount no bigger than the balance.', bad_method: 'Choose how they paid.' },
    fr: { newOrder: 'Nouvelle commande', search: 'Client ou numéro de commande', all: 'Toutes les commandes', unpaid: 'Pas entièrement payées', undelivered: 'Non livrées', empty: 'Aucune commande.', noMatch: 'Aucun résultat.', order: 'Commande', total: 'Total', paid: 'Payé', balance: 'Reste', unpaidB: 'Impayée', partB: 'Payée en partie', paidB: 'Payée', pending: 'Non livrée', delivered: 'Livrée', cancelled: 'Annulée',
      recordPay: 'Noter un paiement', markDelivered: 'Marquer livrée', undoDelivery: 'Marquer non livrée', cancelOrder: 'Annuler la commande', reopen: 'Rouvrir', del: 'Supprimer', confirmDel: 'Supprimer la commande {n} ? Ses paiements seront aussi supprimés.', confirmCancel: 'Annuler la commande {n} ?',
      customer: 'Client', choose: 'Choisir…', product: 'Produit', each: 'Prix unitaire', qty: 'Qté', addLine: 'Ajouter un produit', remove: 'Retirer', note: 'Note (facultatif)', create: 'Créer la commande', cancel: 'Fermer', needFirst: 'Ajoutez d’abord un client et un produit.',
      amount: 'Montant', method: 'Payé par', savePay: 'Enregistrer', cash: 'Espèces', bank: 'Virement', card: 'Carte', paypal: 'PayPal', crypto: 'Cryptomonnaie', other: 'Autre',
      received: 'Total reçu', noPay: 'Aucun paiement. Ouvrez Commandes puis « Noter un paiement ».', removePay: 'Retirer', confirmPay: 'Retirer ce paiement ?', hint: 'Ceci note l’argent reçu. Personne n’est débité.',
      need_customer: 'Choisissez un client.', need_items: 'Choisissez un produit et une quantité d’au moins 1.', currency_changed: 'Un produit est dans votre ancienne devise. Modifiez son prix.', has_payments: 'Retirez les paiements avant d’annuler.', bad_amount: 'Saisissez un montant inférieur ou égal au reste.', bad_method: 'Choisissez le moyen de paiement.' }
  };
  var ui = window.kxUI, el = ui.el, api = ui.api;
  function lang() { return document.documentElement.lang === 'fr' ? 'fr' : 'en'; }
  function t(k, v) { var s = T[lang()][k] || T.en[k] || k; return s.replace(/\{(\w+)\}/g, function (m, n) { return v && v[n] !== undefined ? v[n] : m; }); }
  function message(d) { return d.code && T.en[d.code] ? t(d.code) : ui.message(d); }
  function day(iso) { return new Date(iso).toLocaleDateString(lang(), { day: 'numeric', month: 'short', year: 'numeric' }); }
  var box = document.getElementById('ordersView');
  var view = null, data = null, ticket = 0, query = '', filter = 'all', list, top;

  function button(text, cls, fn) { var b = el('button', { type: 'button', class: 'btn ' + cls, text: text }); b.addEventListener('click', fn); return b; }
  function changed() { document.dispatchEvent(new CustomEvent('kx:refresh')); }
  async function act(method, url, body) {
    try {
      var r = await api(method, url, body);
      if (!r.ok) window.alert(message(r.data)); else changed();
    } catch (e) { window.alert(ui.message({})); }
  }

  async function load() {
    var mine = ++ticket;
    try {
      var r = await api('GET', '/api/' + view);
      if (mine !== ticket) return;
      if (!r.ok) { list.textContent = message(r.data); return; }
      data = r.data; if (view === 'orders') drawOrders(); else drawPayments();
    } catch (e) { if (mine === ticket) list.textContent = ui.message({}); }
  }

  function shell() {
    top = el('div', { class: 'cat-bar' });
    list = el('div', { class: 'cat-rows' });
    box.replaceChildren(top, list);
    if (view !== 'orders') return;
    var search = el('input', { type: 'search', class: 'cat-search', placeholder: t('search'), 'aria-label': t('search') });
    search.value = query;
    search.addEventListener('input', function () { query = search.value; if (data) drawOrders(); });
    var pick = el('select', { class: 'cat-search ord-filter', 'aria-label': t('all') }, ['all', 'unpaid', 'undelivered'].map(function (k) { return el('option', { value: k, text: t(k) }); }));
    pick.value = filter;
    pick.addEventListener('change', function () { filter = pick.value; if (data) drawOrders(); });
    var add = button(t('newOrder'), 'btn-primary ord-new', newOrder);
    add.hidden = true;
    top.replaceChildren(search, pick, add);
  }

  function drawOrders() {
    var add = top.querySelector('.ord-new'); if (add) add.hidden = !data.canEdit;
    var q = query.trim().toLowerCase().replace(/^#/, '');
    var items = data.items.filter(function (o) {
      if (filter === 'unpaid' && (o.payment === 'paid' || o.status === 'cancelled')) return false;
      if (filter === 'undelivered' && o.status !== 'pending') return false;
      return !q || o.customer.toLowerCase().indexOf(q) > -1 || String(o.number) === q;
    });
    list.replaceChildren();
    if (!items.length) { list.appendChild(el('p', { class: 'card cat-empty', text: data.items.length ? t('noMatch') : t('empty') })); return; }
    items.forEach(function (o) {
      var m = function (v) { return ui.money(v, o.currency); };
      var badges = el('div', { class: 'ord-badges' }, [
        o.status === 'cancelled' ? null : el('span', { class: 'ord-badge ' + o.payment, text: t(o.payment + 'B') }),
        el('span', { class: 'ord-badge ' + o.status, text: t(o.status) })]);
      var lines = el('ul', { class: 'ord-lines' }, o.items.map(function (i) { return el('li', { text: i.qty + ' × ' + i.name + ' — ' + m(i.price * i.qty) }); }));
      var sums = t('total') + ': ' + m(o.total) + ' · ' + t('paid') + ': ' + m(o.paid) + ' · ' + t('balance') + ': ' + m(Math.round((o.total - o.paid) * 100) / 100);
      var actions = el('div', { class: 'cat-actions' });
      if (data.canEdit) {
        if (o.status !== 'cancelled' && o.payment !== 'paid') actions.appendChild(button(t('recordPay'), 'btn-primary btn-sm', function () { payment(o); }));
        if (o.status === 'pending') actions.appendChild(button(t('markDelivered'), 'btn-outline btn-sm', function () { act('PUT', '/api/orders/' + o.id, { status: 'delivered' }); }));
        if (o.status === 'delivered') actions.appendChild(button(t('undoDelivery'), 'btn-outline btn-sm', function () { act('PUT', '/api/orders/' + o.id, { status: 'pending' }); }));
        if (o.status === 'pending' && o.paid === 0) actions.appendChild(button(t('cancelOrder'), 'btn-outline btn-sm', function () { if (window.confirm(t('confirmCancel', { n: '#' + o.number }))) act('PUT', '/api/orders/' + o.id, { status: 'cancelled' }); }));
        if (o.status === 'cancelled') actions.appendChild(button(t('reopen'), 'btn-outline btn-sm', function () { act('PUT', '/api/orders/' + o.id, { status: 'pending' }); }));
      }
      actions.appendChild(button(t('del'), 'btn-outline btn-sm', function () { if (window.confirm(t('confirmDel', { n: '#' + o.number }))) act('DELETE', '/api/orders/' + o.id); }));
      list.appendChild(el('article', { class: 'card ord-card' }, [
        el('div', { class: 'ord-head' }, [el('h3', { text: t('order') + ' #' + o.number + ' · ' + o.customer }), badges]),
        el('p', { class: 'hint-small', text: day(o.createdAt) }), lines, o.note ? el('p', { text: o.note }) : null,
        el('p', { class: 'ord-sums', text: sums }), actions]));
    });
  }

  function drawPayments() {
    var sum = data.items.filter(function (p) { return p.currency === data.currency; }).reduce(function (a, p) { return a + p.amount; }, 0);
    top.replaceChildren(el('div', { class: 'card ord-total' }, [el('p', { class: 'hint-small', text: t('received') }), el('h2', { text: ui.money(Math.round(sum * 100) / 100, data.currency) })]));
    list.replaceChildren();
    if (!data.items.length) { list.appendChild(el('p', { class: 'card cat-empty', text: t('noPay') })); return; }
    data.items.forEach(function (p) {
      list.appendChild(el('article', { class: 'card cat-row' }, [
        el('div', {}, [el('h3', { text: ui.money(p.amount, p.currency) + ' · ' + p.customer }), el('p', { class: 'hint-small', text: t('order') + ' #' + p.number + ' · ' + t(p.method) + ' · ' + day(p.createdAt) })]),
        button(t('removePay'), 'btn-outline btn-sm', function () { if (window.confirm(t('confirmPay'))) act('DELETE', '/api/payments/' + p.id); })]));
    });
  }

  function dialog(title, fields, submitText, send) {
    var alertBox = el('div', { class: 'alert error', role: 'alert' }); alertBox.hidden = true;
    var save = el('button', { type: 'submit', class: 'btn btn-primary', text: submitText });
    var cancel = el('button', { type: 'button', class: 'btn btn-outline', text: t('cancel') });
    var f = el('form', { class: 'auth-form', novalidate: '' }, [el('h2', { text: title }), alertBox].concat(fields, [el('div', { class: 'cat-actions' }, [save, cancel])]));
    var dlg = el('dialog', { class: 'cat-dialog' }, [f]);
    document.body.appendChild(dlg);
    dlg.addEventListener('close', function () { dlg.remove(); });
    cancel.addEventListener('click', function () { dlg.close(); });
    f.addEventListener('submit', async function (e) {
      e.preventDefault(); alertBox.hidden = true; save.disabled = true;
      try {
        var r = await send();
        if (r.ok) { dlg.close(); changed(); } else { alertBox.textContent = message(r.data); alertBox.hidden = false; }
      } catch (err) { alertBox.textContent = ui.message({}); alertBox.hidden = false; }
      finally { save.disabled = false; }
    });
    dlg.showModal();
  }
  function field(label, id, input) { input.id = id; return el('div', { class: 'auth-field' }, [el('label', { for: id, text: label }), input]); }
  function select(options) { return el('select', { class: 'ord-input' }, options.map(function (o) { return el('option', { value: o[0], text: o[1] }); })); }

  async function newOrder() {
    var res;
    try { res = await Promise.all([api('GET', '/api/customers'), api('GET', '/api/products')]); } catch (e) { window.alert(ui.message({})); return; }
    var customers = res[0].data.items || [], products = res[1].data.items || [];
    if (!customers.length || !products.length) { window.alert(t('needFirst')); return; }
    var customer = select([['', t('choose')]].concat(customers.map(function (c) { return [c.id, c.name + (c.phone ? ' (' + c.phone + ')' : '')]; })));
    var lines = el('div', { class: 'ord-form-lines' });
    var total = el('p', { class: 'ord-sums' });
    function sum() {
      var v = 0;
      Array.from(lines.children).forEach(function (row) {
        var p = products.find(function (x) { return String(x.id) === row.querySelector('select').value; });
        var q = Number(row.querySelector('input[type=number]').value);
        var each = Number(row.querySelector('.ord-each').value.replace(/,/g, ''));
        if (p && q > 0 && each >= 0) v += each * q;
      });
      total.textContent = t('total') + ': ' + ui.money(Math.round(v * 100) / 100, data.currency);
    }
    function line() {
      var p = select([['', t('choose')]].concat(products.map(function (x) { return [x.id, x.name + ' — ' + ui.money(x.price, x.currency)]; })));
      p.setAttribute('aria-label', t('product'));
      var q = el('input', { type: 'number', min: '1', step: '1', value: '1', 'aria-label': t('qty') });
      var each = el('input', { type: 'text', inputmode: 'decimal', class: 'ord-each', placeholder: t('each'), 'aria-label': t('each') });
      var row = el('div', { class: 'ord-line' }, [p, q, each]);
      p.addEventListener('change', function () {
        var found = products.find(function (x) { return String(x.id) === p.value; });
        each.value = found ? found.price : '';
        sum();
      });
      each.addEventListener('input', sum);
      var x = button('×', 'btn-outline btn-sm', function () { if (lines.children.length > 1) { row.remove(); sum(); } });
      x.setAttribute('aria-label', t('remove'));
      row.appendChild(x);
      q.addEventListener('input', sum);
      lines.appendChild(row); sum();
    }
    line();
    var note = el('textarea', { maxlength: '500' });
    dialog(t('newOrder'), [field(t('customer'), 'ord_customer', customer), el('div', { class: 'auth-field' }, [el('label', { text: t('product') }), lines, button(t('addLine'), 'btn-outline btn-sm', line)]), total, field(t('note'), 'ord_note', note)], t('create'), function () {
      var items = Array.from(lines.children).map(function (row) { return { productId: row.querySelector('select').value, qty: Number(row.querySelector('input[type=number]').value), price: row.querySelector('.ord-each').value.replace(/,/g, '').trim() }; });
      return api('POST', '/api/orders', { customerId: customer.value, items: items, note: note.value });
    });
  }

  function payment(o) {
    var amount = el('input', { type: 'text', inputmode: 'decimal' });
    amount.value = Math.round((o.total - o.paid) * 100) / 100;
    var method = select(['bank', 'cash', 'card', 'paypal', 'crypto', 'other'].map(function (k) { return [k, t(k)]; }));
    dialog(t('recordPay') + ' · #' + o.number, [el('p', { class: 'hint-small', text: t('hint') }), field(t('amount') + ' (' + o.currency + ')', 'ord_amount', amount), field(t('method'), 'ord_method', method)], t('savePay'), function () {
      return api('POST', '/api/orders/' + o.id + '/payments', { amount: amount.value.replace(/,/g, '').trim(), method: method.value });
    });
  }

  document.addEventListener('kx:view', function (e) {
    var next = e.detail === 'orders' || e.detail === 'payments' ? e.detail : null;
    if (next !== view) { query = ''; filter = 'all'; data = null; }
    view = next; box.hidden = !view; ticket++;
    if (!view) return;
    shell(); load();
  });
})();
