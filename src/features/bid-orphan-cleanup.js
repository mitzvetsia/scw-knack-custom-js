/*** BID ORPHAN CLEANUP — bid lines whose SOW line is gone ***/
// 2026-12-03 (Darke Metals, ClickUp 1k5my1qmby9). A bid's accessory line
// follows its SOW accessory line only through the survey item's field_2404
// (REL_sow line item). Delete that SOW line — a mount swapped for another, a
// camera's default bracket dropped after a model change — and Knack empties
// field_2404: the bid line stays on the bid, $0, Require Sub Bid No, and shows
// on the reconcile page as a standalone "Not on any SOW" line. Nothing moved
// it: 06.04 "Update matching bid" would unlink it, but nobody runs it after a
// swap.
//
// Two callers, one Make scenario (06.09, MAKE_BID_ORPHAN_CLEANUP_WEBHOOK):
//   • afterSowLinesDeleted(viewKey, ids) — the worksheet's deletes (card
//     trash, accessory chip ×, bulk delete). Read BEFORE the delete: each
//     deleted SOW line's Bid Source (field_2630 → the survey item(s) it was
//     made from or matched to). Batched, sent a few seconds later so the
//     deletes have landed.
//   • takeOffBid(packageId, surveyItemIds) — the reconcile page's "Remove
//     from the bid" on the folded orphan lines.
// Make re-reads each survey item and acts only when it has NO SOW line (a
// delete that failed is left alone). The rule (Micah, 2026-12-03: deleting
// loses "where did it go?", detaching loses the trail, keeping confuses the
// survey reader):
//   • nothing on it — no sub bid $, no survey note (field_2412), no SCW note
//     (field_2418), no photo with an image → the survey item is DELETED
//     (off every bid with it);
//   • a note or a photo → KEPT: off this bid (every bid on a worksheet
//     delete), detached from its parent (field_2416 cleared, so it no longer
//     reads as the camera's accessory), and a dated SCW note on top of
//     field_2418 says what was taken off and why;
//   • a sub bid $ → left on the bid with a dated SCW note (taking a priced
//     line off is the sub's total: a change request).
// Require Sub Bid is not part of the rule: an amount or a note decides.
(function () {
  'use strict';

  var CONFIG = {
    // SOW line-item views whose records carry Bid Source (field_2630).
    // view_3962 BUILD SOW worksheet, view_3921 RECONCILE BIDS SOW items,
    // view_4079 the change-order worksheet. view_3586 (sales) does not
    // serve the column, so its deletes send nothing.
    views: ['view_3962', 'view_3921', 'view_4079'],
    bidSourceField: 'field_2630',
    sendDelayMs: 4000,
    retry: { attempts: 4, baseMs: 600, jitterMs: 300 },
    debug: false
  };

  function hookUrl() {
    var u = window.SCW && SCW.CONFIG && SCW.CONFIG.MAKE_BID_ORPHAN_CLEANUP_WEBHOOK;
    return (u && /^https:\/\//.test(u) && u.indexOf('PLACEHOLDER') === -1) ? u : '';
  }
  function who() {
    try {
      var u = window.Knack && typeof Knack.getUserAttributes === 'function' ? Knack.getUserAttributes() : null;
      return (u && (u.email || u.name)) || '';
    } catch (e) { return ''; }
  }
  function viewRecords(viewKey) {
    try {
      var v = window.Knack && Knack.views && Knack.views[viewKey];
      var models = (v && v.model && v.model.data && v.model.data.models) || [];
      return models.map(function (m) { return m && m.attributes; }).filter(Boolean);
    } catch (e) { return []; }
  }
  function connIds(rec, key) {
    var raw = rec && rec[key + '_raw'];
    if (Array.isArray(raw)) return raw.map(function (r) { return r && r.id; }).filter(Boolean);
    if (raw && raw.id) return [raw.id];
    return [];
  }
  function transient(code) { return code === 429 || code === 408 || (code >= 500 && code < 600); }

  /** One POST to the 06.09 hook. Resolves { ok, status } — never rejects. A
   *  CORS-opaque status 0 counts as delivered, as for every Make hook. */
  function post(payload) {
    var url = hookUrl();
    return new Promise(function (resolve) {
      if (!url) { resolve({ ok: false, status: 'no webhook' }); return; }
      var attempt = 0;
      function fire() {
        attempt++;
        $.ajax({
          url: url, type: 'POST', contentType: 'application/json',
          data: JSON.stringify(payload), crossDomain: true, timeout: 30000,
          success: function () { resolve({ ok: true, status: 200 }); },
          error: function (xhr, st) {
            var code = (xhr && xhr.status) || 0;
            if (st === 'timeout') { resolve({ ok: false, status: 'timeout' }); return; }
            if (code === 0) { resolve({ ok: true, status: 0 }); return; }
            if (transient(code) && attempt < CONFIG.retry.attempts) {
              setTimeout(fire, CONFIG.retry.baseMs * Math.pow(2, attempt - 1) +
                Math.random() * CONFIG.retry.jitterMs);
              return;
            }
            resolve({ ok: false, status: code });
          }
        });
      }
      fire();
    });
  }

  /** The reconcile page's "Remove from the bid": these survey items, this bid. */
  function takeOffBid(packageId, surveyItemIds, opts) {
    var ids = (surveyItemIds || []).filter(Boolean);
    if (!packageId || !ids.length) return Promise.resolve({ ok: false, status: 'nothing to send' });
    return post({
      reason: 'reconcile-take-off-bid',
      packageId: packageId,
      bidName: (opts && opts.bidName) || '',
      surveyItemIds: ids,
      sowId: (opts && opts.sowId) || '',
      triggeredBy: who()
    });
  }

  // Worksheet deletes, batched: survey ids + the SOW lines they came from.
  var _pending = { surveyItemIds: [], sowLineIds: [], viewKey: '' };
  var _timer = null;
  var _lastSent = null;

  function flush() {
    _timer = null;
    var batch = _pending;
    _pending = { surveyItemIds: [], sowLineIds: [], viewKey: '' };
    if (!batch.surveyItemIds.length) return Promise.resolve(null);
    var payload = {
      reason: 'sow-line-deleted',
      packageId: '',
      surveyItemIds: batch.surveyItemIds,
      sowLineIds: batch.sowLineIds,
      viewKey: batch.viewKey,
      triggeredBy: who()
    };
    _lastSent = payload;
    return post(payload).then(function (res) {
      if (CONFIG.debug || !res.ok) {
        try {
          console[res.ok ? 'info' : 'warn']('[scw-bid-orphans] ' + payload.surveyItemIds.length +
            ' bid line(s) of deleted SOW line(s) sent for cleanup — ' + (res.ok ? 'ok' : 'FAILED ' + res.status));
        } catch (e) { /* ignore */ }
      }
      return res;
    });
  }

  /** Call BEFORE the records are deleted (their Bid Source is read now). */
  function afterSowLinesDeleted(viewKey, recordIds) {
    if (CONFIG.views.indexOf(viewKey) === -1 || !recordIds || !recordIds.length) return 0;
    if (!hookUrl()) return 0;
    var want = Object.create(null);
    for (var i = 0; i < recordIds.length; i++) if (recordIds[i]) want[recordIds[i]] = true;
    var recs = viewRecords(viewKey);
    var added = 0;
    for (var r = 0; r < recs.length; r++) {
      var rec = recs[r];
      if (!rec || !want[rec.id]) continue;
      var sv = connIds(rec, CONFIG.bidSourceField);
      if (!sv.length) continue;
      if (_pending.sowLineIds.indexOf(rec.id) === -1) _pending.sowLineIds.push(rec.id);
      for (var s = 0; s < sv.length; s++) {
        if (_pending.surveyItemIds.indexOf(sv[s]) === -1) { _pending.surveyItemIds.push(sv[s]); added++; }
      }
    }
    if (!added) return 0;
    _pending.viewKey = viewKey;
    if (_timer) clearTimeout(_timer);
    _timer = setTimeout(flush, CONFIG.sendDelayMs);
    return added;
  }

  // ── The confirm window for "Remove from the bid" ───────────────────────
  // Names every line (accessory · its device) and says what happens to it:
  // deleted from the survey when nothing is on it, kept (off the bid,
  // detached, SCW note) when it carries a note. The page sees the survey
  // note only; Make also counts the SCW note and photos, so a line marked
  // "deleted" here can still be kept. Resolves true / false.
  // Keep them | Remove N from <bid>.
  var STYLE_ID = 'scw-bid-orphans-css';
  function injectCss() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      '.scw-bo-ov{position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:100010;display:flex;align-items:center;justify-content:center;padding:16px}',
      '.scw-bo-modal{background:#fff;border-radius:10px;max-width:560px;width:100%;max-height:86vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,.25);border-top:4px solid #b45309;font-size:13px;color:#1f2937}',
      '.scw-bo-head{padding:14px 18px 6px}',
      '.scw-bo-title{font-size:16px;font-weight:700;margin:0 0 4px}',
      '.scw-bo-sub{color:#4b5563;line-height:1.4}',
      '.scw-bo-list{margin:6px 18px;padding:6px 10px 6px 26px;overflow:auto;flex:1 1 auto;background:#fffbeb;border:1px solid #fde68a;border-radius:6px}',
      '.scw-bo-list li{margin:2px 0;overflow-wrap:anywhere}',
      '.scw-bo-list li span{color:#92400e}',
      '.scw-bo-list li em{font-style:normal;font-size:11px;font-weight:600;color:#1d4ed8;background:#eff6ff;border:1px solid #bfdbfe;border-radius:9px;padding:0 6px;margin-left:4px;white-space:nowrap}',
      '.scw-bo-what{margin:8px 18px 0;padding:0 0 0 18px;color:#374151;line-height:1.45}',
      '.scw-bo-what li{margin:2px 0}',
      '.scw-bo-actions{display:flex;justify-content:flex-end;gap:8px;padding:14px 18px}',
      '.scw-bo-actions button{font:inherit;font-weight:600;padding:7px 14px;border-radius:6px;cursor:pointer}',
      '.scw-bo-keep{background:#fff;border:1px solid #cbd5e1;color:#334155}',
      '.scw-bo-go{background:#b45309;border:1px solid #b45309;color:#fff}'
    ].join('\n');
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = css;
    document.head.appendChild(st);
  }
  function hasNote(it) { return !!(it && String(it.notes == null ? '' : it.notes).trim()); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  /** opts: { bidName, items: [{ productName, label, qty, parentLabel, notes }], count } */
  function confirmTakeOff(opts) {
    opts = opts || {};
    var items = opts.items || [];
    var n = items.length || opts.count || 0;
    var bid = opts.bidName || 'this bid';
    var one = n === 1;
    var keptN = items.filter(hasNote).length;
    injectCss();
    return new Promise(function (resolve) {
      var ov = document.createElement('div');
      ov.className = 'scw-bo-ov';
      var list = items.map(function (it) {
        var name = it.productName || it.label || 'Accessory';
        var q = Number(it.qty);
        return '<li>' + esc(name) + (q > 1 ? ' (×' + q + ')' : '') +
          (it.parentLabel ? ' <span>on ' + esc(it.parentLabel) + '</span>' : '') +
          (hasNote(it) ? ' <em title="' + esc(String(it.notes).trim()) + '">has a sub note · kept</em>' : '') +
          '</li>';
      }).join('');
      ov.innerHTML =
        '<div class="scw-bo-modal" role="dialog" aria-modal="true" aria-labelledby="scw-bo-title">' +
          '<div class="scw-bo-head">' +
            '<div class="scw-bo-title" id="scw-bo-title">Remove ' + (one ? 'this line' : 'these ' + n + ' lines') +
              ' from ' + esc(bid) + '?</div>' +
            '<div class="scw-bo-sub">' + (one ? 'This SCW-provided accessory is' : 'These SCW-provided accessories are') +
              ' on ' + esc(bid) + ' with no labor, and no SOW line carries ' + (one ? 'it' : 'them') +
              ' any more (the SOW accessory was deleted or swapped):</div>' +
          '</div>' +
          (list ? '<ul class="scw-bo-list">' + list + '</ul>' : '') +
          '<ul class="scw-bo-what">' +
            '<li>A line with nothing on it is <b>deleted from the survey</b>, so it also leaves any other bid it is on.</li>' +
            '<li>A line with a note or a photo is <b>kept on the survey</b>: it leaves ' + esc(bid) +
              ', is no longer attached to its device, and gets an SCW note saying it was taken off and why.' +
              (keptN ? ' ' + (keptN === 1 ? 'One line above has' : keptN + ' lines above have') + ' a sub note.' : '') + '</li>' +
            '<li>The bid total does not change, and the sub is not sent a change request.</li>' +
          '</ul>' +
          '<div class="scw-bo-actions">' +
            '<button type="button" class="scw-bo-keep">Keep ' + (one ? 'it' : 'them') + '</button>' +
            '<button type="button" class="scw-bo-go">Remove ' + (one ? 'it' : n) + ' from ' + esc(bid) + '</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(ov);
      function done(v) {
        document.removeEventListener('keydown', onKey, true);
        if (ov.parentNode) ov.parentNode.removeChild(ov);
        resolve(v);
      }
      function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); done(false); } }
      document.addEventListener('keydown', onKey, true);
      ov.querySelector('.scw-bo-keep').addEventListener('click', function () { done(false); });
      ov.querySelector('.scw-bo-go').addEventListener('click', function () { done(true); });
      ov.addEventListener('click', function (e) { if (e.target === ov) done(false); });
      try { ov.querySelector('.scw-bo-keep').focus(); } catch (e) { /* ignore */ }
    });
  }

  window.SCW = window.SCW || {};
  SCW.bidOrphans = {
    confirmTakeOff: confirmTakeOff,
    CONFIG: CONFIG,
    takeOffBid: takeOffBid,
    afterSowLinesDeleted: afterSowLinesDeleted,
    /** Test / console seams. */
    _flush: flush,
    _pending: function () { return _pending; },
    lastSent: function () { return _lastSent; }
  };
})();
