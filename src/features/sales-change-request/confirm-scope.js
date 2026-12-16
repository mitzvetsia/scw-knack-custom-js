/*** SALES CHANGE REQUEST — CONFIRM SCOPE OF WORK ***/
/**
 * ClickUp 86bbu9qnu (2026-12-16). Sales used to "confirm" a scope by sending a
 * revision request, so a confirmation was processed as a revision. This is the
 * separate action: a "Confirm Scope of Work" button in the change-request bar on
 * the sales SOW page. It records who / when / which version on the SOW and tells
 * Ops (Make 07.07: the deal task moves Sales Bid Review -> Prepare Bid, a ClickUp
 * comment and a #installation-deals thread message). No revision record is made
 * and nothing goes back to the sub.
 *
 * Rules (Micah, 2026-12-16):
 *   - the bar itself only shows once a survey was requested on the SOW;
 *   - needs a submitted bid: a bid package names this SOW (field_2996 > 0) and,
 *     where the page lists the project's survey requests (view_4155), one of them
 *     has a first-bid-submitted date (field_2955);
 *   - greyed while the bar holds unsent change requests (confirm OR revise);
 *   - greyed once the CURRENT version is confirmed ("✓ Scope confirmed …");
 *   - available again ("Confirm again") when the line items changed since.
 *
 * The VERSION is a fingerprint of the worksheet's line items (CFG.confirmScope.
 * fpFields: product, qty, MDF/IDF, labor description, cabling flags, drop length,
 * connected to, bucket — never pricing), stored on the SOW (field_3329) at confirm
 * time and compared on every render. The stored confirmation is read off the SOW
 * views on the page (Builder: field_3327 / field_3328 / field_3329 as columns of
 * view_3827); until they are served, a per-tab marker written on a successful
 * confirm stands in.
 *
 * Reads : SCW.salesCR.CONFIG, ._state, ._h, .pendingCount, .sowDisplayLabel,
 *         .showToast, .refresh
 * Writes: SCW.salesCR.confirmScope
 */
