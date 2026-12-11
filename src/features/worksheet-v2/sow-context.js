/*** WORKSHEET V2 — SOW CONTEXT ***********************************************
 *
 * Makes "which scope of work am I looking at?" unavoidable. Root cause from
 * the 2026-10-06 revision RCA: the ops project page showed every SOW's items
 * mixed unless a filter pill happened to be active, so "22 cameras at the
 * MDF" and "no cameras at the MDF" were both true, and nothing on screen said
 * "you are working on SW1589 — Alternate Sign Option". Two surfaces, one bar:
 *
 *  • PROJECT page (view_3962 — the project's SOWs share one worksheet): a
 *    sticky bar above the worksheet banner names the SOW the worksheet is
 *    filtered to — number, name, an Original / Alternate / Change order
 *    badge, its line-item count, how many of its items are shared with
 *    another SOW — and carries the scope tabs (one per SOW, "All · mixed",
 *    "(no SOW)"). With no single SOW chosen the bar turns AMBER: "Showing 2
 *    scopes mixed … counts and totals combine them". On a project with two
 *    or more SOWs and no stored choice, the worksheet body waits behind a
 *    chooser ("Which scope of work are you working on?") until one is picked;
 *    "Show all, mixed" is the explicit alternative. The choice IS the SOW
 *    filter's selection (sow-filter.js storage), so it persists the same way.
 *  • SOW page (view_3586 — one SOW): the bar names THIS SOW (the view_3827
 *    detail record) and its siblings on the project (view_3869): "1 of 2
 *    scopes on this project · also SW1334 (Original)".
 *  • SURVEY / BID worksheet (view_3505, kind:'bid' — 2026-10-16): the same bar
 *    for the request's BIDS. The sub's items are spread over BD-1 / BD-2 …
 *    (variants), so the bar names the bid being worked on (BD-n · friendly
 *    name · Base / Variant · the BIDs grid's status, or "Submitted" when it
 *    carries a bid PDF), the bid tabs with counts, "(no bid)" for items taken
 *    off every bid, "All · mixed" (amber), and the chooser ("Which bid are you
 *    working on?") when the request has 2+ bids and nothing is stored. The
 *    selection is the Bid filter's (sow-filter.js filterPills on field_2415),
 *    stored per survey request. The list comes from the filter spec, which
 *    on that view also lists every bid on the BIDs grid (filterPills.listAll)
 *    so a freshly created variant with no items yet still has a tab.
 *
 * Badge rule — no Builder field marks an alternate, so: among the project's
 * non-change-order SOWs the LOWEST SW number is the Original and every other
 * one an Alternate; an identifier ending in CO (or field_2952 = change order
 * where the SOW grid loads it) is a Change order and never an alternate. Bids
 * follow the same rule on their BD-n number: the lowest is the Base bid,
 * every other one a Variant (what "Create Variant Bid" makes).
 *
 * Config (worksheet-v2/config.js per view):
 *   sowContext: { requireChoice: true }                       // project page
 *   sowContext: { page: 'sow', detailView: 'view_3827',
 *                 siblingsView: 'view_3869' }                  // SOW page
 *   sowContext: { kind: 'bid', requireChoice: true, listView: 'view_3507',
 *                 idField: 'field_2414', nameField: 'field_2636',
 *                 statusField: 'field_2550', pdfField: 'field_2626' } // survey
 * Fields: idField (default field_2122, the SOW ID), nameField (field_2126),
 * typeField (field_2952). The scope strip's meta line reads describe().
 ****************************************************************************/
