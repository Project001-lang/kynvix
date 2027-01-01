/* Settings screen (payment details, shop page) and the guided tour */
(function () {
  'use strict';
  var T = {
    en: { payTitle: 'Payment details', payHelp: 'When a customer asks how to pay, the AI sends exactly what you type here.', bankName: 'Bank name', accountName: 'Account name', accountNumber: 'Account number', paymentNote: 'Extra note (optional)', password: 'Your Kynvix password, to confirm', save: 'Save', saved: 'Saved.',
      shopTitle: 'Your product page', shopHelp: 'A public page with your products and prices. The AI sends its link when a customer asks what you sell.', shopOn: 'Turn my product page on', shopOff: 'Turn it off', copy: 'Copy link', copied: 'Copied', view: 'Open page', local: 'This address only works on this computer. Customers get your public address.', tour: 'Show the tour again', fail: 'That did not work. Please try again.',
      next: 'Next', back: 'Back', skip: 'Skip', done: 'Done',
      tour_home: ['Home', 'Your numbers at a glance: products, customers, orders and money received.'],
      tour_products: ['Products', 'Start here. Add what you sell, with prices and photos.'],
      tour_inbox: ['Inbox', 'WhatsApp messages arrive here. Choose whether the AI is off, suggests replies, or replies on its own.'],
      tour_customers: ['Customers', 'The people who buy from you.'],
      tour_orders: ['Orders', 'Record what was ordered and follow its delivery.'],
      tour_payments: ['Payments', 'Record what has been paid and what is still owed.'],
      tour_settings: ['Settings', 'Add your account details and turn on your product page.'] },
    fr: { payTitle: 'Coordonnées de paiement', payHelp: 'Quand un client demande comment payer, l’IA envoie exactement ce que vous saisissez ici.', bankName: 'Banque', accountName: 'Titulaire du compte', accountNumber: 'Numéro de compte', paymentNote: 'Note (facultatif)', password: 'Votre mot de passe Kynvix, pour confirmer', save: 'Enregistrer', saved: 'Enregistré.',
      shopTitle: 'Votre page produits', shopHelp: 'Une page publique avec vos produits et prix. L’IA envoie son lien quand un client demande ce que vous vendez.', shopOn: 'Activer ma page produits', shopOff: 'La désactiver', copy: 'Copier le lien', copied: 'Copié', view: 'Ouvrir la page', local: 'Cette adresse ne fonctionne que sur cet ordinateur. Les clients reçoivent votre adresse publique.', tour: 'Revoir la visite', fail: 'Cela n’a pas marché. Réessayez.',
      next: 'Suivant', back: 'Retour', skip: 'Passer', done: 'Terminer',
      tour_home: ['Accueil', 'Vos chiffres en un coup d’œil.'], tour_products: ['Produits', 'Commencez ici : ajoutez vos produits, prix et photos.'], tour_inbox: ['Messages', 'Les messages WhatsApp arrivent ici. L’IA peut être désactivée, proposer ou répondre seule.'], tour_customers: ['Clients', 'Les personnes qui achètent chez vous.'], tour_orders: ['Commandes', 'Notez les commandes et suivez la livraison.'], tour_payments: ['Paiements', 'Notez ce qui est payé et ce qui reste dû.'], tour_settings: ['Paramètres', 'Ajoutez vos coordonnées de paiement et activez votre page produits.'] }
  };
  var ui = window.kxUI, el = ui.el, api = ui.api;
  function lang() { return document.documentElement.lang === 'fr' ? 'fr' : 'en'; }
  function t(k) { return T[lang()][k] || T.en[k] || k; }
  var box = document.getElementById('settingsView');
  var open = false;
  function button(text, cls, fn) { var b = el('button', { type: 'button', class: 'btn ' + cls, text: text }); b.addEventListener('click', fn); return b; }

  function paymentCard(p) {
    var inputs = {};
    var msg = el('div', { role: 'alert' });
    var rows = ['bankName', 'accountName', 'accountNumber', 'paymentNote', 'password'].map(function (name) {
      var input = el('input', { id: 'set_' + name, type: name === 'password' ? 'password' : 'text', autocomplete: name === 'password' ? 'current-password' : 'off' });
      input.value = p[name] || '';
      inputs[name] = input;
      return el('div', { class: 'auth-field' }, [el('label', { for: 'set_' + name, text: t(name) }), input]);
    });
    var save = el('button', { type: 'submit', class: 'btn btn-primary', text: t('save') });
    var form = el('form', { class: 'auth-form', novalidate: '' }, rows.concat([msg, save]));
    form.addEventListener('submit', async function (e) {
      e.preventDefault(); save.disabled = true;
      var body = {};
      Object.keys(inputs).forEach(function (k) { body[k] = inputs[k].value; });
      try {
        var r = await api('PUT', '/api/settings/payment', body);
        msg.className = 'alert ' + (r.ok ? 'ok' : 'error');
        msg.textContent = r.ok ? t('saved') : (r.data.error || t('fail'));
        if (r.ok) inputs.password.value = '';
      } catch (err) { msg.className = 'alert error'; msg.textContent = t('fail'); }
      save.disabled = false;
    });
    return el('div', { class: 'card' }, [el('h3', { text: t('payTitle') }), el('p', { class: 'hint-small', text: t('payHelp') }), form]);
  }

  function shopCard(shop) {
    var kids = [el('h3', { text: t('shopTitle') }), el('p', { class: 'hint-small', text: t('shopHelp') })];
    var toggle = button(t(shop.enabled ? 'shopOff' : 'shopOn'), shop.enabled ? 'btn-outline btn-sm' : 'btn-primary btn-sm', async function () {
      toggle.disabled = true;
      var r = await api('PUT', '/api/settings/shop', { enabled: !shop.enabled });
      if (r.ok) load(); else { toggle.disabled = false; window.alert(r.data.error || t('fail')); }
    });
    if (shop.enabled) {
      var url = window.location.origin + shop.path;
      var copy = button(t('copy'), 'btn-outline btn-sm', function () {
        navigator.clipboard.writeText(url).then(function () { copy.textContent = t('copied'); }, function () { window.prompt(t('copy'), url); });
      });
      kids.push(el('p', { class: 'set-link', text: url }),
        /^(localhost|127\.)/.test(window.location.hostname) ? el('p', { class: 'hint-small', text: t('local') }) : null,
        el('div', { class: 'cat-actions' }, [el('a', { class: 'btn btn-primary btn-sm', href: shop.path, target: '_blank', rel: 'noopener', text: t('view') }), copy, toggle]));
    } else kids.push(el('div', { class: 'cat-actions' }, [toggle]));
    return el('div', { class: 'card' }, kids);
  }

  async function load() {
    try {
      var r = await api('GET', '/api/settings');
      if (!open) return;
      if (!r.ok) { box.replaceChildren(el('p', { class: 'card cat-empty', text: r.data.error || t('fail') })); return; }
      box.replaceChildren(shopCard(r.data.shop), paymentCard(r.data.payment), el('div', {}, [button(t('tour'), 'btn-outline btn-sm', function () { tour(0); })]));
    } catch (e) { box.replaceChildren(el('p', { class: 'card cat-empty', text: t('fail') })); }
  }

  /* ---------- guided tour ---------- */
  var STEPS = ['home', 'products', 'inbox', 'customers', 'orders', 'payments', 'settings'];
  var card = null;
  function seen() { try { return localStorage.getItem('kx.tour') === '1'; } catch (e) { return false; } }
  function mark() { document.querySelectorAll('.tour-on').forEach(function (n) { n.classList.remove('tour-on'); }); }
  function end() { mark(); if (card) card.remove(); card = null; try { localStorage.setItem('kx.tour', '1'); } catch (e) { /* private window */ } }
  function tour(i) {
    mark(); if (card) card.remove();
    var target = document.querySelector('.nav-btn[data-view="' + STEPS[i] + '"]');
    if (!target) return end();
    target.classList.add('tour-on');
    target.scrollIntoView({ block: 'nearest', inline: 'center' });
    var text = t('tour_' + STEPS[i]);
    var next = button(t(i === STEPS.length - 1 ? 'done' : 'next'), 'btn-primary btn-sm', function () { if (i === STEPS.length - 1) end(); else tour(i + 1); });
    card = el('div', { class: 'tour-card', role: 'dialog', 'aria-label': text[0] }, [
      el('span', { class: 'hint-small', text: (i + 1) + ' / ' + STEPS.length }), el('h3', { text: text[0] }), el('p', { text: text[1] }),
      el('div', { class: 'cat-actions' }, [button(t('skip'), 'btn-outline btn-sm', end), i ? button(t('back'), 'btn-outline btn-sm', function () { tour(i - 1); }) : null, next])]);
    document.body.appendChild(card);
    next.focus({ preventScroll: true });
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && card) end(); });

  document.addEventListener('kx:view', function (e) {
    open = e.detail === 'settings';
    box.hidden = !open;
    if (open) load();
    var dash = document.getElementById('dashView');
    if (dash.hidden) { mark(); if (card) card.remove(); card = null; return; }
    if (!card && !seen()) tour(0);
  });
})();
