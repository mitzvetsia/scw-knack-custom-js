/*** CHANGE ORDERS NEED A DEPLOYMENT (2026-11-29) ***************************
 *
 * A change order adds to, and removes from, a project's DEPLOYMENT records
 * (INSTALL_line items, object_128). A project that was accepted on Knack 1
 * and not yet converted to Knack 2 (or was never greenlit) has none, so a
 * change order on it has nothing to change: SW1890CO was drafted, issued and
 * signed on such a project, and Make had nothing to apply it to.
 *
 * "Not converted" is read off the records, not off a flag: nothing marks a
 * converted project on the project record, but both paths that build a
 * deployment (11.04 at a Knack 2 greenlight, "CONVERT | SOW -> Install" at a
 * conversion) create the project's INSTALL_line items. NO INSTALL_line items
 * on the project = no deployment.
 *
 *   SCW.coDeployment.onPage()           → { state, count }  the CO page's own
 *                                          install-items grid (view_4086)
 *   SCW.coDeployment.check(coSowId, cb) → cb({ state, count, source })
 *                                          from any page (the preview page's
 *                                          Issue step): reads that grid
 *                                          through the CO page's address
 *   SCW.coDeployment.cached(coSowId)    → the last check() result, or null
 *   SCW.coDeployment.reason()           → the sentence the surfaces show
 *
 * state: 'ok' (deployment records exist) · 'none' (the read worked and found
 * zero) · 'unknown' (cannot tell). ONLY 'none' blocks; every consumer fails
 * open on 'unknown'.
 *
 * The cross-page read carries a CONTROL: a grid filtered through the page's
 * record comes back EMPTY when the page crumb is wrong or missing, which
 * would read as "no deployment" on every change order. So the same request
 * is made for the CO's own lines (view_4079, never empty on a CO being
 * issued): zero install items counts as 'none' only when that control read,
 * with the same crumb, found lines.
 ***************************************************************************/
