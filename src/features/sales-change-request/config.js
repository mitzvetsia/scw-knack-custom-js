/*** SALES CHANGE REQUEST — CONFIGURATION ***/
/**
 * Centralized config for the Sales Change Request feature.
 * All view IDs, field keys, webhook URLs, and tuning knobs live here.
 *
 * Writes: SCW.salesCR.CONFIG
 */
(function () {
  'use strict';

  var ns = (window.SCW.salesCR = window.SCW.salesCR || {});

  ns.CONFIG = {
    // ── Knack scene / views ────────────────────────────────
    worksheetView:    'view_3586',   // SOW line-item device worksheet (primary grid)
    proposalView:     'view_3491',   // Proposal details — has field_2706 (add-mode flag)
    revisionView:     'view_3837',   // Submitted revision line items (data source, hidden)

    // ── Add-mode detection ─────────────────────────────────
    // When field_2706 = "Yes" on any of the addModeViews below, records in
    // the worksheet where field_2586 === 0 (no associated survey items) are
    // treated as "add" change requests — they were created during the
    // revision phase. Rows where field_2586 > 0 came in from the site
    // survey and are left alone by the auto-detector.
    addModeViews:     ['view_3491', 'view_3827'],   // any one = Yes activates the module
    addModeField:     'field_2706',  // on addModeViews — "Yes" = revisions active
    addCountField:    'field_2586',  // on worksheetView — 0 → treat as "add" CR

    // ── Display / identity fields (worksheetView) ──────────
    labelField:       'field_1950',  // display label (e.g. "E-003")
    productField:     'field_1949',  // product name
    descField:        'field_2020',  // custom text (Labor Description) — the
                                     // identity for designator-less rows
                                     // (Other Services / General Assumptions)
    bucketField:      'field_2219',  // proposal bucket (grouping)
    laborHoursField:  'field_1981',  // product-specific default labor hours

    // ── Make webhooks ──────────────────────────────────────
    // Direction: Sales → SCW Ops team (NOT to the subcontractor).
    // Notifies Ops that Sales has filed a change request against
    // the active SOW so Ops can review before anything downstream.
    submitWebhook:    'https://hook.us1.make.com/jlbup3quzdjcsfzyyr38vxjo51et050a',
    draftWebhook:     'https://hook.us1.make.com/PLACEHOLDER_SALES_CR_DRAFT',

    // ── Revision injection (view_3837 → view_3586) ─────────
    // These are the same revision-request-line-item fields used
    // by bid-revision-inject.js (view_3823 → view_3505).
    revSowItemField:  'field_2644',  // connection: revision → SOW line item
    revStatusField:   'field_2645',  // revision status text
    revHtmlField:     'field_2695',  // rich-text HTML card
    revJsonField:     'field_2696',  // JSON data

    // ── Fields tracked for automatic change detection ──────
    // Any inline edit on these fields in the worksheet creates
    // or updates a pending "revise" (or "add") change request.
    trackedFields: [
      { key: 'field_1949', label: 'Product',           type: 'connection' },
      { key: 'field_1964', label: 'Quantity',          type: 'number' },
      { key: 'field_2261', label: 'Custom Discount %', type: 'number', pct: true },
      { key: 'field_2262', label: 'Custom Discount $', type: 'number', currency: true },
      { key: 'field_2020', label: 'Labor Description', type: 'text' },
      { key: 'field_1953', label: 'SCW Notes',         type: 'text' },
      { key: 'field_2461', label: 'Existing Cabling',  type: 'boolean' },
      { key: 'field_1984', label: 'Exterior',          type: 'boolean' },
      { key: 'field_1965', label: 'Drop Length',       type: 'text' },
      { key: 'field_1951', label: 'Drop Number',       type: 'number' },
      { key: 'field_2240', label: 'Drop Prefix',       type: 'connection' },
      { key: 'field_2150', label: 'Sub Bid',           type: 'number' },
      { key: 'field_1957', label: 'Connected Devices', type: 'connection' },
      { key: 'field_2197', label: 'Connected To',      type: 'connection' },
      { key: 'field_2219', label: 'Proposal Bucket',   type: 'connection' },
      { key: 'field_1946', label: 'MDF/IDF',            type: 'connection' },
    ],

    // ── Auto-revert gate (field_2725) ──────────────────────
    // On submit, FLAG_released-to-sales is only flipped back to No when
    // the INSTALL TOTAL actually drifted from the most recent PUBLISHED
    // proposal — a notes/expiration-only change request keeps the release.
    // See submit.js installTotalChanged().
    pubInstallField:  'field_2668',  // published proposal's stored install total
    pubInstallView:   'view_3814',   // Proposals grid on scene_1116 (Current tab, newest first)
    installFeeField:  'field_2028',  // per-row install fee (summed over worksheetView)
    sowInstallField:  'field_2161',  // SOW Installation Total rollup (fallback read)
    sowDetailViews:   ['view_3418', 'view_3827'],  // SOW detail views carrying field_2161

    // ── Timing ─────────────────────────────────────────────
    uiDelay:          500,     // ms after view render before injecting UI
    toastDuration:    3000,    // ms before toast auto-dismiss

    // ── Persistence ────────────────────────────────────────
    storageKey:       'scw-sales-cr-pending',
    draftField:       'field_2707',  // paragraph field on SOW record for cross-session draft
    draftView:        'view_3841',  // editable view on the same page for SOW record API calls

    // ── The page's SOW record ──────────────────────────────
    // Resolved from a SOW-bound single-record view on the scene FIRST (the
    // hidden SOW details view / edit form / totals view): Knack renders the
    // scene for the record at the END of the hash chain, so those models hold
    // the SOW actually on screen. The hash is only the fallback, and then the
    // DEEPEST scope-of-work-details/<id>, never the first: Knack NESTS a page
    // under the page it was opened from, so hopping from SOW A to SOW B inside
    // the app yields …/scope-of-work-details/<A>/scope-of-work-details/<B>,
    // and the first match is A — the page the rep LEFT (2026-10-21: a request
    // raised on 1980 filed, drafted and release-reverted as 1642).
    sowObject:        'object_106',
    sowRecordViews:   ['view_3827', 'view_3841', 'view_3418'],

    // ── Confirm Scope of Work (confirm-scope.js, 2026-12-16) ─
    // ClickUp 86bbu9qnu. A confirmation is NOT a revision: it records who /
    // when / which version on the SOW and moves the deal task Sales Bid
    // Review -> Prepare Bid (Make 07.07). Rules (Micah): needs a submitted
    // bid; never with unsent change requests in the bar; greyed once the
    // current version is confirmed; available again when the line items
    // changed since.
    confirmScope: {
      webhookKey:     'MAKE_CONFIRM_SCOPE_WEBHOOK',
      // Non-empty = only these logins see the button (staging). [] = everyone.
      previewEmails:  ['micah.shearer@getscw.com', 'jon.carter@getscw.com'],
      sowViews:       ['view_3827', 'view_3418', 'view_3841'],
      atField:        'field_3327',   // DATE_scope confirmed
      byField:        'field_3328',   // SYS_scope confirmed by
      versionField:   'field_3329',   // SYS_scope confirmed version (fingerprint)
      bidCountField:  'field_2996',   // count of bid packages naming this SOW
      surveyView:     'view_4155',    // SURVEY_requests on this page
      firstBidField:  'field_2955',   // DATE_first bid submitted (survey request)
      // What "the scope" is for the version fingerprint. Pricing (sub bid,
      // discounts) is deliberately left out: a price change is not a scope change.
      fpFields: [
        { key: 'field_1949', kind: 'ids' },    // product
        { key: 'field_1964', kind: 'num' },    // qty
        { key: 'field_1946', kind: 'ids' },    // MDF/IDF
        { key: 'field_2020', kind: 'text' },   // labor description
        { key: 'field_2461', kind: 'bool' },   // existing cabling
        { key: 'field_1984', kind: 'bool' },   // exterior
        { key: 'field_1965', kind: 'text' },   // drop length
        { key: 'field_2197', kind: 'ids' },    // connected to
        { key: 'field_2219', kind: 'ids' },    // proposal bucket
      ],
    },

    // ── Debug / styling ────────────────────────────────────
    // Gated on the global SCW.DEBUG flag — was hardcoded true, which
    // spammed [SalesCR] activation diagnostics on EVERY worksheet render
    // (and the module re-runs its activation gate per render even when
    // inactive). Flip on with SCW.DEBUG = true to troubleshoot.
    debug:            !!(window.SCW && window.SCW.DEBUG),
    eventNs:          '.scwSalesCR',
    cssId:            'scw-sales-cr-css',
    barId:            'scw-sales-cr-bar',
    prefix:           'scw-scr',   // CSS class prefix
  };

})();
