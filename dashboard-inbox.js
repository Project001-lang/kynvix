/* WhatsApp inbox screen */
(function () {
  'use strict';
  var T = {
    en: { notOwner: 'WhatsApp is not connected for your business yet.', setup: 'WhatsApp is not set up yet. Add the four WHATSAPP lines to your .env file, then restart Kynvix.', empty: 'No messages yet. Send a WhatsApp message to your test number.', pick: 'Choose a chat to read it.', back: 'All chats', type: 'Type a reply', send: 'Send', save: 'Save as customer', saved: 'Saved to Customers.', closed: 'More than 24 hours since their last message. WhatsApp only allows a template now.', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Not delivered',
      not_connected: 'WhatsApp is not connected.', empty_msg: 'Type a message first.', window_closed: 'The 24-hour reply window has closed.', offline: 'Could not reach WhatsApp. Check your internet.', token_expired: 'Your WhatsApp access token has expired. Generate a new one, put it in .env and restart.', refused: 'WhatsApp refused the message.',
      aiTitle: 'AI assistant', off: 'Off', draft: 'Suggest replies (I send)', auto: 'Reply on its own', notes: 'What the AI should know: delivery areas and fees, how to pay, opening hours, location', saveNotes: 'Save', noKey: 'Add your AI key to .env and restart Kynvix to switch this on.', aiError: 'Last AI problem: ', needs: 'Needs you', paused: 'AI is paused in this chat. You are in charge.', takeOver: 'Pause AI here', resume: 'Let AI reply again', suggest: 'Suggest a reply', byAi: 'AI', thinking: 'Thinking…',
      ai_no_key: 'Add your AI key to .env and restart Kynvix.', ai_offline: 'Could not reach the AI service.', ai_refused: 'The AI service refused the request.', nothing_to_answer: 'There is no new customer message to answer.' },
    fr: { notOwner: 'WhatsApp n’est pas encore connecté pour votre entreprise.', setup: 'WhatsApp n’est pas configuré. Ajoutez les quatre lignes WHATSAPP au fichier .env puis redémarrez Kynvix.', empty: 'Aucun message. Envoyez un message WhatsApp à votre numéro de test.', pick: 'Choisissez une discussion.', back: 'Toutes les discussions', type: 'Écrire une réponse', send: 'Envoyer', save: 'Ajouter aux clients', saved: 'Ajouté aux clients.', closed: 'Plus de 24 heures depuis son dernier message. WhatsApp n’autorise qu’un modèle.', sent: 'Envoyé', delivered: 'Distribué', read: 'Lu', failed: 'Non distribué',
      not_connected: 'WhatsApp n’est pas connecté.', empty_msg: 'Écrivez un message.', window_closed: 'Le délai de 24 heures est dépassé.', offline: 'Impossible de joindre WhatsApp. Vérifiez internet.', token_expired: 'Le jeton WhatsApp a expiré. Créez-en un, mettez-le dans .env et redémarrez.', refused: 'WhatsApp a refusé le message.',
      aiTitle: 'Assistant IA', off: 'Désactivé', draft: 'Proposer (j’envoie)', auto: 'Répondre seul', notes: 'Ce que l’IA doit savoir : livraison, paiement, horaires, adresse', saveNotes: 'Enregistrer', noKey: 'Ajoutez la clé IA dans .env puis redémarrez Kynvix.', aiError: 'Dernier problème IA : ', needs: 'À traiter', paused: 'IA en pause dans cette discussion.', takeOver: 'Mettre l’IA en pause', resume: 'Laisser l’IA répondre', suggest: 'Proposer une réponse', byAi: 'IA', thinking: 'Réflexion…',
      ai_no_key: 'Ajoutez la clé IA dans .env puis redémarrez.', ai_offline: 'Impossible de joindre l’IA.', ai_refused: 'L’IA a refusé la demande.', nothing_to_answer: 'Aucun nouveau message à traiter.' }
  };
  var ui = window.kxUI, el = ui.el, api = ui.api;
  function lang() { return document.documentElement.lang === 'fr' ? 'fr' : 'en'; }
  function t(k) { return T[lang()][k] || T.en[k] || k; }
  var box = document.getElementById('inboxView');
  var openNotes = false, used = '', open = false, chat = null, draft = '', timer = null, lastSeen = '', ticket = 0, data = null;

  function time(ms) { return new Date(ms).toLocaleString(lang(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function note(text) { return el('p', { class: 'card cat-empty', text: text }); }
  function button(text, cls, fn) { var b = el('button', { type: 'button', class: 'btn ' + cls, text: text }); b.addEventListener('click', fn); return b; }

  function threads() {
    var map = {};
    data.items.forEach(function (m) {
      var c = map[m.phone] || (map[m.phone] = { phone: m.phone, name: '', messages: [], lastIn: 0 });
      c.messages.push(m);
      if (m.name) c.name = m.name;
      if (m.direction === 'in') c.lastIn = Math.max(c.lastIn, m.at);
    });
    return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return b.messages[b.messages.length - 1].at - a.messages[a.messages.length - 1].at; });
  }

  function state(phone) { return (data.chats || []).filter(function (c) { return c.phone === phone; })[0] || { paused: 0, needs: '', draft: '' }; }
  function code(d) { var c = d.code === 'empty' ? 'empty_msg' : d.code; return T.en[c] ? t(c) + (d.detail && /refused/.test(c) ? ' (' + d.detail + ')' : '') : ui.message(d); }
  async function change(method, url, body) {
    try { var r = await api(method, url, body); if (!r.ok) window.alert(code(r.data)); } catch (e) { window.alert(ui.message({})); }
    lastSeen = ''; await load();
  }

  function aiPanel() {
    var a = data.ai;
    var pick = el('select', { class: 'cat-search wa-mode', 'aria-label': t('aiTitle') }, ['off', 'draft', 'auto'].map(function (m) { return el('option', { value: m, text: t(m) }); }));
    pick.value = a.mode;
    pick.addEventListener('change', function () { change('PUT', '/api/inbox/ai', { mode: pick.value }); });
    var notes = el('textarea', { class: 'wa-input wa-notes', rows: '5', maxlength: '4000', 'aria-label': t('notes') });
    notes.value = a.notes;
    var details = el('details', {}, [el('summary', { text: t('notes') }), notes, button(t('saveNotes'), 'btn-outline btn-sm', function () { openNotes = false; change('PUT', '/api/inbox/ai', { notes: notes.value }); })]);
    details.open = openNotes;
    details.addEventListener('toggle', function () { openNotes = details.open; });
    return el('div', { class: 'card wa-ai' }, [
      el('div', { class: 'wa-head' }, [el('strong', { text: t('aiTitle') }), pick]),
      a.ready ? null : el('p', { class: 'hint-small', text: t('noKey') }),
      a.error ? el('p', { class: 'alert error', text: t('aiError') + a.error }) : null,
      details]);
  }

  function draw() {
    if (!data.owner) { box.replaceChildren(note(t('notOwner'))); return; }
    var all = threads(), out = [];
    all.sort(function (a, b) { return (state(b.phone).needs ? 1 : 0) - (state(a.phone).needs ? 1 : 0); });
    if (!data.connected) out.push(note(t('setup')));
    var current = all.filter(function (c) { return c.phone === chat; })[0];
    if (!current) {
      chat = null;
      out.push(aiPanel());
      if (!all.length && data.connected) out.push(note(t('empty')));
      var rows = el('div', { class: 'cat-rows' }, all.map(function (c) {
        var last = c.messages[c.messages.length - 1];
        var row = el('button', { type: 'button', class: 'card wa-chat' }, [
          el('strong', { text: c.name || '+' + c.phone }), state(c.phone).needs ? el('span', { class: 'ord-badge unpaid', text: t('needs') + ': ' + state(c.phone).needs }) : null, el('span', { class: 'wa-preview', text: last.body }), el('span', { class: 'hint-small', text: time(last.at) })]);
        row.addEventListener('click', function () { chat = c.phone; draft = ''; used = ''; draw(); });
        return row;
      }));
      box.replaceChildren.apply(box, out.concat([rows]));
      return;
    }
    var head = el('div', { class: 'wa-head' }, [
      button(t('back'), 'btn-outline btn-sm', function () { chat = null; draw(); }),
      el('h3', { text: (current.name ? current.name + ' · ' : '') + '+' + current.phone })]);
    var save = button(t('save'), 'btn-outline btn-sm', async function () {
      save.disabled = true;
      var r = await api('POST', '/api/customers', { name: current.name || '+' + current.phone, phone: '+' + current.phone });
      if (r.ok) { save.textContent = t('saved'); document.dispatchEvent(new CustomEvent('kx:refresh')); } else { save.disabled = false; window.alert(ui.message(r.data)); }
    });
    if (data.canEdit) head.appendChild(save);
    var st = state(current.phone);
    if (data.ai.mode !== 'off') head.appendChild(button(t(st.paused ? 'resume' : 'takeOver'), 'btn-outline btn-sm', function () { change('POST', '/api/inbox/chat', { phone: current.phone, paused: !st.paused }); }));
    var log = el('div', { class: 'card wa-log' }, current.messages.map(function (m) {
      return el('div', { class: 'wa-msg ' + m.direction }, [el('p', { text: m.body }), el('span', { class: 'wa-time', text: (m.ai ? t('byAi') + ' · ' : '') + time(m.at) + (m.direction === 'out' ? ' · ' + t(m.status) : '') })]);
    }));
    out.push(head, log);
    if (st.needs) out.push(el('p', { class: 'alert error', text: t('needs') + ': ' + st.needs }));
    if (st.paused && data.ai.mode !== 'off') out.push(el('p', { class: 'hint-small', text: t('paused') }));
    if (data.connected && data.canEdit) {
      if (Date.now() - current.lastIn > 24 * 60 * 60 * 1000) out.push(note(t('closed')));
      else {
        var input = el('textarea', { class: 'wa-input', rows: '2', maxlength: '4096', placeholder: t('type'), 'aria-label': t('type') });
        // Put a new AI suggestion in the box, unless the owner is already writing something.
        if (st.draft && st.draft !== used && (!draft || draft === used)) { draft = st.draft; used = st.draft; }
        input.value = draft;
        input.addEventListener('input', function () { draft = input.value; });
        var alertBox = el('div', { class: 'alert error', role: 'alert' }); alertBox.hidden = true;
        var send = el('button', { type: 'submit', class: 'btn btn-primary', text: t('send') });
        var form = el('form', { class: 'wa-reply', novalidate: '' }, [input, send]);
        if (data.ai.ready && current.messages[current.messages.length - 1].direction === 'in') {
          var suggest = button(t('suggest'), 'btn-outline btn-sm wa-suggest', async function () {
            suggest.disabled = true; suggest.textContent = t('thinking'); draft = ''; used = '';
            await change('POST', '/api/inbox/draft', { phone: current.phone });
            suggest.disabled = false; suggest.textContent = t('suggest');
          });
          out.push(suggest);
        }
        form.addEventListener('submit', async function (e) {
          e.preventDefault(); alertBox.hidden = true;
          if (!input.value.trim()) return;
          send.disabled = true;
          var text = null;
          try {
            var r = await api('POST', '/api/inbox/reply', { phone: current.phone, text: input.value });
            if (r.ok) { draft = ''; used = ''; lastSeen = ''; await load(); return; }
            text = code(r.data);
          } catch (err) { text = ui.message({}); }
          alertBox.textContent = text; alertBox.hidden = false; send.disabled = false;
        });
        out.push(alertBox, form);
      }
    }
    box.replaceChildren.apply(box, out);
    log.scrollTop = log.scrollHeight;
  }

  // Redraw only when something changed, so typing is not interrupted.
  async function load() {
    var mine = ++ticket;
    try {
      var r = await api('GET', '/api/inbox');
      if (mine !== ticket || !open) return;
      if (!r.ok) { box.replaceChildren(note(ui.message(r.data))); lastSeen = ''; return; }
      var now = JSON.stringify(r.data) + lang();
      if (now === lastSeen) return;
      var active = document.activeElement;
      // Don't redraw while the owner is writing notes for the AI.
      if (active && (active.classList.contains('wa-notes') || active.classList.contains('wa-mode')) && lastSeen) return;
      var typing = active && active.classList.contains('wa-input');
      data = r.data; lastSeen = now; draw();
      if (typing && box.querySelector('.wa-input')) box.querySelector('.wa-input').focus();
    } catch (e) { if (mine === ticket && !data) box.replaceChildren(note(ui.message({}))); }
  }

  document.addEventListener('kx:view', function (e) {
    var next = e.detail === 'inbox';
    if (next !== open) { chat = null; draft = ''; }
    open = next; box.hidden = !open; lastSeen = ''; ticket++;
    clearInterval(timer);
    if (!open) return;
    load(); timer = setInterval(load, 4000);
  });
})();
