/*** SOW DELETE CONFIRM — "are you sure?" before a scope of work is deleted ***/
/**
 * ClickUp 86bd3yf2p (Jon Carter, 2026-11): "it's too easy to delete a scope of work
 * unintentionally … if the page jumps and someone clicks on delete erroneously, the SOW
 * is done for."
 *
 * Why there was no prompt: delete-intercept.js answers Knack's own "Are you sure you want
 * to delete this?" for the user (line-item deletes are one click by design), and the SOW
 * list's Delete — the card button sow-grid-cards.js builds on BUILD SOW (view_3325), and
 * the trashcan in that grid's Table view — is the same native Knack delete link. One
 * click, the SOW header is gone, no undo.
 *
 * What this does: a capture-phase click on a.kn-link-delete inside a configured SOW grid
 * is stopped before Knack sees it, and a window names the SOW (number, name, project
 * total) and what the page knows is attached to it (survey requested, bids, published
 * proposals, line items and how many are on no other SOW). Only "Yes, delete SOW n"
 * re-fires the click on the row's CURRENT link (the grid may have re-rendered meanwhile)
 * with a one-shot pass, and Knack deletes as before.
 *
 * Against the slip that prompted the task: the delete button is dead for `armMs` after
 * the window opens (a double-click lands on nothing), focus starts on "Keep it" (Enter
 * keeps), Esc and a click outside keep. A SOW with a survey, bids or a published
 * proposal also needs its "I understand" box ticked.
 *
 * Pending survey requests (2026-12-08): a request raised from this SOW (REL_scope of work
 * field_2329, status PENDING) loses that link when the SOW is deleted, and Mark Ready then
 * sends nothing (LATC 68715772796). The window reads them off the proposal-preview page's
 * grid (CONFIG.requests), names them, and offers to move them to another SOW on the project
 * first; the SOW is deleted only once every move landed. The arming delay also waits for
 * that read. A failed read says so and does not block the delete.
 *
 * Add a grid by adding a `views` entry. Nothing here deletes anything itself.
 */
