/*** SHIPMENTS — Installation tile line + drawer (scene_1311 + scene_1353) ***
 *
 * A Shipment record mirrors ONE order in the third-party OMS (an OMS order
 * has exactly one shipment, so order and shipment are one object here). The
 * OMS owns the facts; Knack owns the LINKAGE (which project / proposal an
 * order belongs to). Everything below follows from that split:
 *
 *   • Every OMS-owned field is READ-ONLY here — no edit affordances, ever.
 *     A "fix" typed in Knack is overwritten by the next reconcile pass and
 *     we end up with two stories about one order. Nothing in this tray
 *     writes a record; the rows are plain text (repo read-only convention:
 *     fully readable, white, no graying).
 *   • The LINKAGE fields are ours to edit (live: CORE_projects and
 *     INSTALL_acceptances) — but not here: on view_4163 every record is
 *     already linked to this project by definition. Attribution lives on
 *     the unlinked-shipments queue page, so this tray offers none.
 *   • OMS_order status / SHIP_status are FREE TEXT from the OMS, not a
 *     closed vocabulary (Short Text on purpose — an unrecognized value
 *     would fail the API write). `tone()` keyword-matches what it knows and
 *     FALLS THROUGH to a neutral chip for anything it has never seen; the
 *     value is always shown verbatim.
 *   • "Missing in OMS" (sync state) means the Knack record's OMS order no
 *     longer resolves — deleted or renumbered upstream. It is surfaced, on
 *     the row AND on the tile line, never hidden.
 *   • STALE DATA IS WORSE THAN NO DATA. `SYS_last synced` blank or older
 *     than STALE_MS makes freshness the headline: the tile line says so
 *     and the drawer leads with it.
 *   • WE CANNOT SEE DELIVERY (2026-09-21). ShipEdge's terminal state is
 *     "shipped" — its order payload carries no delivered date and no ETA,
 *     and the Knack object exposes neither. So this tray says NOTHING
 *     about arrival: no delivered date, no ETA, no overdue, no "all
 *     delivered". A shipment is not shipped yet, or it shipped on a date
 *     with a carrier and a tracking number the PM can click. Claiming
 *     more would be inventing it. PHASING IT BACK IN: get a real
 *     delivery feed first (a ShipEdge webhook, carrier tracking, or
 *     parsed delivery mail), add the field, then restore the delivered /
 *     ETA branches here — the search for "delivery" in this file finds
 *     every place they belong.
 *
 * What a PM on this page needs: how many shipments there are and whether
 * they have gone out. So the tile line is a COUNT plus the last ship
 * date — never "in transit" or "out", which imply a location the OMS
 * never tells us. The drawer's rows lead with the ship date + carrier +
 * tracking link (the link is what knows where a parcel is), and
 * order administration (order no, date, ship-to, address, OMS link, sync
 * state) sits behind a per-row "Order details" disclosure.
 *
 * CONTENTS (field_3307, "SHIP_items json", 2026-09-21): a scrubbed
 * snapshot of what is in the box, written by the Make scenario —
 * { v, enc:"url", capturedAt, orderId, items:[{sku,name,qty,serials}] }.
 * ALLOW-LIST, never deny-list: the OMS item's nested product object
 * carries our COST, retail, sold price, SUPPLIER and live stock, and none
 * of it may reach Knack — this blob is readable by anyone who can open the
 * page, and the sub portal is a page, so scrubbing in the browser would be
 * cosmetic. Strings are percent-encoded so a quote or a newline in a
 * product name cannot break the JSON. Renders as its own "What's in this
 * shipment" disclosure; a missing or unreadable blob simply shows nothing.
 *
 * LIVE FIELD SET (view_4163, confirmed 2026-09-21): order no, oms order id,
 * oms url, source, sync state, last synced, order date, order status, ship
 * to name, ship status, carrier, tracking no, tracking url, ship date,
 * delivered date, address street/city/state/zip, CORE_projects,
 * INSTALL_acceptances. `SHIP_delivered date` exists on the object but is
 * NEVER POPULATED (ShipEdge has no delivery feed), and `SHIP_eta` /
 * `OMS_order total` are not on the view at all — so none of the three is
 * read here.
 *
 * FIELD KEYS ARE DISCOVERED, NOT HARDCODED (the object was built from a
 * spec; the Builder assigned the keys). `fields()` reads view_4163's
 * <thead> and maps each column by its HEADER TEXT — the same trick
 * bom-tray.js uses for the SKU column. A column the Builder hasn't exposed
 * simply doesn't render; nothing throws.
 *
 * Re-check shipments: POSTs SCW.CONFIG.MAKE_SHIPMENTS_RESYNC_WEBHOOK with
 * everything the page already knows, so the scenario can match OMS orders
 * without re-querying Knack first — the project, every SOW and acceptance
 * on the page (an order ties to a project directly OR through an accepted
 * proposal), and the shipment records we already hold (id + order no + OMS
 * order id + sync state), which is also the list the scenario diffs against
 * to decide what is new, what changed and what no longer resolves upstream.
 * The drawer also takes an OPTIONAL reference typed by the user (an order
 * reference the page can't construct — a mis-keyed one, an order placed
 * under a different project no.); it ships as `extraReferences` and is
 * folded into `references` as an exact-lookup candidate. ShipEdge only
 * offers an exact match on order_reference, so the drawer tells the user it
 * must match ShipEdge character for character.
 * Then it refetches view_4163 a few times (project rollups recalculate
 * LAZILY — never read one straight after a write; this tray reads the
 * shipment RECORDS, never a rollup).
 *
 * Entry points: a compact always-visible line on the Installation tile
 * (deploy-page-nav.js asks SCW.shipments.tileLine() while building the
 * tile, so the tile's innerHTML diff stays stable) and the deploy drawer
 * (SCW.deployNav.openPanel) behind it.
 ****************************************************************************/
