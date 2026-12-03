/*** BID REVIEW V2 — TRANSFORM ************************************************
 *
 * Lean Phase 1 pivot. Takes records from view_3680 (bids) and builds:
 *
 *   sowGrids: [
 *     {
 *       sowId, sowName,
 *       packages: [{ id, label, name }, ...],   // column axis
 *       rows: [                                   // row axis
 *         { id, sowItem, displayLabel, productName, sortOrder,
 *           cellsByPackage: { pkgId: {id, qty, rate, labor, laborDesc, ...} } }
 *       ]
 *     }
 *   ]
 *
 * This is a copy-and-prune of v1's transform.js — adapters preserved
 * verbatim, but the heavy stuff (eligibility, MDF/IDF L1 grouping,
 * noBid/surveyNoBid row synthesis, payload-only field projection) is
 * deferred until Phase 2. v1's transform stays the source of truth for
 * those concerns; v2 will grow into them.
 ****************************************************************************/
(function () {
  'use strict';

  var ns = window.SCW.bidReviewV2;
  if (!ns || !ns.CONFIG || !ns.CONFIG.fieldKeys) return;

  var FK = ns.CONFIG.fieldKeys;

  // Synthetic grid id used when no real SOW resolves (all-services bid, etc).
  // Exported so card.js can render its SOW column as "No SOW" only.
  var NO_SOW = '__no_sow__';

  // bid record id → SOW line item id; (re)built each buildState() run, read by
  // getMismatches to resolve bid-side connections to SOW line items.
  var _bidToSow = Object.create(null);

  // ── adapters (verbatim from v1's transform.js) ──────────────

  function stripHtml(s) {
    if (s == null || s === '') return '';
    return String(s).replace(/<[^>]*>/g, '').trim();
  }
  function raw(rec, key) {
    var v = rec[key];
    if (v == null) return '';
    if (typeof v === 'object' && v.raw != null) return stripHtml(v.raw);
    return stripHtml(v);
  }
  function rawHtml(rec, key) {
    function asStr(v) {
      if (v == null) return null;
      if (typeof v === 'string') return v.trim();
      if (typeof v === 'object' && v.raw != null) return String(v.raw).trim();
      return null;
    }
    var disp = asStr(rec[key]);
    var rawStr = asStr(rec[key + '_raw']);
    var dispTags = disp && /<[a-z]/i.test(disp);
    var rawTags  = rawStr && /<[a-z]/i.test(rawStr);
    if (dispTags) return disp;
    if (rawTags)  return rawStr;
    return disp || rawStr || '';
  }
  function num(rec, key) {
    var s = raw(rec, key).replace(/[$,]/g, '');
    var n = parseFloat(s);
    return isNaN(n) ? 0 : n;
  }
  function bool(rec, key) {
    var v = raw(rec, key).toLowerCase();
    return v === 'yes' || v === 'true';
  }
  function connectionAll(rec, key) {
    var v = rec[key + '_raw'] || rec[key];
    if (!v) return [];
    if (Array.isArray(v)) return v;
    if (typeof v === 'object') return [v];
    return [];
  }
  function connectionId(rec, key) {
    var c = connectionAll(rec, key);
    return c.length ? (c[0].id || '') : '';
  }
  function connectionLabel(rec, key) {
    var c = connectionAll(rec, key);
    if (c.length) return stripHtml(c[0].identifier || '');
    return stripHtml(rec[key] || '');
  }
  // Every connected identifier (not just the first) — used for multi-value
  // connections like accessories, where each attached record's label matters.
  // ── Designator (drop label: E-001, I-038, RA-E-200) ──────────────────────
  // The label a device carries is server-computed from its drop prefix + drop
  // number (SOW field_1950 from field_2240 + field_1951; survey field_2365
  // from field_2361 + field_2362). Non-device rows render a product-based
  // label there ("NVR (MDF)" / "<recordId> (<mdf>)"), so a label counts as a
  // designator only when it is drop-shaped; otherwise the designator is
  // composed from the prefix identifier + the number (3-digit padded, the
  // rule the computed labels follow) when the record carries them.
  var DROP_LABEL_RE = /^[A-Za-z]{1,6}(?:-[A-Za-z]{1,6})*-?\d{1,5}$/;
  function designatorOfLabel(label) {
    var s = String(label == null ? '' : label).replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ').trim();
    return DROP_LABEL_RE.test(s) ? s : '';
  }
  function composeDesignator(prefix, number) {
    var p = String(prefix == null ? '' : prefix).replace(/<[^>]*>/g, '').trim();
    var n = String(number == null ? '' : number).replace(/[,\s]/g, '');
    if (!p || !/^\d+$/.test(n)) return '';
    return p + (n.length < 3 ? ('000' + n).slice(-3) : n);
  }
  function designatorOf(rec, labelKey, prefixKey, numberKey) {
    return designatorOfLabel(raw(rec, labelKey)) ||
           composeDesignator(connectionLabel(rec, prefixKey), raw(rec, numberKey));
  }
  // Comparison key: case-, whitespace- and zero-padding-insensitive, so
  // "E-001" and "e-1" read as the same designator.
  function designatorKey(d) {
    var s = String(d == null ? '' : d).toLowerCase().replace(/\s+/g, '');
    return s.replace(/(\d+)$/, function (m) { return String(parseInt(m, 10)); });
  }
  function connectionLabels(rec, key) {
    var c = connectionAll(rec, key);
    var out = [];
    for (var i = 0; i < c.length; i++) {
      var lbl = stripHtml((c[i] && c[i].identifier) || '');
      if (lbl) out.push(lbl);
    }
    return out;
  }

  // ── field_2404 is MULTI-VALUED ───────────────────────────────
  // A bid line item's "related SOW line item" connection (field_2404,
  // FK.relatedSowItem) can point at MORE THAN ONE SOW line item. Reading it
  // through connectionId() (first id only) silently dropped every connection
  // past the first — so a bid item linked to line items on two SOWs only ever
  // registered against the first SOW, and the second SOW rendered "× 0 bids"
  // even though bid items genuinely point at its line items. These helpers
  // expose ALL the connected line items and pick the one relevant to a given
  // SOW. For a single-valued connection they behave exactly like the old
  // first-only reads (one id in, same id out), so 1:1 bids are unaffected.
  function relatedSowItemIds(rec) {
    var conns = connectionAll(rec, FK.relatedSowItem);
    var out = [];
    for (var i = 0; i < conns.length; i++) {
      if (conns[i] && conns[i].id) out.push(conns[i].id);
    }
    return out;
  }
  // The SOW line item to key a row by, for the SOW currently being built:
  // prefer the connected line item that belongs to `sowId`; fall back to the
  // first (or '' when none) so off-SOW / no-context callers behave as before.
  function pickSowItemForSow(rec, sowId, sowIdsByItem) {
    var ids = relatedSowItemIds(rec);
    if (!ids.length) return '';
    if (sowId && sowIdsByItem) {
      for (var i = 0; i < ids.length; i++) {
        var m = sowIdsByItem[ids[i]];
        if (m && m[sowId]) return ids[i];
      }
    }
    return ids[0];
  }

  // ── per-SOW pivot ────────────────────────────────────────────

  // ── Change orders (CONFIG.hideChangeOrders) ──────────────────────────
  // A change-order SOW is recognised by the CO suffix on its identifier /
  // name ("1781CO", "SW-1781CO", "60486704913-SW1781CO") or by Type =
  // change order (field_2952) on the next-step SOW grid (view_3918), read
  // off its DOM the way header.js sowTypeText does.
  var CO_LABEL_RE = /\bSW-?\d+\s*CO\b|^\s*\d{2,6}\s*CO(?:\s*$|\s*[-–—:·(])/i;
  function coLabel(txt) { return CO_LABEL_RE.test(stripHtml(txt)); }
  function coIdsFromGrid() {
    var set = Object.create(null);
    try {
      var cfg = window.SCW.bidReview && window.SCW.bidReview.CONFIG;
      var viewKey = (cfg && cfg.nextStepViewKey) || 'view_3918';
      var fld = (cfg && cfg.sowTypeField) || 'field_2952';
      var view = document.getElementById(viewKey);
      var rows = view ? view.querySelectorAll('tbody tr[id]') : [];
      for (var i = 0; i < rows.length; i++) {
        var td = rows[i].querySelector('td.' + fld + ', td[data-field-key="' + fld + '"]');
        if (td && /change\s*order/i.test(stripHtml(td.textContent))) set[rows[i].id] = true;
      }
    } catch (e) { /* no grid */ }
    return set;
  }
  var _coSowIds = Object.create(null);
  /** Is this SOW ref ({id, identifier} / {id, name}) a change order? */
  function isChangeOrderSow(ref, coIds) {
    if (!ref) return false;
    if (coLabel(ref.identifier) || coLabel(ref.name)) return true;
    var set = coIds || _coSowIds;
    return !!(ref.id && set && set[ref.id]);
  }
  function hidesChangeOrders() { return !!(ns.CONFIG && ns.CONFIG.hideChangeOrders); }
  /** Drop change orders from the raw inputs: CO SOW ids are collected (grid
   *  Type + identifier suffix over every SOW ref), then every SOW line item
   *  and bid record whose SOW membership is non-empty and ALL change orders
   *  goes. An item / record on a base SOW as well stays; one on no SOW stays
   *  (it is the removed / orphan machinery's business). */
  function dropChangeOrders(records, sowItems) {
    var SFK = ns.CONFIG.sowItemFieldKeys || {};
    var coIds = coIdsFromGrid();
    function note(refs) {
      for (var i = 0; i < refs.length; i++) {
        if (refs[i] && refs[i].id && coLabel(refs[i].identifier)) coIds[refs[i].id] = true;
      }
    }
    var i;
    for (i = 0; i < records.length; i++)  note(connectionAll(records[i], FK.sow));
    for (i = 0; i < sowItems.length; i++) note(connectionAll(sowItems[i], SFK.sow));
    function allCo(ids) {
      if (!ids.length) return false;
      for (var k = 0; k < ids.length; k++) if (!coIds[ids[k]]) return false;
      return true;
    }
    var itemSows = Object.create(null);
    var keptItems = [], dropped = 0;
    for (i = 0; i < sowItems.length; i++) {
      var it = sowItems[i];
      if (!it || !it.id) continue;
      var sids = connectionAll(it, SFK.sow).map(function (r) { return r && r.id; }).filter(Boolean);
      itemSows[it.id] = sids;
      if (allCo(sids)) { dropped++; continue; }
      keptItems.push(it);
    }
    var keptRecords = [], droppedRecs = 0;
    for (i = 0; i < records.length; i++) {
      var rec = records[i];
      if (!rec) continue;
      var ids = connectionAll(rec, FK.sow).map(function (r) { return r && r.id; }).filter(Boolean);
      var rel = connectionAll(rec, FK.relatedSowItem);
      for (var r2 = 0; r2 < rel.length; r2++) {
        var more = rel[r2] && itemSows[rel[r2].id];
        if (more) ids = ids.concat(more);
      }
      if (allCo(ids)) { droppedRecs++; continue; }
      keptRecords.push(rec);
    }
    _coSowIds = coIds;
    if (ns.CONFIG.debug && (dropped || droppedRecs)) {
      try { console.log('[scw-br-v2] change orders hidden:', dropped, 'line items,', droppedRecs, 'bid records'); } catch (e) {}
    }
    return { records: keptRecords, sowItems: keptItems, coIds: coIds };
  }

  function extractSows(records) {
    var seen = Object.create(null);
    var list = [];
    for (var i = 0; i < records.length; i++) {
      var conns = connectionAll(records[i], FK.sow);
      for (var c = 0; c < conns.length; c++) {
        var id = conns[c].id;
        if (!id || seen[id]) continue;
        seen[id] = 1;
        list.push({ id: id, name: stripHtml(conns[c].identifier || ('SOW ' + list.length)) });
      }
    }
    return list;
  }

  function extractPackages(records) {
    var seen = Object.create(null);
    var list = [];
    for (var i = 0; i < records.length; i++) {
      var conns = connectionAll(records[i], FK.bidPackage);
      for (var c = 0; c < conns.length; c++) {
        var id = conns[c].id;
        if (!id || seen[id]) continue;
        seen[id] = 1;
        list.push({
          id: id,
          label: stripHtml(conns[c].identifier || ('Package ' + (list.length + 1))),
          name: stripHtml(conns[c].identifier || '')
        });
      }
    }
    return list;
  }

  function groupBySow(records, sowIdsByItem) {
    var buckets = Object.create(null);
    for (var i = 0; i < records.length; i++) {
      var rec = records[i];
      // A bid record belongs to a SOW grid when EITHER its own field_2154
      // lists the SOW OR its related SOW line item (field_2404 → view_3921's
      // field_2154) is on the SOW. The line item's membership is
      // authoritative — without it, a record whose bid-side field_2154 has
      // drifted gets dropped from its SOW's matched rows and exiled into the
      // "belong to another SOW" block (naming the very SOW being viewed).
      var sowSet = Object.create(null);
      var conns = connectionAll(rec, FK.sow);
      for (var c = 0; c < conns.length; c++) {
        if (conns[c] && conns[c].id) sowSet[conns[c].id] = true;
      }
      if (sowIdsByItem) {
        // field_2404 multi-valued: union the SOWs of EVERY related line item,
        // not just the first, so a bid item priced against line items on two
        // SOWs buckets into both grids.
        var riConns = connectionAll(rec, FK.relatedSowItem);
        for (var ri = 0; ri < riConns.length; ri++) {
          var siId = riConns[ri] && riConns[ri].id;
          if (siId && sowIdsByItem[siId]) {
            for (var sk in sowIdsByItem[siId]) sowSet[sk] = true;
          }
        }
      }
      for (var sid in sowSet) {
        if (!buckets[sid]) buckets[sid] = [];
        buckets[sid].push(rec);
      }
    }
    return buckets;
  }

  /**
   * Within a SOW bucket, pivot by line-item identity (rows) and bid
   * package (columns). Row identity is the relatedSowItem connection;
   * records without one get their own rec-keyed row.
   */
  function buildRowsForSow(records, sowId, sowIdsByItem) {
    var rowMap = Object.create(null);
    var order  = [];
    for (var i = 0; i < records.length; i++) {
      var rec = records[i];
      // Mirror v1: drop survey-only records (not on any bid AND not
      // connected to a SOW). This keeps row identity (meta.id) identical
      // to v1 so CR buttons dispatched to v1's handlers resolve the row.
      var hasBid = connectionAll(rec, FK.bidPackage).length > 0;
      var hasSow = connectionAll(rec, FK.sow).length > 0;
      if (!hasBid && !hasSow) continue;
      // field_2404 multi-valued: key by the related line item that belongs to
      // THIS SOW (so the same bid record can be a matched row on each SOW it
      // touches, keyed to that SOW's line item). No SOW context → first id.
      var sowItem = pickSowItemForSow(rec, sowId, sowIdsByItem);
      var key = sowItem ? ('sow::' + sowItem) : ('rec::' + rec.id);
      if (!rowMap[key]) { rowMap[key] = { meta: rec, cells: [], sowItem: sowItem }; order.push(key); }
      rowMap[key].cells.push(rec);
    }
    var rows = [];
    for (var j = 0; j < order.length; j++) {
      var bucket = rowMap[order[j]];
      rows.push(buildRow(bucket.meta, bucket.cells, bucket.sowItem));
    }
    rows.sort(function (a, b) {
      return (a.displayLabel || '').localeCompare(b.displayLabel || '');
    });
    return rows;
  }

  // ── Phantom duplicate-row collapse ─────────────────────────────
  // A single SOW line item MUST render as exactly one row per SOW grid.
  // Stale/duplicated hidden-view data (view_3921 SOW membership + MDF
  // lagging behind the authoritative build-SOW state, view_3680 leftover
  // bid records) can otherwise surface the same SOW item twice in one
  // grid — e.g. an on-sow matched row in its real IDF group AND a phantom
  // off-sow twin in a stale MDF group, with the same bid records dupe-
  // stacked in both. Collapse by SOW-item id, keeping the most
  // authoritative row.
  //
  // rowSowRank: how authoritative a row is AS the representation of its
  // SOW line item — on-sow matched (3) beats off-sow matched (2) beats a
  // "removed" row (1) beats a bid-only / other-SOW row (0).
  function rowSowRank(row) {
    if (row.removed) return 1;
    if (row.otherBidItem) return 0;
    return row.offSow ? 2 : 3;
  }
  // dedupeRowsBySowItem: drop rows whose SOW line item is already
  // represented by a kept row. `seen` (sowItem id → {list, idx, rank}) is
  // shared across successive calls so weaker/later lists yield to
  // stronger/earlier ones. With `replace` true a higher-ranked row
  // displaces an earlier weaker one IN PLACE (so on-sow wins over an
  // off-sow twin regardless of encounter order). Rows with no SOW item
  // (true bid-only) never collide and are always kept.
  function dedupeRowsBySowItem(list, seen, replace) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var row = list[i], sid = row && row.sowItem;
      if (!sid) { if (row) out.push(row); continue; }
      var prev = seen[sid];
      if (!prev) {
        out.push(row);
        seen[sid] = { list: out, idx: out.length - 1, rank: rowSowRank(row) };
        continue;
      }
      if (replace) {
        var rk = rowSowRank(row);
        if (rk > prev.rank) { prev.list[prev.idx] = row; prev.rank = rk; }
      }
      // else: SOW item already rendered — drop this duplicate row.
    }
    return out;
  }

  // A bid cell's money for its bid's TOTAL: the primary bid line's labor plus
  // every stacked extra (cell.dupes) — a second bid line item on the same bid
  // pointing at the same SOW item is still a line of that bid, priced on the
  // bid document, so the column total and "matches the SOW" must count it
  // (2026-11-12: bid 413 read $40,025 "matches the SOW" while its document
  // totals $40,160 — a second $135 switch stacked on the SOW item). The cell
  // itself still shows the primary's numbers; the extras show beneath it.
  function cellLaborTotal(cell) {
    if (!cell) return 0;
    var t = Number(cell.labor) || 0;
    if (cell.dupes) {
      for (var i = 0; i < cell.dupes.length; i++) {
        t += (cell.dupes[i] && Number(cell.dupes[i].labor)) || 0;
      }
    }
    return t;
  }

  // ── Orphaned SCW-provided accessory lines (2026-12-03, Darke Metals) ──
  // A bid's accessory line follows its SOW accessory line only through the
  // survey item's field_2404. Delete that SOW line (a mount swapped for
  // another, a camera's default bracket dropped after a model change) and
  // Knack empties field_2404: the bid line stays on the bid, $0, Require Sub
  // Bid No, and used to render as its own "Not on any SOW" row — 15 of them
  // on one bid. Such a line still names its device (REL_parent field_2416),
  // so it folds under that device's row instead: listed in the device's bid
  // cell, counted in a bar above the grid, with one "Take off the bid"
  // action (bid-orphan-cleanup.js → Make 06.09). Only lines that are on no
  // SOW (otherKind 'bid-only'), carry no labor on any bid, say Require Sub
  // Bid = No, and whose parent is a row of this grid fold; everything else
  // stays the row it was. Columns the basis filter hides are skipped.
  function isNoFlag(v) {
    if (v === false) return true;
    if (v == null) return false;
    return /^(no|false)$/i.test(String(v).replace(/<[^>]*>/g, '').trim());
  }
  function foldOrphanAccessories(candidates, allRows, hiddenPkg) {
    var byCell = Object.create(null);
    function index(row) {
      if (!row) return;
      if (row.id && !byCell[row.id]) byCell[row.id] = row;
      var cells = row.cellsByPackage || {};
      for (var p in cells) {
        var c = cells[p];
        if (!c) continue;
        if (c.id && !byCell[c.id]) byCell[c.id] = row;
        if (c.dupes) for (var d = 0; d < c.dupes.length; d++) {
          if (c.dupes[d] && c.dupes[d].id && !byCell[c.dupes[d].id]) byCell[c.dupes[d].id] = row;
        }
      }
    }
    for (var i = 0; i < allRows.length; i++) index(allRows[i]);
    var kept = [], byPkg = Object.create(null), count = 0;
    for (var j = 0; j < candidates.length; j++) {
      var r = candidates[j];
      var parent = (r && r.otherKind === 'bid-only' && r.bidParentId) ? byCell[r.bidParentId] : null;
      var pids = Object.keys((r && r.cellsByPackage) || {}).filter(function (pk) {
        return !(hiddenPkg && hiddenPkg[pk]);
      });
      var priced = false;
      for (var q = 0; q < pids.length; q++) {
        var pc = r.cellsByPackage[pids[q]];
        if (cellLaborTotal(pc) > 0 || (Number(pc && pc.rate) || 0) > 0) { priced = true; break; }
      }
      if (!parent || parent === r || parent.orphanFolded || !pids.length || priced ||
          !isNoFlag(r.requireSubBid)) {
        kept.push(r);
        continue;
      }
      r.orphanFolded = true;
      parent.orphanAcc = parent.orphanAcc || Object.create(null);
      for (var k = 0; k < pids.length; k++) {
        var cell = r.cellsByPackage[pids[k]];
        var entry = {
          id:          cell.id,
          rowId:       r.id,
          label:       r.displayLabel || '',
          productName: cell.productName || r.productName || '',
          qty:         cell.qty,
          parentLabel: parent.displayLabel || '',
          parentRowId: parent.id,
          // The sub's survey note: a line with one is kept (off the bid,
          // detached, SCW note) instead of deleted — Make 06.09's rule.
          notes:       String(cell.notes == null ? '' : cell.notes).trim()
        };
        (parent.orphanAcc[pids[k]] = parent.orphanAcc[pids[k]] || []).push(entry);
        (byPkg[pids[k]] = byPkg[pids[k]] || []).push(entry);
      }
      count++;
    }
    return { kept: kept, byPkg: byPkg, count: count };
  }

  function buildRow(meta, cellRecords, sowItemId) {
    var cellsByPackage = Object.create(null);
    for (var i = 0; i < cellRecords.length; i++) {
      var rec = cellRecords[i];
      var pkgs = connectionAll(rec, FK.bidPackage);
      for (var p = 0; p < pkgs.length; p++) {
        var pid = pkgs[p].id;
        if (!pid) continue;
        if (cellsByPackage[pid]) {
          // COLLISION: another bid record on the SAME package already
          // filled this cell — i.e. two bid line items on one bid both
          // map to this SOW item. We used to silently drop the second
          // (the user never saw it). Instead, record it on the kept
          // cell so the UI can flag the duplication. (Can happen via the
          // "create variant" path mis-linking the new bid item.)
          var keep = cellsByPackage[pid];
          if (!keep.dupes) keep.dupes = [];
          keep.dupes.push({
            id:        rec.id,
            productName: raw(rec, FK.productName),
            qty:       num(rec, FK.qty),
            rate:      num(rec, FK.rate),
            labor:     num(rec, FK.labor),
            laborDesc: rawHtml(rec, FK.laborDesc),
            // EVERY bid package this record is connected to — lets the
            // card tell a true same-bid duplicate (both records live only
            // on this bid → amber defect) from a record that (also)
            // belongs to a DIFFERENT bid, which is reference noise for
            // this bid's comparison, not a defect in it.
            packages:  pkgs.map(function (pk) {
              return { id: pk.id, label: stripHtml(pk.identifier || '') };
            })
          });
          continue;
        }
        cellsByPackage[pid] = {
          id:           rec.id,
          // Bid record's own display label (field_2365) — diffed against the
          // SOW line item's authoritative label so drift is visible per cell.
          label:        raw(rec, FK.displayLabel),
          // The bid line's designator (E-001 …): its label when drop-shaped,
          // else composed from its own prefix + number (field_2361/2362).
          // Shown on every bid cell and diffed against the SOW item's.
          designator:   designatorOf(rec, FK.displayLabel, FK.dropPrefix, FK.dropNumber),
          dropPrefix:   connectionLabel(rec, FK.dropPrefix),
          dropNumber:   raw(rec, FK.dropNumber),
          productName:  raw(rec, FK.productName),
          qty:          num(rec, FK.qty),
          rate:         num(rec, FK.rate),
          labor:        num(rec, FK.labor),
          laborDesc:    rawHtml(rec, FK.laborDesc),
          notes:        raw(rec, FK.notes),
          existCabling: bool(rec, FK.bidExistCabling),
          plenum:       bool(rec, FK.plenum),
          exterior:     bool(rec, FK.exterior),
          conduit:      raw(rec, FK.conduit),
          dropLength:   raw(rec, FK.dropLength),
          // Bid-side connection topology (mirror of the SOW side):
          // field_2380 Connected Devices, field_2381 Connected To.
          connDevice:   connectionAll(rec, FK.bidConnDevice),
          connTo:       connectionLabel(rec, FK.bidConnTo),
          connToId:     connectionId(rec, FK.bidConnTo),
          // Bid record's own MDF/IDF (field_2375). The row is GROUPED by the
          // SOW line item's MDF (field_1946); capturing the bid's copy here
          // lets the bid cell surface + diff the location the BID assigned
          // when it placed the item under a different MDF/IDF than the SOW.
          mdfIdf:       connectionLabel(rec, FK.mdfIdf),
          mdfIdfId:     connectionId(rec, FK.mdfIdf)
        };
      }
    }
    return {
      id:           meta.id,
      // Resolved per-SOW by the caller (multi-valued field_2404); falls back to
      // the first related line item for off-SOW / no-context callers.
      sowItem:      (sowItemId != null) ? sowItemId : connectionId(meta, FK.relatedSowItem),
      parentId:     connectionId(meta, 'field_2464'),
      // The BID line's own parent (survey item REL_parent field_2416, view_3680).
      // Read for the orphaned-accessory fold below: a bid line whose SOW line
      // was deleted still names its device here.
      bidParentId:  connectionId(meta, 'field_2416'),
      requireSubBidSow: raw(meta, 'field_2479'),
      displayLabel: raw(meta, FK.displayLabel),
      productName:  raw(meta, FK.productName),
      sortOrder:    num(meta, FK.sortOrder),
      requireSubBid: raw(meta, FK.requireSubBid),
      // A bid-side row (view_3680) that has a SOW connection but ZERO bid
      // cells is "surveyed but not on any bid" → NOT ON BID treatment.
      // The bid RECORD still exists (just unlinked from a package), so we
      // snapshot its bid-side detail to display in the cut-out cell.
      surveyNoBid:  Object.keys(cellsByPackage).length === 0,
      detail: (Object.keys(cellsByPackage).length === 0) ? {
        side:    'BID',
        product: raw(meta, FK.productName),
        qty:     num(meta, FK.qty),
        rate:    num(meta, FK.rate),
        fee:     num(meta, FK.labor),
        desc:    rawHtml(meta, FK.laborDesc)
      } : null,
      noBid:        false,
      offSow:       false,
      mdfIdf:           connectionLabel(meta, FK.mdfIdf),
      mdfIdfId:         connectionId(meta, FK.mdfIdf),
      proposalBucket:   connectionLabel(meta, FK.proposalBucket),
      proposalBucketId: connectionId(meta, FK.proposalBucket),
      // SOW-side values for DIFF comparison — read from the bid record
      // (meta, view_3680), NOT view_3921. Mirrors v1 exactly: the product
      // comparison basis is field_1958 (sowProduct) on the bid record, not
      // the field_1949 connection v2 DISPLAYS in the SOW cell.
      sowProduct:    connectionLabel(meta, FK.sowProduct) || raw(meta, FK.sowProduct),
      sowLaborDesc:  rawHtml(meta, FK.sowLaborDesc),
      sowFee:        num(meta, FK.sowFee),
      // Per-item survey note lives on the bid record (field_2412), v1 parity.
      surveyNotes:   raw(meta, FK.notes),
      cellsByPackage: cellsByPackage
    };
  }

  // ── grouping (L1 = MDF/IDF; no L2 sub-headers) ─────────────
  //
  // L1 by MDF/IDF label only — proposal-bucket sub-headers were removed
  // so each MDF/IDF group is one flat list. Within the list, accessory
  // child rows (field_2464 parent) are woven in DIRECTLY beneath their
  // parent item; everything else keeps sort-order / label order. When no
  // row has an mdfIdf value, returns a single "__all__" group.

  // Order rows so each accessory follows its parent. Top-level rows sort
  // by sortOrder then displayLabel; an accessory whose parent isn't in
  // this group is treated as top-level so it never disappears.
  // Require Sub Bid (field_2479, the SOW line-item flag — NOT field_2478,
  // which is the bid record's flag) explicitly No/false. Mirrors the v2
  // worksheet's isRequireSubBidNoOrFalse: a row with a field_2464 parent +
  // this flag No is a child-only accessory, hidden from the grid (shown only
  // under its parent), regardless of proposal bucket.
  function isRequireSubBidNo(row) {
    var v = row && row.requireSubBidSow;
    if (v === false) return true;
    if (v == null) return false;
    var s = v.toString().replace(/<[^>]*>/g, '').trim().toLowerCase();
    return s === 'no' || s === 'false';
  }

  function weaveAccessories(rows) {
    // field_2464 (parentId) points at the parent SOW LINE ITEM id. Bid-
    // backed rows key on the bid-record id (row.id) with the SOW-item id in
    // row.sowItem, so match the parent by sowItem first, then id.
    var bySow = Object.create(null), byId = Object.create(null);
    for (var i = 0; i < rows.length; i++) {
      var rr = rows[i];
      if (!rr) continue;
      if (rr.sowItem) bySow[rr.sowItem] = rr;
      if (rr.id) byId[rr.id] = rr;
    }
    function keyOf(r) { return r.sowItem || r.id; }
    // The parent pointer lives on the SOW LINE ITEM (field_2464, view_3921).
    // A bid-backed row's own parentId was read off the BID record, which has
    // no such field — so every Require-Sub-Bid=Yes accessory on a bid came
    // through with parentId '' and floated to the top of its MDF group as a
    // stray top-level row instead of nesting under its parent (the DPS /
    // REX rows above AC-001 on the reconcile page). Read the SOW record
    // first (attached by buildState before groupRows runs), then fall back
    // to the row's own value (SOW-backed rows set it from the line item).
    function parentIdOf(r) {
      var pid = '';
      if (r.sowFullRecord) pid = connectionId(r.sowFullRecord, 'field_2464') || '';
      return pid || r.parentId || '';
    }
    function parentOf(r) {
      var pid = parentIdOf(r);
      if (!pid) return null;
      var p = bySow[pid] || byId[pid] || null;
      return (p && p !== r) ? p : null;
    }
    function cmp(a, b) {
      var sa = a.sortOrder || 0, sb = b.sortOrder || 0;
      if (sa !== sb) return sa - sb;
      return (a.displayLabel || '').localeCompare(b.displayLabel || '');
    }
    var childrenByKey = Object.create(null);
    var topLevel = [];
    for (var j = 0; j < rows.length; j++) {
      var r = rows[j];
      var p = parentOf(r);
      if (p) {
        var pk = keyOf(p);
        (childrenByKey[pk] = childrenByKey[pk] || []).push(r);
        r.isAccessory = true;   // card.js draws the parent → accessory connector
        r.parentKey   = pk;     // the parent row's key (sowItem || id) — lets
                                // card.js tell consecutive siblings apart
        r.parentLabel = (p.sowItemData && p.sowItemData.productName) ||
                        p.productName || p.displayLabel || '';
      } else {
        topLevel.push(r);
      }
    }
    topLevel.sort(cmp);
    for (var k in childrenByKey) childrenByKey[k].sort(cmp);
    var out = [];
    var seen = Object.create(null);
    function emit(row) {
      var rk = keyOf(row);
      if (seen[rk]) return;
      seen[rk] = true;
      out.push(row);
      var kids = childrenByKey[rk];
      if (kids) for (var c = 0; c < kids.length; c++) emit(kids[c]);
    }
    for (var t = 0; t < topLevel.length; t++) emit(topLevel[t]);
    // Safety net: append any row not yet emitted (e.g. a parent cycle).
    for (var m = 0; m < rows.length; m++) {
      if (rows[m] && !seen[keyOf(rows[m])]) out.push(rows[m]);
    }
    return out;
  }

  // No-MDF rows are routed to a synthetic L1 by proposal-bucket text, just
  // like the device worksheet (groups.js): "service" → Project Wide
  // Services, "assumption" → Project Wide Assumptions, else Unassigned.
  // Licenses (LICENSE_BUCKET_ID / a bucket named "License…") get their own
  // "Licenses" L1 whatever the record's MDF/IDF says — a license is not
  // installed anywhere — last of all, as on the worksheet (2026-10-13:
  // view_3921 no longer filters the License bucket out).
  var LICENSE_BUCKET_ID = '645554dce6f3a60028362a6a';
  var LICENSE_L1        = 'Licenses';
  function isLicenseRow(row) {
    if (!row) return false;
    if (row.proposalBucketId === LICENSE_BUCKET_ID) return true;
    return /^\s*licen[cs]e/i.test(String(row.proposalBucket || ''));
  }
  function syntheticL1ForBucket(bucketLabel) {
    var lc = String(bucketLabel || '').toLowerCase();
    if (/^\s*licen[cs]e/.test(lc))       return LICENSE_L1;
    if (lc.indexOf('service') !== -1)    return 'Project Wide Services';
    if (lc.indexOf('assumption') !== -1) return 'Project Wide Assumptions';
    return 'Unassigned';
  }
  // Sort rank: real MDF/IDF first (alpha), then the synthetic groups last,
  // licenses after everything.
  function l1Rank(label) {
    if (label === 'Project Wide Services')    return 1;
    if (label === 'Project Wide Assumptions') return 2;
    if (label === 'Unassigned')               return 3;
    if (label === LICENSE_L1)                 return 4;
    return 0;
  }

  // groupRows builds the L1 (MDF/IDF) tree. `removedRows` (optional) are
  // bucketed by the SAME MDF/IDF key and attached to their location's L1
  // as a default-collapsed "Removed" subgroup — so a removed item shows
  // under the location it was removed from, not in one consolidated pile.
  // A location that has ONLY removed items still gets its L1 (with just
  // the removed subgroup inside).
  function groupRows(rows, removedRows) {
    removedRows = removedRows || [];
    var mdfMap = Object.create(null);
    var removedMap = Object.create(null);
    var mdfOrder = [];
    function keyOf(r) {
      if (isLicenseRow(r)) return LICENSE_L1;   // never under an MDF/IDF
      return r.mdfIdf || syntheticL1ForBucket(r.proposalBucket);
    }
    function ensure(k) {
      if (!mdfMap[k]) { mdfMap[k] = []; removedMap[k] = []; mdfOrder.push(k); }
    }
    for (var j = 0; j < rows.length; j++) {
      var r = rows[j]; var k = keyOf(r); ensure(k); mdfMap[k].push(r);
    }
    for (var rm = 0; rm < removedRows.length; rm++) {
      var rr = removedRows[rm]; var rk = keyOf(rr); ensure(rk); removedMap[rk].push(rr);
    }
    mdfOrder.sort(function (a, b) {
      var ra = l1Rank(a), rb = l1Rank(b);
      if (ra !== rb) return ra - rb;
      return a.localeCompare(b);
    });

    var groups = [];
    for (var gi = 0; gi < mdfOrder.length; gi++) {
      var mdfKey = mdfOrder[gi];
      var mdfRows = mdfMap[mdfKey];
      var rmRows  = removedMap[mdfKey];
      var mdfIdfId = '';
      for (var fi = 0; fi < mdfRows.length; fi++) {
        if (mdfRows[fi].mdfIdfId) { mdfIdfId = mdfRows[fi].mdfIdfId; break; }
      }
      if (!mdfIdfId) {
        for (var fr = 0; fr < rmRows.length; fr++) {
          if (rmRows[fr].mdfIdfId) { mdfIdfId = rmRows[fr].mdfIdfId; break; }
        }
      }
      var subgroups = [];
      if (rmRows.length) {
        // Label honestly: a row lands here either because it's on nothing at
        // all, or because its only bid cells sit on basis-hidden columns
        // (hiddenBidOnly — still live on another, undisplayed bid).
        var rmHusks = 0;
        for (var rh = 0; rh < rmRows.length; rh++) {
          if (rmRows[rh].hiddenBidOnly) rmHusks++;
        }
        var rmLabel = 'Removed — no longer on any SOW or bid';
        if (rmHusks === rmRows.length) {
          rmLabel = 'Not on this SOW or displayed bid — still on another bid';
        } else if (rmHusks) {
          rmLabel = 'Removed — not on this SOW or displayed bid';
        }
        subgroups.push({
          key:              mdfKey + '::removed',
          label:            rmLabel,
          rows:             rmRows,
          removedItems:     true,
          defaultCollapsed: true
        });
      }
      var isLicenseGroup = (mdfKey === LICENSE_L1);
      groups.push({
        key: mdfKey, label: mdfKey,
        // The Licenses group is a bucket, not a place: no location record to
        // manage, no survey notes / photos band, whatever MDF a license
        // record happens to carry.
        mdfIdfId: isLicenseGroup ? '' : mdfIdfId,
        licenseItems: isLicenseGroup,
        level: 1, rows: weaveAccessories(mdfRows), subgroups: subgroups
      });
    }
    return groups;
  }

  // ── "NO BID" rows from unbid SOW items (view_3921) ──────────
  //
  // Ported from v1's buildNoBidRows. A SOW line item (view_3921) that
  // is connected to a SOW but has no bid-side record at all is a "NOT
  // SURVEYED / not on any bid" row. We synthesize a row for it keyed by
  // SOW so it renders cut-out cells across every bid column with an
  // "+ Add to bid" action. Returns { sowId: [row, ...] }.
  function buildNoBidRows(sowItems) {
    var SFK = ns.CONFIG.sowItemFieldKeys || {};
    var bySow = Object.create(null);
    var list = sowItems || [];
    for (var i = 0; i < list.length; i++) {
      var rec = list[i];
      if (!rec || !rec.id) continue;
      var conns = connectionAll(rec, SFK.sow);
      if (!conns.length) continue;
      for (var c = 0; c < conns.length; c++) {
        var sowId = conns[c].id;
        if (!sowId) continue;
        if (!bySow[sowId]) bySow[sowId] = [];
        bySow[sowId].push({
          id:               rec.id,
          sowItem:          rec.id,                 // it IS a SOW item
          parentId:         connectionId(rec, 'field_2464'),
          requireSubBidSow: raw(rec, 'field_2479'),
          displayLabel:     raw(rec, SFK.displayLabel) || connectionLabel(rec, SFK.product),
          productName:      raw(rec, SFK.productName),
          sortOrder:        num(rec, SFK.sortOrder),
          requireSubBid:    raw(rec, FK.requireSubBid),
          mdfIdf:           connectionLabel(rec, SFK.mdfIdf),
          mdfIdfId:         connectionId(rec, SFK.mdfIdf),
          proposalBucket:   connectionLabel(rec, SFK.proposalBucket),
          proposalBucketId: connectionId(rec, SFK.proposalBucket),
          // No bid record at all.
          cellsByPackage:   Object.create(null),
          noBid:            true,
          surveyNoBid:      false,
          offSow:           false,
          // Diff basis (unused for noBid cells, kept for shape parity).
          sowProduct:       connectionLabel(rec, SFK.product) || raw(rec, SFK.productName),
          sowLaborDesc:     rawHtml(rec, SFK.laborDesc),
          sowFee:           num(rec, SFK.fee),
          surveyNotes:      raw(rec, SFK.notes)
        });
      }
    }
    return bySow;
  }

  // Index bid-package records (view_3573) by id → { bidStatus, bidName,
  // pdfUrl, pdfFilename }. Ported from v1's buildPkgInfoMap.
  function buildPkgInfoMap(bidPackages) {
    var map = Object.create(null);
    if (!bidPackages || !bidPackages.length) return map;
    for (var i = 0; i < bidPackages.length; i++) {
      var rec = bidPackages[i];
      if (!rec || !rec.id) continue;
      var info = {};

      var bidStatus = '';
      var bsRaw = rec[FK.bidStatus + '_raw'];
      if (Array.isArray(bsRaw) && bsRaw.length && bsRaw[0].identifier) {
        bidStatus = stripHtml(bsRaw[0].identifier);
      } else if (bsRaw && typeof bsRaw === 'object' && bsRaw.identifier) {
        bidStatus = stripHtml(bsRaw.identifier);
      } else if (typeof bsRaw === 'string') {
        bidStatus = stripHtml(bsRaw);
      }
      if (!bidStatus) bidStatus = stripHtml(rec[FK.bidStatus] || '');
      if (bidStatus) info.bidStatus = bidStatus;

      if (FK.bidName) {
        var bidName = raw(rec, FK.bidName);
        if (bidName) info.bidName = bidName;
      }

      // Subcontractor identity (connection on the bid package). DORMANT
      // until CONFIG.fieldKeys.bidSub names the field AND the column is
      // exposed on view_3573 — then the comparison-grid column headers show
      // the sub's company name instead of the bid label.
      if (FK.bidSub) {
        var subConns = connectionAll(rec, FK.bidSub);
        var subNm = (subConns.length && subConns[0])
          ? stripHtml(String(subConns[0].identifier || '')) : '';
        if (!subNm) subNm = stripHtml(String(rec[FK.bidSub] || ''));
        if (subNm) info.subName = subNm;
      }

      // REL_SOW on the bid package (field_2387). Gates which SOW grids this bid
      // appears on: a bid tied to a sibling SOW must NOT show on other SOWs'
      // grids (v1 parity) — without this, a bid for SOW-A leaks onto SOW-B's
      // grid and dumps all its SOW-A items into "belong to another SOW".
      if (FK.bidSow) {
        var bidSowIds = [];
        var bsConns = connectionAll(rec, FK.bidSow);
        for (var bsi = 0; bsi < bsConns.length; bsi++) {
          if (bsConns[bsi] && bsConns[bsi].id) bidSowIds.push(bsConns[bsi].id);
        }
        info.bidSowIds = bidSowIds;
      }

      var rawPdf = rec[FK.bidPdf + '_raw'] || rec[FK.bidPdf];
      if (rawPdf) {
        if (typeof rawPdf === 'object' && rawPdf.url) {
          info.pdfUrl = rawPdf.url; info.pdfFilename = rawPdf.filename || '';
        } else if (typeof rawPdf === 'string') {
          var m  = rawPdf.match(/href="([^"]+)"/);
          var fn = rawPdf.match(/>([^<]+)<\/a>/);
          if (m) { info.pdfUrl = m[1]; info.pdfFilename = fn ? fn[1] : ''; }
        }
      }

      map[rec.id] = info;
    }
    return map;
  }

  function buildState(records, sowItems, bidPackages) {
    records  = records  || [];
    sowItems = sowItems || [];
    var hideCo = hidesChangeOrders();
    if (hideCo) {
      var cof = dropChangeOrders(records, sowItems);
      records = cof.records; sowItems = cof.sowItems;
    } else {
      _coSowIds = Object.create(null);
    }
    var sows = extractSows(records);
    // A kept (mixed) bid record can still name a change order — no grid for it.
    if (hideCo) sows = sows.filter(function (sw) { return !isChangeOrderSow(sw); });
    // Also surface SOWs reachable through the SOW line items (view_3921): a bid
    // record's own field_2154 can be empty while its related line item IS on a
    // SOW (the line item is authoritative — same rule groupBySow uses). Without
    // this, a bid set whose SOW link lives only on the line items renders 0 SOW
    // grids even though the SOW has items to review.
    (function unionSowsFromItems() {
      var _SFK0 = ns.CONFIG.sowItemFieldKeys || {};
      var seen = Object.create(null);
      for (var s = 0; s < sows.length; s++) seen[sows[s].id] = true;
      var items = sowItems || [];
      for (var j = 0; j < items.length; j++) {
        var conns = connectionAll(items[j], _SFK0.sow);
        for (var c = 0; c < conns.length; c++) {
          var id = conns[c] && conns[c].id;
          if (!id || seen[id]) continue;
          seen[id] = true;
          if (hideCo && isChangeOrderSow(conns[c])) continue;
          sows.push({ id: id, name: stripHtml(conns[c].identifier || ('SOW ' + sows.length)) });
        }
      }
    })();
    // Deterministic section order: by the SOW's increment number, low →
    // high. Without this, sections rendered in ENCOUNTER order — whatever
    // order the bid records loaded in — which could shuffle between page
    // loads. Key = the digits of the SW#### token (fallback: the last
    // number in the identifier); a CO lands right after its base SOW via
    // the string tiebreak; no number at all sinks to the end. The
    // synthetic "Bid items (no matching SOW)" grid is pushed AFTER this
    // sort, so it always stays last.
    function sowIncrement(name) {
      var s = String(name || '');
      var m = s.match(/SW-?(\d+)/i);
      if (!m) m = s.match(/(\d+)(?!.*\d)/);
      return m ? parseInt(m[1], 10) : Infinity;
    }
    sows.sort(function (a, b) {
      var ka = sowIncrement(a.name), kb = sowIncrement(b.name);
      if (ka !== kb) return ka - kb;
      return String(a.name).localeCompare(String(b.name));
    });
    // bid record id → its SOW line item id (field_2404 relatedSowItem). Lets
    // the connected-device / connected-to diff resolve a bid record's
    // connections (field_2380/2381 point at OTHER bid records) to SOW line
    // items, so both sides compare in the same id space — not by mismatched
    // display labels ("…Extended Transmission" vs "…Ex").
    _bidToSow = Object.create(null);
    for (var _bti = 0; _bti < records.length; _bti++) {
      var _btr = records[_bti];
      if (_btr && _btr.id) _bidToSow[_btr.id] = connectionId(_btr, FK.relatedSowItem);
    }
    var sowNameById = Object.create(null);
    for (var sni = 0; sni < sows.length; sni++) sowNameById[sows[sni].id] = sows[sni].name;
    // SOW line item → its OWN SOW membership (field_2154). Built before
    // groupBySow so a matched bid record buckets into the SOW(s) its line
    // item belongs to, even when the bid record's own field_2154 has drifted.
    var _SFK = ns.CONFIG.sowItemFieldKeys || {};
    var sowIdsByItem = Object.create(null);
    var _siList = sowItems || [];
    for (var _q = 0; _q < _siList.length; _q++) {
      var _sq = _siList[_q];
      if (!_sq || !_sq.id) continue;
      var _qc = connectionAll(_sq, _SFK.sow);
      var _qm = Object.create(null);
      for (var _qj = 0; _qj < _qc.length; _qj++) {
        if (_qc[_qj] && _qc[_qj].id) _qm[_qc[_qj].id] = true;
      }
      sowIdsByItem[_sq.id] = _qm;
    }
    var buckets = groupBySow(records, sowIdsByItem);
    var pkgInfo = buildPkgInfoMap(bidPackages);

    // Fallback: surface bid items that land on NO real SOW grid so they are
    // never silently dropped. A bid record is "covered" when its bid package
    // touches at least one real SOW — then it shows in that SOW's grid, either
    // as a matched row or as an "other item" ("+ Add to SOW"). Records on a
    // package that touches NO real SOW have no column anywhere and would
    // otherwise disappear entirely (the user sees the SOW line items as
    // "NOT ON BID" rows but none of the bid items). Collect them into one
    // synthetic "Bid items (no matching SOW)" grid — columns = packages,
    // rows = bid line items — appended last.
    //
    // This fires whenever such orphan packages exist, NOT only when there are
    // zero real SOWs. Deriving SOW grids from the line items (unionSowsFromItems
    // above) means real SOWs can be present while a given bid package still
    // matches none of them; the old `sows.length === 0` gate let those orphan
    // bids vanish. (When there ARE zero real SOWs every package is uncovered,
    // so this reduces to the original all-services behavior.)
    var SYN_SOW = NO_SOW;
    (function buildSyntheticOrphanGrid() {
      var realSowSet = Object.create(null);
      for (var rs = 0; rs < sows.length; rs++) realSowSet[sows[rs].id] = true;

      // Does a bid record touch ANY real SOW? Same rule as groupBySow: the
      // record's own field_2154, OR its related SOW line item's field_2154.
      function touchesAnyRealSow(rec) {
        var sc = connectionAll(rec, FK.sow);
        for (var x = 0; x < sc.length; x++) {
          if (sc[x] && sc[x].id && realSowSet[sc[x].id]) return true;
        }
        // field_2404 multi-valued: any related line item on any real SOW.
        var ids = relatedSowItemIds(rec);
        for (var i = 0; i < ids.length; i++) {
          var m = sowIdsByItem[ids[i]];
          if (m) { for (var sk in m) { if (realSowSet[sk]) return true; } }
        }
        return false;
      }

      // Group bid-package records; a package is covered if ANY of its records
      // touches a real SOW (so a partially-linked package isn't synthesized —
      // its unlinked records already show as "other items" on the real grid).
      var pkgRecs = Object.create(null);
      var pkgCovered = Object.create(null);
      for (var o = 0; o < records.length; o++) {
        var r = records[o];
        if (!r || !r.id) continue;
        var pkgs = connectionAll(r, FK.bidPackage);
        if (!pkgs.length) continue;
        var touches = touchesAnyRealSow(r);
        for (var p = 0; p < pkgs.length; p++) {
          var pid = pkgs[p].id;
          if (!pid) continue;
          (pkgRecs[pid] = pkgRecs[pid] || []).push(r);
          if (touches) pkgCovered[pid] = true;
        }
      }

      // Orphan records = on a package NO record of which touches a real SOW.
      var orphanRecs = [];
      var seenOrphan = Object.create(null);
      for (var pid2 in pkgRecs) {
        if (pkgCovered[pid2]) continue;
        var list = pkgRecs[pid2];
        for (var rj = 0; rj < list.length; rj++) {
          if (seenOrphan[list[rj].id]) continue;
          seenOrphan[list[rj].id] = true;
          orphanRecs.push(list[rj]);
        }
      }

      if (ns.CONFIG.debug && orphanRecs.length) {
        try {
          console.log('[scw-br-v2] synthetic orphan grid', {
            realSows: sows.length,
            orphanBidRecords: orphanRecs.length
          });
        } catch (e) {}
      }

      if (orphanRecs.length) {
        sows.push({ id: SYN_SOW, name: 'Bid items (no matching SOW)' });
        buckets[SYN_SOW] = orphanRecs;
      }
    })();

    // Index SOW items by id for fast per-row lookup. The row carries a
    // `sowItem` id from the bid record's field_2404 (relatedSowItem);
    // we use it to attach the SOW-side product / qty / fee / desc so
    // each row reads as "this SOW line item, compared across these bids".
    var SFK = ns.CONFIG.sowItemFieldKeys || {};
    var sowItemIndex = Object.create(null);
    var sowFullByItem = Object.create(null); // keeps the raw record for expand-panel use
    var sowItemList = sowItems || [];

    // Authoritative Connected Devices. field_1957 (parent forward list) and
    // field_2197 (child back-pointer) are SEPARATE fields kept aligned only
    // by the cascade (CLAUDE.md Known Issue #12), so the forward list can
    // read stale (e.g. one device) while children still point here. Mirror
    // worksheet-v2's detailConnectedDevices: union the forward list with
    // every item whose Connected To points back at the parent — the
    // collapsed row then matches the expand panel's count, and the
    // connDevice diff compares bids against the authoritative set.
    var connBackIdx = Object.create(null);
    var sowItemById = Object.create(null);
    for (var bp = 0; bp < sowItemList.length; bp++) {
      var brec = sowItemList[bp];
      if (!brec || !brec.id) continue;
      sowItemById[brec.id] = brec;
      var pid = connectionId(brec, SFK.connTo);
      if (!pid) continue;
      (connBackIdx[pid] = connBackIdx[pid] || []).push({
        id: brec.id,
        identifier: raw(brec, SFK.displayLabel) ||
                    connectionLabel(brec, SFK.product) || brec.id
      });
    }
    // SOW membership ({id, label} per SOW) of a connected device, read off the
    // device's OWN field_2154 record. null when the device record isn't loaded
    // (renderer then skips SOW tagging for that entry).
    function deviceSows(devId) {
      var drec = sowItemById[devId];
      if (!drec) return null;
      var conns = connectionAll(drec, SFK.sow);
      var out = [];
      for (var i = 0; i < conns.length; i++) {
        if (conns[i] && conns[i].id) {
          out.push({ id: conns[i].id, label: String(conns[i].identifier || conns[i].id) });
        }
      }
      return out;
    }
    function connDeviceUnion(rec) {
      var seen = Object.create(null);
      var out = [];
      function add(entry) {
        if (!entry || !entry.id || seen[entry.id]) return;
        // A record can never be its own connected device — a self-pointing
        // field_2197 (cascade drift) otherwise lists + counts the record in
        // its OWN Connected list. init.js's expand-panel union already skips
        // self; mirror it here.
        if (entry.id === rec.id) return;
        seen[entry.id] = true;
        out.push({ id: entry.id, identifier: entry.identifier, sows: deviceSows(entry.id) });
      }
      var fwd = connectionAll(rec, SFK.connDevice);
      for (var f = 0; f < fwd.length; f++) add(fwd[f]);
      var kids = connBackIdx[rec.id] || [];
      for (var k = 0; k < kids.length; k++) add(kids[k]);
      return out;
    }
    for (var si = 0; si < sowItemList.length; si++) {
      var s = sowItemList[si];
      if (!s || !s.id) continue;
      sowFullByItem[s.id] = s;
      // Authoritative SOW membership: the SOW item's own field_2154
      // connections. A bid row can still appear under a SOW via the BID
      // record's connection after the line item was disconnected —
      // comparing against this set flags those "not on this SOW" rows.
      var sowConns = connectionAll(s, SFK.sow);
      var sowIds = Object.create(null);
      for (var sc = 0; sc < sowConns.length; sc++) {
        if (sowConns[sc] && sowConns[sc].id) sowIds[sowConns[sc].id] = true;
      }
      sowItemIndex[s.id] = {
        id:          s.id,
        sowIds:      sowIds,
        // Read the product connection FIRST. On view_3921, field_1958
        // ("stored product name") renders as a concatenation of the
        // line item's product AND its mounting accessories with no
        // separator — so `raw(s, field_1958)` produces unusable
        // garbage like "Pole Mount BracketRound Electrical Box Mount".
        // The connection on field_1949 holds just the single product
        // identifier, which is what we actually want here.
        productName: connectionLabel(s, SFK.product) || raw(s, SFK.productName),
        qty:         num(s, SFK.qty),
        fee:         num(s, SFK.fee),
        installFee:  num(s, SFK.installFee),
        equipmentTotal: num(s, SFK.equipmentTotal),
        laborDesc:   rawHtml(s, SFK.laborDesc),
        // The product's catalog description (stored copy, field_1962) — the
        // SOW cell shows it under the product name on service rows when the
        // view serves the column (productized services, 2026-10-23).
        productDesc: SFK.productDesc ? rawHtml(s, SFK.productDesc) : '',
        displayLabel: raw(s, SFK.displayLabel),
        // The SOW line item's designator — field_1950 when drop-shaped, else
        // composed from its prefix + number (field_2240 / field_1951).
        designator:  designatorOf(s, SFK.displayLabel, SFK.dropPrefix, SFK.dropNumber),
        dropPrefix:  connectionLabel(s, SFK.dropPrefix),
        dropNumber:  raw(s, SFK.dropNumber),
        surveyNotes: raw(s, SFK.notes),
        scwNotes:    raw(s, SFK.scwNotes),
        // Attached accessories (field_2207, "REL_Accessories" — the parent's
        // OWN forward connection, not the per-accessory field_2464 back-
        // pointer worksheet-v2 prefers). Accessory RECORDS are filtered out
        // of view_3921 entirely (see warnings.js), so there's no child-side
        // list to scan here — this text field is the only signal available
        // on this grid. field_1958 ("stored product name") is NOT usable for
        // this — it concatenates product + accessory names with no
        // separator (see the productName comment above).
        accessories: connectionLabels(s, SFK.accessories),
        mdfIdf:      connectionLabel(s, SFK.mdfIdf),
        mdfIdfId:    connectionId(s, SFK.mdfIdf),
        proposalBucket: connectionLabel(s, SFK.proposalBucket),
        proposalBucketId: connectionId(s, SFK.proposalBucket),
        // Connection topology for the comparison cells. An NVR/switch has
        // connDevice (field_1957) populated (its cameras); a camera/reader
        // has connTo (field_2197) populated (its NVR) — the cell renders
        // whichever is present, so each device shows the appropriate field.
        connDevice:     connDeviceUnion(s),
        connTo:         connectionLabel(s, SFK.connTo),
        connToId:       connectionId(s, SFK.connTo),
        // SOW membership of the Connected To parent — same {id,label} shape
        // as connDevice[].sows, for the renderer's SOW tagging.
        connToSows:     (function (pid) { return pid ? deviceSows(pid) : null; })(connectionId(s, SFK.connTo)),
        // Cabling attributes for the comparison cells (cam/reader). Diffed
        // against the bid record's own cabling fields in getMismatches.
        existCabling:   bool(s, SFK.existCabling),
        plenum:         bool(s, SFK.plenum),
        exterior:       bool(s, SFK.exterior),
        conduit:        raw(s, SFK.conduit),
        dropLength:     raw(s, SFK.dropLength)
      };
    }

    // Accessory money rollup — each parent's attached accessories'
    // equipment + install fee, aggregated from the CHILDREN's own
    // field_2464 back-pointer (authoritative per CLAUDE.md Known Issue
    // #12 — the parent's forward field_2207 list can go stale).
    // Accessories never render as rows on this grid (they ride their
    // parents), so this is how their money surfaces on the parent row
    // (card.js renders "+ Acc Equip / + Acc Install" from these). The
    // SOW header Install total is unaffected — it already sums every
    // item from the index individually, accessories included.
    if (SFK.accessoryParent) {
      for (var ari = 0; ari < sowItemList.length; ari++) {
        var arec = sowItemList[ari];
        if (!arec || !arec.id) continue;
        var apId = connectionId(arec, SFK.accessoryParent);
        if (!apId || !sowItemIndex[apId]) continue;
        var aEntry = sowItemIndex[arec.id];
        if (!aEntry) continue;
        var apar = sowItemIndex[apId];
        apar.accEquip   = (apar.accEquip   || 0) + (aEntry.equipmentTotal || 0);
        apar.accInstall = (apar.accInstall || 0) + (aEntry.installFee || 0);
      }
    }

    // SOW items that aren't on any bid → synthesized "NOT SURVEYED" rows,
    // keyed by SOW. Merged into each SOW grid below.
    var noBidBySow = buildNoBidRows(sowItemList);

    // ── Bid-column "touch" model + global package index (v1 parity) ──
    // A bid column shows on a SOW grid when the bid TOUCHES that SOW —
    // i.e. any of its records' own field_2154 lists the SOW, OR the
    // record's related SOW line item is on the SOW. This lets a bid
    // appear on every SOW it touches, and lets us collect the bid's items
    // that live on OTHER SOWs into a dedicated "Other items" block.
    var allPackages = extractPackages(records);
    var pkgAllRecords = Object.create(null);  // pkgId → [every record on it]
    for (var pai = 0; pai < records.length; pai++) {
      var paPkgs = connectionAll(records[pai], FK.bidPackage);
      for (var pap = 0; pap < paPkgs.length; pap++) {
        var paPid = paPkgs[pap].id;
        if (!paPid) continue;
        (pkgAllRecords[paPid] = pkgAllRecords[paPid] || []).push(records[pai]);
      }
    }
    function recordTouchesSow(rec, sowId) {
      var sc = connectionAll(rec, FK.sow);
      for (var x = 0; x < sc.length; x++) {
        if (sc[x] && sc[x].id === sowId) return true;
      }
      // field_2404 multi-valued: ANY related line item on this SOW counts.
      var ids = relatedSowItemIds(rec);
      for (var i = 0; i < ids.length; i++) {
        var idx = sowItemIndex[ids[i]];
        if (idx && idx.sowIds && idx.sowIds[sowId]) return true;
      }
      return false;
    }
    function packageTouchesSow(pkgId, sowId) {
      var precs = pkgAllRecords[pkgId] || [];
      for (var t = 0; t < precs.length; t++) {
        if (recordTouchesSow(precs[t], sowId)) return true;
      }
      return false;
    }
    // Does the package price a line item that is AUTHORITATIVELY on this SOW
    // (the SOW line item's own field_2154 — not the drift-prone bid-side
    // field_2154)? Used to narrow the sibling-SOW gate: a package whose items
    // genuinely belong to this SOW must show here regardless of field_2387.
    function recordItemOnSow(rec, sowId) {
      // field_2404 multi-valued: true if ANY related line item is
      // authoritatively on this SOW (its own field_2154).
      var ids = relatedSowItemIds(rec);
      for (var i = 0; i < ids.length; i++) {
        var idx = sowItemIndex[ids[i]];
        if (idx && idx.sowIds && idx.sowIds[sowId]) return true;
      }
      return false;
    }
    function packageHasItemOnSow(pkgId, sowId) {
      var precs = pkgAllRecords[pkgId] || [];
      for (var t = 0; t < precs.length; t++) {
        if (recordItemOnSow(precs[t], sowId)) return true;
      }
      return false;
    }

    // Shared child-only test — applied to both matched rows and the "other
    // items" rows, AND to the displayRows grouping filter below. Mirrors the
    // device-worksheet rule: a row is a child-only accessory (hidden from the
    // grid, shown nested under its parent) ONLY when it has a field_2464
    // parent AND that parent is loaded here. A No-flag row with NO loaded
    // parent — e.g. a standalone "unassigned" line item — must stay visible.
    //
    // CRITICAL: read BOTH the flag (field_2479) and the parent (field_2464)
    // off the SOW LINE ITEM (sowFullRecord, view_3921) — never off the bid
    // record. A bid record's own field_2464 can point at a parent even when
    // the line item is standalone, so keying off row.parentId (which is the
    // bid record's parent for matched rows) silently dropped standalone
    // No-items (e.g. a Door Position Switch) from the grid.
    function sowSideParentId(row) {
      if (row.sowFullRecord) return connectionId(row.sowFullRecord, 'field_2464') || '';
      return row.parentId || '';   // no SOW record loaded → fall back to bid side
    }
    function sowSideRequireSubBidNo(row) {
      var flag = row.sowFullRecord
        ? raw(row.sowFullRecord, 'field_2479')
        : row.requireSubBidSow;
      if (flag === false) return true;
      if (flag == null) return false;
      return /^(no|false)$/i.test(String(flag).replace(/<[^>]*>/g, '').trim());
    }
    function isChildOnlyAccessory(row) {
      if (!sowSideRequireSubBidNo(row)) return false;
      var pid = sowSideParentId(row);
      return !!(pid && sowItemIndex[pid]);
    }
    function keepRow(row) {
      return !isChildOnlyAccessory(row);
    }

    // ── "Removed" items — no longer on ANY SOW and not on any bid ──
    // When a contractor removes an item from a bid and it's then pulled
    // from the SOW, the survey line item (view_3921) is left with no SOW
    // connection and no bid record. v1 (and v2 until now) drop these
    // entirely, which makes reviewers wonder whether the item was lost or
    // deliberately removed. We surface them in a default-collapsed section
    // atop every SOW grid so the removal reads as intentional.
    var bidItemIds = Object.create(null);   // SOW-item ids referenced by an on-bid record
    for (var bii = 0; bii < records.length; bii++) {
      if (!connectionAll(records[bii], FK.bidPackage).length) continue;
      // field_2404 multi-valued: mark EVERY related line item as on-bid so a
      // shared bid item doesn't leave its other line items looking "removed".
      var bsiIds = relatedSowItemIds(records[bii]);
      for (var bsk = 0; bsk < bsiIds.length; bsk++) bidItemIds[bsiIds[bsk]] = true;
    }
    var removedRows = [];
    var removedSeen = Object.create(null);   // dedupe by SOW-item id / rec id

    // Source B (runs FIRST) — leftover view_3680 bid-side records with NO
    // bid package AND no SOW connection. These items WERE on a bid (a bid
    // record still exists for them), so they read as "removed from bid":
    // the bid item is intact, just disconnected. We show the bid item's
    // detail in the SOW column and offer "Reinstate". Running this before
    // Source A means an item that has a leftover bid record always carries
    // the bid snapshot (side='BID') rather than the SOW snapshot.
    for (var obi = 0; obi < records.length; obi++) {
      var obrec = records[obi];
      if (!obrec || !obrec.id) continue;
      if (connectionAll(obrec, FK.bidPackage).length) continue; // still on a bid
      if (connectionAll(obrec, FK.sow).length) continue;        // still on a SOW
      var obsi = connectionId(obrec, FK.relatedSowItem);
      // If this orphan's related SOW line item is STILL priced on a bid via a
      // SIBLING bid record, the item isn't removed — this record is just a
      // stale leftover (the item was re-surveyed / re-connected onto a new bid
      // record while this one kept its cleared connections). Mirrors Source A's
      // bidItemIds guard so a live-on-bid item never surfaces a false
      // "Removed from bid" row.
      if (obsi && bidItemIds[obsi]) continue;
      var okey = obsi || ('rec::' + obrec.id);
      if (removedSeen[okey] || (obsi && removedSeen[obsi])) continue;
      removedSeen[okey] = true;
      if (obsi) removedSeen[obsi] = true;
      var obrow = buildRow(obrec, [obrec]);   // empty cells (no package)
      obrow.removed      = true;
      obrow.noBid        = true;
      obrow.surveyNoBid  = false;
      obrow.offSow       = false;
      obrow.hasBidRecord = true;              // bid item exists → "Reinstate"
      var obIdx = obsi ? (sowItemIndex[obsi] || null) : null;
      obrow.sowItemData   = obIdx;
      obrow.sowFullRecord = obsi ? (sowFullByItem[obsi] || null) : null;
      // What it WAS — bid-side snapshot read straight off the leftover
      // view_3680 record (its per-package cell is gone with the package).
      obrow.detail = {
        side:    'BID',
        product: raw(obrec, FK.productName) || obrow.productName,
        qty:     num(obrec, FK.qty),
        fee:     num(obrec, FK.labor),
        desc:    rawHtml(obrec, FK.laborDesc)
      };
      removedRows.push(obrow);
    }

    // Source A — view_3921 survey items off ALL SOWs and not on a bid, with
    // NO leftover bid record (deduped against Source B). These were never
    // surveyed onto a bid, so they read as "not surveyed": no bid item
    // exists → offer "Add to bid". We show the SOW-side snapshot of what
    // the item was.
    for (var rmi = 0; rmi < sowItemList.length; rmi++) {
      var rrec = sowItemList[rmi];
      if (!rrec || !rrec.id) continue;
      if (connectionAll(rrec, SFK.sow).length) continue;   // still on a SOW
      if (bidItemIds[rrec.id]) continue;                   // still on a bid
      if (removedSeen[rrec.id]) continue;                  // already from Source B
      removedSeen[rrec.id] = true;
      var aIdx = sowItemIndex[rrec.id] || null;
      removedRows.push({
        id:               rrec.id,
        sowItem:          rrec.id,
        parentId:         connectionId(rrec, 'field_2464'),
        requireSubBidSow: raw(rrec, 'field_2479'),
        displayLabel:     raw(rrec, SFK.displayLabel) || connectionLabel(rrec, SFK.product),
        productName:      raw(rrec, SFK.productName),
        sortOrder:        num(rrec, SFK.sortOrder),
        requireSubBid:    raw(rrec, FK.requireSubBid),
        mdfIdf:           connectionLabel(rrec, SFK.mdfIdf),
        mdfIdfId:         connectionId(rrec, SFK.mdfIdf),
        proposalBucket:   connectionLabel(rrec, SFK.proposalBucket),
        proposalBucketId: connectionId(rrec, SFK.proposalBucket),
        cellsByPackage:   Object.create(null),
        noBid:            true,    // empty cells → cut-out treatment
        surveyNoBid:      false,
        offSow:           false,
        removed:          true,
        hasBidRecord:     false,   // no bid item → "Add to bid"
        // What the item WAS — SOW-side snapshot (no bid record exists).
        detail: {
          side:    'SOW',
          product: (aIdx && aIdx.productName) || connectionLabel(rrec, SFK.product) || raw(rrec, SFK.productName),
          qty:     aIdx ? aIdx.qty : num(rrec, SFK.qty),
          fee:     aIdx ? aIdx.fee : num(rrec, SFK.fee),
          desc:    aIdx ? aIdx.laborDesc : rawHtml(rrec, SFK.laborDesc)
        },
        sowItemData:      aIdx,
        sowFullRecord:    sowFullByItem[rrec.id]  || null
      });
    }

    if (ns.CONFIG.debug) {
      var _emptySow = 0;
      for (var ds = 0; ds < sowItemList.length; ds++) {
        if (sowItemList[ds] && !connectionAll(sowItemList[ds], SFK.sow).length) _emptySow++;
      }
      try {
        console.log('[scw-br-v2] removed-items scan', {
          sowItems: sowItemList.length,
          sowItemsWithEmptySowConn: _emptySow,
          bidRecords: records.length,
          onBidRefs: Object.keys(bidItemIds).length,
          removedRows: removedRows.length,
          SFK_sow: SFK.sow, FK_sow: FK.sow
        });
      } catch (e) {}
    }

    var sowGrids = [];
    for (var i = 0; i < sows.length; i++) {
      var sow = sows[i];
      // Per-grid guard: a single SOW whose data trips an exception must NOT
      // blank the whole bid review. buildState runs before render.js sets
      // body.innerHTML, and it is not wrapped there — so an uncaught throw
      // here leaves the grid empty. Skip the offending SOW, keep the rest.
      try {
      var bucket = buckets[sow.id] || [];
      var isSyn = (sow.id === SYN_SOW);
      // Synthetic grid: which bid records are in this fallback bucket.
      var synSet = null;
      if (isSyn) {
        synSet = Object.create(null);
        for (var _z = 0; _z < bucket.length; _z++) if (bucket[_z] && bucket[_z].id) synSet[bucket[_z].id] = true;
      }
      // Columns: every package that TOUCHES this SOW (not just ones with
      // a bucketed record), cloned so per-SOW totals/status don't bleed
      // across grids. Synthetic grid: include any package holding a bucket record.
      var packages = [];
      for (var ap = 0; ap < allPackages.length; ap++) {
        // NOTE (merge 2026-06-23): this branch had blanket-CLEARED the
        // sibling-SOW gate so bids show on every SOW they touch. quirky-fermat's
        // version below is the refined superset — it keeps the gate ONLY when
        // the package has no authoritative item on this SOW (field_2154 is the
        // truth), so shared line items (field_2154 lists both SOWs) still show
        // on both, while genuinely-other-SOW bids stay gated. Took quirky's.
        if (isSyn) {
          var _precs = pkgAllRecords[allPackages[ap].id] || [];
          var _hit = false;
          for (var _pz = 0; _pz < _precs.length; _pz++) {
            if (_precs[_pz] && synSet[_precs[_pz].id]) { _hit = true; break; }
          }
          if (!_hit) continue;
        } else {
          if (!packageTouchesSow(allPackages[ap].id, sow.id)) continue;
          // Sibling-SOW gate (v1 parity): a bid whose REL_SOW (field_2387) is set
          // to OTHER SOW(s) and NOT this one is a bid for a different SOW — exclude
          // it so its items don't get dumped into this grid's "belong to another
          // SOW" block. Empty bidSow = unrestricted (shows on every SOW it touches).
          //
          // BUT only apply the gate when this package has NO item AUTHORITATIVELY
          // on this SOW. field_2387 is a coarse, drift-prone hint set on the bid
          // package; the SOW line item's own field_2154 membership is the truth.
          // A package that genuinely prices line items on this SOW must show here
          // even if field_2387 lists only a sibling SOW — otherwise its columns
          // vanish and the grid reads "N line items × 0 bids" while the rows
          // (bucketed via the same authoritative membership) still render.
          if (!packageHasItemOnSow(allPackages[ap].id, sow.id)) {
            var _pkInfo = pkgInfo[allPackages[ap].id];
            var _bidSowIds = (_pkInfo && _pkInfo.bidSowIds) || [];
            if (_bidSowIds.length && _bidSowIds.indexOf(sow.id) === -1) continue;
          }
        }
        var pc = {};
        for (var pk in allPackages[ap]) {
          if (Object.prototype.hasOwnProperty.call(allPackages[ap], pk)) pc[pk] = allPackages[ap][pk];
        }
        packages.push(pc);
      }
      var rows = buildRowsForSow(bucket, sow.id, sowIdsByItem);

      // Merge in NO BID rows for this SOW — skip any whose SOW item is
      // already represented by a bid-side (view_3680) row.
      var existingSowItems = Object.create(null);
      for (var ei = 0; ei < rows.length; ei++) {
        if (rows[ei].sowItem) existingSowItems[rows[ei].sowItem] = true;
      }
      var noBidRows = noBidBySow[sow.id] || [];
      for (var nb = 0; nb < noBidRows.length; nb++) {
        if (noBidRows[nb].sowItem && existingSowItems[noBidRows[nb].sowItem]) continue;
        rows.push(noBidRows[nb]);
      }

      // Attach the SOW-item snapshot to each row so card.js can render
      // the leftmost SOW column. Rows whose relatedSowItem points at a
      // record we never loaded fall through with `sowItemData: null`.
      // Also flag `offSow`: the bid record references this SOW, but the
      // line item's OWN field_2154 no longer lists it (on-bid, not on
      // this SOW). noBid rows are on the SOW by definition → offSow stays
      // false.
      for (var r = 0; r < rows.length; r++) {
        var sid = rows[r].sowItem;
        var sidx = sid ? (sowItemIndex[sid] || null) : null;
        rows[r].sowItemData   = sidx;
        rows[r].sowFullRecord = sid ? (sowFullByItem[sid] || null) : null;
        // The SOW line item's own label (field_1950) is authoritative — the
        // bid record's copy (field_2365) can drift after worksheet edits.
        // Swap it in for the row label / panel title / diff naming, keeping
        // the bid-side value on bidDisplayLabel so cells can flag the drift.
        // Skip degenerate labels (Knack's formula collapses to
        // "<recordId> (<mdf>)" when the drop label is empty).
        var sowLbl = sidx && sidx.displayLabel;
        if (sowLbl && !/^[a-f0-9]{24}(\s|$)/i.test(sowLbl)) {
          if (rows[r].displayLabel && rows[r].displayLabel !== sowLbl) {
            rows[r].bidDisplayLabel = rows[r].displayLabel;
          }
          rows[r].displayLabel = sowLbl;
        }
        // Group by the SOW LINE ITEM's own MDF/IDF (field_1946) — the value
        // the worksheet edits and the authoritative location — rather than the
        // bid record's copied field_2375 that buildRow read. Clearing/moving
        // MDF in the worksheet now regroups the row here (a no-MDF item drops
        // into the synthetic "Unassigned" L1 instead of being stranded under
        // the bid's stale MDF). Only when the SOW item is loaded; otherwise
        // keep the bid-side value.
        if (sidx) {
          rows[r].mdfIdf   = sidx.mdfIdf || '';
          rows[r].mdfIdfId = sidx.mdfIdfId || '';
          // Synthetic L1 routing (Project Wide Services/Assumptions vs
          // Unassigned) keys off the proposal bucket — also take it from the
          // SOW line item so a no-MDF item lands in the bucket the worksheet
          // shows, not the bid record's copy.
          rows[r].proposalBucket = sidx.proposalBucket || '';
          if (sidx.proposalBucketId) rows[r].proposalBucketId = sidx.proposalBucketId;
        }
        if (sidx && sidx.sowIds && !sidx.sowIds[sow.id]) rows[r].offSow = true;
      }
      // Drop informational line items the bidder isn't pricing
      // (require-sub-bid = No).
      rows = rows.filter(keepRow);

      // ── "Other items on these bids (not on this SOW)" ──────────
      // Every item on a displayed bid must appear in its column. Items
      // whose line item isn't on this SOW have no matched row, so collect
      // them into a separate bottom block. Skip records already shown as
      // matched rows (by record id).
      var shownRecIds = Object.create(null);
      for (var sri = 0; sri < rows.length; sri++) {
        var scells = rows[sri].cellsByPackage || {};
        for (var scp in scells) {
          if (scells[scp] && scells[scp].id) shownRecIds[scells[scp].id] = true;
        }
      }
      var otherRecs = [], seenOther = Object.create(null);
      // Synthetic grid already holds every bucket record as a matched row —
      // don't re-collect package-mates (they'd pull real-SOW items in).
      if (!isSyn) for (var oc = 0; oc < packages.length; oc++) {
        var oprecs = pkgAllRecords[packages[oc].id] || [];
        for (var op = 0; op < oprecs.length; op++) {
          var orec = oprecs[op];
          if (shownRecIds[orec.id] || seenOther[orec.id]) continue;
          seenOther[orec.id] = true;
          otherRecs.push(orec);
        }
      }
      // "Other items" — bid lines whose line item is NOT on this SOW. Two
      // kinds, BOTH rendered as grid rows with the same two actions (Remove
      // from bid · + Add to this SOW); only the copy and the add WRITE differ:
      //   • other-sow — the bid item HAS a SOW line item, on a different
      //     SOW. addMode 'union': "+ Add to this SOW (also)" PUTs field_2154
      //     on that existing item as a union (sow-item-tray.js addToSow).
      //   • bid-only — NO corresponding SOW item anywhere (or not loaded).
      //     addMode 'create': "+ Add to this SOW" is the row_add_to_sow CR
      //     (Make creates the line item and re-points the bid record).
      var builtOther = otherRecs.length ? buildRowsForSow(otherRecs) : [];
      var otherSowRows = [], bidOnlyRows = [];
      for (var orw = 0; orw < builtOther.length; orw++) {
        var orr = builtOther[orw];
        var oid  = orr.sowItem;
        var oIdx = oid ? (sowItemIndex[oid] || null) : null;
        orr.sowItemData   = oIdx;
        orr.sowFullRecord = oid ? (sowFullByItem[oid] || null) : null;
        // SOW label is authoritative here too (see matched-row loop above).
        var oLbl = oIdx && oIdx.displayLabel;
        if (oLbl && !/^[a-f0-9]{24}(\s|$)/i.test(oLbl)) {
          if (orr.displayLabel && orr.displayLabel !== oLbl) {
            orr.bidDisplayLabel = orr.displayLabel;
          }
          orr.displayLabel = oLbl;
        }
        // keepRow must run AFTER sowFullRecord is attached so its child-only
        // test reads the SOW line item (not the bid record, whose field_2464
        // is often empty). Otherwise a child-only accessory that the matched
        // loop already dropped gets re-collected here and shown as a bogus
        // "On Bid — not on SOW" row instead of nesting under its parent.
        if (!keepRow(orr)) continue;
        // Not on THIS SOW → excluded from SOW totals, still in bid total.
        orr.offSow       = true;
        orr.otherBidItem = true;
        // SOW(s) this item belongs to OTHER than the one being viewed. An item
        // on the current SOW must never be classed "belong to another SOW"
        // (that produced an "on 1229" row inside the 1229 grid) — with the
        // groupBySow fix it's already a matched row, but guard here too.
        var otherSowIds = (oIdx && oIdx.sowIds)
          ? Object.keys(oIdx.sowIds).filter(function (id) { return id !== sow.id; })
          : [];
        // Either kind: the SOW cell renders the empty shape and offers the
        // two remedies (card.js buildSowCell keys off needsSow).
        orr.needsSow = true;
        if (otherSowIds.length) {
          orr.otherKind = 'other-sow';
          orr.addMode   = 'union';    // the existing line item gains this SOW
          // Names of the OTHER SOW(s) this item belongs to, for display.
          orr.otherSowNames = otherSowIds
            .map(function (id) { return sowNameById[id] || ''; })
            .filter(Boolean);
          otherSowRows.push(orr);
        } else {
          orr.otherKind = 'bid-only';
          orr.addMode   = 'create';   // no line item anywhere — Make creates one
          bidOnlyRows.push(orr);
        }
      }
      // Collapse phantom duplicate SOW-item rows within THIS grid (see
      // rowSowRank/dedupeRowsBySowItem). Order = authority: matched rows
      // first (on-sow beats an off-sow twin via `replace`), then removed,
      // then the "other" blocks — each later list only keeps rows whose
      // SOW item wasn't already rendered. `removedRows` is shared across
      // all grids, so filter a per-grid COPY, never the original.
      var _seenSowItem = Object.create(null);
      rows                = dedupeRowsBySowItem(rows, _seenSowItem, true);
      var removedRowsGrid = dedupeRowsBySowItem(removedRows, _seenSowItem, false);
      otherSowRows        = dedupeRowsBySowItem(otherSowRows, _seenSowItem, false);
      bidOnlyRows         = dedupeRowsBySowItem(bidOnlyRows, _seenSowItem, false);

      // Every bid line not on this SOW — other-sow AND bid-only — is a grid
      // row (2026-10-16). Until then only the bid-only rows rendered; the
      // other-sow rows fed the column totals and the "Items not on this SOW"
      // tray, so a basis bid's priced line that sat on a sibling SOW had no
      // row to act on (13 of Bid 8's lines on SOW 1105, all on 1684).
      var notOnSowRows = otherSowRows.concat(bidOnlyRows);

      // ── Basis-filter interaction: not-on-SOW rows with no VISIBLE cell ──
      // With a basis bid chosen, non-basis columns are display:none'd
      // (basis-filter.js). A row whose EVERY cell sits on a hidden column
      // renders as a husk — empty SOW cell plus a cutout on the displayed
      // bid — while the bid that actually carries it is invisible. Route
      // those into the collapsed Removed subgroup ("not on this SOW or
      // displayed bid — still on another bid"). The show-all toggle and
      // basis changes trigger a rebuild (basis-filter.js rebuildGrid), so
      // the row returns to the main grid whenever its column is shown.
      var hiddenPkg = (ns.basisFilter && typeof ns.basisFilter.hiddenFor === 'function')
        ? ns.basisFilter.hiddenFor(sow.id, packages.map(function (p) { return p.id; }))
        : null;
      if (hiddenPkg && notOnSowRows.length) {
        var keptNotOnSow = [];
        for (var hb = 0; hb < notOnSowRows.length; hb++) {
          var hbr = notOnSowRows[hb];
          var hbPids = Object.keys(hbr.cellsByPackage || {});
          var hbVisible = !hbPids.length;   // no cells at all → not a husk, keep
          for (var hv = 0; hv < hbPids.length; hv++) {
            if (!hiddenPkg[hbPids[hv]]) { hbVisible = true; break; }
          }
          if (hbVisible) { keptNotOnSow.push(hbr); continue; }
          hbr.removed       = true;
          hbr.hiddenBidOnly = true;
          hbr.hasBidRecord  = true;
          // "What it is" snapshot off its (hidden) live cell, same shape the
          // Source-B removed rows carry for the expand panel.
          var hbCell = hbr.cellsByPackage[hbPids[0]];
          if (!hbr.detail && hbCell) {
            hbr.detail = {
              side:    'BID',
              product: hbCell.productName,
              qty:     hbCell.qty,
              fee:     hbCell.labor,
              desc:    hbCell.laborDesc
            };
          }
          removedRowsGrid.push(hbr);
        }
        notOnSowRows = keptNotOnSow;
      }

      var foldOut = foldOrphanAccessories(notOnSowRows, rows.concat(notOnSowRows), hiddenPkg);
      notOnSowRows = foldOut.kept;

      var otherRows = notOnSowRows;

      // Rows used for totals/grid include the "other" items; rendering
      // keeps them in dedicated bottom groups so the matched grid is
      // unaffected.
      var allRows = otherRows.length ? rows.concat(otherRows) : rows;

      // ── Column totals + SOW match delta ────────────────────────
      // SOW sub-bid total = Σ SOW-item fee; install = Σ install fee, both
      // excluding offSow rows. Each bid column total = Σ cell labor (cellLaborTotal: the
      // primary bid line plus any stacked 2nd bid line on the same SOW item)
      // across ALL rows (matched + other). A bid "matches" within a penny.
      // Licenses are excluded from both: a sub never prices a license and
      // nothing is installed, so a license fee would only ever put the SOW
      // "off" every bid by its own amount.
      var sowSub = 0, sowInstall = 0;
      for (var sr = 0; sr < allRows.length; sr++) {
        var sdat = allRows[sr].sowItemData;
        if (sdat && !allRows[sr].offSow && !isLicenseRow(allRows[sr])) {
          sowSub     += sdat.fee || 0;
        }
      }
      // Install total: Σ installFee over EVERY view_3921 record whose OWN
      // field_2154 names this SOW — walked from the item INDEX, not the
      // grid rows. Accessory line items never render as rows here (they
      // ride their parents), so the old row-based sum silently dropped
      // their install fees and the header under-read the SOW's real
      // Install Total (field_2161) by exactly the accessories' install.
      // Sub Bid deliberately STAYS row-based: it's compared against the
      // bid columns' totals for the "matches SOW" delta, and bids price
      // parent rows only — an index-based Sub Bid would break the match
      // the moment an accessory carried a fee.
      for (var itKey in sowItemIndex) {
        var itIdx = sowItemIndex[itKey];
        if (itIdx && itIdx.sowIds && itIdx.sowIds[sow.id] && !isLicenseRow(itIdx)) {
          sowInstall += itIdx.installFee || 0;
        }
      }
      for (var pi = 0; pi < packages.length; pi++) {
        var pkgTotal = 0, onSowCount = 0;
        for (var pr = 0; pr < allRows.length; pr++) {
          var cpkg = allRows[pr].cellsByPackage[packages[pi].id];
          if (cpkg) {
            pkgTotal += cellLaborTotal(cpkg);
            if (!allRows[pr].offSow) onSowCount++;
          }
        }
        packages[pi].subBidTotal   = pkgTotal;
        packages[pi].deltaVsSow    = pkgTotal - sowSub;
        packages[pi].matchesSow    = Math.abs(pkgTotal - sowSub) <= 0.01;
        // A column whose items ALL live on other SOWs has nothing matched
        // here — flag it so the renderer can de-emphasize / auto-collapse.
        packages[pi].onSowItemCount = onSowCount;
        packages[pi].noOnSowItems   = (onSowCount === 0);
        // Identity/status from the bid-package record (view_3573).
        var info = pkgInfo[packages[pi].id] || {};
        packages[pi].bidStatus   = info.bidStatus || '';
        packages[pi].bidName     = info.bidName || '';
        packages[pi].subName     = info.subName || '';
        packages[pi].pdfUrl      = info.pdfUrl || '';
        packages[pi].pdfFilename = info.pdfFilename || '';
      }

      // v2 worksheet rule: a SOW item that has a field_2464 parent AND whose
      // Require Sub Bid (field_2479) is No/false is a child-only accessory —
      // shown only under its parent (embedded card), never as its own grid
      // row. Hide only when the parent is loaded here (otherwise it would
      // vanish with nowhere to show), mirroring collectAttachedAccessoryIds.
      var displayRows = [];
      for (var fr = 0; fr < rows.length; fr++) {
        var frow = rows[fr];
        // Same SOW-side child-only rule as keepRow — read parent/flag off the
        // SOW line item, not the bid record, so standalone No-items (e.g. a
        // Door Position Switch with no parent) stay in the grid.
        if (isChildOnlyAccessory(frow)) continue;
        displayRows.push(frow);
      }
      // Bid lines not on this SOW (bid-only AND other-sow) render INSIDE the
      // MDF/IDF group their bid record's field_2375 matches — or a synthetic
      // Unassigned / Project Wide group when they have no location — in
      // context with the matched rows, never in a separate block. They keep
      // offSow/needsSow so the SOW cell renders the empty shape ("Not on this
      // SOW. On 1684." / "Not on any SOW.") with Remove from bid · + Add to
      // this SOW (card.js buildSowCell). Removed rows are bucketed into their
      // MDF/IDF L1 as a collapsed "Removed" subgroup (groupRows handles it).
      //
      // RULE (2026-10-16): with a basis bid chosen, EVERY basis-bid line whose
      // line item is not on this SOW gets a row here, whether that line item
      // lives on another SOW or on none. The earlier "On these bids — belong
      // to another SOW" block had been dropped as a contradiction and its rows
      // moved to the tray (sow-item-tray.js) — which left the sub's priced
      // lines with no row at all on the SOW being reviewed. The row passes no
      // judgment on which SOW the item belongs to: it is a line the sub
      // priced on this bid, and the two actions are the two honest remedies.
      // Nothing here is gated on the bid package's field_2387. The tray keeps
      // only the items NOT on this section's bid. Accepted consequence: a bid
      // assigned to two SOWs shows each of its lines on both grids — matched
      // on the owner, "Not on this SOW" on the other.
      var groups = groupRows(
        notOnSowRows.length ? displayRows.concat(notOnSowRows) : displayRows,
        removedRowsGrid
      );

      sowGrids.push({
        sowId:    sow.id,
        sowName:  sow.name,
        packages: packages,
        sowTotals: { subBid: sowSub, install: sowInstall },
        rows:     allRows,
        groups:   groups,
        // { pkgId: [entry] } — the folded orphaned accessory lines (above).
        orphanAccessories: foldOut.byPkg
      });
      } catch (eGrid) {
        try {
          console.warn('[scw-br-v2] buildState: skipped SOW grid "' +
            (sow && sow.name) + '" (' + (sow && sow.id) + ')', eGrid);
        } catch (e) {}
      }
    }
    return { sowGrids: sowGrids, isEmpty: sowGrids.length === 0 };
  }

  // Diff a bid cell against its SOW line item. Ported from v1's
  // getMismatches, restricted to the fields v2 surfaces in cells
  // (product / labor desc / fee). Comparison fields are read off the bid
  // record (see buildRow) so the basis matches v1, not v2's display field.
  function getMismatches(row, cell) {
    if (!row || !row.sowItem || !cell) return null;
    function norm(v) {
      if (v == null) return '';
      return String(v).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
        .toLowerCase().trim();
    }
    // Product comparison: the SOW side renders the product CONNECTION
    // label ("Name - SKU"), the bid side renders the stored product name
    // ("Name") — same product, different string. Strip the trailing
    // " - SKU" so we compare base product names, and don't flag when
    // either side is blank (nothing meaningful to compare).
    function baseProduct(v) {
      var s = String(v == null ? '' : v).replace(/<[^>]*>/g, ' ');
      var i = s.lastIndexOf(' - ');
      if (i > 0) s = s.slice(0, i);
      s = s.replace(/\s+/g, ' ').toLowerCase().trim();
      // Ignore a leading article so "The Admiral Pro" == "Admiral Pro".
      s = s.replace(/^(?:the|a|an)\s+/, '');
      return s;
    }
    var sowProd  = (row.sowItemData && row.sowItemData.productName) || row.sowProduct;
    var spBase   = baseProduct(sowProd);
    var cpBase   = baseProduct(cell.productName);
    var productDiff = (spBase && cpBase) ? (spBase !== cpBase) : false;
    // Connection topology diff. SOW item: field_1957 (connDevice) / field_2197
    // (connTo). Bid record: field_2380 / field_2381. The two sides reference
    // DIFFERENT record sets (SOW items vs bid items) for the same physical
    // devices, so compare by normalized label, not id. Anchor on the SOW side
    // having a value (the reference): a bid that dropped a connection the SOW
    // expects counts as a diff; a row with no SOW-side topology is never flagged.
    // Resolve a connection to the SOW line item it represents, so both sides
    // compare in the same id space. SOW-side connections (field_1957/2197)
    // already point AT SOW line items → use the id verbatim. Bid-side
    // connections (field_2380/2381) point at OTHER bid records → map each
    // through _bidToSow to its SOW line item. A bid record with no SOW
    // mapping (or an unresolved id) contributes nothing.
    function sowIdOf(id, fromBid) {
      if (!id) return '';
      return fromBid ? (_bidToSow[id] || '') : id;
    }
    // Self-references are excluded from BOTH sides: connDeviceUnion already
    // drops them on the SOW side, and a bid snapshot seeded from a SOW item
    // that self-pointed at the time carries the same junk — without the
    // symmetric skip that bid would flag a phantom connDevice diff forever.
    function connIdSet(arr, fromBid, selfId) {
      var set = Object.create(null);
      if (Array.isArray(arr)) {
        for (var i = 0; i < arr.length; i++) {
          var sid = sowIdOf(arr[i] && arr[i].id, fromBid);
          if (sid && sid !== selfId) set[sid] = true;
        }
      }
      return set;
    }
    function sameSet(a, b) {
      var ka = Object.keys(a);
      if (ka.length !== Object.keys(b).length) return false;
      for (var i = 0; i < ka.length; i++) if (!b[ka[i]]) return false;
      return true;
    }
    var sd    = row.sowItemData || {};
    // Connected Devices: compare the FULL set of connected devices, matched by
    // their underlying SOW line item id (label-agnostic). Anchor on the SOW
    // side carrying connections (the reference) so a row with no SOW-side
    // topology is never flagged.
    var sowCDset = connIdSet(sd.connDevice, false, row.sowItem);
    var connDeviceDiff = Object.keys(sowCDset).length
      ? !sameSet(sowCDset, connIdSet(cell.connDevice || [], true, row.sowItem)) : false;
    // Connected To: single connection, compared by SOW line item id.
    var sowCTid = sowIdOf(sd.connToId, false);
    var connToDiff = sowCTid ? (sowCTid !== sowIdOf(cell.connToId, true)) : false;
    // Word-sequence compare for free text — strips tags/punctuation/case down
    // to the same [a-z0-9] tokens the card's markWordDiff highlights, so a
    // field flags as "different" ONLY when there's an actual word to underline
    // (no more cells tinted with nothing visible). Labor-desc basis is the
    // DISPLAYED SOW desc (field_2020, sowItemData) so the flag + underlines
    // match the SOW column the reviewer sees, not the bid-snapshot field_2019.
    function wseq(v) {
      var w = String(v == null ? '' : v).replace(/<[^>]*>/g, ' ')
        .toLowerCase().match(/[a-z0-9]+/g);
      return w ? w.join(' ') : '';
    }
    // Numeric cabling value (conduit / drop length in feet). Blank / non-numeric
    // → null; an explicit 0 stays 0 (a real "0 ft" spec, shown + comparable).
    function cnum(v) {
      var s = String(v == null ? '' : v).replace(/[$,\s]/g, '');
      if (s === '') return null;
      var n = parseFloat(s);
      return isNaN(n) ? null : n;
    }
    var sowDesc = (row.sowItemData && row.sowItemData.laborDesc) || row.sowLaborDesc;
    var bConduit = cnum(cell.conduit), bDrop = cnum(cell.dropLength);
    // MDF/IDF diff: flag when the BID placed the item under a different
    // MDF/IDF (cell.mdfIdfId, from field_2375) than the SOW LINE ITEM
    // (sd.mdfIdfId, field_1946). Read the SOW side off sowItemData (sd) — NOT
    // row.mdfIdfId — because buildState only overwrites row.mdfIdf to the SOW's
    // value for MATCHED rows; on off-SOW / other-bid rows row.mdfIdf is still
    // the bid's copy, so comparing against it would compare the bid to itself
    // and never flag. sd is the SOW item's MDF for every row that has one.
    // Anchor on BOTH sides carrying a location (a bid that simply didn't set
    // field_2375 must not flag every row) and confirm by id AND label so the
    // same location referenced via different records doesn't read as a diff.
    var sowMdfId = (sd && sd.mdfIdfId) || '', bidMdfId = cell.mdfIdfId || '';
    var mdfDiff = false;
    if (sowMdfId && bidMdfId && sowMdfId !== bidMdfId) {
      var sowMdfLbl = norm(sd && sd.mdfIdf), bidMdfLbl = norm(cell.mdfIdf);
      mdfDiff = !(sowMdfLbl && bidMdfLbl && sowMdfLbl === bidMdfLbl);
    }
    // Cabling diffs anchor on the BID carrying a value (incl. 0), so a bid that
    // simply didn't capture conduit/drop (blank) doesn't flag every row against
    // a spec that has one. Booleans flag on any true≠false delta.
    // Designator drift — the bid line's designator (field_2365 when drop-
    // shaped, else its prefix + number) vs the SOW line item's (field_1950,
    // else field_2240 + field_1951), compared case- and padding-insensitive.
    // ANY discrepancy flags, a one-sided designator included: a matched bid
    // line is seeded with the SOW's prefix + number, so a bid that lost its
    // designator (or carries one the SOW lacks) is a real difference, not
    // data lag. Only with the SOW item loaded — nothing to compare otherwise.
    var sowDesK = row.sowItemData ? designatorKey(row.sowItemData.designator) : '';
    var bidDesK = designatorKey(cell.designator);
    var desDiff = (!!row.sowItemData && (sowDesK || bidDesK)) ? (sowDesK !== bidDesK) : false;

    var m = {
      designator: desDiff,
      product:    productDiff,
      laborDesc:  wseq(sowDesc) !== wseq(cell.laborDesc),
      // Anchor qty on the SOW side carrying a value (mirrors the conn anchors)
      // so a blank-spec line item doesn't flag every bid that priced qty 1.
      qty:        (Number(sd.qty) || 0) > 0
                    ? ((Number(sd.qty) || 0) !== (Number(cell.qty) || 0)) : false,
      // Fee basis: the LIVE SOW item's fee — what the SOW column actually
      // displays — when the row has one (same "flag matches display" fix the
      // labor-desc basis got). row.sowFee is the BID record's related copy;
      // comparing against it let a blank/$0 live fee flag a phantom diff
      // against a $0 bid whenever the copy was stale. Blank reads as a real
      // $0 on both sides. Rows with no live SOW item keep the copy basis.
      fee:        Math.abs((row.sowItemData ? (Number(sd.fee) || 0)
                                            : (Number(row.sowFee) || 0))
                    - (Number(cell.labor) || 0)) > 0.001,
      conduit:    bConduit != null ? (bConduit !== (cnum(sd.conduit) || 0)) : false,
      dropLength: bDrop != null ? (bDrop !== (cnum(sd.dropLength) || 0)) : false,
      plenum:     !!sd.plenum !== !!cell.plenum,
      exterior:   !!sd.exterior !== !!cell.exterior,
      existing:   !!sd.existCabling !== !!cell.existCabling,
      connDevice: connDeviceDiff,
      connTo:     connToDiff,
      mdfIdf:     mdfDiff
    };
    m.any = m.designator || m.product || m.laborDesc || m.qty || m.fee ||
            m.conduit || m.dropLength || m.plenum || m.exterior ||
            m.existing || m.connDevice || m.connTo || m.mdfIdf;
    return m;
  }

  ns.transform = {
    NO_SOW:           NO_SOW,
    isChangeOrderSow: isChangeOrderSow,
    hidesChangeOrders: hidesChangeOrders,
    dropChangeOrders: dropChangeOrders,
    LICENSE_BUCKET_ID: LICENSE_BUCKET_ID,
    LICENSE_L1:       LICENSE_L1,
    isLicenseRow:     isLicenseRow,
    cellLaborTotal:   cellLaborTotal,
    _foldOrphanAccessories: foldOrphanAccessories,
    buildState:       buildState,
    groupRows:        groupRows,
    getMismatches:    getMismatches,
    designatorOf:     designatorOf,
    designatorOfLabel: designatorOfLabel,
    composeDesignator: composeDesignator,
    designatorKey:    designatorKey,
    stripHtml:        stripHtml,
    raw:              raw,
    rawHtml:          rawHtml,
    num:              num,
    bool:             bool,
    connectionId:     connectionId,
    connectionLabel:  connectionLabel,
    connectionAll:    connectionAll
  };
})();
/*** END BID REVIEW V2 — TRANSFORM ********************************************/