(function () {
  'use strict';

  window.SCW = window.SCW || {};

  var STYLE_ID = 'scw-sow-delete-confirm-css';

  var CONFIG = {
    views: {
      // BUILD SOW (Projects → Project Dashboard → BUILD SOW): "Scopes of Work"
      view_3325: { proposalsView: 'view_3885', itemsView: 'view_3962' },
      // RECONCILE BIDS (Projects → Project Dashboard → RECONCILE BIDS): "Scopes of Work"
      // — a hidden data source there; listed so its Delete link can never be one click.
      view_3918: { proposalsView: '', itemsView: 'view_3921' }
    },
    fields: {
      id:       'field_2122',   // ID ("60486704913-SW1589")
      name:     'field_2126',   // NAME
      survey:   'field_2706',   // FLAG_survey requested
      released: 'field_2725',   // FLAG_released to sales
      bids:     'field_2737',   // SYS_count of associated bids
      total:    'field_2200'    // Project Total
    },
    proposalSow:  'field_2666', // published proposal → its SOW
    proposalName: 'field_2665',
    itemSow:      'field_2154', // SOW line item → its SOWs
    sowType:      'field_2952', // FLAG_SOW type (change orders are never a move target)
    // Pending survey requests linked to the SOW (2026-12-08, LATC 68715772796): deleting the
    // SOW empties the request's REL_scope of work, and Mark Ready then sends nothing. There
    // is no request grid on the delete pages, so the window reads the proposal-preview
    // page's "SOW_OPS_site survey requests" grid (view_4141: PENDING requests connected to
    // the SOW through field_2329) by that page's address, and moves a request by a PUT of
    // field_2329 through the same grid (inline-editable there). Blank `view` = off.
    requests: {
      view:     'view_4141',
      scene:    'scene_1096',
      crumb:    'proposal_id',  // the proposal-preview page's record = the SOW
      sowField: 'field_2329',   // REL_scope of work
      status:   'field_2992',   // FLAG_status (PENDING / SUBMITTED)
      date:     'field_1195',   // SYS_request date
      by:       'field_2330',   // REL_request created by
      timeoutMs: 8000
    },
    armMs: 700,
    passMs: 1500
  };

  var _pass = null;     // { viewKey, id, until } — the one click the window lets through
  var _open = null;     // the open window's close(), so a second click never stacks two

  // ── reads ───────────────────────────────────────────────────
  function modelsOf(viewKey) {
    try {
      var v = window.Knack && Knack.views && Knack.views[viewKey];
      return (v && v.model && v.model.data && v.model.data.models) || [];
    } catch (e) { return []; }
  }
  function attrsOf(m) { return (m && (m.attributes || m)) || {}; }
  function viewOnPage(viewKey) {
    return !!(viewKey && window.Knack && Knack.views && Knack.views[viewKey] && Knack.views[viewKey].model);
  }
  function plain(v) {
    return String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function rowAttrs(viewKey, id) {
    var models = modelsOf(viewKey);
    for (var i = 0; i < models.length; i++) {
      if ((models[i].id || attrsOf(models[i]).id) === id) return attrsOf(models[i]);
    }
    return null;
  }
  /** Display text of a field: the model first, the grid cell when the model is not there. */
  function text(attrs, tr, fk) {
    if (attrs) {
      var raw = attrs[fk + '_raw'];
      if (raw != null && typeof raw !== 'object') return plain(raw);
      if (attrs[fk] != null && typeof attrs[fk] !== 'object') return plain(attrs[fk]);
    }
    var td = tr && tr.querySelector('td.' + fk + ', td[data-field-key="' + fk + '"]');
    return td ? plain(td.textContent) : '';
  }
  function isYes(attrs, tr, fk) {
    var raw = attrs && attrs[fk + '_raw'];
    if (typeof raw === 'boolean') return raw;
    var s = text(attrs, tr, fk).toLowerCase();
    return s === 'yes' || s === 'true';
  }
  function connIds(attrs, fk) {
    var raw = attrs && attrs[fk + '_raw'];
    if (!raw) return [];
    if (!Array.isArray(raw)) raw = [raw];
    var out = [];
    for (var i = 0; i < raw.length; i++) if (raw[i] && raw[i].id) out.push(raw[i].id);
    return out;
  }
  function money(attrs, tr, fk) {
    var raw = attrs && attrs[fk + '_raw'];
    var n = typeof raw === 'number' ? raw : parseFloat(text(attrs, tr, fk).replace(/[$,\s]/g, ''));
    if (isNaN(n)) return '';
    return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  /** "60486704913-SW1589" → "1589"; "…-SW1855CO" → "1855CO"; no SW token → ''. */
  function sowNumber(idText) {
    var m = /SW-?\s*(\d+\s*(?:CO)?)(?![A-Za-z0-9])/i.exec(idText || '');
    return m ? m[1].replace(/\s+/g, '').toUpperCase() : '';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  /** Everything the page can say about the SOW in the row. */
  function facts(viewKey, sowId, tr) {
    var cfg = CONFIG.views[viewKey] || {};
    var F = CONFIG.fields;
    var attrs = rowAttrs(viewKey, sowId);
    var idText = text(attrs, tr, F.id);
    var num = sowNumber(idText);
    var out = {
      sowId: sowId,
      label: num ? 'SOW ' + num : (idText ? 'SOW ' + idText : 'this SOW'),
      name: text(attrs, tr, F.name),
      total: money(attrs, tr, F.total),
      survey: isYes(attrs, tr, F.survey),
      released: isYes(attrs, tr, F.released),
      bids: parseInt(text(attrs, tr, F.bids), 10) || 0,
      proposals: [],
      items: null,          // null = the page has no line-item grid to count from
      itemsOnlyHere: 0
    };
    if (viewOnPage(cfg.proposalsView)) {
      var props = modelsOf(cfg.proposalsView);
      for (var i = 0; i < props.length; i++) {
        var pa = attrsOf(props[i]);
        if (connIds(pa, CONFIG.proposalSow).indexOf(sowId) >= 0) out.proposals.push(plain(pa[CONFIG.proposalName]) || 'a proposal');
      }
    }
    if (viewOnPage(cfg.itemsView)) {
      var items = modelsOf(cfg.itemsView);
      out.items = 0;
      for (var j = 0; j < items.length; j++) {
        var ids = connIds(attrsOf(items[j]), CONFIG.itemSow);
        if (ids.indexOf(sowId) < 0) continue;
        out.items++;
        if (ids.length === 1) out.itemsOnlyHere++;
      }
    }
    out.heavy = out.survey || out.bids > 0 || out.proposals.length > 0;
    out.otherSows = otherSows(viewKey, sowId);
    return out;
  }

  /** The project's other SOWs (the grid's rows), change orders left out: the move targets. */
  function otherSows(viewKey, sowId) {
    var F = CONFIG.fields, out = [];
    var models = modelsOf(viewKey);
    for (var i = 0; i < models.length; i++) {
      var a = attrsOf(models[i]);
      var id = models[i].id || a.id;
      if (!id || id === sowId) continue;
      var idText = text(a, null, F.id);
      var num = sowNumber(idText);
      if (/CO$/.test(num) || /change order/i.test(text(a, null, CONFIG.sowType))) continue;
      out.push({ id: id, label: num ? 'SOW ' + num : (idText ? 'SOW ' + idText : 'SOW'), name: text(a, null, F.name) });
    }
    return out;
  }

  // ── pending survey requests (read + move through the proposal-preview grid) ──
  function unwrap(resp) { return (resp && resp.record && typeof resp.record === 'object') ? resp.record : resp; }
  function connLabel(attrs, fk) {
    var raw = attrs && attrs[fk + '_raw'];
    if (Array.isArray(raw)) raw = raw[0];
    return raw && raw.identifier ? plain(raw.identifier) : '';
  }
  function ajax(opts) {
    if (SCW.knackAjax) return SCW.knackAjax(opts);
    if (window.$ && $.ajax) return $.ajax(opts);
    if (opts.error) opts.error({ status: 0 });
  }

  /** cb(err, [{ id, date, by }]) — the PENDING requests whose REL_scope of work is this SOW. */
  function loadRequests(sowId, cb) {
    var R = CONFIG.requests;
    if (!R || !R.view || typeof Knack === 'undefined' || !Knack.api_url) { cb(null, null); return; }
    var scene = R.scene || (SCW.sceneOfView && SCW.sceneOfView(R.view)) || '';
    var url = Knack.api_url + '/v1/scenes/' + scene + '/views/' + R.view +
      '/records?format=both&rows_per_page=100&' + encodeURIComponent(R.crumb) + '=' + encodeURIComponent(sowId);
    var done = false;
    var timer = setTimeout(function () { if (!done) { done = true; cb({ status: 'timeout' }); } }, R.timeoutMs);
    ajax({
      url: url, type: 'GET', cache: false,
      success: function (resp) {
        if (done) return;
        done = true; clearTimeout(timer);
        var recs = (resp && resp.records) || [], out = [];
        for (var i = 0; i < recs.length; i++) {
          var r = recs[i];
          var st = text(r, null, R.status);
          if (st && !/pending/i.test(st)) continue;
          var links = connIds(r, R.sowField);
          if (links.length && links.indexOf(sowId) < 0) continue;   // the grid already scopes it; belt and braces
          out.push({ id: r.id, date: text(r, null, R.date), by: connLabel(r, R.by) });
        }
        cb(null, out);
      },
      error: function (xhr) {
        if (done) return;
        done = true; clearTimeout(timer);
        cb({ status: xhr && xhr.status });
      }
    });
  }

  /** cb(err) — PUT REL_scope of work = [targetId] on one request, retried on 0 / 408 / 429 / 5xx,
   *  and only counted when the reply's record names the target. */
  function moveRequest(reqId, targetId, cb, attempt) {
    var R = CONFIG.requests;
    attempt = attempt || 1;
    var url = SCW.knackRecordUrl ? SCW.knackRecordUrl(R.view, reqId)
      : Knack.api_url + '/v1/pages/' + R.scene + '/views/' + R.view + '/records/' + reqId;
    var body = {};
    body[R.sowField] = [targetId];
    ajax({
      url: url, type: 'PUT', contentType: 'application/json', data: JSON.stringify(body),
      success: function (resp) {
        var rec = unwrap(resp);
        if (connIds(rec, R.sowField).indexOf(targetId) >= 0) cb(null);
        else cb({ status: 200, notApplied: true });
      },
      error: function (xhr) {
        var s = xhr && xhr.status;
        if ((s === 0 || s === 408 || s === 429 || s >= 500) && attempt < 3) {
          setTimeout(function () { moveRequest(reqId, targetId, cb, attempt + 1); }, 600 * Math.pow(2, attempt - 1));
          return;
        }
        cb({ status: s });
      }
    });
  }

  // ── the window ──────────────────────────────────────────────
  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = [
      '.scw-sdc-overlay { position: fixed; inset: 0; z-index: 100020; background: rgba(15,23,42,.55);',
      '  display: flex; align-items: center; justify-content: center; padding: 16px;',
      '  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }',
      '.scw-sdc { background: #fff; border-radius: 10px; border-top: 5px solid #b91c1c; width: 100%; max-width: 480px;',
      '  box-shadow: 0 18px 50px rgba(0,0,0,.35); padding: 20px 22px 18px; color: #1e293b; text-align: left; }',
      '.scw-sdc__title { font-size: 16px; font-weight: 700; color: #0f172a; margin: 0 0 12px; }',
      '.scw-sdc__sow { border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; padding: 10px 12px; margin-bottom: 12px; }',
      '.scw-sdc__sow-num { font-size: 12px; font-weight: 700; letter-spacing: .3px; color: #64748b; text-transform: uppercase; }',
      '.scw-sdc__sow-name { font-size: 15px; font-weight: 700; color: #0f172a; overflow-wrap: anywhere; }',
      '.scw-sdc__sow-total { font-size: 12.5px; color: #475569; margin-top: 2px; font-variant-numeric: tabular-nums; }',
      '.scw-sdc__facts { margin: 0 0 12px; padding: 0; list-style: none; }',
      '.scw-sdc__facts li { padding: 3px 0 3px 18px; position: relative; color: #334155; }',
      '.scw-sdc__facts li::before { content: ""; position: absolute; left: 4px; top: 10px; width: 6px; height: 6px;',
      '  border-radius: 50%; background: #94a3b8; }',
      '.scw-sdc__facts li.is-risk { color: #991b1b; font-weight: 600; }',
      '.scw-sdc__facts li.is-risk::before { background: #b91c1c; }',
      '.scw-sdc__undo { color: #475569; margin: 0 0 14px; }',
      '.scw-sdc__reqnote { color: #64748b; margin: 0 0 12px; }',
      '.scw-sdc__reqnote--warn { color: #b45309; font-weight: 600; }',
      '.scw-sdc__req { border: 1px solid #fcd34d; background: #fffbeb; border-radius: 8px; padding: 10px 12px; margin: 0 0 12px; color: #78350f; }',
      '.scw-sdc__req-head { font-weight: 700; color: #92400e; }',
      '.scw-sdc__req-why { margin-top: 3px; }',
      '.scw-sdc__req-list { margin: 4px 0 0 18px; padding: 0; }',
      '.scw-sdc__req-move { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-weight: 600; flex-wrap: wrap; }',
      '.scw-sdc__req-move select { flex: 1 1 200px; min-width: 0; padding: 5px 6px; border: 1px solid #d6b45c; border-radius: 6px; background: #fff; font: inherit; font-weight: 400; color: #1e293b; }',
      '.scw-sdc__ack { display: flex; align-items: flex-start; gap: 8px; border: 1px solid #fecaca; background: #fef2f2;',
      '  border-radius: 8px; padding: 9px 11px; margin: 0 0 14px; color: #7f1d1d; font-weight: 600; cursor: pointer; }',
      '.scw-sdc__ack input { margin: 2px 0 0; flex: none; }',
      '.scw-sdc__msg { color: #b45309; font-weight: 600; margin: 0 0 12px; }',
      '.scw-sdc__btns { display: flex; justify-content: flex-end; gap: 8px; }',
      '.scw-sdc__btn { appearance: none; cursor: pointer; padding: 9px 16px; border-radius: 6px;',
      '  font: 600 13px/1.2 system-ui, sans-serif; border: 1px solid #cbd5e1; background: #fff; color: #334155; }',
      '.scw-sdc__btn:hover { background: #f1f5f9; }',
      '.scw-sdc__btn:focus-visible { outline: 2px solid #2f5f91; outline-offset: 2px; }',
      '.scw-sdc__btn--delete { background: #b91c1c; border-color: #991b1b; color: #fff; }',
      '.scw-sdc__btn--delete:hover { background: #991b1b; }',
      '.scw-sdc__btn--delete[disabled] { background: #fca5a5; border-color: #fca5a5; cursor: not-allowed; }'
    ].join('\n');
    document.head.appendChild(s);
  }

  function factsHtml(f) {
    var li = [];
    if (f.survey) li.push('<li class="is-risk">A survey has been requested on this SOW.</li>');
    if (f.bids > 0) li.push('<li class="is-risk">' + plural(f.bids, 'bid is', 'bids are') + ' tied to it.</li>');
    if (f.proposals.length) {
      li.push('<li class="is-risk">' + (f.proposals.length === 1
        ? 'It has a published proposal: ' + esc(f.proposals[0]) + '.'
        : 'It has ' + f.proposals.length + ' published proposals.') + '</li>');
    }
    if (f.released) li.push('<li>It is released to sales.</li>');
    if (f.items != null) {
      if (!f.items) li.push('<li>No line items are on this SOW.</li>');
      else {
        var tail = '';
        if (f.itemsOnlyHere === f.items) {
          tail = f.items === 1 ? ' It is on no other SOW and will be left with no SOW.'
                               : ' None of them is on another SOW; they will be left with no SOW.';
        } else if (f.itemsOnlyHere > 0) {
          tail = ' ' + f.itemsOnlyHere + (f.itemsOnlyHere === 1 ? ' is' : ' are') + ' on no other SOW and will be left with no SOW.';
        } else {
          tail = f.items === 1 ? ' It stays on its other SOW.' : ' All of them stay on another SOW.';
        }
        li.push('<li>' + plural(f.items, 'line item is', 'line items are') + ' on this SOW.' + tail + '</li>');
      }
    }
    return li.length ? '<ul class="scw-sdc__facts">' + li.join('') + '</ul>' : '';
  }

  function findLink(viewKey, sowId) {
    var view = document.getElementById(viewKey);
    if (!view) return null;
    var rows = view.querySelectorAll('tr[id]');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].id === sowId) {
        var a = rows[i].querySelector('a.kn-link-delete');
        if (a) return a;
      }
    }
    return null;
  }

  function reqLine(r) {
    var bits = [];
    if (r.date) bits.push('requested ' + esc(r.date));
    if (r.by) bits.push('by ' + esc(r.by));
    return bits.length ? ' (' + bits.join(' ') + ')' : '';
  }

  /** The pending-survey-request block: loading, failed, none, or the list + where to move it. */
  function reqHtml(f, st) {
    if (st.state === 'loading') return '<p class="scw-sdc__reqnote">Checking for a pending survey request on this SOW…</p>';
    if (st.state === 'failed') {
      return '<p class="scw-sdc__reqnote scw-sdc__reqnote--warn">Could not check for a pending survey request on ' + esc(f.label) +
        '. If one was requested from this SOW, deleting it leaves the request unlinked and Mark Ready will not send it.</p>';
    }
    var list = st.list || [];
    if (!list.length) return '';
    var one = list.length === 1;
    var h = '<div class="scw-sdc__req">' +
      '<div class="scw-sdc__req-head">' + (one ? 'A pending survey request is' : list.length + ' pending survey requests are') +
        ' linked to ' + esc(f.label) + (one ? reqLine(list[0]) : '') + '.</div>' +
      '<div class="scw-sdc__req-why">Deleting the SOW unlinks ' + (one ? 'it' : 'them') +
        ', and Mark Ready will no longer send ' + (one ? 'it' : 'them') + ' to the Sub.</div>';
    if (!one) {
      h += '<ul class="scw-sdc__req-list">';
      for (var i = 0; i < list.length; i++) h += '<li>Request' + reqLine(list[i]) + '</li>';
      h += '</ul>';
    }
    if (f.otherSows.length) {
      h += '<label class="scw-sdc__req-move"><span>Move ' + (one ? 'it' : 'them') + ' to</span>' +
        '<select data-scw-sdc-move>';
      for (var j = 0; j < f.otherSows.length; j++) {
        var o = f.otherSows[j];
        h += '<option value="' + esc(o.id) + '">' + esc(o.label + (o.name ? ' · ' + o.name : '')) + '</option>';
      }
      h += '<option value="">Leave ' + (one ? 'it' : 'them') + ' unlinked</option></select></label>';
    } else {
      h += '<div class="scw-sdc__req-why">There is no other scope of work on this project to move ' + (one ? 'it' : 'them') +
        ' to, so ' + (one ? 'it stays' : 'they stay') + ' unlinked.</div>';
    }
    return h + '</div>';
  }

  function open(viewKey, sowId) {
    if (_open) _open();
    injectStyles();
    var view = document.getElementById(viewKey);
    var tr = null;
    if (view) {
      var rows = view.querySelectorAll('tr[id]');
      for (var r = 0; r < rows.length; r++) if (rows[r].id === sowId) { tr = rows[r]; break; }
    }
    var f = facts(viewKey, sowId, tr);
    var reqOn = !!(CONFIG.requests && CONFIG.requests.view);
    var st = { state: reqOn ? 'loading' : 'off', list: null };

    var ov = document.createElement('div');
    ov.className = 'scw-sdc-overlay';
    ov.innerHTML =
      '<div class="scw-sdc" role="alertdialog" aria-modal="true" aria-labelledby="scw-sdc-title">' +
        '<h2 class="scw-sdc__title" id="scw-sdc-title">Delete this scope of work?</h2>' +
        '<div class="scw-sdc__sow">' +
          '<div class="scw-sdc__sow-num">' + esc(f.label) + '</div>' +
          (f.name ? '<div class="scw-sdc__sow-name">' + esc(f.name) + '</div>' : '') +
          (f.total ? '<div class="scw-sdc__sow-total">Project total ' + esc(f.total) + '</div>' : '') +
        '</div>' +
        factsHtml(f) +
        '<div data-scw-sdc-req>' + reqHtml(f, st) + '</div>' +
        '<p class="scw-sdc__undo">Deleting a scope of work cannot be undone.</p>' +
        '<div data-scw-sdc-ackslot></div>' +
        '<p class="scw-sdc__msg" data-scw-sdc-msg hidden></p>' +
        '<div class="scw-sdc__btns">' +
          '<button type="button" class="scw-sdc__btn" data-scw-sdc-keep>Keep it</button>' +
          '<button type="button" class="scw-sdc__btn scw-sdc__btn--delete" data-scw-sdc-delete disabled></button>' +
        '</div>' +
      '</div>';

    var keep = ov.querySelector('[data-scw-sdc-keep]');
    var del  = ov.querySelector('[data-scw-sdc-delete]');
    var reqBox = ov.querySelector('[data-scw-sdc-req]');
    var ackSlot = ov.querySelector('[data-scw-sdc-ackslot]');
    var msg  = ov.querySelector('[data-scw-sdc-msg]');
    var ack = null;
    var armed = false, busy = false, dead = false, closed = false;
    var prevFocus = document.activeElement;

    function moveSel() { return reqBox.querySelector('[data-scw-sdc-move]'); }
    function moveTarget() { var s = moveSel(); return s ? s.value : ''; }
    function hasReqs() { return !!(st.list && st.list.length); }
    function label() {
      var tgt = hasReqs() && moveTarget();
      if (busy) return tgt ? 'Moving the request…' : 'Deleting…';
      return (tgt ? 'Move the request & delete ' : 'Yes, delete ') + f.label;
    }
    function ensureAck() {
      if (ack || !(f.heavy || hasReqs())) return;
      ackSlot.innerHTML = '<label class="scw-sdc__ack"><input type="checkbox" data-scw-sdc-ack>' +
        '<span>I understand what is attached to ' + esc(f.label) + ' and want to delete it anyway.</span></label>';
      ack = ackSlot.querySelector('[data-scw-sdc-ack]');
      ack.addEventListener('change', sync);
    }
    function sync() {
      del.textContent = label();
      del.disabled = dead || busy || st.state === 'loading' || !(armed && (!ack || ack.checked));
    }
    ensureAck();
    sync();
    var armTimer = setTimeout(function () { armed = true; sync(); }, CONFIG.armMs);

    if (reqOn) {
      loadRequests(sowId, function (err, list) {
        if (closed) return;                                     // closed meanwhile
        if (err) {
          st.state = 'failed';
          try { console.warn('[scw-sow-delete] pending survey request check failed for ' + f.label, err); } catch (e) { /* console absent */ }
        } else {
          st.state = 'done'; st.list = list || [];
        }
        reqBox.innerHTML = reqHtml(f, st);
        var sel = moveSel();
        if (sel) sel.addEventListener('change', sync);
        ensureAck();
        sync();
      });
    }

    function close() {
      closed = true;
      clearTimeout(armTimer);
      document.removeEventListener('keydown', onKey, true);
      if (ov.parentNode) ov.parentNode.removeChild(ov);
      if (_open === close) _open = null;
      try { if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus(); } catch (e) { /* gone */ }
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!busy) close(); return; }
      if (e.key !== 'Tab') return;
      // keep Tab inside the window
      var foc = [];
      var sel = moveSel();
      if (sel) foc.push(sel);
      if (ack) foc.push(ack);
      foc.push(keep);
      if (!del.disabled) foc.push(del);
      var at = foc.indexOf(document.activeElement);
      var next = e.shiftKey ? (at <= 0 ? foc.length - 1 : at - 1) : (at < 0 || at === foc.length - 1 ? 0 : at + 1);
      e.preventDefault();
      foc[next].focus();
    }
    function fail(text) {
      msg.textContent = text;
      msg.hidden = false;
    }
    function fireDelete() {
      var link = findLink(viewKey, sowId);
      if (!link) {
        busy = false; dead = true; armed = false; sync();
        fail('This SOW is no longer in the list. Nothing was deleted — close this and reload the page.');
        return;
      }
      close();
      _pass = { viewKey: viewKey, id: sowId, until: Date.now() + CONFIG.passMs };
      try { console.info('[scw-sow-delete] ' + f.label + ' (' + sowId + ') — delete confirmed in ' + viewKey); } catch (e) { /* console absent */ }
      link.click();
    }

    keep.addEventListener('click', function () { if (!busy) close(); });
    ov.addEventListener('click', function (e) {
      // A click outside keeps the SOW — but not while the window is still arming: the second
      // half of a double-click must leave it on screen.
      if (e.target === ov && armed && !busy) close();
    });
    del.addEventListener('click', function () {
      if (del.disabled) return;
      if (!findLink(viewKey, sowId)) { fireDelete(); return; }
      var tgt = hasReqs() ? moveTarget() : '';
      if (!tgt) { fireDelete(); return; }
      // Move every pending request first; the SOW is deleted only when every move landed.
      busy = true; msg.hidden = true; sync();
      var list = st.list.slice(), failed = [];
      (function next(i) {
        if (i >= list.length) {
          if (failed.length) {
            busy = false; sync();
            fail('Could not move the survey request to the other SOW (' + failed.join(', ') + '). Nothing was deleted. ' +
              'Set its REL_scope of work on the request record in Knack, or delete the SOW and leave it unlinked.');
            return;
          }
          var sel = moveSel();
          var to = sel && sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : tgt;
          try { console.info('[scw-sow-delete] moved ' + list.length + ' pending survey request(s) from ' + f.label + ' to ' + to); } catch (e) { /* console absent */ }
          fireDelete();
          return;
        }
        moveRequest(list[i].id, tgt, function (err) {
          if (err) failed.push(err.notApplied ? 'Knack did not apply the change' : 'HTTP ' + (err.status || 0));
          next(i + 1);
        });
      })(0);
    });

    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(ov);
    _open = close;
    try { keep.focus(); } catch (e) { /* not focusable */ }
    return ov;
  }

  // ── the intercept ───────────────────────────────────────────
  // Capture phase on document: runs before Knack's delegated handler on the view element.
  document.addEventListener('click', function (e) {
    var link = e.target && e.target.closest ? e.target.closest('a.kn-link-delete') : null;
    if (!link) return;
    var view = link.closest('.kn-view');
    var viewKey = view && view.id;
    if (!viewKey || !CONFIG.views[viewKey]) return;
    var tr = link.closest('tr[id]');
    var sowId = tr && tr.id;
    if (!sowId || !/^[a-f0-9]{24}$/i.test(sowId)) return;

    if (_pass && _pass.viewKey === viewKey && _pass.id === sowId && Date.now() < _pass.until) {
      _pass = null;                       // the confirmed click: Knack takes it from here
      return;
    }
    _pass = null;
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    open(viewKey, sowId);
  }, true);

  SCW.sowDeleteConfirm = {
    CONFIG: CONFIG,
    open: open,
    _facts: facts,
    _loadRequests: loadRequests,
    _moveRequest: moveRequest,
    _sowNumber: sowNumber
  };
})();
/*** END SOW DELETE CONFIRM ***/