(function () {
  'use strict';

  // One entry per deployment page that carries a Shipments grid. Field
  // keys are discovered off THAT grid's headers, so the two grids only
  // have to show the same columns, not the same field order.
  //   sub: a subcontractor-facing scene. The records read the same, but
  //        the ShipEdge order link (an SCW login the sub does not have)
  //        and the ops-only attribution hint are left off the drawer.
  var SCENES = [
    { sceneId: 'scene_1311', view: 'view_4163' },              // internal ops deploy page
    { sceneId: 'scene_1353', view: 'view_4165', sub: true }    // subcontractor deployment dashboard
  ];
  var STYLE_ID = 'scw-ships-css';
  var EVENT_NS = '.scwShipments';
  var STALE_MS = 24 * 60 * 60 * 1000;   // older than this and the facts are not trustworthy
  // 2026-10-16: the Re-check (resync / "re-pull") control went OFF: the
  // drawer shows the shipment records as the OMS sync last left them —
  // counts, cards, tracking links, contents — and the button, its reference
  // box and every "re-check / resync" hint went with it.
  // 2026-10-23 ("my re-check for shipments is MISSING from the SCW
  // deployment dashboard"): it is BACK on the SCW (ops) deployment dashboard
  // for @getscw.com logins — and stays off for every other login and on the
  // subcontractor dashboard (SCENES `sub: true`: a sub cannot use the OMS).
  // The control and every hint follow resyncEnabled(cfg) together.
  // RESYNC_DOMAINS / RESYNC_EMAILS are the allow-list (both empty = nobody);
  // RESYNC_FOR_EVERYONE = true is the pre-2026-10-16 behaviour (every login
  // on the ops scene). Tests: SCW.shipments.setResyncEnabled(true | false)
  // overrides the LOGIN gate (never the sub-scene rule);
  // setResyncEnabled(null) lets it compute again.
  var RESYNC_DOMAINS = ['getscw.com'];
  var RESYNC_EMAILS = [];
  var RESYNC_FOR_EVERYONE = false;
  var RESYNC_FORCE = null;
  function userEmail() {
    try {
      var u = typeof Knack !== 'undefined' && Knack.getUserAttributes && Knack.getUserAttributes();
      return u && u.email ? String(u.email).trim().toLowerCase() : '';
    } catch (e) { return ''; }
  }
  function emailMatches(email, emails, domains) {
    if (!email) return false;
    emails = emails || []; domains = domains || [];
    for (var i = 0; i < emails.length; i++) {
      if (String(emails[i]).toLowerCase() === email) return true;
    }
    var at = email.lastIndexOf('@'), dom = at >= 0 ? email.slice(at + 1) : '';
    for (var d = 0; d < domains.length; d++) {
      if (dom && String(domains[d]).toLowerCase().replace(/^@/, '') === dom) return true;
    }
    return false;
  }
  function resyncEnabled(cfg) {
    if (cfg && cfg.sub) return false;
    if (RESYNC_FORCE !== null) return RESYNC_FORCE;
    if (RESYNC_FOR_EVERYONE) return true;
    return emailMatches(userEmail(), RESYNC_EMAILS, RESYNC_DOMAINS);
  }

  // Header text → logical field, most specific first. Matched against the
  // column header lowercased with non-alphanumerics collapsed to spaces
  // ("SHIP_order no" → "ship order no"). First match wins; a column is
  // consumed once. Confirmed against the live view_4163 headers
  // (field_3281…field_3305) on 2026-09-21 — but still matched by LABEL, so
  // a Builder reshuffle or a re-created field can't silently blank a row.
  //
  // ⚠️ DELIVERY IS DELIBERATELY NOT MAPPED. `SHIP_delivered date`,
  // `SHIP_eta` and `OMS_order total` have no feed behind them, so they are
  // absent from this map on purpose — not an oversight. Re-add the entry
  // (and the branches this file's header points at) once a real delivery
  // source exists.
  var FIELD_PATTERNS = [
    ['omsId',         /oms order id/],
    ['omsUrl',        /oms url/],
    ['orderNo',       /order no\b/],
    ['orderDate',     /order date/],
    ['orderStatus',   /order status/],
    ['orderTotal',    /order total/],
    ['shipToName',    /ship to name/],
    ['shipStatus',    /^ship status$|^ship status\b|shipment status/],
    ['carrier',       /carrier/],
    ['trackingUrl',   /tracking url/],
    ['trackingNo',    /tracking no/],
    ['shipDate',      /ship date/],
    ['source',        /source/],
    ['syncState',     /sync state/],
    ['lastSynced',    /last synced/],
    ['itemsJson',     /items json|contents json|\bjson\b/],
    ['street',        /address street|^street/],
    ['city',          /address city|^city/],
    ['state',         /address state|^state/],
    ['zip',           /address zip|^zip|postal/],
    ['address',       /^ship address$|^address$/],
    ['acceptance',    /acceptance|proposal/],
    ['project',       /project/]
  ];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  var ENTS = { quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  /** Tags out, entities in. The OMS ships descriptions HTML-escaped, so a
   *  10' cable arrives as "10&#039;" and a 26" TV as "26&quot;". Everything
   *  here is re-escaped on the way into the DOM, so decoding is safe.
   *  &amp; is decoded LAST or "&amp;quot;" would turn into a quote. */
  function plain(v) {
    return String(v == null ? '' : v)
      .replace(/<[^>]*>/g, '')
      .replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(+d); })
      .replace(/&(quot|apos|lt|gt|nbsp);/gi, function (m, n) { return ENTS[n.toLowerCase()]; })
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ').trim();
  }
  function activeScene() {
    for (var i = 0; i < SCENES.length; i++) {
      if (document.getElementById('kn-' + SCENES[i].sceneId) && document.getElementById(SCENES[i].view)) return SCENES[i];
    }
    return null;
  }
  function modelRecords(viewKey) {
    var v = (typeof Knack !== 'undefined' && Knack.views) ? Knack.views[viewKey] : null;
    var models = v && v.model && v.model.data && v.model.data.models;
    if (!models || !models.length) return [];
    return models.map(function (m) { return m.attributes || (m.toJSON ? m.toJSON() : m); });
  }

  /** logical name → field key, read off the scene's shipments grid's own
   *  column headers (view_4163 on the ops page, view_4165 on the sub
   *  dashboard — same object, same labels).
   *  Cached per header signature so a Builder change is picked up without
   *  a reload. */
  var _fieldCache = null, _fieldSig = '';
  function fields(cfg) {
    var ths = document.querySelectorAll('#' + cfg.view + ' thead th');
    if (!ths.length) return _fieldCache || {};
    var sig = '', cols = [];
    for (var i = 0; i < ths.length; i++) {
      var m = (ths[i].className || '').match(/\bfield_\d+\b/);
      if (!m) continue;
      var label = plain(ths[i].textContent).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      cols.push({ key: m[0], label: label });
      sig += m[0] + ':' + label + '|';
    }
    if (sig === _fieldSig && _fieldCache) return _fieldCache;
    var out = {}, used = {};
    for (var p = 0; p < FIELD_PATTERNS.length; p++) {
      var name = FIELD_PATTERNS[p][0], re = FIELD_PATTERNS[p][1];
      for (var c = 0; c < cols.length; c++) {
        if (used[cols[c].key] || !re.test(cols[c].label)) continue;
        out[name] = cols[c].key; used[cols[c].key] = true; break;
      }
    }
    _fieldSig = sig; _fieldCache = out;
    return out;
  }

  // ── Readers ────────────────────────────────────────────────────────
  function txtOf(rec, key) {
    if (!key || !rec) return '';
    var raw = rec[key + '_raw'];
    if (typeof raw === 'string' && raw) return plain(raw);
    if (Array.isArray(raw)) return raw.length && raw[0] ? plain(raw[0].identifier) : '';
    if (raw && typeof raw === 'object') {
      if (raw.identifier) return plain(raw.identifier);
      if (raw.url) return plain(raw.url);
      if (raw.date_formatted) return plain(raw.date_formatted);
    }
    if (raw != null && typeof raw !== 'object') return plain(raw);
    return plain(rec[key]);
  }
  function urlOf(rec, key) {
    if (!key || !rec) return '';
    var raw = rec[key + '_raw'];
    if (raw && typeof raw === 'object' && raw.url) return String(raw.url);
    if (typeof raw === 'string' && /^https?:/i.test(raw)) return raw;
    var m = String(rec[key] == null ? '' : rec[key]).match(/href="([^"]+)"/);
    if (m) return m[1];
    var t = plain(rec[key]);
    return /^https?:/i.test(t) ? t : '';
  }
  /** A Date, or null. Knack date fields arrive as an object (iso_timestamp
   *  / date / timestamp) or as formatted text. */
  function dateOf(rec, key) {
    if (!key || !rec) return null;
    var raw = rec[key + '_raw'], d = null;
    if (raw && typeof raw === 'object') {
      if (raw.iso_timestamp) d = new Date(raw.iso_timestamp);
      else if (raw.timestamp) d = new Date(raw.timestamp);
      else if (raw.date) d = new Date(raw.date + (raw.hours != null ? ' ' + raw.hours + ':' + (raw.minutes || '00') : ''));
    }
    if ((!d || isNaN(+d))) {
      var t = txtOf(rec, key);
      d = t ? new Date(t) : null;
    }
    return (d && !isNaN(+d)) ? d : null;
  }
  /** The ship-to address: one field when the Builder exposes one, else the
   *  four parts (street / city / state / zip) joined. */
  function addressOf(rec, F) {
    var one = txtOf(rec, F.address);
    if (one) return one;
    var street = txtOf(rec, F.street), city = txtOf(rec, F.city),
        st = txtOf(rec, F.state), zip = txtOf(rec, F.zip);
    var tail = [city, [st, zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    return [street, tail].filter(Boolean).join(' · ');
  }
  function money(rec, key) {
    var t = txtOf(rec, key);
    if (!t) return '';
    return /^[-$]/.test(t) || /[0-9]/.test(t) === false ? t : (/[$]/.test(t) ? t : '$' + t);
  }

  // ── Dates ─────────────────────────────────────────────────────────
  function startOfDay(d) { var x = new Date(d.getTime()); x.setHours(0, 0, 0, 0); return x; }
  function fmtDay(d) {
    if (!d) return '';
    try { return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); }
    catch (e) { return d.toDateString(); }
  }
  /** "3 hours ago" / "2 days ago" / "just now". */
  function ago(d, now) {
    if (!d) return '';
    var ms = now - d.getTime();
    if (ms < 0) return 'just now';
    var mins = Math.floor(ms / 60000);
    if (mins < 2) return 'just now';
    if (mins < 60) return mins + ' minutes ago';
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + (hrs === 1 ? ' hour ago' : ' hours ago');
    var days = Math.floor(hrs / 24);
    return days + (days === 1 ? ' day ago' : ' days ago');
  }

  // ── Status → tone. The OMS vocabulary is OPEN: anything unrecognized
  //    gets the neutral tone and is shown verbatim. ───────────────────
  function tone(status) {
    var s = String(status || '').toLowerCase();
    if (!s) return 'none';
    if (/exception|return|lost|damag|fail|cancel|void|hold/.test(s)) return 'warn';
    if (/transit|shipped|out for delivery|en route|dispatch/.test(s)) return 'go';
    if (/pending|process|await|backorder|prepar|label|new\b|open\b/.test(s)) return 'wait';
    return 'neutral';
  }
  function isMissing(sh)   { return /missing/i.test(sh.syncState || ''); }
  function isNoProject(sh) { return /no project/i.test(sh.syncState || ''); }
  function isUnlinked(sh)  { return /unlink/i.test(sh.syncState || ''); }
  /** ShipEdge "divided" (2026-12-04): the order was SPLIT — its lines went
   *  out as child orders (autobot_10166 → autobot_10166_1, _2 …), each a
   *  record of its own, and the parent will never ship or carry a tracking
   *  number. Counting it as "not shipped" is wrong, so it stays out of every
   *  count and folds into its own disclosure at the bottom of the drawer. */
  function isDivided(sh)   { return /\bdivided\b/i.test((sh.shipStatus || '') + ' ' + (sh.orderStatus || '')); }

  // ── Carrier: read off the TRACKING NUMBER, not only the carrier field ──
  // 2026-12-04 ("get smarter about recognizing when something is a different
  // carrier, i.e. FedEx vs UPS"): ShipEdge's carrier is the one the ORDER
  // asked for (its ship method), not the label the box actually went out on.
  // On a live project a FedEx label (880040583378) on a UPS-method order
  // arrived as carrier "UPS", and the sync built a UPS link for it. A
  // tracking number's own shape names its carrier for the common formats,
  // so the shape wins where it is unambiguous; anything else keeps what the
  // OMS said. Tracking pages per carrier:
  var CARRIERS = {
    ups:   { name: 'UPS',   url: 'https://www.ups.com/track?tracknum=' },
    fedex: { name: 'FedEx', url: 'https://www.fedex.com/fedextrack/?trknbr=' },
    usps:  { name: 'USPS',  url: 'https://tools.usps.com/go/TrackConfirmAction?tLabels=' },
    dhl:   { name: 'DHL',   url: 'https://www.dhl.com/us-en/home/tracking/tracking-express.html?submit=1&tracking-id=' }
  };
  /** Only shapes no other carrier uses. A bare 10-digit number (DHL Express,
   *  but also plenty else) is NOT read — it falls back to the stored carrier. */
  function carrierByNumber(num) {
    var t = String(num || '').replace(/[\s-]/g, '').toUpperCase();
    if (!t) return '';
    if (/^1Z[0-9A-Z]{16}$/.test(t)) return 'ups';
    if (/^[A-Z]{2}\d{9}US$/.test(t) || /^9[1-5]\d{18,20}$/.test(t)) return 'usps';
    if (/^\d{12}$/.test(t) || /^\d{15}$/.test(t) || /^96\d{20}$/.test(t) || /^00\d{18}$/.test(t)) return 'fedex';
    if (/^J?JD\d{16,18}$/.test(t)) return 'dhl';
    return '';
  }
  /** The stored carrier text, normalised: "FEDEX GROUND", "Fedex", "EUPSGRND"
   *  and "UPS Ground" all read. USPS is tested before UPS (neither contains
   *  the other, but "postal" / "stamps" are USPS words). */
  function carrierByName(name) {
    var s = String(name || '').toLowerCase();
    if (!s) return '';
    if (/usps|postal|stamps|priority mail|first class/.test(s)) return 'usps';
    if (/fed\s*ex|fdx/.test(s)) return 'fedex';
    if (/ups/.test(s)) return 'ups';
    if (/dhl/.test(s)) return 'dhl';
    return '';
  }
  /** A customer pickup: ShipEdge writes tracking "PICK UP", carrier "PICK". */
  function isPickup(sh) { return /^pick/i.test(sh.trackingNo || '') || /^pick/i.test(sh.carrier || ''); }
  /** One entry per tracking number on the record (a multi-box order can list
   *  several): { num, name, url, note }. The stored link is kept when it is
   *  for this number AND the number does not name a different carrier;
   *  otherwise the link is built for the carrier the number names. */
  function trackingOf(sh) {
    if (isPickup(sh)) return [];
    var nums = String(sh.trackingNo || '').split(/[\s,;]+/).filter(Boolean);
    var byName = carrierByName(sh.carrier);
    return nums.map(function (num) {
      var byNum = carrierByNumber(num);
      var key = byNum || byName;
      var c = key ? CARRIERS[key] : null;
      var stored = sh.trackingUrl && sh.trackingUrl.indexOf(num) >= 0 ? sh.trackingUrl : '';
      var differs = !!(byNum && byName && byNum !== byName);
      return {
        num: num,
        name: c ? c.name : sh.carrier,
        url: (differs || !stored) ? (c ? c.url + encodeURIComponent(num) : '') : stored,
        note: differs ? 'ShipEdge lists ' + sh.carrier + ', but this is a ' + c.name + ' tracking number' : ''
      };
    });
  }

  // ── What's in the shipment (field_3307) ───────────────────────────
  // A scrubbed snapshot the Make scenario writes: sku / name / qty /
  // serials and NOTHING else. The order payload's nested product object
  // carries our cost, retail, sold price, supplier and live stock — none
  // of it travels, because this blob is readable by anyone who can open
  // the page and the sub portal is a page. Strings are percent-encoded
  // ("enc":"url") so a quote or a line break in a product name can never
  // break the JSON; decode on the way out.
  function parseLooseJson(v) {
    if (v == null) return null;
    var t = String(v).trim();
    if (!t) return null;
    try { return JSON.parse(t); } catch (e) { /* entities / tags */ }
    try { var ta = document.createElement('textarea'); ta.innerHTML = t; return JSON.parse(ta.value.trim()); } catch (e) { /* */ }
    try { return JSON.parse(t.replace(/<[^>]*>/g, '').trim()); } catch (e) { return null; }
  }
  function dec(v, enc) {
    var t = String(v == null ? '' : v);
    if (enc !== 'url' || !t) return plain(t);
    try { return plain(decodeURIComponent(t.replace(/\+/g, ' '))); } catch (e) { return plain(t); }
  }
  /** [{ sku, name, qty, serials: [] }] — [] when the blob is absent or
   *  unreadable. Never throws; a bad blob simply shows no contents. */
  function contentsOf(rec, F) {
    // _raw FIRST, like every other reader here. The rendered value of a
    // paragraph-text column is what the table shows, and the table
    // truncates: a clipped blob is a non-null string that will never
    // parse, and preferring it meant _raw was never even consulted. Take
    // whichever candidate actually parses.
    var blob = null, cand = [rec[F.itemsJson + '_raw'], rec[F.itemsJson]];
    for (var k = 0; k < cand.length && !blob; k++) blob = parseLooseJson(cand[k]);
    if (!blob || !blob.items || !blob.items.length) return [];
    var enc = blob.enc, out = [];
    for (var i = 0; i < blob.items.length; i++) {
      var it = blob.items[i] || {};
      var serials = dec(it.serials, enc);
      var sku = dec(it.sku, enc);
      out.push({
        sku:  sku,
        // No description on the order line: the SKU is the only name there
        // is, so lead with it rather than printing "(unnamed)".
        name: dec(it.name, enc) || sku || '(unnamed)',
        qty:  parseFloat(dec(it.qty, enc)) || 1,
        serials: serials ? serials.split(/\s*,\s*/).filter(Boolean) : []
      });
    }
    // Most of what is in the box, first. Ties fall back to name so the
    // order is stable between renders.
    out.sort(function (a, b) {
      if (a.qty !== b.qty) return b.qty - a.qty;
      return String(a.name).localeCompare(String(b.name), undefined, { numeric: true });
    });
    return out;
  }

  /** "500mm Pendant Extension for Lookout; Laser; Beacon - PM26ZV-500"
   *  → title / model / fits. The compatibility list is most of the string
   *  and none of the point, so it drops to its own muted line and the
   *  scannable part leads. Anything that does not match this shape is
   *  returned whole — nothing is ever dropped. */
  function splitName(name) {
    var rest = String(name || ''), model = '', fits = '';
    var m = /^(.*\S)\s+-\s+([A-Za-z0-9][\w.\/-]*)$/.exec(rest);
    // A model code, not a word: it has to carry a digit AND a capital,
    // so "… - Dropshipped" stays part of the name.
    if (m && /\d/.test(m[2]) && /[A-Z]/.test(m[2])) { rest = m[1]; model = m[2]; }
    var f = /^(.*?),?\s+for\s+(\S.*)$/.exec(rest);
    if (f && (f[2].indexOf(';') >= 0 || f[2].length > 30)) { rest = f[1]; fits = f[2]; }
    return { title: rest, model: model, fits: fits };
  }

  // ── Model ─────────────────────────────────────────────────────────
  function shipments(cfg) {
    var F = fields(cfg), recs = modelRecords(cfg.view), out = [];
    for (var i = 0; i < recs.length; i++) {
      var r = recs[i];
      if (!r || !r.id) continue;
      out.push({
        id: r.id,
        orderNo:     txtOf(r, F.orderNo),
        omsId:       txtOf(r, F.omsId),
        omsUrl:      urlOf(r, F.omsUrl),
        orderDate:   dateOf(r, F.orderDate),
        orderStatus: txtOf(r, F.orderStatus),
        orderTotal:  money(r, F.orderTotal),
        // The order-creation scenario puts a Knack record id in ShipEdge's
        // company field, and the sync copies it here: a 24-hex id is not a
        // name, so it is not shown.
        shipToName:  /^[0-9a-f]{24}$/i.test(txtOf(r, F.shipToName)) ? '' : txtOf(r, F.shipToName),
        address:     addressOf(r, F),
        shipStatus:  txtOf(r, F.shipStatus),
        carrier:     txtOf(r, F.carrier),
        trackingNo:  txtOf(r, F.trackingNo),
        trackingUrl: urlOf(r, F.trackingUrl),
        shipDate:    dateOf(r, F.shipDate),
        source:      txtOf(r, F.source),
        syncState:   txtOf(r, F.syncState),
        lastSynced:  dateOf(r, F.lastSynced),
        acceptance:  txtOf(r, F.acceptance),
        // Two different silences: no column on the view at all, vs. a
        // column that no sync has filled yet. The card says which.
        hasBlobField: !!F.itemsJson,
        contents:    F.itemsJson ? contentsOf(r, F) : []
      });
    }
    return out;
  }
  /** The one summary both the tile line and the drawer head read from. */
  function summarize(list, now) {
    var s = { total: list.length, shipped: 0, waiting: 0,
              missing: 0, noProject: 0, lastShipped: null,
              newest: null, oldest: null, stale: false, neverSynced: 0 };
    for (var i = 0; i < list.length; i++) {
      var sh = list[i];
      // Shipped or not. That is the whole vocabulary until a delivery
      // feed exists — see the header.
      sh.shipped = !!sh.shipDate || tone(sh.shipStatus) === 'go';
      if (sh.shipped) s.shipped++; else s.waiting++;
      if (isMissing(sh)) s.missing++;
      if (isNoProject(sh) || isUnlinked(sh)) s.noProject++;
      if (sh.shipDate && (!s.lastShipped || sh.shipDate > s.lastShipped)) s.lastShipped = sh.shipDate;
      if (!sh.lastSynced) s.neverSynced++;
      else {
        if (!s.newest || sh.lastSynced > s.newest) s.newest = sh.lastSynced;
        if (!s.oldest || sh.lastSynced < s.oldest) s.oldest = sh.lastSynced;
      }
    }
    // Stale = nothing has a sync stamp, or the OLDEST stamp is past the
    // window. Freshness is judged by the worst record, not the best.
    s.stale = list.length > 0 && (!s.oldest || (now - s.oldest.getTime()) > STALE_MS);
    // Two different numbers, and mixing them up is how a stale set ends up
    // reading as fresh: `syncedText` is the MOST RECENT sync (a fact about
    // the best record), `staleText` the OLDEST (the record that makes the
    // set untrustworthy). Anything that reports staleness quotes the
    // oldest.
    s.syncedText = s.newest ? ago(s.newest, now) : '';
    s.staleText  = s.oldest ? ago(s.oldest, now) : '';
    return s;
  }

  // ── The compact tile line (always visible on the Installation tile) ──
  /** Returns an HTML string deploy-page-nav folds into the tile, or ''.
   *  Leads with what a PM acts on: a warning state, else a plain count
   *  plus the last ship date. Staleness OVERRIDES the headline — a stale
   *  status must not read as fact. Nothing here speaks to WHERE anything
   *  is: no "in transit", no "out", no arrival. We cannot see any of it;
   *  the tracking link can. */
  function tileLine() {
    var cfg = activeScene();
    if (!cfg) return '';
    injectStyles();
    var all = shipments(cfg);
    // Divided parents never ship: they count nowhere (see isDivided).
    var list = all.filter(function (sh) { return !isDivided(sh); });
    var now = Date.now();
    var s = summarize(list, now);
    var cls = 'neutral', text;
    if (!list.length && all.length) {
      text = 'Order divided in ShipEdge · no shipments yet';
      cls = 'wait';
    } else if (!list.length) {
      // No records: could be "none ordered yet", which is not a problem.
      text = 'No shipments on this project yet';
      cls = 'none';
    } else if (s.stale) {
      cls = 'warn';
      text = s.total + (s.total === 1 ? ' shipment' : ' shipments') + ' · ' +
        (s.neverSynced === s.total ? 'never synced'
                                   : 'not synced since ' + s.staleText) +
        ' — status may be out of date';
    } else if (s.missing) {
      cls = 'warn';
      text = s.missing + (s.missing === 1 ? ' order missing in the OMS' : ' orders missing in the OMS');
    } else if (s.shipped) {
      cls = 'go';
      // A COUNT and a DATE — nothing about where a parcel is. "In transit"
      // / "out" both imply a location we cannot see: all we know is that
      // this many shipments exist and when the last one left.
      text = s.total + (s.total === 1 ? ' shipment' : ' shipments') +
        (s.waiting ? ' · ' + s.waiting + ' not shipped yet' : '') +
        (s.lastShipped ? ' · last shipped ' + fmtDay(s.lastShipped) : '');
    } else {
      cls = 'wait';
      text = s.total + (s.total === 1 ? ' shipment' : ' shipments') + ' · none shipped yet';
    }
    return '<button type="button" class="scw-ships-line" data-scw-tile-ships="1" ' +
        'aria-label="Shipments: ' + esc(text) + '">' +
      '<span class="scw-ships-dot scw-ships-dot--' + cls + '"></span>' +
      '<span class="scw-ships-text">' + esc(text) + '</span>' +
      '<span class="scw-ships-chev">Shipments ›</span>' +
    '</button>';
  }

  // ── Styles ─────────────────────────────────────────────────────────
  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      /* Tile line */
      '.scw-ships-line { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 0 0; border: 0; background: none; cursor: pointer; text-align: left; font: 12px/1.35 system-ui, -apple-system, sans-serif; color: #475569; }',
      '.scw-ships-line:hover .scw-ships-text { color: #0f172a; }',
      '.scw-ships-line:hover .scw-ships-chev { text-decoration: underline; }',
      '.scw-ships-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: #94a3b8; }',
      '.scw-ships-dot--ok { background: #22c55e; }',
      '.scw-ships-dot--go { background: #3b82f6; }',
      '.scw-ships-dot--warn { background: #e11d48; }',
      '.scw-ships-dot--wait { background: #f59e0b; }',
      '.scw-ships-dot--none, .scw-ships-dot--neutral { background: #cbd5e1; }',
      '.scw-ships-text { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.scw-ships-chev { flex: none; font-weight: 600; color: #0f4c81; }',
      /* Drawer */
      '.scw-ships { font: 13px/1.45 system-ui, -apple-system, sans-serif; color: #0f172a; }',
      '.scw-ships__bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 4px 0 12px; border-bottom: 1px solid #e2e8f0; }',
      '.scw-ships__freshness { font-size: 12.5px; color: #475569; }',
      '.scw-ships__freshness b { color: #0f172a; }',
      '.scw-ships__freshness.is-stale { color: #92400e; }',
      '.scw-ships__spring { flex: 1 1 auto; }',
      '.scw-ships__resync { padding: 6px 12px; border: 1px solid #cbd5e1; border-radius: 7px; background: #fff; color: #0f172a; font: 600 12px/1.2 system-ui, sans-serif; cursor: pointer; }',
      '.scw-ships__resync:hover { background: #f1f5f9; }',
      '.scw-ships__resync[disabled] { opacity: .6; cursor: default; }',
      '.scw-ships__resync.is-err { border-color: #fca5a5; color: #b91c1c; }',
      '.scw-ships__resync.is-done { border-color: #86efac; color: #15803d; }',
      '.scw-ships__reflabel { display: inline-flex; align-items: center; gap: 6px; }',
      '.scw-ships__reftitle { font-size: 11.5px; color: #475569; white-space: nowrap; }',
      '.scw-ships__ref { width: 240px; max-width: 100%; padding: 5px 8px; border: 1px solid #cbd5e1; border-radius: 7px; font: 12px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; color: #0f172a; background: #fff; }',
      '.scw-ships__ref:focus { outline: none; border-color: #0f4c81; box-shadow: 0 0 0 2px rgba(15,76,129,.15); }',
      '.scw-ships__refnote { flex: 1 0 100%; font-size: 11.5px; line-height: 1.4; color: #64748b; }',
      '.scw-ships__refnote b { color: #92400e; }',
      '.scw-ships__stalebanner { margin: 12px 0 0; padding: 10px 12px; border: 1px solid #fde68a; background: #fffbeb; border-radius: 8px; color: #92400e; font-size: 12.5px; }',
      '.scw-ships__counts { display: flex; gap: 16px; flex-wrap: wrap; padding: 12px 0 4px; font-size: 12.5px; color: #475569; }',
      '.scw-ships__counts b { color: #0f172a; font-size: 15px; font-weight: 800; display: block; }',
      '.scw-ships__count--warn b { color: #b91c1c; }',
      '.scw-ships__list { display: flex; flex-direction: column; gap: 10px; margin-top: 14px; }',
      '.scw-ships__card { border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; padding: 12px 14px; }',
      '.scw-ships__card.is-warnsync { border-color: #fcd34d; background: #fffdf7; }',
      '.scw-ships__head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }',
      '.scw-ships__chip { display: inline-block; padding: 2px 9px; border-radius: 999px; font: 700 11px/1.5 system-ui, sans-serif; border: 1px solid #cbd5e1; background: #f8fafc; color: #475569; }',
      '.scw-ships__chip--ok { border-color: #86efac; background: #dcfce7; color: #15803d; }',
      '.scw-ships__chip--go { border-color: #93c5fd; background: #eff6ff; color: #1d4ed8; }',
      '.scw-ships__chip--warn { border-color: #fca5a5; background: #fef2f2; color: #b91c1c; }',
      '.scw-ships__chip--wait { border-color: #fde68a; background: #fffbeb; color: #92400e; }',
      '.scw-ships__order { font-weight: 700; }',
      '.scw-ships__when { margin-top: 7px; font-size: 13px; }',
      '.scw-ships__when b { font-weight: 700; }',
      '.scw-ships__when .is-stale { color: #92400e; }',
      /* The two actions: real buttons, generous hit area, side by side. */
      '.scw-ships__actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }',
      '.scw-ships__btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 13px;',
      '  border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; color: #0f172a;',
      '  font: 600 12.5px/1.2 system-ui, sans-serif; text-decoration: none; white-space: nowrap; }',
      '.scw-ships__btn:hover { background: #f1f5f9; border-color: #94a3b8; }',
      '.scw-ships__btn--track { border-color: #93c5fd; background: #eff6ff; color: #1d4ed8; }',
      '.scw-ships__btn--track:hover { background: #dbeafe; border-color: #60a5fa; }',
      '.scw-ships__btn--oms { border-color: #cbd5e1; color: #0f4c81; }',
      '.scw-ships__btn--oms:hover { background: #eef2f7; border-color: #94a3b8; }',
      /* No link for this carrier — the number is text to copy, not a button. */
      '.scw-ships__btn--num { background: #f8fafc; color: #475569; cursor: text; user-select: all; }',
      '.scw-ships__btn--num:hover { background: #f8fafc; border-color: #cbd5e1; }',
      '.scw-ships__num { font-variant-numeric: tabular-nums; letter-spacing: .01em; }',
      '.scw-ships__ext { color: #64748b; font-weight: 700; }',
      '.scw-ships__btn--track .scw-ships__ext { color: #60a5fa; }',
      '.scw-ships__more { margin-top: 8px; }',
      '.scw-ships__more summary { cursor: pointer; font: 600 11.5px/1.2 system-ui, sans-serif; color: #64748b; list-style: none; }',
      '.scw-ships__more summary::-webkit-details-marker { display: none; }',
      '.scw-ships__more summary:hover { color: #0f172a; }',
      '.scw-ships__more[open] summary { margin-bottom: 8px; }',
      '.scw-ships__more--items summary { color: #0f4c81; }',
      '.scw-ships__items { list-style: none; margin: 0; padding: 0; }',
      // Zebra rather than rules: the same separation for none of the height.
      '.scw-ships__item { display: flex; flex-wrap: wrap; gap: 0 8px; align-items: baseline; font-size: 12px; line-height: 1.5; padding: 1px 6px; border-radius: 3px; }',
      '.scw-ships__item:nth-child(even) { background: #f8fafc; }',
      '.scw-ships__item-qty { flex: none; min-width: 30px; text-align: right; font-weight: 700; color: #0f172a; font-variant-numeric: tabular-nums; }',
      '.scw-ships__item-qty i { font-style: normal; font-weight: 400; color: #94a3b8; margin-left: 1px; }',
      // The name takes the slack and clips; the codes never do.
      '.scw-ships__item-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #0f172a; }',
      '.scw-ships__item-sku { flex: none; color: #94a3b8; font-size: 11px; font-variant-numeric: tabular-nums; }',
      '.scw-ships__item-serials { flex: 0 0 100%; margin: 0 0 1px 38px; color: #64748b; font-size: 11px; font-variant-numeric: tabular-nums; }',
      '.scw-ships__nocontents { margin: 2px 0 0; color: #64748b; font-size: 12px; line-height: 1.45; }',
      '.scw-ships__dl { display: grid; grid-template-columns: 140px minmax(0, 1fr); gap: 4px 12px; margin: 0; font-size: 12.5px; }',
      '.scw-ships__dl dt { color: #64748b; }',
      '.scw-ships__dl dd { margin: 0; color: #0f172a; }',
      '.scw-ships__empty { padding: 20px 0; color: #64748b; }',
      /* Divided parents: folded under the list, opened on demand. */
      '.scw-ships__divided { margin-top: 14px; padding-top: 10px; border-top: 1px dashed #e2e8f0; }',
      '.scw-ships__divided-note { margin: 0 0 8px; font-size: 12px; line-height: 1.45; color: #64748b; }',
      '.scw-ships__divided .scw-ships__list { margin-top: 0; }',
      '.scw-ships__divided .scw-ships__card { background: #f8fafc; }',
      '.scw-ships__note { margin-top: 14px; font-size: 12px; color: #94a3b8; }'
    ].join('\n');
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = css;
    document.head.appendChild(st);
  }

  // ── Re-check (resync) ──────────────────────────────────────────────
  function projectId() {
    var m = (window.location.hash || '')
      .match(/(?:project-dashboard|deployment-dashboard|deploy)\/([0-9a-f]{24})/i);
    return m ? m[1] : '';
  }
  // The page's other grids, read for the resync payload. Rows are records:
  // SOWs on view_4161 ("All Associated SOWs") and acceptances on view_3914
  // ("ACCEPTANCE", whose proposal connection names the accepted proposal).
  // Field keys are the ones acceptance-card.js already uses; every read
  // falls back so a missing column costs a label, never the payload.
  // Acceptance grids on the deploy scene. BOTH are read: which one
  // projects the published-proposal connection is a Builder decision.
  var SOW_VIEW = 'view_4161', ACPT_VIEW = 'view_3914', ACPT_VIEW_2 = 'view_4157';
  var SOW_ID_FIELD = 'field_2122';        // SOW ID ("1347")
  var ACPT_PROPOSAL = 'field_2755';       // REL_SOW_published proposal
  var ACPT_SIGNED = 'field_2766';         // FLAG_agreement signed
  function rowsOf(viewKey, map) {
    var recs = modelRecords(viewKey), out = [];
    for (var i = 0; i < recs.length; i++) {
      if (!recs[i] || !recs[i].id) continue;
      out.push(map(recs[i]));
    }
    return out;
  }
  // ── OMS reference numbers ─────────────────────────────────────────
  // ShipEdge carries the linkage in the ORDER'S REFERENCE, shaped
  //   <project no>-SW<sow no> | <quote no>
  //   e.g. "62489857827-SW1454 | 20260910-11567"
  // which is exactly the published proposal's identifier. That matters
  // because ShipEdge's Orders API has NO contains / LIKE / keyword filter
  // on reference_number — only an exact lookup
  // (GET /apirest/v4/oms/orders/{ref}?identify_by=order_reference) or a
  // date-windowed list you filter yourself. So the page CONSTRUCTS every
  // reference an order for this project could carry and ships them, and
  // the scenario can hit the exact endpoint per reference instead of
  // paging the whole order history.
  //
  // Both forms travel, because an order may or may not have a quote
  // behind it (a shipment with a project and no proposal is a normal
  // state): `reference` is the full string when a quote is known, and
  // `sowRef` is the left side alone. `projectNo` rides at the top level
  // as the one token every reference for this project shares — the
  // needle for a client-side contains pass over a date-windowed list,
  // which is the only way to catch an order somebody typed by hand.
  // The full reference, anywhere it appears in a longer string. The left
  // side is the SOW id (<project no>-SW<sow no>, the shape field_2122
  // carries); the right is the proposal / quote number.
  var REF_FULL_RE = /(\d{4,}-SW\d+[A-Za-z]*)\s*\|\s*([A-Za-z0-9][\w.\/-]*)/;
  /** "62489857827-SW1454 | 20260910-11567" → its parts. Accepts the left
   *  side alone ("62489857827-SW1454"), which is what the SOW ID field
   *  carries. Returns null for anything that isn't reference-shaped. */
  function parseReference(v) {
    var raw = plain(v);
    if (!raw) return null;
    var bar = raw.split('|');
    var left = plain(bar[0]);
    var quote = bar.length > 1 ? plain(bar.slice(1).join('|')) : '';
    if (!left) return null;
    var segs = left.split('-');
    var sow = segs.length > 1 ? plain(segs[segs.length - 1]) : '';
    var projectNo = segs.length > 1 ? plain(segs.slice(0, -1).join('-')) : '';
    // A bare SOW number with no project prefix is not a reference.
    if (!sow || !projectNo) return null;
    return {
      reference: left + (quote ? ' | ' + quote : ''),
      sowRef: left,
      projectNo: projectNo,
      sow: sow,
      quote: quote
    };
  }
  /** The reference on ONE record. The named connection first, then a
   *  scan of every other field for the shape.
   *
   *  Why scan: the string is the PUBLISHED PROPOSAL's identifier, and
   *  which connection projects it onto a given grid is a Builder
   *  decision — on a live project the acceptance's own
   *  REL_SOW_published proposal (field_2755) rendered EMPTY while the
   *  same string sat on a neighbouring field. Reading one hardcoded key
   *  silently produced a quote-less reference, which is exactly the bug
   *  this shape scan removes. A record with the string nowhere yields
   *  the left side alone (or nothing), never a guess. */
  function referenceOnRecord(rec, preferKey) {
    var direct = parseReference(txtOf(rec, preferKey));
    if (direct && direct.quote) return direct;
    for (var k in rec) {
      if (!/^field_\d+$/.test(k)) continue;
      var v = txtOf(rec, k);
      if (!v || v.indexOf('|') === -1) continue;
      var m = v.match(REF_FULL_RE);
      if (!m) continue;
      var p = parseReference(m[0]);
      if (p && p.quote) return p;
    }
    return direct;
  }
  /** Every reference an OMS order for this project could carry, built
   *  from the acceptances (which know the quote) and the SOWs (which do
   *  not), deduped on the full string. */
  function buildReferences(cfg) {
    var out = [], seen = {};
    function add(parsed, extra) {
      if (!parsed || seen[parsed.reference]) return;
      seen[parsed.reference] = true;
      var row = {
        reference: parsed.reference, sowRef: parsed.sowRef,
        projectNo: parsed.projectNo, sow: parsed.sow, quote: parsed.quote
      };
      for (var k in extra) row[k] = extra[k];
      out.push(row);
    }
    // Acceptances first — the published proposal's identifier IS the
    // full shape, "<SOW id> | <proposal no>", and it should sit on every
    // accepted acceptance.
    var acptSeen = {};
    var acptViews = [ACPT_VIEW, ACPT_VIEW_2];
    for (var v = 0; v < acptViews.length; v++) {
      var acpts = modelRecords(acptViews[v]);
      for (var a = 0; a < acpts.length; a++) {
        if (acptSeen[acpts[a].id]) continue;    // the two grids overlap
        acptSeen[acpts[a].id] = true;
        add(referenceOnRecord(acpts[a], ACPT_PROPOSAL),
            { acceptanceId: acpts[a].id, signed: /^yes$/i.test(txtOf(acpts[a], ACPT_SIGNED)) });
      }
    }
    // Then the SOWs. A SOW row may carry the full string too (its
    // proposal-basis connection), so scan before falling back to the SOW
    // id's left-side-only form.
    var sows = modelRecords(SOW_VIEW);
    for (var i = 0; i < sows.length; i++) {
      add(referenceOnRecord(sows[i], SOW_ID_FIELD), { sowRecordId: sows[i].id });
    }
    return out;
  }
  /** Everything the page already knows, handed to the scenario so it can
   *  match OMS orders without re-querying Knack. */
  /** Split what the user typed into distinct reference strings — commas,
   *  semicolons and newlines separate; whitespace is trimmed, never altered
   *  inside (ShipEdge matches order_reference exactly). */
  function splitExtraRefs(v) {
    var out = [], seen = {};
    String(v == null ? '' : v).split(/[,;\n]+/).forEach(function (t) {
      t = plain(t);
      if (!t || seen[t]) return;
      seen[t] = true;
      out.push(t);
    });
    return out;
  }
  function resyncPayload(cfg, extraRefs) {
    var list = shipments(cfg);
    var refs = buildReferences(cfg);
    var extras = Array.isArray(extraRefs) ? extraRefs : splitExtraRefs(extraRefs);
    // User-typed references ride in `references` too, as exact-lookup
    // candidates, flagged manual. One the page already built is not
    // repeated. A string that doesn't parse to our <project>-SW<sow> shape
    // still ships verbatim — it may be exactly what the order carries.
    for (var x = 0; x < extras.length; x++) {
      var dup = false;
      for (var r = 0; r < refs.length; r++) { if (refs[r].reference === extras[x]) { dup = true; break; } }
      if (dup) continue;
      // parseReference is lenient (any "a-b" splits); only credit the
      // parts when the tail is our SW<sow> token, else ship the string bare.
      var parsed = parseReference(extras[x]);
      if (parsed && !/^sw\d+$/i.test(parsed.sow)) parsed = null;
      refs.push({
        reference: extras[x],
        sowRef:    parsed ? parsed.sowRef : '',
        projectNo: parsed ? parsed.projectNo : '',
        sow:       parsed ? parsed.sow : '',
        quote:     parsed ? parsed.quote : '',
        manual:    true
      });
    }
    return {
      project_recordID: projectId(),
      source: 'deploy-page',
      requestedAt: new Date().toISOString(),
      // The one token every reference for this project shares — the
      // needle for a contains pass when an exact lookup can't be used.
      projectNo: refs.length ? refs[0].projectNo : '',
      // Exact-match candidates for ShipEdge's order_reference lookup
      // (page-built first, then any the user typed — `manual: true`).
      references: refs,
      // What the user typed into the drawer, verbatim — must match
      // ShipEdge's order_reference exactly (no contains lookup exists).
      extraReferences: extras,
      // True when NOT ONE reference carries a proposal number. Every
      // accepted acceptance should have one, so this means the published
      // proposal isn't linked (or isn't on these grids) — the scenario
      // can only fall back to the date-windowed contains pass, and
      // should say so rather than reporting a clean run.
      referencesMissingQuote: refs.length > 0 && !refs.some(function (r) { return !!r.quote; }),
      // An order ties to a project directly, or through an accepted
      // proposal — ship both sides of the match.
      sows: rowsOf(SOW_VIEW, function (r) {
        return { id: r.id, sowId: txtOf(r, SOW_ID_FIELD) };
      }),
      acceptances: rowsOf(ACPT_VIEW, function (r) {
        return {
          id: r.id,
          proposal: txtOf(r, ACPT_PROPOSAL),
          signed: /^yes$/i.test(txtOf(r, ACPT_SIGNED))
        };
      }),
      // What we already hold: the scenario diffs against this to decide
      // what is new, what changed, and what no longer resolves upstream.
      shipments: list.map(function (sh) {
        return {
          id: sh.id,
          orderNo: sh.orderNo,
          omsOrderId: sh.omsId,
          syncState: sh.syncState,
          lastSynced: sh.lastSynced ? sh.lastSynced.toISOString() : ''
        };
      })
    };
  }
  function webhookUrl() {
    var c = (window.SCW && SCW.CONFIG) || {};
    var u = c.MAKE_SHIPMENTS_RESYNC_WEBHOOK || '';
    return /^https?:\/\//i.test(u) && !/PLACEHOLDER/i.test(u) ? u : '';
  }
  /** One lenient POST — any 2xx without an explicit success:false counts,
   *  and so does a CORS-opaque status 0 (the webhook landed). Same rule
   *  regenerate-closeout-docs.js uses. */
  function postWebhook(url, payload, cb) {
    $.ajax({
      url: url, type: 'POST', contentType: 'application/json',
      data: JSON.stringify(payload), crossDomain: true, timeout: 120000
    }).done(function (resp) {
      var data = resp;
      if (typeof resp === 'string') { try { data = JSON.parse(resp); } catch (e) { data = null; } }
      cb(!data || data.success !== false);
    }).fail(function (xhr) {
      cb(!!(xhr && (xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300))));
    });
  }
  /** Refetch the shipments view and repaint. The reconcile job runs on
   *  Make's clock, so poll a few times rather than once. Project rollups
   *  recalculate lazily — this reads the shipment RECORDS, never a rollup. */
  function refetchAndRepaint(cfg, el) {
    var tries = [1500, 6000, 15000];
    for (var i = 0; i < tries.length; i++) {
      (function (delay) {
        setTimeout(function () {
          try {
            var v = Knack.views[cfg.view];
            if (v && v.model && typeof v.model.fetch === 'function') v.model.fetch();
          } catch (e) { /* best-effort */ }
          setTimeout(function () { repaint(el); }, 600);
        }, delay);
      })(tries[i]);
    }
  }
  function extraRefInput(el) {
    return el && el.querySelector ? el.querySelector('[data-scw-ships-ref]') : null;
  }
  function onResync(cfg, btn, el) {
    var url = webhookUrl();
    if (!url) {
      btn.classList.add('is-err');
      btn.textContent = 'Re-check not configured';
      setTimeout(function () { resetResync(btn); }, 5000);
      return;
    }
    var refInput = extraRefInput(el);
    var payload = resyncPayload(cfg, refInput ? refInput.value : '');
    if (!payload.project_recordID) {
      btn.classList.add('is-err');
      btn.textContent = 'No project id in the URL';
      setTimeout(function () { resetResync(btn); }, 5000);
      return;
    }
    btn.disabled = true;
    btn.classList.remove('is-err', 'is-done');
    btn.textContent = 'Re-checking…';
    if (window.SCW && SCW.debug) SCW.debug('[scw-ships] resync payload', payload);
    postWebhook(url, payload, function (ok) {
      btn.disabled = false;
      if (!ok) {
        btn.classList.add('is-err');
        btn.textContent = 'Re-check failed — retry';
        setTimeout(function () { resetResync(btn); }, 6000);
        return;
      }
      btn.classList.add('is-done');
      btn.textContent = 'Re-check requested';
      setTimeout(function () { resetResync(btn); }, 6000);
      refetchAndRepaint(cfg, el);
    });
  }
  function resetResync(btn) {
    btn.classList.remove('is-err', 'is-done');
    btn.disabled = false;
    btn.textContent = 'Re-check shipments';
  }

  // ── Drawer ────────────────────────────────────────────────────────
  function cardHtml(sh, stale, now, cfg) {
    var t = tone(sh.shipStatus || sh.orderStatus);
    var cls = 'scw-ships__card' +
              ((isMissing(sh) || isNoProject(sh) || isUnlinked(sh)) ? ' is-warnsync' : '');
    var chips = '';
    if (sh.shipStatus) chips += '<span class="scw-ships__chip scw-ships__chip--' + t + '">' + esc(sh.shipStatus) + '</span>';
    else if (sh.orderStatus) chips += '<span class="scw-ships__chip scw-ships__chip--' + tone(sh.orderStatus) + '">' + esc(sh.orderStatus) + '</span>';
    // Sync state: "Missing in OMS" is a real warning — surface it (rule 4).
    if (isMissing(sh)) chips += '<span class="scw-ships__chip scw-ships__chip--warn" title="The OMS order this record mirrors no longer resolves — deleted or renumbered upstream.">Missing in OMS</span>';
    else if (isNoProject(sh) || isUnlinked(sh)) chips += '<span class="scw-ships__chip scw-ships__chip--wait">' + esc(sh.syncState) + '</span>';

    // Lead with the last thing we actually know. There is no arrival
    // date to lead with — see the header.
    var when;
    if (isDivided(sh)) {
      when = 'Divided in ShipEdge &mdash; its parts go out as orders of their own';
    } else if (isPickup(sh)) {
      when = sh.shipDate ? 'Picked up <b>' + esc(fmtDay(sh.shipDate)) + '</b>' : 'Customer pickup';
    } else if (sh.shipDate) {
      when = 'Shipped <b>' + esc(fmtDay(sh.shipDate)) + '</b>' +
        (stale ? ' <span class="is-stale">(as of the last sync)</span>' : '');
    } else if (sh.shipped) {
      when = 'Shipped';
    } else {
      when = 'Not shipped yet';
    }

    // THE TWO ACTIONS. A PM on this card wants the carrier's tracking
    // page and the order in ShipEdge — everything else is reference. Both
    // are full-size buttons on the card, never buried in the disclosure,
    // and both open in a new tab so the deploy page is not lost.
    var actions = '';
    // One button per tracking number, carrier read off the number itself
    // where its shape is unambiguous (trackingOf).
    var tracks = trackingOf(sh);
    for (var tk = 0; tk < tracks.length; tk++) {
      var tr = tracks[tk];
      var trackLabel = (tr.name ? esc(tr.name) + ' ' : '') +
        '<span class="scw-ships__num">' + esc(tr.num) + '</span>';
      actions += tr.url
        // A carrier we know how to link to.
        ? '<a class="scw-ships__btn scw-ships__btn--track" href="' + esc(tr.url) + '" ' +
            'target="_blank" rel="noopener" title="' + esc(tr.note || 'Track this shipment with the carrier') + '"' +
            (tr.note ? ' data-scw-ships-carrier-fixed="1"' : '') + '>' +
            'Track · ' + trackLabel + '<span class="scw-ships__ext">↗</span></a>'
        // No URL (an unrecognised carrier): still show the number, big
        // enough to read and select, rather than hiding it.
        : '<span class="scw-ships__btn scw-ships__btn--num" title="No tracking link for this carrier — the number is here to copy">' +
            trackLabel + '</span>';
    }
    if (sh.omsUrl && !(cfg && cfg.sub)) {
      actions += '<a class="scw-ships__btn scw-ships__btn--oms" href="' + esc(sh.omsUrl) + '" ' +
        'target="_blank" rel="noopener" title="Open this order in ShipEdge">' +
        'Open in ShipEdge<span class="scw-ships__ext">↗</span></a>';
    }

    // Reference only, and only what is NOT already on the card. The order
    // number is the card's title, the status is the chip beside it, and a
    // sync problem is its own chip — repeating any of them is noise.
    // Source and sync state are our plumbing, not a PM's business; the
    // acceptance is implied by the project whose page this is. The OMS
    // link is one of the two buttons above, so it is not repeated either.
    var rows = '';
    function row(label, value) { if (value) rows += '<dt>' + esc(label) + '</dt><dd>' + value + '</dd>'; }
    row('Order date', esc(fmtDay(sh.orderDate)));
    row('Ship to', esc(sh.shipToName));
    row('Address', esc(sh.address));
    row('Last synced', sh.lastSynced ? esc(ago(sh.lastSynced, now)) : '<span class="is-stale">never</span>');

    // What is in the box — the blob's whole point, so it opens on its own
    // disclosure above the reference data rather than inside it.
    var contents = '';
    if (sh.contents && sh.contents.length) {
      var units = 0, li = '';
      for (var c = 0; c < sh.contents.length; c++) {
        var it = sh.contents[c];
        units += it.qty;
        var parts = splitName(it.name);
        var codes = [];
        if (parts.model) codes.push(esc(parts.model));
        // An order line with no description falls back to its SKU for the
        // name; do not then print the same code again beside it.
        if (it.sku && it.sku !== parts.model && it.sku !== parts.title) codes.push(esc(it.sku));
        // ONE LINE PER PRODUCT. The fitment list is the bulk of the string
        // and the least of what a PM is looking for, so it lives on the
        // row's tooltip with the untouched original name rather than
        // costing thirty rows a line each.
        li += '<li class="scw-ships__item" title="' + esc(it.name) + '">' +
          '<span class="scw-ships__item-qty">' + esc(it.qty) + '<i>&times;</i></span>' +
          '<span class="scw-ships__item-name">' + esc(parts.title) + '</span>' +
          (codes.length ? '<span class="scw-ships__item-sku">' + codes.join(' &middot; ') + '</span>' : '') +
          (it.serials.length ? '<span class="scw-ships__item-serials">' +
            (it.serials.length === 1 ? 'Serial ' : 'Serials ') + esc(it.serials.join(', ')) + '</span>' : '') +
          '</li>';
      }
      contents = '<details class="scw-ships__more scw-ships__more--items"><summary>' +
        'What&rsquo;s in this shipment · ' + sh.contents.length +
        (sh.contents.length === 1 ? ' product' : ' products') +
        (units !== sh.contents.length ? ' · ' + units + ' units' : '') +
        '</summary><ul class="scw-ships__items">' + li + '</ul></details>';
    } else {
      // Never render nothing here. An empty contents block reads as a
      // broken feature, and the two reasons it can be empty have
      // completely different fixes — say which one this is.
      contents = '<div class="scw-ships__nocontents">' + (sh.hasBlobField
        ? (resyncEnabled(cfg)
            ? 'Contents not captured yet &mdash; resync to pull this order\u2019s items from the OMS.'
            : 'Contents not captured yet &mdash; the next OMS sync fills this in.')
        : 'Contents are not on this view yet &mdash; add the items-JSON field as a column on the shipments source view.') +
        '</div>';
    }

    return '<div class="' + cls + '">' +
      '<div class="scw-ships__head">' +
        '<span class="scw-ships__order">' + esc(sh.orderNo || sh.omsId || 'Shipment') + '</span>' + chips +
      '</div>' +
      '<div class="scw-ships__when">' + when + '</div>' +
      (actions ? '<div class="scw-ships__actions">' + actions + '</div>' : '') +
      contents +
      (rows ? '<details class="scw-ships__more"><summary>Order details</summary>' +
                '<dl class="scw-ships__dl">' + rows + '</dl></details>' : '') +
    '</div>';
  }

  function paint(el, cfg) {
    // A repaint (view render, post-resync refetch) rebuilds the HTML — carry
    // the user's typed reference across so it isn't wiped mid-thought.
    var prevRef = extraRefInput(el);
    var keepRef = prevRef ? prevRef.value : '';
    var all = shipments(cfg), now = Date.now();
    // Divided parents fold away (still openable) and count nowhere.
    var list = all.filter(function (sh) { return !isDivided(sh); });
    var divided = all.filter(isDivided);
    var s = summarize(list, now);
    // A sync warning first, then what hasn't gone out, then the most
    // recently shipped.
    list.sort(function (a, b) {
      var aw = (isMissing(a) || isNoProject(a) || isUnlinked(a)) ? 0 : 1;
      var bw = (isMissing(b) || isNoProject(b) || isUnlinked(b)) ? 0 : 1;
      if (aw !== bw) return aw - bw;
      if (a.shipped !== b.shipped) return a.shipped ? 1 : -1;
      var ad = a.shipDate ? a.shipDate.getTime() : 0, bd = b.shipDate ? b.shipDate.getTime() : 0;
      if (ad !== bd) return bd - ad;
      return String(a.orderNo).localeCompare(String(b.orderNo), undefined, { numeric: true });
    });
    // Fresh: the most recent sync. Stale: the OLDEST, because that is the
    // record making the set untrustworthy.
    var fresh = !s.total
      ? 'No shipments on this project yet'
      : (!s.newest
          ? 'Never synced'
          : (s.stale
              ? 'Oldest sync <b>' + esc(s.staleText) + '</b> · newest ' + esc(s.syncedText) +
                (s.neverSynced ? ' · ' + s.neverSynced + ' never synced' : '')
              : 'Last synced <b>' + esc(s.syncedText) + '</b>' +
                (s.neverSynced ? ' · ' + s.neverSynced + ' never synced' : '')));
    // The re-pull controls render only for a login resyncEnabled(cfg) admits
    // — the drawer is otherwise a read-only mirror of what the OMS sync last
    // wrote.
    var canResync = resyncEnabled(cfg);
    var controls = canResync
      ? '<label class="scw-ships__reflabel">' +
          '<span class="scw-ships__reftitle">Also search a reference</span>' +
          '<input type="text" class="scw-ships__ref" data-scw-ships-ref="1" autocomplete="off" spellcheck="false" ' +
            'placeholder="e.g. 62489857827-SW1234 | Q5678" value="' + esc(keepRef) + '">' +
        '</label>' +
        '<button type="button" class="scw-ships__resync" data-scw-ships-resync="1">Re-check shipments</button>' +
        '<div class="scw-ships__refnote">Optional. The reference must match the ShipEdge order reference ' +
          '<b>exactly</b> — same characters, spacing and punctuation. ShipEdge has no partial match. ' +
          'Separate several with commas.</div>'
      : '';
    var html =
      '<div class="scw-ships__bar">' +
        '<span class="scw-ships__freshness' + (s.stale ? ' is-stale' : '') + '">' + fresh + '</span>' +
        '<span class="scw-ships__spring"></span>' +
        controls +
      '</div>';
    if (s.stale && s.total) {
      html += '<div class="scw-ships__stalebanner">These figures come from the last sync, not from the OMS right now. ' +
        'Treat the statuses below as last known' +
        (canResync ? ', and re-check before you rely on them.' : '.') + '</div>';
    }
    // The divided parents, folded. Opening it shows each as an ordinary card.
    var dividedHtml = '';
    if (divided.length) {
      var dcards = '';
      for (var d = 0; d < divided.length; d++) dcards += cardHtml(divided[d], s.stale, now, cfg);
      dividedHtml = '<details class="scw-ships__more scw-ships__divided" data-scw-ships-divided="1"><summary>' +
        divided.length + (divided.length === 1 ? ' divided order' : ' divided orders') +
        ' &mdash; not counted above</summary>' +
        '<div class="scw-ships__divided-note">ShipEdge split ' + (divided.length === 1 ? 'this order' : 'these orders') +
        ' into smaller ones (order numbers ending _1, _2 &hellip;). The parts are the shipments; ' +
        (divided.length === 1 ? 'this parent order' : 'a parent order') + ' never ships on its own.</div>' +
        '<div class="scw-ships__list">' + dcards + '</div></details>';
    }
    if (!s.total) {
      html += '<div class="scw-ships__empty">' + (divided.length
        ? 'No shipments yet: the order was divided in ShipEdge and none of its parts is on this project yet.'
        : 'Nothing has been ordered for this project yet, or an order exists in the OMS ' +
          'that nobody has attributed to this project.') +
        (canResync ? ' Re-check shipments pulls the latest from the OMS.' : '') + '</div>' + dividedHtml;
    } else {
      html += '<div class="scw-ships__counts">' +
        '<span><b>' + s.total + '</b>' + (s.total === 1 ? 'shipment' : 'shipments') + '</span>' +
        '<span><b>' + s.shipped + '</b>shipped</span>' +
        '<span><b>' + s.waiting + '</b>not shipped</span>' +
        (s.missing ? '<span class="scw-ships__count--warn"><b>' + s.missing + '</b>missing in OMS</span>' : '') +
      '</div>';
      var cards = '';
      for (var i = 0; i < list.length; i++) cards += cardHtml(list[i], s.stale, now, cfg);
      html += '<div class="scw-ships__list">' + cards + '</div>' + dividedHtml;
      html += '<div class="scw-ships__note">Delivery is not tracked yet: the OMS stops at "shipped", so ' +
        'there is no arrival date here. Use the tracking link for where a parcel actually is.</div>';
      html += '<div class="scw-ships__note">Order facts come from the OMS and are read-only here — ' +
        'a change typed in Knack is overwritten by the next sync.' +
        // The unlinked-shipments queue is an ops page; a sub cannot reach it.
        (cfg.sub ? '' : ' Attribution (which project an order belongs to) lives on the unlinked-shipments queue.') +
        '</div>';
    }
    el.innerHTML = html;
  }
  function repaint(el) {
    var cfg = activeScene();
    if (!cfg || !el || !el.parentNode) return;
    paint(el, cfg);
  }
  function render(cfg) {
    var el = document.createElement('div');
    el.className = 'scw-ships';
    paint(el, cfg);
    el.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-scw-ships-resync]');
      if (!b) return;
      e.preventDefault();
      onResync(cfg, b, el);
    });
    el.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var inp = e.target.closest && e.target.closest('[data-scw-ships-ref]');
      if (!inp) return;
      e.preventDefault();
      var b = el.querySelector('[data-scw-ships-resync]');
      if (b && !b.disabled) onResync(cfg, b, el);
    });
    return el;
  }
  function open() {
    var cfg = activeScene();
    if (!cfg) return false;
    var api = window.SCW && SCW.deployNav;
    if (!api || typeof api.openPanel !== 'function') return false;
    injectStyles();
    // One tray at a time: drop anything an earlier open left behind.
    var stale = document.querySelectorAll('.scw-ships');
    for (var i = 0; i < stale.length; i++) if (stale[i].parentNode) stale[i].parentNode.removeChild(stale[i]);
    return api.openPanel({
      eyebrow: '3 · Installation',
      title: 'Shipments',
      sub: 'Orders mirrored from the OMS — how many, and what has gone out',
      el: render(cfg)
    });
  }

  // ── Lifecycle ─────────────────────────────────────────────────────
  // Styles at load so the tile line never paints unstyled (same rule the
  // rest of the deploy page follows).
  injectStyles();
  var _timer = null;
  function schedule(delay) {
    if (_timer) clearTimeout(_timer);
    _timer = setTimeout(function () {
      _timer = null;
      if (!activeScene()) return;
      injectStyles();
      // The tile's line is built by deploy-page-nav (it owns the tile's
      // innerHTML diff) — nudge it to re-read us when the model changes.
      var open = document.querySelector('.scw-ships');
      if (open) repaint(open);
    }, delay == null ? 200 : delay);
  }
  for (var s = 0; s < SCENES.length; s++) {
    $(document).on('knack-scene-render.' + SCENES[s].sceneId + EVENT_NS, function () { schedule(300); });
    $(document).on('knack-view-render.' + SCENES[s].view + EVENT_NS, function () { schedule(200); });
  }

  window.SCW = window.SCW || {};
  window.SCW.shipments = {
    open: open,
    tileLine: tileLine,
    /** Test seams / other modules. */
    shipments: function () { var c = activeScene(); return c ? shipments(c) : []; },
    summarize: summarize,
    resyncPayload: function (extraRefs) { var c = activeScene(); return c ? resyncPayload(c, extraRefs) : null; },
    resyncEnabled: function () { return resyncEnabled(activeScene()); },
    setResyncEnabled: function (on) { RESYNC_FORCE = (on === null || on === undefined) ? null : !!on; },
    splitExtraRefs: splitExtraRefs,
    parseReference: parseReference,
    fields: function () { var c = activeScene(); return c ? fields(c) : {}; },
    tone: tone,
    carrierByNumber: carrierByNumber,
    carrierByName: carrierByName,
    trackingOf: trackingOf,
    isDivided: isDivided
  };
})();
/*** END SHIPMENTS ***********************************************************/