(function () {
  'use strict';

  var ns  = window.SCW.salesCR;
  var CFG = ns.CONFIG;
  var C   = CFG.confirmScope || {};
  var S   = ns._state;
  var H   = ns._h;
  var P   = CFG.prefix;
  var MODAL_ID = P + '-confirm-overlay';
  var STYLE_ID = 'scw-scr-confirm-css';
  var MARK_KEY = 'scw:scopeconfirm:';

  // ── Who / gates ─────────────────────────────────────────
  function user() {
    try {
      var u = window.Knack && Knack.getUserAttributes && Knack.getUserAttributes();
      if (u && typeof u === 'object') return { id: u.id || '', name: u.name || '', email: u.email || '' };
    } catch (e) { /* ignore */ }
    return { id: '', name: '', email: '' };
  }
  function webhookUrl() {
    var url = (window.SCW && SCW.CONFIG && SCW.CONFIG[C.webhookKey]) || '';
    return (!url || /PLACEHOLDER/.test(url)) ? '' : url;
  }
  /** The button renders for this login: hook set, and the preview list (when
   *  non-empty) names the login. localStorage.scwConfirmScopePreview = '1'
   *  forces it on in one browser. */
  function canShow() {
    try { if (window.localStorage && localStorage.getItem('scwConfirmScopePreview') === '1') return true; } catch (e) {}
    if (!webhookUrl()) return false;
    var list = C.previewEmails || [];
    if (!list.length) return true;
    var em = (user().email || '').toLowerCase();
    for (var i = 0; i < list.length; i++) if (String(list[i]).toLowerCase() === em) return true;
    return false;
  }

  // ── Reading the page ────────────────────────────────────
  function sowId() { return (S.sowRecordId && S.sowRecordId()) || ''; }

  function sowAttrs() {
    var want = sowId();
    var views = C.sowViews || [];
    var first = null;
    for (var i = 0; i < views.length; i++) {
      var v = window.Knack && Knack.views && Knack.views[views[i]];
      var m = v && v.model;
      var a = m && ((m.data && m.data.attributes) || m.attributes);
      if (!a || !a.id) continue;
      if (!want || a.id === want) return a;
      if (!first) first = a;
    }
    return first;
  }
  function has(a, k) { return !!a && (Object.prototype.hasOwnProperty.call(a, k) || Object.prototype.hasOwnProperty.call(a, k + '_raw')); }
  function rawOf(a, k) {
    if (!a) return undefined;
    var r = a[k + '_raw'];
    return r !== undefined ? r : a[k];
  }
  function textOf(v) {
    if (v == null) return '';
    if (typeof v === 'object') {
      if (Array.isArray(v)) return v.map(textOf).join(', ');
      return String(v.date_formatted || v.date || v.timestamp || v.identifier || v.full || '');
    }
    return H.stripHtml ? H.stripHtml(String(v)).trim() : String(v).replace(/<[^>]*>/g, ' ').trim();
  }
  function numOf(v) {
    if (v == null || v === '') return null;
    var n = parseFloat(String(typeof v === 'object' ? textOf(v) : v).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : null;
  }

  function records() {
    var v = window.Knack && Knack.views && Knack.views[CFG.worksheetView];
    var models = v && v.model && v.model.data && v.model.data.models;
    if (!models) return null;
    var out = [];
    for (var i = 0; i < models.length; i++) out.push(models[i].attributes || models[i]);
    return out;
  }

  // ── The version fingerprint ─────────────────────────────
  function ids(v) {
    if (v == null || v === '') return '';
    if (!Array.isArray(v)) v = [v];
    var out = [];
    for (var i = 0; i < v.length; i++) {
      var x = v[i];
      var id = x && typeof x === 'object' ? x.id : x;
      if (id) out.push(String(id));
    }
    return out.sort().join('+');
  }
  function norm(rec, f) {
    var v = rawOf(rec, f.key);
    if (f.kind === 'ids') return ids(v);
    if (f.kind === 'num') { var n = numOf(v); return n == null ? '' : String(n); }
    if (f.kind === 'bool') {
      var s = String(v == null ? '' : (typeof v === 'object' ? textOf(v) : v)).toLowerCase();
      return (s === 'true' || s === 'yes') ? '1' : '';
    }
    return textOf(v).toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function fnv(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  /** 'v1-<count>-<hash>' over the worksheet's line items; '' when not loaded. */
  function fingerprint(recs) {
    recs = recs || records();
    if (!recs) return '';
    var fields = C.fpFields || [];
    var lines = [];
    for (var i = 0; i < recs.length; i++) {
      var r = recs[i];
      if (!r || !r.id) continue;
      var parts = [r.id];
      for (var j = 0; j < fields.length; j++) parts.push(norm(r, fields[j]));
      lines.push(parts.join('|'));
    }
    lines.sort();
    return 'v1-' + lines.length + '-' + fnv(lines.join('\n'));
  }

  // ── Stored confirmation (SOW fields, else this tab's marker) ──
  function readMarker(id) {
    try { return JSON.parse(sessionStorage.getItem(MARK_KEY + id) || 'null'); } catch (e) { return null; }
  }
  function writeMarker(id, o) {
    try { sessionStorage.setItem(MARK_KEY + id, JSON.stringify(o)); } catch (e) {}
  }
  function stored() {
    var a = sowAttrs();
    var ver = a ? textOf(rawOf(a, C.versionField)) : '';
    if (ver) {
      return {
        version: ver,
        at: textOf(a[C.atField]) || textOf(rawOf(a, C.atField)),
        by: textOf(rawOf(a, C.byField)).replace(/\s*<[^>]*>\s*$/, ''),
        source: 'record'
      };
    }
    var m = readMarker(sowId());
    if (m && m.version) return { version: m.version, at: m.at || '', by: m.by || '', source: 'marker' };
    return null;
  }

  // ── Bid gate ────────────────────────────────────────────
  function bidState() {
    var a = sowAttrs();
    var countKnown = has(a, C.bidCountField);
    var count = countKnown ? numOf(rawOf(a, C.bidCountField)) : null;
    if (countKnown && !(count > 0)) {
      return { ok: false, reason: 'No bid has been made for this SOW yet. Confirm the scope once the sub has submitted a bid.' };
    }
    var sv = window.Knack && Knack.views && Knack.views[C.surveyView];
    var models = sv && sv.model && sv.model.data && sv.model.data.models;
    if (models && document.getElementById(C.surveyView)) {
      for (var i = 0; i < models.length; i++) {
        var r = models[i].attributes || models[i];
        if (textOf(rawOf(r, C.firstBidField))) return { ok: true, reason: '' };
      }
      return { ok: false, reason: 'The sub has not submitted a bid yet. Confirm the scope once the bid is in.' };
    }
    if (countKnown) return { ok: true, reason: '' };
    return { ok: false, reason: 'This page cannot tell whether a bid has been submitted, so the scope cannot be confirmed here yet.' };
  }

  /** Everything the bar needs. status: 'none' | 'current' | 'stale'. */
  function state() {
    var live = fingerprint();
    var st = stored();
    var status = 'none';
    if (st && st.version) status = (live && st.version === live) ? 'current' : 'stale';
    return {
      pending: ns.pendingCount ? ns.pendingCount() : 0,
      bid: bidState(),
      stored: st,
      live: live,
      status: status
    };
  }

  // ── Styles ──────────────────────────────────────────────
  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      '.' + P + '-bar-btn--confirm { background: #15803d; color: #fff; }',
      '.' + P + '-bar-btn--confirm.is-stale { background: #b45309; }',
      '.' + P + '-bar-confirm-status { display: inline-flex; align-items: center; gap: 4px; font-size: 12px;',
      '  font-weight: 600; padding: 3px 8px; border-radius: 999px; margin-right: 6px; white-space: nowrap; }',
      '.' + P + '-bar-confirm-status.is-current { color: #166534; background: #dcfce7; }',
      '.' + P + '-bar-confirm-status.is-stale { color: #92400e; background: #fef3c7; }',
      '#' + MODAL_ID + ' .' + P + '-confirm-facts { margin: 0 0 10px; padding-left: 18px; font-size: 13px; color: #334155; }',
      '#' + MODAL_ID + ' .' + P + '-confirm-facts li { margin: 3px 0; }',
      '#' + MODAL_ID + ' .' + P + '-confirm-err { color: #b91c1c; font-size: 13px; margin-top: 8px; display: none; }',
      '#' + MODAL_ID + ' .' + P + '-modal__btn--confirm { background: #15803d; color: #fff; }'
    ].join('\n');
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = css;
    document.head.appendChild(s);
  }

  // ── The bar: status chip + button (called by render.js) ──
  function decorateBar(topRow, beforeEl) {
    if (!topRow || !canShow()) return;
    injectStyles();
    var st = state();
    if (st.status === 'current' || st.status === 'stale') {
      var chip = H.el('span', P + '-bar-confirm-status is-' + st.status);
      var who = (st.stored.by ? ' by ' + st.stored.by : '');
      var when = st.stored.at ? ' ' + st.stored.at : '';
      chip.textContent = st.status === 'current'
        ? '✓ Scope confirmed' + when + who
        : 'Confirmed' + when + who + ' — scope changed since';
      chip.title = st.status === 'current'
        ? 'The line items have not changed since Sales confirmed this scope.'
        : 'The line items changed after the scope was confirmed, so that confirmation no longer applies. Confirm again once the scope is right.';
      chip.setAttribute('data-scw-confirm-status', st.status);
      topRow.insertBefore(chip, beforeEl || null);
    }
    var label = st.status === 'stale' ? 'Confirm Scope again' : (st.status === 'current' ? 'Scope Confirmed' : 'Confirm Scope of Work');
    var btn = H.el('button', P + '-bar-btn ' + P + '-bar-btn--confirm' + (st.status === 'stale' ? ' is-stale' : ''), label);
    btn.setAttribute('data-scw-confirm-scope', '');
    var why = '';
    if (st.status === 'current') why = 'This version of the scope is already confirmed.';
    else if (st.pending > 0) why = 'You have ' + st.pending + ' pending change' + (st.pending === 1 ? '' : 's') +
      '. Submit them as a revision or clear them first: a scope is either confirmed or revised, not both.';
    else if (!st.bid.ok) why = st.bid.reason;
    else if (!st.live) why = 'The line items are still loading.';
    btn.disabled = !!why;
    btn.title = why || 'Confirm that this scope of work is right as it stands. This is not a revision: nothing goes back to the sub.';
    btn.addEventListener('click', function () { if (!btn.disabled) open(); });
    topRow.insertBefore(btn, beforeEl || null);
  }

  // ── Modal + send ────────────────────────────────────────
  function closeModal() {
    var o = document.getElementById(MODAL_ID);
    if (o) o.remove();
  }

  function open() {
    if (ns.injectStyles) ns.injectStyles();
    injectStyles();
    closeModal();
    var st = state();
    if (st.pending > 0 || !st.bid.ok || !st.live) return;
    var lbl = (ns.sowDisplayLabel && ns.sowDisplayLabel()) || '';
    var recs = records() || [];

    var overlay = H.el('div', P + '-overlay');
    overlay.id = MODAL_ID;
    overlay.addEventListener('click', function (e) { if (e.target === overlay && !overlay._busy) closeModal(); });
    var modal = H.el('div', P + '-modal');
    var header = H.el('div', P + '-modal__header');
    var hl = H.el('div');
    hl.appendChild(H.el('div', P + '-modal__title', 'Confirm Scope of Work' + (lbl ? ' — SOW ' + lbl : '')));
    hl.appendChild(H.el('div', P + '-modal__subtitle', 'The scope is right as it stands. This is not a revision request.'));
    header.appendChild(hl);
    var x = H.el('button', P + '-modal__close', '×');
    x.addEventListener('click', function () { if (!overlay._busy) closeModal(); });
    header.appendChild(x);
    modal.appendChild(header);

    var body = H.el('div', P + '-modal__body');
    var facts = H.el('ul', P + '-confirm-facts');
    [
      'Confirms the ' + recs.length + ' line item' + (recs.length === 1 ? '' : 's') + ' on this SOW as they are now.',
      'Moves the deal task from Sales Bid Review to Prepare Bid, and lets Ops know who confirmed it and when.',
      'Creates no revision and sends nothing back to the sub.',
      'If the line items change later, this confirmation no longer applies and you can confirm again.'
    ].forEach(function (t) { facts.appendChild(H.el('li', '', t)); });
    body.appendChild(facts);
    if (st.status === 'stale' && st.stored) {
      body.appendChild(H.el('div', P + '-modal__hint',
        'Last confirmed' + (st.stored.at ? ' ' + st.stored.at : '') + (st.stored.by ? ' by ' + st.stored.by : '') +
        '; the line items have changed since.'));
    }
    var ta = document.createElement('textarea');
    ta.className = P + '-modal__textarea';
    ta.placeholder = 'Note for Ops (optional)';
    ta.rows = 3;
    body.appendChild(ta);
    var err = H.el('div', P + '-confirm-err');
    body.appendChild(err);
    modal.appendChild(body);

    var footer = H.el('div', P + '-modal__footer');
    var cancel = H.el('button', P + '-modal__btn ' + P + '-modal__btn--cancel', 'Cancel');
    cancel.addEventListener('click', function () { if (!overlay._busy) closeModal(); });
    footer.appendChild(cancel);
    var go = H.el('button', P + '-modal__btn ' + P + '-modal__btn--confirm', 'Confirm Scope of Work');
    go.setAttribute('data-scw-confirm-go', '');
    go.addEventListener('click', function () {
      overlay._busy = true;
      go.disabled = cancel.disabled = true;
      go.textContent = 'Confirming…';
      err.style.display = 'none';
      send(ta.value.trim()).then(function (res) {
        overlay._busy = false;
        if (res.ok) {
          closeModal();
          if (ns.showToast) ns.showToast('Scope confirmed. Ops has been told.', 'success');
          if (ns.refresh) ns.refresh();
          return;
        }
        go.disabled = cancel.disabled = false;
        go.textContent = 'Confirm Scope of Work';
        err.textContent = 'The confirmation was not sent (' + res.message + '). Nothing changed; try again.';
        err.style.display = 'block';
      });
    });
    footer.appendChild(go);
    modal.appendChild(footer);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }

  function buildPayload(note) {
    var recs = records() || [];
    var u = user();
    return {
      action: 'confirm-scope',
      sowId: sowId(),
      sowLabel: (ns.sowDisplayLabel && ns.sowDisplayLabel()) || '',
      fingerprint: fingerprint(recs),
      lineItemCount: recs.length,
      confirmedBy: u,
      confirmedAt: new Date().toISOString(),
      note: note || '',
      pageUrl: String(window.location.href || '')
    };
  }

  /** POST to Make 07.07. Resolves { ok, message, data }. A 2xx is a send
   *  (Make answers JSON once the SOW is written; a plain "Accepted" means the
   *  scenario queued it). */
  function send(note) {
    var url = webhookUrl();
    if (!url) return Promise.resolve({ ok: false, message: 'the confirm webhook is not configured' });
    var payload = buildPayload(note);
    if (!payload.sowId) return Promise.resolve({ ok: false, message: 'could not tell which SOW this page is' });
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (resp) {
      return resp.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { /* "Accepted" */ }
        if (!resp.ok) return { ok: false, message: 'HTTP ' + resp.status, data: data };
        writeMarker(payload.sowId, {
          version: payload.fingerprint,
          at: (data && data.confirmedAt) || new Date().toLocaleDateString('en-US'),
          by: payload.confirmedBy.name || payload.confirmedBy.email || '',
          ts: Date.now()
        });
        return { ok: true, message: '', data: data, payload: payload };
      });
    }, function (e) {
      return { ok: false, message: (e && e.message) || 'network error' };
    });
  }

  // Repaint the bar when the views the rules read finish loading (the bar can
  // render before the SOW details or the survey list).
  function repaint() {
    if (typeof ns.renderActionBar === 'function') {
      try { ns.renderActionBar(); } catch (e) { /* bar not on this page */ }
    }
  }
  if (window.SCW && typeof SCW.onViewRender === 'function') {
    (C.sowViews || []).concat([C.surveyView]).forEach(function (vid) {
      if (vid) SCW.onViewRender(vid, function () { setTimeout(repaint, 300); }, CFG.eventNs + 'Confirm');
    });
  }

  ns.confirmScope = {
    decorateBar: decorateBar,
    open: open,
    state: state,
    fingerprint: fingerprint,
    canShow: canShow,
    _send: send,
    _buildPayload: buildPayload
  };
})();