(function () {
  'use strict';

  var CONFIG = {
    // Edit-Change-Order (Projects → Project Dashboard → DEPLOY → Create
    // Change Order → Edit-Change-Order).
    scene:       'scene_1362',
    slug:        'edit-change-order',
    // "WHAT WE'RE INSTALLING": INSTALL_line items connected to the project
    // of this page's SOW, no filter, every row.
    installView: 'view_4086',
    // "Line Items Connected to this CO" — the control read.
    linesView:   'view_4079',
    cacheMs:     60 * 1000
  };

  var NS = '.scwCoDeployment';
  var _rendered = {};      // viewKey → true once Knack rendered it
  var _cache    = {};      // coSowId → { at, result }
  var _inflight = {};      // coSowId → [cb, …]

  function modelCount(viewKey) {
    var v = window.Knack && Knack.views && Knack.views[viewKey];
    var d = v && v.model && v.model.data;
    if (!d) return null;
    var models = d.models || (Array.isArray(d) ? d : null);
    if (!models || typeof models.length !== 'number') return null;
    var total = d.total_records != null ? d.total_records
      : (d.pagination_meta && d.pagination_meta.total_records);
    total = Number(total) || 0;
    return Math.max(models.length, total);
  }

  /** The install-items grid on THIS page. 'none' needs the grid rendered
   *  (its render event seen, or Knack's "no data" row in it) and empty. */
  function onPage() {
    var el = document.getElementById(CONFIG.installView);
    if (!el) return { state: 'unknown', count: null };
    var n = modelCount(CONFIG.installView);
    if (n === null) return { state: 'unknown', count: null };
    if (n > 0) return { state: 'ok', count: n };
    if (_rendered[CONFIG.installView] || el.querySelector('.kn-tr-nodata, .kn-td-nodata')) {
      return { state: 'none', count: 0 };
    }
    return { state: 'unknown', count: null };
  }

  function totalOf(resp) {
    if (!resp) return null;
    var t = resp.total_records != null ? resp.total_records
      : (resp.pagination_meta && resp.pagination_meta.total_records);
    if (t != null && !isNaN(Number(t))) return Number(t);
    return Array.isArray(resp.records) ? resp.records.length : null;
  }

  function readTotal(viewKey, coSowId, cb) {
    if (!window.SCW || typeof SCW.knackAjax !== 'function' || !window.Knack || !Knack.api_url) {
      cb(null); return;
    }
    var url = Knack.api_url + '/v1/scenes/' + CONFIG.scene + '/views/' + viewKey +
      '/records?format=both&page=1&rows_per_page=1&' +
      encodeURIComponent(CONFIG.slug + '_id') + '=' + encodeURIComponent(coSowId);
    SCW.knackAjax({
      url: url, type: 'GET', cache: false,
      success: function (resp) { cb(totalOf(resp)); },
      error:   function () { cb(null); }
    });
  }

  function cached(coSowId) {
    var c = coSowId && _cache[coSowId];
    return (c && (Date.now() - c.at) < CONFIG.cacheMs) ? c.result : null;
  }

  function finish(coSowId, result) {
    _cache[coSowId] = { at: Date.now(), result: result };
    var cbs = _inflight[coSowId] || [];
    delete _inflight[coSowId];
    if (result.state === 'none') {
      console.warn('[scw-co-deployment] change order ' + coSowId + ': the project has NO deployment ' +
        'records (INSTALL_line items) — read through ' + result.source + '. Issue is blocked.');
    }
    for (var i = 0; i < cbs.length; i++) {
      try { cbs[i](result); } catch (e) { /* one consumer never blocks the next */ }
    }
  }

  function check(coSowId, cb) {
    cb = typeof cb === 'function' ? cb : function () {};
    if (!coSowId) { cb({ state: 'unknown', count: null, source: '' }); return; }
    // On the CO page itself the grid is right here.
    if (document.getElementById(CONFIG.installView)) {
      var p = onPage();
      cb({ state: p.state, count: p.count, source: 'page' });
      return;
    }
    var hit = cached(coSowId);
    if (hit) { cb(hit); return; }
    if (_inflight[coSowId]) { _inflight[coSowId].push(cb); return; }
    _inflight[coSowId] = [cb];
    readTotal(CONFIG.installView, coSowId, function (installs) {
      if (installs === null) {
        finish(coSowId, { state: 'unknown', count: null, source: 'read failed' });
        return;
      }
      if (installs > 0) {
        finish(coSowId, { state: 'ok', count: installs, source: CONFIG.installView });
        return;
      }
      // Zero: believe it only if the same address finds the CO's own lines.
      readTotal(CONFIG.linesView, coSowId, function (lines) {
        if (lines !== null && lines > 0) {
          finish(coSowId, { state: 'none', count: 0, source: CONFIG.installView });
        } else {
          console.info('[scw-co-deployment] change order ' + coSowId + ': 0 install items read, but the ' +
            'control read of ' + CONFIG.linesView + ' found ' + (lines === null ? 'nothing (failed)' : '0 lines') +
            ' — cannot tell, not blocking.');
          finish(coSowId, { state: 'unknown', count: null, source: 'control read empty' });
        }
      });
    });
  }

  function reason() {
    return 'This project has no deployment records yet: nothing is listed under ' +
      'What We’re Installing. It was accepted on Knack 1 and has not been converted to ' +
      'Knack 2 (or it has not been greenlit), so a change order has nothing to change. ' +
      'Convert the project first, then reload this page.';
  }

  function bind() {
    if (typeof $ !== 'function' || !$(document) || typeof $(document).on !== 'function') return;
    $(document)
      .off('knack-view-render.' + CONFIG.installView + NS)
      .on('knack-view-render.' + CONFIG.installView + NS, function () {
        _rendered[CONFIG.installView] = true;
      });
    // A new page is a new grid: forget the render mark.
    $(document)
      .off('knack-scene-render.any' + NS)
      .on('knack-scene-render.any' + NS, function () {
        if (!document.getElementById(CONFIG.installView)) _rendered = {};
      });
  }

  window.SCW = window.SCW || {};
  window.SCW.coDeployment = {
    CONFIG:  CONFIG,
    onPage:  onPage,
    check:   check,
    cached:  cached,
    reason:  reason,
    // tests / tooling
    _markRendered: function (viewKey, on) { _rendered[viewKey || CONFIG.installView] = on !== false; },
    _reset: function () { _rendered = {}; _cache = {}; _inflight = {}; }
  };

  bind();
})();
