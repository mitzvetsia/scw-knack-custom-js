/*** CHANGE ORDER CARDS (deploy dashboards) ********************************
 *
 * Replaces the raw Change Orders grid on the deployment dashboards with a
 * card strip consistent with the rest of the deploy UI (acceptance-card /
 * other-files-gallery family): one card per CO — friendly name + CO number,
 * a status pill colored per CO lifecycle stage, expiration date (amber when
 * past), proposal basis when present, and an Open button that follows the
 * grid's own edit link.
 *
 * Detection is by COLUMNS, not view id: any kn-table whose header carries
 * BOTH field_2953 (CO status) and field_2122 (CALC_sow id) is a CO grid —
 * field keys are object-level, so this covers the sub dashboard grid
 * (view_4123, scene_1353), the ops analogue, and any future CO list with no
 * config change. The native table + records nav are hidden (DOM kept — the
 * deploy nav counts rows off it); cards rebuild from the rows on every
 * render, so inline updates and refetches stay correct.
 ***************************************************************************/
(function () {
  'use strict';

  var STYLE_ID = 'scw-co-cards-css';
  var ON_CLS   = 'scw-co-cards-on';
  // "Waiting on your pricing" bar (sub deployment dashboard, scene_1353).
  // A CO in Pending Sub Pricing is blocked ON THE SUB, and since the
  // redesign the CO list is a drawer row — a sub can open the dashboard for
  // days and never see it. Ops needs none of this: co-stage-strip already
  // says where the CO stands there.
  var SUB_SCENE  = 'scene_1353';
  var PENDING_RE = /sub pricing|sub for pricing/i;   // "With Sub for Pricing" (old "Pending Sub Pricing") — co-sub-lock's own rule
  var ALERT_ID   = 'scw-co-alert';
  // "Open change orders" banner (ops deploy page, scene_1311 — 2026-12-29,
  // Haverstraw: COs sat in Ops Review / Issued for months and nobody saw
  // them, and an unapproved CO read as permission to do the work). Every CO
  // that is not Approved and not closed is listed above the stage tiles with
  // its status, whose move it is and how long it has been open; past
  // LIMBO_DAYS the row (and the banner) turn amber.
  var OPS_SCENE  = 'scene_1311';
  var LIMBO_ID   = 'scw-co-limbo';
  var LIMBO_DAYS = 7;

  // CO (SOW-object) field keys — same on every CO grid. Every entry is
  // fail-open: a card element renders only when the grid actually carries
  // the column, so add the field as a (hidden-ok) column in Builder to
  // light it up on that view.
  var F = {
    number: 'field_2122',   // CALC_sow id ("60236777605-SW1638CO")
    status: 'field_2953',   // FLAG_change order status
    basis:  'field_2942',   // REL_proposal basis (connection)
    exp:    'field_2135',   // INPUT_expiration date
    name:   'field_2126',   // INPUT: sow friendly name
    notes:  'field_2198',   // INTERNAL notes (the CO header card's "Internal notes")
    closeReason: 'field_3331', // INPUT_co close reason "<Withdrawn|Rejected by SCW|Declined by client>: <note>" (13.07)
    contract: 'field_1843', // esignatures.com contract id (uuid)
    // ── Acceptance flags (2026-10-01) — live on the ACCEPTANCE object and
    // reach a CO grid as THROUGH-connection columns, whose <td> class is
    // the compound "field_<conn>-field_3309"; cellAny() matches either
    // shape. Fail-open like everything else here.
    noSig:   'field_3309',   // FLAG_approved without signature (Yes/No)
    notBill: 'field_3310',   // FLAG_not billable (Yes/No)
    reason:  'field_3311',   // INPUT_approved not billable reason
    signed:  'field_2766',   // FLAG_agreement signed (Yes/No) — same shape, drives the drift tag
    // ── Net total ──
    // Preferred: ONE stored grand-total column (equation on the SOW object
    // = equipment rollup + installation rollup). CO lines carry signed
    // money (removes are negative), so the stored rollups sum to the CO's
    // NET by themselves. No such field key is known to the bundle yet —
    // fill it in when it exists in Builder.
    netTotal:   '',           // TBD — single grand-total column (wins when set)
    // Fallback pair: net = equipTotal + installTotal when BOTH columns are
    // on the grid. field_2161 is the known Installation Total rollup; the
    // equipment-total rollup's key is TBD.
    equipTotal:   '',         // TBD — SOW equipment total rollup
    installTotal: 'field_2161' // SOW Installation Total rollup
  };

  // eSignatures contract page — the id in field_1843 appended verbatim.
  // Renders only when the grid carries the column AND the cell has a
  // value, so a view without the column (e.g. the sub dashboard) simply
  // never shows the link.
  var ESIGN_URL_PREFIX = 'https://esignatures.com/contracts/';

  // ── Acceptance cross-check (2026-10-29) ───────────────────────────────
  // The CO status (field_2953) is the LAST write of Make 13.06b, the apply
  // scenario, while the acceptance's "agreement signed" flag is one of its
  // first — a run that dies in between leaves the acceptance saying signed
  // and the CO saying Issued, and this drawer disagreeing with Agreements &
  // Invoices. From Issued onward the acceptance is the truth
  // (docs/change-orders.md), so a card whose status has not reached
  // Accepted looks for its acceptance — the CO grid's own through-connection
  // columns first, then the acceptance grids on the page (the ones
  // acceptance-card.js reads; their tables stay in the DOM under its card),
  // matched by the SW####CO token in the proposal identifier — and wears an
  // amber "status not updated" tag when that acceptance is signed or
  // approved. The pill keeps the STORED status: the tag says the status is
  // stale, it never claims the apply ran.
  var ACC_VIEWS = ['view_3914', 'view_4066'];   // ops / sub deploy acceptance grids
  var ACC_F = { proposal: 'field_2755', signed: 'field_2766', noSig: 'field_3309', notBill: 'field_3310' };
  function isSettled(st) { return SCW.coStatus.isSettled(st); }   // statuses the check leaves alone

  // Status pill palette — one entry per CO Status option (docs/change-orders).
  // Unknown/blank statuses fall back to the Draft slate.
  // Keyed by SCW.coStatus key (old and new stored names both resolve).
  var STATUS_COLORS = {
    'draft':     { bg: '#f1f5f9', bd: '#e2e8f0', fg: '#475569' },
    'pricing':   { bg: '#fffbeb', bd: '#fde68a', fg: '#b45309' },
    'review':    { bg: '#eef2ff', bd: '#c7d2fe', fg: '#4338ca' },
    'sent':      { bg: '#f0f9ff', bd: '#bae6fd', fg: '#0369a1' },
    'approved':  { bg: '#f0fdf4', bd: '#bbf7d0', fg: '#166534' },
    'declined':  { bg: '#fff1f2', bd: '#fecdd3', fg: '#be123c' },
    'rejected':  { bg: '#fff1f2', bd: '#fecdd3', fg: '#be123c' },
    'withdrawn': { bg: '#f3f4f6', bd: '#e5e7eb', fg: '#6b7280' }
  };
  function statusColors(status) {
    return STATUS_COLORS[SCW.coStatus.key(status)] || STATUS_COLORS['draft'];
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function cellText(tr, fieldKey) {
    var td = tr.querySelector('td.' + fieldKey);
    if (!td) return '';
    return String(td.textContent || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  }
  // cellText, but also matching a through-connection column (class
  // "field_<conn>-field_XXXX") — how fields of a connected record show up.
  function cellAny(tr, fieldKey) {
    var td = tr.querySelector('td.' + fieldKey) || tr.querySelector('td[class*="' + fieldKey + '"]');
    if (!td) return '';
    return String(td.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function isYes(v) { return /^(yes|true)$/i.test(String(v || '').trim()); }
  /** Money cell → number, or null when the column is absent / blank /
   *  unparsable. Handles "$1,234.56", "-$550", "−$550.00", "($550)". */
  function cellMoney(tr, fieldKey) {
    if (!fieldKey) return null;
    var td = tr.querySelector('td.' + fieldKey);
    if (!td) return null;
    var t = String(td.textContent || '').replace(/ /g, ' ').trim();
    if (!t) return null;
    var neg = /^[-−(]/.test(t) || t.indexOf('-$') !== -1 || t.indexOf('−$') !== -1;
    var n = parseFloat(t.replace(/[^0-9.]/g, ''));
    if (!isFinite(n)) return null;
    return neg ? -n : n;
  }
  function fmtMoney(v) {
    return (v < 0 ? '−' : '') + '$' + Math.abs(v)
      .toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  /** MM/DD/YYYY → true when strictly before today (local). */
  function isPastDate(s) {
    var m = String(s || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) return false;
    var d = new Date(+m[3], +m[1] - 1, +m[2]);
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    return d < today;
  }

  /** "63222296454-SW1855CO" / "63222296454-SW1855CO | 20261014-12069" →
   *  "SW1855CO"; '' when the text names no change order. */
  function coToken(s) {
    var m = String(s == null ? '' : s).match(/\bSW\s*-?\s*(\d+)\s*CO\b/i);
    return m ? 'SW' + m[1] + 'CO' : '';
  }
  /** The acceptance on this page for the CO with `token`, off the
   *  acceptance grids: { signed, noSig, notBill } or null when none lists
   *  one. An accepted row wins over an unsigned one (a re-issued CO leaves
   *  its earlier, unsigned acceptance behind). */
  function acceptanceFor(token) {
    if (!token) return null;
    var found = null;
    for (var v = 0; v < ACC_VIEWS.length; v++) {
      var viewEl = document.getElementById(ACC_VIEWS[v]);
      if (!viewEl || !viewEl.querySelector('thead th.' + ACC_F.proposal)) continue;
      var rows = viewEl.querySelectorAll('tbody tr[id]');
      for (var r = 0; r < rows.length; r++) {
        if (coToken(cellText(rows[r], ACC_F.proposal)) !== token) continue;
        var rec = { signed:  isYes(cellText(rows[r], ACC_F.signed)),
                    noSig:   isYes(cellText(rows[r], ACC_F.noSig)),
                    notBill: isYes(cellText(rows[r], ACC_F.notBill)) };
        if (rec.signed || rec.noSig || rec.notBill) return rec;
        found = rec;
      }
    }
    return found;
  }
  /** { signed, approved } when an acceptance says this CO was accepted
   *  while its status has not reached Accepted; null otherwise. */
  function acceptanceDrift(tr, status, number) {
    if (isSettled(status)) return null;
    var signed   = isYes(cellAny(tr, F.signed));
    var approved = isYes(cellAny(tr, F.noSig)) || isYes(cellAny(tr, F.notBill));
    if (!signed && !approved) {
      var acc = acceptanceFor(coToken(number));
      if (acc) { signed = acc.signed; approved = acc.noSig || acc.notBill; }
    }
    return (signed || approved) ? { signed: signed, approved: approved } : null;
  }
  // The sub's dashboard never names Make — the sub cannot act on it.
  function driftTitle(d) {
    var what = d.signed ? 'The client signed the agreement' : 'SCW approved the acceptance';
    if (document.getElementById('kn-' + SUB_SCENE)) {
      return what + ' \u2014 SCW is finalizing this change order.';
    }
    return what + ', but the CO status was never updated: Make\u2019s apply scenario (13.06b) ' +
      'did not finish. Check its run for this CO, confirm the install records and the invoice ' +
      'landed, then set the status to Accepted.';
  }

  function injectCss() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      // Full cutover inside a transformed view: cards replace the table.
      // The view-header (raw title + `_hsv=` keyword description) is hidden
      // too, so nothing leaks in the instant before ktl-accordion wraps the
      // view (its own chrome carries the section title).
      '.' + ON_CLS + ' .kn-table-wrapper,',
      '.' + ON_CLS + ' .view-header,',
      '.' + ON_CLS + ' .kn-records-nav { display: none !important; }',

      /* The pricing bar — loud on purpose: it is the only BLOCKING thing on
         the sub's page, and it has to beat a drawer row for attention. */
      '#' + ALERT_ID + ' {',
      '  margin: 10px 0 14px; padding: 14px 18px;',
      '  background: #fffbeb; border: 2px solid #f59e0b; border-left-width: 6px;',
      '  border-radius: 12px; box-shadow: 0 1px 3px rgba(180,83,9,.15);',
      '  font: 13px/1.45 system-ui, -apple-system, sans-serif; color: #7c2d12;',
      '}',
      '.scw-co-alert__head { display: flex; align-items: center; gap: 9px; }',
      '.scw-co-alert__head svg { flex: none; color: #b45309; }',
      '.scw-co-alert__title { font: 700 16px/1.25 system-ui, sans-serif; color: #92400e; }',
      '.scw-co-alert__body { margin: 3px 0 0 27px; color: #9a3412; }',
      '.scw-co-alert__rows { margin: 11px 0 0 27px; display: flex; flex-direction: column; gap: 7px; }',
      '.scw-co-alert__row {',
      '  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;',
      '  background: #fff; border: 1px solid #fde68a; border-radius: 9px;',
      '  padding: 9px 11px 9px 13px;',
      '}',
      '.scw-co-alert__id { flex: 1 1 auto; min-width: 0; }',
      '.scw-co-alert__name { display: block; font-weight: 700; color: #0f172a; }',
      '.scw-co-alert__num {',
      '  display: block; color: #92400e;',
      '  font: 500 11.5px/1.5 ui-monospace, Menlo, Consolas, monospace;',
      '}',
      '.scw-co-alert__btn {',
      '  flex: none; background: #b45309; color: #fff !important; border-radius: 7px;',
      '  padding: 8px 15px; text-decoration: none !important; white-space: nowrap;',
      '  font: 700 12.5px/1 system-ui, sans-serif;',
      '}',
      '.scw-co-alert__btn:hover { background: #92400e; }',

      /* Open change orders (ops). Calm slate while everything is fresh,
         amber once one has sat past LIMBO_DAYS. */
      '#' + LIMBO_ID + ' {',
      '  margin: 10px 0 14px; padding: 13px 17px;',
      '  background: #f8fafc; border: 1px solid #cbd5e1; border-left: 5px solid #64748b;',
      '  border-radius: 12px; font: 13px/1.45 system-ui, -apple-system, sans-serif; color: #334155;',
      '}',
      '#' + LIMBO_ID + '.is-stale, #' + LIMBO_ID + '.is-sub { background: #fffbeb; border-color: #fcd34d; border-left-color: #d97706; color: #7c2d12; }',
      '.scw-co-limbo__head { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }',
      '.scw-co-limbo__head svg { flex: none; color: #64748b; }',
      '#' + LIMBO_ID + '.is-stale .scw-co-limbo__head svg, #' + LIMBO_ID + '.is-sub .scw-co-limbo__head svg { color: #b45309; }',
      '.scw-co-limbo__title { font: 700 15.5px/1.25 system-ui, sans-serif; color: #0f172a; }',
      '#' + LIMBO_ID + '.is-stale .scw-co-limbo__title, #' + LIMBO_ID + '.is-sub .scw-co-limbo__title { color: #92400e; }',
      '.scw-co-limbo__stale { font: 700 12px/1.3 system-ui, sans-serif; color: #b45309; }',
      '.scw-co-limbo__body { margin: 3px 0 0 27px; }',
      '.scw-co-limbo__rows { margin: 10px 0 0 27px; display: flex; flex-direction: column; gap: 6px; }',
      '.scw-co-limbo__row {',
      '  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;',
      '  background: #fff; border: 1px solid #e2e8f0; border-radius: 9px; padding: 8px 11px 8px 13px;',
      '}',
      '.scw-co-limbo__row.is-stale { border-color: #fcd34d; }',
      '.scw-co-limbo__id { flex: 1 1 220px; min-width: 0; }',
      '.scw-co-limbo__name { display: block; font-weight: 700; color: #0f172a; overflow-wrap: anywhere; }',
      '.scw-co-limbo__num { display: block; color: #64748b; font: 500 11.5px/1.5 ui-monospace, Menlo, Consolas, monospace; }',
      '.scw-co-limbo__pill {',
      '  flex: none; display: inline-flex; align-items: center; padding: 2px 10px;',
      '  border-radius: 999px; border: 1px solid; white-space: nowrap;',
      '  font: 700 11px/1.6 system-ui, sans-serif;',
      '}',
      '.scw-co-limbo__court { flex: 0 1 auto; color: #475569; white-space: nowrap; }',
      '.scw-co-limbo__court b { color: #0f172a; }',
      '.scw-co-limbo__age { flex: none; color: #64748b; white-space: nowrap; font-variant-numeric: tabular-nums; }',
      '.scw-co-limbo__row.is-stale .scw-co-limbo__age { color: #b45309; font-weight: 700; }',
      '.scw-co-limbo__drift { color: #b45309; font-weight: 700; }',
      '.scw-co-limbo__btn {',
      '  flex: none; background: #0f4c75; color: #fff !important; border-radius: 7px;',
      '  padding: 7px 14px; text-decoration: none !important; white-space: nowrap;',
      '  font: 600 12px/1 system-ui, sans-serif;',
      '}',
      '.scw-co-limbo__btn:hover { background: #0d3f61; }',

      '.scw-co-cards { display: flex; flex-direction: column; gap: 8px; }',
      '.scw-co-card {',
      '  display: flex; align-items: center; gap: 14px; flex-wrap: wrap;',
      '  background: #fff; border: 1px solid #e2e8f0; border-radius: 10px;',
      '  padding: 11px 14px;',
      '  box-shadow: inset 3px 0 0 var(--scw-co-accent, #94a3b8);',
      '}',
      '.scw-co-card__main { flex: 1 1 220px; min-width: 0; }',
      '.scw-co-card__name {',
      '  font: 700 14px/1.3 system-ui, -apple-system, sans-serif; color: #0f172a;',
      '  overflow-wrap: anywhere;',
      '}',
      '.scw-co-card__num {',
      '  font: 500 11px/1.4 system-ui, sans-serif; color: #94a3b8;',
      '  letter-spacing: .02em; margin-top: 1px;',
      '}',
      '.scw-co-card__notes {',
      '  font: 400 12px/1.45 system-ui, sans-serif; color: #64748b;',
      '  margin-top: 3px; overflow: hidden; display: -webkit-box;',
      '  -webkit-line-clamp: 2; -webkit-box-orient: vertical;',
      '}',
      // field_2198 is INTERNAL — say so where the text prints.
      '.scw-co-card__notes-lbl {',
      '  font: 700 9.5px/1 system-ui, sans-serif; letter-spacing: .08em;',
      '  text-transform: uppercase; color: #94a3b8; margin-right: 6px;',
      '}',
      '.scw-co-card__net {',
      '  display: flex; flex-direction: column; align-items: flex-end;',
      '  flex: 0 0 auto; min-width: 86px;',
      '}',
      '.scw-co-card__net-lbl {',
      '  font: 700 9.5px/1.2 system-ui, sans-serif; letter-spacing: .06em;',
      '  text-transform: uppercase; color: #94a3b8;',
      '}',
      '.scw-co-card__net-val {',
      '  font: 700 14px/1.3 system-ui, sans-serif; color: #0f172a;',
      '  font-variant-numeric: tabular-nums;',
      '}',
      '.scw-co-card__net-val--neg { color: #be123c; }',
      '.scw-co-card__meta {',
      '  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;',
      '  flex: 0 1 auto;',
      '}',
      '.scw-co-card__pill {',
      '  display: inline-flex; align-items: center; padding: 2px 10px;',
      '  border-radius: 999px; border: 1px solid;',
      '  font: 700 11px/1.6 system-ui, sans-serif; letter-spacing: .02em;',
      '  white-space: nowrap;',
      '}',
      '.scw-co-card__exp {',
      '  font: 500 12px/1.4 system-ui, sans-serif; color: #64748b; white-space: nowrap;',
      '}',
      '.scw-co-card__exp--past { color: #b45309; font-weight: 700; }',
      '.scw-co-card__basis {',
      '  font: 500 12px/1.4 system-ui, sans-serif; color: #64748b; white-space: nowrap;',
      '}',
      '.scw-co-card__basis-tag {',
      '  display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;',
      '  font: 600 11.5px/1.4 system-ui, sans-serif; color: #475569;',
      '}',
      '.scw-co-card__basis-tag:before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: #94a3b8; }',
      '.scw-co-card__basis-tag--nosig { color: #92400e; }',
      '.scw-co-card__basis-tag--nosig:before { background: #d97706; }',
      '.scw-co-card__basis-tag--drift { color: #b45309; font-weight: 700; }',
      '.scw-co-card__basis-tag--drift:before { background: #d97706; }',
      '.scw-co-card__go { margin-top: 4px; font: 700 11px/1.35 system-ui, -apple-system, sans-serif;',
      '  letter-spacing: .02em; }',
      '.scw-co-card__go--no { color: #be123c; }',
      '.scw-co-card__go--yes { color: #166534; }',
      '.scw-co-card__go--closed { color: #6b7280; }',
      '.scw-co-card__go-why { font-weight: 400; letter-spacing: 0; }',
      '.scw-co-card__reason {',
      '  margin-top: 2px; font: 400 12px/1.4 system-ui, sans-serif; color: #475569;',
      '  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%;',
      '}',
      '.scw-co-card__reason-lbl {',
      '  font: 700 10px/1 system-ui, sans-serif; letter-spacing: .08em; text-transform: uppercase;',
      '  color: #94a3b8; margin-right: 6px;',
      '}',
      '.scw-co-card__open {',
      '  display: inline-flex; align-items: center; gap: 6px;',
      '  padding: 6px 14px; border-radius: 7px; white-space: nowrap;',
      '  background: #0f4c75; color: #fff !important; text-decoration: none !important;',
      '  border: 1px solid #0f4c75;',
      '  font: 600 12px/1.3 system-ui, -apple-system, sans-serif;',
      '}',
      '.scw-co-card__open:hover { background: #0d3f61; border-color: #0d3f61; }',
      // Ghost sibling of the Open button — outbound eSignatures link.
      '.scw-co-card__esign {',
      '  display: inline-flex; align-items: center; gap: 6px;',
      '  padding: 6px 14px; border-radius: 7px; white-space: nowrap;',
      '  background: #fff; color: #334155 !important; text-decoration: none !important;',
      '  border: 1px solid #cbd5e1;',
      '  font: 600 12px/1.3 system-ui, -apple-system, sans-serif;',
      '}',
      '.scw-co-card__esign:hover { background: #f1f5f9; border-color: #94a3b8; }',
      '.scw-co-card--empty {',
      '  box-shadow: none; border-style: dashed; justify-content: center;',
      '  color: #94a3b8; font: 500 12.5px/1.4 system-ui, sans-serif;',
      '}'
    ].join('\n');
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  }

  function isCoGrid(viewEl) {
    return !!(viewEl &&
      viewEl.querySelector('thead th.' + F.status) &&
      viewEl.querySelector('thead th.' + F.number));
  }

  function buildCard(tr) {
    var name   = cellText(tr, F.name);
    var number = cellText(tr, F.number);
    var status = cellText(tr, F.status);
    var exp    = cellText(tr, F.exp);
    var basis  = cellText(tr, F.basis);
    var notes  = cellText(tr, F.notes);
    var contractId = cellText(tr, F.contract);
    // Acceptance basis (through-connection columns; blank when not on the grid)
    var notBill = isYes(cellAny(tr, F.notBill));
    var noSig   = isYes(cellAny(tr, F.noSig)) || notBill;
    var reason  = cellAny(tr, F.reason);
    var closeReason = cellText(tr, F.closeReason);
    // Go / no-go, said in words on the Sub's dashboard (2026-12-29,
    // Haverstraw: an unapproved CO read as permission to do the work).
    var onSub   = !!document.getElementById('kn-' + SUB_SCENE);
    var st      = String(status || '').trim().toLowerCase();
    var go      = SCW.coStatus.isApproved(st) ? 'yes' : SCW.coStatus.isClosed(st) ? 'closed' : (st ? 'no' : '');
    // The acceptance says accepted, the status says otherwise (ACC_VIEWS).
    var drift   = acceptanceDrift(tr, status, number);
    // Net: the grand-total column when configured/present, else the sum of
    // the equipment + installation rollups when BOTH columns are on the
    // grid (CO line money is signed, so the rollups sum to the net).
    var net = cellMoney(tr, F.netTotal);
    if (net == null) {
      var eq = cellMoney(tr, F.equipTotal), inst = cellMoney(tr, F.installTotal);
      if (eq != null && inst != null) net = eq + inst;
    }
    var link   = tr.querySelector('td.kn-table-link a.kn-link-page');
    var href   = link ? link.getAttribute('href') : '';
    var col    = statusColors(status);

    // Identity: friendly name when the grid carries field_2126; otherwise
    // split the "{project#}-{SW####CO}" id so the card leads with the CO
    // number and keeps the full id as the muted sub-line — a bare
    // 20-character id as the title reads as unscannable noise on views
    // without the name column (e.g. view_4076 on the ops deploy page).
    var main = name || number || 'Change Order';
    var sub  = (name && number) ? number : '';
    if (!name && number) {
      var idm = number.match(/^\d+-(.+)$/);
      if (idm) { main = idm[1]; sub = number; }
    }

    var card = document.createElement('div');
    card.className = 'scw-co-card';
    card.style.setProperty('--scw-co-accent', drift ? '#b45309' : col.fg);
    card.innerHTML =
      '<div class="scw-co-card__main">' +
        '<div class="scw-co-card__name">' + esc(main) + '</div>' +
        (sub ? '<div class="scw-co-card__num">' + esc(sub) + '</div>' : '') +
        (notes ? '<div class="scw-co-card__notes" title="Internal notes: ' + esc(notes) + '">' +
          '<span class="scw-co-card__notes-lbl">Internal</span>' + esc(notes) + '</div>' : '') +
        (onSub && go === 'no'
          ? '<div class="scw-co-card__go scw-co-card__go--no">Not approved \u2014 don\u2019t start this work</div>' : '') +
        (onSub && go === 'yes'
          ? '<div class="scw-co-card__go scw-co-card__go--yes">Approved \u2014 go ahead</div>' : '') +
        (go === 'closed'
          ? '<div class="scw-co-card__go scw-co-card__go--closed">' +
              (onSub ? 'Closed \u2014 don\u2019t do this work' : 'Closed') +
              (closeReason ? ' \u00b7 <span class="scw-co-card__go-why">' + esc(closeReason) + '</span>' : '') +
            '</div>' : '') +
        (reason && (noSig || notBill)
          ? '<div class="scw-co-card__reason" title="' + esc(reason) + '">' +
              '<span class="scw-co-card__reason-lbl">Why</span>' + esc(reason) + '</div>'
          : '') +
      '</div>' +
      (net != null
        ? '<div class="scw-co-card__net" title="Net change (equipment + installation, signed)">' +
            '<span class="scw-co-card__net-lbl">Net</span>' +
            '<span class="scw-co-card__net-val' + (net < 0 ? ' scw-co-card__net-val--neg' : '') +
              '">' + esc(fmtMoney(net)) + '</span>' +
          '</div>'
        : '') +
      '<div class="scw-co-card__meta">' +
        (status
          ? '<span class="scw-co-card__pill" style="background:' + col.bg +
            ';border-color:' + col.bd + ';color:' + col.fg + ';" title="' +
            esc(SCW.coStatus.title(status, closeReason)) + '">' + esc(SCW.coStatus.label(status, closeReason)) + '</span>'
          : '') +
        (drift
          ? '<span class="scw-co-card__basis-tag scw-co-card__basis-tag--drift" title="' +
              esc(driftTitle(drift)) + '">' + (drift.signed ? 'Signed' : 'Approved') +
              ' \u00b7 status not updated</span>'
          : '') +
        // Acceptance basis — plain text + dot (deploy-page restraint: the
        // status pill is the only filled color on the card).
        (notBill
          ? '<span class="scw-co-card__basis-tag scw-co-card__basis-tag--nb" ' +
              'title="Authorized as not billable — no client document, no invoice">Not billable</span>'
          : noSig
            ? '<span class="scw-co-card__basis-tag scw-co-card__basis-tag--nosig" ' +
                'title="Approved without client signature — billed on client approval, no e-signature on file">No signature</span>'
            : '') +
        (exp
          ? '<span class="scw-co-card__exp' + (isPastDate(exp) ? ' scw-co-card__exp--past' : '') +
            '" title="Pricing expiration">' + (isPastDate(exp) ? 'Expired ' : 'Expires ') +
            esc(exp) + '</span>'
          : '') +
        (basis ? '<span class="scw-co-card__basis">Basis: ' + esc(basis) + '</span>' : '') +
      '</div>' +
      // eSignatures contract link before Open (primary action stays
      // rightmost, per the repo button-ordering convention).
      (contractId
        ? '<a class="scw-co-card__esign" target="_blank" rel="noopener" href="' +
            esc(ESIGN_URL_PREFIX + encodeURIComponent(contractId)) + '" ' +
            'title="Open the eSignatures contract in a new tab">eSign contract</a>'
        : '') +
      // New tab: opening a CO is a drill-down work session — keep the
      // deploy dashboard where it was. (A hash href resolves against the
      // current URL, so _blank lands the new tab on the CO page.)
      (href ? '<a class="scw-co-card__open" target="_blank" rel="noopener" href="' +
        esc(href) + '">Open</a>' : '');
    return card;
  }

  /** The deploy sections all read as scw-ktl-accordion rows. If this CO
   *  grid isn't wrapped yet — or a too-early `_hsv` classification ran
   *  before the Knack model was ready and memoized it as a non-accordion
   *  view — clear the memo and ask ktl-accordion for a re-enhancement
   *  pass so the section gets the same accordion chrome as everything
   *  else on the page. */
  function ensureAccordion(viewEl) {
    try {
      if (!viewEl || !viewEl.isConnected || viewEl.closest('.scw-ktl-accordion')) return;
      var v = window.Knack && Knack.views && Knack.views[viewEl.id];
      var d = (v && v.model && ((v.model.view && v.model.view.description) ||
              (v.model.attributes && v.model.attributes.description))) || '';
      if (!/_hsv=/i.test(String(d))) return;   // not an accordion view — leave it
      if (viewEl.getAttribute('data-scw-hsv-checked') === '0') {
        viewEl.removeAttribute('data-scw-hsv-checked');
      }
      if (window.SCW && SCW.ktlAccordion &&
          typeof SCW.ktlAccordion.refresh === 'function') {
        SCW.ktlAccordion.refresh();
      }
    } catch (e) { /* ignore */ }
  }

  function transform(viewEl) {
    if (!viewEl || !isCoGrid(viewEl)) return;
    injectCss();
    viewEl.classList.add(ON_CLS);

    // The toolbar feature re-lays-out .kn-records-nav with its own inline
    // display — a stylesheet hide loses to that, so pin the hides inline
    // with !important on every pass (idempotent).
    var hideSel = ['.kn-table-wrapper', '.view-header', '.kn-records-nav'];
    for (var hs = 0; hs < hideSel.length; hs++) {
      var els = viewEl.querySelectorAll(hideSel[hs]);
      for (var he = 0; he < els.length; he++) {
        els[he].style.setProperty('display', 'none', 'important');
      }
    }

    var wrap = viewEl.querySelector('.kn-table-wrapper');
    if (!wrap) return;
    var prior = viewEl.querySelector(':scope > .scw-co-cards, .scw-co-cards');
    if (prior && prior.parentNode) prior.parentNode.removeChild(prior);

    var list = document.createElement('div');
    list.className = 'scw-co-cards';
    var rows = viewEl.querySelectorAll('tbody tr[id]');
    if (!rows.length) {
      list.innerHTML = '<div class="scw-co-card scw-co-card--empty">No change orders yet.</div>';
    } else {
      for (var i = 0; i < rows.length; i++) list.appendChild(buildCard(rows[i]));
    }
    wrap.parentNode.insertBefore(list, wrap.nextSibling);

    // Deferred so it runs after deploy-page-nav has moved the grid into its
    // strip — wrapping happens in place there.
    if (transform._accT) clearTimeout(transform._accT);
    transform._accT = setTimeout(function () {
      transform._accT = 0;
      ensureAccordion(viewEl);
    }, 250);
  }

  /** Every CO on the page that is waiting on the sub's pricing. Read off
   *  the grid rows wherever the grid currently lives — deploy-page-nav
   *  re-homes the CO section into a drawer, and a drawer-hosted element is
   *  still in the document, so this must not scope itself to the scene. */
  function pendingForSub() {
    var out = [], grids = document.querySelectorAll('.kn-table.kn-view');
    for (var g = 0; g < grids.length; g++) {
      if (!isCoGrid(grids[g])) continue;
      var rows = grids[g].querySelectorAll('tbody tr[id]');
      for (var r = 0; r < rows.length; r++) {
        if (!PENDING_RE.test(cellText(rows[r], F.status))) continue;
        var link = rows[r].querySelector('td.kn-table-link a.kn-link-page');
        out.push({ id: rows[r].id,
                   name: cellText(rows[r], F.name),
                   number: cellText(rows[r], F.number),
                   href: link ? link.getAttribute('href') : '' });
      }
    }
    return out;
  }

  var WARN_SVG =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" ' +
      'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>' +
      '<line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line>' +
    '</svg>';

  function renderAlert() {
    var bar = document.getElementById(ALERT_ID);
    function drop() { if (bar && bar.parentNode) bar.parentNode.removeChild(bar); }
    var scene = document.getElementById('kn-' + SUB_SCENE);
    if (!scene) { drop(); return; }                    // ops page / elsewhere
    var list = pendingForSub();
    if (!list.length) { drop(); return; }              // nothing is blocked on them

    injectCss();
    if (!bar) { bar = document.createElement('div'); bar.id = ALERT_ID; }
    var sig = list.map(function (c) { return c.id + ':' + c.href; }).join('|');
    if (bar.getAttribute('data-scw-sig') !== sig) {
      bar.setAttribute('data-scw-sig', sig);
      var rowsHtml = '';
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        var main = c.name || c.number || 'Change order';
        var sub  = (c.name && c.number) ? c.number : '';
        rowsHtml +=
          '<div class="scw-co-alert__row">' +
            '<span class="scw-co-alert__id">' +
              '<span class="scw-co-alert__name">' + esc(main) + '</span>' +
              (sub ? '<span class="scw-co-alert__num">' + esc(sub) + '</span>' : '') +
            '</span>' +
            // New tab, like the card's Open: pricing a CO is its own work
            // session and the dashboard should still be here afterwards.
            (c.href
              ? '<a class="scw-co-alert__btn" target="_blank" rel="noopener" href="' +
                  esc(c.href) + '">Add your pricing</a>'
              : '') +
          '</div>';
      }
      bar.innerHTML =
        '<div class="scw-co-alert__head">' + WARN_SVG +
          '<span class="scw-co-alert__title">' +
            (list.length === 1
              ? 'A change order is waiting on your pricing'
              : list.length + ' change orders are waiting on your pricing') +
          '</span>' +
        '</div>' +
        '<div class="scw-co-alert__body">' +
          'SCW can’t move ' + (list.length === 1 ? 'it' : 'them') +
          ' forward until you send your labor pricing back.' +
        '</div>' +
        '<div class="scw-co-alert__rows">' + rowsHtml + '</div>';
    }
    // Above the stage tiles, or the top of the scene when the nav hasn't
    // built yet. Re-seated every pass: buildNav re-inserts the nav element,
    // which would otherwise leave the bar stranded below it.
    var nav = document.getElementById('scw-deploy-nav');
    if (nav && nav.parentNode) {
      if (bar.nextElementSibling !== nav) nav.parentNode.insertBefore(bar, nav);
    } else if (bar.parentNode !== scene) {
      scene.insertBefore(bar, scene.firstChild);
    }
  }

  /** Days since a Knack record was created, read off its id: a Knack id is
   *  a Mongo ObjectId whose first 8 hex digits are the creation time in
   *  seconds. null when the id is not one. (The CO grids do not serve
   *  SYS_create date, field_2120.) */
  function ageDays(id, now) {
    var m = String(id || '').match(/^[0-9a-f]{24}$/i);
    if (!m) return null;
    var secs = parseInt(id.slice(0, 8), 16);
    if (!isFinite(secs) || secs <= 0) return null;
    return Math.max(0, Math.floor(((now || Date.now()) - secs * 1000) / 86400000));
  }

  var COURT = {
    draft:   { who: 'SCW',    what: 'finish the draft and send it, or close it' },
    pricing: { who: 'the Sub', what: 'their pricing' },
    review:  { who: 'SCW',    what: 'review it and send it to the client, or close it' },
    sent:    { who: 'the client', what: 'their signature' }
  };

  /** Every change order on the page that is neither Approved nor closed,
   *  oldest first. One entry per record even when two grids list it
   *  (scene_1311 carries the CO grid AND the All Associated SOWs grid). */
  function openChangeOrders() {
    var out = [], seen = {}, now = Date.now();
    var grids = document.querySelectorAll('.kn-table.kn-view');
    for (var g = 0; g < grids.length; g++) {
      if (!isCoGrid(grids[g])) continue;
      var rows = grids[g].querySelectorAll('tbody tr[id]');
      for (var r = 0; r < rows.length; r++) {
        var tr = rows[r];
        if (seen[tr.id]) continue;
        var status = cellText(tr, F.status);
        var k = SCW.coStatus.key(status, cellText(tr, F.closeReason));
        if (!COURT[k]) continue;                    // blank (base SOW), Approved or closed
        seen[tr.id] = true;
        var number = cellText(tr, F.number);
        var link = tr.querySelector('td.kn-table-link a.kn-link-page');
        out.push({ id: tr.id, key: k, status: status,
                   name: cellText(tr, F.name), number: number,
                   href: link ? link.getAttribute('href') : '',
                   days: ageDays(tr.id, now),
                   drift: acceptanceDrift(tr, status, number) });
      }
    }
    out.sort(function (a, b) { return (b.days || 0) - (a.days || 0); });
    return out;
  }

  var CLOCK_SVG =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>';

  // On the Sub's deployment dashboard (2026-12-30: "this should be on the sub
  // dashboard now") the banner lists the COs past their pricing that are not
  // approved — SCW Review and Sent to Client — in the Sub's own words
  // (SCW.coStatus sub line: "Not approved … Don't start this work."). Drafts
  // and "With Sub for Pricing" are left out: a draft is not theirs, and the
  // pricing bar above already asks for those. No age, no amber, no "whose
  // move": those nudge SCW, not the Sub.
  var SUB_LIMBO = { review: true, sent: true };
  function renderLimbo() {
    var bar = document.getElementById(LIMBO_ID);
    function drop() { if (bar && bar.parentNode) bar.parentNode.removeChild(bar); }
    var scene = document.getElementById('kn-' + OPS_SCENE);
    var forSub = false;
    if (!scene) { scene = document.getElementById('kn-' + SUB_SCENE); forSub = !!scene; }
    if (!scene) { drop(); return; }
    var list = openChangeOrders();
    if (forSub) list = list.filter(function (c) { return SUB_LIMBO[c.key]; });
    if (!list.length) { drop(); return; }
    if (forSub) { renderSubLimbo(bar, scene, list); return; }

    injectCss();
    if (!bar) { bar = document.createElement('div'); bar.id = LIMBO_ID; }
    var stale = list.filter(function (c) { return c.days != null && c.days > LIMBO_DAYS; }).length;
    var sig = list.map(function (c) {
      return [c.id, c.key, c.days, c.href, c.name, c.drift ? 1 : 0].join(':');
    }).join('|');
    if (bar.getAttribute('data-scw-sig') !== sig) {
      bar.setAttribute('data-scw-sig', sig);
      bar.className = stale ? 'is-stale' : '';
      var rowsHtml = '';
      for (var i = 0; i < list.length; i++) {
        var c = list[i], court = COURT[c.key], col = statusColors(c.status);
        var isStale = c.days != null && c.days > LIMBO_DAYS;
        var main = c.name || c.number || 'Change order';
        var sub  = (c.name && c.number) ? c.number : '';
        var courtHtml = c.drift
          ? '<span class="scw-co-limbo__drift" title="' + esc(driftTitle(c.drift)) + '">' +
              (c.drift.signed ? 'Signed' : 'Approved') + ' \u00b7 status not updated</span>'
          : 'Waiting on <b>' + esc(court.who) + '</b>: ' + esc(court.what);
        rowsHtml +=
          '<div class="scw-co-limbo__row' + (isStale ? ' is-stale' : '') + '" data-scw-co-limbo="' + esc(c.id) + '">' +
            '<span class="scw-co-limbo__id">' +
              '<span class="scw-co-limbo__name">' + esc(main) + '</span>' +
              (sub ? '<span class="scw-co-limbo__num">' + esc(sub) + '</span>' : '') +
            '</span>' +
            '<span class="scw-co-limbo__pill" style="background:' + col.bg + ';border-color:' + col.bd +
              ';color:' + col.fg + ';" title="' + esc(SCW.coStatus.title(c.status)) + '">' +
              esc(SCW.coStatus.label(c.status)) + '</span>' +
            '<span class="scw-co-limbo__court">' + courtHtml + '</span>' +
            (c.days != null
              ? '<span class="scw-co-limbo__age" title="Days since this change order was created">' +
                  (c.days === 0 ? 'opened today' : 'open ' + c.days + (c.days === 1 ? ' day' : ' days')) + '</span>'
              : '') +
            (c.href
              ? '<a class="scw-co-limbo__btn" target="_blank" rel="noopener" href="' + esc(c.href) + '">Open</a>'
              : '') +
          '</div>';
      }
      var n = list.length;
      bar.innerHTML =
        '<div class="scw-co-limbo__head">' + (stale ? WARN_SVG : CLOCK_SVG) +
          '<span class="scw-co-limbo__title">' +
            (n === 1 ? '1 open change order' : n + ' open change orders') + ' \u2014 not approved' +
          '</span>' +
          (stale
            ? '<span class="scw-co-limbo__stale">' +
                (stale === n ? (n === 1 ? 'open more than ' : 'all open more than ') : stale + ' open more than ') +
                LIMBO_DAYS + ' days</span>'
            : '') +
        '</div>' +
        '<div class="scw-co-limbo__body">' +
          'Nobody may do this work until it reads Approved. Move each one on, or open it and close it.' +
        '</div>' +
        '<div class="scw-co-limbo__rows">' + rowsHtml + '</div>';
    }
    var nav = document.getElementById('scw-deploy-nav');
    if (nav && nav.parentNode) {
      if (bar.nextElementSibling !== nav) nav.parentNode.insertBefore(bar, nav);
    } else if (bar.parentNode !== scene) {
      scene.insertBefore(bar, scene.firstChild);
    }
  }

  function renderSubLimbo(bar, scene, list) {
    injectCss();
    if (!bar) { bar = document.createElement('div'); bar.id = LIMBO_ID; }
    var sig = 'sub|' + list.map(function (c) { return [c.id, c.key, c.href, c.name, c.drift ? 1 : 0].join(':'); }).join('|');
    if (bar.getAttribute('data-scw-sig') !== sig) {
      bar.setAttribute('data-scw-sig', sig);
      bar.className = 'is-sub';
      var rowsHtml = '';
      for (var i = 0; i < list.length; i++) {
        var c = list[i], col = statusColors(c.status);
        var main = c.name || c.number || 'Change order';
        var sub  = (c.name && c.number) ? c.number : '';
        var line = c.drift
          ? 'Signed by the client · SCW is finishing the approval. Wait for Approved before you start.'
          : (SCW.coStatus.subLine(c.status) || 'Not approved — don’t start this work.');
        rowsHtml +=
          '<div class="scw-co-limbo__row" data-scw-co-limbo="' + esc(c.id) + '">' +
            '<span class="scw-co-limbo__id">' +
              '<span class="scw-co-limbo__name">' + esc(main) + '</span>' +
              (sub ? '<span class="scw-co-limbo__num">' + esc(sub) + '</span>' : '') +
            '</span>' +
            '<span class="scw-co-limbo__pill" style="background:' + col.bg + ';border-color:' + col.bd +
              ';color:' + col.fg + ';">' + esc(SCW.coStatus.label(c.status)) + '</span>' +
            '<span class="scw-co-limbo__court">' + esc(line) + '</span>' +
            (c.href
              ? '<a class="scw-co-limbo__btn" target="_blank" rel="noopener" href="' + esc(c.href) + '">View</a>'
              : '') +
          '</div>';
      }
      var n = list.length;
      bar.innerHTML =
        '<div class="scw-co-limbo__head">' + WARN_SVG +
          '<span class="scw-co-limbo__title">' +
            (n === 1 ? 'A change order is not approved yet' : n + ' change orders are not approved yet') +
            ' — don’t start ' + (n === 1 ? 'this work' : 'this work') +
          '</span>' +
        '</div>' +
        '<div class="scw-co-limbo__body">' +
          'You have priced ' + (n === 1 ? 'it' : 'them') + ', but ' + (n === 1 ? 'it is' : 'they are') +
          ' not approved. Only start change order work once it reads <b>Approved</b>.' +
        '</div>' +
        '<div class="scw-co-limbo__rows">' + rowsHtml + '</div>';
    }
    // Under the pricing bar when there is one, else above the stage tiles.
    var alert = document.getElementById(ALERT_ID);
    var nav = document.getElementById('scw-deploy-nav');
    if (alert && alert.parentNode) {
      if (alert.nextElementSibling !== bar) alert.parentNode.insertBefore(bar, alert.nextSibling);
    } else if (nav && nav.parentNode) {
      if (bar.nextElementSibling !== nav) nav.parentNode.insertBefore(bar, nav);
    } else if (bar.parentNode !== scene) {
      scene.insertBefore(bar, scene.firstChild);
    }
  }

  function renderBars() {
    try { renderAlert(); } catch (e) { /* the bar is chrome — never block the cards */ }
    try { renderLimbo(); } catch (e2) { /* chrome only */ }
  }

  function scanAll() {
    var views = document.querySelectorAll('.kn-table.kn-view');
    for (var i = 0; i < views.length; i++) transform(views[i]);
    renderBars();
  }
  SCW.coCards = SCW.coCards || {};
  SCW.coCards._openChangeOrders = openChangeOrders;
  SCW.coCards._ageDays = ageDays;
  SCW.coCards._renderBars = renderBars;

  $(document)
    .off('knack-view-render.any.scwCoCards')
    .on('knack-view-render.any.scwCoCards', function (event, view) {
      if (!view || !view.key) return;
      // An acceptance grid landing after the CO grid changes what the cards
      // can say — rebuild every CO list on the page.
      if (ACC_VIEWS.indexOf(view.key) !== -1) { scanAll(); return; }
      transform(document.getElementById(view.key));
      renderBars();
    });
  $(document)
    .off('knack-scene-render.any.scwCoCards')
    .on('knack-scene-render.any.scwCoCards', function () {
      // Late sweep — KTL accordion wrapping can re-home the view element
      // after the per-view render event.
      setTimeout(scanAll, 400);
    });
})();
/*** END CHANGE ORDER CARDS ************************************************/
