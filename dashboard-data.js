/* Products and Customers screens */
(function () {
  'use strict';
  var TEXT = {
    en: { products: 'Products', customers: 'Customers', addProducts: 'Add product', addCustomers: 'Add customer', editProducts: 'Edit product', editCustomers: 'Edit customer',
      search: 'Search', used: '{n} of {max} used', unlimited: '{n} saved', emptyProducts: 'No products yet. Add your first one.', emptyCustomers: 'No customers yet. Add your first one.', noMatch: 'Nothing matches your search.',
      name: 'Name', bargain: 'Let the AI bargain on this product', minPrice: 'Lowest price you will accept', bargainHelp: 'The AI starts at your price and comes down step by step. It never goes below this, and never tells the customer this number.', bargainTo: 'AI can bargain down to {min}', e_min: 'Enter a number lower than the price.', price: 'Price', description: 'Description (optional)', photo: 'Photo (optional)', phone: 'Phone (optional)', email: 'Email (optional)', notes: 'Notes (optional)',
      save: 'Save', saving: 'Saving…', cancel: 'Cancel', edit: 'Edit', del: 'Delete', confirm: 'Delete “{name}”? This cannot be undone.',
      e_name: 'Enter at least 2 characters.', e_price: 'Enter a price, for example 2500 or 19.99.', e_long: 'Please keep this under 500 characters.', e_phone: 'Enter a valid phone number.', e_email: 'Enter a valid email address.',
      limit_reached: 'You have reached your limit of {max}. Upgrade to add more.', trial_ended: 'Your free trial has ended. You can view your data, but not add or change it.', photo_type: 'Please choose a JPG, PNG or WebP photo.', photo_too_big: 'That photo is too large.', fail: 'Something went wrong. Check that the server is running and try again.', saved: 'Saved.', photoFail: 'The product was saved, but the photo was not.' },
    fr: { products: 'Produits', customers: 'Clients', addProducts: 'Ajouter un produit', addCustomers: 'Ajouter un client', editProducts: 'Modifier le produit', editCustomers: 'Modifier le client',
      search: 'Rechercher', used: '{n} sur {max} utilisés', unlimited: '{n} enregistrés', emptyProducts: 'Aucun produit. Ajoutez le premier.', emptyCustomers: 'Aucun client. Ajoutez le premier.', noMatch: 'Aucun résultat.',
      name: 'Nom', bargain: 'Laisser l’IA négocier ce produit', minPrice: 'Prix le plus bas accepté', bargainHelp: 'L’IA part de votre prix et descend par étapes. Elle ne va jamais plus bas et ne révèle jamais ce chiffre.', bargainTo: 'Négociable jusqu’à {min}', e_min: 'Saisissez un nombre inférieur au prix.', price: 'Prix', description: 'Description (facultatif)', photo: 'Photo (facultatif)', phone: 'Téléphone (facultatif)', email: 'E-mail (facultatif)', notes: 'Notes (facultatif)',
      save: 'Enregistrer', saving: 'Enregistrement…', cancel: 'Annuler', edit: 'Modifier', del: 'Supprimer', confirm: 'Supprimer « {name} » ? Cette action est définitive.',
      e_name: 'Saisissez au moins 2 caractères.', e_price: 'Saisissez un prix, par exemple 2500 ou 19.99.', e_long: '500 caractères maximum.', e_phone: 'Numéro de téléphone non valide.', e_email: 'Adresse e-mail non valide.',
      limit_reached: 'Limite de {max} atteinte. Passez à une offre supérieure.', trial_ended: 'Votre essai est terminé. Vous pouvez consulter vos données, sans en ajouter ni les modifier.', photo_type: 'Choisissez une photo JPG, PNG ou WebP.', photo_too_big: 'Photo trop lourde.', fail: 'Une erreur est survenue. Vérifiez que le serveur fonctionne.', saved: 'Enregistré.', photoFail: 'Le produit est enregistré, mais pas la photo.' }
  };
  function lang() { return document.documentElement.lang === 'fr' ? 'fr' : 'en'; }
  function t(k, v) { var s = TEXT[lang()][k] || TEXT.en[k] || k; return s.replace(/\{(\w+)\}/g, function (m, n) { return v && v[n] !== undefined ? v[n] : m; }); }
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { if (k === 'text') n.textContent = attrs[k]; else n.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  window.kxUI = { el: el, api: api, money: money, message: message };
  var box = document.getElementById('catalogView');
  var view = null, data = null, query = '', ticket = 0, timer = null;

  async function api(method, url, body, type) {
    var headers = {};
    if (method !== 'GET') {
      var c = await (await fetch('/api/csrf')).json();
      headers['x-csrf-token'] = c.csrfToken;
      headers['Content-Type'] = type || 'application/json';
    }
    var res = await fetch(url, { method: method, headers: headers, body: body === undefined ? undefined : (type ? body : JSON.stringify(body)) });
    var json = await res.json().catch(function () { return {}; });
    if (res.status === 401) window.location.href = '/?auth=login';
    return { ok: res.ok, data: json };
  }
  function message(d) { return d.code && TEXT.en[d.code] ? t(d.code, { max: d.limit }) : (d.error || t('fail')); }

  function money(v, cur) {
    try { return new Intl.NumberFormat(lang(), { style: 'currency', currency: cur, minimumFractionDigits: v % 1 ? 2 : 0 }).format(v); }
    catch (e) { return v + ' ' + cur; }
  }

  async function load() {
    var mine = ++ticket, which = view;
    try {
      var r = await api('GET', '/api/' + which + '?q=' + encodeURIComponent(query));
      if (mine !== ticket) return;
      if (!r.ok) { list.textContent = message(r.data); return; }
      data = r.data; draw();
    } catch (e) { if (mine === ticket) list.textContent = t('fail'); }
  }

  var list, count, addBtn, note;
  function shell() {
    var search = el('input', { type: 'search', placeholder: t('search'), 'aria-label': t('search'), class: 'cat-search' });
    search.value = query;
    search.addEventListener('input', function () { query = search.value; clearTimeout(timer); timer = setTimeout(load, 250); });
    addBtn = el('button', { type: 'button', class: 'btn btn-primary', text: t(view === 'products' ? 'addProducts' : 'addCustomers') });
    addBtn.hidden = true;
    addBtn.addEventListener('click', function () { form(null); });
    count = el('p', { class: 'hint-small' });
    note = el('div', { class: 'alert error', role: 'status' }); note.hidden = true;
    list = el('div', { class: view === 'products' ? 'cat-grid' : 'cat-rows' });
    box.replaceChildren(el('div', { class: 'cat-bar' }, [search, addBtn]), count, note, list);
  }

  function draw() {
    var full = data.limit !== null && data.total >= data.limit;
    count.textContent = data.limit === null ? t('unlimited', { n: data.total }) : t('used', { n: data.total, max: data.limit });
    addBtn.hidden = !data.canEdit; addBtn.disabled = full;
    note.hidden = data.canEdit && !full;
    note.textContent = !data.canEdit ? t('trial_ended') : full ? t('limit_reached', { max: data.limit }) : '';
    list.replaceChildren();
    if (!data.items.length) {
      list.appendChild(el('p', { class: 'card cat-empty', text: query ? t('noMatch') : t(view === 'products' ? 'emptyProducts' : 'emptyCustomers') }));
      return;
    }
    data.items.forEach(function (item) {
      var actions = el('div', { class: 'cat-actions' });
      if (data.canEdit) {
        var edit = el('button', { type: 'button', class: 'btn btn-outline btn-sm', text: t('edit') });
        edit.addEventListener('click', function () { form(item); });
        actions.appendChild(edit);
      }
      var del = el('button', { type: 'button', class: 'btn btn-outline btn-sm', text: t('del') });
      del.addEventListener('click', async function () {
        if (!window.confirm(t('confirm', { name: item.name }))) return;
        var r = await api('DELETE', '/api/' + view + '/' + item.id);
        if (!r.ok) { window.alert(message(r.data)); return; }
        changed();
      });
      actions.appendChild(del);
      var body = [el('h3', { text: item.name })];
      if (view === 'products') {
        body.push(el('p', { class: 'cat-price', text: money(item.price, item.currency || data.currency) }));
        if (item.minPrice) body.push(el('p', { class: 'hint-small', text: t('bargainTo', { min: money(item.minPrice, item.currency || data.currency) }) }));
        if (item.description) body.push(el('p', { text: item.description }));
        var pic = item.photo ? el('img', { src: item.photo, alt: item.name, loading: 'lazy', class: 'cat-pic' }) : el('div', { class: 'cat-pic cat-nopic', 'aria-hidden': 'true', text: item.name.charAt(0).toUpperCase() });
        list.appendChild(el('article', { class: 'card cat-card' }, [pic, el('div', {}, body), actions]));
      } else {
        [item.phone, item.email, item.notes].forEach(function (v) { if (v) body.push(el('p', { text: v })); });
        list.appendChild(el('article', { class: 'card cat-row' }, [el('div', {}, body), actions]));
      }
    });
  }

  function changed() { document.dispatchEvent(new CustomEvent('kx:refresh')); }

  /* make big phone photos small before uploading */
  async function shrink(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('photo_type');
    var img = await createImageBitmap(file);
    var k = Math.min(1, 1000 / Math.max(img.width, img.height));
    var c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return new Promise(function (done) { c.toBlob(done, 'image/jpeg', 0.85); });
  }

  function form(item) {
    var which = view;
    var specs = which === 'products'
      ? [['name', 'text'], ['price', 'text', 'decimal'], ['description', 'area'], ['photo', 'file']]
      : [['name', 'text'], ['phone', 'tel'], ['email', 'email'], ['notes', 'area']];
    var inputs = {}, errors = {};
    var alertBox = el('div', { class: 'alert error', role: 'alert' }); alertBox.hidden = true;
    var rows = specs.map(function (s) {
      var id = 'cat_' + s[0];
      var input = s[1] === 'area' ? el('textarea', { id: id, maxlength: '500' }) : el('input', { id: id, type: s[1] });
      if (s[2]) input.setAttribute('inputmode', s[2]);
      if (s[1] === 'file') input.setAttribute('accept', 'image/jpeg,image/png,image/webp');
      else if (item) input.value = item[s[0]];
      inputs[s[0]] = input; errors[s[0]] = el('span', { class: 'cat-err' });
      var label = t(s[0]) + (s[0] === 'price' ? ' (' + ((item && item.currency) || data.currency) + ')' : '');
      return el('div', { class: 'auth-field' }, [el('label', { for: id, text: label }), input, errors[s[0]]]);
    });
    if (which === 'products') {
      var fr = document.documentElement.lang === 'fr';
      var label = fr ? 'Proposer un nom d’après la photo' : 'Suggest name from photo';
      var suggest = el('button', { type: 'button', class: 'btn btn-outline btn-sm', text: label });
      suggest.addEventListener('click', async function () {
        alertBox.hidden = true;
        var picked = inputs.photo.files[0];
        if (!picked) { fail(fr ? 'Choisissez d’abord une photo.' : 'Choose a photo first.'); return; }
        suggest.disabled = true; suggest.textContent = fr ? 'Réflexion…' : 'Looking…';
        try {
          var s = await api('POST', '/api/products/suggest-name', await shrink(picked), 'image/jpeg');
          if (s.ok) {
            if (s.data.name) inputs.name.value = s.data.name;
            if (s.data.description && !inputs.description.value.trim()) inputs.description.value = s.data.description;
          } else fail(s.data.code === 'ai_no_key' ? (fr ? 'Ajoutez la clé IA dans .env.' : 'Add your AI key to .env and restart Kynvix.') : (s.data.detail || (fr ? 'Indisponible pour ce compte.' : 'Not available for this account.')));
        } catch (err) { fail(err.message === 'photo_type' ? t('photo_type') : t('fail')); }
        suggest.disabled = false; suggest.textContent = label;
      });
      rows[3].appendChild(suggest);
      var tick = el('input', { type: 'checkbox', id: 'cat_bargain' });
      var low = el('input', { type: 'text', id: 'cat_minPrice', inputmode: 'decimal' });
      low.value = item && item.minPrice ? item.minPrice : '';
      tick.checked = Boolean(low.value);
      errors.minPrice = el('span', { class: 'cat-err' });
      var lowRow = el('div', { class: 'auth-field' }, [el('label', { for: 'cat_minPrice', text: t('minPrice') }), low, el('p', { class: 'hint-small', text: t('bargainHelp') }), errors.minPrice]);
      lowRow.hidden = !tick.checked;
      tick.addEventListener('change', function () { lowRow.hidden = !tick.checked; });
      inputs.bargain = tick; inputs.minPrice = low;
      var tickRow = el('label', { class: 'cat-check', for: 'cat_bargain' }, [tick, el('span', { text: t('bargain') })]);
      // photo first, so the name can be filled from it
      rows = [rows[3], rows[0], rows[1], tickRow, lowRow, rows[2]];
    }
    var save = el('button', { type: 'submit', class: 'btn btn-primary', text: t('save') });
    var cancel = el('button', { type: 'button', class: 'btn btn-outline', text: t('cancel') });
    var f = el('form', { class: 'auth-form', novalidate: '' }, [el('h2', { text: t((item ? 'edit' : 'add') + (which === 'products' ? 'Products' : 'Customers')) }), alertBox].concat(rows, [el('div', { class: 'cat-actions' }, [save, cancel])]));
    var dlg = el('dialog', { class: 'cat-dialog' }, [f]);
    document.body.appendChild(dlg);
    dlg.addEventListener('close', function () { dlg.remove(); });
    cancel.addEventListener('click', function () { dlg.close(); });
    function fail(text) { alertBox.textContent = text; alertBox.hidden = false; }
    var savedId = item ? item.id : null;
    f.addEventListener('submit', async function (e) {
      e.preventDefault();
      alertBox.hidden = true;
      Object.keys(errors).forEach(function (k) { errors[k].textContent = ''; });
      var body = {};
      Object.keys(inputs).forEach(function (k) { if (k !== 'photo') body[k] = inputs[k].value.trim(); });
      if (body.price !== undefined) body.price = body.price.replace(/,/g, '');
      if (inputs.bargain) {
        delete body.bargain;
        body.minPrice = inputs.bargain.checked ? body.minPrice.replace(/,/g, '') : '';
        if (inputs.bargain.checked && !body.minPrice) { errors.minPrice.textContent = t('e_min'); return; }
      }
      save.disabled = true; save.textContent = t('saving');
      try {
        var file = inputs.photo && inputs.photo.files[0];
        var blob = null;
        if (file) { try { blob = await shrink(file); } catch (err) { fail(t('photo_type')); return; } }
        var r = await api(savedId ? 'PUT' : 'POST', '/api/' + which + (savedId ? '/' + savedId : ''), body);
        if (!r.ok) {
          Object.keys(r.data.fields || {}).forEach(function (k) { if (errors[k]) errors[k].textContent = t('e_' + r.data.fields[k]); });
          fail(message(r.data)); return;
        }
        savedId = r.data.item.id;
        if (blob) {
          var p = await api('POST', '/api/products/' + savedId + '/photo', blob, 'image/jpeg');
          if (!p.ok) { fail(t('photoFail') + ' ' + message(p.data)); changed(); return; }
        }
        dlg.close(); changed();
      } catch (err) { fail(t('fail')); }
      finally { save.disabled = false; save.textContent = t('save'); }
    });
    dlg.showModal();
  }

  document.addEventListener('kx:view', function (e) {
    var next = e.detail === 'products' || e.detail === 'customers' ? e.detail : null;
    if (next !== view) query = '';
    view = next; box.hidden = !view; ticket++;
    if (!view) return;
    shell(); load();
  });
})();