(function () {
  'use strict';

  var ns = window.SCW && window.SCW.worksheetV2;
  if (!ns) return;

  var ALL   = '__all';
  var BLANK = '__blank';
  var BAR_CLS = 'scw-ws-v2-sowctx';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c];
    });
  }
  function stripHtml(s) { return String(s == null ? '' : s).replace(/<[^>]*>/g, '').trim(); }
  function plural(n, one, many) { return n === 1 ? one : (many || one + 's'); }

  // ── Vocabulary ───────────────────────────────────────────────────────
  // One bar, two nouns. Every user-facing string that names the thing being
  // chosen lives here so the survey page's bid bar reads naturally without a
  // second module. `kinds` are the badge labels for classify()'s kinds.
  var VOCAB = {
    sow: {
      kind: 'sow',
      eyebrow: 'Scope of work', one: 'scope', many: 'scopes', ofWhat: 'on this project',
      tabsLabel: 'Scope', allTab: 'All · mixed',
      allTitle: 'Every scope\'s items together — counts and totals combine them',
      blankTab: '(no SOW)', blankTabTitle: 'Line items on no SOW',
      blankTitle: 'No SOW designated', blankBadge: 'Unassigned',
      blankMeta: 'on no scope of work — not on any proposal until a SOW is set',
      blankTok: 'no SOW', blankDescribe: 'with no SOW designated',
      hintTab: 'click a scope tab to work on one',
      chooserQ: 'Which scope of work are you working on?',
      chooserSub: function (n) {
        return 'This project has ' + n + ' scopes and this page holds all of their line items. ' +
          'Pick one so counts, totals and edits stay in the right scope.';
      },
      chooserAll: function (n) { return 'Show all ' + n + ' scopes together (mixed counts)'; },
      kinds: { original: 'Original', alternate: 'Alternate', co: 'Change order', other: '' },
      showName: false, status: false
    },
    bid: {
      kind: 'bid',
      eyebrow: 'Bid', one: 'bid', many: 'bids', ofWhat: 'on this survey',
      tabsLabel: 'Bid', allTab: 'All · mixed',
      allTitle: 'Every bid\'s items together — counts and totals combine them',
      blankTab: '(no bid)', blankTabTitle: 'Line items on no bid',
      blankTitle: 'Not on any bid', blankBadge: 'Unassigned',
      blankMeta: 'on no bid — not priced on any bid until one is set',
      blankTok: 'no bid', blankDescribe: 'with no bid',
      hintTab: 'click a bid tab to work on one',
      chooserQ: 'Which bid are you working on?',
      chooserSub: function (n) {
        return 'This survey has ' + n + ' bids and this page holds all of their line items. ' +
          'Pick one so counts, totals and edits stay in the right bid.';
      },
      chooserAll: function (n) { return 'Show all ' + n + ' bids together (mixed counts)'; },
      kinds: { original: 'Base', alternate: 'Variant', co: '', other: '' },
      showName: true, status: true
    }
  };
  function vocabOf(kind) { return VOCAB[kind] || VOCAB.sow; }

  function ctxCfg(viewKey) {
    try {
      var vc = ns.cfg && typeof ns.cfg.viewCfg === 'function' ? ns.cfg.viewCfg(viewKey) : null;
      var c = vc && vc.sowContext;
      if (!c) return null;
      return {
        kind:         c.kind === 'bid' ? 'bid' : 'sow',
        page:         c.page || 'project',
        requireChoice: !!c.requireChoice,
        hideChangeOrders: !!c.hideChangeOrders,
        detailView:   c.detailView || '',
        siblingsView: c.siblingsView || '',
        listView:     c.listView || '',
        idField:      c.idField   || 'field_2122',
        nameField:    c.nameField || 'field_2126',
        typeField:    c.typeField || 'field_2952',
        statusField:  c.statusField || '',
        pdfField:     c.pdfField || '',
        // Bid tab CARDS (survey page, 2026-12-11): the BIDs grid folded into
        // the tab strip. Off unless `cards: true`.
        cards:        !!c.cards,
        sowField:     c.sowField || '',
        totalField:   c.totalField || '',
        expField:     c.expField || '',
        notesField:   c.notesField || '',
        extFlagField: c.extFlagField || '',
        extDateField: c.extDateField || '',
        pageSlug:     c.pageSlug || '',
        addMenuView:  c.addMenuView || ''
      };
    } catch (e) { return null; }
  }

  // ── Identity ─────────────────────────────────────────────────────────
  /** "SW-1589" / "60486704913-SW1589CO" / "SW1589 - Alternate …" → number + CO
   *  flag. The SOW connection identifier is usually the BARE number ("1628",
   *  "1926CO" — what the pills and card chips show), so a label or name that
   *  starts with a bare number parses too. Bids: "BD-1" / "BD 2" / a bare
   *  number; a bid is never a change order. */
  var SW_RE   = /\bSW-?(\d+)\s*(CO)?\b/i;
  var BD_RE   = /\bBD-?\s?(\d+)\b/i;
  var BARE_RE = /^\s*(\d{2,6})\s*(CO)?(?:\s*$|\s*[-–—:·(])/i;
  var BARE_BID_RE = /^\s*(\d{1,6})\s*(?:$|[-–—:·(])/;
  // The live bid id is deal-prefixed: "61625280134-SR136-B148".
  var SR_BID_RE = /(?:^|[-\s])B-?(\d+)\s*$/i;
  function parseRef(label, name, kind) {
    var m;
    if (kind === 'bid') {
      m = String(label || '').match(BD_RE) || String(name || '').match(BD_RE) ||
          String(label || '').match(SR_BID_RE) ||
          String(label || '').match(BARE_BID_RE) || String(name || '').match(BARE_BID_RE);
      return { num: m ? parseInt(m[1], 10) : NaN, isCo: false };
    }
    m = String(label || '').match(SW_RE) || String(name || '').match(SW_RE) ||
        String(label || '').match(BARE_RE) || String(name || '').match(BARE_RE);
    return { num: m ? parseInt(m[1], 10) : NaN, isCo: !!(m && m[2]) };
  }
  function parseSow(label, name) { return parseRef(label, name, 'sow'); }
  /** Is this SOW connection ref ({id, identifier}) a change order? The
   *  identifier's CO suffix, or the SOW grid's Type (field_2952) when the
   *  pill list carries it. */
  function isChangeOrderRef(ref, viewKey) {
    if (!ref) return false;
    if (parseSow(ref.identifier, '').isCo) return true;
    var set = coIdSet(viewKey);
    return !!(ref.id && set[ref.id]);
  }
  var _coCache = { key: '', at: 0, set: null };
  function coIdSet(viewKey) {
    var now = Date.now();
    if (_coCache.set && _coCache.key === viewKey && now - _coCache.at < 1000) return _coCache.set;
    var set = Object.create(null);
    try {
      var sf = ns.sowFilter;
      // includeCo: on a view that hides change orders the filtered list has
      // none — but a CO ref on a mixed item must still be recognised by id.
      var list = (sf && typeof sf.collectSowList === 'function') ? sf.collectSowList(viewKey, { includeCo: true }) : [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] && (list[i].isCo || parseSow(list[i].label, list[i].name).isCo)) set[list[i].id] = true;
      }
    } catch (e) { /* no grid */ }
    _coCache = { key: viewKey, at: now, set: set };
    return set;
  }
  function isCoType(typeText) { return /change\s*order/i.test(stripHtml(typeText)); }
  /** Stamp kind ('original' | 'alternate' | 'co' | 'other') on each entry.
   *  kind 'bid' reads BD-n numbers: lowest = Base ('original'), others
   *  Variant ('alternate'). */
  function classify(sows, kind) {
    kind = kind === 'bid' ? 'bid' : 'sow';
    var lowest = Infinity;
    var i, s;
    for (i = 0; i < sows.length; i++) {
      s = sows[i];
      var p = parseRef(s.label, s.name, kind);
      s.num = p.num;
      s.kind = (p.isCo || s.isCo) ? 'co' : (isNaN(p.num) ? 'other' : 'numbered');
      if (s.kind === 'numbered' && p.num < lowest) lowest = p.num;
    }
    for (i = 0; i < sows.length; i++) {
      s = sows[i];
      if (s.kind === 'numbered') s.kind = s.num === lowest ? 'original' : 'alternate';
    }
    return sows;
  }
  function kindLabel(V, kind) { return (V && V.kinds && V.kinds[kind]) || ''; }
  function badge(kind, V) {
    var t = kindLabel(V, kind);
    return t ? '<span class="' + BAR_CLS + '-badge ' + BAR_CLS + '-badge--' + kind + '">' + t + '</span>' : '';
  }
  /** Bid status chip: the BIDs grid's status text when it serves one, else
   *  "Submitted" when the bid carries a PDF. Nothing for SOWs. */
  function statusBadge(s, V) {
    if (!V || !V.status) return '';
    if (s.status) return '<span class="' + BAR_CLS + '-badge ' + BAR_CLS + '-badge--status" title="Bid status">' + esc(s.status) + '</span>';
    if (s.hasPdf) return '<span class="' + BAR_CLS + '-badge ' + BAR_CLS + '-badge--submitted" title="A bid PDF has been generated for this bid">Submitted</span>';
    return '';
  }
  /** Short token for prose: the bare identifier as the app shows it ("1628",
   *  "1926CO"), else "SW1589" when the label carries more (a deal-prefixed id).
   *  A bid's token is its label as shown ("BD-1"). */
  function token(s, V) {
    var label = stripHtml(s.label || '');
    if (V && V.kind === 'bid') return label || stripHtml(s.name || '');
    if (/^\s*\d+\s*(CO)?\s*$/i.test(label)) return label.replace(/\s+/g, '');
    if (!isNaN(s.num)) return 'SW' + s.num + (s.kind === 'co' ? 'CO' : '');
    return label || stripHtml(s.name || '');
  }
  /** Name without a leading SW / BD / bare-number token (field_2126 often starts with it). */
  function cleanName(s) {
    var n = stripHtml(s.name || '');
    n = n.replace(/^\s*(SW-?|BD-?\s?)?\d+\s*(CO)?\s*[-–—:·]?\s*/i, '').trim();
    if (/^\d+\s*(CO)?$/i.test(n)) n = '';
    return n;
  }
  function viewLocksCo(viewKey) {
    try {
      var vc = ns.cfg && typeof ns.cfg.viewCfg === 'function' ? ns.cfg.viewCfg(viewKey) : null;
      return !!(vc && vc.coItemsReadOnly);
    } catch (e) { return false; }
  }

  // ── Project page: the filter's selection is the context ─────────────
  /** The connection field the view's filter pills read (SOW field_2154 by
   *  default; the survey worksheet's Bid field_2415 via filterPills). */
  function connFieldKey(viewKey) {
    try {
      var sf = ns.sowFilter;
      if (sf && typeof sf.filterSpec === 'function') {
        var sp = sf.filterSpec(viewKey);
        if (sp && sp.fieldKey) return sp.fieldKey;
      }
    } catch (e) { /* fall through */ }
    try { return (ns.cfg && ns.cfg.fields(viewKey).sow) || 'field_2154'; }
    catch (e2) { return 'field_2154'; }
  }
  function readRecords(viewKey) {
    var recs;
    try { recs = (ns.data && typeof ns.data.readRecords === 'function') ? ns.data.readRecords(viewKey) : []; }
    catch (e) { recs = []; }
    // A view that hides change orders never counts the records it does not
    // serve (sow-filter.js visibleRecords: CO-only line items).
    try {
      if (ns.sowFilter && typeof ns.sowFilter.visibleRecords === 'function') recs = ns.sowFilter.visibleRecords(viewKey, recs || []);
    } catch (e2) { /* unfiltered */ }
    return recs || [];
  }
  /** Per-SOW (per-bid) line-item counts + the unassigned count from the view's records. */
  function countBySow(viewKey) {
    var fk = connFieldKey(viewKey) + '_raw';
    var recs = readRecords(viewKey) || [];
    var counts = Object.create(null), blank = 0, total = 0;
    for (var i = 0; i < recs.length; i++) {
      var raw = recs[i] && recs[i][fk];
      total++;
      if (!Array.isArray(raw) || !raw.length) { blank++; continue; }
      for (var j = 0; j < raw.length; j++) {
        if (raw[j] && raw[j].id) counts[raw[j].id] = (counts[raw[j].id] || 0) + 1;
      }
    }
    return { counts: counts, blank: blank, total: total };
  }
  /** Items on `sowId` that another SOW (bid) also lists. */
  function sharedCount(viewKey, sowId) {
    var fk = connFieldKey(viewKey) + '_raw';
    var recs = readRecords(viewKey) || [];
    var cfg = ctxCfg(viewKey);
    var hideCo = !!(cfg && cfg.hideChangeOrders);
    var n = 0;
    for (var i = 0; i < recs.length; i++) {
      var raw = recs[i] && recs[i][fk];
      if (!Array.isArray(raw) || raw.length < 2) continue;
      var onThis = false, other = false;
      for (var j = 0; j < raw.length; j++) {
        if (!raw[j] || !raw[j].id) continue;
        if (raw[j].id === sowId) { onThis = true; continue; }
        // A change order the view does not serve is not "another scope" here.
        if (hideCo && isChangeOrderRef(raw[j], viewKey)) continue;
        other = true;
      }
      if (onThis && other) n++;
    }
    return n;
  }
  /** kind 'bid': status text / PDF presence (and a name fallback) off the
   *  BIDs grid (cfg.listView) for each listed bid. */
  function stampListMeta(sows, cfg) {
    if (!cfg || cfg.kind !== 'bid' || !cfg.listView) return;
    var rows = gridRows(cfg.listView);
    var byId = Object.create(null);
    for (var i = 0; i < rows.length; i++) if (rows[i] && rows[i].id) byId[rows[i].id] = rows[i];
    for (var k = 0; k < sows.length; k++) {
      var a = byId[sows[k].id];
      if (!a) continue;
      if (cfg.statusField) {
        var st = a[cfg.statusField + '_raw'] != null ? a[cfg.statusField + '_raw'] : a[cfg.statusField];
        sows[k].status = (st != null && typeof st !== 'object') ? stripHtml(st) : '';
      }
      if (cfg.pdfField) {
        var pr = a[cfg.pdfField + '_raw'];
        sows[k].hasPdf = !!((pr && typeof pr === 'object' && (pr.id || pr.url || pr.filename)) ||
                            (typeof pr === 'string' && pr) || stripHtml(a[cfg.pdfField]));
      }
      if (!sows[k].name && cfg.nameField) sows[k].name = stripHtml(a[cfg.nameField]);
      if (cfg.cards) stampCardMeta(sows[k], a, cfg);
    }
  }
  function cellText(a, key) {
    if (!key || !a) return '';
    var raw = a[key + '_raw'];
    if (raw != null && typeof raw !== 'object') return stripHtml(raw);
    return stripHtml(a[key]);
  }
  /** The BIDs grid row's facts the tab card shows (cards mode only). */
  function stampCardMeta(s, a, cfg) {
    s.grid = true;
    var sr = cfg.sowField ? a[cfg.sowField + '_raw'] : null;
    s.sowRefs = [];
    if (Array.isArray(sr)) {
      for (var i = 0; i < sr.length; i++) if (sr[i] && sr[i].id) s.sowRefs.push(stripHtml(sr[i].identifier || ''));
    }
    s.total = cellText(a, cfg.totalField);
    var ex = cfg.expField ? a[cfg.expField + '_raw'] : null;
    s.expires = (ex && typeof ex === 'object' && ex.date) ? String(ex.date) : cellText(a, cfg.expField);
    s.notes = cellText(a, cfg.notesField);
    var pr = cfg.pdfField ? a[cfg.pdfField + '_raw'] : null;
    var url = (pr && typeof pr === 'object' && pr.url) ? pr.url : '';
    if (!url && cfg.pdfField) {
      var m = String(a[cfg.pdfField] || '').match(/href="([^"]+)"/i);
      if (m) url = m[1].replace(/&amp;/g, '&');
    }
    s.pdfUrl = url;
    s.pdfName = (pr && typeof pr === 'object' && pr.filename) ? String(pr.filename) : '';
    var fl = cfg.extFlagField ? a[cfg.extFlagField + '_raw'] : null;
    s.extAsked = fl === true || /^yes$/i.test(cellText(a, cfg.extFlagField));
    var ed = cfg.extDateField ? a[cfg.extDateField + '_raw'] : null;
    s.extDate = (ed && typeof ed === 'object' && ed.date) ? String(ed.date) : cellText(a, cfg.extDateField);
  }
  /** Bids the BIDs grid lists that the filter list lacks (a bid nobody's
   *  item connects to yet, before listAll catches up) are added so every bid
   *  has a card. */
  function addGridOnlyBids(sows, cfg) {
    var rows = gridRows(cfg.listView);
    var have = Object.create(null);
    for (var i = 0; i < sows.length; i++) have[sows[i].id] = true;
    for (var r = 0; r < rows.length; r++) {
      var a = rows[r];
      if (!a || !a.id || have[a.id]) continue;
      var idRaw = a[cfg.idField + '_raw'];
      sows.push({ id: a.id, label: (idRaw != null && typeof idRaw !== 'object') ? String(idRaw) : stripHtml(a[cfg.idField]),
                  name: stripHtml(a[cfg.nameField]), count: 0 });
    }
  }

  /** The project-page context: sows (with kind, idx, count), active ids, mode. */
  function projectInfo(viewKey, cfg) {
    var sf = ns.sowFilter;
    if (!sf || typeof sf.collectSowList !== 'function') return null;
    var sows = sf.collectSowList(viewKey) || [];
    if (cfg.cards && cfg.listView) addGridOnlyBids(sows, cfg);
    if (!sows.length) return null;
    var tally = countBySow(viewKey);
    for (var i = 0; i < sows.length; i++) {
      sows[i].idx = i;
      sows[i].count = tally.counts[sows[i].id] || 0;
    }
    classify(sows, cfg.kind);
    stampListMeta(sows, cfg);
    // The choice as the page can apply it (sow-filter.js effectiveActive): a
    // "(no SOW)" pick with nothing unassigned, or a SOW no line item is on any
    // more, is not a choice — the same rule the filter applies, so the bar and
    // the worksheet body can never disagree.
    var stored = (typeof sf.effectiveActive === 'function' ? sf.effectiveActive(viewKey, readRecords(viewKey))
                : typeof sf.loadActive === 'function' ? sf.loadActive(viewKey) : []) || [];
    var real = [], all = false, blank = false;
    for (var a = 0; a < stored.length; a++) {
      if (stored[a] === ALL) all = true;
      else if (stored[a] === BLANK) blank = true;
      else real.push(stored[a]);
    }
    var byId = Object.create(null);
    for (var b = 0; b < sows.length; b++) byId[sows[b].id] = sows[b];
    var activeSows = [];
    for (var r = 0; r < real.length; r++) if (byId[real[r]]) activeSows.push(byId[real[r]]);
    var mode;
    if (activeSows.length === 1 && !blank) mode = 'single';
    else if (blank && !activeSows.length)  mode = 'blank';    // only the unassigned items
    else if (activeSows.length || blank)   mode = 'multi';
    else if (sows.length < 2)              mode = 'only';     // one scope / bid: nothing to choose, nothing mixed
    else if (all)                          mode = 'all';
    else                                   mode = cfg && cfg.requireChoice ? 'unchosen' : 'all';
    return { page: 'project', kind: cfg.kind, vocab: vocabOf(cfg.kind), sows: sows, active: activeSows,
             blankActive: blank, mode: mode, blankCount: tally.blank, total: tally.total };
  }

  // ── SOW page: the page's own SOW + its siblings ──────────────────────
  function modelAttrs(viewKey) {
    var v = window.Knack && Knack.views && Knack.views[viewKey];
    return (v && v.model && v.model.attributes) || null;
  }
  function gridRows(viewKey) {
    var v = window.Knack && Knack.views && Knack.views[viewKey];
    var models = (v && v.model && v.model.data && v.model.data.models) || [];
    var out = [];
    for (var i = 0; i < models.length; i++) if (models[i] && models[i].attributes) out.push(models[i].attributes);
    return out;
  }
  function sowFromAttrs(attrs, cfg) {
    if (!attrs || !attrs.id) return null;
    var idRaw = attrs[cfg.idField + '_raw'];
    var label = (idRaw != null && typeof idRaw !== 'object') ? String(idRaw) : stripHtml(attrs[cfg.idField]);
    var name  = stripHtml(attrs[cfg.nameField]);
    var type  = attrs[cfg.typeField + '_raw'] != null ? attrs[cfg.typeField + '_raw'] : attrs[cfg.typeField];
    return { id: attrs.id, label: label, name: name, isCo: isCoType(type) };
  }
  function sowPageInfo(viewKey, cfg) {
    var self = sowFromAttrs(modelAttrs(cfg.detailView), cfg);
    if (!self) return null;
    var sows = [self];
    var rows = cfg.siblingsView ? gridRows(cfg.siblingsView) : [];
    for (var i = 0; i < rows.length; i++) {
      var s = sowFromAttrs(rows[i], cfg);
      if (s && s.id !== self.id) sows.push(s);
    }
    classify(sows, 'sow');
    sows.sort(function (a, b) { return (a.num || 0) - (b.num || 0); });
    for (var k = 0; k < sows.length; k++) sows[k].idx = k;
    var recs = readRecords(viewKey) || [];
    self.count = recs.length;
    return { page: 'sow', kind: 'sow', vocab: VOCAB.sow, sows: sows, self: self, active: [self], mode: 'single', total: recs.length };
  }

  function info(viewKey) {
    var cfg = ctxCfg(viewKey);
    if (!cfg) return null;
    return cfg.page === 'sow' ? sowPageInfo(viewKey, cfg) : projectInfo(viewKey, cfg);
  }

  /** Short phrase for the scope strip's meta line ('' when there is no context to state). */
  function describe(viewKey) {
    var inf = info(viewKey);
    if (!inf) return '';
    var V = inf.vocab;
    function kindTail(s) { var t = kindLabel(V, s.kind); return t ? ' (' + t.toLowerCase() + ')' : ''; }
    if (inf.page === 'sow') {
      var self = inf.self;
      return 'on ' + token(self, V) + kindTail(self);
    }
    if (inf.mode === 'blank') return V.blankDescribe;
    if (inf.mode === 'only' || (inf.sows.length < 2 && inf.mode !== 'multi')) return '';
    if (inf.mode === 'single') {
      var s = inf.active[0];
      return 'on ' + token(s, V) + kindTail(s);
    }
    if (inf.mode === 'multi') {
      var toks = inf.active.map(function (x) { return token(x, V); });
      if (inf.blankActive) toks.push(V.blankTok);
      return 'across ' + toks.join(' + ') + ', mixed';
    }
    return 'across ' + inf.sows.length + ' ' + V.many + ', mixed';
  }

  // ── Rendering ─────────────────────────────────────────────────────────
  function dot(idx) {
    var c = (window.SCW && SCW.sowColor && typeof SCW.sowColor.dot === 'function') ? SCW.sowColor.dot(idx) : '#64748b';
    return '<span class="' + BAR_CLS + '-dot" style="background:' + c + '"></span>';
  }
  var LOCK_SVG = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>' +
    '<path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
  var CO_VIEW_ONLY = 'view-only here — change-order items are edited on the change order\'s own page';
  function tabHtml(s, on, locksCo, V) {
    var viewOnly = locksCo && s.kind === 'co';
    var kl = kindLabel(V, s.kind);
    var nm = V.showName ? cleanName(s) : '';
    return '<button type="button" class="' + BAR_CLS + '-tab' + (on ? ' is-on' : '') + (viewOnly ? ' ' + BAR_CLS + '-tab--viewonly' : '') + '" ' +
      'data-scw-ws-v2-sowctx-tab="' + esc(s.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '" ' +
      'title="' + esc(token(s, V) + (cleanName(s) ? ' — ' + cleanName(s) : '') + (kl ? ' · ' + kl : '') +
                     (s.status ? ' · ' + s.status : (s.hasPdf && V.status ? ' · Submitted' : '')) +
                     (viewOnly ? ' · ' + CO_VIEW_ONLY : '') +
                     ' · click: only this ' + V.one + ' · shift-click: add to the view') + '">' +
      dot(s.idx) + '<span class="' + BAR_CLS + '-tab-tok">' + esc(token(s, V)) + '</span>' +
      ((s.kind === 'alternate' || s.kind === 'co') && kl ? '<span class="' + BAR_CLS + '-tab-kind">' + esc(kl) + '</span>' : '') +
      (nm ? '<span class="' + BAR_CLS + '-tab-name">' + esc(nm) + '</span>' : '') +
      (viewOnly ? '<span class="' + BAR_CLS + '-lock" aria-label="View only">' + LOCK_SVG + '</span>' : '') +
      '<span class="' + BAR_CLS + '-tab-n">' + s.count + '</span>' +
    '</button>';
  }
  function tabsHtml(inf, viewKey) {
    var V = inf.vocab;
    var h = '<span class="' + BAR_CLS + '-tabs-label">' + esc(V.tabsLabel) + '</span>';
    var activeIds = Object.create(null);
    var locksCo = viewLocksCo(viewKey);
    for (var a = 0; a < inf.active.length; a++) activeIds[inf.active[a].id] = true;
    for (var i = 0; i < inf.sows.length; i++) h += tabHtml(inf.sows[i], inf.mode !== 'all' && !!activeIds[inf.sows[i].id], locksCo, V);
    if (inf.blankCount) {
      h += '<button type="button" class="' + BAR_CLS + '-tab ' + BAR_CLS + '-tab--blank' + (inf.blankActive ? ' is-on' : '') + '" ' +
        'data-scw-ws-v2-sowctx-tab="' + BLANK + '" aria-pressed="' + (inf.blankActive ? 'true' : 'false') + '" ' +
        'title="' + esc(V.blankTabTitle) + ' · click: only these · shift-click: add to the view">' +
        '<span class="' + BAR_CLS + '-tab-tok">' + esc(V.blankTab) + '</span><span class="' + BAR_CLS + '-tab-n">' + inf.blankCount + '</span></button>';
    }
    if (inf.sows.length > 1) {
      h += '<button type="button" class="' + BAR_CLS + '-tab ' + BAR_CLS + '-tab--all' + (inf.mode === 'all' ? ' is-on' : '') + '" ' +
        'data-scw-ws-v2-sowctx-tab="' + ALL + '" aria-pressed="' + (inf.mode === 'all' ? 'true' : 'false') + '" ' +
        'title="' + esc(V.allTitle) + '">' + esc(V.allTab) + '</button>';
    }
    return '<span class="' + BAR_CLS + '-tabs">' + h + '</span>';
  }
  function titleHtml(s, V) {
    var nm = cleanName(s);
    return dot(s.idx) +
      '<span class="' + BAR_CLS + '-tok">' + esc(token(s, V)) + '</span>' +
      (nm ? '<span class="' + BAR_CLS + '-name">' + esc(nm) + '</span>' : '') +
      badge(s.kind, V) + statusBadge(s, V);
  }
  function siblingsText(inf, self) {
    var V = inf.vocab;
    var others = [];
    for (var i = 0; i < inf.sows.length; i++) {
      if (inf.sows[i].id === self.id) continue;
      var o = inf.sows[i];
      var kl = kindLabel(V, o.kind);
      others.push(token(o, V) + (kl ? ' (' + kl + ')' : ''));
    }
    return others.length ? ' · also on this project: ' + others.join(', ') : '';
  }

  function barHtml(inf, viewKey) {
    var V = inf.vocab;
    var h = '';
    if (inf.page === 'sow') {
      var self = inf.self;
      h += '<span class="' + BAR_CLS + '-eyebrow">' + esc(V.eyebrow) + '</span>' +
        '<span class="' + BAR_CLS + '-title">' + titleHtml(self, V) + '</span>' +
        '<span class="' + BAR_CLS + '-meta">' + inf.total + ' line ' + plural(inf.total, 'item') +
          (inf.sows.length > 1 ? ' · 1 of ' + inf.sows.length + ' scopes on this project' + esc(siblingsText(inf, self)) : ' · the only scope on this project') +
        '</span>';
      return h;
    }
    if (inf.mode === 'single') {
      var s = inf.active[0];
      var shared = sharedCount(viewKey, s.id);
      var coView = s.kind === 'co' && viewLocksCo(viewKey);
      var others = inf.sows.length - 1;
      h += '<span class="' + BAR_CLS + '-eyebrow">' + (coView ? 'Viewing' : 'Working on') + '</span>' +
        '<span class="' + BAR_CLS + '-title">' + titleHtml(s, V) +
          (coView ? '<span class="' + BAR_CLS + '-badge ' + BAR_CLS + '-badge--viewonly">' + LOCK_SVG + ' View only</span>' : '') + '</span>' +
        '<span class="' + BAR_CLS + '-meta">' + s.count + ' line ' + plural(s.count, 'item') +
          (shared ? ' · ' + shared + ' also on another ' + esc(V.one) : '') +
          (others > 0 ? ' · ' + others + ' other ' + esc(plural(others, V.one, V.many)) + ' hidden' : '') +
          (coView ? ' · ' + esc(CO_VIEW_ONLY) : '') +
        '</span>';
    } else if (inf.mode === 'blank') {
      h += '<span class="' + BAR_CLS + '-eyebrow">Showing</span>' +
        '<span class="' + BAR_CLS + '-title"><span class="' + BAR_CLS + '-tok">' + esc(V.blankTitle) + '</span>' +
          '<span class="' + BAR_CLS + '-badge ' + BAR_CLS + '-badge--blank">' + esc(V.blankBadge) + '</span></span>' +
        '<span class="' + BAR_CLS + '-meta">' + inf.blankCount + ' line ' + plural(inf.blankCount, 'item') +
          ' ' + esc(V.blankMeta) + ' · ' + esc(V.hintTab) + '</span>';
    } else if (inf.mode === 'multi') {
      var parts = inf.active.map(function (x) { return token(x, V) + ' (' + x.count + ')'; });
      if (inf.blankActive) parts.push(V.blankTok + ' (' + inf.blankCount + ')');
      h += '<span class="' + BAR_CLS + '-eyebrow">Showing</span>' +
        '<span class="' + BAR_CLS + '-title"><span class="' + BAR_CLS + '-tok">' + esc(parts.join(' · ')) + '</span>' +
          '<span class="' + BAR_CLS + '-badge ' + BAR_CLS + '-badge--mixed">Mixed</span></span>' +
        '<span class="' + BAR_CLS + '-meta">counts and totals combine these ' + esc(V.many) + ' · ' + esc(V.hintTab) + '</span>';
    } else if (inf.mode === 'only' || inf.sows.length === 1) {
      // One scope / bid here: nothing to choose, just say which it is.
      h += '<span class="' + BAR_CLS + '-eyebrow">' + esc(V.eyebrow) + '</span>' +
        '<span class="' + BAR_CLS + '-title">' + titleHtml(inf.sows[0], V) + '</span>' +
        '<span class="' + BAR_CLS + '-meta">' + inf.total + ' line ' + plural(inf.total, 'item') + ' · the only ' + esc(V.one) + ' ' + esc(V.ofWhat) + '</span>';
    } else {
      var all = inf.sows.map(function (x) { return token(x, V) + ' (' + x.count + ')'; });
      h += '<span class="' + BAR_CLS + '-eyebrow">Showing</span>' +
        '<span class="' + BAR_CLS + '-title"><span class="' + BAR_CLS + '-tok">All ' + inf.sows.length + ' ' + esc(V.many) + '</span>' +
          '<span class="' + BAR_CLS + '-badge ' + BAR_CLS + '-badge--mixed">Mixed</span></span>' +
        '<span class="' + BAR_CLS + '-meta">' + esc(all.join(' · ')) +
          ' · counts and totals combine every ' + esc(V.one) + ' · ' + esc(V.hintTab) + '</span>';
    }
    if (inf.sows.length > 1 || inf.blankCount) h += tabsHtml(inf, viewKey);
    return h;
  }

  function chooserHtml(inf, viewKey) {
    var V = inf.vocab;
    var locksCo = viewLocksCo(viewKey);
    var h = '<div class="' + BAR_CLS + '-chooser" role="group" aria-label="' + esc('Choose the ' + (V.kind === 'bid' ? 'bid' : 'scope of work')) + '">' +
      '<div class="' + BAR_CLS + '-chooser-q">' + esc(V.chooserQ) + '</div>' +
      '<div class="' + BAR_CLS + '-chooser-sub">' + esc(V.chooserSub(inf.sows.length)) + '</div>' +
      '<div class="' + BAR_CLS + '-chooser-opts">';
    for (var i = 0; i < inf.sows.length; i++) {
      var s = inf.sows[i];
      var nm = cleanName(s);
      h += '<button type="button" class="' + BAR_CLS + '-opt" data-scw-ws-v2-sowctx-choose="' + esc(s.id) + '">' +
        '<span class="' + BAR_CLS + '-opt-head">' + dot(s.idx) + '<span class="' + BAR_CLS + '-tok">' + esc(token(s, V)) + '</span>' + badge(s.kind, V) + statusBadge(s, V) + '</span>' +
        (nm ? '<span class="' + BAR_CLS + '-opt-name">' + esc(nm) + '</span>' : '') +
        '<span class="' + BAR_CLS + '-opt-n">' + s.count + ' line ' + plural(s.count, 'item') +
          (locksCo && s.kind === 'co' ? ' · view only here' : '') + '</span>' +
      '</button>';
    }
    h += '</div>' +
      '<button type="button" class="' + BAR_CLS + '-chooser-all" data-scw-ws-v2-sowctx-choose="' + ALL + '">' +
        esc(V.chooserAll(inf.sows.length)) + '</button>' +
    '</div>';
    return h;
  }

  // ── Bid tab CARDS (survey page) ─────────────────────────────────────
  // The reconcile page's SOW tab strip, re-cut for a survey request's bids,
  // with the BIDs grid (view_3507) folded in: status, matching SOW, total,
  // expiration, notes, PDF, Preview / Create variant / Delete, and the
  // "Add Alternative Bid" menu link as the dashed last tab. The grid and the
  // menu stay on the page as hidden sources (html.scw-bidtabs-on). The
  // basis SCW chose is never shown to the sub.
  var CARDS_CLS = 'scw-bidtabs';
  var CARDS_STYLE_ID = 'scw-bidtabs-css';
  function shortBid(s) {
    var label = stripHtml(s.label || '');
    var m = label.match(SR_BID_RE);
    if (m) return 'B' + m[1];
    return token(s, VOCAB.bid);
  }
  function familyCounts(viewKey, bidId) {
    var sum = ns.summary;
    if (!sum || typeof sum.aggregateScope !== 'function') return '';
    var fk = connFieldKey(viewKey) + '_raw';
    var recs = readRecords(viewKey).filter(function (r) {
      var raw = r && r[fk];
      if (!Array.isArray(raw)) return false;
      for (var i = 0; i < raw.length; i++) if (raw[i] && raw[i].id === bidId) return true;
      return false;
    });
    if (!recs.length) return '';
    var a;
    try {
      a = sum.aggregateScope(recs, { viewKey: viewKey, hideMoney: true, records: recs,
                                     fields: (ns.cfg && ns.cfg.fields) ? ns.cfg.fields(viewKey) : {} });
    } catch (e) { return ''; }
    if (!a) return '';
    var parts = [];
    if (a.cam && a.cam.count) {
      var camLabel = String(a.title || 'Cameras').toLowerCase();
      if (a.cam.count === 1) camLabel = camLabel === 'readers' ? 'reader' : 'camera';
      parts.push(a.cam.count + ' ' + camLabel);
    }
    if (a.mounts && a.mounts.count)     parts.push(a.mounts.count + ' ' + plural(a.mounts.count, 'mount'));
    if (a.headend && a.headend.count)   parts.push(a.headend.count + ' headend');
    if (a.other && a.other.count)       parts.push(a.other.count + ' other');
    if (a.services && a.services.count) parts.push(a.services.count + ' ' + plural(a.services.count, 'service'));
    return parts.join(' · ');
  }
  function statusTone(status, hasPdf) {
    var t = String(status || '').toLowerCase();
    if (/revision/.test(t)) return 'rev';
    if (/draft/.test(t)) return 'draft';
    if (/submit|accept|award|won/.test(t) || (!t && hasPdf)) return 'sub';
    return 'plain';
  }
  function cardHtml(s, on, viewKey) {
    var V = VOCAB.bid;
    var kl = kindLabel(V, s.kind);
    var status = s.status || (s.hasPdf ? 'Submitted' : '');
    var nm = cleanName(s);
    var fam = familyCounts(viewKey, s.id);
    var sowLine = (s.sowRefs && s.sowRefs.length)
      ? '<span class="' + CARDS_CLS + '-sow">For SOW <b>' + esc(s.sowRefs.join(', ')) + '</b></span>'
      : (s.grid ? '<span class="' + CARDS_CLS + '-sow ' + CARDS_CLS + '-warn">No SOW from SCW</span>' : '');
    // A div, not a button: the card carries its own "Preview bid" link, and a
    // link inside a <button> is invalid markup. Keyboard: tabindex + the
    // Enter / Space handler in bind().
    var cfg = ctxCfg(viewKey);
    var preview = (cfg && s.grid) ? bidPageHref(cfg, s.id) : '';
    return '<div role="tab" tabindex="0" class="' + CARDS_CLS + '-tab' + (on ? ' is-on' : '') + '" ' +
      'data-scw-ws-v2-sowctx-tab="' + esc(s.id) + '" aria-selected="' + (on ? 'true' : 'false') + '" ' +
      'title="' + esc(stripHtml(s.label || '') + ' · click: only this bid · shift-click: add to the view') + '">' +
      '<span class="' + CARDS_CLS + '-l1">' + dot(s.idx) +
        '<span class="' + CARDS_CLS + '-num">' + esc(shortBid(s)) + '</span>' +
        (kl ? '<span class="' + CARDS_CLS + '-kind ' + CARDS_CLS + '-kind--' + esc(s.kind) + '">' + esc(kl) + '</span>' : '') +
        (status ? '<span class="' + CARDS_CLS + '-stat ' + CARDS_CLS + '-stat--' + statusTone(s.status, s.hasPdf) + '">' + esc(status) + '</span>' : '') +
      '</span>' +
      '<span class="' + CARDS_CLS + '-name">' + (nm ? esc(nm) : '<i>No friendly name</i>') + '</span>' +
      sowLine +
      '<span class="' + CARDS_CLS + '-counts">' + s.count + ' ' + plural(s.count, 'item') + (fam ? ' · ' + esc(fam) : '') + '</span>' +
      ((s.total || s.expires) ? '<span class="' + CARDS_CLS + '-money">' +
        (s.total ? '<b>' + esc(s.total) + '</b>' : '') +
        (s.expires ? '<span>expires ' + esc(s.expires) + '</span>' : '') + '</span>' : '') +
      (s.extAsked ? '<span class="' + CARDS_CLS + '-ext">SCW asked to extend' + (s.extDate ? ' to ' + esc(s.extDate) : '') + '</span>' : '') +
      (preview ? '<a class="' + CARDS_CLS + '-preview" data-scw-bidtabs-preview="' + esc(s.id) + '" href="' + esc(preview) + '" ' +
        'title="Open this bid\'s Preview Bid page">Preview bid ›</a>' : '') +
    '</div>';
  }
  /** The BIDs grid row's own element (its link / delete live there). */
  function gridRowEl(cfg, bidId) {
    var grid = document.getElementById(cfg.listView);
    return grid ? grid.querySelector('tr[id="' + bidId + '"]') : null;
  }
  function bidPageHref(cfg, bidId) {
    var row = gridRowEl(cfg, bidId);
    var a = row && cfg.pageSlug && row.querySelector('a[href*="' + cfg.pageSlug + '"]');
    if (a && a.getAttribute('href')) return a.getAttribute('href');
    if (!cfg.pageSlug) return '';
    var base = String(window.location.hash || '#').replace(/\/+$/, '');
    return base + '/' + cfg.pageSlug + '/' + bidId + '/';
  }
  function detailHtml(inf, cfg) {
    if (inf.mode === 'blank') {
      return '<div class="' + CARDS_CLS + '-detail"><span class="' + CARDS_CLS + '-facts">' + inf.blankCount + ' ' +
        plural(inf.blankCount, 'item') + ' taken off every bid. Put one back on a bid from the item\'s Bid field.</span></div>';
    }
    if (inf.mode === 'all' || inf.mode === 'multi') {
      return '<div class="' + CARDS_CLS + '-detail ' + CARDS_CLS + '-detail--mixed"><span class="' + CARDS_CLS + '-facts">' +
        'Showing ' + (inf.mode === 'all' ? 'every bid' : 'these bids') + ' together: counts and totals combine them. Click one bid to work on it.</span></div>';
    }
    if (inf.mode === 'unchosen') {
      return '<div class="' + CARDS_CLS + '-detail ' + CARDS_CLS + '-detail--pick"><span class="' + CARDS_CLS + '-facts">' +
        '<b>Which bid are you working on?</b> This survey has ' + inf.sows.length + ' bids. Pick one so counts, totals and edits stay in the right bid.</span></div>';
    }
    var s = inf.mode === 'only' ? inf.sows[0] : inf.active[0];
    if (!s) return '';
    var row = gridRowEl(cfg, s.id);
    var canDelete = !!(row && row.querySelector('a.kn-link-delete'));
    var notice = (s.grid && !(s.sowRefs && s.sowRefs.length))
      ? '<div class="' + CARDS_CLS + '-notice"><b>This bid has no scope of work from SCW.</b> Its items are what was on it before. ' +
        'If you expected new items on it, ask SCW to send the scope to this bid.</div>'
      : '';
    return '<div class="' + CARDS_CLS + '-detail">' + notice +
      '<span class="' + CARDS_CLS + '-facts">' +
        (s.status ? '<span>Status <b>' + esc(s.status) + '</b></span>' : '') +
        (s.notes ? '<span>Notes <b>' + esc(s.notes) + '</b></span>' : '') +
        (s.pdfUrl ? '<a href="' + esc(s.pdfUrl) + '" target="_blank" rel="noopener">Bid PDF</a>'
                  : (s.grid ? '<span>No bid PDF yet</span>' : '')) +
      '</span>' +
      '<span class="' + CARDS_CLS + '-acts">' +
        (canDelete ? '<button type="button" class="' + CARDS_CLS + '-btn ' + CARDS_CLS + '-btn--del" data-scw-bidtabs-delete="' + esc(s.id) + '">Delete bid</button>' : '') +
      '</span>' +
    '</div>';
  }
  function cardsHtml(inf, viewKey, cfg) {
    var sows = inf.sows.slice().sort(function (a, b) {
      var an = isNaN(a.num) ? Infinity : a.num, bn = isNaN(b.num) ? Infinity : b.num;
      return an - bn;
    });
    var activeIds = Object.create(null);
    for (var a = 0; a < inf.active.length; a++) activeIds[inf.active[a].id] = true;
    var single = inf.mode === 'only';
    var h = '<div class="' + CARDS_CLS + '-strip" role="tablist" aria-label="Bids on this survey">';
    for (var i = 0; i < sows.length; i++) {
      var on = single || (inf.mode !== 'all' && !!activeIds[sows[i].id]);
      h += cardHtml(sows[i], on, viewKey);
    }
    if (inf.blankCount) {
      h += '<button type="button" role="tab" class="' + CARDS_CLS + '-tab ' + CARDS_CLS + '-tab--syn' + (inf.blankActive ? ' is-on' : '') + '" ' +
        'data-scw-ws-v2-sowctx-tab="' + BLANK + '" aria-selected="' + (inf.blankActive ? 'true' : 'false') + '" title="Items on no bid">' +
        '<span class="' + CARDS_CLS + '-num">Not on any bid</span>' +
        '<span class="' + CARDS_CLS + '-counts">' + inf.blankCount + ' ' + plural(inf.blankCount, 'item') + '</span></button>';
    }
    if (sows.length > 1) {
      h += '<button type="button" role="tab" class="' + CARDS_CLS + '-tab ' + CARDS_CLS + '-tab--syn ' + CARDS_CLS + '-tab--all' + (inf.mode === 'all' ? ' is-on' : '') + '" ' +
        'data-scw-ws-v2-sowctx-tab="' + ALL + '" aria-selected="' + (inf.mode === 'all' ? 'true' : 'false') + '" title="' + esc(VOCAB.bid.allTitle) + '">' +
        '<span class="' + CARDS_CLS + '-num">All · mixed</span>' +
        '<span class="' + CARDS_CLS + '-counts">' + inf.total + ' ' + plural(inf.total, 'item') + '</span></button>';
    }
    // The dashed last tab ALWAYS asks how to start the new bid: copy one of
    // the bids (sub-variant-bid's window — pick the items to carry) or start
    // blank (the native "Add Alternative Bid" page: name + notes, no items,
    // no SOW). Asking every time keeps the blank bid a deliberate choice.
    var gridBids = sows.filter(function (x) { return x.grid; });
    if (gridBids.length || addBidHref(cfg)) {
      h += '<button type="button" class="' + CARDS_CLS + '-tab ' + CARDS_CLS + '-tab--add" data-scw-bidtabs-variant-menu="1" aria-haspopup="menu" ' +
        'title="Start a new bid: copy one of these bids, or start blank">' +
        '<span>+ New bid</span><span class="' + CARDS_CLS + '-add-sub">copy a bid or start blank</span></button>';
    }
    h += '</div>';
    return h + detailHtml(inf, cfg);
  }
  function injectCardStyles() {
    if (document.getElementById(CARDS_STYLE_ID)) return;
    var C = '.' + CARDS_CLS;
    var css = [
      // The grid + the add menu stay on the page as sources only.
      'html.scw-bidtabs-on #view_3507, html.scw-bidtabs-on .scw-acc-for-view_3507, html.scw-bidtabs-on #view_3571 { display: none !important; }',
      '.scw-ws-v2-sowctx.scw-ws-v2-sowctx--cards { position: static !important; background: #fff !important; border-bottom: 0 !important; padding: 0 !important; }',
      C + '-strip { display: flex !important; gap: 6px !important; padding: 10px 10px 0 !important; overflow-x: auto !important; border-bottom: 1px solid #163c6e !important; align-items: stretch !important; }',
      C + '-tab { flex: 1 1 0 !important; min-width: 210px !important; max-width: 330px !important; display: flex !important; flex-direction: column !important; gap: 3px !important;',
      '  padding: 9px 12px 10px !important; border: 1px solid #e2e8f0 !important; border-bottom: 0 !important; border-radius: 8px 8px 0 0 !important;',
      '  background: #f8fafc !important; color: #64748b !important; cursor: pointer !important; text-align: left !important; font: 500 12.5px/1.35 system-ui, sans-serif !important; text-decoration: none !important; }',
      C + '-tab:hover { background: #fff !important; }',
      C + '-tab:focus-visible { outline: 2px solid #163c6e !important; outline-offset: -2px !important; }',
      C + '-tab.is-on { background: #fff !important; border-color: #163c6e !important; color: #0f172a !important; margin-bottom: -1px !important; padding-bottom: 11px !important; }',
      C + '-tab--syn { flex: 0 0 auto !important; min-width: 120px !important; max-width: 170px !important; justify-content: center !important; }',
      C + '-tab--all.is-on { border-color: #d97706 !important; background: #fffbeb !important; }',
      C + '-add-sub { font: 500 11.5px/1.2 system-ui, sans-serif !important; color: #64748b !important; }',
      C + '-menu { position: fixed !important; z-index: 100005 !important; background: #fff !important; border: 1px solid #cbd5e1 !important; border-radius: 8px !important;',
      '  box-shadow: 0 10px 30px rgba(15,23,42,.18) !important; padding: 8px !important; display: flex !important; flex-direction: column !important; gap: 4px !important; min-width: 220px !important; }',
      C + '-menu-q { font: 600 12px/1.3 system-ui, sans-serif !important; color: #475569 !important; padding: 2px 6px 6px !important; }',
      C + '-menu .scw-svb-bid-btn { appearance: none !important; text-align: left !important; background: #fff !important; color: #0f172a !important; border: 1px solid #e2e8f0 !important;',
      '  border-radius: 6px !important; padding: 7px 10px !important; font: 600 13px/1.3 system-ui, sans-serif !important; cursor: pointer !important; }',
      C + '-menu .scw-svb-bid-btn:hover { background: #f1f5f9 !important; border-color: #163c6e !important; }',
      C + '-menu .scw-svb-bid-btn i { font-style: normal !important; font-weight: 400 !important; color: #64748b !important; }',
      C + '-menu ' + C + '-menu-open { color: #163c6e !important; font-weight: 600 !important; }',
      C + '-menu-sec { font: 700 10.5px/1.2 system-ui, sans-serif !important; letter-spacing: .04em !important; text-transform: uppercase !important; color: #64748b !important; padding: 6px 6px 2px !important; }',
      C + '-menu-sec i { font-style: normal !important; font-weight: 500 !important; text-transform: none !important; letter-spacing: 0 !important; }',
      C + '-menu-blank { display: block !important; text-align: left !important; background: #fff !important; color: #0f172a !important; border: 1px dashed #cbd5e1 !important;',
      '  border-radius: 6px !important; padding: 7px 10px !important; font: 600 13px/1.3 system-ui, sans-serif !important; text-decoration: none !important; }',
      C + '-menu-blank:hover { background: #f1f5f9 !important; border-color: #163c6e !important; }',
      C + '-menu-blank i { font-style: normal !important; font-weight: 400 !important; color: #64748b !important; }',
      C + '-tab--add { flex: 0 0 auto !important; min-width: 150px !important; max-width: 180px !important; border-style: dashed !important; justify-content: center !important; align-items: center !important;',
      '  background: transparent !important; color: #163c6e !important; font-weight: 700 !important; }',
      C + '-l1 { display: flex !important; align-items: center !important; gap: 7px !important; flex-wrap: wrap !important; }',
      C + '-l1 .scw-ws-v2-sowctx-dot { width: 9px !important; height: 9px !important; }',
      C + '-num { font: 700 14px/1.2 system-ui, sans-serif !important; color: #0f172a !important; }',
      C + '-kind { font: 700 10px/1 system-ui, sans-serif !important; letter-spacing: .04em !important; text-transform: uppercase !important; padding: 2px 6px !important; border-radius: 4px !important; }',
      C + '-kind--original { background: #e0e7ff !important; color: #3730a3 !important; }',
      C + '-kind--alternate { background: #fef3c7 !important; color: #92400e !important; }',
      C + '-stat { margin-left: auto !important; font: 600 11px/1 system-ui, sans-serif !important; padding: 3px 7px !important; border-radius: 10px !important; white-space: nowrap !important; background: #f1f5f9 !important; color: #334155 !important; }',
      C + '-stat--sub { background: #dcfce7 !important; color: #166534 !important; }',
      C + '-stat--rev { background: #fef3c7 !important; color: #92400e !important; }',
      C + '-stat--draft { background: #ffe4e6 !important; color: #9f1239 !important; }',
      C + '-name { font: 600 13px/1.3 system-ui, sans-serif !important; color: #0f172a !important; white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }',
      C + '-name i { font-style: normal !important; font-weight: 400 !important; color: #94a3b8 !important; }',
      C + '-sow b { color: #0f172a !important; font-weight: 600 !important; }',
      C + '-warn { color: #b45309 !important; font-weight: 600 !important; }',
      C + '-money { display: flex !important; gap: 10px !important; flex-wrap: wrap !important; }',
      C + '-money b { color: #0f172a !important; font-variant-numeric: tabular-nums !important; }',
      C + '-ext { color: #b45309 !important; font-weight: 600 !important; }',
      C + '-preview { align-self: flex-start !important; margin-top: 4px !important; font: 700 12.5px/1.2 system-ui, sans-serif !important; color: #fff !important;',
      '  background: #163c6e !important; border-radius: 5px !important; padding: 5px 10px !important; text-decoration: none !important; white-space: nowrap !important; }',
      C + '-preview:hover { background: #0f2d55 !important; }',
      C + '-tab:not(.is-on) ' + C + '-preview { background: transparent !important; color: #163c6e !important; padding-left: 0 !important; }',
      C + '-detail { display: flex !important; flex-wrap: wrap !important; align-items: center !important; gap: 8px 16px !important; padding: 10px 14px !important; border-bottom: 1px solid #e2e8f0 !important; }',
      C + '-detail--mixed { background: #fffbeb !important; color: #92400e !important; }',
      C + '-detail--pick { background: #f8fafc !important; }',
      C + '-notice { flex: 1 0 100% !important; background: #fef3c7 !important; color: #92400e !important; border-radius: 6px !important; padding: 8px 12px !important; font: 500 13px/1.4 system-ui, sans-serif !important; }',
      C + '-facts { display: flex !important; flex-wrap: wrap !important; gap: 4px 16px !important; font: 500 13px/1.4 system-ui, sans-serif !important; color: #475569 !important; flex: 1 1 auto !important; }',
      C + '-facts b { color: #0f172a !important; font-weight: 600 !important; }',
      C + '-facts a { color: #163c6e !important; }',
      C + '-acts { display: flex !important; flex-wrap: wrap !important; gap: 8px !important; margin-left: auto !important; }',
      C + '-btn { appearance: none !important; font: 600 12.5px/1.2 system-ui, sans-serif !important; padding: 7px 12px !important; border-radius: 6px !important; border: 1px solid #cbd5e1 !important;',
      '  background: #fff !important; color: #0f172a !important; cursor: pointer !important; white-space: nowrap !important; text-decoration: none !important; }',
      C + '-btn:hover { background: #f8fafc !important; }',
      C + '-btn--del { color: #be123c !important; }',
      C + '-btn--pri { background: #163c6e !important; border-color: #163c6e !important; color: #fff !important; }',
      C + '-btn--pri:hover { background: #0f2d55 !important; }',
      // Delete confirm
      '.scw-bidtabs-ov { position: fixed !important; inset: 0 !important; background: rgba(15,23,42,.45) !important; z-index: 100010 !important; display: flex !important; align-items: center !important; justify-content: center !important; padding: 16px !important; }',
      '.scw-bidtabs-dlg { background: #fff !important; border-radius: 10px !important; border-top: 4px solid #be123c !important; max-width: 440px !important; width: 100% !important; padding: 18px 20px !important; box-shadow: 0 20px 50px rgba(15,23,42,.3) !important; font: 500 13.5px/1.45 system-ui, sans-serif !important; color: #334155 !important; }',
      '.scw-bidtabs-dlg h3 { margin: 0 0 8px !important; font: 700 16px/1.3 system-ui, sans-serif !important; color: #0f172a !important; }',
      '.scw-bidtabs-dlg-acts { display: flex !important; justify-content: flex-end !important; gap: 8px !important; margin-top: 16px !important; }'
    ].join('\n');
    var st = document.createElement('style');
    st.id = CARDS_STYLE_ID;
    st.textContent = css;
    document.head.appendChild(st);
  }
  /** The native "Add Alternative Bid" link (view_3571, hidden under the cards). */
  function addBidHref(cfg) {
    if (!cfg || !cfg.addMenuView) return '';
    var a = document.querySelector('#' + cfg.addMenuView + ' a[href]');
    return a ? a.getAttribute('href') : '';
  }
  /** "+ New bid": copy which bid, or start blank? Each copy choice is
   *  sub-variant-bid's own button, so its click opens that window; "Start
   *  blank" follows the native add-bid link. */
  function closeVariantMenu() {
    var m = document.querySelector('.' + CARDS_CLS + '-menu');
    if (m && m.parentNode) m.parentNode.removeChild(m);
  }
  function openVariantMenu(btn, viewKey) {
    closeVariantMenu();
    var inf = info(viewKey);
    if (!inf) return;
    var bids = inf.sows.filter(function (x) { return x.grid; }).sort(function (a, b) {
      return (isNaN(a.num) ? Infinity : a.num) - (isNaN(b.num) ? Infinity : b.num);
    });
    var openIds = {};
    if (inf.mode === 'only' && inf.sows[0]) openIds[inf.sows[0].id] = 1;
    if (inf.mode === 'single' && inf.active[0]) openIds[inf.active[0].id] = 1;
    var blank = addBidHref(ctxCfg(viewKey));
    var m = document.createElement('div');
    m.className = CARDS_CLS + '-menu';
    m.setAttribute('role', 'menu');
    var h = '<div class="' + CARDS_CLS + '-menu-q">How do you want to start the new bid?</div>';
    if (bids.length) {
      h += '<div class="' + CARDS_CLS + '-menu-sec">Copy a bid <i>· then pick the items to carry over</i></div>' + bids.map(function (b) {
        var nm = cleanName(b);
        return '<button type="button" role="menuitem" class="scw-svb-bid-btn" data-bid-id="' + esc(b.id) + '">' +
          esc(shortBid(b)) + (nm ? ' <i>· ' + esc(nm) + '</i>' : '') + ' <i>· ' + b.count + ' ' + plural(b.count, 'item') + '</i>' +
          (openIds[b.id] ? ' <i class="' + CARDS_CLS + '-menu-open">· open</i>' : '') + '</button>';
      }).join('');
    }
    if (blank) {
      h += '<div class="' + CARDS_CLS + '-menu-sec">Or</div>' +
        '<a role="menuitem" class="' + CARDS_CLS + '-menu-blank" data-scw-bidtabs-blank="1" href="' + esc(blank) + '">' +
        'Start blank <i>· a name and notes only — no items, no scope of work</i></a>';
    }
    m.innerHTML = h;
    document.body.appendChild(m);
    var r = btn.getBoundingClientRect();
    var left = Math.max(8, Math.min(r.left, (window.innerWidth || 1200) - 240));
    m.style.left = left + 'px';
    m.style.top = Math.round(r.bottom + 4) + 'px';
    var first = m.querySelector('button, a');
    if (first) first.focus();
    setTimeout(function () {
      function away(e) {
        if (e.type === 'keydown' && e.key !== 'Escape') return;
        if (e.type === 'mousedown' && m.contains(e.target)) return;
        document.removeEventListener('mousedown', away, true);
        document.removeEventListener('keydown', away, true);
        // A pick inside the menu: let sub-variant-bid's click run first.
        setTimeout(closeVariantMenu, 0);
      }
      document.addEventListener('mousedown', away, true);
      document.addEventListener('keydown', away, true);
      m.addEventListener('click', function () { setTimeout(closeVariantMenu, 0); });
    }, 0);
  }

  /** "Delete bid" asks first: delete-intercept.js answers Knack's own prompt
   *  for every view, so without this the native trash is one click. */
  function confirmDelete(viewKey, bidId) {
    var cfg = ctxCfg(viewKey);
    if (!cfg) return;
    var inf = info(viewKey);
    var s = null;
    for (var i = 0; inf && i < inf.sows.length; i++) if (inf.sows[i].id === bidId) s = inf.sows[i];
    var label = s ? shortBid(s) : 'this bid';
    var n = s ? s.count : 0;
    var ov = document.createElement('div');
    ov.className = 'scw-bidtabs-ov';
    ov.innerHTML = '<div class="scw-bidtabs-dlg" role="alertdialog" aria-modal="true" aria-labelledby="scw-bidtabs-dlg-h">' +
      '<h3 id="scw-bidtabs-dlg-h">Delete bid ' + esc(label) + '?</h3>' +
      '<div>' + (n ? 'Its ' + n + ' ' + plural(n, 'item') + ' stay on the survey but leave this bid. ' : '') +
        'The bid record is deleted. This cannot be undone.</div>' +
      '<div class="scw-bidtabs-dlg-acts">' +
        '<button type="button" class="' + CARDS_CLS + '-btn" data-scw-bidtabs-keep>Keep it</button>' +
        '<button type="button" class="' + CARDS_CLS + '-btn ' + CARDS_CLS + '-btn--del" data-scw-bidtabs-confirm>Delete bid ' + esc(label) + '</button>' +
      '</div></div>';
    function close() {
      document.removeEventListener('keydown', onKey, true);
      if (ov.parentNode) ov.parentNode.removeChild(ov);
    }
    function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); close(); } }
    ov.addEventListener('click', function (e) {
      if (e.target === ov || e.target.closest('[data-scw-bidtabs-keep]')) { close(); return; }
      if (e.target.closest('[data-scw-bidtabs-confirm]')) {
        var row = gridRowEl(cfg, bidId);
        var link = row && row.querySelector('a.kn-link-delete');
        close();
        if (link) link.click();
      }
    });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(ov);
    var keep = ov.querySelector('[data-scw-bidtabs-keep]');
    if (keep) keep.focus();
  }

  // position:sticky resolves against the nearest ancestor whose overflow is
  // anything but visible — and KTL wraps every view in section.ktlBoxWithBorder
  // { overflow: hidden }. Inside such a box the bar can never reach the
  // viewport, and a top offset only shoves it DOWN by that many pixels from
  // the top of the box, over whatever sits beneath it. 2026-10-12: a re-mount
  // after the project bar had pinned read its 48px and the worksheet toolbar
  // vanished under the scope bar (only the add buttons' top edge showed). So
  // the offset applies only when every ancestor lets sticky through.
  function canStickToViewport(el) {
    var p = el && el.parentElement;
    while (p && p !== document.body && p !== document.documentElement) {
      var cs = null;
      try { cs = window.getComputedStyle(p); } catch (e) { cs = null; }
      if (cs) {
        var o = (cs.overflow || '') + ' ' + (cs.overflowX || '') + ' ' + (cs.overflowY || '');
        if (/\b(hidden|scroll|auto|overlay)\b/.test(o)) return false;
      }
      p = p.parentElement;
    }
    return true;
  }
  function stickyTop(bar) {
    if (bar && !canStickToViewport(bar)) return 0;
    var pinned = document.getElementById('scw-phn-bar');
    return pinned ? Math.round(pinned.getBoundingClientRect().height || 48) : 0;
  }

  /** Render (or refresh) the bar for a view. Idempotent; call after each render. */
  function mount(viewKey) {
    var cfg = ctxCfg(viewKey);
    var container = document.getElementById('scw-ws-v2-' + viewKey);
    if (!container) return;
    var bar = container.querySelector(':scope > .' + BAR_CLS);
    var inf = cfg ? info(viewKey) : null;
    if (!inf) {
      if (cfg && cfg.cards) setCardsOn(false);
      if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
      container.classList.remove('scw-ws-v2--sowctx', 'scw-ws-v2--sow-unchosen', 'scw-ws-v2--sow-mixed', 'scw-ws-v2--sow-blank');
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = BAR_CLS;
      container.insertBefore(bar, container.firstChild);
    }
    container.classList.add('scw-ws-v2--sowctx');
    container.classList.toggle('scw-ws-v2--sow-unchosen', inf.mode === 'unchosen');
    container.classList.toggle('scw-ws-v2--sow-mixed', inf.mode === 'all' || inf.mode === 'multi');
    container.classList.toggle('scw-ws-v2--sow-blank', inf.mode === 'blank');
    bar.className = BAR_CLS + ' ' + BAR_CLS + '--' + inf.mode + ' ' + BAR_CLS + '--' + inf.page + ' ' + BAR_CLS + '--kind-' + inf.kind;
    bar.setAttribute('data-scw-ws-v2-sowctx-view', viewKey);
    bar.setAttribute('data-scw-ws-v2-sowctx-mode', inf.mode);
    bar.setAttribute('data-scw-ws-v2-sowctx-kind', inf.kind);
    var html;
    if (cfg.cards && inf.page === 'project' && inf.kind === 'bid') {
      injectCardStyles();
      bar.className += ' ' + BAR_CLS + '--cards';
      html = cardsHtml(inf, viewKey, cfg);
      setCardsOn(true);
    } else {
      bar.style.setProperty('--scw-sowctx-top', stickyTop(bar) + 'px');
      html = '<div class="' + BAR_CLS + '-row">' + barHtml(inf, viewKey) + '</div>';
      if (inf.mode === 'unchosen') html += chooserHtml(inf, viewKey);
    }
    if (bar.innerHTML !== html) bar.innerHTML = html;
    bind();
  }
  /** html.scw-bidtabs-on hides the BIDs grid + add menu while the cards show. */
  function setCardsOn(on) {
    var root = document.documentElement;
    if (root && root.classList) root.classList.toggle('scw-bidtabs-on', !!on);
  }

  /** Apply a selection through the SOW / Bid filter (it re-renders and re-mounts the bar). */
  function choose(viewKey, ids) {
    if (!ns.sowFilter || typeof ns.sowFilter.setActive !== 'function') return;
    ns.sowFilter.setActive(viewKey, ids);
  }

  var _bound = false;
  function bind() {
    if (_bound) return;
    _bound = true;
    document.addEventListener('click', function (e) {
      var vm = e.target && e.target.closest && e.target.closest('[data-scw-bidtabs-variant-menu]');
      if (vm) {
        var vbar = vm.closest('.' + BAR_CLS);
        e.preventDefault();
        e.stopPropagation();
        openVariantMenu(vm, vbar && vbar.getAttribute('data-scw-ws-v2-sowctx-view'));
        return;
      }
      var del = e.target && e.target.closest && e.target.closest('[data-scw-bidtabs-delete]');
      if (del) {
        var dbar = del.closest('.' + BAR_CLS);
        e.preventDefault();
        e.stopPropagation();
        confirmDelete(dbar && dbar.getAttribute('data-scw-ws-v2-sowctx-view'), del.getAttribute('data-scw-bidtabs-delete'));
        return;
      }
      // The card's own "Preview bid" link navigates; it never picks the tab.
      if (e.target && e.target.closest && e.target.closest('[data-scw-bidtabs-preview]')) return;
      var t = e.target && e.target.closest && e.target.closest('[data-scw-ws-v2-sowctx-tab], [data-scw-ws-v2-sowctx-choose]');
      if (!t) return;
      var bar = t.closest('.' + BAR_CLS);
      var viewKey = bar && bar.getAttribute('data-scw-ws-v2-sowctx-view');
      if (!viewKey) return;
      e.preventDefault();
      var id = t.getAttribute('data-scw-ws-v2-sowctx-tab') || t.getAttribute('data-scw-ws-v2-sowctx-choose');
      if (id === ALL) { choose(viewKey, [ALL]); return; }
      // Only ids the page lists right now ride along: a stored id the list
      // lacks at this instant is kept in storage by the filter (sow-filter.js
      // mount, 2026-10-22) but never folded into a new choice.
      var listed = Object.create(null);
      listed[BLANK] = true;
      var listNow = (ns.sowFilter && typeof ns.sowFilter.collectSowList === 'function') ? (ns.sowFilter.collectSowList(viewKey) || []) : [];
      for (var li = 0; li < listNow.length; li++) listed[listNow[li].id] = true;
      var sfNow = ns.sowFilter;
      var storedNow = (sfNow && (typeof sfNow.effectiveActive === 'function' ? sfNow.effectiveActive(viewKey) : sfNow.loadActive(viewKey))) || [];
      var current = storedNow.filter(function (x) { return x !== ALL && listed[x]; });
      var additive = !!(e.shiftKey || e.metaKey || e.ctrlKey) && t.hasAttribute('data-scw-ws-v2-sowctx-tab');
      var next;
      if (additive) {
        next = current.slice();
        var at = next.indexOf(id);
        if (at === -1) next.push(id); else next.splice(at, 1);
        if (!next.length) next = [ALL];
      } else {
        next = [id];
      }
      choose(viewKey, next);
    }, true);
    // Bid cards are role="tab" divs: Enter / Space pick them like a click.
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var t = e.target;
      if (!t || !t.getAttribute || t.getAttribute('role') !== 'tab' || !t.hasAttribute('data-scw-ws-v2-sowctx-tab')) return;
      e.preventDefault();
      t.click();
    }, true);
  }

  // Re-render the bar when its source views (re)load: the SOW page's detail /
  // siblings grids, the survey page's BIDs grid (names, status, PDF).
  function bindSources() {
    var views = (ns.CONFIG && ns.CONFIG.views) || [];
    for (var i = 0; i < views.length; i++) {
      var v = views[i];
      if (!v || !v.enabled || !v.sowContext) continue;
      var srcs = [v.sowContext.detailView, v.sowContext.siblingsView, v.sowContext.listView, v.sowContext.addMenuView];
      for (var k = 0; k < srcs.length; k++) {
        if (!srcs[k] || !window.SCW || typeof SCW.onViewRender !== 'function') continue;
        (function (worksheetKey, srcKey) {
          SCW.onViewRender(srcKey, function () { try { mount(worksheetKey); } catch (e) { /* ignore */ } }, '.scwWsV2SowCtx');
        })(v.sourceViewKey, srcs[k]);
      }
    }
  }
  try { bindSources(); } catch (e) { /* config not ready */ }
  // Leaving the survey page: the grid-hiding class goes with the strip.
  if (window.jQuery) {
    window.jQuery(document).off('knack-scene-render.any.scwBidTabs').on('knack-scene-render.any.scwBidTabs', function () {
      if (!document.querySelector('.' + BAR_CLS + '--cards')) setCardsOn(false);
    });
  }

  ns.sowContext = {
    mount:            mount,
    info:             info,
    describe:         describe,
    classify:         classify,
    parseSow:         parseSow,
    parseRef:         parseRef,
    vocab:            vocabOf,
    isChangeOrderRef: isChangeOrderRef,
    canStickToViewport: canStickToViewport,
    confirmDelete:    confirmDelete,
    ALL:              ALL
  };
})();
/*** END WORKSHEET V2 — SOW CONTEXT *******************************************/
