/*** REVISION SEND GUARD — never post a change-request answer twice ***/
/**
 * Shared by the three places a sub (or SCW) answers a bid change request:
 *   - worksheet-v2/change-requests.js  (per-card Approve / Reject, bar "Accept All")
 *   - bid-revision-inject.js           (v1 strips + "Accept All")
 *   - revision-accept-reject.js        (whole-request Accept / Reject on view_3820)
 *
 * Why (Cobblestone, 2026-12-07): "Accept all" fired 16 status PUTs at once
 * (Knack answers 429 past ~10 req/s) and counted a failed PUT as done. The
 * lines whose PUT failed still read Pending after the refetch, "Accept all"
 * was offered again, and a second click posted those lines to Make 07.06 a
 * second time — six cameras were created twice.
 *
 * Two pieces:
 *   1. putAll(items) — status PUTs through a capped queue (2 in flight, 150 ms
 *      apart) with retry + backoff on 429 / 408 / 5xx / network; settles to
 *      { ok, id, status } per item, never rejects.
 *   2. A "sent" set (module + sessionStorage, keyed by id, 10 min TTL). Once
 *      the webhook has been posted for an id it is never posted again from
 *      this tab: callers filter it out of later payloads and render it as
 *      "Processing…" until its record stops reading Pending or the TTL ends.
 */
(function () {
  'use strict';

  window.SCW = window.SCW || {};

  var CONFIG = {
    storageKey: 'scwRevSent',
    ttlMs: 10 * 60 * 1000,
    maxConcurrent: 2,
    gapMs: 150,
    maxAttempts: 4,
    baseBackoffMs: 600,
    jitterMs: 250
  };

  var _sent = null;   // id -> timestamp (ms)

  function now() { return Date.now(); }

  function load() {
    if (_sent) return _sent;
    _sent = {};
    try {
      var raw = window.sessionStorage && window.sessionStorage.getItem(CONFIG.storageKey);
      if (raw) {
        var obj = JSON.parse(raw);
        if (obj && typeof obj === 'object') _sent = obj;
      }
    } catch (e) { /* storage blocked — module memory only */ }
    prune();
    return _sent;
  }

  function save() {
    try {
      if (window.sessionStorage) window.sessionStorage.setItem(CONFIG.storageKey, JSON.stringify(_sent || {}));
    } catch (e) { /* ignore */ }
  }

  function prune() {
    var t = now(), changed = false;
    Object.keys(_sent || {}).forEach(function (k) {
      if (!(t - _sent[k] < CONFIG.ttlMs)) { delete _sent[k]; changed = true; }
    });
    if (changed) save();
  }

  function isSent(id) {
    if (!id) return false;
    var s = load();
    if (!s[id]) return false;
    if (now() - s[id] >= CONFIG.ttlMs) { delete s[id]; save(); return false; }
    return true;
  }

  function markSent(ids) {
    var s = load(), t = now();
    (ids || []).forEach(function (id) { if (id) s[id] = t; });
    save();
  }

  function unmark(ids) {
    var s = load();
    (ids || []).forEach(function (id) { delete s[id]; });
    save();
  }

  /** Only the entries not yet sent. idOf defaults to entry.id. */
  function unsent(list, idOf) {
    idOf = idOf || function (x) { return x && x.id; };
    return (list || []).filter(function (x) { return !isSent(idOf(x)); });
  }

  function isTransient(status) {
    return status === 0 || status === 408 || status === 429 || (status >= 500 && status < 600);
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function ajaxOnce(item) {
    return new Promise(function (resolve) {
      var ajax = (window.SCW && SCW.knackAjax) || null;
      if (!ajax) { resolve({ ok: false, status: -1 }); return; }
      ajax({
        url: item.url,
        type: item.type || 'PUT',
        data: typeof item.data === 'string' ? item.data : JSON.stringify(item.data || {}),
        success: function () { resolve({ ok: true, status: 200 }); },
        error: function (xhr) { resolve({ ok: false, status: (xhr && xhr.status) || 0 }); }
      });
    });
  }

  function withRetry(item) {
    var attempt = 0;
    function go() {
      attempt++;
      return ajaxOnce(item).then(function (r) {
        if (r.ok) return { ok: true, id: item.id, status: r.status, attempts: attempt };
        if (attempt < CONFIG.maxAttempts && isTransient(r.status)) {
          var wait = CONFIG.baseBackoffMs * Math.pow(2, attempt - 1) + Math.floor(Math.random() * CONFIG.jitterMs);
          return sleep(wait).then(go);
        }
        return { ok: false, id: item.id, status: r.status, attempts: attempt };
      });
    }
    return go();
  }

  /** items: [{ id, url, data, type? }] → Promise<[{ ok, id, status }]> (never rejects). */
  function putAll(items) {
    items = items || [];
    return new Promise(function (resolve) {
      var results = new Array(items.length);
      var next = 0, active = 0, finished = 0, lastStart = 0;
      if (!items.length) { resolve(results); return; }
      function pump() {
        while (active < CONFIG.maxConcurrent && next < items.length) {
          var idx = next++;
          active++;
          var delay = Math.max(0, lastStart + CONFIG.gapMs - now());
          lastStart = now() + delay;
          (function (i, d) {
            setTimeout(function () {
              withRetry(items[i]).then(function (res) {
                results[i] = res;
                if (!res.ok && window.console) console.warn('[scw-rev-send] status write failed', res.id, 'HTTP', res.status);
                active--; finished++;
                if (finished >= items.length) resolve(results);
                else pump();
              });
            }, d);
          })(idx, delay);
        }
      }
      pump();
    });
  }

  /** Small inline "Processing…" status for a line already sent. */
  function processingEl(extraStyle) {
    var d = document.createElement('div');
    d.setAttribute('data-scw-rev-sending', '1');
    d.style.cssText = 'padding:4px 10px;border-radius:4px;font-size:12px;font-weight:600;display:inline-block;' +
      'margin-top:6px;background:#f1f5f9;color:#475569;' + (extraStyle || '');
    d.textContent = '⏳ Processing…';
    d.title = 'Already sent — waiting for the change to land. It will not be sent again.';
    return d;
  }

  SCW.revSendGuard = {
    CONFIG: CONFIG,
    isSent: isSent,
    markSent: markSent,
    unmark: unmark,
    unsent: unsent,
    putAll: putAll,
    processingEl: processingEl,
    isTransient: isTransient,
    _reset: function () { _sent = {}; save(); },
    _reload: function () { _sent = null; }
  };
})();
