/*** PROPOSAL GRID V2 — model-driven rebuild (Known Issue #20, phase 1) ***/
/*
 * Rebuilds the proposal preview grid from a FLAT hidden data view's
 * Backbone model into our own DOM, instead of layering transforms on
 * Knack's grouped grid render (proposal-grid.js, ~4.3k lines).
 *
 * Deployment contract (per-view):
 *  - `dataViewKey` = a Builder DUPLICATE of the v1 view with ALL GROUPINGS
 *    REMOVED, same source filters + sort, and columns covering every field
 *    in CONFIG.fields. The duplicate is visually hidden here and read
 *    whole off its model (rows_per_page forced to 1000 pre-fetch).
 *  - v1 (proposal-grid.js) KEEPS RUNNING untouched — it still feeds the
 *    publish/PDF scrape, SCW.proposalGridTotals, the CO What's-Changing
 *    manifest, and co-band-mockup. Phase 1 only replaces the VISUAL table.
 *  - `replaceV1: false` renders v2 side-by-side BELOW the v1 grid (parity
 *    testing); `true` hides v1's table and shows only v2.
 *
 * Grouping hierarchy (derived from raw fields — v1 got it from Builder
 * groupings, which the flat duplicate doesn't have). Confirmed against
 * view_3341's live grouped DOM 2026-07-30:
 *    L1 = field_1946 (MDF/IDF location connection — "HEADEND: …",
 *         "IDF: 01: …"; blank → the L2s below promote to L1 styling)
 *    L2 = field_2219 (proposal bucket connection), ordered by field_2218
 *         (bucket sortOrder connection: numeric identifier, id = the
 *         bucket record id) asc
 *    L3 = field_2208 (product name + SKU display text), ordered by line
 *         total sum desc
 *    L4 = field_2019 (install/labor description rich text), model order
 * field_2228 (per-row Project Type connection: Video / Access Control /
 * Cameras / …) is NOT a grouping level — it only drives the per-L1-section
 * L2 rename rules, exactly like v1's l2Selector.
 */
