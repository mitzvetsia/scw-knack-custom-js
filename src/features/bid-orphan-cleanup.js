/*** BID ORPHAN CLEANUP — take orphaned, unpriced lines off the bid ***/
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
//     deletes have landed; Make takes the item off EVERY bid.
//   • takeOffBid(packageId, surveyItemIds) — the reconcile page's "Take off
//     the bid" on the folded orphan lines; Make takes only that bid off.
// Make re-reads each survey item and acts only when it has NO SOW line and NO
// sub bid amount, so a delete that failed, or a priced line, is left alone.
// Nothing is deleted: the survey items stay on the survey.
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

  /** The reconcile page's "Take off the bid": these survey items off this bid. */
  function takeOffBid(packageId, surveyItemIds, opts) {
    var ids = (surveyItemIds || []).filter(Boolean);
    if (!packageId || !ids.length) return Promise.resolve({ ok: false, status: 'nothing to send' });
    return post({
      reason: 'reconcile-take-off-bid',
      packageId: packageId,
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

  window.SCW = window.SCW || {};
  SCW.bidOrphans = {
    CONFIG: CONFIG,
    takeOffBid: takeOffBid,
    afterSowLinesDeleted: afterSowLinesDeleted,
    /** Test / console seams. */
    _flush: flush,
    _pending: function () { return _pending; },
    lastSent: function () { return _lastSent; }
  };
})();
