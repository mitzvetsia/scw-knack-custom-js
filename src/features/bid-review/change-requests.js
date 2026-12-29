/*** BID REVIEW — CHANGE REQUESTS ***/
/**
 * Captures proposed changes to bid items from the comparison grid
 * and groups them into per-package change request headers that can
 * be submitted back to the subcontractor via the Make webhook.
 *
 * Persistence:
 *   - sessionStorage for instant same-tab rehydration
 *   - field_2684 on the SOW record for cross-session durability
 *   - Writes to Knack are debounced (3s after last change)
 *   - On submit, the submitted package is removed and the field is updated
 *
 * Field registry: FIELD_DEFS drives both the "Current Values" display
 * and the "Requested Changes" form. To add a new field, add one entry.
 *
 * Reads : SCW.bidReview.CONFIG, SCW.bidReview.submitAction,
 *         SCW.bidReview.renderToast
 * Writes: SCW.bidReview.changeRequests
 */
(function () {
  'use strict';

  var ns  = (window.SCW.bidReview = window.SCW.bidReview || {});
  var CFG = ns.CONFIG;
  var FK  = CFG.fieldKeys;

  var CR_CSS_ID       = 'scw-bid-cr-css';
  var OVERLAY_ID      = 'scw-bid-cr-overlay';
  var STORAGE_KEY     = 'scw-bid-cr-pending';
  var SAVE_DEBOUNCE   = 3000;

  // ── Field registry ─────────────────────────────────────
  // visKey: skip this field when the matching visibility flag is false
  // multiline: render as textarea instead of input
  // connection: Knack field key — renders as dropdown loaded from the connected object
  // idsKey: cell property holding the raw connection IDs (for pre-fill)
  var FIELD_DEFS = [
    { key: 'productName',     label: 'Product',            type: 'text', displayOnly: true },
    // Designator (drop prefix + cam/reader #) — a CR can request a
    // designator change, and the revision card must show it from → to.
    // The computed label (e.g. "E-003") recalculates server-side from
    // these two once Make applies them. Cam/reader rows only (cabling).
    { key: 'bidDropPrefix',   label: 'Prefix',             type: 'connection', connection: 'field_2361', idsKey: 'bidDropPrefixIds', single: true, visKey: 'cabling' },
    { key: 'dropNumber',      label: 'Cam/Reader #',       type: 'number',  visKey: 'cabling' },
    { key: 'qty',             label: 'Qty',                type: 'number',  visKey: 'qty' },
    { key: 'rate',            label: 'Rate ($)',           type: 'number',  currency: true },
    { key: 'laborDesc',       label: 'Labor Description',  type: 'text',    multiline: true },
    { key: 'bidExistCabling', label: 'Existing Cabling',   type: 'select',  options: ['Yes', 'No'], visKey: 'cabling' },
    { key: 'bidPlenum',       label: 'Plenum',             type: 'select',  options: ['Yes', 'No'], visKey: 'cabling' },
    { key: 'bidExterior',     label: 'Exterior',           type: 'select',  options: ['Yes', 'No'], visKey: 'cabling' },
    { key: 'bidDropLength',   label: 'Drop Length',        type: 'text',    visKey: 'cabling' },
    { key: 'bidConduit',      label: 'Conduit',            type: 'text',    visKey: 'cabling' },
    { key: 'bidConnDevice',   label: 'Connected Devices',  type: 'connection', connection: 'field_2380', idsKey: 'bidConnDeviceIds', visKey: 'connDevice', addable: true },
    { key: 'bidConnTo',       label: 'Connected To',       type: 'connection', connection: 'field_2381', idsKey: 'bidConnToIds', visKey: 'cabling', single: true, addable: true },
    { key: 'bidMdfIdf',       label: 'MDF/IDF',            type: 'connection', connection: 'field_2375', idsKey: 'bidMdfIdfIds', addable: true, single: true },
  ];

  // ── State ──────────────────────────────────────────────
  var _pending = {};
  var _saveTimer = null;
  var _knownSowIds = {};      // SOW IDs we've written to (for cleanup)

  function pendingCount() {
    var c = 0, keys = Object.keys(_pending);
    for (var i = 0; i < keys.length; i++) c += _pending[keys[i]].items.length;
    return c;
  }

  // ── HTML helpers ───────────────────────────────────────
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function fmtCurrency(v) {
    if (v == null || v === 0) return '$0.00';
    return '$' + Number(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function hasValue(v) {
    if (v == null) return false;
    if (typeof v === 'number') return true;
    if (typeof v === 'string') return v.trim().length > 0;
    return Boolean(v);
  }

  // A field whose requested value equals its current value is not a change.
  // Connection fields compare record ids when both sides carry them, else the
  // display text; numbers compare numerically. 2026-12-16 (KO Storage SW1924,
  // bid B481): "Revise bid to match" saved the SOW's values as the "from" side,
  // so a real MDF/IDF move went to the sub as "B Building → B Building" and was
  // read as no change. The from side is fixed at save; this keeps a no-op line
  // (including ones in drafts saved before the fix) from ever being sent.
  function normText(v) {
    return String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  }
  function sameIds(a, b) {
    return a.slice().sort().join(',') === b.slice().sort().join(',');
  }
  function isNoopField(d, c, r) {
    c = c || {}; r = r || {};
    if (!hasValue(c[d.key])) return false;
    if (d.type === 'connection' && d.idsKey
        && Array.isArray(c[d.idsKey]) && c[d.idsKey].length
        && Array.isArray(r[d.idsKey]) && r[d.idsKey].length) {
      return sameIds(c[d.idsKey], r[d.idsKey]);
    }
    if (d.type === 'number' || d.currency) {
      var a = parseFloat(c[d.key]), b = parseFloat(r[d.key]);
      if (!isNaN(a) && !isNaN(b)) return a === b;
    }
    return normText(c[d.key]) === normText(r[d.key]);
  }

  function formatDisplay(def, v) { return def.currency ? fmtCurrency(v) : String(v); }

  /** Check if any reciprocal source set the given connection key. */
  function isReciprocalField(reciprocalSources, connKey) {
    if (!reciprocalSources) return false;
    var keys = Object.keys(reciprocalSources);
    for (var i = 0; i < keys.length; i++) {
      if (reciprocalSources[keys[i]] === connKey) return true;
    }
    return false;
  }

  // ── sessionStorage (write-through cache) ───────────────
  function ssave() {
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(_pending)); } catch (e) {}
  }
  function sload() {
    try { var r = sessionStorage.getItem(STORAGE_KEY); if (r) _pending = JSON.parse(r); } catch (e) {}
  }
  function sclear() {
    try { sessionStorage.removeItem(STORAGE_KEY); } catch (e) {}
  }

  // ── Connection field helpers ────────────────────────────
  // Connection options are built from the grid rows in init.js
  // and passed through params.connOptions — no API call needed.

  // ── Knack API: read / write field_2684 ─────────────────
  // Uses the scene/view record URL (via SCW.knackRecordUrl) to avoid
  // CORS errors — the raw objects API is blocked cross-origin.

  function readSowField(sowId) {
    return SCW.knackAjax({
      url: SCW.knackRecordUrl(CFG.sowItemsViewKey, sowId),
      type: 'GET',
    }).then(function (resp) {
      var raw = resp[FK.changeRequestDraft + '_raw'] || resp[FK.changeRequestDraft] || '';
      // Strip HTML wrappers if rich-text
      if (typeof raw === 'string') raw = raw.replace(/<[^>]*>/g, '').trim();
      if (!raw) return null;
      try { return JSON.parse(raw); } catch (e) { return null; }
    });
  }

  function writeSowField(sowId, data) {
    var body = {};
    body[FK.changeRequestDraft] = data ? JSON.stringify(data) : '';

    return SCW.knackAjax({
      url: SCW.knackRecordUrl(CFG.sowItemsViewKey, sowId),
      type: 'PUT',
      data: JSON.stringify(body),
    });
  }

  // ── Debounced save to Knack ────────────────────────────
  function debouncedSave() {
    if (_saveTimer) clearTimeout(_saveTimer);
    _saveTimer = setTimeout(function () { _saveTimer = null; saveToKnack(); }, SAVE_DEBOUNCE);
  }

  function saveToKnack() {
    // Group pending by SOW
    var bySow = {};
    var pkgIds = Object.keys(_pending);
    for (var i = 0; i < pkgIds.length; i++) {
      var pkg = _pending[pkgIds[i]];
      if (!bySow[pkg.sowId]) bySow[pkg.sowId] = {};
      bySow[pkg.sowId][pkgIds[i]] = pkg;
    }

    // Write each SOW that has pending items
    var active = Object.keys(bySow);
    for (var a = 0; a < active.length; a++) {
      _knownSowIds[active[a]] = true;
      writeSowField(active[a], bySow[active[a]]);
    }

    // Clear SOWs that no longer have pending items
    var prev = Object.keys(_knownSowIds);
    for (var p = 0; p < prev.length; p++) {
      if (!bySow[prev[p]]) {
        writeSowField(prev[p], null);
        delete _knownSowIds[prev[p]];
      }
    }
  }

  // ── Rehydrate from Knack (called by init.js after state build) ──
  function rehydrateFromKnack(sowGrids) {
    if (!sowGrids || !sowGrids.length) return;

    var promises = [];
    var sowIds = [];
    for (var i = 0; i < sowGrids.length; i++) {
      sowIds.push(sowGrids[i].sowId);
      promises.push(readSowField(sowGrids[i].sowId));
    }

    $.when.apply($, promises).then(function () {
      var results = sowIds.length === 1 ? [arguments[0]] : Array.prototype.slice.call(arguments);
      var merged = {};

      for (var r = 0; r < results.length; r++) {
        // $.when with multiple deferreds wraps each result in an array [data, status, xhr]
        var data = Array.isArray(results[r]) ? results[r][0] : results[r];
        if (!data || typeof data !== 'object') continue;

        var pkgIds = Object.keys(data);
        for (var p = 0; p < pkgIds.length; p++) {
          merged[pkgIds[p]] = data[pkgIds[p]];
          _knownSowIds[sowIds[r]] = true;
        }
      }

      if (Object.keys(merged).length) {
        _pending = merged;
        ssave();
        triggerRerender();
        if (CFG.debug) SCW.debug('[BidReview CR] Rehydrated from Knack:', pendingCount(), 'items');
      }
    }).fail(function () {
      if (CFG.debug) console.warn('[BidReview CR] Knack rehydration failed — using sessionStorage');
    });
  }

  // ── Persist helper (called after every mutation) ───────
  function persist() {
    ssave();
    debouncedSave();
  }

  // ── CSS injection ──────────────────────────────────────
  function injectCrStyles() {
    if (document.getElementById(CR_CSS_ID)) return;
    var css = [
      '.scw-bid-cr-overlay {',
      '  position: fixed; inset: 0; z-index: 100001;',
      '  background: rgba(0,0,0,.45);',
      '  display: flex; align-items: center; justify-content: center;',
      '}',
      '.scw-bid-cr-modal {',
      '  background: #fff; border-radius: 10px;',
      '  box-shadow: 0 8px 32px rgba(0,0,0,.25);',
      '  width: 480px; max-width: 94vw; max-height: 90vh;',
      '  display: flex; flex-direction: column;',
      '  font: 13px/1.45 system-ui, -apple-system, sans-serif;',
      '  color: #1e293b;',
      '}',
      '.scw-bid-cr-modal__header {',
      '  display: flex; align-items: flex-start; gap: 8px;',
      '  padding: 16px 20px 12px; border-bottom: 1px solid #e2e8f0;',
      '  position: relative;',
      '}',
      '.scw-bid-cr-modal__title { font-size: 16px; font-weight: 700; color: #0f172a; }',
      '.scw-bid-cr-modal__subtitle { font-size: 12px; color: #64748b; margin-top: 2px; }',
      '.scw-bid-cr-modal__close {',
      '  position: absolute; top: 12px; right: 14px;',
      '  background: none; border: none; font-size: 22px;',
      '  color: #94a3b8; cursor: pointer; line-height: 1; padding: 0 4px;',
      '}',
      '.scw-bid-cr-modal__close:hover { color: #334155; }',
      '.scw-bid-cr-modal__body { padding: 16px 20px; overflow-y: auto; flex: 1 1 auto; }',
      '.scw-bid-cr-modal__section { margin-bottom: 16px; }',
      '.scw-bid-cr-modal__section-title {',
      '  font-size: 11px; font-weight: 700; text-transform: uppercase;',
      '  letter-spacing: .5px; color: #64748b; margin-bottom: 8px;',
      '}',
      '.scw-bid-cr-modal__hint { font-size: 11px; color: #94a3b8; margin-bottom: 10px; }',
      '.scw-bid-cr-modal__current {',
      '  display: grid; grid-template-columns: auto 1fr; gap: 3px 10px; font-size: 12px;',
      '}',
      '.scw-bid-cr-modal__current-label { font-weight: 600; color: #64748b; white-space: nowrap; }',
      '.scw-bid-cr-modal__current-value { color: #1e293b; }',
      '.scw-bid-cr-modal__field { margin-bottom: 10px; }',
      '.scw-bid-cr-modal__label {',
      '  display: block; font-size: 11px; font-weight: 600; color: #475569; margin-bottom: 3px;',
      '}',
      '.scw-bid-cr-modal__input, .scw-bid-cr-modal__select, .scw-bid-cr-modal__textarea {',
      '  display: block; width: 100%; box-sizing: border-box;',
      '  padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 5px;',
      '  font: inherit; font-size: 13px; color: #1e293b; background: #f8fafc;',
      '  transition: border-color .15s;',
      '}',
      '.scw-bid-cr-modal__input:focus, .scw-bid-cr-modal__select:focus, .scw-bid-cr-modal__textarea:focus {',
      '  outline: none; border-color: #3b82f6; box-shadow: 0 0 0 2px rgba(59,130,246,.15);',
      '}',
      '.scw-bid-cr-modal__textarea { resize: vertical; min-height: 60px; }',
      '.scw-bid-cr-modal__footer {',
      '  display: flex; justify-content: flex-end; gap: 8px;',
      '  padding: 12px 20px; border-top: 1px solid #e2e8f0;',
      '}',
      '.scw-bid-cr-modal__btn {',
      '  padding: 8px 16px; border: none; border-radius: 5px;',
      '  font: 600 13px/1 system-ui, sans-serif; cursor: pointer; transition: filter .15s;',
      '}',
      '.scw-bid-cr-modal__btn:hover { filter: brightness(.92); }',
      '.scw-bid-cr-modal__btn--cancel { background: #e2e8f0; color: #475569; }',
      '.scw-bid-cr-modal__btn--add { background: #0891b2; color: #fff; }',
      '.scw-bid-cr-modal__btn--remove { background: #dc2626; color: #fff; }',
      '.scw-bid-cr-modal__btn--submit { background: #16a34a; color: #fff; }',
      /* Submit-preview body — the injected document is self-styled (inline
         styles); just give it breathing room and a subtle frame. */
      '.scw-bid-cr-preview {',
      '  background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px;',
      '  padding: 14px 16px;',
      '}',
      '.scw-bid-cr-modal__checkbox-list {',
      '  display: flex; flex-direction: column; gap: 4px;',
      '  padding: 6px 10px; border: 1px solid #cbd5e1; border-radius: 5px;',
      '  background: #f8fafc; max-height: 160px; overflow-y: auto;',
      '}',
      '.scw-bid-cr-modal__checkbox-item {',
      '  display: flex; align-items: flex-start; gap: 6px;',
      '  font-size: 13px; color: #1e293b; cursor: pointer;',
      '  padding: 3px 0; flex-wrap: wrap;',
      '}',
      '.scw-bid-cr-modal__checkbox-item input { margin: 3px 0 0; cursor: pointer; flex-shrink: 0; }',
      '.scw-bid-cr-modal__checkbox-item label { cursor: pointer; }',
      '.scw-bid-cr-modal__sowunlink { margin-top: 10px; padding: 8px 10px; border: 1px solid #fecaca; border-radius: 5px; background: #fff7f7; }',
      '.scw-bid-cr-modal__sowunlink .scw-bid-cr-modal__checkbox-item { padding: 0; font-weight: 600; color: #991b1b; }',
      '.scw-bid-cr-modal__sowunlink-hint { font-size: 11.5px; color: #64748b; margin: 4px 0 0 20px; line-height: 1.4; }',
      '.scw-bid-cr-card__row--sow { color: #991b1b; font-weight: 600; }',
      '.scw-bid-cr-modal__conn-info { font-size: 11px; color: #94a3b8; font-style: italic; width: 100%; padding-left: 20px; }',
      '.scw-bid-cr-modal__checkbox-empty {',
      '  font-size: 12px; color: #94a3b8; font-style: italic; padding: 4px 0;',
      '}',
      '.scw-bid-cr-modal__checkbox-list--locked {',
      '  opacity: .6; pointer-events: none;',
      '}',
      '.scw-bid-cr-modal__checkbox-locked {',
      '  font-size: 11px; color: #9333ea; font-style: italic; padding: 2px 0 4px;',
      '  pointer-events: auto;',
      '}',
      '.scw-bid-cr-modal__display-value {',
      '  display: block; padding: 7px 10px; border: 1px solid #e2e8f0; border-radius: 5px;',
      '  font-size: 13px; color: #64748b; background: #f1f5f9;',
      '}',
    ].join('\n');

    var s = document.createElement('style');
    s.id = CR_CSS_ID;
    s.textContent = css;
    document.head.appendChild(s);
  }

  // ── Modal ──────────────────────────────────────────────

  /** Find existing pending item for this row+package (for edit-existing). */
  function findPendingItem(pkgId, rowId) {
    if (!_pending[pkgId]) return null;
    var items = _pending[pkgId].items;
    for (var i = 0; i < items.length; i++) {
      if (items[i].rowId === rowId) return items[i];
    }
    return null;
  }

  // Drop Prefix catalog for the CR modal's Prefix radio list — same source
  // priority as the worksheet-v2 Prefix picker (init.js field_2240/2361):
  // the window.SCW.dropPrefixOptions Builder snippet when deployed, else
  // the union of prefixes in use on BOTH sides — bid records (field_2361,
  // via the grid cells) AND SOW line items (field_2240_raw, straight off
  // the view_3921 model). The SOW side matters: a match-SOW prefill can
  // name a prefix (e.g. "RA-E-") that no bid record uses yet.
  function buildDropPrefixOptions(params) {
    var out = [], seen = {};
    function push(id, label) {
      if (id && label && !seen[id]) { seen[id] = 1; out.push({ id: id, identifier: label }); }
    }
    var cat = (window.SCW && window.SCW.dropPrefixOptions) || [];
    for (var i = 0; i < cat.length; i++) {
      var r = cat[i];
      if (r) push(r.id, r.identifier);
    }
    if (out.length) return out;
    // Bid-side in-use prefixes (field_2361, scraped onto the grid cells).
    var rows = (params && params.gridRows) || [];
    for (var ri = 0; ri < rows.length; ri++) {
      var cells = (rows[ri] && rows[ri].cellsByPackage) || {};
      var pks = Object.keys(cells);
      for (var pi = 0; pi < pks.length; pi++) {
        var cell = cells[pks[pi]] || {};
        var ids = cell.bidDropPrefixIds || [];
        if (ids.length) push(ids[0], cell.bidDropPrefix);
      }
    }
    // SOW-side in-use prefixes (field_2240_raw on the view_3921 model).
    try {
      var v = window.Knack && Knack.views && Knack.views[CFG.sowItemsViewKey];
      var models = v && v.model && v.model.data && v.model.data.models;
      for (var mi = 0; mi < (models ? models.length : 0); mi++) {
        var raw = models[mi] && models[mi].attributes &&
                  models[mi].attributes.field_2240_raw;
        if (Array.isArray(raw) && raw.length && raw[0]) {
          push(raw[0].id, raw[0].identifier);
        }
      }
    } catch (e) { /* SOW view not loaded — bid-side list still usable */ }
    out.sort(function (a, b) {
      return String(a.identifier).localeCompare(String(b.identifier));
    });
    return out;
  }

  function openChangeModal(params) {
    injectCrStyles();
    closeModal();

    var cell = params.cell || {};
    // When sourceFromSow, params.cell is the SOW-shaped object used to
    // PREFILL the form, but the "what changed?" diff still has to run
    // against the actual bid cell — otherwise a user opening from the
    // SOW side and submitting unchanged hits "no changes detected"
    // even though the SOW values genuinely differ from the bid.
    var bidCell = params.bidCell || params.cell || {};
    var vis  = params.visibility || {};
    var existing = findPendingItem(params.pkgId, params.rowId);

    // Connection options come from the grid rows (built in init.js),
    // keyed by FIELD_DEFS key (e.g. bidConnDevice, bidConnTo).
    var connRecords = {};
    var opts = params.connOptions || {};
    for (var ci = 0; ci < FIELD_DEFS.length; ci++) {
      if (FIELD_DEFS[ci].type === 'connection') {
        connRecords[FIELD_DEFS[ci].key] = opts[FIELD_DEFS[ci].key] || [];
      }
    }
    // Drop Prefix options aren't derivable from grid rows like the other
    // connections — source the catalog global (Builder snippet), falling
    // back to the prefixes in use on the loaded rows when the snippet
    // isn't deployed on this scene (Known Issue #11).
    if (!connRecords.bidDropPrefix || !connRecords.bidDropPrefix.length) {
      connRecords.bidDropPrefix = buildDropPrefixOptions(params);
    }

    if (CFG.debug) {
      var keys = Object.keys(connRecords);
      for (var ck = 0; ck < keys.length; ck++) {
        SCW.debug('[BidReview CR] ' + keys[ck] + ':', connRecords[keys[ck]].length, 'options');
      }
    }
    buildModal(params, cell, vis, existing, connRecords, bidCell);
  }

  function buildModal(params, cell, vis, existing, connRecords, bidCell) {
    // bidCell is the diff baseline (what the bidder currently has).
    // When the modal was opened normally, it equals `cell`. When opened
    // from the SOW side, `cell` carries the SOW values for prefill while
    // `bidCell` keeps the actual bid values so the unchanged-form check
    // and the requested{} payload reflect the real delta vs the bid.
    bidCell = bidCell || cell;
    var overlay = el('div', 'scw-bid-cr-overlay');
    overlay.id = OVERLAY_ID;
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeModal(); });

    var modal = el('div', 'scw-bid-cr-modal');

    // Header
    var header = el('div', 'scw-bid-cr-modal__header');
    var hLeft = el('div');
    hLeft.appendChild(el('div', 'scw-bid-cr-modal__title',
      existing
        ? 'Edit Change Request'
        : (params.sourceFromSow ? 'Request bidder match the SOW' : 'Request Change')));
    hLeft.appendChild(el('div', 'scw-bid-cr-modal__subtitle',
      params.pkgName + ' \u2014 ' + (params.displayLabel || params.productName || 'Item')));
    header.appendChild(hLeft);
    var closeBtn = el('button', 'scw-bid-cr-modal__close', '\u00d7');
    closeBtn.addEventListener('click', closeModal);
    header.appendChild(closeBtn);
    modal.appendChild(header);

    // Body — single form pre-filled with current values
    var body = el('div', 'scw-bid-cr-modal__body');
    body.appendChild(el('div', 'scw-bid-cr-modal__hint',
      params.sourceFromSow
        ? 'Pre-filled from the SOW. Submit as-is to ask the bidder to match these values, or edit any field first.'
        : 'Values are pre-filled from the current bid. Edit any field to request a change.'));

    var inputs = {};
    for (var fi = 0; fi < FIELD_DEFS.length; fi++) {
      var fd = FIELD_DEFS[fi];

      // Skip hidden fields based on visibility rules
      if (fd.visKey && !vis[fd.visKey]) continue;

      var fRow = el('div', 'scw-bid-cr-modal__field');
      fRow.appendChild(el('label', 'scw-bid-cr-modal__label', fd.label));

      // Determine pre-fill value: existing pending change > current cell value
      var prefill = (existing && hasValue(existing.requested[fd.key]))
        ? existing.requested[fd.key]
        : cell[fd.key];
      // When the prefill cell doesn't carry this key AT ALL (sourceFromSow
      // builds a SOW-shaped cell without designator keys), fall back to the
      // bid value — an empty input would otherwise diff as a phantom
      // "change to blank/0" on submit.
      if (!hasValue(prefill) && !(fd.key in cell)) prefill = bidCell[fd.key];

      var inp;
      if (fd.displayOnly) {
        inp = el('span', 'scw-bid-cr-modal__display-value', hasValue(prefill) ? formatDisplay(fd, prefill) : '\u2014');
        inp.setAttribute('data-field', fd.key);
        inputs[fd.key] = inp;
        fRow.appendChild(inp);
        body.appendChild(fRow);
        continue;
      }
      if (fd.type === 'connection') {
        // Build set of IDs locked by reciprocal logic (per-ID, not whole field)
        var lockedIdSet = {};
        if (existing && existing.reciprocalLockedIds && existing.reciprocalLockedIds[fd.key]) {
          var lids = existing.reciprocalLockedIds[fd.key];
          for (var li = 0; li < lids.length; li++) lockedIdSet[lids[li]] = true;
        }
        var hasLockedIds = Object.keys(lockedIdSet).length > 0;

        var recs = connRecords[fd.key] || [];
        // Prefill id precedence:
        //   1. ids on the prefill cell itself
        //   2. ids RESOLVED from the prefill cell's display text (the
        //      sourceFromSow cell carries the SOW's designator/MDF as a
        //      label with no ids) — must beat the bid fallback, or the
        //      radios preselect the BID's value instead of the SOW's
        //   3. the bid cell's ids (key absent on the prefill cell —
        //      without this, submitting as-is would request CLEARING it)
        var currentIds = cell[fd.idsKey] || [];
        if (!currentIds.length && hasValue(cell[fd.key])) {
          var wantLbl = String(cell[fd.key]).trim().toLowerCase();
          for (var wl = 0; wl < recs.length; wl++) {
            if (String(recs[wl].identifier || '').trim().toLowerCase() === wantLbl) {
              currentIds = [recs[wl].id];
              break;
            }
          }
        }
        if (!currentIds.length) currentIds = bidCell[fd.idsKey] || [];
        var prefillIds = (existing && existing.requested[fd.key + 'Ids']) || currentIds;

        if (fd.single) {
          // Single-select connection → radio button list
          inp = el('div', 'scw-bid-cr-modal__checkbox-list');
          if (!recs.length) {
            inp.appendChild(el('span', 'scw-bid-cr-modal__checkbox-empty', 'No available records'));
          }
          for (var ri = 0; ri < recs.length; ri++) {
            var rec = recs[ri];
            var item = el('div', 'scw-bid-cr-modal__checkbox-item');
            var rb = document.createElement('input');
            rb.type = 'radio';
            rb.name = 'scw-cr-radio-' + fd.key;
            rb.value = rec.id;
            rb.id = 'scw-cr-rb-' + fd.key + '-' + ri;
            if (rec.noBid) rb.setAttribute('data-no-bid', '1');
            if (rec.rowId) rb.setAttribute('data-row-id', rec.rowId);
            if (lockedIdSet[rec.id]) rb.disabled = true;
            for (var pi = 0; pi < prefillIds.length; pi++) {
              if (prefillIds[pi] === rec.id) { rb.checked = true; break; }
            }
            item.appendChild(rb);
            var rbLabel = document.createElement('label');
            rbLabel.setAttribute('for', rb.id);
            var rbText = (rec.identifier || rec.id) + (rec.noBid ? ' (not on bid)' : '');
            if (lockedIdSet[rec.id]) rbText += ' (locked)';
            rbLabel.textContent = rbText;
            if (rec.noBid) rbLabel.style.fontStyle = 'italic';
            if (lockedIdSet[rec.id]) rbLabel.style.opacity = '0.6';
            item.appendChild(rbLabel);
            inp.appendChild(item);
          }
        } else {
          // Multi-select connection → checkbox list
          inp = el('div', 'scw-bid-cr-modal__checkbox-list');
          if (!recs.length) {
            inp.appendChild(el('span', 'scw-bid-cr-modal__checkbox-empty', 'No available records'));
          }
          for (var ri = 0; ri < recs.length; ri++) {
            var rec = recs[ri];
            var item = el('div', 'scw-bid-cr-modal__checkbox-item');
            var cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.value = rec.id;
            cb.id = 'scw-cr-cb-' + fd.key + '-' + ri;
            if (rec.noBid) cb.setAttribute('data-no-bid', '1');
            if (rec.rowId) cb.setAttribute('data-row-id', rec.rowId);
            // Only lock the specific checkbox managed by reciprocal
            if (lockedIdSet[rec.id]) cb.disabled = true;
            for (var pi = 0; pi < prefillIds.length; pi++) {
              if (prefillIds[pi] === rec.id) { cb.checked = true; break; }
            }
            item.appendChild(cb);
            var cbLabel = document.createElement('label');
            cbLabel.setAttribute('for', cb.id);
            var cbText = (rec.identifier || rec.id) + (rec.noBid ? ' (not on bid)' : '');
            if (lockedIdSet[rec.id]) cbText += ' (locked)';
            cbLabel.textContent = cbText;
            if (rec.noBid) cbLabel.style.fontStyle = 'italic';
            if (lockedIdSet[rec.id]) cbLabel.style.opacity = '0.6';
            item.appendChild(cbLabel);
            if (rec.currentConnTo) {
              var connInfo = el('div', 'scw-bid-cr-modal__conn-info', '\u2192 ' + rec.currentConnTo);
              item.appendChild(connInfo);
            }
            inp.appendChild(item);
          }
        }
      } else if (fd.type === 'select') {
        inp = document.createElement('select');
        inp.className = 'scw-bid-cr-modal__select';
        var blk = document.createElement('option');
        blk.value = ''; blk.textContent = '\u2014 select \u2014';
        inp.appendChild(blk);
        for (var oi = 0; oi < fd.options.length; oi++) {
          var sopt = document.createElement('option');
          sopt.value = fd.options[oi]; sopt.textContent = fd.options[oi];
          if (hasValue(prefill) && String(prefill) === fd.options[oi]) sopt.selected = true;
          inp.appendChild(sopt);
        }
      } else if (fd.multiline) {
        inp = document.createElement('textarea');
        inp.className = 'scw-bid-cr-modal__textarea';
        inp.rows = 3;
        if (hasValue(prefill)) inp.value = String(prefill);
      } else {
        inp = document.createElement('input');
        inp.type = fd.type;
        inp.className = 'scw-bid-cr-modal__input';
        if (fd.type === 'number') inp.setAttribute('step', 'any');
        if (hasValue(prefill)) inp.value = fd.type === 'number' ? prefill : String(prefill);
      }
      inp.setAttribute('data-field', fd.key);
      inputs[fd.key] = inp;
      fRow.appendChild(inp);
      body.appendChild(fRow);
    }

    // Change notes
    var notesRow = el('div', 'scw-bid-cr-modal__field');
    notesRow.appendChild(el('label', 'scw-bid-cr-modal__label', 'Change Notes'));
    var ta = document.createElement('textarea');
    ta.className = 'scw-bid-cr-modal__textarea';
    ta.placeholder = 'Describe the changes you need\u2026';
    ta.rows = 3;
    if (existing && existing.changeNotes) ta.value = existing.changeNotes;
    notesRow.appendChild(ta);
    body.appendChild(notesRow);
    modal.appendChild(body);

    // Footer
    var footer = el('div', 'scw-bid-cr-modal__footer');
    var cancelBtn = el('button', 'scw-bid-cr-modal__btn scw-bid-cr-modal__btn--cancel', 'Cancel');
    cancelBtn.addEventListener('click', closeModal);
    footer.appendChild(cancelBtn);

    var saveLabel = existing ? 'Update Change Request' : 'Add to Change Request';
    var addBtn = el('button', 'scw-bid-cr-modal__btn scw-bid-cr-modal__btn--add', saveLabel);
    addBtn.addEventListener('click', function () {
      // Diff against original cell values — only capture changes
      var requested = {}, hasChange = false;
      var noBidAdds = [];   // noBid items newly selected in connection fields
      for (var k = 0; k < FIELD_DEFS.length; k++) {
        var d = FIELD_DEFS[k];
        if (d.displayOnly) continue;
        if (d.visKey && !vis[d.visKey]) continue;
        if (!inputs[d.key]) continue;

        if (d.type === 'connection') {
          if (d.single) {
            // Single-select connection (radio buttons)
            var radioContainer = inputs[d.key];
            var checkedRadio = radioContainer.querySelector('input[type="radio"]:checked');
            var selVal = checkedRadio ? checkedRadio.value : '';
            var origIds = bidCell[d.idsKey] || [];
            var origId = origIds.length ? origIds[0] : '';
            if (selVal !== origId) {
              var rbLbl = checkedRadio ? radioContainer.querySelector('label[for="' + checkedRadio.id + '"]') : null;
              var selLabel = rbLbl ? rbLbl.textContent.replace(/\s*\(not on bid\)\s*$/, '').replace(/\s*\(locked\)\s*$/, '') : selVal;
              requested[d.key] = selVal ? selLabel : '';
              requested[d.key + 'Ids'] = selVal ? [selVal] : [];
              // Classify add vs change
              if (selVal && checkedRadio && checkedRadio.getAttribute('data-no-bid') === '1') {
                requested[d.key + 'AddIds'] = [selVal];
                if (selVal !== origId) {
                  noBidAdds.push({
                    id:    selVal,
                    rowId: checkedRadio.getAttribute('data-row-id'),
                    label: selLabel,
                    connKey: d.key,
                  });
                }
              } else if (selVal) {
                requested[d.key + 'ChangeIds'] = [selVal];
              }
              hasChange = true;
            }
          } else {
            // Multi-select connection (checkbox list)
            var container = inputs[d.key];
            var cbs = container.querySelectorAll('input[type="checkbox"]');
            var selIds = [], labels = [];
            var origIdSet = {};
            var origIds = bidCell[d.idsKey] || [];
            for (var oii = 0; oii < origIds.length; oii++) origIdSet[origIds[oii]] = true;
            var connAddIds = [], connChangeIds = [];
            for (var si = 0; si < cbs.length; si++) {
              if (cbs[si].checked) {
                selIds.push(cbs[si].value);
                var cbLbl = container.querySelector('label[for="' + cbs[si].id + '"]');
                var rawLabel = cbLbl ? cbLbl.textContent.replace(/\s*\(locked\)\s*$/, '').replace(/\s*\(not on bid\)\s*$/, '') : cbs[si].value;
                if (cbLbl) labels.push(rawLabel);
                // Classify: SOW items (noBid) are ADDs, Survey items are CHANGEs
                if (cbs[si].getAttribute('data-no-bid') === '1') {
                  connAddIds.push(cbs[si].value);
                  // Detect newly-selected noBid items for add-to-bid creation
                  if (!origIdSet[cbs[si].value]) {
                    noBidAdds.push({
                      id:    cbs[si].value,
                      rowId: cbs[si].getAttribute('data-row-id'),
                      label: rawLabel,
                      connKey: d.key,
                    });
                  }
                } else {
                  connChangeIds.push(cbs[si].value);
                }
              }
            }
            if (selIds.sort().join(',') !== origIds.slice().sort().join(',')) {
              requested[d.key] = labels.join(', ');
              requested[d.key + 'Ids'] = selIds;
              if (connAddIds.length)    requested[d.key + 'AddIds']    = connAddIds;
              if (connChangeIds.length) requested[d.key + 'ChangeIds'] = connChangeIds;
              hasChange = true;
            }
          }
        } else {
          var v = (inputs[d.key].value || '').trim();
          var orig = hasValue(bidCell[d.key]) ? String(bidCell[d.key]) : '';
          if (d.type === 'number') {
            var nv = v ? parseFloat(v) : 0;
            var no = bidCell[d.key] || 0;
            if (nv !== no) { requested[d.key] = nv; hasChange = true; }
          } else {
            if (v !== orig) { requested[d.key] = v; hasChange = true; }
          }
        }
      }

      var cn = ta.value.trim();
      var origNotes = (existing && existing.changeNotes) || '';
      if (cn !== origNotes) hasChange = true;

      if (!hasChange) {
        ns.renderToast('No changes detected', 'info');
        return;
      }

      // The "from" side is the BID's own value — the same baseline the
      // change detection above compares against. In the "Revise bid to
      // match" flow (sourceFromSow) `cell` holds the SOW values used to
      // prefill the form, so reading `current` off it made from == to on
      // every field (2026-12-16, KO Storage SW1924 / B481). Ids ride along
      // so a connection change can be compared by record.
      var fromCell = bidCell || cell;
      var current = {};
      for (var c2 = 0; c2 < FIELD_DEFS.length; c2++) {
        var cd2 = FIELD_DEFS[c2];
        if (hasValue(fromCell[cd2.key])) current[cd2.key] = fromCell[cd2.key];
        if (cd2.idsKey && Array.isArray(fromCell[cd2.idsKey]) && fromCell[cd2.idsKey].length) {
          current[cd2.idsKey] = fromCell[cd2.idsKey].slice();
        }
      }

      // "Revise bid to match" flow: cell holds SOW values (used to prefill
      // the form), bidCell holds the actual bid values. When the SOW's
      // product differs from the bid's product, surface that as an
      // explicit from→to change so the saved card reads
      //   Product: SCW 16 Port… → SCW 24 Port…
      // instead of the confusing header em-dash. productName is
      // displayOnly in the form so the user can't have edited it; we
      // populate requested.productName here purely for display.
      if (params.sourceFromSow
          && bidCell && bidCell.productName
          && cell.productName
          && String(bidCell.productName).trim() !== String(cell.productName).trim()) {
        current.productName    = bidCell.productName;
        requested.productName  = cell.productName;
      }

      // Clear old reciprocals/noBid-adds from this source before saving.
      // For source items this clears reciprocal connection changes;
      // for reciprocal items this clears noBid add-to-bid entries they created.
      var isRecipItem = existing && existing.reciprocalSource;
      clearReciprocalsFromSource(params.rowId);

      var newItem = {
        rowId: params.rowId, bidRecordId: cell.id,
        sowItemId: params.sowItemId || '',
        displayLabel: params.displayLabel, productName: cell.productName,
        proposalBucket: params.proposalBucket || '',
        proposalBucketId: params.proposalBucketId || '',
        current: current, requested: requested, changeNotes: cn,
      };
      // Preserve ALL reciprocal metadata so cascade-delete + locking still works
      if (existing && existing.reciprocal) newItem.reciprocal = true;
      if (existing && existing.reciprocalSource) newItem.reciprocalSource = existing.reciprocalSource;
      if (existing && existing.reciprocalSources) newItem.reciprocalSources = existing.reciprocalSources;
      if (existing && existing.reciprocalLockedIds) newItem.reciprocalLockedIds = existing.reciprocalLockedIds;
      applyRevMeta(newItem, params);

      addPendingItem(params.pkgId, params.pkgName, params.sowId, params.sowName, newItem, params.surveyId);

      // Only run reciprocal logic for source items (not reciprocal items).
      // Locked connection fields on reciprocal items are already managed
      // by the source — re-deriving would create circular reciprocals.
      if (!isRecipItem) {
        // The reciprocal diff runs against the BID's connections (fromCell),
        // never the SOW-shaped prefill cell of the sourceFromSow flow.
        var recipCount = createReciprocalChanges(params, fromCell, requested);
        if (recipCount) {
          ns.renderToast(recipCount + ' reciprocal change(s) created', 'info');
        }
      }

      // Create "add to bid" requests for noBid items selected in connection fields.
      // Runs for both source AND reciprocal items — per-ID locking prevents
      // circular issues, and noBid entries don't trigger createReciprocalChanges.
      if (noBidAdds.length) {
        for (var nbi = 0; nbi < noBidAdds.length; nbi++) {
          var nba = noBidAdds[nbi];
          // Find the noBid row in gridRows to get its details
          var nbaRow = null;
          if (params.gridRows) {
            for (var nri = 0; nri < params.gridRows.length; nri++) {
              if (params.gridRows[nri].id === nba.rowId) { nbaRow = params.gridRows[nri]; break; }
            }
          }
          var nbaProduct = nbaRow ? (nbaRow.sowProduct || nbaRow.productName || nba.label) : nba.label;
          var nbaDisplay = nbaRow ? (nbaRow.displayLabel || nbaProduct) : nba.label;
          // Mirror key: if selected in bidConnDevice, set bidConnTo on the new item
          var nbaMirrorKey = nba.connKey === 'bidConnDevice' ? 'bidConnTo' : 'bidConnDevice';
          var nbaReq = {};
          nbaReq.productName = nbaProduct;
          if (nbaRow && nbaRow.sowQty) nbaReq.qty = nbaRow.sowQty;
          // Pre-fill reciprocal connection: point back to the source record
          nbaReq[nbaMirrorKey] = params.displayLabel || params.productName || cell.id;
          nbaReq[nbaMirrorKey + 'Ids'] = [cell.id];
          // Copy source's MDF/IDF to the reciprocal add
          var srcMdfIdf    = requested.bidMdfIdf    || fromCell.bidMdfIdf    || '';
          var srcMdfIdfIds = requested.bidMdfIdfIds || fromCell.bidMdfIdfIds || [];
          if (srcMdfIdf)          nbaReq.bidMdfIdf    = srcMdfIdf;
          if (srcMdfIdfIds.length) nbaReq.bidMdfIdfIds = srcMdfIdfIds;

          var nbaItem = {
            rowId:        nba.rowId,
            bidRecordId:  null,
            sowItemId:    nba.rowId,
            displayLabel: nbaDisplay,
            productName:  nbaProduct,
            addToBid:     true,
            reciprocal:   true,
            reciprocalSource: params.rowId,
            current:      {},
            requested:    nbaReq,
            changeNotes:  'Add to bid — connected from ' + (params.displayLabel || params.productName),
          };
          applyRevMeta(nbaItem, params);
          addPendingItem(params.pkgId, params.pkgName, params.sowId, params.sowName, nbaItem, params.surveyId);
        }
        if (noBidAdds.length) {
          ns.renderToast(noBidAdds.length + ' item(s) will be added to bid', 'info');
        }
      }

      closeModal();
      ns.renderToast(existing ? 'Change request updated' : 'Change added to request', 'success');
    });
    footer.appendChild(addBtn);
    modal.appendChild(footer);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    var first = modal.querySelector('input, select, textarea');
    if (first) setTimeout(function () { first.focus(); }, 50);
  }

  function closeModal() {
    var o = document.getElementById(OVERLAY_ID);
    if (o) o.remove();
  }

  // ── Pending management ─────────────────────────────────
  function applyRevMeta(item, params) {
    var rm = params && params.revMeta;
    if (!rm) return;
    if (rm.salesRevisionId) item.salesRevisionId = rm.salesRevisionId;
    if (rm.salesRevisionRequestId) item.salesRevisionRequestId = rm.salesRevisionRequestId;
  }

  // Keep the stored CR payload clean: text fields can arrive carrying
  // rich-text / connection-value <span data-kn=…> markup (e.g. when a
  // value is prefilled from a SOW field), and a connection prefill can put
  // a bare 24-hex record id into a display-only text field. Both pollute
  // the card AND the JSON/HTML payload submitted to Make/Knack, so we strip
  // them before the item is stored. Id arrays (…Ids) are left untouched.
  function stripMarkup(v) {
    return String(v == null ? '' : v).replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function sanitizeValueBag(bag) {
    if (!bag || typeof bag !== 'object') return;
    for (var k in bag) {
      if (!Object.prototype.hasOwnProperty.call(bag, k)) continue;
      var v = bag[k];
      if (typeof v !== 'string') continue;   // skip id arrays / numbers
      if (/Ids$/.test(k)) continue;          // never touch raw id lists
      var cleaned = stripMarkup(v);
      if (k === 'productName' && /^[0-9a-f]{24}$/i.test(cleaned)) cleaned = '';
      bag[k] = cleaned;
    }
  }
  function sanitizeItemValues(item) {
    if (!item) return item;
    sanitizeValueBag(item.requested);
    sanitizeValueBag(item.current);
    if (typeof item.productName === 'string') {
      item.productName = stripMarkup(item.productName);
      if (/^[0-9a-f]{24}$/i.test(item.productName)) item.productName = '';
    }
    return item;
  }

  function addPendingItem(pkgId, pkgName, sowId, sowName, item, surveyId) {
    sanitizeItemValues(item);
    if (!_pending[pkgId]) _pending[pkgId] = { pkgName: pkgName, sowId: sowId, sowName: sowName, surveyId: surveyId || '', items: [] };
    if (surveyId && !_pending[pkgId].surveyId) _pending[pkgId].surveyId = surveyId;
    var items = _pending[pkgId].items;
    for (var i = 0; i < items.length; i++) {
      if (items[i].rowId === item.rowId) { items[i] = item; persist(); triggerRerender(); return; }
    }
    items.push(item);
    persist();
    triggerRerender();
  }

  /**
   * Add a reciprocal item. If the target row already has a non-reciprocal
   * pending item, merge the connection field into it. Otherwise create a
   * new reciprocal-only item.
   */
  function addReciprocalItem(pkgId, pkgName, sowId, sowName, item, connKey, sourceRowId, lockedId) {
    if (!_pending[pkgId]) _pending[pkgId] = { pkgName: pkgName, sowId: sowId, sowName: sowName, surveyId: '', items: [] };
    var items = _pending[pkgId].items;
    for (var i = 0; i < items.length; i++) {
      if (items[i].rowId === item.rowId) {
        // Merge connection field into existing item
        items[i].requested[connKey] = item.requested[connKey];
        items[i].requested[connKey + 'Ids'] = item.requested[connKey + 'Ids'];
        // Track that this item has reciprocal content from this source
        if (!items[i].reciprocalSources) items[i].reciprocalSources = {};
        items[i].reciprocalSources[sourceRowId] = connKey;
        // Track the specific locked ID (not the whole field)
        if (lockedId) {
          if (!items[i].reciprocalLockedIds) items[i].reciprocalLockedIds = {};
          if (!items[i].reciprocalLockedIds[connKey]) items[i].reciprocalLockedIds[connKey] = [];
          if (items[i].reciprocalLockedIds[connKey].indexOf(lockedId) === -1) {
            items[i].reciprocalLockedIds[connKey].push(lockedId);
          }
        }
        if (item.changeNotes) {
          items[i].changeNotes = items[i].changeNotes
            ? items[i].changeNotes + ' | ' + item.changeNotes
            : item.changeNotes;
        }
        persist();
        triggerRerender();
        return;
      }
    }
    // New purely-reciprocal item
    item.reciprocal = true;
    item.reciprocalSource = sourceRowId;
    if (lockedId) {
      item.reciprocalLockedIds = {};
      item.reciprocalLockedIds[connKey] = [lockedId];
    }
    items.push(item);
    persist();
    triggerRerender();
  }

  /**
   * Remove all reciprocal items that were created by a given source row.
   * For merged items (non-reciprocal with reciprocal fields), strips
   * the reciprocal connection fields instead of deleting the whole item.
   */
  function clearReciprocalsFromSource(sourceRowId) {
    var pkgIds = Object.keys(_pending);
    for (var p = 0; p < pkgIds.length; p++) {
      var items = _pending[pkgIds[p]].items;
      for (var i = items.length - 1; i >= 0; i--) {
        var it = items[i];
        // Purely reciprocal item from this source → delete
        if (it.reciprocal && it.reciprocalSource === sourceRowId) {
          items.splice(i, 1);
          continue;
        }
        // Merged item with reciprocal fields from this source → strip those fields
        if (it.reciprocalSources && it.reciprocalSources[sourceRowId]) {
          var connKey = it.reciprocalSources[sourceRowId];
          delete it.requested[connKey];
          delete it.requested[connKey + 'Ids'];
          delete it.reciprocalSources[sourceRowId];
          if (!Object.keys(it.reciprocalSources).length) delete it.reciprocalSources;
          // Clean up locked IDs for this source
          if (it.reciprocalLockedIds && it.reciprocalLockedIds[connKey]) {
            delete it.reciprocalLockedIds[connKey];
            if (!Object.keys(it.reciprocalLockedIds).length) delete it.reciprocalLockedIds;
          }
          // If nothing left in requested, remove the item
          if (!Object.keys(it.requested).length) { items.splice(i, 1); }
        }
      }
      if (!items.length) delete _pending[pkgIds[p]];
    }
  }

  /**
   * Reciprocal connection logic for fields 2380 / 2381.
   *
   * These fields are reciprocal:
   *   field_2380 (Connected Devices) ↔ field_2381 (Connected To)
   *
   * When a record's 2380 changes, each affected record's 2381 must mirror:
   *   - Device ADDED to 2380   → add source to that device's 2381
   *   - Device REMOVED from 2380 → remove source from that device's 2381
   *
   * Same logic applies in reverse when 2381 changes:
   *   - Record ADDED to 2381   → add source to that record's 2380
   *   - Record REMOVED from 2381 → remove source from that record's 2380
   */
  function createReciprocalChanges(params, cell, requested) {
    if (!params.gridRows) return 0;

    var sourceId    = cell.id;
    var sourceLabel = params.displayLabel || params.productName || sourceId;
    var count       = 0;

    // Check both directions
    var pairs = [
      { changedKey: 'bidConnDevice', changedIds: 'bidConnDeviceIds',
        mirrorKey:  'bidConnTo',     mirrorIds:  'bidConnToIds' },
      { changedKey: 'bidConnTo',     changedIds: 'bidConnToIds',
        mirrorKey:  'bidConnDevice', mirrorIds:  'bidConnDeviceIds' },
    ];

    for (var pi = 0; pi < pairs.length; pi++) {
      var pair = pairs[pi];
      if (!requested[pair.changedIds]) continue;

      var origIds = cell[pair.changedIds] || [];
      var newIds  = requested[pair.changedIds];

      // Build lookup sets
      var origSet = {}, newSet = {};
      for (var oi = 0; oi < origIds.length; oi++) origSet[origIds[oi]] = true;
      for (var ni = 0; ni < newIds.length; ni++)  newSet[newIds[ni]]   = true;

      // IDs added → add source to their mirror field
      var added = [];
      for (var ai = 0; ai < newIds.length; ai++) {
        if (!origSet[newIds[ai]]) added.push(newIds[ai]);
      }

      // IDs removed → remove source from their mirror field
      var removed = [];
      for (var ri = 0; ri < origIds.length; ri++) {
        if (!newSet[origIds[ri]]) removed.push(origIds[ri]);
      }

      // Process additions
      for (var a = 0; a < added.length; a++) {
        count += applyReciprocal(params, cell, sourceId, sourceLabel, params.rowId,
          added[a], pair.mirrorKey, pair.mirrorIds, 'add');
      }

      // Process removals
      for (var r = 0; r < removed.length; r++) {
        count += applyReciprocal(params, cell, sourceId, sourceLabel, params.rowId,
          removed[r], pair.mirrorKey, pair.mirrorIds, 'remove');
      }
    }

    return count;
  }

  /**
   * Apply a single reciprocal change: add or remove sourceId from
   * targetRecordId's mirror connection field.
   */
  function applyReciprocal(params, cell, sourceId, sourceLabel, sourceRowId,
                           targetRecordId, mirrorKey, mirrorIds, action) {
    for (var ri = 0; ri < params.gridRows.length; ri++) {
      var row     = params.gridRows[ri];
      var tgtCell = row.cellsByPackage[params.pkgId];
      if (!tgtCell || tgtCell.id !== targetRecordId) continue;

      var curIds    = tgtCell[mirrorIds] || [];
      var curLabels = tgtCell[mirrorKey] ? String(tgtCell[mirrorKey]).split(', ') : [];
      var resultIds = [], resultLabels = [];

      if (action === 'add') {
        // Skip if already present
        var found = false;
        for (var ci = 0; ci < curIds.length; ci++) {
          if (curIds[ci] === sourceId) { found = true; break; }
        }
        if (found) return 0;
        resultIds    = curIds.concat([sourceId]);
        resultLabels = curLabels.concat([sourceLabel]);
      } else {
        // Remove sourceId
        var hadIt = false;
        for (var fi = 0; fi < curIds.length; fi++) {
          if (curIds[fi] === sourceId) { hadIt = true; continue; }
          resultIds.push(curIds[fi]);
          if (curLabels[fi]) resultLabels.push(curLabels[fi]);
        }
        if (!hadIt) return 0;
      }

      // Snapshot current values
      var current = {};
      for (var di = 0; di < FIELD_DEFS.length; di++) {
        var tdef = FIELD_DEFS[di];
        if (hasValue(tgtCell[tdef.key])) current[tdef.key] = tgtCell[tdef.key];
        if (tdef.idsKey && Array.isArray(tgtCell[tdef.idsKey]) && tgtCell[tdef.idsKey].length) {
          current[tdef.idsKey] = tgtCell[tdef.idsKey].slice();
        }
      }

      var reqObj = {};
      reqObj[mirrorKey]          = resultLabels.join(', ');
      reqObj[mirrorKey + 'Ids'] = resultIds;

      var verb = action === 'add' ? 'added to' : 'removed from';
      var tgtLabel = row.displayLabel || tgtCell.productName || targetRecordId;

      addReciprocalItem(params.pkgId, params.pkgName, params.sowId, params.sowName, {
        rowId:        row.id,
        bidRecordId:  tgtCell.id,
        displayLabel: row.displayLabel,
        productName:  tgtCell.productName,
        current:      current,
        requested:    reqObj,
        changeNotes:  'Reciprocal: ' + sourceLabel + ' ' + verb + ' ' + tgtLabel,
      }, mirrorKey, sourceRowId, sourceId);

      return 1;
    }
    return 0;
  }

  /**
   * When dismissing an addToBid item that was auto-created from a connection
   * field selection, update the source item's change request to remove
   * this item from its connection field (field_2380 / field_2381).
   */
  function removeAddToBidFromSource(pkgId, addItem) {
    var sourceRowId = addItem.reciprocalSource;
    var removedId   = addItem.rowId;   // the noBid row ID
    if (!sourceRowId || !_pending[pkgId]) return;

    var items = _pending[pkgId].items;
    for (var i = 0; i < items.length; i++) {
      var src = items[i];
      if (src.rowId !== sourceRowId) continue;
      if (!src.requested) break;

      // Check both connection fields for the removed ID
      var connPairs = [
        { key: 'bidConnDevice', idsKey: 'bidConnDeviceIds' },
        { key: 'bidConnTo',     idsKey: 'bidConnToIds' },
      ];
      for (var cp = 0; cp < connPairs.length; cp++) {
        var ids = src.requested[connPairs[cp].idsKey];
        if (!ids) continue;
        var idx = ids.indexOf(removedId);
        if (idx === -1) continue;

        // Remove from IDs and rebuild label
        ids.splice(idx, 1);
        var labels = src.requested[connPairs[cp].key]
          ? String(src.requested[connPairs[cp].key]).split(', ')
          : [];
        if (idx < labels.length) labels.splice(idx, 1);
        src.requested[connPairs[cp].key] = labels.join(', ');

        // If IDs are now empty, remove the field from requested
        if (!ids.length) {
          delete src.requested[connPairs[cp].idsKey];
          delete src.requested[connPairs[cp].key];
        }
      }

      // If nothing left in requested, remove the source item entirely
      if (!Object.keys(src.requested).length) {
        items.splice(i, 1);
        if (!items.length) delete _pending[pkgId];
      }
      break;
    }
    persist();
  }

  function removePendingItem(pkgId, rowId) {
    if (!_pending[pkgId]) return;
    var items = _pending[pkgId].items;
    for (var i = 0; i < items.length; i++) {
      if (items[i].rowId === rowId) { items.splice(i, 1); break; }
    }
    if (!items.length) delete _pending[pkgId];
    // Cascade: remove any reciprocals this item created
    clearReciprocalsFromSource(rowId);
    persist();
    triggerRerender();
  }

  function triggerRerender() {
    if (ns.rerender) ns.rerender();
  }

  function summarizeChanges(item) {
    var parts = [], r = item.requested, c = item.current;
    for (var i = 0; i < FIELD_DEFS.length; i++) {
      var d = FIELD_DEFS[i];
      if (!hasValue(r[d.key])) continue;
      if (isNoopField(d, c, r)) continue;
      var from = hasValue(c[d.key]) ? (d.currency ? fmtCurrency(c[d.key]) : String(c[d.key])) : '?';
      var to = d.currency ? fmtCurrency(r[d.key]) : String(r[d.key]);
      parts.push(d.label + ': ' + from + '\u2192' + to);
    }
    return parts.join(', ');
  }

  /** Build a styled card DOM element summarizing a pending change item. */
  function buildSummaryCard(item, pkgId, pkgName) {
    // Reinstate is a REVISE (re-link an existing bid record), so it uses the
    // neutral revise styling — NOT the green --add card. Only a true addToBid
    // (new record) gets --add.
    var cardClass = 'scw-bid-cr-card' + (item.removeFromBid ? ' scw-bid-cr-card--removal' : item.addToBid ? ' scw-bid-cr-card--add' : '');
    var card = el('div', cardClass);
    card.style.cursor = 'pointer';

    var headerLabel = item.removeFromBid ? 'Remove from Bid'
                    : item.reinstate     ? 'Reinstate to Bid'
                    : item.addToBid      ? 'Add to Bid'
                    : 'Pending Change';
    if (pkgName) headerLabel += ' \u2014 ' + pkgName;
    if (item.reciprocalSource) headerLabel += ' (auto)';
    var header = el('div', 'scw-bid-cr-card__header', headerLabel);

    // Dismiss button — hidden for reciprocal revise/remove items, but shown for addToBid
    var canDismiss = !item.reciprocalSource || item.addToBid;
    if (canDismiss) {
      var dismiss = el('button', 'scw-bid-cr-card__dismiss', '\u00d7');
      dismiss.title = 'Remove this change';
      dismiss.addEventListener('click', function (e) {
        e.stopPropagation();
        // If this is an addToBid item with a reciprocal source, also update the source's connection field
        if (item.addToBid && item.reciprocalSource) {
          removeAddToBidFromSource(pkgId, item);
        }
        removePendingItem(pkgId, item.rowId);
      });
      header.appendChild(dismiss);
    }
    card.appendChild(header);

    // Display label above change details
    if (item.displayLabel) {
      var labelEl = el('div', 'scw-bid-cr-card__item-label', item.displayLabel);
      card.appendChild(labelEl);
    }

    if (item.removeFromBid) {
      card.appendChild(el('div', 'scw-bid-cr-card__row', 'Requesting removal'));
      if (item.removeFromSow) {
        var rmSow = item.removeFromSowName || (_pending[pkgId] && _pending[pkgId].sowName) || '';
        card.appendChild(el('div', 'scw-bid-cr-card__row scw-bid-cr-card__row--sow',
          'Also leaves ' + (rmSow ? 'SOW ' + rmSow : 'this SOW') + ' when submitted'));
      }
      if (item.changeNotes) {
        card.appendChild(el('div', 'scw-bid-cr-card__notes', '\u201c' + item.changeNotes + '\u201d'));
      }
      return card;
    }

    var r = item.requested || {}, c = item.current || {};
    for (var i = 0; i < FIELD_DEFS.length; i++) {
      var d = FIELD_DEFS[i];
      if (!hasValue(r[d.key])) continue;
      if (isNoopField(d, c, r)) continue;

      // Connection fields: show each item on its own line (label-only)
      if (d.type === 'connection') {
        var row = el('div', 'scw-bid-cr-card__row');
        row.appendChild(el('span', 'scw-bid-cr-card__label', d.label + ':'));

        var fromItems = hasValue(c[d.key]) ? String(c[d.key]).split(/,\s*/) : [];
        var toItems   = String(r[d.key]).split(/,\s*/);

        // Strip product name — keep only the label portion (before " — ")
        function labelOnly(s) {
          var dash = s.indexOf(' \u2014 ');
          return dash !== -1 ? s.substring(0, dash).trim() : s.trim();
        }

        var fromList = el('div', 'scw-bid-cr-card__from');
        for (var fi = 0; fi < fromItems.length; fi++) {
          if (fi > 0) fromList.appendChild(document.createElement('br'));
          fromList.appendChild(document.createTextNode(labelOnly(fromItems[fi])));
        }
        if (!fromItems.length) fromList.textContent = '\u2014';

        var toList = el('div', 'scw-bid-cr-card__to');
        for (var ti = 0; ti < toItems.length; ti++) {
          if (ti > 0) toList.appendChild(document.createElement('br'));
          toList.appendChild(document.createTextNode(labelOnly(toItems[ti])));
        }

        row.appendChild(fromList);
        row.appendChild(el('span', 'scw-bid-cr-card__arrow', '\u2192'));
        row.appendChild(toList);
        card.appendChild(row);
        continue;
      }

      var row = el('div', 'scw-bid-cr-card__row');
      row.appendChild(el('span', 'scw-bid-cr-card__label', d.label + ':'));

      // Clean text values for display: strip any HTML markup (rich-text /
      // connection-value spans leak raw <span data-kn=\u2026> otherwise) and
      // hide a bare 24-hex record id (shows as garbage in the diff).
      function cleanVal(v) {
        var s = String(v == null ? '' : v).replace(/<[^>]*>/g, ' ')
          .replace(/\s+/g, ' ').trim();
        if (/^[0-9a-f]{24}$/i.test(s)) return '\u2014';
        return s;
      }
      var from = hasValue(c[d.key])
        ? (d.currency ? fmtCurrency(c[d.key]) : cleanVal(c[d.key]))
        : '\u2014';
      var to   = d.currency ? fmtCurrency(r[d.key]) : cleanVal(r[d.key]);

      row.appendChild(el('span', 'scw-bid-cr-card__from', from));
      row.appendChild(el('span', 'scw-bid-cr-card__arrow', '\u2192'));
      row.appendChild(el('span', 'scw-bid-cr-card__to', to));
      card.appendChild(row);
    }

    // Fallback: render revisionFields from sales revision data
    // (when FIELD_DEFS keys don't match the sales CR field keys)
    if (item.revisionFields && item.revisionFields.length) {
      var hadFieldDefs = false;
      for (var rfi = 0; rfi < FIELD_DEFS.length; rfi++) {
        if (hasValue(r[FIELD_DEFS[rfi].key])) { hadFieldDefs = true; break; }
      }
      if (!hadFieldDefs) {
        for (var rf = 0; rf < item.revisionFields.length; rf++) {
          var rvf = item.revisionFields[rf];
          var rvRow = el('div', 'scw-bid-cr-card__row');
          rvRow.appendChild(el('span', 'scw-bid-cr-card__label', rvf.label + ':'));
          if (rvf.from != null) {
            rvRow.appendChild(el('span', 'scw-bid-cr-card__from', String(rvf.from)));
            rvRow.appendChild(el('span', 'scw-bid-cr-card__arrow', '\u2192'));
          }
          rvRow.appendChild(el('span', 'scw-bid-cr-card__to', String(rvf.to)));
          card.appendChild(rvRow);
        }
      }
    }

    if (item.changeNotes) {
      var notes = el('div', 'scw-bid-cr-card__notes', '\u201c' + item.changeNotes + '\u201d');
      card.appendChild(notes);
    }

    return card;
  }

  // ── Submit ─────────────────────────────────────────────

  /** Escape HTML entities for safe embedding. */
  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /** Format a number as currency ($1,234.56). */
  function fmtCurrencyHtml(v) {
    if (v == null || v === 0) return '$0.00';
    return '$' + Number(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /**
   * Classify a pending item into a human-readable action type.
   */
  function itemActionType(item) {
    if (item.removeFromBid) return 'remove';
    if (item.reinstate)     return 'reinstate';
    if (item.addToBid)      return 'add';
    return 'revise';
  }

  /**
   * Build a flat array of field-level changes for one pending item.
   * Each entry: { field, label, from, to }
   * Connection fields also include fromIds / toIds arrays.
   */
  function buildItemFields(item) {
    var fields = [];
    var r = item.requested || {};
    var c = item.current   || {};

    for (var i = 0; i < FIELD_DEFS.length; i++) {
      var d = FIELD_DEFS[i];
      if (!hasValue(r[d.key])) continue;
      if (isNoopField(d, c, r)) continue;

      var fromVal = hasValue(c[d.key]) ? c[d.key] : null;
      var toVal   = r[d.key];
      var entry   = {
        field: d.key,
        label: d.label,
        from:  fromVal,
        to:    toVal,
      };

      // Connection fields: include ID arrays + add/change classification
      if (d.type === 'connection' && d.idsKey) {
        if (c[d.idsKey])              entry.fromIds   = c[d.idsKey];
        if (r[d.idsKey])              entry.toIds     = r[d.idsKey];
        if (r[d.key + 'AddIds'])      entry.addIds    = r[d.key + 'AddIds'];
        if (r[d.key + 'ChangeIds'])   entry.changeIds = r[d.key + 'ChangeIds'];
      }

      fields.push(entry);
    }
    return fields;
  }

  /**
   * Build the JSON payload for a change request submission.
   *
   * Shape:
   *   {
   *     actionType:  'change_request',
   *     timestamp:   ISO string,
   *     packageId:   Knack record ID,
   *     packageName: 'BD-1',
   *     sowId:       Knack record ID,
   *     sowName:     'SOW Name',
   *     items: [
   *       {
   *         action:       'revise' | 'remove' | 'add',
   *         rowId:        Knack record ID or pseudo-ID,
   *         bidRecordId:  Knack record ID or null (add),
   *         sowItemId:    Knack record ID (related SOW line item),
   *         displayLabel: 'E-003',
   *         productName:  'Cat 6 Drop',
   *         changeNotes:  'free text',
   *         changes: { qty: 4, rate: 150, bidConnDeviceIds: ['id1','id2'] },
   *         fields: [
   *           { field: 'qty', label: 'Qty', from: 2, to: 4,
   *             fromIds: [...], toIds: [...] (connection fields only) },
   *           ...
   *         ]
   *       }
   *     ]
   *   }
   */
  /**
   * Build a self-contained HTML card for a single change-request item.
   * Designed to be stored in a Knack rich-text field on the bid change
   * record so it can render inside view_3505 without custom JS.
   */
  function buildItemHtml(item, fieldList) {
    var action = itemActionType(item);
    var palette = action === 'add'       ? { color: '#16a34a', bg: '#f0fdf4', border: '#16a34a33', badge: '#dcfce7', badgeText: '#166534', label: 'ADD' }
                : action === 'reinstate' ? { color: '#16a34a', bg: '#f0fdf4', border: '#16a34a33', badge: '#dcfce7', badgeText: '#166534', label: 'REINSTATE' }
                : action === 'remove'    ? { color: '#dc2626', bg: '#fef2f2', border: '#dc262633', badge: '#fee2e2', badgeText: '#991b1b', label: 'REMOVE' }
                :                          { color: '#3b82f6', bg: '#eff6ff', border: '#3b82f633', badge: '#dbeafe', badgeText: '#1e40af', label: 'REVISE' };

    // When the field list already shows an explicit Product change
    // (from→to), suppress the trailing "— productName" suffix in the
    // header — otherwise the header reads
    //   REVISE SCW 16 Port… (loc) — SCW 24 Port…
    // and the em-dash is ambiguous (new product? subtitle?). With the
    // suffix suppressed, the table row "Product: 16 Port → 24 Port"
    // carries the change information unambiguously.
    var productChange = false;
    if (fieldList && fieldList.length) {
      for (var pci = 0; pci < fieldList.length; pci++) {
        if (fieldList[pci].field === 'productName' && fieldList[pci].from != null
            && String(fieldList[pci].from).trim() !== String(fieldList[pci].to).trim()) {
          productChange = true;
          break;
        }
      }
    }

    var h = [];
    h.push('<div style="font-family:system-ui,-apple-system,sans-serif;font-size:13px;color:#1e293b;max-width:600px;">');
    h.push('<div style="background:' + palette.bg + ';border:1px solid ' + palette.border + ';border-radius:6px;padding:10px 14px;">');

    // Badge + item header
    h.push('<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">');
    h.push('<span style="display:inline-block;padding:1px 6px;border-radius:3px;background:' + palette.badge + ';color:' + palette.badgeText + ';font-size:10px;font-weight:700;letter-spacing:0.5px;">' + palette.label + '</span>');
    h.push('<span style="font-weight:600;font-size:13px;">' + escHtml(item.displayLabel || item.productName || 'Item') + '</span>');
    if (!productChange && item.productName && item.displayLabel && item.productName !== item.displayLabel) {
      h.push('<span style="color:#64748b;font-size:12px;">&mdash; ' + escHtml(item.productName) + '</span>');
    }
    h.push('</div>');
    if (action === 'remove' && item.removeFromSow) {
      h.push('<div style="font-size:12px;color:#991b1b;font-weight:600;margin-bottom:4px;">Also removed from ' +
        (item.removeFromSowName ? 'SOW ' + escHtml(item.removeFromSowName) : 'the SOW') +
        ' when this request was submitted.</div>');
    }

    var renderedTable = false;
    if (action !== 'remove' && fieldList && fieldList.length) {
      // Revise or Add — field changes table.
      // Move a Product change to the top so the biggest swap is the
      // first thing readers see.
      var sortedFields = fieldList.slice().sort(function (a, b) {
        if (a.field === 'productName' && b.field !== 'productName') return -1;
        if (b.field === 'productName' && a.field !== 'productName') return 1;
        return 0;
      });
      h.push('<table style="width:100%;border-collapse:collapse;font-size:12px;">');
      for (var fi = 0; fi < sortedFields.length; fi++) {
        var f = sortedFields[fi];
        var isCurrency = false;
        var isConn = false;
        for (var fd = 0; fd < FIELD_DEFS.length; fd++) {
          if (FIELD_DEFS[fd].key === f.field) {
            if (FIELD_DEFS[fd].currency) isCurrency = true;
            if (FIELD_DEFS[fd].type === 'connection') isConn = true;
            break;
          }
        }
        var isProductRow = (f.field === 'productName');
        var fromStr = f.from != null ? escHtml(isCurrency ? fmtCurrencyHtml(f.from) : String(f.from)) : '&mdash;';
        var toStr   = escHtml(isCurrency ? fmtCurrencyHtml(f.to) : String(f.to));
        // Connection fields: use line breaks instead of commas for device lists
        if (isConn) {
          fromStr = fromStr.replace(/,\s*/g, '<br>');
          toStr   = toStr.replace(/,\s*/g, '<br>');
        }

        // Emphasize the product-change row so it pops out of the table.
        var rowSize = isProductRow ? '13px' : '12px';
        var labelWeight = isProductRow ? '700' : '500';
        var toWeight = isProductRow ? '700' : '600';

        h.push('<tr>');
        h.push('<td style="padding:3px 8px 3px 0;color:#475569;white-space:nowrap;font-weight:' + labelWeight + ';font-size:' + rowSize + ';">' + escHtml(f.label) + '</td>');
        if (action === 'revise') {
          h.push('<td style="padding:3px 8px;color:#94a3b8;text-decoration:line-through;font-size:' + rowSize + ';">' + fromStr + '</td>');
          h.push('<td style="padding:3px 0;color:#94a3b8;font-size:' + rowSize + ';">&rarr;</td>');
        }
        h.push('<td style="padding:3px 8px;font-weight:' + toWeight + ';color:' + palette.color + ';font-size:' + rowSize + ';">' + toStr + '</td>');
        h.push('</tr>');
      }
      h.push('</table>');
      renderedTable = true;
    }

    // The change note must ALWAYS render — removes have no field table,
    // and reinstates / note-only revisions have an EMPTY field list; the
    // old structure only emitted the note inside those branches, so every
    // other item shape silently dropped it.
    if (item.changeNotes) {
      h.push(renderedTable
        ? '<div style="font-size:12px;color:#64748b;font-style:italic;margin-top:6px;border-top:1px solid ' + palette.border + ';padding-top:4px;">&ldquo;' + escHtml(item.changeNotes) + '&rdquo;</div>'
        : '<div style="font-size:12px;color:#64748b;font-style:italic;">&ldquo;' + escHtml(item.changeNotes) + '&rdquo;</div>');
    }

    h.push('</div>');
    h.push('</div>');
    return h.join('');
  }

  /** Build a plain-text version of one item (ClickUp-safe). */
  function buildItemPlainText(item, fieldList) {
    var action = itemActionType(item);
    var label  = (action === 'add' ? 'ADD' : action === 'reinstate' ? 'REINSTATE' : action === 'remove' ? 'REMOVE' : 'REVISE');
    var displayName = item.displayLabel || item.productName || 'Item';

    // Mirror buildItemHtml: if an explicit Product change is in the
    // field list, skip the trailing "(productName)" suffix so the
    // header isn't misread as "old — new".
    var ptHasProductChange = false;
    if (fieldList && fieldList.length) {
      for (var ppi = 0; ppi < fieldList.length; ppi++) {
        if (fieldList[ppi].field === 'productName' && fieldList[ppi].from != null
            && String(fieldList[ppi].from).trim() !== String(fieldList[ppi].to).trim()) {
          ptHasProductChange = true;
          break;
        }
      }
    }

    var lines = [];
    var header = label + ' — ' + displayName;
    if (!ptHasProductChange && item.productName && item.displayLabel && item.productName !== item.displayLabel) {
      header += ' (' + item.productName + ')';
    }
    lines.push(header);

    if (action !== 'remove' && fieldList && fieldList.length) {
      for (var fi = 0; fi < fieldList.length; fi++) {
        var f = fieldList[fi];
        var isCurrency = false;
        for (var fd = 0; fd < FIELD_DEFS.length; fd++) {
          if (FIELD_DEFS[fd].key === f.field && FIELD_DEFS[fd].currency) { isCurrency = true; break; }
        }
        var fromStr = f.from != null ? (isCurrency ? fmtCurrencyHtml(f.from) : String(f.from)) : '—';
        var toStr   = isCurrency ? fmtCurrencyHtml(f.to) : String(f.to);
        if (action === 'revise') {
          lines.push('  ' + f.label + ': ' + fromStr + ' → ' + toStr);
        } else {
          lines.push('  ' + f.label + ': ' + toStr);
        }
      }
    }

    // The change note must ALWAYS make it into the plain text — removes
    // have no field lines, and reinstates / note-only revisions have an
    // EMPTY field list; the old structure only emitted the note inside
    // those branches, so it never reached ClickUp for other item shapes.
    if (item.changeNotes) lines.push('  "' + item.changeNotes + '"');
    else if (action === 'remove') lines.push('  Requesting removal');
    if (action === 'remove' && item.removeFromSow) {
      lines.push('  Also removed from ' + (item.removeFromSowName ? 'SOW ' + item.removeFromSowName : 'the SOW') +
        ' when this request was submitted');
    }

    return lines.join('\n');
  }

  function buildSubmitPayload(pkgId) {
    var pkg = _pending[pkgId];
    if (!pkg) return null;

    // Build lookup: bid cell ID → row ID (survey item ID from view_3680)
    // and set of known SOW item IDs (noBid items from view_3921)
    var cellToRow = {};   // bidRecordId → rowId
    var sowIdSet  = {};   // rowId for ADD/noBid items
    for (var pi = 0; pi < pkg.items.length; pi++) {
      var _it = pkg.items[pi];
      if (_it.bidRecordId && _it.rowId) {
        cellToRow[_it.bidRecordId] = _it.rowId;
      }
      if (_it.addToBid || itemActionType(_it) === 'add') {
        sowIdSet[_it.rowId] = true;
      }
    }

    var items = [];
    for (var i = 0; i < pkg.items.length; i++) {
      var it = pkg.items[i];
      var fieldList = buildItemFields(it);

      // Base item — IDs, labels, notes
      var entry = {
        action:       itemActionType(it),
        rowId:        it.rowId,
        bidRecordId:  it.bidRecordId || null,
        sowItemId:    liveSowItemId(it.sowItemId || ''),
        // Carry the bid package per-item so it survives into the stored change
        // JSON. The acceptance flow (worksheet-v2/change-requests.js) reads it
        // back so Make knows which package to re-link a reinstated bid record
        // onto — the top-level payload.packageId isn't stored per revision row.
        packageId:    pkgId,
        packageName:  pkg.pkgName || '',
        displayLabel: it.displayLabel || '',
        productName:  it.productName || '',
        changeNotes:  it.changeNotes || '',
      };

      if (it.sowItemId && !entry.sowItemId) {
        entry.sowItemGone = it.sowItemId;
        try { console.warn('[BidReview CR] ' + (it.displayLabel || it.rowId) +
          ': SOW line ' + it.sowItemId + ' is no longer on the project; the revision line is sent without it'); } catch (e) {}
      }
      if (it.salesRevisionId) entry.salesRevisionId = it.salesRevisionId;
      if (it.salesRevisionRequestId) entry.salesRevisionRequestId = it.salesRevisionRequestId;

      // Reinstate marker — re-link the EXISTING bid record onto this package
      // (NOT a new add). bidRecordId is the view_3680 record Make re-links;
      // action is 'reinstate' (via itemActionType). This is what lets the Make
      // scenario branch reinstate vs. add vs. revise.
      if (it.reinstate) entry.reinstate = true;
      // The SOW half of a removal is done by this page on submit (see "Remove
      // from the SOW on submit"); the flag rides along so the stored change
      // JSON / ClickUp show it. Make does not act on it.
      if (it.removeFromBid) entry.removeFromSow = !!it.removeFromSow;

      // Proposal bucket + sort order
      entry.proposalBucket   = it.proposalBucket || '';
      entry.proposalBucketId = it.proposalBucketId || '';
      entry.sortOrder = it.sortOrder != null ? it.sortOrder : 0;
      if (it.sowMapConn)       entry.sowMapConn        = it.sowMapConn;

      // 1. CR requested values (what the change request asks for)
      var r = it.requested || {};
      entry.requested = {};
      for (var fi = 0; fi < FIELD_DEFS.length; fi++) {
        var d = FIELD_DEFS[fi];
        if (hasValue(r[d.key])) {
          entry.requested[d.key] = r[d.key];
          entry[d.key] = r[d.key];
        }
        if (d.type === 'connection' && d.idsKey) {
          if (r[d.idsKey]) {
            entry.requested[d.idsKey] = r[d.idsKey];
            entry[d.idsKey] = r[d.idsKey];
          }
          if (r[d.key + 'AddIds'])    entry[d.key + 'AddIds']    = r[d.key + 'AddIds'];
          if (r[d.key + 'ChangeIds']) entry[d.key + 'ChangeIds'] = r[d.key + 'ChangeIds'];
        }
      }

      // 2. Current survey/bid record values (from the grid cell)
      var cell = (ns.lookupCell && ns.lookupCell(it.rowId, pkgId)) || {};
      entry.surveyRecord = {};
      for (var si = 0; si < FIELD_DEFS.length; si++) {
        var sd = FIELD_DEFS[si];
        if (hasValue(cell[sd.key])) entry.surveyRecord[sd.key] = cell[sd.key];
        if (sd.type === 'connection' && sd.idsKey && cell[sd.idsKey]) {
          entry.surveyRecord[sd.idsKey] = cell[sd.idsKey];
        }
      }

      // Drop designator identity — Make needs the prefix CONNECTION ID
      // (field_2361 on the bid record) and the drop number (field_2362),
      // not just the computed display label, to write designator changes.
      // Sourced from the bid cell, so present on revise/remove/reinstate
      // items (adds have no bid record yet — Make assigns on creation).
      if (hasValue(cell.dropPrefix)) entry.dropPrefixId = cell.dropPrefix;
      if (hasValue(cell.dropNumber)) entry.dropNumber   = cell.dropNumber;

      // 3. For ADD items: SOW record values (what the SOW line item has)
      if (itemActionType(it) === 'add') {
        var c = it.current || {};
        entry.sowRecord = {};
        for (var oi = 0; oi < FIELD_DEFS.length; oi++) {
          var od = FIELD_DEFS[oi];
          if (hasValue(c[od.key])) entry.sowRecord[od.key] = c[od.key];
          if (od.type === 'connection' && od.idsKey && c[od.idsKey]) {
            entry.sowRecord[od.idsKey] = c[od.idsKey];
          }
        }
      }

      // Backwards compat: flatten requested over survey fallback onto entry
      for (var bfi = 0; bfi < FIELD_DEFS.length; bfi++) {
        var bd = FIELD_DEFS[bfi];
        if (!hasValue(entry[bd.key]) && hasValue(cell[bd.key])) {
          entry[bd.key] = cell[bd.key];
        }
        if (bd.type === 'connection' && bd.idsKey && !entry[bd.idsKey] && cell[bd.idsKey]) {
          entry[bd.idsKey] = cell[bd.idsKey];
        }
      }

      // Classify connection IDs into survey (view_3680) vs SOW (view_3921)
      // Survey items use bid cell IDs → translate to row IDs via cellToRow
      // SOW items already use their own record IDs
      function classifyConnIds(allIds, addIds) {
        var survey = [], sow = [];
        var addSet = {};
        for (var a = 0; a < addIds.length; a++) addSet[addIds[a]] = true;
        for (var j = 0; j < allIds.length; j++) {
          var cid = allIds[j];
          if (addSet[cid] || sowIdSet[cid]) {
            // SOW/noBid item (view_3921) — ID is already the SOW item ID
            sow.push(cid);
          } else {
            // Survey item (view_3680) — translate bid cell ID to row ID
            survey.push(cellToRow[cid] || cid);
          }
        }
        return { survey: survey, sow: sow };
      }

      var cdClass = classifyConnIds(r.bidConnDeviceIds || [], r.bidConnDeviceAddIds || []);
      entry.ConnDevices_surveyitem = cdClass.survey;
      entry.ConnDevices_sowitem    = cdClass.sow;

      var ctClass = classifyConnIds(r.bidConnToIds || [], r.bidConnToAddIds || []);
      entry.ConnTO_surveyitem = ctClass.survey;
      entry.ConnTO_sowitem    = ctClass.sow;

      // Detailed from→to diffs
      entry.fields = fieldList;

      // Per-item JSON snapshot (stringified before HTML/plainText are added)
      entry.json = JSON.stringify(entry);

      // Per-item HTML card for display in view_3505 + plain-text for ClickUp
      entry.html      = buildItemHtml(it, fieldList);
      entry.plainText = buildItemPlainText(it, fieldList);

      items.push(entry);
    }

    // Group items: by salesRevisionRequestId, or into newItems
    var revGroups = {};
    var newItems = [];
    for (var gi = 0; gi < items.length; gi++) {
      var gItem = items[gi];
      var revReqId = gItem.salesRevisionRequestId;
      if (revReqId) {
        if (!revGroups[revReqId]) revGroups[revReqId] = [];
        revGroups[revReqId].push(gItem);
      } else {
        newItems.push(gItem);
      }
    }
    var revisionGroups = [];
    var revReqIds = Object.keys(revGroups);
    for (var rgi = 0; rgi < revReqIds.length; rgi++) {
      var grpItems = revGroups[revReqIds[rgi]];
      revisionGroups.push({
        revisionRequestId: revReqIds[rgi],
        items: grpItems,
        json: JSON.stringify(grpItems),
        html: buildGroupHtml(grpItems, pkg.pkgName, pkg.sowName),
      });
    }

    return {
      actionType:     'change_request',
      timestamp:      new Date().toISOString(),
      packageId:      pkgId,
      packageName:    pkg.pkgName,
      surveyId:       pkg.surveyId || '',
      // The synthetic "no matching SOW" grid id is not a record: send no SOW.
      sowId:          pkg.sowId === '__no_sow__' ? '' : pkg.sowId,
      sowName:        pkg.sowId === '__no_sow__' ? '' : (pkg.sowName || ''),
      user:           getUser(),
      revisionGroups: revisionGroups,
      newItems:       newItems,
      newItemsJson:   JSON.stringify(newItems),
      newItemsHtml:   newItems.length ? buildGroupHtml(newItems, pkg.pkgName, pkg.sowName) : '',
      items:          items,
    };
  }

  function buildGroupHtml(groupItems, pkgName, sowName) {
    var groups = { revise: [], add: [], reinstate: [], remove: [] };
    for (var i = 0; i < groupItems.length; i++) {
      var act = groupItems[i].action || 'revise';
      if (groups[act]) groups[act].push(groupItems[i]);
    }

    var sectionOrder = [
      { key: 'revise',    title: 'Revisions',         color: '#3b82f6', bg: '#eff6ff', icon: '\u270E' },
      { key: 'add',       title: 'Items to Add',       color: '#16a34a', bg: '#f0fdf4', icon: '+' },
      { key: 'reinstate', title: 'Items to Reinstate', color: '#16a34a', bg: '#f0fdf4', icon: '\u21BA' },
      { key: 'remove',    title: 'Items to Remove',    color: '#dc2626', bg: '#fef2f2', icon: '\u2212' },
    ];

    var h = [];
    h.push('<div style="font-family:system-ui,-apple-system,sans-serif;font-size:13px;color:#1e293b;max-width:720px;">');

    for (var si = 0; si < sectionOrder.length; si++) {
      var sec = sectionOrder[si];
      var arr = groups[sec.key];
      if (!arr || !arr.length) continue;

      h.push('<div style="margin-bottom:12px;">');
      h.push('<div style="font-size:13px;font-weight:700;color:' + sec.color + ';margin-bottom:6px;">');
      h.push(sec.icon + ' ' + escHtml(sec.title) + ' (' + arr.length + ')');
      h.push('</div>');

      for (var j = 0; j < arr.length; j++) {
        var it = arr[j];
        // Use the per-item HTML if available
        if (it.html) {
          h.push(it.html);
          h.push('<div style="height:4px;"></div>');
        } else {
          var label = it.displayLabel || it.productName || 'Item';
          h.push('<div style="background:' + sec.bg + ';border:1px solid ' + sec.color + '33;border-radius:6px;padding:8px 12px;margin-bottom:4px;">');
          h.push('<div style="font-weight:600;font-size:13px;">' + escHtml(label) + '</div>');
          h.push('</div>');
        }
      }
      h.push('</div>');
    }

    h.push('</div>');
    return h.join('');
  }

  /** Safe read of Knack's logged-in user attributes. */
  function getUser() {
    try {
      var u = typeof Knack !== 'undefined' && Knack.getUserAttributes
        ? Knack.getUserAttributes()
        : null;
      if (!u || typeof u !== 'object') return null;
      return {
        id:    u.id || '',
        name:  u.name || '',
        email: u.email || '',
      };
    } catch (e) {
      return null;
    }
  }

  /**
   * Build a self-contained HTML document for the change request.
   * Designed to be stored in a Knack rich-text field and displayed
   * on a revision request detail page.
   */
  function buildSubmitHtml(pkgId) {
    var pkg = _pending[pkgId];
    if (!pkg) return '';

    var h = [];
    // Inline styles — the HTML will render inside Knack's page so we
    // can't rely on external CSS.
    h.push('<div style="font-family:system-ui,-apple-system,sans-serif;font-size:13px;color:#1e293b;max-width:720px;">');

    // Header
    h.push('<div style="border-bottom:2px solid #3b82f6;padding-bottom:8px;margin-bottom:16px;">');
    h.push('<div style="font-size:18px;font-weight:700;color:#0f172a;">Change Request</div>');
    h.push('<div style="font-size:13px;color:#64748b;margin-top:2px;">');
    h.push(escHtml(pkg.pkgName));
    if (pkg.sowName) h.push(' &mdash; ' + escHtml(pkg.sowName));
    h.push('</div>');
    h.push('</div>');

    // Group items by action type for readability
    var groups = { revise: [], add: [], reinstate: [], remove: [] };
    for (var i = 0; i < pkg.items.length; i++) {
      var it = pkg.items[i];
      (groups[itemActionType(it)] || groups.revise).push(it);
    }

    var sectionOrder = [
      { key: 'revise', title: 'Revisions',        color: '#3b82f6', bg: '#eff6ff', icon: '\u270E' },
      { key: 'add',    title: 'Items to Add',      color: '#16a34a', bg: '#f0fdf4', icon: '+' },
      { key: 'reinstate', title: 'Items to Reinstate', color: '#0891b2', bg: '#ecfeff', icon: '\u21BA' },
      { key: 'remove', title: 'Items to Remove',   color: '#dc2626', bg: '#fef2f2', icon: '\u2212' },
    ];

    for (var si = 0; si < sectionOrder.length; si++) {
      var sec = sectionOrder[si];
      var arr = groups[sec.key];
      if (!arr || !arr.length) continue;

      h.push('<div style="margin-bottom:20px;">');
      h.push('<div style="font-size:14px;font-weight:700;color:' + sec.color + ';margin-bottom:8px;">');
      h.push(sec.icon + ' ' + escHtml(sec.title) + ' (' + arr.length + ')');
      h.push('</div>');

      for (var j = 0; j < arr.length; j++) {
        var item = arr[j];
        var label = item.displayLabel || item.productName || 'Item';

        h.push('<div style="background:' + sec.bg + ';border:1px solid ' + sec.color + '33;border-radius:6px;padding:10px 14px;margin-bottom:8px;">');

        // Item header
        h.push('<div style="font-weight:600;font-size:13px;margin-bottom:4px;">');
        h.push(escHtml(label));
        if (item.productName && item.displayLabel && item.productName !== item.displayLabel) {
          h.push(' <span style="font-weight:400;color:#64748b;">&mdash; ' + escHtml(item.productName) + '</span>');
        }
        h.push('</div>');

        if (sec.key === 'remove') {
          // Removal — just show the item name and optional notes
          if (item.changeNotes) {
            h.push('<div style="font-size:12px;color:#64748b;font-style:italic;margin-top:4px;">');
            h.push('&ldquo;' + escHtml(item.changeNotes) + '&rdquo;');
            h.push('</div>');
          }
          // The SOW half of the removal (done by this page on submit).
          if (item.removeFromSow) {
            h.push('<div style="font-size:12px;color:#991b1b;font-weight:600;margin-top:4px;">Also removed from ' +
              (item.removeFromSowName ? 'SOW ' + escHtml(item.removeFromSowName) : 'the SOW') +
              ' when this request was submitted.</div>');
          }
        } else {
          // Revise or Add — show field changes in a compact table
          var fields = buildItemFields(item);
          if (fields.length) {
            h.push('<table style="width:100%;border-collapse:collapse;font-size:12px;margin-top:4px;">');
            h.push('<tr style="border-bottom:1px solid ' + sec.color + '22;">');
            h.push('<th style="text-align:left;padding:3px 8px 3px 0;color:#64748b;font-weight:600;">Field</th>');
            if (sec.key === 'revise') {
              h.push('<th style="text-align:left;padding:3px 8px;color:#64748b;font-weight:600;">Current</th>');
            }
            h.push('<th style="text-align:left;padding:3px 8px;color:#64748b;font-weight:600;">');
            h.push(sec.key === 'revise' ? 'Requested' : 'Value');
            h.push('</th>');
            h.push('</tr>');

            for (var fi = 0; fi < fields.length; fi++) {
              var f = fields[fi];
              var fromStr = f.from != null ? escHtml(String(f.from)) : '&mdash;';
              var toStr   = escHtml(String(f.to));
              // Currency formatting
              var isCurrency = false;
              var isConn2 = false;
              for (var fd = 0; fd < FIELD_DEFS.length; fd++) {
                if (FIELD_DEFS[fd].key === f.field) {
                  if (FIELD_DEFS[fd].currency) isCurrency = true;
                  if (FIELD_DEFS[fd].type === 'connection') isConn2 = true;
                  break;
                }
              }
              if (isCurrency) {
                fromStr = f.from != null ? escHtml(fmtCurrencyHtml(f.from)) : '&mdash;';
                toStr   = escHtml(fmtCurrencyHtml(f.to));
              }
              // Connection fields: use line breaks instead of commas for device lists
              if (isConn2) {
                fromStr = fromStr.replace(/,\s*/g, '<br>');
                toStr   = toStr.replace(/,\s*/g, '<br>');
              }

              h.push('<tr>');
              h.push('<td style="padding:3px 8px 3px 0;color:#475569;white-space:nowrap;">' + escHtml(f.label) + '</td>');
              if (sec.key === 'revise') {
                h.push('<td style="padding:3px 8px;color:#94a3b8;">' + fromStr + '</td>');
              }
              h.push('<td style="padding:3px 8px;font-weight:600;color:' + sec.color + ';">' + toStr + '</td>');
              h.push('</tr>');
            }
            h.push('</table>');
          }

          if (item.changeNotes) {
            h.push('<div style="font-size:12px;color:#64748b;font-style:italic;margin-top:6px;">');
            h.push('&ldquo;' + escHtml(item.changeNotes) + '&rdquo;');
            h.push('</div>');
          }
        }

        h.push('</div>');  // card
      }

      h.push('</div>');  // section
    }

    // Footer
    h.push('<div style="font-size:11px;color:#94a3b8;border-top:1px solid #e2e8f0;padding-top:8px;margin-top:12px;">');
    h.push('Generated ' + new Date().toLocaleString());
    h.push('</div>');

    h.push('</div>');
    return h.join('');
  }

  /** Build a plain-text ClickUp-safe version of the whole change request. */
  function buildSubmitPlainText(pkgId) {
    var pkg = _pending[pkgId];
    if (!pkg) return '';

    var lines = [];
    lines.push('CHANGE REQUEST');
    lines.push(pkg.pkgName + (pkg.sowName ? ' — ' + pkg.sowName : ''));
    lines.push(pkg.items.length + ' item(s) — ' + new Date().toLocaleString());
    lines.push('────────────────────');
    lines.push('');

    var groups = { revise: [], add: [], reinstate: [], remove: [] };
    for (var i = 0; i < pkg.items.length; i++) {
      var it = pkg.items[i];
      var at = itemActionType(it);
      if (groups[at]) groups[at].push(it);
    }

    var sections = [
      { key: 'revise',    title: 'REVISIONS' },
      { key: 'add',       title: 'ITEMS TO ADD' },
      { key: 'reinstate', title: 'ITEMS TO REINSTATE' },
      { key: 'remove',    title: 'ITEMS TO REMOVE' },
    ];

    for (var si = 0; si < sections.length; si++) {
      var sec = sections[si];
      var arr = groups[sec.key];
      if (!arr || !arr.length) continue;
      lines.push(sec.title + ' (' + arr.length + ')');
      for (var j = 0; j < arr.length; j++) {
        lines.push(buildItemPlainText(arr[j], buildItemFields(arr[j])));
        lines.push('');
      }
    }

    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function submitChangeRequest(pkgId, opts) {
    var pkg = _pending[pkgId];
    if (!pkg || !pkg.items.length) return;
    // Silent mode skips the confirm dialog — used by automated paths
    // (e.g. sales-revision-column's Forward action, which has already
    // collected an explicit user confirmation through its own note
    // prompt and a click on a specific package choice).
    var silent = !!(opts && opts.silent);
    if (!silent && !window.confirm('Submit change request for ' + pkg.pkgName + '?\n\n' +
      pkg.items.length + ' item(s) will be sent.')) return;

    var payload = buildSubmitPayload(pkgId);
    // The HTML/plain-text summaries are decorative — the structured items[]
    // payload is what Make consumes. NEVER let a summary-builder exception
    // block the webhook POST (a missing action key here once silently killed
    // submit for reinstate CRs). Build them defensively.
    try { payload.html = buildSubmitHtml(pkgId); }
    catch (e1) { console.error('[BidReview CR] buildSubmitHtml failed — sending without html', e1); payload.html = ''; }
    try { payload.plainText = buildSubmitPlainText(pkgId); }
    catch (e2) { console.error('[BidReview CR] buildSubmitPlainText failed — sending without plainText', e2); payload.plainText = ''; }
    var html = payload.html;

    if (CFG.debug) {
      SCW.debug('[BidReview CR] Submitting:', payload);
      SCW.debug('[BidReview CR] HTML preview:', html.substring(0, 500) + '...');
    }

    // Removals whose "Also remove from SOW" box was ticked: this page unlinks
    // their SOW line items the moment the webhook accepts the request (see
    // "Remove from the SOW on submit"). Captured BEFORE the POST — the pending
    // package is deleted on success. Grouped by the SOW EACH REMOVAL NAMES
    // (`removeFromSowId`, stamped by the Remove modal / the bulk modal from the
    // grid the user acted in) — the package's own sowId is only the fallback
    // for items queued before that stamp existed: a pending package is keyed by
    // the bid alone, so one opened from the Original's tab used to send a
    // removal ticked on the Alternate's tab to the Original (2026-10-29).
    var unlinkGroups = planSowUnlinks(pkg);

    var deferred = $.Deferred();

    function onSent(resp) {
      // The SOW half starts FIRST and on its own: nothing the housekeeping
      // below does (draft persistence, the v1 rerender + rehydrate, the toast)
      // may skip it by throwing.
      try { startSowUnlinks(unlinkGroups, refreshBoth); }
      catch (eU) { console.error('[BidReview CR] remove from SOW did not start', eU); }
      try { delete _pending[pkgId]; persist(); }
      catch (eP) { console.error('[BidReview CR] draft housekeeping after submit failed', eP); }
      try { triggerRerender(); }
      catch (eR) { console.error('[BidReview CR] rerender after submit failed', eR); }
      try { ns.renderToast('Change request submitted for ' + pkg.pkgName, 'success'); }
      catch (eT) { /* toast is decorative */ }
      deferred.resolve(resp);
    }

    SCW.knackAjax({
      url:  CFG.changeRequestWebhook,
      type: 'POST',
      data: JSON.stringify(payload),
      success: function (resp) {
        if (CFG.debug) SCW.debug('[BidReview CR] Submit success:', resp);
        onSent(resp);
      },
      error: function (xhr) {
        // CORS may block the response even though Make received and
        // processed the request (status 0). Treat as success if so.
        if (xhr && xhr.status === 0) {
          if (CFG.debug) SCW.debug('[BidReview CR] Webhook CORS-blocked (status 0) — treating as success');
          onSent();
        } else {
          console.error('[BidReview CR] Submit failed:', xhr.status, xhr.responseText);
          ns.renderToast('Failed to submit change request — please try again', 'error');
          deferred.reject(xhr);
        }
      },
    });

    // Rebuild the comparison grid after Make finishes processing.
    // Runs regardless of success/error since Make may have already
    // received the data even if CORS blocks the response.
    //
    // Make writes one Knack record PER item and is ITSELF throttled by
    // Knack's ~10 req/s limit, so a submit of N items takes progressively
    // longer to fully land (a 20-item removal observed 18/20 refreshed,
    // the last 2 still "pending" — the tail writes hadn't committed when a
    // single 3s refresh fired). A one-shot refresh races that tail. Instead
    // refetch on a backoff schedule so each tick re-reads server-fresh data
    // and catches whatever Make has committed by then — the later ticks mop
    // up the slow tail without the user hand-refreshing. Refresh BOTH v1
    // (ns.refresh) and the displayed v2 grid (refetchAll) each tick.
    // A tick that lands while the SOW unlinks are still in flight is skipped:
    // each refresh re-reads every grid on the page at once, and those bursts
    // competed with the unlink writes for Knack's ~10 requests a second. The
    // unlinks call refreshBoth themselves when they are done.
    function refreshBoth() {
      if (_unlinkBusy > 0) return;
      refreshGrids();
    }
    var REFRESH_SCHEDULE_MS = [3000, 7000, 13000, 22000, 35000];
    for (var rs = 0; rs < REFRESH_SCHEDULE_MS.length; rs++) {
      setTimeout(refreshBoth, REFRESH_SCHEDULE_MS[rs]);
    }

    return deferred.promise();
  }

  // ── Preview before submit ───────────────────────────────
  // Renders the EXACT payload HTML (buildSubmitHtml — the same self-contained
  // document that goes across to the subcontractor / lands on the revision
  // request detail page) in a modal so the ops user can eyeball the change
  // request before sending it. Footer: Cancel | Submit — submitting from here
  // skips the extra window.confirm (the preview IS the confirmation).
  function openSubmitPreview(pkgId) {
    var pkg = _pending[pkgId];
    if (!pkg || !pkg.items.length) return;
    injectCrStyles();
    closeModal();

    var overlay = el('div', 'scw-bid-cr-overlay');
    overlay.id = OVERLAY_ID;
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeModal(); });

    var modal = el('div', 'scw-bid-cr-modal');
    modal.style.width = '780px';

    var header = el('div', 'scw-bid-cr-modal__header');
    var hLeft = el('div');
    hLeft.appendChild(el('div', 'scw-bid-cr-modal__title', 'Preview Change Request'));
    hLeft.appendChild(el('div', 'scw-bid-cr-modal__subtitle',
      pkg.pkgName + (pkg.sowName ? ' — ' + pkg.sowName : '') +
      ' · this is exactly what the subcontractor will receive'));
    header.appendChild(hLeft);
    var closeBtn = el('button', 'scw-bid-cr-modal__close', '×');
    closeBtn.addEventListener('click', closeModal);
    header.appendChild(closeBtn);
    modal.appendChild(header);

    var body = el('div', 'scw-bid-cr-modal__body');
    var doc = el('div', 'scw-bid-cr-preview');
    var html = '';
    try { html = buildSubmitHtml(pkgId); }
    catch (e) { console.error('[BidReview CR] buildSubmitHtml failed in preview', e); }
    if (html) doc.innerHTML = html;
    else doc.textContent = 'Preview unavailable — see console for details.';
    body.appendChild(doc);
    modal.appendChild(body);

    var footer = el('div', 'scw-bid-cr-modal__footer');
    var cancelBtn = el('button', 'scw-bid-cr-modal__btn scw-bid-cr-modal__btn--cancel', 'Cancel');
    cancelBtn.addEventListener('click', closeModal);
    footer.appendChild(cancelBtn);
    var submitBtn = el('button', 'scw-bid-cr-modal__btn scw-bid-cr-modal__btn--submit',
      'Submit Change Request (' + pkg.items.length + ')');
    submitBtn.addEventListener('click', function () {
      submitBtn.disabled = true;
      closeModal();
      submitChangeRequest(pkgId, { silent: true });
    });
    footer.appendChild(submitBtn);
    modal.appendChild(footer);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }

  // ── Remove from the SOW on submit (2026-10-22, ClickUp 86bcdrp7m) ─────
  // "Can a revision request to remove items from a bid also remove them from
  // the SOW?" Yes, as an opt-in per removal: the Remove modal (and the bulk
  // remove) carry an "Also remove from SOW <n>" box; the flag rides the pending
  // item (`removeFromSow`) through the draft + the webhook payload, and the
  // moment the change request is SUBMITTED this page unlinks the line item
  // from the SOW itself — a view-based PUT of field_2154 through view_3921
  // (the tray's "+ Add to this SOW" write in reverse), one per item through a
  // capped queue with retry, then the same knack-cell-update Knack fires for
  // an inline SOW edit so mirror-connection-sync's cascade runs (accessories
  // follow the parent off the SOW; connected devices that no longer share a
  // SOW are disconnected). Nothing is deleted: an item on no other SOW is left
  // unassigned. Make is not involved in the SOW half.
  // 2026-10-29 ("might not be firing after submit"): each flagged removal
  // carries the SOW it was ticked for (`removeFromSowId`, from the grid the
  // user acted in — the package is keyed by the bid alone and could have been
  // opened from another SOW's tab, which sent the unlink to THAT SOW); the
  // unlinks are planned per SOW (`planSowUnlinks`), started before the submit
  // housekeeping (`startSowUnlinks`, nothing can skip them by throwing), and
  // every step logs under "[BidReview CR] remove from SOW". An accessory whose
  // parent stays on the SOW is unlinked but flagged (`followsParentOn`): the
  // cascade re-aligns it on the parent's next SOW edit, so the hint and the
  // toast say to remove it under the parent on the worksheet instead.
  //
  // 2026-11-29 ("the items remain on the SoW. I saw a fleeting error message — too
  // quick to screen capture", bid 467 / SOW 2027, 13 switches): Make's half had
  // run clean and nothing recorded why the page's own writes did not land — the
  // only report was a toast that left after 4 s. Now:
  //   - a failure is a notice that STAYS (showUnlinkFailures): each item, the step
  //     that failed, the HTTP status and Knack's own words, Copy details, Try again;
  //   - the read falls back to the SOW list the page has loaded (what the tray's
  //     "+ Add to this SOW" has always written from) when the read-back fails or
  //     carries no SOW field, and reads the ids off the formatted cell when a
  //     reply carries no `_raw` (that reply used to end "already off");
  //   - "removed" is said only when the write's reply no longer lists the SOW
  //     (a 200 that still lists it is reported as not applied);
  //   - a busy / dropped request gets one more pass `secondPassMs` later, and the
  //     page's own post-submit refresh bursts wait until the unlinks are done.
  var UNLINK = { concurrency: 2, gapMs: 150, attempts: 4, baseMs: 1200, jitterMs: 400, secondPassMs: 6000 };
  var _unlinkBusy = 0;          // > 0 while unlinks are in flight (the refresh ticks wait)
  var _lastUnlinkReport = null; // the last run, for the console: changeRequests.lastUnlinkReport()
  function sowItemsViewKey() { return CFG.sowItemsViewKey || 'view_3921'; }
  function sowConnKey() {
    return (CFG.sowItemFieldKeys && CFG.sowItemFieldKeys.sow) || (FK && FK.sow) || 'field_2154';
  }
  function sowRefsOf(rec) {
    var raw = rec ? rec[sowConnKey() + '_raw'] : null;
    if (Array.isArray(raw)) return raw.filter(function (r) { return r && r.id; });
    if (raw && raw.id) return [raw];
    return [];
  }
  /** The SOW line link a revision line may carry (field_2708 on the
   *  BID_revision line item). A SOW line deleted since the row was built —
   *  an accessory swapped for another mount, a camera's default bracket
   *  dropped after a model change — leaves a dead id behind, and Make 07.04
   *  could not create the revision line with it: Knack answered 500, the
   *  line never reached the sub, and the bid kept the item (Darke Metals,
   *  2026-12-02: 4 of 15 removals lost). Returns the id when the loaded SOW
   *  items grid (view_3921) has it, '' when that grid is fully loaded and
   *  does not, and the id unchanged when the grid cannot say (not on the
   *  page, empty, or truncated: never drop a link on a partial read). */
  function liveSowItemId(itemId) {
    if (!itemId) return '';
    try {
      var v = window.Knack && Knack.views && Knack.views[sowItemsViewKey()];
      var data = v && v.model && v.model.data;
      var models = (data && data.models) || [];
      if (!models.length) return itemId;
      var total = data.total_records != null ? data.total_records
        : (data.pagination_meta && data.pagination_meta.total_records);
      if (total == null || models.length < Number(total)) return itemId;
      for (var i = 0; i < models.length; i++) {
        var a = models[i] && models[i].attributes;
        if (a && a.id === itemId) return itemId;
      }
      return '';
    } catch (e) { return itemId; }
  }
  /** The loaded SOW line item (the view_3921 model) — for the modal's hint. */
  function loadedSowItem(itemId) {
    try {
      var v = window.Knack && Knack.views && Knack.views[sowItemsViewKey()];
      var models = (v && v.model && v.model.data && v.model.data.models) || [];
      for (var i = 0; i < models.length; i++) {
        var a = models[i] && models[i].attributes;
        if (a && a.id === itemId) return a;
      }
    } catch (e) { /* ignore */ }
    return null;
  }
  /** Where a ticked "Also remove this item from the SOW" writes, for one line
   *  item: `{ ids, names, onThis }`. The grid's SOW when the item is on it.
   *  On a "Not on this SOW" row the item is NOT on the grid's SOW, so that
   *  write was a no-op — "already off", nothing changed (SOW 1580, 2026-11-05):
   *  there the target is every SOW the item IS on. null when the loaded item
   *  is on no SOW at all (nothing to unlink); the grid's SOW when the item is
   *  not loaded (the pre-existing fail-open — the GET on submit decides). */
  function unlinkTarget(itemId, sowId, sowName) {
    var grid = sowId ? { ids: [sowId], names: [sowName || ''], onThis: true } : null;
    var rec = loadedSowItem(itemId);
    if (!rec) return grid;
    var refs = sowRefsOf(rec), ids = [], names = [];
    for (var i = 0; i < refs.length; i++) {
      if (refs[i].id === sowId) return grid;
      ids.push(refs[i].id);
      names.push(stripMarkup(refs[i].identifier || '') || refs[i].id);
    }
    if (!ids.length) return null;
    return { ids: ids, names: names, onThis: false };
  }
  function sowListLabel(names) {
    return (names.length === 1 ? 'SOW ' : 'SOWs ') + names.join(', ');
  }
  function parentFollowsNote(parentLbl, where) {
    return ' It is an accessory of ' + parentLbl + ', which stays on ' + where + ': accessories follow their parent, ' +
      'so it comes back the next time ' + parentLbl + '\'s SOW changes — to drop it for good, remove it under ' +
      parentLbl + ' on the worksheet, or remove ' + parentLbl + ' from the SOW too.';
  }
  /** What unlinking this item leaves behind, in words — `target` from unlinkTarget. */
  function sowUnlinkHint(itemId, sowId, sowName, target) {
    var rec = loadedSowItem(itemId);
    var lead = 'Happens on this page the moment the change request is submitted — Make is not involved. ';
    if (!rec) return lead + 'The line item leaves this scope of work.';
    var tail, parentLbl, t;
    if (target && !target.onThis) {
      tail = 'This item is not on ' + (sowName ? 'SOW ' + sowName : 'this SOW') + '; it is on ' +
        sowListLabel(target.names) + '. It leaves ' + (target.names.length === 1 ? 'that SOW' : 'those SOWs') +
        ' and will be left unassigned (on no scope of work) — it is not deleted.';
      for (t = 0; t < target.ids.length; t++) {
        parentLbl = followsParentOn(rec, target.ids[t], null);
        if (parentLbl) { tail += parentFollowsNote(parentLbl, 'SOW ' + target.names[t]); break; }
      }
      return lead + tail;
    }
    var others = [];
    var refs = sowRefsOf(rec);
    for (var i = 0; i < refs.length; i++) {
      if (refs[i].id === sowId) continue;
      others.push(stripMarkup(refs[i].identifier || '') || refs[i].id);
    }
    tail = !others.length
      ? 'It is on no other SOW, so it will be left unassigned (on no scope of work) — it is not deleted.'
      : 'It stays on ' + sowListLabel(others) + '.';
    parentLbl = followsParentOn(rec, sowId, null);
    if (parentLbl) tail += parentFollowsNote(parentLbl, 'this SOW');
    return lead + tail;
  }
  function transientStatus(st) {
    return st === 0 || st === 408 || st === 429 || (st >= 500 && st <= 599);
  }
  /** One Knack view-based request as a promise (never hangs when Knack is absent). */
  function knackReq(opts) {
    return new Promise(function (resolve, reject) {
      var o = {};
      for (var k in opts) o[k] = opts[k];
      o.success = function (resp) { resolve(resp); };
      o.error   = function (xhr) { reject(xhr || { status: 0 }); };
      try {
        var r = SCW.knackAjax(o);
        if (r === undefined && typeof Knack === 'undefined') reject({ status: 0 });
      } catch (e) { reject({ status: 0, error: e }); }
    });
  }
  /** Retry a request on 0 / 408 / 429 / 5xx with exponential backoff + jitter. */
  function withRetry(makeReq) {
    return new Promise(function (resolve, reject) {
      var attempt = 0;
      function go() {
        attempt++;
        makeReq().then(resolve, function (xhr) {
          var st = (xhr && xhr.status) || 0;
          if (transientStatus(st) && attempt < UNLINK.attempts) {
            setTimeout(go, UNLINK.baseMs * Math.pow(2, attempt - 1) + Math.random() * UNLINK.jitterMs);
            return;
          }
          reject(xhr || { status: st });
        });
      }
      go();
    });
  }
  /** Run promise-returning tasks at most `limit` at a time, starts at least
   *  `gapMs` apart; resolves to the results array. Never rejects. */
  function runQueue(tasks, limit, gapMs) {
    return new Promise(function (resolve) {
      var results = new Array(tasks.length);
      var next = 0, active = 0, finished = 0, lastStart = 0;
      if (!tasks.length) { resolve(results); return; }
      function settle(i, r) {
        results[i] = r;
        active--; finished++;
        if (finished === tasks.length) resolve(results);
        else launch();
      }
      function start(i, wait) {
        setTimeout(function () {
          var p;
          try { p = Promise.resolve(tasks[i]()); }
          catch (e) { p = Promise.resolve({ ok: false, status: 0, error: String((e && e.message) || e) }); }
          p.then(function (r) { settle(i, r); },
                 function (e) { settle(i, { ok: false, status: 0, error: String((e && e.message) || e) }); });
        }, wait);
      }
      function launch() {
        while (active < limit && next < tasks.length) {
          var i = next++;
          active++;
          var now = Date.now();
          var at = Math.max(now, lastStart + gapMs);
          lastStart = at;
          start(i, at - now);
        }
      }
      launch();
    });
  }
  function withBase(base, extra) {
    var out = {};
    for (var k in base) out[k] = base[k];
    for (var j in extra) out[j] = extra[j];
    return out;
  }
  /** A view-scoped GET / PUT reply, as the record: Knack may wrap it as
   *  `{ record: {…} }` (ops-stepper's recheckSource and sub-bid-diff's
   *  readRemoteSnapshot read theirs the same way). Read off the wrapper, the
   *  SOW list was empty and every unlink ended "already off — nothing to
   *  write" while the item stayed on the SOW (SOW 1273, 2026-11-05). */
  function unwrapRecord(resp) {
    return (resp && resp.record && typeof resp.record === 'object' && resp.record.id) ? resp.record : resp;
  }
  function mergeSow(rec, key, ids) {
    var out = {};
    for (var k in rec) out[k] = rec[k];
    out[key + '_raw'] = ids.map(function (id) { return { id: id }; });
    return out;
  }
  /** The SOW ids a record (a reply, or the loaded model's attributes) carries;
   *  null when it carries no SOW field at all. Reads `_raw` first; a reply with
   *  only the formatted cell gives its ids off the connection spans (their
   *  class is the record id) — read as "no ids", that reply was "already off". */
  function sowIdsIn(rec) {
    if (!rec || typeof rec !== 'object') return null;
    var key = sowConnKey(), raw = rec[key + '_raw'], out = [], i;
    if (Array.isArray(raw)) {
      for (i = 0; i < raw.length; i++) if (raw[i] && raw[i].id) out.push(raw[i].id);
      return out;
    }
    if (raw && raw.id) return [raw.id];
    if (typeof rec[key] === 'string') {
      var re = /class=["']([a-f0-9]{24})["']/gi, m;
      while ((m = re.exec(rec[key]))) if (out.indexOf(m[1]) === -1) out.push(m[1]);
      return out;
    }
    if (raw === undefined && rec[key] === undefined) return null;
    return out;
  }
  /** Knack's own words for a refused request (its `errors[].message`, else the
   *  reply text), one line, cut at 180 characters. '' when it sent none. */
  function knackErrText(xhr) {
    var t = '';
    try { t = String((xhr && xhr.responseText) || ''); } catch (e) { t = ''; }
    if (!t) return '';
    try {
      var j = JSON.parse(t);
      if (j && Array.isArray(j.errors)) {
        t = j.errors.map(function (e) { return (e && (e.message || e.msg)) || String(e); }).join('; ');
      } else if (j && (j.message || j.error)) {
        t = String(j.message || j.error);
      }
    } catch (e2) { /* not JSON — keep the text */ }
    t = stripMarkup(t);
    return t.length > 180 ? t.slice(0, 177) + '…' : t;
  }
  /** A failed result worth one more pass later: busy (429), a timeout, a 5xx
   *  or a dropped connection — never a refusal, an unreadable list or a write
   *  Knack answered without applying. */
  function isTransientResult(r) {
    return !!(r && !r.ok && !r.unreadable && !r.notApplied && transientStatus(r.status || 0));
  }
  /** Re-read both grids (v1's data + the displayed v2 grid). */
  function refreshGrids() {
    try { if (ns.refresh) ns.refresh(); } catch (e) { /* ignore */ }
    try {
      var v2 = window.SCW && SCW.bidReviewV2 && SCW.bidReviewV2.data;
      if (v2 && typeof v2.refetchAll === 'function') v2.refetchAll();
    } catch (e2) { /* ignore */ }
  }
  /** The event Knack fires after an inline SOW edit on this grid — so the
   *  mirror cascade (and every other listener) treats our PUT as one. */
  function fireSowCellUpdate(view, record, fieldKey) {
    try { $(document).trigger('knack-cell-update.' + view, [{ key: view }, record, fieldKey]); }
    catch (e) { /* listeners are best-effort */ }
  }
  /** Unlink each pending removal's SOW line item from `sowId`: an
   *  authoritative GET of the record, then a PUT of its SOW set minus this
   *  SOW (a no-op when it is already off). Resolves (never rejects) to one
   *  { ok, itemId, label, status?, noop?, remaining? } per item. */
  /** The accessory back-pointer of a loaded / fetched SOW line item
   *  (`field_2464`, the child's own link — authoritative per Known Issue #12). */
  function parentRefOf(rec) {
    var key = (CFG.sowItemFieldKeys && CFG.sowItemFieldKeys.accessoryParent) || 'field_2464';
    var raw = rec ? rec[key + '_raw'] : null;
    if (Array.isArray(raw)) return (raw[0] && raw[0].id) ? raw[0] : null;
    return (raw && raw.id) ? raw : null;
  }
  function itemLabelOf(rec, fallback) {
    var key = (CFG.sowItemFieldKeys && CFG.sowItemFieldKeys.displayLabel) || 'field_1950';
    var v = rec ? stripMarkup(rec[key] || '') : '';
    return v || fallback || (rec && rec.id) || '';
  }
  /** An accessory follows its parent's SOW set (mirror-connection-sync's
   *  cascade re-aligns it on the parent's next SOW edit; Make's syncs do the
   *  same), so taking it off a SOW its parent stays on holds only until then.
   *  Returns the parent's label when `rec` is such an accessory of a LOADED
   *  parent that carries `sowId` and is not itself being unlinked (`batch`),
   *  else ''. Never fetches — a parent the page has not loaded is no claim. */
  function followsParentOn(rec, sowId, batch) {
    var pref = parentRefOf(rec);
    if (!pref || (batch && batch[pref.id])) return '';
    var parent = loadedSowItem(pref.id);
    if (!parent) return '';
    var refs = sowRefsOf(parent);
    for (var i = 0; i < refs.length; i++) {
      if (refs[i].id === sowId) return itemLabelOf(parent, stripMarkup(pref.identifier || ''));
    }
    return '';
  }
  /** The unlink plan for a package about to be submitted: one group per SOW
   *  the flagged removals name (`removeFromSowId`, else the package's sowId),
   *  plus the removals no SOW could be resolved for. */
  function planSowUnlinks(pkg) {
    var groups = [], byId = {}, noSow = [];
    var items = (pkg && pkg.items) || [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!(it && it.removeFromBid && it.removeFromSow && it.sowItemId)) continue;
      // One id per SOW the item leaves (removeFromSowIds); older items carry one.
      var ids = (it.removeFromSowIds && it.removeFromSowIds.length) ? it.removeFromSowIds
              : [it.removeFromSowId || (pkg && pkg.sowId) || ''];
      var names = (it.removeFromSowNames && it.removeFromSowNames.length) ? it.removeFromSowNames
              : [it.removeFromSowName || (pkg && pkg.sowName) || ''];
      var any = false;
      for (var k = 0; k < ids.length; k++) {
        var sowId = ids[k];
        if (!sowId) continue;
        any = true;
        if (!byId[sowId]) {
          byId[sowId] = { sowId: sowId, sowName: names[k] || '', items: [] };
          groups.push(byId[sowId]);
        }
        byId[sowId].items.push(it);
      }
      if (!any) noSow.push(it);
    }
    return { groups: groups, noSow: noSow };
  }
  /** Run the plan's groups one after another (each through the capped queue),
   *  then ONE toast for all of them (renderToast shows a single toast at a
   *  time) and `onDone`. Logs every step — read the console when a removal
   *  "did not fire". */
  function startSowUnlinks(plan, onDone) {
    var groups = (plan && plan.groups) || [], noSow = (plan && plan.noSow) || [];
    if (noSow.length) {
      console.warn('[BidReview CR] remove from SOW: ' + noSow.length + ' flagged removal(s) name no SOW — skipped',
        noSow.map(function (it) { return it.displayLabel || it.sowItemId; }));
    }
    if (!groups.length) {
      // Reported on the next tick: the caller's "submitted" toast follows this
      // call synchronously and renderToast shows one toast at a time.
      return new Promise(function (resolve) {
        setTimeout(function () {
          if (noSow.length) reportUnlinkGroups([], noSow);
          resolve([]);
        }, 0);
      });
    }
    var done = [];
    var chain = Promise.resolve();
    _unlinkBusy++;
    groups.forEach(function (g) {
      chain = chain.then(function () {
        return runUnlinkGroup(g).then(function (results) {
          done.push({ sowId: g.sowId, sowName: g.sowName, results: results, items: g.items });
        });
      });
    });
    function finish() {
      _unlinkBusy = Math.max(0, _unlinkBusy - 1);
      try { reportUnlinkGroups(done, noSow); }
      catch (eR) { console.error('[BidReview CR] remove from SOW: the report failed', eR); }
      if (typeof onDone === 'function') onDone();
      return done;
    }
    return chain.then(finish, function (e) {
      console.error('[BidReview CR] remove from SOW stopped early', e);
      return finish();
    });
  }
  /** One SOW's items through the queue, then ONE more pass, `secondPassMs`
   *  later, over the items that failed on a busy / dropped request: by then
   *  the page's own cascade writes and Make's burst have gone quiet. */
  function runUnlinkGroup(g) {
    return removeItemsFromSow(g.items, g.sowId).then(function (results) {
      var again = [];
      for (var i = 0; i < results.length; i++) if (isTransientResult(results[i])) again.push(g.items[i]);
      if (!again.length) return results;
      console.info('[BidReview CR] remove from SOW: ' + again.length + ' item(s) hit a busy or dropped request — one more pass in ' +
        Math.round(UNLINK.secondPassMs / 1000) + ' s');
      return new Promise(function (resolve) {
        setTimeout(function () {
          removeItemsFromSow(again, g.sowId).then(function (second) {
            var byId = {};
            for (var s = 0; s < second.length; s++) if (second[s] && second[s].itemId) byId[second[s].itemId] = second[s];
            resolve(results.map(function (r) {
              return (r && byId[r.itemId]) ? withBase(byId[r.itemId], { secondPass: true }) : r;
            }));
          });
        }, UNLINK.secondPassMs);
      });
    });
  }
  function removeItemsFromSow(items, sowId) {
    var key = sowConnKey(), view = sowItemsViewKey();
    var batch = {};
    for (var b = 0; b < items.length; b++) if (items[b] && items[b].sowItemId) batch[items[b].sowItemId] = true;
    console.info('[BidReview CR] remove from SOW ' + sowId + ': ' + items.length + ' item(s) through ' + view,
      items.map(function (it) { return (it.displayLabel || it.productName || '') + ' (' + it.sowItemId + ')'; }));
    var tasks = [];
    for (var i = 0; i < items.length; i++) {
      (function (it) {
        tasks.push(function () {
          var url  = SCW.knackRecordUrl(view, it.sowItemId);
          var base = { itemId: it.sowItemId, label: it.displayLabel || it.productName || it.sowItemId };
          function fail(xhr, step) {
            var st = (xhr && xhr.status) || 0, why = knackErrText(xhr);
            console.warn('[BidReview CR] remove from SOW: ' + base.label + ' FAILED at the ' + step + ' (HTTP ' + st + ')' +
              (why ? ' — Knack says: ' + why : ''), xhr);
            return withBase(base, { ok: false, status: st, step: step, reason: why });
          }
          // `rec` / `ids` = the record and the SOW list the write is computed
          // from; `source` = 'read' (the authoritative read-back) or 'grid'
          // (the page's loaded copy, when the read-back could not say).
          function write(rec, ids, source) {
            var next = [];
            for (var n = 0; n < ids.length; n++) if (ids[n] !== sowId) next.push(ids[n]);
            if (next.length === ids.length) {
              console.info('[BidReview CR] remove from SOW: ' + base.label + ' is already off SOW ' + sowId +
                ' (on ' + (ids.length ? ids.join(', ') : 'no SOW') + ') — nothing to write');
              return withBase(base, { ok: true, noop: true, remaining: next.length, source: source });
            }
            var follows = followsParentOn(rec, sowId, batch);
            if (follows) {
              console.warn('[BidReview CR] remove from SOW: ' + base.label + ' is an accessory of ' + follows +
                ', which stays on SOW ' + sowId + ' — the unlink lands, but accessories follow their parent, so the ' +
                'next change to the parent\'s SOW puts it back (remove it under the parent on the worksheet to drop it for good)');
            }
            var body = {};
            body[key] = next;
            return withRetry(function () { return knackReq({ url: url, type: 'PUT', data: JSON.stringify(body) }); })
              .then(function (resp) {
                var put = unwrapRecord(resp);
                // A 200 is not a removal: Knack answers 200 and changes nothing
                // when the column is not editable on the view. The reply says.
                var after = sowIdsIn(put);
                if (after && after.indexOf(sowId) !== -1) {
                  console.warn('[BidReview CR] remove from SOW: ' + base.label + ' — Knack answered the write (HTTP 200) but the ' +
                    'record still lists SOW ' + sowId + ' — not applied (is ' + key + ' an editable column on ' + view + '?)', resp);
                  return withBase(base, { ok: false, status: 200, step: 'write', notApplied: true });
                }
                console.info('[BidReview CR] remove from SOW: ' + base.label + ' PUT ok — now on ' +
                  (next.length ? next.join(', ') : 'no SOW') + (after ? '' : ' (the reply carried no ' + key + ' to confirm it)'));
                fireSowCellUpdate(view, (put && put.id) ? put : mergeSow(rec, key, next), key);
                return withBase(base, { ok: true, remaining: next.length, followsParent: follows, verified: !!after, source: source });
              }, function (xhr) { return fail(xhr, 'write'); });
          }
          function fromGrid() {
            var grid = loadedSowItem(it.sowItemId);
            var gids = sowIdsIn(grid);
            return gids ? { rec: grid, ids: gids } : null;
          }
          return withRetry(function () { return knackReq({ url: url, type: 'GET' }); })
            .then(function (resp) {
              var rec = unwrapRecord(resp);
              var ids = sowIdsIn(rec);
              if (ids) return write(rec, ids, 'read');
              // "Already off" is a verdict only a reply that CARRIES the SOW
              // field may give. One without it: write from the list the page
              // has loaded; with neither, report it — never a no-op.
              var g = fromGrid();
              console.warn('[BidReview CR] remove from SOW: ' + base.label + ' — the read-back carries no ' + key +
                ' (is it a column on ' + view + '?) — ' + (g ? 'writing from the SOW list this page has loaded' : 'not written'), resp);
              if (!g) return withBase(base, { ok: false, status: 0, unreadable: true, step: 'read' });
              return write(g.rec, g.ids, 'grid');
            }, function (xhr) {
              var g = fromGrid();
              if (!g) return fail(xhr, 'read');
              console.warn('[BidReview CR] remove from SOW: ' + base.label + ' could not be read back (HTTP ' +
                ((xhr && xhr.status) || 0) + ') — writing from the SOW list this page has loaded', xhr);
              return write(g.rec, g.ids, 'grid');
            })
            .then(null, function (e) {
              console.warn('[BidReview CR] remove from SOW: ' + base.label + ' FAILED (unexpected)', e);
              return withBase(base, { ok: false, status: 0, step: 'write', reason: String((e && e.message) || e || '') });
            });
        });
      })(items[i]);
    }
    return runQueue(tasks, UNLINK.concurrency, UNLINK.gapMs);
  }
  /** One toast for every group of the plan: what was removed from which SOW,
   *  what was already off, what failed (by label, with the HTTP status), and
   *  which accessories will follow their parent back. */
  function reportUnlinkGroups(groups, noSow) {
    var removed = [], already = [], failed = [], follows = [], failures = [];
    for (var g = 0; g < groups.length; g++) {
      var grp = groups[g], where = grp.sowName ? 'SOW ' + grp.sowName : 'the SOW';
      var n = 0, results = grp.results || [], gItems = grp.items || [];
      for (var i = 0; i < results.length; i++) {
        var r = results[i] || { label: 'item', status: 0 };
        if (!r.ok) {
          var why = r.notApplied ? 'Knack answered the write but the item is still on the SOW'
                  : r.unreadable ? 'its SOW list could not be read'
                  : r.status ? 'HTTP ' + r.status : '';
          failed.push(r.label + (why ? ' (' + why + ')' : '') + ' from ' + where);
          failures.push({ sowId: grp.sowId || '', sowName: grp.sowName || '', item: gItems[i] || null, result: r });
          continue;
        }
        if (r.noop) { already.push(r.label + ' was already off ' + where); continue; }
        n++;
        if (r.followsParent) {
          follows.push(r.label + ' is an accessory of ' + r.followsParent + ' (still on ' + where +
            ') and comes back the next time its SOW changes — remove it under ' + r.followsParent + ' on the worksheet to drop it for good');
        }
      }
      if (n) removed.push(n + ' item' + (n === 1 ? '' : 's') + ' from ' + where);
    }
    _lastUnlinkReport = { at: new Date().toISOString(), groups: groups, noSow: noSow || [] };
    var parts = [];
    if (removed.length) parts.push('Removed ' + removed.join(' and '));
    if (already.length) parts.push(already.join('; '));
    if (failed.length) {
      console.warn('[BidReview CR] remove from SOW failed', failed);
      parts.push('Could not remove ' + failed.join('; ') + ' — take them off on the worksheet');
    }
    if (noSow && noSow.length) {
      parts.push('Could not remove ' + noSow.length + ' item' + (noSow.length === 1 ? '' : 's') +
        ' from the SOW — the request names no SOW; take them off on the worksheet');
    }
    if (follows.length) parts.push(follows.join('; '));
    // The toast is gone in a few seconds; a failure also gets a notice that
    // stays until someone closes it. A clean run takes an older notice down.
    try {
      if (failures.length || (noSow && noSow.length)) showUnlinkFailures(failures, noSow || [], removed);
      else hideUnlinkFailures();
    } catch (eN) { console.error('[BidReview CR] remove from SOW: the failure notice did not render', eN); }
    if (!parts.length) return;
    ns.renderToast(parts.join('. ') + '.', (failed.length || (noSow && noSow.length)) ? 'error' : 'success');
  }

  // ── The failure notice (stays until closed) ─────────────────────────────
  var UNLINK_NOTICE_ID = 'scw-bid-cr-unlink-notice';
  var UNLINK_NOTICE_CSS_ID = 'scw-bid-cr-unlink-notice-css';
  function injectUnlinkNoticeCss() {
    if (document.getElementById(UNLINK_NOTICE_CSS_ID)) return;
    var style = document.createElement('style');
    style.id = UNLINK_NOTICE_CSS_ID;
    style.textContent = [
      '#' + UNLINK_NOTICE_ID + '{position:fixed;right:24px;bottom:24px;z-index:100020;width:460px;max-width:calc(100vw - 32px);',
      '  max-height:70vh;display:flex;flex-direction:column;background:#fff;color:#1e293b;border:1px solid #fecaca;',
      '  border-top:4px solid #dc2626;border-radius:8px;box-shadow:0 12px 32px rgba(15,23,42,.28);font-size:13px;line-height:1.45}',
      '#' + UNLINK_NOTICE_ID + ' .scw-cr-un__head{padding:12px 14px 6px;font-weight:700;font-size:14px;color:#991b1b}',
      '#' + UNLINK_NOTICE_ID + ' .scw-cr-un__lead{padding:0 14px 8px;color:#475569}',
      '#' + UNLINK_NOTICE_ID + ' .scw-cr-un__list{margin:0;padding:0 14px 4px;list-style:none;overflow:auto}',
      '#' + UNLINK_NOTICE_ID + ' .scw-cr-un__list li{padding:7px 0;border-top:1px solid #f1f5f9}',
      '#' + UNLINK_NOTICE_ID + ' .scw-cr-un__item{font-weight:600}',
      '#' + UNLINK_NOTICE_ID + ' .scw-cr-un__why{color:#475569;word-break:break-word}',
      '#' + UNLINK_NOTICE_ID + ' .scw-cr-un__note{padding:6px 14px 0;color:#475569}',
      '#' + UNLINK_NOTICE_ID + ' .scw-cr-un__foot{display:flex;justify-content:flex-end;gap:8px;padding:10px 14px 12px}',
      '#' + UNLINK_NOTICE_ID + ' .scw-cr-un__btn{border:1px solid #cbd5e1;background:#fff;color:#1e293b;border-radius:6px;',
      '  padding:6px 12px;font-size:13px;font-weight:600;cursor:pointer}',
      '#' + UNLINK_NOTICE_ID + ' .scw-cr-un__btn:disabled{cursor:default;color:#94a3b8}',
      '#' + UNLINK_NOTICE_ID + ' .scw-cr-un__btn--primary{background:#1e3a8a;border-color:#1e3a8a;color:#fff}',
      '#' + UNLINK_NOTICE_ID + ' .scw-cr-un__btn--primary:disabled{background:#94a3b8;border-color:#94a3b8;color:#fff}'
    ].join('\n');
    document.head.appendChild(style);
  }
  function hideUnlinkFailures() {
    var old = document.getElementById(UNLINK_NOTICE_ID);
    if (old && old.parentNode) old.parentNode.removeChild(old);
  }
  /** Why one item was not removed, in plain words (what Knack said included). */
  function unlinkWhy(r) {
    r = r || {};
    var said = r.reason ? ' Knack says: “' + r.reason + '”' : '';
    if (r.notApplied) return 'Knack answered the write but the item is still on the SOW. The SOW column may not be editable on this page’s line-item grid.';
    if (r.unreadable) return 'This page could not read which SOWs the item is on, so nothing was written.';
    var step = r.step === 'read' ? 'read' : 'write';
    if (r.status === 429) return 'Knack was too busy to take the ' + step + ' (HTTP 429), after every retry.' + said;
    if (r.status === 401 || r.status === 403) {
      return 'Knack refused the ' + step + ' (HTTP ' + r.status + '): this login or this page is not allowed to change the item, or the session has expired.' + said;
    }
    if (r.status >= 500) return 'Knack failed on the ' + step + ' (HTTP ' + r.status + '), after every retry.' + said;
    if (r.status) return 'Knack refused the ' + step + ' (HTTP ' + r.status + ').' + said;
    return 'No reply from Knack on the ' + step + ' (the connection dropped), after every retry.' + said;
  }
  function unlinkDetailsText(failures, noSow) {
    var lines = ['Remove from SOW — not removed', new Date().toISOString(), String(window.location.href || '')];
    for (var i = 0; i < failures.length; i++) {
      var f = failures[i], r = f.result || {};
      lines.push('- ' + (r.label || 'item') + ' | item ' + (r.itemId || '') + ' | SOW ' + (f.sowName || '') + ' ' + (f.sowId || '') +
        ' | step ' + (r.step || '') + ' | HTTP ' + (r.status || 0) + (r.notApplied ? ' | not applied' : '') +
        (r.unreadable ? ' | SOW list not readable' : '') + (r.secondPass ? ' | after a second pass' : '') +
        (r.reason ? ' | Knack: ' + r.reason : ''));
    }
    for (var n = 0; n < noSow.length; n++) {
      lines.push('- ' + (noSow[n].displayLabel || noSow[n].productName || 'item') + ' | item ' + (noSow[n].sowItemId || '') + ' | the request names no SOW');
    }
    return lines.join('\n');
  }
  function copyText(text, done) {
    function fallback() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.left = '-9999px';
        document.body.appendChild(ta); ta.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        document.body.removeChild(ta);
        done(ok);
      } catch (e2) { done(false); }
    }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
        return;
      }
    } catch (e3) { /* fall through */ }
    fallback();
  }
  /** `failures` = [{ sowId, sowName, item, result }]; `removed` = the toast's
   *  "N items from SOW x" parts for what DID land in the same run. */
  function showUnlinkFailures(failures, noSow, removed) {
    injectUnlinkNoticeCss();
    hideUnlinkFailures();
    var total = failures.length + noSow.length;
    var box = el('div');
    box.id = UNLINK_NOTICE_ID;
    box.setAttribute('role', 'alert');
    box.appendChild(el('div', 'scw-cr-un__head',
      total + ' item' + (total === 1 ? ' was' : 's were') + ' NOT removed from the SOW'));
    box.appendChild(el('div', 'scw-cr-un__lead',
      'The change request itself was sent. ' + (total === 1 ? 'This item is' : 'These items are') + ' still on the SOW' +
      (removed && removed.length ? ' (removed in the same run: ' + removed.join(' and ') + ')' : '') + '.'));
    var list = el('ul', 'scw-cr-un__list');
    for (var i = 0; i < failures.length; i++) {
      var f = failures[i], li = el('li');
      li.appendChild(el('div', 'scw-cr-un__item', ((f.result && f.result.label) || 'Item') + (f.sowName ? ' · SOW ' + f.sowName : '')));
      li.appendChild(el('div', 'scw-cr-un__why', unlinkWhy(f.result)));
      list.appendChild(li);
    }
    for (var n = 0; n < noSow.length; n++) {
      var li2 = el('li');
      li2.appendChild(el('div', 'scw-cr-un__item', noSow[n].displayLabel || noSow[n].productName || 'Item'));
      li2.appendChild(el('div', 'scw-cr-un__why', 'The request names no SOW for this item, so nothing was written.'));
      list.appendChild(li2);
    }
    box.appendChild(list);
    var retryable = [];
    for (var k = 0; k < failures.length; k++) if (failures[k].item && failures[k].sowId) retryable.push(failures[k]);
    box.appendChild(el('div', 'scw-cr-un__note', retryable.length
      ? 'Try again here, or take them off the SOW on the worksheet.'
      : 'Take them off the SOW on the worksheet.'));
    var foot = el('div', 'scw-cr-un__foot');
    var closeBtn = el('button', 'scw-cr-un__btn', 'Close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('data-scw-cr-un', 'close');
    closeBtn.addEventListener('click', hideUnlinkFailures);
    foot.appendChild(closeBtn);
    var copyBtn = el('button', 'scw-cr-un__btn', 'Copy details');
    copyBtn.type = 'button';
    copyBtn.setAttribute('data-scw-cr-un', 'copy');
    copyBtn.addEventListener('click', function () {
      copyText(unlinkDetailsText(failures, noSow), function (ok) { copyBtn.textContent = ok ? 'Copied' : 'Copy failed'; });
    });
    foot.appendChild(copyBtn);
    if (retryable.length) {
      var retryBtn = el('button', 'scw-cr-un__btn scw-cr-un__btn--primary', 'Try again');
      retryBtn.type = 'button';
      retryBtn.setAttribute('data-scw-cr-un', 'retry');
      retryBtn.addEventListener('click', function () {
        retryBtn.disabled = true; copyBtn.disabled = true; closeBtn.disabled = true;
        retryBtn.textContent = 'Trying again…';
        var groups = [], byId = {};
        for (var r = 0; r < retryable.length; r++) {
          var x = retryable[r];
          if (!byId[x.sowId]) { byId[x.sowId] = { sowId: x.sowId, sowName: x.sowName, items: [] }; groups.push(byId[x.sowId]); }
          byId[x.sowId].items.push(x.item);
        }
        // startSowUnlinks reports again when it is done: this notice is
        // replaced by the new one, or taken down when everything landed.
        startSowUnlinks({ groups: groups, noSow: [] }, refreshGrids);
      });
      foot.appendChild(retryBtn);
    }
    box.appendChild(foot);
    document.body.appendChild(box);
  }
  /** One group — kept for callers of the pre-2026-10-29 shape. */
  function reportUnlink(results, sowName) {
    reportUnlinkGroups([{ sowName: sowName, results: results }], []);
  }
  // ── Remove from Bid ─────────────────────────────────────
  function openRemoveModal(params) {
    injectCrStyles();
    closeModal();

    var overlay = el('div', 'scw-bid-cr-overlay');
    overlay.id = OVERLAY_ID;
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeModal(); });

    var modal = el('div', 'scw-bid-cr-modal');

    var header = el('div', 'scw-bid-cr-modal__header');
    var hLeft = el('div');
    hLeft.appendChild(el('div', 'scw-bid-cr-modal__title', 'Remove from Bid'));
    hLeft.appendChild(el('div', 'scw-bid-cr-modal__subtitle',
      params.pkgName + ' \u2014 ' + (params.displayLabel || params.productName || 'Item')));
    header.appendChild(hLeft);
    var closeBtn = el('button', 'scw-bid-cr-modal__close', '\u00d7');
    closeBtn.addEventListener('click', closeModal);
    header.appendChild(closeBtn);
    modal.appendChild(header);

    var body = el('div', 'scw-bid-cr-modal__body');
    body.appendChild(el('div', 'scw-bid-cr-modal__hint',
      'Request that this line item be removed from the bid.'));
    var notesRow = el('div', 'scw-bid-cr-modal__field');
    notesRow.appendChild(el('label', 'scw-bid-cr-modal__label', 'Reason for removal'));
    var ta = document.createElement('textarea');
    ta.className = 'scw-bid-cr-modal__textarea';
    ta.placeholder = 'Why should this item be removed\u2026';
    ta.rows = 3;
    if (params.prefillNotes) ta.value = params.prefillNotes;
    notesRow.appendChild(ta);
    body.appendChild(notesRow);

    // Opt-in: also take the line item OFF this SOW when the request is
    // submitted (see "Remove from the SOW on submit" above). Offered only
    // when the bid line maps to a SOW line item — a bid-only line has nothing
    // to unlink. A re-opened pending removal shows its stored note + choice.
    var existingRm = findPendingItem(params.pkgId, (params.cell && params.cell.id) || params.rowId) ||
                     findPendingItem(params.pkgId, params.rowId);
    if (!params.prefillNotes && existingRm && existingRm.removeFromBid && existingRm.changeNotes) {
      ta.value = existingRm.changeNotes;
    }
    var sowChk = null, target = null;
    if (params.sowItemId && params.sowId) target = unlinkTarget(params.sowItemId, params.sowId, params.sowName);
    if (target) {
      // On this SOW → the grid's SOW. A "Not on this SOW" row → the SOW(s) the
      // item is actually on (removing it from one it is not on wrote nothing).
      var sowLbl = target.onThis
        ? (params.sowName ? 'SOW ' + params.sowName : 'this SOW')
        : sowListLabel(target.names);
      var unlinkBox = el('div', 'scw-bid-cr-modal__sowunlink');
      var unlinkRow = el('label', 'scw-bid-cr-modal__checkbox-item');
      sowChk = document.createElement('input');
      sowChk.type = 'checkbox';
      sowChk.setAttribute('data-scw-cr-remove-sow', '1');
      sowChk.checked = !!(params.prefillRemoveFromSow || (existingRm && existingRm.removeFromSow));
      unlinkRow.appendChild(sowChk);
      unlinkRow.appendChild(document.createTextNode('Also remove this item from ' + sowLbl));
      unlinkBox.appendChild(unlinkRow);
      unlinkBox.appendChild(el('div', 'scw-bid-cr-modal__sowunlink-hint',
        sowUnlinkHint(params.sowItemId, params.sowId, params.sowName, target)));
      body.appendChild(unlinkBox);
    }
    modal.appendChild(body);

    var footer = el('div', 'scw-bid-cr-modal__footer');
    footer.appendChild(el('button', 'scw-bid-cr-modal__btn scw-bid-cr-modal__btn--cancel', 'Cancel'));
    footer.lastChild.addEventListener('click', closeModal);
    var removeBtn = el('button', 'scw-bid-cr-modal__btn scw-bid-cr-modal__btn--remove', 'Remove from Bid');
    removeBtn.addEventListener('click', function () {
      var rmItem = {
        // A removal MUST identify the exact bid record being removed. The
        // pending item's rowId doubles as an identity that Make maps to the
        // revision's surveyItemId and the acceptance flow reads back — so for a
        // removal it has to be the bid record itself (cell.id), NOT the grid
        // row's meta id. Those are the SAME record for a normal row, but on an
        // off-SOW row shared across bids (bid item whose SOW item lives on
        // another SOW), the row's meta id is the FIRST bid's record while the
        // cell is a DIFFERENT bid's record. Keying off the row id there made
        // the CR target the wrong bid ("remove" hit the first column's record).
        rowId:         params.cell.id || params.rowId,
        bidRecordId:   params.cell.id,
        sowItemId:     params.sowItemId || '',
        displayLabel:  params.displayLabel,
        productName:   params.cell.productName,
        proposalBucket: params.proposalBucket || '',
        proposalBucketId: params.proposalBucketId || '',
        removeFromBid: true,
        // Opt-in SOW unlink on submit (see "Remove from the SOW on submit").
        // The SOW is the one the grid the user acted in reviews — stamped on
        // the item itself, since the pending package (keyed by the bid) may
        // have been opened from another SOW's tab.
        removeFromSow:     !!(sowChk && sowChk.checked),
        removeFromSowId:   target ? target.ids[0] : (params.sowId || ''),
        removeFromSowName: target ? target.names.join(', ') : (params.sowName || ''),
        // Every SOW the unlink writes to (one, or — for a "Not on this SOW"
        // row — each SOW the item is on); planSowUnlinks groups per id.
        removeFromSowIds:   target ? target.ids.slice() : [],
        removeFromSowNames: target ? target.names.slice() : [],
        current:       {},
        requested:     {},
        changeNotes:   ta.value.trim(),
      };
      applyRevMeta(rmItem, params);
      addPendingItem(params.pkgId, params.pkgName, params.sowId, params.sowName, rmItem, params.surveyId);
      closeModal();
      var leaves = target ? sowListLabel(target.names) : (params.sowName ? 'SOW ' + params.sowName : 'this SOW');
      ns.renderToast(rmItem.removeFromSow
        ? 'Removal added to change request — the item also leaves ' + leaves + ' when it is submitted'
        : 'Removal added to change request', 'success');
    });
    footer.appendChild(removeBtn);
    modal.appendChild(footer);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    setTimeout(function () { ta.focus(); }, 50);
  }

  // ── Add Line Item ──────────────────────────────────────
  function openAddItemModal(params) {
    injectCrStyles();
    closeModal();

    var vis = params.visibility || {};
    var existing = params.existing || null;
    var isReinstateModal = !!params.reinstate;

    var overlay = el('div', 'scw-bid-cr-overlay');
    overlay.id = OVERLAY_ID;
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeModal(); });

    var modal = el('div', 'scw-bid-cr-modal');

    var header = el('div', 'scw-bid-cr-modal__header');
    var hLeft = el('div');
    hLeft.appendChild(el('div', 'scw-bid-cr-modal__title',
      existing ? 'Edit Line Item' : (isReinstateModal ? 'Reinstate Line Item' : 'Add Line Item')));
    hLeft.appendChild(el('div', 'scw-bid-cr-modal__subtitle',
      params.pkgName + ' \u2014 ' + (params.displayLabel || params.sowProduct || params.productName || 'Item')));
    header.appendChild(hLeft);
    var closeBtn = el('button', 'scw-bid-cr-modal__close', '\u00d7');
    closeBtn.addEventListener('click', closeModal);
    header.appendChild(closeBtn);
    modal.appendChild(header);

    var body = el('div', 'scw-bid-cr-modal__body');
    body.appendChild(el('div', 'scw-bid-cr-modal__hint',
      existing ? 'Edit the add-to-bid line item details.'
               : (isReinstateModal
                  ? 'Re-link this existing bid item back onto this bid package. ' +
                    'Fields are pre-filled from the removed bid item.'
                  : 'Request a new line item be added to this bid package. Fields are pre-filled from the SOW.')));

    // Pre-fill: use existing pending values (if editing), otherwise SOW data
    var req = existing ? existing.requested : {};
    var prefill = {
      productName:     req.productName || params.sowProduct || params.productName || '',
      qty:             hasValue(req.qty) ? req.qty : (params.sowQty || ''),
      rate:            hasValue(req.rate) ? req.rate : (params.sowFee || ''),
      laborDesc:       req.laborDesc || params.sowLaborDesc || '',
      bidExistCabling: req.bidExistCabling || params.sowExistCabling || '',
      bidPlenum:       req.bidPlenum || params.sowPlenum || '',
      bidExterior:     req.bidExterior || params.sowExterior || '',
      bidDropLength:   req.bidDropLength || params.sowDropLength || '',
      bidConduit:      req.bidConduit || params.sowConduit || '',
      bidMdfIdf:       req.bidMdfIdf || params.sowMdfIdf || '',
      bidMdfIdfIds:    req.bidMdfIdfIds || params.sowMdfIdfIds || [],
      bidConnDevice:      req.bidConnDevice || params.sowConnDevice || '',
      bidConnDeviceIds:   req.bidConnDeviceIds || params.sowConnDeviceIds || [],
      bidConnTo:          req.bidConnTo || params.sowConnTo || '',
      bidConnToIds:       req.bidConnToIds || params.sowConnToIds || [],
    };

    // Connection options for addable connection fields (e.g. MDF/IDF)
    var addConnOpts = params.connOptions || {};

    // Use FIELD_DEFS with visKey filtering — skip most connection fields for Add
    var inputs = {};
    for (var fi = 0; fi < FIELD_DEFS.length; fi++) {
      var fd = FIELD_DEFS[fi];
      // Skip connection fields unless marked addable
      if (fd.type === 'connection' && !fd.addable) continue;
      // Skip hidden fields based on visibility rules
      if (fd.visKey && !vis[fd.visKey]) continue;

      var fRow = el('div', 'scw-bid-cr-modal__field');
      fRow.appendChild(el('label', 'scw-bid-cr-modal__label', fd.label));
      var inp;
      if (fd.displayOnly) {
        inp = el('span', 'scw-bid-cr-modal__display-value', prefill[fd.key] || '\u2014');
        inp.setAttribute('data-field', fd.key);
        inputs[fd.key] = inp;
        fRow.appendChild(inp);
        body.appendChild(fRow);
        continue;
      }
      if (fd.type === 'connection' && fd.addable) {
        // Connection field for addable fields — radio if single, checkbox if multi
        var addRecs = (addConnOpts[fd.key] || []).slice();
        var addPrefillIds = prefill[fd.key + 'Ids'] || [];
        // Inject prefilled IDs that aren't in the options list (e.g. pending add sources)
        if (addPrefillIds.length) {
          var addRecsById = {};
          for (var adi = 0; adi < addRecs.length; adi++) addRecsById[addRecs[adi].id] = true;
          var addLabels = (prefill[fd.key] || '').split(',');
          for (var api2 = 0; api2 < addPrefillIds.length; api2++) {
            if (!addRecsById[addPrefillIds[api2]]) {
              var injLabel = (addLabels[api2] || '').trim() || addPrefillIds[api2];
              addRecs.push({ id: addPrefillIds[api2], identifier: injLabel });
            }
          }
        }
        inp = el('div', 'scw-bid-cr-modal__checkbox-list');
        if (!addRecs.length) {
          inp.appendChild(el('span', 'scw-bid-cr-modal__checkbox-empty', 'No available records'));
        }
        for (var ari = 0; ari < addRecs.length; ari++) {
          var arec = addRecs[ari];
          var aItem = el('div', 'scw-bid-cr-modal__checkbox-item');
          var aInp = document.createElement('input');
          aInp.type = fd.single ? 'radio' : 'checkbox';
          if (fd.single) aInp.name = 'scw-cr-add-radio-' + fd.key;
          aInp.value = arec.id;
          aInp.id = 'scw-cr-add-cb-' + fd.key + '-' + ari;
          if (arec.noBid) aInp.setAttribute('data-no-bid', '1');
          if (arec.rowId) aInp.setAttribute('data-row-id', arec.rowId);
          for (var api = 0; api < addPrefillIds.length; api++) {
            if (addPrefillIds[api] === arec.id) { aInp.checked = true; break; }
          }
          aItem.appendChild(aInp);
          var aCbLabel = document.createElement('label');
          aCbLabel.setAttribute('for', aInp.id);
          var aLblText = (arec.identifier || arec.id) + (arec.noBid ? ' (not on bid)' : '');
          aCbLabel.textContent = aLblText;
          if (arec.noBid) aCbLabel.style.fontStyle = 'italic';
          aItem.appendChild(aCbLabel);
          inp.appendChild(aItem);
        }
      } else if (fd.multiline) {
        inp = document.createElement('textarea');
        inp.className = 'scw-bid-cr-modal__textarea';
        inp.rows = 3;
        if (prefill[fd.key]) inp.value = String(prefill[fd.key]);
      } else if (fd.type === 'select') {
        inp = document.createElement('select');
        inp.className = 'scw-bid-cr-modal__select';
        var blankOpt = document.createElement('option');
        blankOpt.value = '';
        blankOpt.textContent = '\u2014';
        inp.appendChild(blankOpt);
        for (var oi = 0; oi < fd.options.length; oi++) {
          var opt = document.createElement('option');
          opt.value = fd.options[oi];
          opt.textContent = fd.options[oi];
          inp.appendChild(opt);
        }
        if (prefill[fd.key]) inp.value = String(prefill[fd.key]);
      } else {
        inp = document.createElement('input');
        inp.type = fd.type;
        inp.className = 'scw-bid-cr-modal__input';
        if (fd.type === 'number') inp.setAttribute('step', 'any');
        if (prefill[fd.key]) inp.value = fd.type === 'number' ? prefill[fd.key] : String(prefill[fd.key]);
      }
      inputs[fd.key] = inp;
      fRow.appendChild(inp);
      body.appendChild(fRow);
    }

    var notesRow = el('div', 'scw-bid-cr-modal__field');
    notesRow.appendChild(el('label', 'scw-bid-cr-modal__label', 'Notes'));
    var ta = document.createElement('textarea');
    ta.className = 'scw-bid-cr-modal__textarea';
    ta.placeholder = 'Additional details\u2026';
    ta.rows = 2;
    if (existing && existing.changeNotes) ta.value = existing.changeNotes;
    notesRow.appendChild(ta);
    body.appendChild(notesRow);
    modal.appendChild(body);

    var footer = el('div', 'scw-bid-cr-modal__footer');
    footer.appendChild(el('button', 'scw-bid-cr-modal__btn scw-bid-cr-modal__btn--cancel', 'Cancel'));
    footer.lastChild.addEventListener('click', closeModal);
    var addBtn = el('button', 'scw-bid-cr-modal__btn scw-bid-cr-modal__btn--add',
      existing ? 'Update Change Request'
               : (isReinstateModal ? 'Reinstate' : 'Add to Change Request'));
    addBtn.addEventListener('click', function () {
      var product = (inputs.productName ? (inputs.productName.textContent || '').trim() : '') ||
                    params.sowProduct || params.productName || '';
      if (!product) {
        ns.renderToast('Product name is required', 'error');
        return;
      }
      var requested = {};
      var noBidAdds = [];
      for (var k in inputs) {
        var inpEl = inputs[k];
        // Skip display-only fields (not editable)
        if (inpEl.classList && inpEl.classList.contains('scw-bid-cr-modal__display-value')) continue;
        // Connection checkbox/radio list
        if (inpEl.classList && inpEl.classList.contains('scw-bid-cr-modal__checkbox-list')) {
          var addCbs = inpEl.querySelectorAll('input[type="checkbox"]:checked, input[type="radio"]:checked');
          if (addCbs.length) {
            var addSelIds = [], addLabels = [];
            for (var asi = 0; asi < addCbs.length; asi++) {
              addSelIds.push(addCbs[asi].value);
              var addCbLbl = inpEl.querySelector('label[for="' + addCbs[asi].id + '"]');
              var rawLbl = addCbLbl ? addCbLbl.textContent.replace(/\s*\(not on bid\)\s*$/, '') : addCbs[asi].value;
              if (addCbLbl) addLabels.push(rawLbl);
              // Detect noBid selections for reciprocal add-to-bid
              if (addCbs[asi].getAttribute('data-no-bid') === '1') {
                noBidAdds.push({
                  id:    addCbs[asi].value,
                  rowId: addCbs[asi].getAttribute('data-row-id'),
                  label: rawLbl,
                  connKey: k,
                });
              }
            }
            requested[k] = addLabels.join(', ');
            requested[k + 'Ids'] = addSelIds;
          }
          continue;
        }
        var v = (inpEl.value || '').trim();
        if (v) requested[k] = k === 'qty' || k === 'rate' ? parseFloat(v) : v;
      }
      // Use the noBid row ID if available, else generate a pseudo-ID
      var itemRowId = params.rowId || ('new_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5));
      var displayLabel = params.displayLabel || params.sowProduct || product;
      // Reinstate is NOT an add: the bid record already exists and just needs
      // re-linking to the package. addToBid stays FALSE (so it types as a
      // "Pending Change" / revise, not "Add to Bid") and we carry the existing
      // bid record id + a reinstate marker through for Make to re-link.
      // Reinstate identity also survives an edit: when re-opening a pending
      // reinstate CR, the existing item carries reinstate + bidRecordId even
      // if the caller didn't re-pass them.
      var isReinstate = !!params.reinstate || !!(existing && existing.reinstate);
      var reinstateBidId = params.bidRecordId || (existing && existing.bidRecordId) || itemRowId;
      var newItem = {
        rowId:        itemRowId,
        bidRecordId:  isReinstate ? reinstateBidId : null,
        sowItemId:    params.sowItemId || '',
        displayLabel: displayLabel,
        productName:  product,
        addToBid:     isReinstate ? false : true,
        proposalBucket:   params.proposalBucket || '',
        proposalBucketId: params.proposalBucketId || '',
        sortOrder:        params.sortOrder || 0,
        sowMapConn:       params.sowMapConn || '',
        current:      {},
        requested:    requested,
        changeNotes:  ta.value.trim(),
      };
      if (isReinstate) newItem.reinstate = true;
      // Preserve reciprocal metadata when editing a reciprocal add-to-bid item
      if (existing && existing.reciprocal)       newItem.reciprocal = true;
      if (existing && existing.reciprocalSource) newItem.reciprocalSource = existing.reciprocalSource;
      applyRevMeta(newItem, params);

      // Clear old reciprocals from this source before saving (handles edits)
      var isRecipItem = existing && existing.reciprocalSource;
      if (!isRecipItem) clearReciprocalsFromSource(itemRowId);

      addPendingItem(params.pkgId, params.pkgName, params.sowId, params.sowName, newItem, params.surveyId);

      // Create reciprocal add-to-bid for noBid items selected in connection fields
      if (!isRecipItem && noBidAdds.length) {
        for (var nbi = 0; nbi < noBidAdds.length; nbi++) {
          var nba = noBidAdds[nbi];
          var nbaRow = null;
          if (params.gridRows) {
            for (var nri = 0; nri < params.gridRows.length; nri++) {
              if (params.gridRows[nri].id === nba.rowId) { nbaRow = params.gridRows[nri]; break; }
            }
          }
          var nbaProduct = nbaRow ? (nbaRow.sowProduct || nbaRow.productName || nba.label) : nba.label;
          var nbaDisplay = nbaRow ? (nbaRow.displayLabel || nbaProduct) : nba.label;
          // Mirror key: if selected in bidConnDevice, set bidConnTo on the new item
          var nbaMirrorKey = nba.connKey === 'bidConnDevice' ? 'bidConnTo' : 'bidConnDevice';
          var nbaReq = {};
          nbaReq.productName = nbaProduct;
          if (nbaRow && nbaRow.sowQty) nbaReq.qty = nbaRow.sowQty;
          // Pre-fill reciprocal connection: point back to the source
          nbaReq[nbaMirrorKey] = displayLabel || product;
          nbaReq[nbaMirrorKey + 'Ids'] = [itemRowId];
          // Copy source's MDF/IDF to the reciprocal add
          var srcMdfIdf    = requested.bidMdfIdf || '';
          var srcMdfIdfIds = requested.bidMdfIdfIds || [];
          if (srcMdfIdf)          nbaReq.bidMdfIdf    = srcMdfIdf;
          if (srcMdfIdfIds.length) nbaReq.bidMdfIdfIds = srcMdfIdfIds;

          // Reciprocal inherits the source's proposal bucket and sort order
          var nbaSort = 0;
          var nbaBucket = '';
          var nbaBucketId = '';
          if (nbaRow) {
            nbaSort = nbaRow.sortOrder || 0;
            nbaBucket = nbaRow.proposalBucket || '';
            nbaBucketId = nbaRow.proposalBucketId || '';
          }
          var nbaItem2 = {
            rowId:        nba.rowId,
            bidRecordId:  null,
            sowItemId:    nba.rowId,
            displayLabel: nbaDisplay,
            productName:  nbaProduct,
            addToBid:     true,
            proposalBucket:   nbaBucket,
            proposalBucketId: nbaBucketId,
            sortOrder:        nbaSort,
            reciprocal:   true,
            reciprocalSource: itemRowId,
            current:      {},
            requested:    nbaReq,
            changeNotes:  'Add to bid \u2014 connected from ' + (displayLabel || product),
          };
          applyRevMeta(nbaItem2, params);
          addPendingItem(params.pkgId, params.pkgName, params.sowId, params.sowName, nbaItem2, params.surveyId);
        }
        ns.renderToast(noBidAdds.length + ' item(s) will be added to bid', 'info');
      }

      closeModal();
      ns.renderToast(existing ? 'Change request updated' : 'New line item added to change request', 'success');
    });
    footer.appendChild(addBtn);
    modal.appendChild(footer);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    var firstInput = modal.querySelector('input, select, textarea');
    if (firstInput) setTimeout(function () { firstInput.focus(); }, 50);
  }

  // ── Init: rehydrate from sessionStorage immediately ────
  sload();

  // ── Public API ─────────────────────────────────────────
  ns.changeRequests = {
    open:             openChangeModal,
    openRemove:       openRemoveModal,
    openAddItem:      openAddItemModal,
    rehydrate:        rehydrateFromKnack,
    getPending:       function () { return _pending; },
    summarizeItem:    summarizeChanges,
    buildSummaryCard: buildSummaryCard,
    submitForPackage: submitChangeRequest,
    /** Preview the exact submit HTML (what the sub receives) with a
     *  Cancel | Submit footer. */
    preview:          openSubmitPreview,
    clear:            function () { _pending = {}; sclear(); saveToKnack(); triggerRerender(); },
    /** Remove-from-SOW-on-submit plumbing (ClickUp 86bcdrp7m): the hint the
     *  Remove modal shows, the unlink batch itself, and its knobs for tests. */
    sowUnlinkHint:      sowUnlinkHint,
    removeItemsFromSow: removeItemsFromSow,
    planSowUnlinks:     planSowUnlinks,
    unlinkTarget:       unlinkTarget,
    liveSowItemId:      liveSowItemId,
    _buildSubmitPayload: buildSubmitPayload,
    _unlink:            UNLINK,
    /** The last "remove from SOW" run (groups, results, when) — for the console. */
    lastUnlinkReport:   function () { return _lastUnlinkReport; },
    /** Silently add a pending item (no modal). Used by Convert All. */
    addSilent:        function (pkgId, pkgName, sowId, sowName, item, surveyId) {
      addPendingItem(pkgId, pkgName, sowId, sowName, item, surveyId);
    },
    /** Remove a pending item by (pkgId, rowId) — same behavior as the
     *  summary card's "×" dismiss, including the addToBid/reciprocal cleanup.
     *  Exposed so v2's delegated click handler can dismiss a card whose inline
     *  "×" listener is shadowed by the card-level data-action open handler. */
    dismissPendingItem: function (pkgId, rowId) {
      var bucket = _pending[pkgId];
      if (bucket && bucket.items) {
        for (var i = 0; i < bucket.items.length; i++) {
          if (bucket.items[i].rowId === rowId) {
            var it = bucket.items[i];
            if (it.addToBid && it.reciprocalSource) removeAddToBidFromSource(pkgId, it);
            break;
          }
        }
      }
      removePendingItem(pkgId, rowId);
    },
  };

})();