(function () {
  'use strict';

  var CONFIG = {
    enabled: true,
    // CUTOVER 2026-07-30: v2 is the sole proposal grid. v1
    // (proposal-grid.js) is fully OUT of the bundle (2026-07-31) — its
    // last deployment, view_3371, is now a self-hosted v2 instance.
    // false → side-by-side parity mode (v2 renders below the v1 grid).
    replaceV1: true,
    // v2 renders the CO "What's Changing" manifest
    // (#scw-co-change-summary) — same id + structure v1 produced, so the
    // publish scrape and e-sign walker are unchanged.
    ownCoManifest: true,
    debug: false,

    views: {
      // v1 view id → per-instance config. dataViewKey MUST be filled in
      // with the flat Builder duplicate before this instance activates.
      // NOTE: keep dataViewKeys UNIQUE across entries — the bindings use a
      // shared event namespace, so two entries sharing one data view would
      // unbind each other.
      view_3341: {
        // view_4140 = flat Builder duplicate on the Proposal Preview scene
        // (scene_1096, whose v1 grid is view_3341): no groupings, same
        // filters/sort, all CONFIG.fields as columns, hidden here.
        dataViewKey: 'view_4140',
        showProjectTotals: true
      },
      // Recurring Services or Licenses — SELF-HOSTED: the view itself is
      // the flat data view (groupings stripped in Builder, CONFIG.fields
      // added as columns). v2 renders into its root and hides only the
      // native table chrome; the view title stays.
      view_3371: {
        dataViewKey: 'view_3371',
        showProjectTotals: false,
        // Licenses/recurring services have no accessory children — don't
        // require field_2464 as a column (absent column just means the
        // accessory split no-ops and every record is a main record).
        noAccessories: true
      }
    },

    fields: {
      l1:            'field_1946',  // MDF/IDF location (connection) — the real L1
      projectType:   'field_2228',  // per-row Project Type (connection) — rename rules only
      bucket:        'field_2219',  // proposal bucket (connection)
      bucketSort:    'field_2218',  // bucket sortOrder (connection, numeric identifier)
      product:       'field_2208',  // product name + SKU (L3 label)
      installDesc:   'field_2019',  // labor description (L4 label, limited html)
      qty:           'field_1964',
      labor:         'field_2028',  // install price extended
      hardware:      'field_2201',  // equipment extended price
      cost:          'field_2203',  // line item total
      lineDiscount:  'field_2303',
      prefix:        'field_2240',  // drop prefix (connection)
      number:        'field_1951',  // drop number
      accessoryParent: 'field_2464',
      accessoryProduct: 'field_1958',
      connectedDevices: 'field_1957',
      coAction:      'field_2965',
      // Product's catalog description — a quiet sub-row under the L3 product
      // name (the name alone doesn't say what a "[SPECIAL ORDER] SCW-PS18C"
      // is). field_1962 is the SOW Line Item's STORED copy of the product's
      // description (Make 02.01 writes it at create from the product's
      // field_57). Builder: it must be a column on every dataViewKey above
      // (view_4140, view_3371) — not a PROBE_FIELD, the grid renders without
      // it and the row simply doesn't appear. Set 2026-10-23 for productized
      // services (an onboarding fee's detail lives in the product description).
      productDesc:   'field_1962'
    },
    // Which bucket kinds render the catalog-description sub-row: an array of
    // descKindOf() values — bucketKind()'s 'services' | 'assumptions' |
    // 'default', plus 'license' for the License bucket (licenseBucketIds / a
    // bucket label starting "Licen[cs]e") — or null for every bucket.
    // Services + licenses only: a license line is the product name, qty and
    // cost and nothing else, so the catalog description IS its detail
    // ("Pro Video Monitoring / Remote Guarding" says nothing about what is
    // monitored, 2026-10-23). Widening it to every product puts a
    // description line under every device on every proposal.
    productDescKinds: ['services', 'license'],

    // Detail views already on the scene (rendered hidden) that v1 also reads.
    sowDetailView:      'view_3861',  // field_2725 FLAG_released to sales
    discountDetailView: 'view_3342',  // field_2302 proposal discount, field_2291 reason

    // Scenes that get the scene-wide bold-blue h2 heading rule (ported
    // from v1's styleSceneIds — the proposal preview scene).
    styleSceneIds: ['scene_1096'],

    // Fixed bucket (L2 group) presentation order, matched on the RAW
    // bucket label (pre-rename, lowercased). Wins over field_2218's
    // numeric sortOrder; unlisted buckets sink below the listed ones and
    // fall back to field_2218 among themselves.
    bucketDisplayOrder: [
      'networking or headend',
      'other equipment',
      'camera or reader',
      'mounting brackets',
      'mounting hardware',
      'other services',
      'assumptions'
    ],
    opsStepperView:     'view_3345',  // presence+visible = Ops viewer (mask bypass)

    camReaderBucketId:   '6481e5ba38f283002898113c',
    servicesBucketIds:   ['6977caa7f246edf67b52cbcd'],
    // "Custom Service" is a placeholder product in the Services bucket that
    // the add-item modal offers for work the catalog doesn't name; the typed
    // description IS the line. Its product row ("Custom Service · 48 · $0")
    // says nothing to the client, so such a line prints like a
    // description-only service: no product row, just the description with
    // its qty + labor (Mike McGandy, 2026-12-18). Matched by the product
    // connection's id when the view serves field_1949, else by the name.
    customServiceProductIds: ['6adb74e2c9204f4488ef5d11'],
    customServiceName:       /^\s*custom\s+service\b/i,
    productIdField:          'field_1949',
    assumptionsBucketIds: ['697b7a023a31502ec68b3303'],
    // License bucket (view_3371's lines) — read by descKindOf() for the
    // catalog-description gate only; bucketKind() keeps licenses 'default'
    // (they have no rendering rule of their own).
    licenseBucketIds:    ['645554dce6f3a60028362a6a'],

    // L2 label context by (possibly renamed) label — mirrors v1's l2Context.
    contextByLabel: {
      'cameras & cabling': 'drop', 'cameras and cabling': 'drop',
      'cameras or cabling': 'drop', 'camera or reader': 'drop',
      'cameras': 'drop', 'entries': 'drop',
      'networking or headend': 'headend', 'networking & headend': 'headend',
      'nvrs, switches, and networking': 'headend',
      'nvr, switches, and networking': 'headend',
      'ac controllers, switches, and networking': 'headend',
      'services': 'services'
    },

    // Per-section L2 renames keyed off the rows' Project Type
    // (field_2228) — mirrors v1's level2LabelRewrite + l2Selector.
    // "Cameras" (and anything unlisted) fires no rename.
    renameRules: [
      { when: 'video', match: 'exact', renames: {
          'Camera or Reader': 'Cameras',
          'Networking or Headend': 'NVRs, Switches, and Networking' } },
      { when: 'access control', match: 'exact', renames: {
          'Camera or Reader': 'Entries',
          'Networking or Headend': 'AC Controllers, Switches, and Networking' } },
      { when: 'video', match: 'contains', renames: {
          'Networking or Headend': 'NVR, Switches, and Networking' } }
    ],

    assumptionsLabels: ['assumptions', 'general project assumptions'],
    mountingHardwareLabel: 'mounting hardware'
  };

  var NS = '[scw-pg2]';
  function dbg() {
    if (CONFIG.debug && window.console) console.log.apply(console, [NS].concat([].slice.call(arguments)));
  }

  // ── utils ─────────────────────────────────────────────────────────
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c];
    });
  }
  function stripHtml(s) { return String(s == null ? '' : s).replace(/<[^>]*>/g, ' '); }
  function norm(s) {
    return String(s == null ? '' : s).replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  }
  function isBlankish(v) {
    var t = norm(v);
    return !t || t === '-' || t === '—' || t === '–';
  }
  function money(n) {
    var v = Number(n || 0);
    var s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (v < 0 ? '−$' : '$') + s;
  }
  // Limited-HTML sanitize for field_2019 (allow b/br/ul/ol/li — same as v1).
  var _decoder = null;
  function decodeEntities(s) {
    if (!_decoder) _decoder = document.createElement('textarea');
    _decoder.innerHTML = String(s == null ? '' : s);
    return _decoder.value;
  }
  function sanitizeLimited(html) {
    if (!html) return '';
    return decodeEntities(String(html))
      .replace(/<\/?strong\b[^>]*>/gi, function (t) { return t.replace(/strong/gi, 'b'); })
      .replace(/<(?!\/?(br|b|ul|ol|li)\b)[^>]*>/gi, '')
      .replace(/<\s*br\s*\/?\s*>/gi, '<br />');
  }
  // Product description (field_1962, the stored copy of the product's rich
  // text) → limited HTML that KEEPS THE AUTHOR'S STRUCTURE. Knack rich text
  // is one <p> per paragraph (plus <br>s, bold and lists); sanitizeLimited
  // alone strips the <p>s and runs every paragraph into one line, and the
  // plain-text read (readText) did the same — a six-paragraph license
  // description read as one 90-word run (2026-10-23). Paragraphs stay
  // PARAGRAPHS (<p>, so the renderers can put half a line between them —
  // a <br /> made a paragraph break look like a line break), a <br> inside
  // one stays a line break, a list is a block of its own, empty paragraphs
  // are dropped, and only b / br / p / ul / ol / li survive — WITHOUT
  // attributes (the stored snapshot must never carry one).
  var DESC_PARA = '\u2029';   // paragraph-boundary marker while converting
  function descHtmlOf(html) {
    if (!html) return '';
    var s = decodeEntities(String(html));
    // Lists first, one block each. Inside an item the editor often wraps
    // the text in <p>; those read as line breaks so an item never splits
    // the list.
    s = s.replace(/<(ul|ol)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, function (m, tag, inner) {
      inner = inner
        .replace(/<li\b[^>]*>\s*<(?:p|div)\b[^>]*>/gi, '<li>')
        .replace(/<\/(?:p|div)\s*>\s*<\/li\s*>/gi, '</li>')
        .replace(/<\/(?:p|div)\s*>\s*<(?:p|div)\b[^>]*>/gi, '<br />')
        .replace(/<\/?(?:p|div)\b[^>]*>/gi, '');
      tag = tag.toLowerCase();
      return DESC_PARA + '<' + tag + '>' + inner + '</' + tag + '>' + DESC_PARA;
    });
    s = s
      .replace(/<\s*br\s*\/?\s*>/gi, '\n')
      // two or more <br>s in a row = a blank line = a paragraph break
      .replace(/\n(?:[^\S\n]*\n)+/g, DESC_PARA)
      .replace(/<\/\s*(p|div|h[1-6]|blockquote|pre|tr|table)\s*>/gi, DESC_PARA)
      .replace(/<\s*(p|div|h[1-6]|blockquote|pre|tr|table)\b[^>]*>/gi, '')
      .replace(/<\/?strong\b[^>]*>/gi, function (t) { return t.replace(/strong/gi, 'b'); })
      .replace(/<(?!\/?(b|ul|ol|li)\b)[^>]*>/gi, '')
      .replace(/<(\/?)(b|ul|ol|li)\b[^>]*>/gi, '<$1$2>');
    var paras = [];
    s.split(DESC_PARA).forEach(function (para) {
      var lines = [];
      para.split('\n').forEach(function (ln) {
        var t = norm(ln);
        if (t && !isBlankish(t)) lines.push(t);
      });
      if (lines.length) paras.push(lines);
    });
    // ONE paragraph of several lines: the editor that wrote it separates
    // paragraphs with <br> (there are no <p>s to read — the live license
    // descriptions, 2026-10-23), so every line is a paragraph. With 2+
    // paragraphs a <br> inside one is a deliberate line break and stays.
    if (paras.length === 1 && paras[0].length > 1 && !/^<(ul|ol)>/i.test(paras[0][0])) {
      paras = paras[0].map(function (ln) { return [ln]; });
    }
    var out = '';
    paras.forEach(function (lines) {
      var body = lines.join('<br />');
      out += /^<(ul|ol)>/i.test(body) ? body : '<p>' + body + '</p>';
    });
    return out;
  }
  // Half a line between the description's blocks, stamped INLINE on every
  // block after the first (the grid's stylesheet rule is its twin; an
  // inline margin survives whatever Knack's own CSS says about <p>).
  function descBlocksSpaced(html) {
    return String(html || '').replace(/(<\/(?:p|ul|ol)>)\s*<(p|ul|ol)>/gi, '$1<$2 style="margin-top:0.5em">');
  }
  // MDF/IDF display names ("TYPE: ##: Name") leave an empty middle segment
  // on HEADENDs, which never carry a ## — "HEADEND: : Chief's Office".
  // Collapse the empty segment so headers read "HEADEND: Chief's Office".
  function cleanL1Label(s) {
    return norm(s).replace(/:\s*:/g, ':');
  }
  // Same product-label hygiene as v1 (baked designator lists, doubled SKU).
  function cleanProductLabel(s) {
    var out = norm(s);
    var desigList = /\s*\(\s*[A-Za-z]{1,6}-(?:[A-Za-z]{1,6}-)?\d+[A-Za-z]?\s*(?:,\s*[A-Za-z]{1,6}-(?:[A-Za-z]{1,6}-)?\d+[A-Za-z]?\s*)*\)$/;
    while (desigList.test(out)) out = out.replace(desigList, '').trim();
    out = out.replace(/(\s\S+)\1$/, '$1');
    return out;
  }

  // ── record readers (plain attrs) ──────────────────────────────────
  function connFirst(rec, f) {
    var raw = rec && rec[f + '_raw'];
    if (Array.isArray(raw) && raw.length && raw[0] && raw[0].id) {
      return { id: raw[0].id, label: norm(stripHtml(raw[0].identifier)) };
    }
    return null;
  }
  function readText(rec, f) { return norm(stripHtml(rec && rec[f])); }
  // First record among the L3's with a non-blank product description (null
  // when the field isn't configured / not a column, when the bucket's
  // descKind is not in CONFIG.productDescKinds, or when every record is
  // blank). One product → one description.
  function productDescRec(recs, kind) {
    var f = CONFIG.fields.productDesc;
    if (!f) return null;
    var kinds = CONFIG.productDescKinds;
    if (Array.isArray(kinds) && kinds.indexOf(kind || '') === -1) return null;
    for (var i = 0; i < (recs || []).length; i++) {
      var t = readText(recs[i], f);
      if (t && !isBlankish(t)) return recs[i];
    }
    return null;
  }
  // The description as flat text (whitespace-collapsed, one line) — the
  // payload's `productDesc`, the fallback every renderer keeps.
  function productDescOf(recs, kind) {
    var rec = productDescRec(recs, kind);
    return rec ? readText(rec, CONFIG.fields.productDesc) : '';
  }
  // The description as limited HTML with its line breaks (descHtmlOf) —
  // what the grid renders and the payload's `productDescHtml`.
  function productDescHtmlOf(recs, kind) {
    var rec = productDescRec(recs, kind);
    return rec ? descHtmlOf(rec[CONFIG.fields.productDesc]) : '';
  }
  function readNum(rec, f) {
    var raw = rec && rec[f + '_raw'];
    if (typeof raw === 'number' && isFinite(raw)) return raw;
    var n = parseFloat(norm(stripHtml(rec && rec[f])).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : 0;
  }

  // ── scene detail reads (masking + proposal discount) ──────────────
  function isInstallationMasked() {
    var ops = document.getElementById(CONFIG.opsStepperView);
    if (ops && ops.offsetParent !== null) return false;
    var view = document.getElementById(CONFIG.sowDetailView);
    if (view) {
      var cell = view.querySelector('.kn-detail.field_2725 .kn-detail-body');
      if (cell) return !/^yes$/i.test(norm(cell.textContent));
    }
    try {
      var kv = Knack.views[CONFIG.sowDetailView];
      var attrs = kv && kv.model && (kv.model.attributes || (kv.model.toJSON && kv.model.toJSON()));
      if (attrs && attrs.field_2725 !== undefined) {
        return !/^yes$/i.test(norm(stripHtml(attrs.field_2725)));
      }
    } catch (e) { /* fall through */ }
    return true;   // fail masked — never leak labor to sales
  }
  function readDetail(fieldKey) {
    var el = document.querySelector('#' + CONFIG.discountDetailView +
      ' .kn-detail.field_' + fieldKey + ' .kn-detail-body');
    return el ? norm(el.textContent) : '';
  }
  function readDetailNum(fieldKey) {
    var n = parseFloat(readDetail(fieldKey).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : 0;
  }

  // ── tree build ────────────────────────────────────────────────────
  function coActionOf(rec) {
    var t = readText(rec, CONFIG.fields.coAction).toLowerCase();
    if (/remove/.test(t)) return 'remove';
    if (/add/.test(t)) return 'add';
    return '';
  }
  // Band money ("$-2,069.00") — the exact format co-band-mockup rendered,
  // preserved so scraped/published band rows keep their historical shape.
  function bandMoney(n) {
    return '$' + (n < 0 ? '-' : '') + Math.abs(n || 0).toLocaleString('en-US',
      { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  // Split a product unit into per-band slices for the CO presentation.
  // Parent rows band by their own action; each accessory follows the band
  // of ITS parent record (a removed camera drags its mount into the
  // Removed band even when the mount row's own action is blank). This is
  // sharper than co-band-mockup's whole-unit fail-safe: a same-product
  // swap (remove old + add new) shows in BOTH bands with correct sums.
  function coProductSlices(product, accessories) {
    function bandOfRec(r) { return coActionOf(r) === 'remove' ? 'rm' : 'add'; }
    var parentBandById = Object.create(null);
    product.items.forEach(function (it) { parentBandById[it.id] = bandOfRec(it); });
    var out = [];
    ['add', 'rm'].forEach(function (band) {
      var items = product.items.filter(function (it) { return bandOfRec(it) === band; });
      if (!items.length) return;
      var l4Order = [], l4s = Object.create(null);
      product.l4Order.forEach(function (dk) {
        var l4 = product.l4s[dk];
        var sub = l4.items.filter(function (it) { return bandOfRec(it) === band; });
        if (!sub.length) return;
        l4Order.push(dk);
        l4s[dk] = { key: l4.key, html: l4.html, items: sub };
      });
      var accs = accessories.filter(function (a) {
        var pc = connFirst(a, CONFIG.fields.accessoryParent);
        var pb = pc && parentBandById[pc.id];
        return (pb || bandOfRec(a)) === band;
      });
      out.push({
        band: band,
        product: { key: product.key, label: product.label, items: items, l4Order: l4Order, l4s: l4s },
        accessories: accs
      });
    });
    return out;
  }

  // Rank in CONFIG.bucketDisplayOrder (raw label, lowercased); unlisted
  // buckets rank below every listed one (Infinity → field_2218 tiebreak).
  function bucketDisplayRank(label) {
    var i = CONFIG.bucketDisplayOrder.indexOf(String(label || '').toLowerCase().trim());
    return i === -1 ? Infinity : i;
  }

  // field_2218 (bucket sortOrder) — handles BOTH field shapes: a
  // connection whose identifier is the number, and a plain numeric field
  // (_raw is a number, formatted value is a string). Returns NaN when
  // genuinely blank — never 0, so a blank can't outrank real values.
  function bucketSortNum(rec) {
    var f = CONFIG.fields.bucketSort;
    var sc = connFirst(rec, f);
    if (sc) {
      var n = parseFloat(sc.label.replace(/[^0-9.\-]/g, ''));
      if (isFinite(n)) return n;
    }
    var raw = rec && rec[f + '_raw'];
    if (typeof raw === 'number' && isFinite(raw)) return raw;
    var t = readText(rec, f);
    if (t) {
      var n2 = parseFloat(t.replace(/[^0-9.\-]/g, ''));
      if (isFinite(n2)) return n2;
    }
    return NaN;
  }

  function buildTree(records) {
    var F = CONFIG.fields;
    var byId = Object.create(null);
    var i, r;
    for (i = 0; i < records.length; i++) {
      r = records[i];
      if (r && r.id) byId[r.id] = r;
    }

    // Split accessories (field_2464 → a parent that's IN this record set).
    // SERVICE lines can carry a parent too (worksheet-v2 serviceParent —
    // e.g. a restocking fee attached to the item it applies to): they ride
    // under the parent like accessories do, but render as service rows
    // (description + their own charge, never a "Mounting Hardware" rollup)
    // and, in a CO's Removed band, their charge is broken out as the band's
    // "Fees on returned items" line rather than mixed into the credit.
    var accByParent = Object.create(null);
    var mainRecs = [];
    for (i = 0; i < records.length; i++) {
      r = records[i];
      if (!r || !r.id) continue;
      var pConn = connFirst(r, F.accessoryParent);
      if (pConn && pConn.id !== r.id && byId[pConn.id]) {
        (accByParent[pConn.id] = accByParent[pConn.id] || []).push(r);
      } else {
        mainRecs.push(r);
      }
    }

    // L1 → L2 → L3 → L4 grouping.
    var l1Map = Object.create(null), l1Order = [];
    for (i = 0; i < mainRecs.length; i++) {
      r = mainRecs[i];
      var l1c = connFirst(r, F.l1);
      var l1Key = l1c ? l1c.id : '';
      var l1 = l1Map[l1Key];
      if (!l1) {
        l1 = l1Map[l1Key] = { key: l1Key, label: l1c ? cleanL1Label(l1c.label) : '', buckets: Object.create(null), bucketOrder: [] };
        l1Order.push(l1Key);
      }
      var bc = connFirst(r, F.bucket);
      var bKey = bc ? bc.id : ('lbl:' + readText(r, F.bucket));
      var b = l1.buckets[bKey];
      if (!b) {
        var sortNum = bucketSortNum(r);
        b = l1.buckets[bKey] = {
          key: bKey,
          bucketId: bc ? bc.id : '',
          label: bc ? bc.label : readText(r, F.bucket),
          sort: isFinite(sortNum) ? sortNum : Infinity,
          products: Object.create(null), productOrder: []
        };
        l1.bucketOrder.push(bKey);
      } else if (!isFinite(b.sort)) {
        // First record for this bucket had a blank field_2218 — fill the
        // sort from any later record that carries it.
        var sortNum2 = bucketSortNum(r);
        if (isFinite(sortNum2)) b.sort = sortNum2;
      }
      var pLabel = cleanProductLabel(readText(r, F.product));
      if (isCustomServiceRec(r, pLabel)) pLabel = '';   // prints as a description-only service
      var pKey = pLabel.toLowerCase();
      var p = b.products[pKey];
      if (!p) {
        p = b.products[pKey] = { key: pKey, label: pLabel, l4s: Object.create(null), l4Order: [], items: [] };
        b.productOrder.push(pKey);
      }
      p.items.push(r);
      var dHtml = sanitizeLimited(r[F.installDesc]);
      var dKey = norm(stripHtml(dHtml)).toLowerCase();
      var l4 = p.l4s[dKey];
      if (!l4) {
        l4 = p.l4s[dKey] = { key: dKey, html: dHtml, items: [] };
        p.l4Order.push(dKey);
      }
      l4.items.push(r);
    }

    // Order: L1 alphabetical (blanks last), L2 by sort asc (missing last),
    // L3 by line-total sum desc.
    l1Order.sort(function (a, b2) {
      var la = l1Map[a].label, lb = l1Map[b2].label;
      var ab = la === '', bb = lb === '';
      if (ab !== bb) return ab ? 1 : -1;
      return la.localeCompare(lb);
    });
    var out = [];
    for (i = 0; i < l1Order.length; i++) {
      var l1g = l1Map[l1Order[i]];
      l1g.bucketOrder.sort(function (a, b2) {
        var A = l1g.buckets[a], B = l1g.buckets[b2];
        // field_2218 is authoritative (Knack-side control); buckets with
        // no sort value fall back to the display-order list.
        if (A.sort !== B.sort) return A.sort - B.sort;
        var ra = bucketDisplayRank(A.label), rb = bucketDisplayRank(B.label);
        if (ra !== rb) return ra - rb;
        return 0;
      });
      for (var bi = 0; bi < l1g.bucketOrder.length; bi++) {
        var bg = l1g.buckets[l1g.bucketOrder[bi]];
        bg.productOrder.sort(function (a, b2) {
          var pa = bg.products[a], pb = bg.products[b2];
          var ca = sumRecs(pa.items, F.cost), cb = sumRecs(pb.items, F.cost);
          if (ca !== cb) return cb - ca;
          return 0;
        });
      }
      out.push(l1g);
    }
    return { l1s: out, accByParent: accByParent, byId: byId, allRecords: records, mainRecs: mainRecs };
  }

  function sumRecs(recs, f) {
    var t = 0;
    for (var i = 0; i < recs.length; i++) t += readNum(recs[i], f);
    return t;
  }

  // ── label helpers ─────────────────────────────────────────────────
  function findRenameRule(recs) {
    // v1 parity: collect the distinct per-row Project Type (field_2228)
    // identifiers within the section, then first value → first rule hit.
    var seen = Object.create(null), values = [], i;
    for (i = 0; i < recs.length; i++) {
      var c = connFirst(recs[i], CONFIG.fields.projectType);
      var v = norm(c ? c.label : readText(recs[i], CONFIG.fields.projectType)).toLowerCase();
      if (v && !seen[v]) { seen[v] = 1; values.push(v); }
    }
    for (i = 0; i < values.length; i++) {
      for (var ri = 0; ri < CONFIG.renameRules.length; ri++) {
        var rule = CONFIG.renameRules[ri];
        var w = rule.when.toLowerCase();
        var hit = rule.match === 'contains'
          ? values[i].indexOf(w) !== -1
          : values[i] === w;
        if (hit) return rule;
      }
    }
    return null;
  }
  function bucketKind(bucket) {
    if (CONFIG.servicesBucketIds.indexOf(bucket.bucketId) !== -1) return 'services';
    if (CONFIG.assumptionsBucketIds.indexOf(bucket.bucketId) !== -1) return 'assumptions';
    var lb = norm(bucket.label).toLowerCase();
    if (lb === 'services') return 'services';
    if (CONFIG.assumptionsLabels.indexOf(lb) !== -1) return 'assumptions';
    return 'default';
  }
  // The License bucket, by id or by label ("License", "Licenses",
  // "Licence…") — the same test worksheet-v2 groups.js / bid-review-v2
  // transform.js use to route licenses to their synthetic group.
  function isLicenseBucket(bucket) {
    if (!bucket) return false;
    if (bucket.bucketId && CONFIG.licenseBucketIds.indexOf(bucket.bucketId) !== -1) return true;
    return /^\s*licen[cs]e/i.test(norm(bucket.label));
  }
  // Kind for the catalog-description gate (productDescKinds) ONLY: a
  // license bucket reads 'license', everything else its bucketKind().
  function descKindOf(bucket, kind) {
    return isLicenseBucket(bucket) ? 'license' : kind;
  }
  function contextOf(displayLabel, bucket) {
    if (bucket.bucketId === CONFIG.camReaderBucketId) return 'drop';
    return CONFIG.contextByLabel[norm(displayLabel).toLowerCase()] || 'default';
  }
  function pad3(n) {
    var s = String(n);
    while (s.length < 3) s = '0' + s;
    return s;
  }
  // Compress a list of designator labels ("I-068", "RA-I-122", …) into
  // sorted, deduped, range-collapsed form: consecutive runs of 3+ within a
  // prefix become "I-068–I-071". Labels with no trailing number pass
  // through untouched (appended at the end).
  function compressLabelsArr(labels) {
    var seen = Object.create(null), parsed = [], plain = [], i;
    for (i = 0; i < labels.length; i++) {
      var lbl = norm(labels[i]);
      if (!lbl || seen[lbl]) continue;
      seen[lbl] = 1;
      var m = /^(.*?)(\d+)$/.exec(lbl);
      if (m) parsed.push({ p: m[1], n: parseInt(m[2], 10), lbl: lbl });
      else plain.push(lbl);
    }
    parsed.sort(function (a, b) { return a.p === b.p ? a.n - b.n : (a.p < b.p ? -1 : 1); });
    var out = [], runStart = -1;
    for (i = 0; i < parsed.length; i++) {
      var cur = parsed[i], next = parsed[i + 1];
      if (runStart === -1) runStart = i;
      var continues = next && next.p === cur.p && next.n === cur.n + 1;
      if (continues) continue;
      var len = i - runStart + 1;
      // "thru", not an en dash — the designators already contain hyphens,
      // so "I-046–I-048" read as a 2-item list instead of a span.
      if (len >= 3) out.push(parsed[runStart].lbl + ' thru ' + cur.lbl);
      else for (var j = runStart; j <= i; j++) out.push(parsed[j].lbl);
      runStart = -1;
    }
    return out.concat(plain);
  }
  function compressLabels(labels) { return compressLabelsArr(labels).join(', '); }
  function designatorList(recs) {
    var F = CONFIG.fields, labels = [];
    for (var i = 0; i < recs.length; i++) {
      var pc = connFirst(recs[i], F.prefix);
      var prefix = pc ? pc.label : readText(recs[i], F.prefix);
      var digits = readText(recs[i], F.number).replace(/\D/g, '');
      var n = parseInt(digits, 10);
      if (!prefix || !isFinite(n)) continue;
      // Zero-padded ("I-001") — matches the composed drop labels used
      // everywhere else (connected devices, worksheet cards).
      labels.push(prefix.toUpperCase() + pad3(n));
    }
    return compressLabels(labels);
  }
  /** Composed drop label for ONE record ("SW-001") — single-record version
   *  of designatorList. Empty string when the record has no prefix/number. */
  function designatorOf(rec) {
    var F = CONFIG.fields;
    var pc = connFirst(rec, F.prefix);
    var prefix = pc ? pc.label : readText(rec, F.prefix);
    var digits = readText(rec, F.number).replace(/\D/g, '');
    var n = parseInt(digits, 10);
    if (!prefix || !isFinite(n)) return '';
    return prefix.toUpperCase() + pad3(n);
  }
  function isCamReaderRec(rec) {
    // Bucket id shows up on both the bucket connection and the sortOrder
    // connection (same record id) — accept either so a blank one can't
    // hide the parent designators.
    var c = connFirst(rec, CONFIG.fields.bucket);
    if (c && c.id === CONFIG.camReaderBucketId) return true;
    c = connFirst(rec, CONFIG.fields.bucketSort);
    return !!(c && c.id === CONFIG.camReaderBucketId);
  }
  function isCustomServiceRec(rec, label) {
    if (!isServicesRec(rec)) return false;
    var c = connFirst(rec, CONFIG.productIdField);
    if (c && CONFIG.customServiceProductIds.indexOf(c.id) !== -1) return true;
    var name = label != null ? label : cleanProductLabel(readText(rec, CONFIG.fields.product));
    return CONFIG.customServiceName.test(name || '');
  }
  function isServicesRec(rec) {
    var c = connFirst(rec, CONFIG.fields.bucket);
    if (c && CONFIG.servicesBucketIds.indexOf(c.id) !== -1) return true;
    c = connFirst(rec, CONFIG.fields.bucketSort);
    if (c && CONFIG.servicesBucketIds.indexOf(c.id) !== -1) return true;
    return norm(readText(rec, CONFIG.fields.bucket)).toLowerCase() === 'services';
  }
  // ── CO money helpers ───────────────────────────────────────────────
  // A change order carries two kinds of line discount that pull in opposite
  // directions: a concession on ADDED gear (money off) and the discount the
  // REMOVED gear originally sold with (the credit is what the customer PAID,
  // not list). Netting the two into one "Discount" line per section produced
  // a sign-flipped total (abs of a negative net) and a number nobody could
  // read once the rates differed. So on a CO each band explains itself:
  //   - Added band: list, then "Discount on added items", then the band
  //     total.
  //   - Removed band: every line and total is the credit at what the
  //     customer PAID (list minus the discount the gear sold with, folded
  //     into the line amount — decided 2026-09-11: a "+$102 discount"
  //     line against a credit read as noise). Service charges riding on a
  //     returned item (restocking fees) are the one extra line: "Fees on
  //     returned items", above the credit.
  //   - Section footers show one net Total; the Change Order Totals block
  //     breaks equipment out the same way.
  // Base proposals only carry positive discounts and keep their layout.
  function discSum(recs) { return sumRecs(recs, CONFIG.fields.lineDiscount); }
  /** Equipment (hardware) sum — net of the line discounts when `net`. */
  function hardwareSum(recs, net) {
    var h = sumRecs(recs, CONFIG.fields.hardware);
    return net ? h - discSum(recs) : h;
  }
  var LBL_DISC_ADD = 'Discount on added items';
  /** A service line riding under a parent that is NOT itself a credit —
   *  e.g. a restocking fee attached to a returned item. In the Removed band
   *  its charge is part of the returned item's credit (it sums into the
   *  bucket row and the band credit like any other line beneath the item)
   *  but it is not a returned UNIT, so it stays out of the qty column. */
  function isServiceCharge(rec) {
    return isServicesRec(rec) && !!connFirst(rec, CONFIG.fields.accessoryParent) &&
           coActionOf(rec) !== 'remove';
  }
  /** Band money for one CO band. Added band: cost at list, `disc` = the
   *  discounts to show beneath. Removed band: cost is the NET credit — each
   *  returned item at what was paid (own discount folded in) PLUS any
   *  service charge riding on it (restocking fee) — so the bucket row and
   *  the band credit are exactly the sum of the lines printed above them;
   *  `disc` stays 0 there. rmHardware / rmDisc / rmRate / rmUniform
   *  describe the original discount for the credit caption. */
  function newBandTotals() {
    return { qty: 0, cost: 0, disc: 0, rmHardware: 0, rmDisc: 0, rmRate: null, rmUniform: true };
  }
  function bandSums(recs, band) {
    var s = newBandTotals();
    for (var i = 0; i < recs.length; i++) {
      var r = recs[i];
      var disc = readNum(r, CONFIG.fields.lineDiscount);
      if (band === 'rm') {
        s.cost += readNum(r, CONFIG.fields.cost) - disc;   // credit at what was paid
        if (isServiceCharge(r)) continue;                   // a charge, not a returned unit
        s.qty += readNum(r, CONFIG.fields.qty);
        var hw = readNum(r, CONFIG.fields.hardware);
        if (Math.abs(hw) > 0.004) {
          var rate = disc / hw;
          if (s.rmRate === null) s.rmRate = rate;
          else if (Math.abs(rate - s.rmRate) > 0.005) s.rmUniform = false;
          s.rmHardware += hw; s.rmDisc += disc;
        }
      } else {
        s.qty += readNum(r, CONFIG.fields.qty);
        s.cost += readNum(r, CONFIG.fields.cost);
        s.disc += disc;
      }
    }
    return s;
  }
  function mergeBandSums(tot, s) {
    tot.qty += s.qty; tot.cost += s.cost; tot.disc += s.disc;
    tot.rmHardware += s.rmHardware; tot.rmDisc += s.rmDisc;
    if (s.rmRate !== null) {
      if (tot.rmRate === null) tot.rmRate = s.rmRate;
      else if (Math.abs(s.rmRate - tot.rmRate) > 0.005) tot.rmUniform = false;
    }
    if (!s.rmUniform) tot.rmUniform = false;
  }
  /** Caption beneath the removed band's credit: the credit is net of the
   *  discount the items originally sold with. Names the rate when every
   *  returned item carried the same one. '' when nothing was discounted. */
  function rmCreditNote(tot) {
    if (Math.abs(tot.rmDisc) < 0.004 || Math.abs(tot.rmHardware) < 0.004) return '';
    var pct = Math.round(Math.abs(tot.rmDisc / tot.rmHardware) * 1000) / 10;
    var pctText = String(pct).replace(/\.0$/, '') + '%';
    return tot.rmUniform
      ? 'Credits reflect the ' + pctText + ' discount applied to the original items.'
      : 'Credits reflect the discounts applied to the original items.';
  }
  /** Display for the money a discount line APPLIES to its band: a positive
   *  discount takes money off ("–$66.00"), a negative one (removed side)
   *  gives it back ("+$102.00"). `dash` is the minus glyph convention of the
   *  caller ('–' on page, '-' in the publish payload). */
  function discDelta(disc, fmt, dash) {
    return (disc < 0 ? '+' : dash) + fmt(Math.abs(disc));
  }
  /** Change Order Totals money — ONE partition shared by the on-page
   *  render, the publish payload and the SCW.proposalGridTotals stash, so
   *  the totals block always agrees with the bands:
   *    addRecs  — every non-Remove line except the fee lines below
   *    rmRecs   — Remove-action lines (credits)
   *    feeRecs  — service charges riding on a Remove-action parent
   *               (restocking fees): part of the returned items' credit,
   *               exactly as the Removed band prints them
   *  returnedCredit = Σ rm net credit + Σ fee charge (equipment + labor)
   *  feeLabor       = the fee lines' labor money, which the Removed band
   *                   counts inside the credit — so Installation Net leaves
   *                   it out and Equipment Net takes it in (no double count).
   *  lines: Equipment added · Discount on added items · Returned items
   *  (credit). Lines that would be $0 / have no records are omitted. */
  function coTotalsMoney(records, fmt, dash) {
    fmt = fmt || money; dash = dash || '–';
    var byId = Object.create(null), i, r;
    for (i = 0; i < records.length; i++) { if (records[i] && records[i].id) byId[records[i].id] = records[i]; }
    var addRecs = [], rmRecs = [], feeRecs = [];
    for (i = 0; i < records.length; i++) {
      r = records[i];
      if (coActionOf(r) === 'remove') { rmRecs.push(r); continue; }
      var pc = isServiceCharge(r) ? connFirst(r, CONFIG.fields.accessoryParent) : null;
      var parent = pc && byId[pc.id];
      if (parent && coActionOf(parent) === 'remove') feeRecs.push(r);
      else addRecs.push(r);
    }
    var equipAdd = hardwareSum(addRecs, false);
    var discAdd  = discSum(addRecs);
    var feeLabor = sumRecs(feeRecs, CONFIG.fields.labor);
    var returnedCredit = hardwareSum(rmRecs, true) + hardwareSum(feeRecs, true) + feeLabor;
    var lines = [];
    if (addRecs.length && Math.abs(equipAdd) > 0.004) {
      lines.push({ type: 'sub', label: 'Equipment added', value: fmt(equipAdd) });
    }
    if (Math.abs(discAdd) > 0.004) {
      lines.push({ type: 'disc', label: LBL_DISC_ADD, value: discDelta(discAdd, fmt, dash) });
    }
    if ((rmRecs.length || feeRecs.length) && Math.abs(returnedCredit) > 0.004) {
      lines.push({ type: 'sub', label: 'Returned items (credit)', value: fmt(returnedCredit) });
    }
    return { lines: lines, equipAdd: equipAdd, discAdd: discAdd, returnedCredit: returnedCredit, feeLabor: feeLabor };
  }

  // ── render ────────────────────────────────────────────────────────
  function tbd() { return '<span class="scw-pg2-tbd">TBD</span>'; }

  function renderGrid(tree, opts) {
    var F = CONFIG.fields;
    var masked = opts.masked;
    var rows = [];
    var anyNonZeroL1 = false;
    var isCO = false;
    for (var ci = 0; ci < tree.allRecords.length; ci++) {
      if (coActionOf(tree.allRecords[ci])) { isCO = true; break; }
    }

    function amountHtml(n, maskThis) {
      return maskThis ? tbd() : esc(money(n));
    }
    function laborSum(recs) { return masked ? 0 : sumRecs(recs, F.labor); }

    function pushRow(cls, cells) {
      rows.push({ cls: cls, cells: cells });
    }

    // ── shared emitters (base + banded-CO paths) ────────────────────
    function emitBucketHeaderRow(bctx, promoted, showQtyCost) {
      pushRow(
        'scw-pg2-l2' + (promoted ? ' scw-pg2-l2--promoted' : '') +
          (bctx.kind !== 'default' ? ' scw-pg2-l2--' + bctx.kind : ''),
        promoted
          ? [{ html: esc(bctx.displayLabel), cls: 'scw-pg2-l1-label' },
             { html: showQtyCost ? '<strong>Qty</strong>' : '' },
             { html: showQtyCost ? '<strong>Cost</strong>' : '' }]
          : [{ html: esc(bctx.displayLabel) }, { html: '' }, { html: '' }]
      );
    }

    function emitProductBlock(product, accessories, bctx, tint, first) {
      var tintCls = tint ? ' scw-pg2-co-' + tint : '';
      // Removed band on a CO: equipment credits at what the customer paid
      // (the line's own discount folded in). Added band shows list; its
      // discount is the band's own line beneath (emitBands).
      var netRm = isCO && tint === 'rm';

      // L3 product line — qty/cost of PARENT devices only.
      if (!bctx.hideL3 && !isBlankish(product.label)) {
        var pQty = sumRecs(product.items, F.qty);
        var pHardware = hardwareSum(product.items, netRm);
        pushRow('scw-pg2-l3' + (first ? ' scw-pg2-l3--first' : '') + tintCls, [
          { html: esc(product.label) },
          { html: '<strong>' + Math.round(pQty) + '</strong>' },
          { html: '<strong>' + amountHtml(pHardware, false) + '</strong>' }
        ]);
        // Quiet catalog-description sub-row, directly under the name and
        // above the labor description(s). No qty / cost of its own.
        var pDescHtml = productDescHtmlOf(product.items, bctx.descKind);
        if (pDescHtml) {
          pushRow('scw-pg2-l3desc' + tintCls, [
            { html: '<div class="scw-pg2-l3-desc">' + descBlocksSpaced(pDescHtml) + '</div>' },
            { html: '' }, { html: '' }
          ]);
        }
      }

      // L4 install-description lines — qty + labor.
      product.l4Order.forEach(function (dk) {
        var l4 = product.l4s[dk];
        var hasLabel = !isBlankish(norm(stripHtml(l4.html)));
        if (!hasLabel) return;   // blank L4 header → hidden (v1 parity)
        var l4Qty = sumRecs(l4.items, F.qty);
        var l4Labor = sumRecs(l4.items, F.labor);
        var camHtml = '';
        if (bctx.context === 'drop') {
          var list = designatorList(l4.items);
          // Same tight labeled callout as Connected devices.
          if (list) camHtml = '<span class="scw-pg2-l4-conn"><b>Applies to:</b> ' + esc(list) + '</span>';
        }
        // Connected devices (labeled, with a device count) — beneath the
        // labor description. Only names that resolve to records in THIS
        // view; deduped so the count is unique devices. When SEVERAL units
        // in the group each carry their own devices (e.g. two switches on
        // one line), the callout splits PER UNIT — "SW-001 — 19 connected
        // devices: …" — so which devices hang off which unit stays legible.
        var connUnits = [];
        l4.items.forEach(function (it) {
          var raw = it[F.connectedDevices + '_raw'];
          if (!Array.isArray(raw)) return;
          var names = [], seen = Object.create(null);
          raw.forEach(function (c) {
            if (!c || !c.id || !tree.byId[c.id]) return;
            var t = norm(stripHtml(c.identifier));
            if (t && !isBlankish(t) && !seen[t]) { seen[t] = 1; names.push(t); }
          });
          if (names.length) connUnits.push({ rec: it, names: names });
        });
        var connHtml = '';
        if (connUnits.length > 1) {
          for (var cu = 0; cu < connUnits.length; cu++) {
            var uLbl = designatorOf(connUnits[cu].rec) || ('Unit ' + (cu + 1));
            var uN = connUnits[cu].names.length;
            connHtml += '<span class="scw-pg2-l4-conn"><b>' + esc(uLbl) + ' — ' + uN +
              ' connected device' + (uN === 1 ? '' : 's') + ':</b> ' +
              esc(compressLabels(connUnits[cu].names)) + '</span>';
          }
        } else if (connUnits.length === 1) {
          var oN = connUnits[0].names.length;
          connHtml = '<span class="scw-pg2-l4-conn"><b>' + oN + ' connected device' +
            (oN === 1 ? '' : 's') + ':</b> ' + esc(compressLabels(connUnits[0].names)) + '</span>';
        }
        pushRow('scw-pg2-l4' + (bctx.hideQtyCost ? ' scw-pg2-hide-qtycost' : '') + tintCls, [
          { html: '<span class="scw-pg2-l4-desc">' + l4.html + '</span>' + camHtml + connHtml },
          { html: bctx.hideQtyCost ? '' : '<strong>' + Math.round(l4Qty) + '</strong>' },
          { html: bctx.hideQtyCost ? '' : '<strong>' + (masked ? tbd() : esc(money(l4Labor))) + '</strong>' }
        ]);
      });

      // Children split: mounting hardware (rolled up per accessory product)
      // vs SERVICE lines attached to this product (one row each, below).
      var hwAccs = [], svcKids = [];
      accessories.forEach(function (a) { (isServicesRec(a) ? svcKids : hwAccs).push(a); });

      // Mounting-hardware cluster beneath the product: one line per
      // accessory product (equipment price), + labor sub-line when the
      // accessory carries install labor.
      if (hwAccs.length) {
        var byProduct = Object.create(null), order = [];
        hwAccs.forEach(function (a) {
          var name = cleanProductLabel(readText(a, F.accessoryProduct)) ||
                     cleanProductLabel(readText(a, F.product)) || 'Mounting Hardware';
          if (!byProduct[name]) { byProduct[name] = []; order.push(name); }
          byProduct[name].push(a);
        });
        order.forEach(function (name) {
          var grp = byProduct[name];
          var gQty = sumRecs(grp, F.qty);
          var gHardware = hardwareSum(grp, netRm);
          var gLabor = sumRecs(grp, F.labor);
          // Parent designators — cam/reader parents only (v1 parity).
          var parentRecs = [];
          grp.forEach(function (a) {
            var pc = connFirst(a, F.accessoryParent);
            var parent = pc && tree.byId[pc.id];
            if (parent && isCamReaderRec(parent)) parentRecs.push(parent);
          });
          var pl = designatorList(parentRecs);
          pushRow('scw-pg2-mount' + tintCls, [
            { html: esc(name) + (pl ? '<span class="scw-pg2-l4-conn">' + esc(pl) + '</span>' : '') },
            { html: String(Math.round(gQty)) },
            { html: esc(money(gHardware)) }
          ]);
          if (gLabor > 0) {
            var desc = '';
            for (var gi = 0; gi < grp.length; gi++) {
              if (readNum(grp[gi], F.labor) > 0) {
                desc = readText(grp[gi], F.installDesc);
                if (desc) break;
              }
            }
            if (desc) {
              pushRow('scw-pg2-mount-labor' + tintCls, [
                { html: esc(desc) },
                { html: '' },
                { html: masked ? tbd() : esc(money(gLabor)) }
              ]);
            }
          }
        });
      }

      // Service lines attached to this product (worksheet-v2 serviceParent —
      // e.g. "30% restocking fee on returning …"): description as the label,
      // the line's own charge (labor + equipment) as the cost. Inside the
      // Removed band a positive charge is NOT painted credit-red.
      svcKids.forEach(function (a) {
        var descHtml = sanitizeLimited(a[F.installDesc]);
        var text = norm(stripHtml(descHtml));
        var amt = readNum(a, F.labor) + readNum(a, F.hardware);
        pushRow('scw-pg2-svc-child' + tintCls + (amt > 0 ? ' scw-pg2-svc-child--charge' : ''), [
          { html: '<span class="scw-pg2-l4-desc">' + (isBlankish(text) ? 'Service' : descHtml) + '</span>' },
          { html: String(Math.round(readNum(a, F.qty))) },
          { html: masked ? tbd() : esc(money(amt)) }
        ]);
      });
    }

    // L2 footer — total = hardware + labor for the whole bucket
    // (accessories included); qty shown only for the drop bucket.
    function emitBucketFooter(bctx) {
      var bHardware = sumRecs(bctx.allRecs, F.hardware);
      var bLabor = laborSum(bctx.allRecs);
      var bQty = sumRecs(bctx.parentRecs, F.qty);
      pushRow('scw-pg2-l2foot' + (bctx.hideQtyCost ? ' scw-pg2-hide-qtycost' : ''), [
        { html: '<strong>' + esc(bctx.displayLabel) + '</strong>', cls: 'scw-pg2-l2foot-label' },
        { html: bctx.context === 'drop' ? '<strong>' + Math.round(bQty) + '</strong>' : '' },
        { html: '<strong>' + (masked && bLabor === 0 && bHardware === 0 ? tbd() : esc(money(bHardware + bLabor))) + '</strong>' }
      ]);
    }

    // Banded CO: an "Items to be Added" band then an "Items to be
    // Removed" band per section — mirrors the live v1 + co-band-mockup
    // presentation. Band money sums the LINE TOTAL (F.cost), the same
    // figure co-band-mockup's costMap used.
    function emitBands(bctxList, sectionPromoted) {
      ['add', 'rm'].forEach(function (band) {
        var inBand = [];
        bctxList.forEach(function (bctx) {
          var prs = bctx.prods.filter(function (pr) { return pr.band === band; });
          if (prs.length) inBand.push({ bctx: bctx, prs: prs });
        });
        if (!inBand.length) return;
        var bandLabel = band === 'add' ? 'Items to be Added' : 'Items to be Removed';
        pushRow('scw-pg2-band scw-pg2-band--' + band, [
          { html: esc(bandLabel) }, { html: '' }, { html: '' }
        ]);
        // Added band: lines at list → subtotal → "Discount on added items" →
        // total. Removed band: lines at the NET credit → credit (the SAME
        // figure Change Order Totals shows as "Equipment removed (credit)")
        // → caption → fees riding on the returned items, listed beneath
        // the credit rather than folded into it. See bandSums.
        var tot = newBandTotals();
        inBand.forEach(function (e) {
          if (!sectionPromoted) emitBucketHeaderRow(e.bctx, false, false);
          var recs = [];
          e.prs.forEach(function (pr, pi) {
            emitProductBlock(pr.product, pr.accessories, e.bctx, band, pi === 0);
            recs = recs.concat(pr.product.items, pr.accessories);
          });
          var s = bandSums(recs, band);
          mergeBandSums(tot, s);
          pushRow('scw-pg2-band-sub scw-pg2-band-sub--' + band, [
            { html: '<strong>' + esc(e.bctx.displayLabel) + '</strong>', cls: 'scw-pg2-l2foot-label' },
            { html: '<strong>' + Math.round(s.qty) + '</strong>' },
            { html: '<strong>' + esc(bandMoney(s.cost)) + '</strong>' }
          ]);
        });
        if (band === 'rm') {
          // One credit figure = the sum of every line printed above it
          // (returned items net of their original discount + any fee riding
          // on them), then the caption. Same number Change Order Totals
          // shows as "Returned items (credit)".
          var note = rmCreditNote(tot);
          pushRow('scw-pg2-band-total scw-pg2-band-total--rm' +
                  (note ? ' scw-pg2-band-total--has-disc' : ''), [
            { html: '<strong>' + esc(bandLabel + ' — credit') + '</strong>', cls: 'scw-pg2-l2foot-label' },
            { html: '<strong>' + Math.round(tot.qty) + '</strong>' },
            { html: '<strong>' + esc(bandMoney(tot.cost)) + '</strong>' }
          ]);
          if (note) {
            pushRow('scw-pg2-band-note scw-pg2-band-note--rm scw-pg2-band-last', [
              { html: esc(note), cls: 'scw-pg2-l2foot-label' }, { html: '' }, { html: '' }
            ]);
          }
          return;
        }
        var hasBandDisc = Math.abs(tot.disc) > 0.004;
        pushRow('scw-pg2-band-total scw-pg2-band-total--add' +
                (hasBandDisc ? ' scw-pg2-band-total--has-disc' : ''), [
          { html: '<strong>' + esc(bandLabel + ' — subtotal') + '</strong>', cls: 'scw-pg2-l2foot-label' },
          { html: '<strong>' + Math.round(tot.qty) + '</strong>' },
          { html: '<strong>' + esc(bandMoney(tot.cost)) + '</strong>' }
        ]);
        if (hasBandDisc) {
          pushRow('scw-pg2-band-disc scw-pg2-band-disc--add', [
            { html: esc(LBL_DISC_ADD), cls: 'scw-pg2-l2foot-label' },
            { html: '' },
            { html: esc(discDelta(tot.disc, money, '–')) }
          ]);
          pushRow('scw-pg2-band-total scw-pg2-band-total--add scw-pg2-band-net', [
            { html: '<strong>' + esc(bandLabel + ' — total') + '</strong>', cls: 'scw-pg2-l2foot-label' },
            { html: '' },
            { html: '<strong>' + esc(bandMoney(tot.cost - tot.disc)) + '</strong>' }
          ]);
        }
      });
    }

    tree.l1s.forEach(function (l1g) {
      var promoted = isBlankish(l1g.label);   // blank L1 → L2s act as L1

      // L1 subtotal across every record (incl. accessories) in this L1.
      var l1Recs = [];
      l1g.bucketOrder.forEach(function (bk) {
        var b = l1g.buckets[bk];
        b.productOrder.forEach(function (pk) {
          var p = b.products[pk];
          p.items.forEach(function (it) {
            l1Recs.push(it);
            (tree.accByParent[it.id] || []).forEach(function (a) { l1Recs.push(a); });
          });
        });
      });
      var rule = findRenameRule(l1Recs);
      var l1Subtotal = sumRecs(l1Recs, F.hardware) + laborSum(l1Recs);
      if (Math.abs(l1Subtotal) >= 0.01) anyNonZeroL1 = true;
      var showHdr = Math.abs(l1Subtotal) >= 0.01;

      // Per-bucket context + product units (accessories attached).
      var bctxs = [];
      l1g.bucketOrder.forEach(function (bk) {
        var bucket = l1g.buckets[bk];
        var kind = bucketKind(bucket);
        var displayLabel = bucket.label;
        if (rule && rule.renames[displayLabel]) displayLabel = rule.renames[displayLabel];
        if (promoted && kind === 'assumptions') displayLabel = 'General Project Assumptions';
        var bctx = {
          kind: kind,
          descKind: descKindOf(bucket, kind),
          displayLabel: displayLabel,
          context: contextOf(displayLabel, bucket),
          // Services: the product-name header shows only when the line HAS
          // a product (productized services, 2026-10-23 — the blank-label
          // gate below hides it for description-only lines, as before);
          // qty/cost and the subtotal are kept either way. Assumptions hide
          // all of it.
          hideL3: kind === 'assumptions',
          hideQtyCost: kind === 'assumptions',
          prods: [], parentRecs: [], allRecs: []
        };
        bucket.productOrder.forEach(function (pk) {
          var product = bucket.products[pk];
          var accessories = [];
          product.items.forEach(function (it) {
            bctx.parentRecs.push(it);
            bctx.allRecs.push(it);
            (tree.accByParent[it.id] || []).forEach(function (a) {
              accessories.push(a);
              bctx.allRecs.push(a);
            });
          });
          if (isCO) {
            coProductSlices(product, accessories).forEach(function (sl) {
              bctx.prods.push({ product: sl.product, accessories: sl.accessories, band: sl.band });
            });
          } else {
            bctx.prods.push({ product: product, accessories: accessories, band: '' });
          }
        });
        if (bctx.parentRecs.length) bctxs.push(bctx);
      });

      if (promoted) {
        // Each promoted bucket is its own section.
        bctxs.forEach(function (bctx) {
          emitBucketHeaderRow(bctx, true, showHdr);
          if (isCO) {
            emitBands([bctx], true);
          } else {
            bctx.prods.forEach(function (pr, pi) {
              emitProductBlock(pr.product, pr.accessories, bctx, '', pi === 0);
            });
          }
          if (bctx.kind !== 'assumptions') {
            if (!isCO) emitBucketFooter(bctx);
            pushL1Footer(bctx.displayLabel, bctx.allRecs);
          }
        });
        return;
      }

      pushRow('scw-pg2-l1', [
        { html: esc(l1g.label), cls: 'scw-pg2-l1-label' },
        { html: showHdr ? '<strong>Qty</strong>' : '' },
        { html: showHdr ? '<strong>Cost</strong>' : '' }
      ]);

      if (isCO) {
        emitBands(bctxs, false);
      } else {
        bctxs.forEach(function (bctx) {
          emitBucketHeaderRow(bctx, false, false);
          bctx.prods.forEach(function (pr, pi) {
            emitProductBlock(pr.product, pr.accessories, bctx, '', pi === 0);
          });
          if (bctx.kind !== 'assumptions') emitBucketFooter(bctx);
        });
      }

      pushL1Footer(l1g.label, l1Recs);
    });

    function pushL1Footer(title, recs) {
      var hardware = sumRecs(recs, F.hardware);
      var labor = laborSum(recs);
      var subtotal = hardware + labor;
      if (Math.abs(subtotal) < 0.01) return;
      // SIGNED sum — on a CO the Removed band's discounts are negative (the
      // credit shrinks to what was paid) and must ADD to the total; abs()
      // subtracted them and shorted the section by twice the net discount.
      var discount = sumRecs(recs, F.lineDiscount);
      var hasDiscount = Math.abs(discount) > 0.004;
      rows.push({ cls: 'scw-pg2-l1foot scw-pg2-l1foot--title', title: title });
      if (isCO) {
        // The bands above already explain the money per side; one net Total.
        rows.push({ cls: 'scw-pg2-l1foot scw-pg2-l1foot--final scw-pg2-l1foot--last', label: 'Total', value: money(subtotal - discount) });
      } else if (hasDiscount) {
        rows.push({ cls: 'scw-pg2-l1foot scw-pg2-l1foot--sub', label: 'Subtotal', value: money(subtotal) });
        rows.push({ cls: 'scw-pg2-l1foot scw-pg2-l1foot--disc', label: 'Discount', value: (discount < 0 ? '+' : '–') + money(Math.abs(discount)) });
        rows.push({ cls: 'scw-pg2-l1foot scw-pg2-l1foot--final scw-pg2-l1foot--last', label: 'Total', value: money(subtotal - discount) });
      } else {
        rows.push({ cls: 'scw-pg2-l1foot scw-pg2-l1foot--final scw-pg2-l1foot--last', label: 'Total', value: money(subtotal) });
      }
    }

    // ── project totals ──────────────────────────────────────────────
    if (opts.showProjectTotals && tree.allRecords.length) {
      var equipmentSubtotal = sumRecs(tree.allRecords, F.hardware);
      var lineItemDiscounts = sumRecs(tree.allRecords, F.lineDiscount);
      var proposalDiscount = Math.abs(readDetailNum('2302'));
      var discountNote = readDetail('2291');
      // CO: fees riding on returned items are part of the returned items'
      // credit (as the Removed band prints them), so their labor money moves
      // from Installation Net into Equipment Net. Grand total unchanged.
      var co = isCO ? coTotalsMoney(tree.allRecords, money, "–") : null;
      var equipmentTotal = equipmentSubtotal - lineItemDiscounts + (co ? co.feeLabor : 0);
      var installationTotal = sumRecs(tree.allRecords, F.labor) - (co ? co.feeLabor : 0);
      var grandTotal = equipmentTotal + installationTotal - proposalDiscount;
      var hasAnyDiscount = lineItemDiscounts !== 0 || proposalDiscount !== 0;

      rows.push({ cls: 'scw-pg2-pt scw-pg2-l1foot--title scw-pg2-pt--first',
        title: isCO ? 'Change Order Totals' : 'Project Totals' });
      if (co) {
        // Equipment added / Discount on added items / Returned items
        // (credit) → Equipment Net — each the same figure its band shows.
        co.lines.forEach(function (ln) {
          rows.push({ cls: 'scw-pg2-pt scw-pg2-l1foot--' + ln.type + ' scw-pg2-pt--tight', label: ln.label, value: ln.value });
        });
      } else if (hasAnyDiscount) {
        rows.push({ cls: 'scw-pg2-pt scw-pg2-l1foot--sub scw-pg2-pt--tight', label: 'Equipment Subtotal', value: money(equipmentSubtotal) });
        if (lineItemDiscounts !== 0) {
          rows.push({ cls: 'scw-pg2-pt scw-pg2-l1foot--disc scw-pg2-pt--tight', label: 'Line Item Discounts', value: (lineItemDiscounts < 0 ? '+' : '–') + money(Math.abs(lineItemDiscounts)) });
        }
      }
      rows.push({ cls: 'scw-pg2-pt scw-pg2-l1foot--final scw-pg2-pt--equipment', label: isCO ? 'Equipment Net' : 'Equipment Total', value: money(equipmentTotal) });
      rows.push({ cls: 'scw-pg2-pt scw-pg2-l1foot--final scw-pg2-pt--install', label: isCO ? 'Installation Net' : 'Installation Total',
        value: masked ? null : money(installationTotal), maskedValue: masked });
      if (proposalDiscount !== 0) {
        rows.push({ cls: 'scw-pg2-pt scw-pg2-l1foot--disc scw-pg2-pt--tight', label: 'Proposal Discount', value: '–' + money(proposalDiscount), note: discountNote });
      }
      rows.push({ cls: 'scw-pg2-pt scw-pg2-l1foot--final scw-pg2-pt--grand scw-pg2-pt--last',
        label: isCO ? 'Change Order Total' : 'Grand Total',
        value: masked ? null : money(grandTotal), maskedValue: masked });
    }

    // ── materialize ─────────────────────────────────────────────────
    var html = ['<table class="scw-pg2-table"><colgroup>' +
      '<col class="scw-pg2-col-label"><col class="scw-pg2-col-qty"><col class="scw-pg2-col-cost">' +
      '</colgroup><tbody>'];
    rows.forEach(function (row) {
      if (row.title !== undefined) {
        // Full-width cell — a colspan-2 title stopped at the qty column's
        // edge instead of reaching the table's right edge.
        html.push('<tr class="' + row.cls + '"><td colspan="3"><div class="scw-pg2-l1foot-title">' +
          esc(row.title) + '</div></td></tr>');
      } else if (row.label !== undefined) {
        var valueHtml = row.maskedValue ? '<strong>' + tbd() + '</strong>' : esc(row.value);
        // Label + value share one flexed cell so the label sits snug
        // against its value at the right edge (separate table columns
        // left a fixed-width gap).
        html.push('<tr class="' + row.cls + '"><td colspan="3">' +
          '<div class="scw-pg2-l1foot-line">' +
          '<div class="scw-pg2-l1foot-label">' + esc(row.label) + '</div>' +
          '<div class="scw-pg2-l1foot-value">' + valueHtml + '</div>' +
          '</div>' +
          (row.note ? '<div class="scw-pg2-disc-note">' + esc(row.note) + '</div>' : '') +
          '</td></tr>');
      } else {
        html.push('<tr class="' + row.cls + '">' + row.cells.map(function (c) {
          return '<td class="' + (c.cls || '') + '">' + c.html + '</td>';
        }).join('') + '</tr>');
      }
    });
    html.push('</tbody></table>');

    var el = document.createElement('div');
    el.className = 'scw-pg2';
    el.innerHTML = html.join('');
    if (!anyNonZeroL1) {
      el.querySelectorAll('.scw-pg2-l1 td:nth-child(2), .scw-pg2-l1 td:nth-child(3)')
        .forEach(function (td) { td.innerHTML = ''; });
    }
    return el;
  }

  // ── CO "What's Changing" manifest (dormant until v1 retires) ──────
  // proposal-grid.js (v1) still renders and owns #scw-co-change-summary;
  // the publish pipeline scrapes that element scene-wide and the e-sign
  // walker consumes the same scw-cos-* structure. When v1 is deleted,
  // flip CONFIG.ownCoManifest — v2 then renders the IDENTICAL id +
  // structure from the model, so scrapeCoChangeSummary and everything
  // downstream keep working unchanged.
  var CO_SUMMARY_ID = 'scw-co-change-summary';
  function coMoney(n) {
    return (n < 0 ? '−' : '') + '$' + Math.abs(n || 0).toLocaleString('en-US',
      { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function injectManifestCss() {
    var ID = 'scw-pg2-cos-css';
    if (document.getElementById(ID) || document.getElementById('scw-co-rm-css')) return;
    var S = '#' + CO_SUMMARY_ID;
    var s = document.createElement('style');
    s.id = ID;
    s.textContent = [
      S + ' { margin: 0 0 16px; border: 1px solid #dbe4ee; border-radius: 10px; overflow: hidden; background: #fff; font-family: system-ui, -apple-system, sans-serif; }',
      S + ' .scw-cos-title { padding: 9px 16px 8px; background: #163C6E; color: #fff; font-size: 13px; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; cursor: pointer; user-select: none; display: flex; align-items: center; gap: 8px; }',
      S + ' .scw-cos-chevron { margin-left: auto; font-size: 12px; line-height: 1; transition: transform 0.15s ease; }',
      S + '.scw-cos-collapsed .scw-cos-chevron { transform: rotate(-90deg); }',
      S + '.scw-cos-collapsed .scw-cos-desc, ' + S + '.scw-cos-collapsed .scw-cos-cols { display: none; }',
      S + '.scw-cos--docked { margin: 12px 0 4px; width: 66%; min-width: 560px; max-width: 100%; }',
      S + ' .scw-cos-desc { padding: 8px 16px; background: #f0f4fa; color: #334155; font-size: 12px; line-height: 1.45; border-bottom: 1px solid #dbe4ee; }',
      S + ' .scw-cos-desc b { color: #163C6E; }',
      S + ' .scw-cos-cols { display: flex; flex-wrap: wrap; }',
      S + ' .scw-cos-col { flex: 1 1 320px; min-width: 280px; padding: 12px 16px; }',
      S + ' .scw-cos-col--add { box-shadow: inset 4px 0 0 #059669; }',
      S + ' .scw-cos-col--rm  { box-shadow: inset 4px 0 0 #e11d48; background: #fff7f7; }',
      S + ' .scw-cos-head { font-size: 11px; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; margin-bottom: 8px; }',
      S + ' .scw-cos-col--add .scw-cos-head { color: #065f46; }',
      S + ' .scw-cos-col--rm  .scw-cos-head { color: #9f1239; }',
      S + ' table.scw-cos-table { width: 100%; border-collapse: collapse; }',
      S + ' table.scw-cos-table td { padding: 4px 6px; font-size: 12.5px; color: #1e293b; border-bottom: 1px solid #eef2f7; vertical-align: top; }',
      S + ' td.scw-cos-qty { width: 42px; text-align: right; color: #64748b; white-space: nowrap; }',
      S + ' td.scw-cos-amt { width: 96px; text-align: right; font-weight: 600; white-space: nowrap; }',
      S + ' .scw-cos-col--rm td.scw-cos-amt { color: #be123c; }',
      S + ' .scw-cos-lbl { color: #64748b; font-size: 11.5px; }',
      S + ' .scw-cos-meta { display: block; color: #64748b; font-size: 11px; margin-top: 1px; }',
      S + ' tr.scw-cos-sub td { border-bottom: 0; padding-top: 7px; font-weight: 800; font-size: 12.5px; }',
      S + ' .scw-cos-net { display: flex; justify-content: flex-end; align-items: baseline; gap: 10px; padding: 9px 16px; border-top: 1px solid #dbe4ee; background: #f8fafc; font-size: 13px; font-weight: 800; color: #163C6E; }',
      S + ' .scw-cos-net-label { font-size: 11px; letter-spacing: .07em; text-transform: uppercase; color: #64748b; }',
      S + ' .scw-cos-desc .scw-cos-g { color: #059669; }',
      S + ' .scw-cos-desc .scw-cos-r { color: #e11d48; }'
    ].join('\n');
    document.head.appendChild(s);
  }

  function renderCoManifest(tree) {
    var F = CONFIG.fields;
    var adds = [], removes = [], anyAction = false;

    function pushEntry(rec, productLabel, loc) {
      var action = coActionOf(rec);
      if (action) anyAction = true;
      var pc = connFirst(rec, F.prefix);
      var prefix = pc ? pc.label : readText(rec, F.prefix);
      var digits = readText(rec, F.number).replace(/\D/g, '');
      var n = parseInt(digits, 10);
      var entry = {
        product: productLabel,
        desig: (prefix && isFinite(n)) ? prefix.toUpperCase() + pad3(n) : '',
        loc: loc,
        qty: readNum(rec, F.qty) || 1,
        amt: readNum(rec, F.cost),
      };
      if (action === 'remove') removes.push(entry);
      // Adds: only rows with something to show (skips assumptions rows).
      else if (entry.product || entry.amt) adds.push(entry);
    }

    tree.l1s.forEach(function (l1g) {
      l1g.bucketOrder.forEach(function (bk) {
        var bucket = l1g.buckets[bk];
        bucket.productOrder.forEach(function (pk) {
          var product = bucket.products[pk];
          product.items.forEach(function (rec) {
            pushEntry(rec, product.label, l1g.label);
            (tree.accByParent[rec.id] || []).forEach(function (a) {
              var nm = cleanProductLabel(readText(a, F.accessoryProduct)) ||
                       cleanProductLabel(readText(a, F.product)) || 'Mounting Hardware';
              pushEntry(a, nm, l1g.label);
            });
          });
        });
      });
    });

    var summary = document.getElementById(CO_SUMMARY_ID);
    if (!anyAction) { if (summary) summary.remove(); return; }
    injectManifestCss();

    if (!summary) {
      summary = document.createElement('div');
      summary.id = CO_SUMMARY_ID;
      var stepper = document.querySelector('.scw-ops-stepper');
      var grid = document.querySelector('.scw-pg2');
      if (stepper) stepper.parentNode.insertBefore(summary, stepper.nextSibling);
      else if (grid && grid.parentNode) grid.parentNode.insertBefore(summary, grid);
      else return;
    }

    // Merge identical products (same product + location) into one row —
    // qty/amounts sum, designators join into the meta line (v1 parity).
    function groupEntries(list) {
      var byKey = Object.create(null), order = [];
      list.forEach(function (e) {
        var key = e.product + '¦' + e.loc;
        var g = byKey[key];
        if (g) {
          g.qty += e.qty;
          g.amt += e.amt;
          if (e.desig) g.desigs.push(e.desig);
        } else {
          byKey[key] = { product: e.product, loc: e.loc, qty: e.qty, amt: e.amt, desigs: e.desig ? [e.desig] : [] };
          order.push(key);
        }
      });
      return order.map(function (k) {
        var g = byKey[k];
        g.desig = compressLabels(g.desigs);
        return g;
      });
    }
    var addsG = groupEntries(adds);
    var removesG = groupEntries(removes);
    var countOf = function (list) {
      return list.reduce(function (t, e) { return t + (e.qty || 1); }, 0);
    };
    var locSet = Object.create(null), locCount = 0;
    addsG.concat(removesG).forEach(function (e) {
      if (e.loc && !locSet[e.loc]) { locSet[e.loc] = 1; locCount++; }
    });
    var showLoc = locCount > 1;
    var itemRows = function (list) {
      return list.map(function (e) {
        var meta = [e.desig, showLoc ? e.loc : ''].filter(Boolean).join(' · ');
        return '<tr><td>' + esc(e.product || '(item)') +
          (meta ? '<span class="scw-cos-meta">' + esc(meta) + '</span>' : '') +
          '</td><td class="scw-cos-qty">' + Math.round(e.qty) + '</td>' +
          '<td class="scw-cos-amt">' + esc(coMoney(e.amt)) + '</td></tr>';
      }).join('');
    };
    var subRow = function (label, total) {
      return '<tr class="scw-cos-sub"><td>' + esc(label) + '</td><td></td>' +
        '<td class="scw-cos-amt">' + esc(coMoney(total)) + '</td></tr>';
    };
    var addTotal = addsG.reduce(function (t, e) { return t + e.amt; }, 0);
    var rmTotal = removesG.reduce(function (t, e) { return t + e.amt; }, 0);

    summary.innerHTML =
      '<div class="scw-cos-title">Change Order — What\'s Changing</div>' +
      '<div class="scw-cos-desc">This change order amends the previously approved ' +
        'installation scope. In the itemized list below, added items are shaded ' +
        '<b class="scw-cos-g">green</b>; removed items are shaded ' +
        '<b class="scw-cos-r">red</b> and credited back.</div>' +
      '<div class="scw-cos-cols">' +
        (addsG.length ?
          '<div class="scw-cos-col scw-cos-col--add">' +
            '<div class="scw-cos-head">Adding to install scope (' + countOf(addsG) + ')</div>' +
            '<table class="scw-cos-table"><tbody>' + itemRows(addsG) + subRow('Subtotal — additions', addTotal) + '</tbody></table>' +
          '</div>' : '') +
        (removesG.length ?
          '<div class="scw-cos-col scw-cos-col--rm">' +
            '<div class="scw-cos-head">Removing from install scope — credit (' + countOf(removesG) + ')</div>' +
            '<table class="scw-cos-table"><tbody>' + itemRows(removesG) + subRow('Subtotal — credits', rmTotal) + '</tbody></table>' +
          '</div>' : '') +
      '</div>' +
      '<div class="scw-cos-net"><span class="scw-cos-net-label">Net change</span>' +
      '<span>' + esc(coMoney(addTotal + rmTotal)) + '</span></div>';

    // Dock under the ops stepper + chevron + collapse (v1's behavior).
    var stepperEl = document.querySelector('.scw-ops-stepper');
    if (stepperEl) {
      if (summary.previousElementSibling !== stepperEl) {
        stepperEl.parentNode.insertBefore(summary, stepperEl.nextSibling);
      }
      summary.classList.add('scw-cos--docked');
    }
    var titleEl = summary.querySelector('.scw-cos-title');
    if (titleEl && !titleEl.querySelector('.scw-cos-chevron')) {
      var ch = document.createElement('span');
      ch.className = 'scw-cos-chevron';
      ch.textContent = '▾';
      titleEl.appendChild(ch);
    }
    var stored = null;
    try { stored = window.localStorage.getItem('scwCoSummaryCollapsed'); } catch (e) { /* ignore */ }
    if (stored === '1') summary.classList.add('scw-cos-collapsed');
    else if (stored === '0') summary.classList.remove('scw-cos-collapsed');
    else {
      summary.classList.remove('scw-cos-collapsed');
      if (summary.offsetHeight > 300) summary.classList.add('scw-cos-collapsed');
    }
    // Collapse click binding — same guard attribute v1 uses, so exactly
    // one document-level handler exists whichever module registers first.
    if (!document.documentElement.hasAttribute('data-scw-cos-collapse')) {
      document.documentElement.setAttribute('data-scw-cos-collapse', '1');
      document.addEventListener('click', function (e) {
        var t = e.target && e.target.closest &&
          e.target.closest('#' + CO_SUMMARY_ID + ' .scw-cos-title');
        if (!t) return;
        e.preventDefault();
        e.stopPropagation();
        var sm = t.closest('#' + CO_SUMMARY_ID);
        if (!sm) return;
        var collapsed = !sm.classList.contains('scw-cos-collapsed');
        sm.classList.toggle('scw-cos-collapsed', collapsed);
        try { window.localStorage.setItem('scwCoSummaryCollapsed', collapsed ? '1' : '0'); }
        catch (err) { /* ignore */ }
      }, true);
    }
  }

  // ── publish/PDF data (proposal-pdf-export delegation) ─────────────
  // Builds the EXACT intermediate structure proposal-pdf-export's
  // scrapeGridView() derives from the v1 DOM — sections → buckets →
  // products → lineItems (+ footers, projectTotals) — straight from the
  // flat model, no DOM involved. Values are UNMASKED real numbers;
  // applyTbdToPublishPayload masks them downstream exactly as it does
  // for the v1 scrape. Returns null when v2 can't own the publish for
  // this view (not configured, model not ready, missing columns, or a
  // CO — banded CO publish isn't ported yet; the v1 scrape handles it).
  function pubMoney(n) {
    var v = Number(n || 0);
    // ASCII minus — downstream summary parsers strip non-[0-9.-] chars,
    // so a typographic minus would silently drop the sign.
    return (v < 0 ? '-' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // popts.masked — the publish is TBD (bid not released, or a forced
  // publish-sow-tbd): every subtotal carries EQUIPMENT ONLY, exactly as the
  // masked on-page grid sums them (renderGrid laborSum). The TBD pass in
  // proposal-pdf-export masks the labor lines and the Installation / Grand
  // Total lines; without this the bucket and location subtotals still summed
  // the labor in, so equipment subtracted from them gave the hidden labor
  // away (SW2059, 2026-11-04: every subtotal = equipment + install, to the
  // dollar, $102,752 in all).
  function buildPublishData(v1ViewId, popts) {
    if (!CONFIG.enabled) return null;
    var masked = !!(popts && popts.masked);
    var vcfg = CONFIG.views[v1ViewId];
    if (!vcfg || !vcfg.dataViewKey) return null;
    var records = readRecords(vcfg.dataViewKey);
    if (!records || !records.length) return null;
    if (missingColumns(records, vcfg).length) return null;
    var isCO = false;
    for (var ci = 0; ci < records.length; ci++) {
      if (coActionOf(records[ci])) { isCO = true; break; }
    }
    // CO payloads come from v2 only once v2 OWNS the page (replaceV1) —
    // while v1 is still the visible CO surface, its banded DOM scrape
    // stays the publish source so signed documents can't drift from what
    // is on screen.
    if (isCO && !CONFIG.replaceV1) return null;

    var F = CONFIG.fields;
    var tree = buildTree(records);
    var sections = [];

    function connDevicesOf(recs) {
      var names = [], seen = Object.create(null);
      recs.forEach(function (it) {
        var raw = it[F.connectedDevices + '_raw'];
        if (!Array.isArray(raw)) return;
        raw.forEach(function (c) {
          if (!c || !c.id || !tree.byId[c.id]) return;
          var t = norm(stripHtml(c.identifier));
          if (t && !isBlankish(t) && !seen[t]) { seen[t] = 1; names.push(t); }
        });
      });
      // count = unique devices (the compressed list can be shorter — ranges).
      return { list: compressLabelsArr(names), count: names.length };
    }

    function laborOf(recs) { return masked ? 0 : sumRecs(recs, F.labor); }

    function l1FooterData(title, recs) {
      var subtotal = sumRecs(recs, F.hardware) + laborOf(recs);
      if (Math.abs(subtotal) < 0.01) return null;
      // SIGNED (see pushL1Footer): a CO's removed-side discounts are negative.
      var discount = sumRecs(recs, F.lineDiscount);
      var hasDiscount = Math.abs(discount) > 0.004;
      var lines = [];
      if (isCO) {
        lines.push({ type: 'final', label: 'Total', value: pubMoney(subtotal - discount) });
      } else if (hasDiscount) {
        lines.push({ type: 'sub', label: 'Subtotal', value: pubMoney(subtotal) });
        lines.push({ type: 'disc', label: 'Discount', value: (discount < 0 ? '+' : '-') + pubMoney(Math.abs(discount)) });
        lines.push({ type: 'final', label: 'Total', value: pubMoney(subtotal - discount) });
      } else {
        lines.push({ type: 'final', label: 'Total', value: pubMoney(subtotal) });
      }
      return { title: title, hasDiscount: hasDiscount, lines: lines };
    }

    // Products array for a set of product-units within one bucket. hideL3
    // buckets (services/assumptions) collect ALL their line items under
    // ONE label-less synthetic product — mirrors the v1 scraper.
    function buildBucketProducts(bctx, prs) {
      var products = [];
      var synth = null;
      prs.forEach(function (pr) {
        var product = pr.product, accessories = pr.accessories;
        // Removed band on a CO: equipment credits at what the customer paid.
        var netRm = isCO && pr.band === 'rm';
        var prod = null;
        if (!bctx.hideL3 && !isBlankish(product.label)) {
          var cd = connDevicesOf(product.items);
          // Per-unit breakdown: when SEVERAL parent units in this product
          // group each carry their own connected devices (e.g. two
          // switches on one product line), split the callout per unit —
          // "SW-001 — 19 connected devices: …" — instead of one merged
          // list that hides which devices hang off which unit.
          var cdGroups = null;
          if (product.items.length > 1) {
            var gs = [];
            product.items.forEach(function (unitRec) {
              var one = connDevicesOf([unitRec]);
              if (!one.count) return;
              gs.push({ label: designatorOf(unitRec), count: one.count, devices: one.list });
            });
            if (gs.length > 1) {
              for (var gu = 0; gu < gs.length; gu++) {
                if (!gs[gu].label) gs[gu].label = 'Unit ' + (gu + 1);
              }
              cdGroups = gs;
            }
          }
          prod = {
            level: 3, label: product.label,
            qty: Math.round(sumRecs(product.items, F.qty)),
            cost: pubMoney(hardwareSum(product.items, netRm)),
            rate: '', hideCost: false,
            connectedDevices: cd.list,
            connectedDevicesCount: cd.count,
            connectedDeviceGroups: cdGroups || undefined,
            // Catalog description — proposal-pdf-export renders it as the
            // quiet l4-proddesc row under the product name ('' → no row):
            // the HTML variant (line breaks, bold, lists) when present,
            // the flat text as the fallback.
            productDesc: productDescOf(product.items, bctx.descKind),
            productDescHtml: productDescHtmlOf(product.items, bctx.descKind),
            isMountingHardware: bctx.isMounting, lineItems: [],
          };
          products.push(prod);
        }

        product.l4Order.forEach(function (dk) {
          var l4 = product.l4s[dk];
          var text = norm(stripHtml(l4.html));
          if (isBlankish(text)) return;
          var item = {
            level: 4, label: text, description: l4.html,
            qty: Math.round(sumRecs(l4.items, F.qty)),
            cost: pubMoney(sumRecs(l4.items, F.labor)),
            cameraList: bctx.context === 'drop' ? designatorList(l4.items) : '',
          };
          if (prod) prod.lineItems.push(item);
          else {
            if (!synth) {
              // Services keep qty/cost visible (only their product-name
              // headers are hidden); assumptions suppress both.
              synth = { level: 3, label: '', qty: 0, cost: '', rate: '',
                        hideCost: bctx.kind === 'assumptions',
                        connectedDevices: [], isMountingHardware: false, lineItems: [] };
              products.push(synth);
            }
            synth.lineItems.push(item);
          }
        });

        var hwAccs = [], svcKids = [];
        accessories.forEach(function (a) { (isServicesRec(a) ? svcKids : hwAccs).push(a); });
        if (prod && hwAccs.length) {
          var byProduct = Object.create(null), order = [];
          hwAccs.forEach(function (a) {
            var nm = cleanProductLabel(readText(a, F.accessoryProduct)) ||
                     cleanProductLabel(readText(a, F.product)) || 'Mounting Hardware';
            if (!byProduct[nm]) { byProduct[nm] = []; order.push(nm); }
            byProduct[nm].push(a);
          });
          order.forEach(function (nm) {
            var grp = byProduct[nm];
            var parentRecs = [];
            grp.forEach(function (a) {
              var pc = connFirst(a, F.accessoryParent);
              var parent = pc && tree.byId[pc.id];
              if (parent && isCamReaderRec(parent)) parentRecs.push(parent);
            });
            prod.lineItems.push({
              level: 4, label: nm, description: '',
              qty: Math.round(sumRecs(grp, F.qty)),
              cost: pubMoney(hardwareSum(grp, netRm)),
              cameraList: designatorList(parentRecs),
              // Relocated EQUIPMENT accessory — must NOT be TBD-masked.
              isEquipment: true,
            });
            var gLabor = sumRecs(grp, F.labor);
            if (gLabor > 0) {
              var desc = '';
              for (var gi = 0; gi < grp.length; gi++) {
                if (readNum(grp[gi], F.labor) > 0) { desc = readText(grp[gi], F.installDesc); if (desc) break; }
              }
              if (desc) prod.lineItems.push({ level: 4, label: desc, description: '', qty: '', cost: pubMoney(gLabor), cameraList: '' });
            }
          });
        }
        // Service lines attached to this product — same row shape as the
        // on-page render (description label, own charge). Labor-side money,
        // so the sales TBD mask applies to it like any other service line.
        if (prod && svcKids.length) {
          svcKids.forEach(function (a) {
            var descHtml = sanitizeLimited(a[F.installDesc]);
            var text = norm(stripHtml(descHtml));
            prod.lineItems.push({
              level: 4, label: isBlankish(text) ? 'Service' : text,
              description: isBlankish(text) ? '' : descHtml,
              qty: Math.round(readNum(a, F.qty)),
              cost: pubMoney(readNum(a, F.labor) + readNum(a, F.hardware)),
              cameraList: '', isServiceChild: true,
            });
          });
        }
      });
      return products;
    }

    function pubBucketFooter(bctx) {
      var hw = sumRecs(bctx.allRecs, F.hardware);
      var labor = laborOf(bctx.allRecs);
      return {
        label: bctx.displayLabel,
        qty: bctx.context === 'drop' ? Math.round(sumRecs(bctx.parentRecs, F.qty)) : 0,
        // Masked: a bucket with no equipment money (services) reads TBD, as
        // the masked on-page footer does — never a $0.00 that looks priced.
        cost: (masked && Math.abs(hw) < 0.005) ? 'TBD' : pubMoney(hw + labor),
      };
    }

    // Banded CO bucket stream — the marker entries scrapeGridView derives
    // from the banded v1 DOM, emitted directly: coBandHeader → band
    // buckets (coBand + per-band footer) → coBandTotal.
    function emitPubBands(sec, bctxList, promotedSec) {
      ['add', 'rm'].forEach(function (band) {
        var inBand = [];
        bctxList.forEach(function (bctx) {
          var prs = bctx.prods.filter(function (pr) { return pr.band === band; });
          if (prs.length) inBand.push({ bctx: bctx, prs: prs });
        });
        if (!inBand.length) return;
        var bandLabel = band === 'add' ? 'Items to be Added' : 'Items to be Removed';
        sec.buckets.push({ level: 2, coBandHeader: true, kind: band, label: bandLabel, products: [], footer: null });
        // Same money rules as the on-page render (emitBands / bandSums):
        // added at list + its discount line + total; removed at the net
        // credit, then the credit caption, then fees riding on the returned
        // items beneath it.
        var tot = newBandTotals();
        inBand.forEach(function (e) {
          var recs = [];
          e.prs.forEach(function (pr) { recs = recs.concat(pr.product.items, pr.accessories); });
          var s = bandSums(recs, band);
          mergeBandSums(tot, s);
          sec.buckets.push({
            level: 2, label: e.bctx.displayLabel, isPromoted: promotedSec,
            coBand: band,
            products: buildBucketProducts(e.bctx, e.prs),
            footer: { label: e.bctx.displayLabel, qty: Math.round(s.qty), cost: bandMoney(s.cost), coBand: band },
          });
        });
        if (band === 'rm') {
          var note = rmCreditNote(tot);
          sec.buckets.push({ level: 2, coBandTotal: true, coBandOpen: !!note, kind: band,
            label: bandLabel + ' — credit',
            cost: bandMoney(tot.cost), products: [], footer: null });
          if (note) {
            sec.buckets.push({ level: 2, coBandNote: true, kind: band, label: note, products: [], footer: null });
          }
          return;
        }
        var hasBandDisc = Math.abs(tot.disc) > 0.004;
        sec.buckets.push({ level: 2, coBandTotal: true, coBandOpen: hasBandDisc, kind: band,
          label: bandLabel + ' — subtotal',
          cost: bandMoney(tot.cost), products: [], footer: null });
        if (hasBandDisc) {
          sec.buckets.push({ level: 2, coBandTotal: true, coBandDisc: true, kind: band,
            label: LBL_DISC_ADD,
            cost: discDelta(tot.disc, pubMoney, '-'), products: [], footer: null });
          sec.buckets.push({ level: 2, coBandTotal: true, coBandNet: true, kind: band,
            label: bandLabel + ' — total',
            cost: bandMoney(tot.cost - tot.disc), products: [], footer: null });
        }
      });
    }

    tree.l1s.forEach(function (l1g) {
      var promoted = isBlankish(l1g.label);
      var l1Recs = [];
      l1g.bucketOrder.forEach(function (bk) {
        var b = l1g.buckets[bk];
        b.productOrder.forEach(function (pk) {
          b.products[pk].items.forEach(function (it) {
            l1Recs.push(it);
            (tree.accByParent[it.id] || []).forEach(function (a) { l1Recs.push(a); });
          });
        });
      });
      var rule = findRenameRule(l1Recs);

      // Per-bucket context + product units (same derivation as the render).
      var bctxs = [];
      l1g.bucketOrder.forEach(function (bk) {
        var bucket = l1g.buckets[bk];
        var kind = bucketKind(bucket);
        var displayLabel = bucket.label;
        if (rule && rule.renames[displayLabel]) displayLabel = rule.renames[displayLabel];
        if (promoted && kind === 'assumptions') displayLabel = 'General Project Assumptions';
        var bctx = {
          kind: kind, descKind: descKindOf(bucket, kind), displayLabel: displayLabel,
          context: contextOf(displayLabel, bucket),
          hideL3: kind === 'assumptions',   // services: shown when the line has a product (2026-10-23)
          isMounting: norm(displayLabel).toLowerCase() === CONFIG.mountingHardwareLabel,
          prods: [], parentRecs: [], allRecs: []
        };
        bucket.productOrder.forEach(function (pk) {
          var product = bucket.products[pk];
          var accessories = [];
          product.items.forEach(function (it) {
            bctx.parentRecs.push(it);
            bctx.allRecs.push(it);
            (tree.accByParent[it.id] || []).forEach(function (a) {
              accessories.push(a);
              bctx.allRecs.push(a);
            });
          });
          if (isCO) {
            coProductSlices(product, accessories).forEach(function (sl) {
              bctx.prods.push({ product: sl.product, accessories: sl.accessories, band: sl.band });
            });
          } else {
            bctx.prods.push({ product: product, accessories: accessories, band: '' });
          }
        });
        if (bctx.parentRecs.length) bctxs.push(bctx);
      });

      if (promoted) {
        bctxs.forEach(function (bctx) {
          var sec = { level: 1, label: bctx.displayLabel, promoted: true, buckets: [], footer: null };
          sections.push(sec);
          if (isCO) {
            emitPubBands(sec, [bctx], true);
          } else {
            var b2 = { level: 2, label: bctx.displayLabel, isPromoted: true, products: buildBucketProducts(bctx, bctx.prods), footer: null };
            sec.buckets.push(b2);
            if (bctx.kind !== 'assumptions') b2.footer = pubBucketFooter(bctx);
          }
          if (bctx.kind !== 'assumptions') sec.footer = l1FooterData(bctx.displayLabel, bctx.allRecs);
        });
        return;
      }

      var section = { level: 1, label: l1g.label, promoted: false, buckets: [], footer: null };
      sections.push(section);
      if (isCO) {
        emitPubBands(section, bctxs, false);
      } else {
        bctxs.forEach(function (bctx) {
          var b2 = { level: 2, label: bctx.displayLabel, isPromoted: false, products: buildBucketProducts(bctx, bctx.prods), footer: null };
          section.buckets.push(b2);
          if (bctx.kind !== 'assumptions') b2.footer = pubBucketFooter(bctx);
        });
      }
      section.footer = l1FooterData(l1g.label, l1Recs);
    });

    var projectTotals = null;
    if (vcfg.showProjectTotals !== false) {
      var equipmentSubtotal = sumRecs(tree.allRecords, F.hardware);
      var lineItemDiscounts = sumRecs(tree.allRecords, F.lineDiscount);
      var proposalDiscount = Math.abs(readDetailNum('2302'));
      // Same fee treatment as the on-page render (see coTotalsMoney).
      var co = isCO ? coTotalsMoney(tree.allRecords, pubMoney, "-") : null;
      var equipmentTotal = equipmentSubtotal - lineItemDiscounts + (co ? co.feeLabor : 0);
      var installationTotal = sumRecs(tree.allRecords, F.labor) - (co ? co.feeLabor : 0);
      var grandTotal = equipmentTotal + installationTotal - proposalDiscount;
      projectTotals = { title: isCO ? 'Change Order Totals' : 'Project Totals', lines: [] };
      if (co) {
        co.lines.forEach(function (ln) {
          projectTotals.lines.push(ln);
        });
      } else if (lineItemDiscounts !== 0 || proposalDiscount !== 0) {
        projectTotals.lines.push({ type: 'sub', label: 'Equipment Subtotal', value: pubMoney(equipmentSubtotal) });
        if (lineItemDiscounts !== 0) projectTotals.lines.push({ type: 'disc', label: 'Line Item Discounts', value: (lineItemDiscounts < 0 ? '+' : '-') + pubMoney(Math.abs(lineItemDiscounts)) });
      }
      projectTotals.lines.push({ type: 'final', label: isCO ? 'Equipment Net' : 'Equipment Total', value: pubMoney(equipmentTotal) });
      projectTotals.lines.push({ type: 'final', label: isCO ? 'Installation Net' : 'Installation Total', value: pubMoney(installationTotal) });
      if (proposalDiscount !== 0) projectTotals.lines.push({ type: 'disc', label: 'Proposal Discount', value: '-' + pubMoney(proposalDiscount) });
      projectTotals.lines.push({ type: 'final', label: isCO ? 'Change Order Total' : 'Grand Total', value: pubMoney(grandTotal) });
    }

    return { sections: sections, projectTotals: projectTotals };
  }

  // ── styles ────────────────────────────────────────────────────────
  function injectCss() {
    var ID = 'scw-pg2-css';
    if (document.getElementById(ID)) return;
    var s = document.createElement('style');
    s.id = ID;
    s.textContent = [
      '.scw-pg2 { font-family: inherit; color: #07467c; }',
      '.scw-pg2-table { width: 100%; border-collapse: collapse; }',
      '.scw-pg2-table td { padding: 4px 8px; vertical-align: middle; border: 0; }',
      '.scw-pg2-col-qty { width: 90px; } .scw-pg2-col-cost { width: 140px; }',
      '.scw-pg2-table td:nth-child(2) { text-align: center; white-space: nowrap; }',
      '.scw-pg2-table td:nth-child(3) { text-align: right; white-space: nowrap; }',
      '.scw-pg2-tbd { color: #94a3b8; font-style: italic; font-weight: 600; }',
      // L1
      '.scw-pg2-l1 td, .scw-pg2-l2--promoted td { border-bottom: 20px solid #07467c !important; padding-top: 30px; }',
      // One shared 8px left edge for every level (L1 header, bucket bars,
      // products, descriptions, accessories).
      '.scw-pg2-l1 td:first-child, .scw-pg2-l2--promoted td:first-child { font-size: 24px; font-weight: 200; padding-left: 8px; }',
      // L2 — background-clip keeps the aliceblue bar from bleeding into
      // the transparent spacing borders (the "big blue blur").
      '.scw-pg2-l2 td { background: aliceblue; background-clip: padding-box; font-size: 16px; padding: 5px 0 5px 8px; border-top: 20px solid transparent; }',
      '.scw-pg2-l2--assumptions td { font-weight: 600; background: #f0f7ff; }',
      '.scw-pg2-l2--promoted td { background: #fff; }',
      // L3 — extra air + hairline above each product block (suppressed on
      // the first product in a section, right under the bucket bar)
      '.scw-pg2-l3 td { padding-top: 18px; font-weight: 300; border-top: 1px solid #e2e8f0; }',
      '.scw-pg2-l3--first td { border-top: 0; }',
      '.scw-pg2-l3 td:first-child { font-size: 20px; }',
      '.scw-pg2-l3 td:nth-child(n+2) { font-weight: 600; }',
      // Catalog description under the product name: quiet, no top rule.
      '.scw-pg2-l3desc td { padding-top: 2px; border-top: 0; font-weight: 300; color: #64748b; }',
      '.scw-pg2-l3-desc { display: block; font-size: 13px; line-height: 1.35; max-width: 110ch; }',
      '.scw-pg2-l3-desc b { font-weight: 600; }',
      // Paragraphs / lists are blocks; half a line between them (a paragraph
      // break must read as more than a line break), none above the first.
      '.scw-pg2-l3desc .scw-pg2-l3-desc p { margin: 0; }',
      '.scw-pg2-l3desc .scw-pg2-l3-desc ul, .scw-pg2-l3desc .scw-pg2-l3-desc ol { margin: 0 0 0 18px; padding: 0; }',
      '.scw-pg2-l3desc .scw-pg2-l3-desc > :not(:first-child) { margin-top: 0.5em; }',
      // Callouts: orange for the LABEL only; the designator list itself is
      // quiet gray fine print (dense projects were a wall of bold orange).
      '.scw-pg2-l4-conn { display: block; margin-top: 4px; line-height: 1.4; font-size: 12px; color: #64748b; font-weight: 400; max-width: 110ch; }',
      '.scw-pg2-l4-conn b { color: orange; font-weight: 800; }',
      // L4 — no extra indent beneath the product header (2026-07-30)
      '.scw-pg2-l4 td { padding-top: 5px; font-weight: 300; }',
      '.scw-pg2-l4 td:nth-child(n+2) { font-weight: 600; }',
      '.scw-pg2-l4-desc { display: block; line-height: 1.35; max-width: 110ch; }',
      '.scw-pg2-l4-desc b { font-weight: 600; }',
      '.scw-pg2-hide-qtycost td:nth-child(n+2) { visibility: hidden; }',
      // Mounting cluster — flush with the labor description (no indent),
      // muted slate so accessories read as secondary to the product
      '.scw-pg2-mount td { color: #5f6b7a; font-size: 14px; font-weight: 400; }',
      '.scw-pg2-mount-labor td { font-size: 13px; font-weight: 300; line-height: 1.2; }',
      // L2 footer — border-collapse merges adjacent transparent borders,
      // so this 40px alone sets the gap to the next section header.
      '.scw-pg2-l2foot td { background: aliceblue; background-clip: padding-box; border-top: 1px solid #dadada; font-weight: 800; border-bottom: 40px solid transparent; }',
      '.scw-pg2-l2foot td:first-child { text-align: right; }',
      // L1 footer + project totals. Their value cell is td #2 (label has a
      // colspan), so out-specify the qty-column centering rule above.
      '.scw-pg2-table .scw-pg2-l1foot td, .scw-pg2-table .scw-pg2-pt td { text-align: right; font-size: 16px; }',
      '.scw-pg2-l1foot--title td { border-top: 20px solid transparent; border-bottom: 5px solid #07467c; }',
      '.scw-pg2-l1foot-title { font-weight: 700; font-size: 16px; overflow-wrap: anywhere; }',
      '.scw-pg2-pt--first .scw-pg2-l1foot-title { font-size: 2.2em; font-weight: 600; }',
      '.scw-pg2-l1foot-line { display: flex; justify-content: flex-end; align-items: baseline; gap: 14px; }',
      '.scw-pg2-l1foot-label { opacity: .85; font-weight: 600; white-space: nowrap; }',
      '.scw-pg2-l1foot-value { font-weight: 700; white-space: nowrap; }',
      '.scw-pg2-l1foot--sub .scw-pg2-l1foot-label, .scw-pg2-l1foot--sub .scw-pg2-l1foot-value { color: #07467c; }',
      '.scw-pg2-l1foot--disc .scw-pg2-l1foot-label, .scw-pg2-l1foot--disc .scw-pg2-l1foot-value { color: orange; }',
      '.scw-pg2-l1foot--final .scw-pg2-l1foot-label, .scw-pg2-l1foot--final .scw-pg2-l1foot-value { color: #07467c; font-weight: 900; }',
      '.scw-pg2-l1foot--final .scw-pg2-l1foot-value { font-size: 18px; }',
      '.scw-pg2-l1foot--sub td, .scw-pg2-l1foot--disc td, .scw-pg2-pt--tight td { border-bottom: 0; padding-bottom: 0; }',
      '.scw-pg2-l1foot--last td { border-bottom: 60px solid #fff; }',
      '.scw-pg2-pt--equipment td, .scw-pg2-pt--install td { border-bottom: 14px solid transparent; }',
      '.scw-pg2-pt--grand .scw-pg2-l1foot-label { font-size: 21px; }',
      '.scw-pg2-pt--grand .scw-pg2-l1foot-value { font-size: 23px; }',
      '.scw-pg2-disc-note { margin-top: 3px; font-size: 12px; font-style: italic; font-weight: 400; line-height: 1.3; color: #64748b; text-align: right; white-space: normal; max-width: 340px; margin-left: auto; }',
      // CO treatment — banded add/remove presentation (mirrors the live
      // v1 + co-band scheme: green adds; neutral slate removes with
      // accounting-red money).
      '.scw-pg2-co-add td { background: #f0fdf4; background-clip: padding-box; }',
      '.scw-pg2-co-add td:first-child { box-shadow: inset 4px 0 0 #059669; }',
      '.scw-pg2-co-rm td { background: #f8fafc; background-clip: padding-box; }',
      '.scw-pg2-co-rm td:first-child { box-shadow: inset 4px 0 0 #94a3b8; }',
      '.scw-pg2-table .scw-pg2-co-rm td:nth-child(3) { color: #be123c; }',
      // Band header rows
      '.scw-pg2-band td { font: 700 13px/1.2 system-ui, sans-serif; text-transform: uppercase; letter-spacing: .06em; padding: 9px 8px; background-clip: padding-box; }',
      // Accent stripe on the FIRST cell only — per-td insets painted
      // stray bars at the qty/cost column edges.
      '.scw-pg2-band--add td { background: #ecfdf5; color: #065f46; border-top: 2px solid #059669; }',
      '.scw-pg2-band--add td:first-child { box-shadow: inset 4px 0 0 #059669; }',
      '.scw-pg2-band--rm td { background: #f4f7fa; color: #334155; border-top: 26px solid transparent; }',
      '.scw-pg2-band--rm td:first-child { box-shadow: inset 4px 0 0 #64748b; }',
      // Per-bucket band subtotals (native-subtotal look) + band totals
      '.scw-pg2-band-sub td { background: #f0f4fa; background-clip: padding-box; color: #163C6E; }',
      '.scw-pg2-band-sub td:first-child { text-align: right; }',
      '.scw-pg2-band-total td { background-clip: padding-box; border-bottom: 20px solid transparent; }',
      '.scw-pg2-band-total td:first-child { text-align: right; }',
      '.scw-pg2-band-total--add td { background: #dcfce7; color: #065f46; border-top: 2px solid #059669; }',
      '.scw-pg2-band-total--rm td { background: #eef2f7; color: #334155; border-top: 2px solid #64748b; }',
      '.scw-pg2-table .scw-pg2-band-sub--rm td:nth-child(3), .scw-pg2-table .scw-pg2-band-total--rm td:nth-child(3) { color: #be123c; }',
      /* Band with follow-on lines: subtotal (list) · discount · fees · total
         or credit. The subtotal loses its bottom gap so they read as one
         block; the closing total/credit row loses its top rule. */
      '.scw-pg2-band-total--has-disc td { border-bottom: 0; }',
      '.scw-pg2-band-disc td { background: #f7fdf9; background-clip: padding-box; color: orange; font-weight: 700; padding-top: 4px; padding-bottom: 4px; }',
      '.scw-pg2-band-disc td:first-child { text-align: right; }',
      '.scw-pg2-band-net td { border-top: 0 !important; }',
      /* Caption under the removed band's credit ("Credits reflect the 15%
         discount applied to the original items.") + the band's last
         follow-on row restores the gap the open credit row gave up. */
      '.scw-pg2-band-note td { background: transparent; color: #5f6b7a; font: italic 12px/1.3 system-ui, sans-serif; padding-top: 3px; padding-bottom: 3px; }',
      '.scw-pg2-band-note td:first-child { text-align: right; }',
      '.scw-pg2-band-last td { border-bottom: 20px solid transparent; }',
      /* Service line riding under a product (restocking fee, …): reads like
         a mount rollup; a positive charge inside the Removed band is not
         painted credit-red. */
      '.scw-pg2-svc-child td { color: #5f6b7a; font-size: 14px; font-weight: 400; }',
      '.scw-pg2-svc-child td:nth-child(n+2) { font-weight: 600; }',
      '.scw-pg2-table .scw-pg2-co-rm.scw-pg2-svc-child--charge td:nth-child(3) { color: #07467c; }',
      // Missing-columns notice
      '.scw-pg2-notice { margin: 10px 0; padding: 10px 14px; border: 1px solid #f5d199; border-radius: 8px; background: #fff9ec; color: #7a4a09; font: 13px/1.5 system-ui, sans-serif; }',
      '.scw-pg2-notice code { font-size: 12px; color: #92400e; }',
      // Side-by-side parity frame (replaceV1: false)
      '.scw-pg2--preview { margin-top: 28px; border-top: 3px dashed #94a3b8; padding-top: 10px; }',
      '.scw-pg2--preview::before { content: "v2 preview (model-driven rebuild)"; display: block; font: 600 11px/1.6 system-ui, sans-serif; letter-spacing: .06em; text-transform: uppercase; color: #64748b; margin-bottom: 6px; }',
      // ── Proposal-scene data-source views (ported from v1\'s stylesheet
      // when proposal-grid.js left the bundle, 2026-07-31) ──
      // view_3342 = discount detail source (CONFIG.discountDetailView) —
      // clip-hidden, NOT display:none: kept "rendered" so the DOM read of
      // field_2302/field_2291 stays on a laid-out view.
      '#view_3342 { position: absolute !important; width: 1px !important; height: 1px !important; overflow: hidden !important; clip: rect(0, 0, 0, 0) !important; white-space: nowrap !important; border: 0 !important; padding: 0 !important; margin: -1px !important; }',
      // view_3861 = SOW header details (CONFIG.sowDetailView) — model/text
      // source for isInstallationMasked (field_2725); never user-facing.
      '#view_3861 { display: none !important; }',
      // view_3883: Knack writes style="flex-basis: undefined%" on Details
      // views without a Builder column width; browsers drop it → columns
      // collapse to content width. Force full width.
      '#view_3883 .kn-details-column, #view_3883 .kn-details-group { flex-basis: 100% !important; }',
      // Loading skeleton — shimmer placeholder while the line-item fetch
      // is in flight. min-height reserves the grid's space (CLS).
      '.scw-pg2--skeleton { min-height: 60vh; padding-top: 6px; }',
      '.scw-pg2-sk-head { margin: 6px 0 18px; }',
      '.scw-pg2-sk-msg { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; font: 600 13px/1.4 system-ui, sans-serif; color: #475569; }',
      '.scw-pg2-sk-elapsed { font-weight: 500; color: #94a3b8; }',
      '.scw-pg2-sk-track { height: 6px; border-radius: 999px; background: #e2e8f0; overflow: hidden; max-width: 520px; }',
      '.scw-pg2-sk-fill { height: 100%; width: 2%; border-radius: 999px; background: linear-gradient(90deg, #0f4c75, #07467c); transition: width .3s ease; }',
      '.scw-pg2-sk-spin { width: 14px; height: 14px; border: 2px solid #cbd5e1; border-top-color: #07467c; border-radius: 50%; animation: scwPg2Spin .8s linear infinite; }',
      '@keyframes scwPg2Spin { to { transform: rotate(360deg); } }',
      '.scw-pg2-sk-l1, .scw-pg2-sk-bar, .scw-pg2-sk-row { border-radius: 6px; background: linear-gradient(90deg, #eef2f7 25%, #f8fafc 45%, #eef2f7 65%); background-size: 200% 100%; animation: scwPg2Shimmer 1.4s ease-in-out infinite; }',
      '@keyframes scwPg2Shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }',
      '.scw-pg2-sk-l1 { height: 26px; width: 38%; margin: 28px 0 10px; }',
      '.scw-pg2-sk-bar { height: 30px; margin-bottom: 12px; }',
      '.scw-pg2-sk-row { height: 16px; margin: 10px 0; }',
      '.scw-pg2-sk-row:nth-of-type(3n) { width: 84%; }',
      '.scw-pg2-sk-row:nth-of-type(4n) { width: 68%; }',
      // Scene-wide heading treatment (ported from v1, which scoped it via
      // styleSceneIds): every view title on the proposal scene renders
      // bold dark-blue — this is what makes the section headings
      // ("Recurring Services or Licenses…", BOM, …) read as one document.
      (CONFIG.styleSceneIds || []).map(function (id) { return '#kn-' + id + ' h2'; }).join(', ') +
        ' { font-weight: 800; color: #07467c; font-size: 24px; }'
    ].join('\n');
    document.head.appendChild(s);
  }

  function injectViewCss(v1ViewId, dataViewKey) {
    var ID = 'scw-pg2-view-css-' + v1ViewId;
    if (document.getElementById(ID)) return;
    var s = document.createElement('style');
    s.id = ID;
    var css;
    if (v1ViewId === dataViewKey) {
      // SELF-HOSTED (view_3371): the view IS the data view — v2 renders
      // into its root, so hide only the native grid chrome.
      // The native view title stays visible — the scene-wide h2 rule in
      // injectCss() (ported from v1) gives it the bold #07467c treatment.
      css = '#' + dataViewKey + ' .kn-table-wrapper, ' +
        '#' + dataViewKey + ' .kn-records-nav { display: none !important; }';
    } else {
      // display:none (not the clip trick): the data view is never read
      // from the DOM — model only — and a 1000-row grid left renderable
      // is real layout/paint weight on an already-heavy scene.
      css = '#' + dataViewKey + ' { display: none !important; }\n' +
        // After the v1 view is deleted in Builder, v2 mounts INTO the data
        // view's root (run() adds scw-pg2-host): unhide the root, keep its
        // native grid chrome hidden.
        '#' + dataViewKey + '.scw-pg2-host { display: block !important; }\n' +
        '#' + dataViewKey + '.scw-pg2-host .kn-table-wrapper, ' +
        '#' + dataViewKey + '.scw-pg2-host .kn-records-nav { display: none !important; }';
      if (CONFIG.replaceV1) {
        css += '\n#' + v1ViewId + ' .kn-table-wrapper, #' + v1ViewId + ' .kn-records-nav { display: none !important; }';
      }
    }
    s.textContent = css;
    document.head.appendChild(s);
  }

  // The data view's model must actually carry the fields the tree is built
  // from — a Builder duplicate can silently drop grouping columns (removing
  // a grouping can remove its column) and view_3341 never had field_2464.
  // Rendering off an incomplete model produces a degenerate grid (single
  // blank section, accessories duplicated as their own products), so refuse
  // to render and surface the exact missing columns instead.
  var PROBE_FIELDS = ['l1', 'projectType', 'bucket', 'bucketSort', 'product',
    'installDesc', 'qty', 'labor', 'hardware', 'cost', 'accessoryParent'];
  function missingColumns(records, vcfg) {
    if (!records.length) return [];
    var missing = [];
    for (var i = 0; i < PROBE_FIELDS.length; i++) {
      if (vcfg && vcfg.noAccessories && PROBE_FIELDS[i] === 'accessoryParent') continue;
      var f = CONFIG.fields[PROBE_FIELDS[i]];
      var present = false;
      // Check several records — a single record can legitimately have a
      // field omitted from its attrs when blank.
      for (var r = 0; r < records.length && r < 25; r++) {
        var rec = records[r];
        if (rec && ((f in rec) || ((f + '_raw') in rec))) { present = true; break; }
      }
      if (!present) missing.push(f + ' (' + PROBE_FIELDS[i] + ')');
    }
    return missing;
  }
  function renderMissingNotice(root, dataViewKey, missing) {
    var el = document.createElement('div');
    el.className = 'scw-pg2 scw-pg2--notice';
    el.innerHTML = '<div class="scw-pg2-notice">' +
      '<b>Proposal grid v2 is waiting on Builder columns.</b><br>' +
      'The data view <b>' + esc(dataViewKey) + '</b> is missing these fields ' +
      'as columns (add them to the view in Builder — they can be narrow, ' +
      'the view is hidden):<br><code>' + esc(missing.join(', ')) + '</code></div>';
    return el;
  }

  // ── data plumbing ─────────────────────────────────────────────────
  function readRecords(viewKey) {
    var v = typeof Knack !== 'undefined' && Knack.views && Knack.views[viewKey];
    var models = v && v.model && v.model.data && v.model.data.models;
    if (!models) return null;
    return models.map(function (m) { return m.attributes || m; });
  }

  var _truncTries = {};
  function ensureFullPage(viewKey) {
    // Stamp 1000/page pre-fetch; if the model is already loaded but
    // truncated (loaded < total), refetch (bounded).
    try {
      var v = Knack.views && Knack.views[viewKey];
      var mv = v && v.model && v.model.view;
      if (mv && mv.rows_per_page !== 1000 && mv.rows_per_page !== '1000') {
        mv.rows_per_page = 1000;
        if (mv.source) mv.source.limit = 1000;
      }
      var data = v && v.model && v.model.data;
      var loaded = data && data.models ? data.models.length : 0;
      var total = data && (data.total_records != null ? data.total_records
        : (data.pagination_meta && data.pagination_meta.total_records));
      if (total != null && loaded < total && loaded > 0) {
        var tries = _truncTries[viewKey] || 0;
        if (tries < 2 && document.getElementById(viewKey)) {
          _truncTries[viewKey] = tries + 1;
          console.warn(NS + ' data view truncated (' + loaded + '/' + total + ') — refetching', viewKey);
          v.model.fetch();
          return false;
        }
      }
    } catch (e) { /* best effort */ }
    return true;
  }

  // ── pipeline ──────────────────────────────────────────────────────
  var _debounce = {};
  function scheduleRun(v1ViewId) {
    if (_debounce[v1ViewId]) clearTimeout(_debounce[v1ViewId]);
    _debounce[v1ViewId] = setTimeout(function () {
      _debounce[v1ViewId] = 0;
      run(v1ViewId);
    }, 120);
  }

  function run(v1ViewId) {
    if (!CONFIG.enabled) return;
    var vcfg = CONFIG.views[v1ViewId];
    if (!vcfg || !vcfg.dataViewKey) return;
    var root = document.getElementById(v1ViewId);
    if (!root) {
      // v1 view deleted in Builder — mount into the data view's root.
      root = document.getElementById(vcfg.dataViewKey);
      if (root) root.classList.add('scw-pg2-host');
    }
    if (!root) return;

    try {
      injectCss();
      injectViewCss(v1ViewId, vcfg.dataViewKey);
      // Skeleton while the (slow) line-item fetch is in flight — reserves
      // the grid's space (CLS) and reads as "loading", not "broken".
      // Replaced in place by the real grid / missing-columns notice.
      mountSkeleton(root);

      if (!ensureFullPage(vcfg.dataViewKey)) return;   // refetch in flight
      var records = readRecords(vcfg.dataViewKey);
      if (!records) { dbg('data view model not ready', vcfg.dataViewKey); return; }
      // Model exists but is EMPTY: before the fetch returns that's just
      // "still loading" — rendering a zero-record grid here replaced the
      // skeleton with blank space for the whole fetch. Only render empty
      // once Knack has actually completed a render for the data view
      // (its view-render event) — i.e. the proposal genuinely has no rows.
      if (!records.length && !_dataViewRendered[vcfg.dataViewKey]) {
        dbg('model empty, fetch not landed — keeping skeleton', vcfg.dataViewKey);
        return;
      }

      var el;
      var missing = missingColumns(records, vcfg);
      if (missing.length) {
        console.warn(NS + ' NOT rendering — ' + vcfg.dataViewKey +
          ' model is missing columns: ' + missing.join(', '));
        el = renderMissingNotice(root, vcfg.dataViewKey, missing);
      } else {
        var tree = buildTree(records);
        el = renderGrid(tree, {
          masked: isInstallationMasked(),
          showProjectTotals: vcfg.showProjectTotals !== false
        });
        // CO What's-Changing manifest (v2 owns it since the cutover).
        if (CONFIG.ownCoManifest) {
          try { renderCoManifest(tree); }
          catch (me) { console.warn(NS + ' CO manifest render failed', me); }
        }
        // Totals stash — v1's buildProjectTotalRows used to write this;
        // v2 is the sole writer now. Read by proposal-pdf-export
        // (extractSummaryFields fallback, invoiceTotal, invoiceIsCredit)
        // and sales-stepper's publish gate. REAL numbers, never masked.
        // Only the MAIN grid (showProjectTotals) writes it — the recurring
        // licenses deployment (view_3371) renders on the same scene and
        // must never clobber the project totals with license numbers.
        if (vcfg.showProjectTotals !== false) try {
          var tEquipSub = sumRecs(tree.allRecords, CONFIG.fields.hardware);
          var tLineDisc = sumRecs(tree.allRecords, CONFIG.fields.lineDiscount);
          var tPropDisc = Math.abs(readDetailNum('2302'));
          // CO: fee lines riding on returned items count inside the
          // returned items' credit (equipment side), not Installation —
          // the same split the rendered totals block shows (coTotalsMoney).
          var tIsCO = false;
          for (var tci = 0; tci < tree.allRecords.length; tci++) {
            if (coActionOf(tree.allRecords[tci])) { tIsCO = true; break; }
          }
          var tFeeLabor = tIsCO ? coTotalsMoney(tree.allRecords).feeLabor : 0;
          var tEquip = tEquipSub - tLineDisc + tFeeLabor;
          var tInstall = sumRecs(tree.allRecords, CONFIG.fields.labor) - tFeeLabor;
          window.SCW.proposalGridTotals = {
            viewId: v1ViewId,
            equipmentSubtotal: tEquipSub,
            lineItemDiscounts: tLineDisc,
            returnFees: tFeeLabor,
            proposalDiscount: tPropDisc,
            equipmentTotal: tEquip,
            installationTotal: tInstall,
            grandTotal: tEquip + tInstall - tPropDisc,
            at: Date.now()
          };
        } catch (te) { /* stash is best-effort */ }
      }
      if (!CONFIG.replaceV1) el.classList.add('scw-pg2--preview');

      var existing = root.querySelector('.scw-pg2');
      if (existing) existing.replaceWith(el);
      else root.appendChild(el);
      dbg('rendered', v1ViewId, records.length + ' records');
    } catch (e) {
      // Never leave a half-rendered grid or break the page — v1 is still
      // the live surface; v2 failing must be loud in the console only.
      console.error(NS + ' render failed for ' + v1ViewId, e);
      try {
        var stale = root.querySelector('.scw-pg2');
        if (stale) stale.remove();
      } catch (e2) { /* nothing */ }
    }
  }

  // ── loading skeleton ──────────────────────────────────────────────
  // Active loading state: staged status messages + a time-eased progress
  // bar. True progress is unknowable (one long Knack request), so the
  // bar eases toward ~95% and snaps away when the real grid swaps in.
  var SK_STAGES = [
    { at: 0,  msg: 'Loading proposal line items…' },
    { at: 5,  msg: 'Still loading — Knack is assembling the line items…' },
    { at: 12, msg: 'Large proposals can take 15–20 seconds — hang tight…' },
    { at: 22, msg: 'Almost there — still waiting on Knack…' },
    { at: 40, msg: 'This is taking longer than usual. Still trying…' }
  ];
  function mountSkeleton(root) {
    if (root.querySelector('.scw-pg2')) return;
    var sk = document.createElement('div');
    sk.className = 'scw-pg2 scw-pg2--skeleton';
    var rows = '';
    for (var g = 0; g < 3; g++) {
      rows += '<div class="scw-pg2-sk-l1"></div><div class="scw-pg2-sk-bar"></div>';
      for (var r = 0; r < 4; r++) rows += '<div class="scw-pg2-sk-row"></div>';
    }
    sk.innerHTML =
      '<div class="scw-pg2-sk-head">' +
        '<div class="scw-pg2-sk-msg"><span class="scw-pg2-sk-spin"></span>' +
          '<span class="scw-pg2-sk-msg-text">' + SK_STAGES[0].msg + '</span>' +
          '<span class="scw-pg2-sk-elapsed"></span></div>' +
        '<div class="scw-pg2-sk-track"><div class="scw-pg2-sk-fill"></div></div>' +
      '</div>' + rows;
    root.appendChild(sk);

    var t0 = Date.now();
    var fill    = sk.querySelector('.scw-pg2-sk-fill');
    var msgEl   = sk.querySelector('.scw-pg2-sk-msg-text');
    var elapsed = sk.querySelector('.scw-pg2-sk-elapsed');
    var tick = setInterval(function () {
      // Self-cleaning: the real grid replaceWith()es this element.
      if (!sk.isConnected) { clearInterval(tick); return; }
      var s = (Date.now() - t0) / 1000;
      // Ease toward 95% — fast early movement, slow tail.
      fill.style.width = Math.min(95, 100 * (1 - Math.exp(-s / 7))).toFixed(1) + '%';
      var msg = SK_STAGES[0].msg;
      for (var i = 0; i < SK_STAGES.length; i++) {
        if (s >= SK_STAGES[i].at) msg = SK_STAGES[i].msg;
      }
      if (msgEl.textContent !== msg) msgEl.textContent = msg;
      if (s >= 3) elapsed.textContent = Math.round(s) + 's';
    }, 250);
  }

  // ── native render suppression (duplicate data views only) ─────────
  // Knack's own table renderer is pure waste for a model-only data view:
  // profiling showed a ~4.8s main-thread freeze building the hidden
  // 450-row table for view_4140. The model and fetch pipeline are
  // untouched. NEVER applied to self-hosted deployments (view_3371):
  // their native table stays in the DOM for viewHasDataRows checks.
  //
  // Patched at the PROTOTYPE with a per-view-key guard: Knack RECREATES
  // the view instance when it renders on fetch success, so an
  // instance-level patch gets thrown away before it ever matters
  // (observed live: the 4.9s row build survived an instance patch).
  var _suppressedKeys = Object.create(null);
  var _dataViewRendered = Object.create(null);
  function viewKeyOf(v) {
    try {
      return (v && (v.key || (v.model && v.model.view && v.model.view.key))) || '';
    } catch (e) { return ''; }
  }
  function suppressNativeRender(viewKey) {
    _suppressedKeys[viewKey] = true;
    try {
      var kv = typeof Knack !== 'undefined' && Knack.views && Knack.views[viewKey];
      if (!kv) return false;
      var FNS = ['renderResults', 'renderRecords', 'renderGroups'];
      // Instance-level (covers calls bound to this instance)…
      FNS.forEach(function (fn) {
        if (typeof kv[fn] === 'function' && !kv['__scwPg2Sup_' + fn]) {
          kv['__scwPg2Sup_' + fn] = true;
          kv[fn] = function () { return this; };
        }
      });
      // …and prototype-level with a key guard (survives recreation).
      var proto = Object.getPrototypeOf(kv);
      while (proto && proto !== Object.prototype) {
        /* eslint-disable no-loop-func */
        FNS.forEach(function (fn) {
          if (Object.prototype.hasOwnProperty.call(proto, fn) &&
              typeof proto[fn] === 'function' && !proto['__scwPg2Orig_' + fn]) {
            var orig = proto[fn];
            proto['__scwPg2Orig_' + fn] = orig;
            proto[fn] = function () {
              var k = viewKeyOf(this);
              if (k && _suppressedKeys[k]) {
                if (!suppressNativeRender['__logged_' + k]) {
                  suppressNativeRender['__logged_' + k] = true;
                  console.log('[scw-pg2] suppressed native table render for ' + k);
                }
                return this;
              }
              return orig.apply(this, arguments);
            };
          }
        });
        proto = Object.getPrototypeOf(proto);
      }
      return true;
    } catch (e) { return false; }
  }
  function armSuppression(viewKey) {
    var tries = 0;
    var iv = setInterval(function () {
      if (suppressNativeRender(viewKey) || ++tries > 100) clearInterval(iv);
    }, 100);
  }

  // ── bindings ──────────────────────────────────────────────────────
  var EV = '.scwPg2';
  Object.keys(CONFIG.views).forEach(function (v1ViewId) {
    var vcfg = CONFIG.views[v1ViewId];
    if (!vcfg.dataViewKey) return;   // inert until the duplicate exists
    // Hide the data view IMMEDIATELY at parse — if the render bails for any
    // reason (missing columns, model race, exception) the raw 1000-row flat
    // grid must never paint. This was the "doubled accessories + page
    // struggling" failure: view_4140 rendered visibly as a full raw grid.
    injectViewCss(v1ViewId, vcfg.dataViewKey);
    $(document)
      .off('knack-view-render.' + v1ViewId + EV)
      .on('knack-view-render.' + v1ViewId + EV, function () { scheduleRun(v1ViewId); });
    $(document)
      .off('knack-view-render.' + vcfg.dataViewKey + EV)
      .on('knack-view-render.' + vcfg.dataViewKey + EV, function () {
        // Fetch has landed (Knack renders after records arrive) — from here
        // an empty model means a genuinely empty proposal, not a race, so
        // run() may replace the skeleton with the (empty) grid.
        _dataViewRendered[vcfg.dataViewKey] = true;
        scheduleRun(v1ViewId);
      });
    // Proposal-discount + FLAG_released detail views re-render → totals/mask.
    [CONFIG.discountDetailView, CONFIG.sowDetailView].forEach(function (dv) {
      $(document)
        .off('knack-view-render.' + dv + EV + v1ViewId)
        .on('knack-view-render.' + dv + EV + v1ViewId, function () { scheduleRun(v1ViewId); });
    });
    // Native render suppression for DUPLICATE data views (never
    // self-hosted). Arm at parse and re-arm on every scene render —
    // Knack recreates view instances per scene render, and the patch
    // must land before the (slow) records fetch returns.
    if (v1ViewId !== vcfg.dataViewKey) {
      armSuppression(vcfg.dataViewKey);
      $(document)
        .off('knack-scene-render.any' + EV + v1ViewId)
        .on('knack-scene-render.any' + EV + v1ViewId, function () {
          armSuppression(vcfg.dataViewKey);
        });
    }
    // Catch-up + fetch-arrival poll. Mounts the skeleton as soon as the
    // scene DOM exists, then keeps polling until the line-item fetch
    // lands (observed ~16s of Knack server time) — with the native
    // render suppressed we can't rely solely on knack-view-render firing.
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      var root = document.getElementById(v1ViewId) || document.getElementById(vcfg.dataViewKey);
      if (root && !root.querySelector('.scw-pg2')) run(v1ViewId);   // skeleton pre-data
      var have = readRecords(vcfg.dataViewKey);
      if (have && have.length && root) {
        _dataViewRendered[vcfg.dataViewKey] = true;
        scheduleRun(v1ViewId);
        clearInterval(iv);
        return;
      }
      if (tries >= 200) {   // ~60s safety stop — with suppression on, the
        // data view's render event may never fire, so a genuinely empty
        // proposal would keep the skeleton forever without this fallback.
        clearInterval(iv);
        _dataViewRendered[vcfg.dataViewKey] = true;
        scheduleRun(v1ViewId);
      }
    }, 300);
  });

  // Console surface for parity debugging.
  window.SCW = window.SCW || {};
  window.SCW.proposalGridV2 = {
    CONFIG: CONFIG,
    run: run,
    // proposal-pdf-export delegates its grid scrape here when v2 owns
    // the view — see scrapeGridView() in proposal-pdf-export.js.
    buildPublishData: buildPublishData,
    // Rich text → limited HTML with its paragraphs (the description rows),
    // and the inline half-line gap the grid stamps between its blocks.
    descHtmlOf: descHtmlOf,
    descBlocksSpaced: descBlocksSpaced,
    // Dump the v1 view's Builder grouping config — used to verify the
    // derived grouping fields match what Knack actually groups by.
    dumpV1Groups: function (viewKey) {
      try {
        var mv = Knack.views[viewKey || 'view_3341'].model.view;
        var cols = (mv.columns || []).map(function (c) {
          return { field: c.field && c.field.key, grouping: !!c.grouping, group_sort: c.group_sort || null, header: c.header };
        });
        return { groups: mv.groups || null, groupedColumns: cols.filter(function (c) { return c.grouping; }), allColumns: cols };
      } catch (e) { return String(e); }
    },
    // Per-bucket field_2218 diagnostic: what the sortOrder connection
    // actually holds in the loaded model vs how v2 parses/ranks it.
    // Run SCW.proposalGridV2.dumpBucketSort() in the console.
    dumpBucketSort: function (viewKey) {
      try {
        var recs = readRecords(viewKey || CONFIG.views.view_3341.dataViewKey) || [];
        var seen = {};
        recs.forEach(function (r) {
          var bc = connFirst(r, CONFIG.fields.bucket);
          var label = bc ? bc.label : readText(r, CONFIG.fields.bucket) || '(no bucket)';
          var parsed = bucketSortNum(r);
          var rawVal = r[CONFIG.fields.bucketSort + '_raw'];
          var shown = Array.isArray(rawVal)
            ? (rawVal[0] && rawVal[0].identifier) : rawVal;
          var row = seen[label] = seen[label] || { records: 0, sortIdentifiers: {}, blankSort: 0 };
          row.records++;
          if (isFinite(parsed)) row.sortIdentifiers[String(shown)] = (row.sortIdentifiers[String(shown)] || 0) + 1;
          else row.blankSort++;
          if (row.parsed === undefined || isFinite(parsed)) row.parsed = parsed;
          row.displayRank = bucketDisplayRank(label);
        });
        if (console.table) console.table(seen);
        return seen;
      } catch (e) { return String(e); }
    },
    // Suppression diagnostic: lists every function on the view instance
    // and up its prototype chain, flagging which ones we've patched. If
    // the native-render freeze persists, run
    // SCW.proposalGridV2.dumpRenderFns('view_4140') and paste the output —
    // the real row-builder is whatever render-ish name has patched:false.
    dumpRenderFns: function (viewKey) {
      try {
        var kv = Knack.views[viewKey || 'view_4140'];
        if (!kv) return 'no Knack.views entry for ' + viewKey;
        var out = [];
        var level = 0;
        var obj = kv;
        while (obj && obj !== Object.prototype) {
          Object.getOwnPropertyNames(obj).forEach(function (name) {
            var val;
            try { val = obj[name]; } catch (e) { return; }
            if (typeof val !== 'function') return;
            out.push({
              level: level === 0 ? 'instance' : 'proto+' + level,
              name: name,
              patched: !!(obj['__scwPg2Orig_' + name] || kv['__scwPg2Sup_' + name])
            });
          });
          obj = Object.getPrototypeOf(obj);
          level++;
        }
        if (console.table) console.table(out);
        return out;
      } catch (e) { return String(e); }
    }
  };
})();
/*** END PROPOSAL GRID V2 ***/
