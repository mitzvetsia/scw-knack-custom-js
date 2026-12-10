/*** BID REVISION INJECTION — view_3823 → view_3505 ***/
/**
 * Reads bid-revision line items from view_3823 and injects a compact
 * "revision badge + detail strip" onto matching survey-item rows in
 * view_3505 (the device worksheet).
 *
 * view_3823 is on the same scene as view_3505; we hide it visually and
 * treat it purely as a data source.
 *
 * Join key: field_2644 (connection from revision record → survey item).
 */
(function () {
  'use strict';

  // ── CONFIG ──────────────────────────────────────────────

  var CFG = {
    revisionView: 'view_3823',
    targetViews:  ['view_3505'],
    /** field_2644 — connection to the survey line item (blank = ADD) */
    surveyItemField: 'field_2644',
    /** Fields to display in the revision detail strip */
    fields: {
      status:     { key: 'field_2645', label: 'Status' },
      connDev:    { key: 'field_2646', label: 'Connected Devices' },
      connTo:     { key: 'field_2647', label: 'Connected To' },
      subBid:     { key: 'field_2648', label: 'Sub Bid' },
      laborDesc:  { key: 'field_2649', label: 'Labor Desc' },
      existing:   { key: 'field_2650', label: 'Existing' },
      exterior:   { key: 'field_2651', label: 'Exterior' },
      plenum:     { key: 'field_2652', label: 'Plenum' },
      other:      { key: 'field_2653', label: 'Other' },
    },
    /** Rich-text field holding pre-built HTML card from change request */
    changeHtmlField: 'field_2695',
    /** JSON field holding the item data for editing */
    changeJsonField: 'field_2696',
    /** Revision record HTML/JSON payload fields (view_3823 columns) */
    revisionHtmlField: 'field_2687',
    revisionJsonField: 'field_2688',
  };

  /** Editable fields in the revision edit modal (mirrors change-requests.js FIELD_DEFS) */
  var EDIT_FIELDS = [
    { key: 'productName',     label: 'Product',            type: 'text' },
    { key: 'qty',             label: 'Qty',                type: 'number',  visKey: 'qty' },
    { key: 'rate',            label: 'Rate ($)',           type: 'number' },
    { key: 'laborDesc',       label: 'Labor Description',  type: 'text', multiline: true },
    { key: 'bidExistCabling', label: 'Existing Cabling',   type: 'select', options: ['', 'Yes', 'No'], visKey: 'cabling' },
    { key: 'bidPlenum',       label: 'Plenum',             type: 'select', options: ['', 'Yes', 'No'], visKey: 'cabling' },
    { key: 'bidExterior',     label: 'Exterior',           type: 'select', options: ['', 'Yes', 'No'], visKey: 'cabling' },
    { key: 'bidDropLength',   label: 'Drop Length',        type: 'text',   visKey: 'cabling' },
    { key: 'bidConduit',      label: 'Conduit',            type: 'text',   visKey: 'cabling' },
    { key: 'bidConnDevice',   label: 'Connected Devices',  type: 'connection', connField: 'field_2380', idsKey: 'bidConnDeviceIds', visKey: 'connDevice' },
    { key: 'bidConnTo',       label: 'Connected To',       type: 'connection', connField: 'field_2381', idsKey: 'bidConnToIds', single: true, visKey: 'cabling' },
    { key: 'bidMdfIdf',       label: 'MDF/IDF',            type: 'connection', connField: 'field_2375', idsKey: 'bidMdfIdfIds', single: true },
  ];

  var CAM_READER_BUCKET_ID = '6481e5ba38f283002898113c';
  /** MDF/IDF location records view (on the same scene as view_3505) */
  var MDF_IDF_VIEW = 'view_3617';

  var STYLE_ID      = 'scw-bid-revision-inject-css';
  var BADGE_CLS     = 'scw-revision-badge';
  var STRIP_CLS     = 'scw-revision-strip';
  var INJECTED      = 'data-scw-rev-injected';
  var EVENT_NS      = '.scwBidRevInject';
  var P             = 'scw-rev';
  var GRP_BADGE_CLS = P + '-grp-badge';
  var ORPHAN_ROW_CLS = P + '-orphan-row';

  // ── CSS ─────────────────────────────────────────────────

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      /* Hide the source view entirely */
      '#' + CFG.revisionView + ' { display: none !important; }',

      /* Action button icon (mirrors scw-scr-action-btn from sales CR) */
      '.scw-scr-action-wrap {',
      '  display: inline-flex !important; align-items: center !important;',
      '  justify-content: center !important;',
      '  flex-shrink: 0; min-width: 22px; padding: 5px 4px 0 4px;',
      '}',
      '.scw-scr-action-btn {',
      '  display: inline-flex !important; align-items: center !important; justify-content: center !important;',
      '  width: 26px !important; height: 26px !important; border-radius: 5px !important;',
      '  border: none !important; background: #e2e8f0 !important;',
      '  color: #64748b !important; cursor: pointer !important;',
      '  line-height: 1 !important; padding: 0 !important;',
      '  box-shadow: none !important; min-width: 0 !important;',
      '  transition: all .15s;',
      '}',
      '.scw-scr-action-btn--revise { background: #3b82f6 !important; color: #fff !important; }',
      '.scw-scr-action-btn--add { background: #16a34a !important; color: #fff !important; }',
      '.scw-scr-action-btn--remove { background: #dc2626 !important; color: #fff !important; }',

      /* Badge on the summary row */
      '.' + BADGE_CLS + ' {',
      '  display: inline-flex; align-items: center; gap: 4px;',
      '  padding: 2px 8px; border-radius: 10px;',
      '  background: #fef3c7; color: #92400e;',
      '  font-size: 11px; font-weight: 600;',
      '  cursor: default; white-space: nowrap;',
      '  margin-left: 6px; vertical-align: middle;',
      '}',
      '.' + BADGE_CLS + '::before {',
      '  content: "\\f0e2"; font-family: FontAwesome;',
      '  font-size: 10px; font-weight: 400;',
      '}',

      /* Revision detail strip — lives INSIDE .scw-ws-detail */
      '.' + STRIP_CLS + ' {',
      '  margin: 8px 12px 4px; padding: 10px 14px;',
      '  background: #fffbeb; border-radius: 6px;',
      '  font-size: 12px; color: #78350f;',
      '}',
      '.' + P + '-strip-header {',
      '  font-weight: 700; font-size: 11px; text-transform: uppercase;',
      '  letter-spacing: .04em; color: #92400e; margin-bottom: 6px;',
      '}',
      '.' + P + '-item {',
      '  padding: 6px 0; border-bottom: 1px dashed #fde68a;',
      '}',
      '.' + P + '-item:last-child { border-bottom: none; }',
      /* HTML card — stretch full width */
      '.' + P + '-html-card { width: 100%; }',
      '.' + P + '-html-card > div { max-width: 100% !important; }',
      '.' + P + '-row {',
      '  display: flex; flex-wrap: wrap; gap: 4px 12px;',
      '}',
      '.' + P + '-tag {',
      '  display: inline-block; padding: 1px 6px; border-radius: 3px;',
      '  background: #fef9c3; font-size: 11px; white-space: nowrap;',
      '}',
      '.' + P + '-tag-label {',
      '  font-weight: 600; margin-right: 3px;',
      '}',
      '.' + P + '-edit-link {',
      '  font-size: 11px; color: #b45309; text-decoration: underline;',
      '  cursor: pointer; margin-left: 6px;',
      '}',
      '.' + P + '-edit-link:hover { color: #92400e; }',

      /* ── Action buttons (Approve / Reject) ── */
      '.' + P + '-actions {',
      '  display: flex; gap: 8px; margin-top: 8px; justify-content: flex-end;',
      '}',
      '.' + P + '-btn {',
      '  padding: 4px 14px; border-radius: 4px; border: none;',
      '  font-size: 12px; font-weight: 600; cursor: pointer;',
      '}',
      '.' + P + '-btn--approve {',
      '  background: #16a34a; color: #fff;',
      '}',
      '.' + P + '-btn--approve:hover { background: #15803d; }',
      '.' + P + '-btn--reject {',
      '  background: #dc2626; color: #fff;',
      '}',
      '.' + P + '-btn--reject:hover { background: #b91c1c; }',
      '.' + P + '-btn:disabled {',
      '  opacity: 0.5; cursor: not-allowed;',
      '}',

      /* ── Reject notes input ── */
      '.' + P + '-reject-wrap {',
      '  display: none; margin-top: 6px;',
      '}',
      '.' + P + '-reject-wrap.is-open { display: block; }',
      '.' + P + '-reject-input {',
      '  width: 100%; padding: 6px 8px; font-size: 12px;',
      '  border: 1px solid #fca5a5; border-radius: 4px;',
      '  box-sizing: border-box;',
      '}',
      '.' + P + '-reject-input:focus { outline: none; border-color: #dc2626; }',
      '.' + P + '-reject-confirm {',
      '  margin-top: 4px; padding: 3px 12px; border-radius: 4px;',
      '  border: none; background: #dc2626; color: #fff;',
      '  font-size: 11px; font-weight: 600; cursor: pointer;',
      '}',
      '.' + P + '-reject-confirm:hover { background: #b91c1c; }',
      '.' + P + '-reject-error {',
      '  color: #dc2626; font-size: 11px; margin-top: 2px;',
      '}',

      /* ── Group header revision/add count badges ── */
      '.' + P + '-grp-badge {',
      '  display: inline-flex; align-items: center; gap: 3px;',
      '  padding: 1px 8px; font-size: 11px; font-weight: 600;',
      '  line-height: 1.5; border-radius: 10px; white-space: nowrap;',
      '}',
      '.' + P + '-grp-badge--changes {',
      '  background: rgba(180,83,9,.12); color: #b45309;',
      '  border: 1px solid rgba(180,83,9,.22);',
      '}',
      '.' + P + '-grp-badge--adds {',
      '  background: rgba(22,163,74,.12); color: #16a34a;',
      '  border: 1px solid rgba(22,163,74,.22);',
      '}',

      /* ── Orphan rows inserted into table groups ── */
      '.' + P + '-orphan-row {',
      '  background: #fff !important;',
      '}',
      '.' + P + '-orphan-row > td {',
      '  padding: 0 !important; border: none !important;',
      '}',

      /* ── Orphan accordion card (mirrors scw-ws-card) ── */
      '.' + P + '-orphan-card {',
      '  display: flex; flex-direction: column;',
      '  background: #fff; min-width: 0; overflow: hidden;',
      '}',
      '.' + P + '-orphan-summary {',
      '  display: flex; align-items: center;',
      '  flex-wrap: wrap; gap: 6px;',
      '  padding: 15px 12px 20px;',
      '  background: #fff;',
      '  border-bottom: 1px solid #e5e7eb;',
      '  min-height: 38px; min-width: 0;',
      '  transition: background 0.15s;',
      '  cursor: pointer;',
      '}',
      '.' + P + '-orphan-summary:hover {',
      '  background: #f1f5f9;',
      '}',
      '.' + P + '-orphan-chevron {',
      '  width: 16px; height: 16px; flex-shrink: 0;',
      '  transition: transform 0.15s;',
      '  color: #9ca3af;',
      '}',
      '.' + P + '-orphan-chevron.is-open {',
      '  transform: rotate(90deg); color: #6b7280;',
      '}',
      '.' + P + '-orphan-badge {',
      '  display: inline-flex; align-items: center;',
      '  padding: 1px 8px; border-radius: 10px;',
      '  background: rgba(22,163,74,.12); color: #16a34a;',
      '  border: 1px solid rgba(22,163,74,.22);',
      '  font-size: 10px; font-weight: 700;',
      '  text-transform: uppercase; letter-spacing: .04em;',
      '  white-space: nowrap; flex-shrink: 0;',
      '}',
      '.' + P + '-orphan-label {',
      '  font-size: 14px; font-weight: 700; color: #1e4d78;',
      '  width: 80px; min-width: 80px; max-width: 80px;',
      '  overflow: hidden; text-overflow: ellipsis;',
      '  white-space: nowrap;',
      '}',
      '.' + P + '-orphan-product {',
      '  font-size: 14px; font-weight: 700; color: #1e4d78;',
      '  width: 400px; min-width: 200px; max-width: 400px;',
      '  white-space: normal; word-break: break-word; line-height: 1.3;',
      '}',
      '.' + P + '-orphan-sep {',
      '  color: #d1d5db; font-size: 14px;',
      '}',
      '.' + P + '-orphan-labordesc {',
      '  font-size: 13px; color: #64748b;',
      '  width: 280px; min-width: 120px; max-width: 280px;',
      '  white-space: normal; word-break: break-word; line-height: 1.3;',
      '}',
      '.' + P + '-orphan-chit {',
      '  display: inline-block; padding: 1px 6px; border-radius: 3px;',
      '  font-size: 11px; font-weight: 600; white-space: nowrap;',
      '}',
      '.' + P + '-orphan-chit--yes {',
      '  background: #dcfce7; color: #166534;',
      '}',
      '.' + P + '-orphan-right {',
      '  display: flex; align-items: center;',
      '  gap: 6px; margin-left: auto; flex-shrink: 0;',
      '}',
      '.' + P + '-orphan-field {',
      '  display: flex; flex-direction: column; align-items: flex-end;',
      '  min-width: 50px;',
      '}',
      '.' + P + '-orphan-field-label {',
      '  font-size: 10px; font-weight: 600; text-transform: uppercase;',
      '  letter-spacing: .04em; color: #9ca3af;',
      '}',
      '.' + P + '-orphan-field-value {',
      '  font-size: 13px; font-weight: 500; color: #1f2937;',
      '}',
      /* Detail panel */
      '.' + P + '-orphan-detail {',
      '  display: none; padding: 14px 20px 14px 46px;',
      '  border-top: 1px solid #f3f4f6;',
      '}',
      '.' + P + '-orphan-detail.is-open {',
      '  display: block;',
      '}',
      '.' + P + '-orphan-detail-grid {',
      '  display: grid; grid-template-columns: 1fr 1fr;',
      '  gap: 6px 24px; margin-bottom: 12px;',
      '}',
      '@media (max-width: 900px) {',
      '  .' + P + '-orphan-detail-grid { grid-template-columns: 1fr; }',
      '}',
      '.' + P + '-orphan-detail-row {',
      '  display: flex; gap: 8px; align-items: baseline;',
      '}',
      '.' + P + '-orphan-detail-label {',
      '  font-size: 11px; font-weight: 600; color: #6b7280;',
      '  text-transform: uppercase; letter-spacing: .04em;',
      '  min-width: 90px; flex-shrink: 0;',
      '}',
      '.' + P + '-orphan-detail-value {',
      '  font-size: 13px; color: #1f2937;',
      '}',
      /* Expanded state */
      '.' + P + '-orphan-card.is-expanded {',
      '  box-shadow: 0 4px 16px rgba(0,0,0,0.12), 0 1px 4px rgba(0,0,0,0.08);',
      '  border-radius: 8px; border: 1px solid #d1d5db;',
      '  margin-bottom: 10px;',
      '}',
      '.' + P + '-orphan-card.is-expanded .' + P + '-orphan-summary {',
      '  border-bottom: none; border-radius: 8px 8px 0 0;',
      '}',
      '.' + P + '-orphan-card.is-expanded .' + P + '-orphan-detail {',
      '  border-radius: 0 0 8px 8px;',
      '}',

      /* ── Fallback ungrouped orphan section at top of view ── */
      '.' + P + '-orphan-section {',
      '  margin: 0 0 16px; padding: 4px 0;',
      '}',
      '.' + P + '-orphan-header {',
      '  font-weight: 700; font-size: 13px; text-transform: uppercase;',
      '  letter-spacing: .04em; color: #166534; margin-bottom: 12px;',
      '  display: flex; align-items: center; gap: 8px;',
      '  padding-bottom: 10px;',
      '}',
      '.' + P + '-orphan-header::before {',
      '  content: "\\f067"; font-family: FontAwesome;',
      '  font-size: 11px; font-weight: 400;',
      '}',

      /* ── Connection field lists in edit modal ── */
      '.' + P + '-conn-list {',
      '  max-height: 180px; overflow-y: auto; border: 1px solid #d1d5db;',
      '  border-radius: 4px; padding: 6px 8px;',
      '}',
      '.' + P + '-conn-item {',
      '  display: flex; align-items: center; gap: 6px;',
      '  padding: 3px 0; font-size: 13px; cursor: pointer;',
      '}',
      '.' + P + '-conn-item label { cursor: pointer; }',
      '.' + P + '-conn-empty {',
      '  color: #9ca3af; font-size: 12px; font-style: italic;',
      '}',

      /* ── Edit modal overlay + dialog ── */
      '.' + P + '-modal-overlay {',
      '  position: fixed; inset: 0; z-index: 10000;',
      '  background: rgba(0,0,0,.45);',
      '  display: flex; align-items: center; justify-content: center;',
      '}',
      '.' + P + '-modal {',
      '  background: #fff; border-radius: 8px; width: 500px; max-width: 92vw;',
      '  max-height: 85vh; display: flex; flex-direction: column;',
      '  box-shadow: 0 8px 30px rgba(0,0,0,.25);',
      '}',
      '.' + P + '-modal-header {',
      '  display: flex; align-items: center; justify-content: space-between;',
      '  padding: 12px 16px; border-bottom: 1px solid #e5e7eb;',
      '}',
      '.' + P + '-modal-title {',
      '  font-size: 14px; font-weight: 700; color: #1f2937;',
      '}',
      '.' + P + '-modal-close {',
      '  background: none; border: none; font-size: 20px; cursor: pointer;',
      '  color: #6b7280; line-height: 1; padding: 0 4px;',
      '}',
      '.' + P + '-modal-close:hover { color: #111827; }',
      '.' + P + '-modal-body {',
      '  padding: 14px 16px; overflow-y: auto; flex: 1;',
      '}',
      '.' + P + '-modal-field {',
      '  margin-bottom: 10px;',
      '}',
      '.' + P + '-modal-label {',
      '  display: block; font-size: 11px; font-weight: 600;',
      '  color: #374151; margin-bottom: 3px;',
      '}',
      '.' + P + '-modal-input, .' + P + '-modal-select {',
      '  width: 100%; padding: 6px 8px; font-size: 13px;',
      '  border: 1px solid #d1d5db; border-radius: 4px;',
      '  box-sizing: border-box;',
      '}',
      '.' + P + '-modal-input:focus, .' + P + '-modal-select:focus {',
      '  outline: none; border-color: #3b82f6; box-shadow: 0 0 0 2px rgba(59,130,246,.15);',
      '}',
      '.' + P + '-modal-footer {',
      '  display: flex; justify-content: flex-end; gap: 8px;',
      '  padding: 10px 16px; border-top: 1px solid #e5e7eb;',
      '}',

      /* ── Edit + Cancel button styles ── */
      '.' + P + '-btn--edit {',
      '  background: #2563eb; color: #fff;',
      '}',
      '.' + P + '-btn--edit:hover { background: #1d4ed8; }',
      '.' + P + '-btn--cancel {',
      '  background: #e5e7eb; color: #374151;',
      '}',
      '.' + P + '-btn--cancel:hover { background: #d1d5db; }',

      /* ── In-context revision indicators ── */
      /* Worksheet rows that have a pending revision get a left-edge
         amber accent stripe so the affected line stands out at a glance
         even when the worksheet card is collapsed and you\'re scrolling
         a big quote. The stripe sits inside .scw-ws-card so it survives
         Knack re-renders alongside the rest of the card chrome. */
      '.scw-ws-card[' + INJECTED + '] {',
      '  position: relative;',
      '  box-shadow: inset 4px 0 0 #f59e0b;',
      '}',

      /* Pulse highlight applied briefly after click-to-navigate from
         the floating revision panel, so the eye lands on the right row. */
      '@keyframes scw-rev-pulse {',
      '  0%   { box-shadow: 0 0 0 0 rgba(245,158,11,0.55), inset 4px 0 0 #f59e0b; }',
      '  60%  { box-shadow: 0 0 0 8px rgba(245,158,11,0),    inset 4px 0 0 #f59e0b; }',
      '  100% { box-shadow: 0 0 0 0 rgba(245,158,11,0),      inset 4px 0 0 #f59e0b; }',
      '}',
      '.' + P + '-pulse {',
      '  animation: scw-rev-pulse 1.4s ease-out 1;',
      '}',

      /* Floating-panel cards: make rev cards inside the panel look
         clickable so users discover the navigation affordance. */
      '.' + P + '-bar-card {',
      '  cursor: pointer;',
      '  border-radius: 6px;',
      '  transition: transform 0.08s ease, box-shadow 0.12s ease;',
      '}',
      '.' + P + '-bar-card:hover {',
      '  transform: translateY(-1px);',
      '  box-shadow: 0 2px 8px rgba(0,0,0,0.08);',
      '}',
      '.' + P + '-bar-card:active {',
      '  transform: translateY(0);',
      '}',

      /* Group-header revision badges are also clickable shortcuts:
         click → expand the group + scroll to the first flagged row. */
      '.' + P + '-grp-badge[data-rev-nav="1"] {',
      '  cursor: pointer;',
      '}',
      '.' + P + '-grp-badge[data-rev-nav="1"]:hover {',
      '  filter: brightness(0.96);',
      '}',
    ].join('\n');

    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  }

  // ── HTML POST-PROCESSING ─────────────────────────────────

  /** Connection field labels whose values should use line breaks not commas */
  var CONN_LABELS = ['Connected Devices', 'Connected To', 'MDF/IDF'];

  /**
   * Post-process an injected HTML card element:
   * - Replace comma-delimited connection field values with <br> line breaks
   * - Remove max-width from the outer wrapper
   */
  function postProcessHtmlCard(el) {
    // Fix max-width on any wrapper divs
    var divs = el.querySelectorAll('div[style*="max-width"]');
    for (var di = 0; di < divs.length; di++) divs[di].style.maxWidth = '100%';

    // Find all table rows and check if the label cell matches a connection field
    var tds = el.querySelectorAll('td');
    for (var i = 0; i < tds.length; i++) {
      var td = tds[i];
      var text = (td.textContent || '').trim();
      // Check if this is a label cell for a connection field
      for (var ci = 0; ci < CONN_LABELS.length; ci++) {
        if (text === CONN_LABELS[ci]) {
          // Found a connection label — fix the sibling value cells in this row
          var tr = td.parentElement;
          if (!tr) break;
          var cells = tr.querySelectorAll('td');
          for (var j = 0; j < cells.length; j++) {
            if (cells[j] === td) continue; // skip the label cell
            cells[j].innerHTML = cells[j].innerHTML.replace(/,\s*/g, '<br>');
          }
          break;
        }
      }
    }
  }

  // ── DATA EXTRACTION ─────────────────────────────────────

  /**
   * Try to find the Knack model for a view.
   */
  function findModel(viewKey) {
    if (typeof Knack === 'undefined' || !Knack.models) return null;
    var keys = Object.keys(Knack.models);
    for (var i = 0; i < keys.length; i++) {
      var m = Knack.models[keys[i]];
      if (m && m.view && m.view.key === viewKey) return m;
    }
    return null;
  }

  /**
   * Extract records from a Knack model.
   */
  function extractRecords(model) {
    if (!model) return [];
    if (model.data) {
      if (Array.isArray(model.data)) return model.data;
      if (typeof model.data.toJSON === 'function') return model.data.toJSON();
      if (model.data.models && Array.isArray(model.data.models)) {
        return model.data.models.map(function (m) {
          return typeof m.toJSON === 'function' ? m.toJSON() : m.attributes || m;
        });
      }
    }
    return [];
  }

  /**
   * Build connection options from view_3505 Knack model records.
   * Returns { bidMdfIdf: [{id, identifier}], bidConnDevice: [...], bidConnTo: [...] }
   */
  /**
   * Build a set of camera/reader IDs already claimed as Connected Devices
   * by any pending change request.  Excludes selfId so the current item's
   * own selections still appear.
   */
  function buildPendingClaimedSet(selfId) {
    var claimed = {};
    var crApi = window.SCW && window.SCW.bidReview && window.SCW.bidReview.changeRequests;
    if (!crApi || typeof crApi.getPending !== 'function') return claimed;
    var pending = crApi.getPending();
    var pkeys = Object.keys(pending);
    for (var pk = 0; pk < pkeys.length; pk++) {
      var items = pending[pkeys[pk]].items || [];
      for (var ii = 0; ii < items.length; ii++) {
        var it = items[ii];
        if (selfId && (it.bidRecordId === selfId || it.rowId === selfId)) continue;
        var reqIds = (it.requested && it.requested.bidConnDeviceIds) || [];
        for (var qi = 0; qi < reqIds.length; qi++) claimed[reqIds[qi]] = true;
      }
    }
    return claimed;
  }

  function buildConnOptions(viewId, opts) {
    var TAG = '[SCW-connOpts]';
    var isAdd = opts && opts.isAdd;
    var selfId = opts && opts.selfId;
    var model = findModel(viewId || CFG.targetViews[0]);
    var records = extractRecords(model);
    var devMap = {}, toMap = {};
    var foundCamReaderFromModel = false;

    // Build claimed set from pending change requests
    var pendingClaimed = buildPendingClaimedSet(selfId);
    var pClaimedKeys = Object.keys(pendingClaimed);
    if (pClaimedKeys.length) SCW.debug(TAG, 'pendingClaimed:', pClaimedKeys);

    SCW.debug(TAG, 'model records:', records.length, isAdd ? '(ADD mode)' : '');

    for (var i = 0; i < records.length; i++) {
      var rec = records[i];
      var label = stripHtml(rec.field_2365 || rec.field_2379 || '') || rec.id;

      // Connected Device targets: only camera/reader items (proposalBucket = CAM_READER_BUCKET_ID)
      var isCamReaderItem = false;
      var matchedBy = '';
      // Strategy 1: _raw array
      var bucketRaw = rec['field_2366_raw'];
      if (Array.isArray(bucketRaw)) {
        for (var bi = 0; bi < bucketRaw.length; bi++) {
          if (bucketRaw[bi] && bucketRaw[bi].id === CAM_READER_BUCKET_ID) { isCamReaderItem = true; matchedBy = 'field_2366_raw'; break; }
        }
      }
      // Strategy 2: HTML string
      if (!isCamReaderItem) {
        var bucketHtml = rec.field_2366 || '';
        if (typeof bucketHtml === 'string' && bucketHtml.indexOf(CAM_READER_BUCKET_ID) !== -1) {
          isCamReaderItem = true; matchedBy = 'field_2366 HTML';
        }
      }
      if (isCamReaderItem) {
        foundCamReaderFromModel = true;
        // For ADD items, skip records where field_2381 (Connected To) is populated
        var connToPopulated = false;
        if (isAdd) {
          var ct2381Raw = rec['field_2381_raw'];
          if (Array.isArray(ct2381Raw) && ct2381Raw.length && ct2381Raw[0].id) {
            connToPopulated = true;
          } else {
            var ct2381Html = stripHtml(rec.field_2381 || '');
            if (ct2381Html) connToPopulated = true;
          }
        }
        if (isAdd && connToPopulated) {
          SCW.debug(TAG, 'Skipping (field_2381 populated):', label, rec.id);
        } else if (pendingClaimed[rec.id]) {
          SCW.debug(TAG, 'Skipping (claimed by pending CR):', label, rec.id);
        } else {
          SCW.debug(TAG, 'Strategy 1-2 (model):', matchedBy, '→', label, rec.id);
          if (!devMap[rec.id]) devMap[rec.id] = { id: rec.id, identifier: label };
        }
      }

      // Connected To: only items where field_2374 (bidMapConn) = Yes
      var mapConn = stripHtml(rec.field_2374 || '');
      if (/^yes$/i.test(mapConn) && !toMap[rec.id]) {
        toMap[rec.id] = { id: rec.id, identifier: label };
      }

      // Also include existing connection targets as options
      var devRaw = rec['field_2380_raw'];
      if (Array.isArray(devRaw)) {
        for (var d = 0; d < devRaw.length; d++) {
          var dr = devRaw[d];
          if (dr && dr.id && !devMap[dr.id]) {
            devMap[dr.id] = { id: dr.id, identifier: stripHtml(dr.identifier || dr.id) };
          }
        }
      }
      var toRaw = rec['field_2381_raw'];
      if (Array.isArray(toRaw)) {
        for (var t = 0; t < toRaw.length; t++) {
          var tr = toRaw[t];
          if (tr && tr.id && !toMap[tr.id]) {
            toMap[tr.id] = { id: tr.id, identifier: stripHtml(tr.identifier || tr.id) };
          }
        }
      }
    }

    // Strategy 3: DOM scraping — field_2366 is a hidden column NOT in the Knack model.
    // The worksheet puts field cells on tr[data-scw-worksheet] rows; the record ID is
    // on the next sibling tr.scw-ws-row.
    if (!foundCamReaderFromModel) {
      SCW.debug(TAG, 'Strategy 3 (DOM scraping): model had no bucket data, scraping table…');
      var wsView = CFG.targetViews[0];
      var $wsTbl = $('#' + wsView + ' table.kn-table');
      if ($wsTbl.length) {
        $wsTbl.find('tbody tr[data-scw-worksheet]').each(function () {
          var dataTr = this;
          var nextTr = dataTr.nextElementSibling;
          var rowId = (nextTr && nextTr.id) ? nextTr.id : '';
          if (!rowId) return;
          var bucketCell = dataTr.querySelector('td.field_2366');
          if (bucketCell) {
            var connSpan = bucketCell.querySelector('span[data-kn="connection-value"]');
            if (connSpan && connSpan.className && connSpan.className.indexOf(CAM_READER_BUCKET_ID) !== -1) {
              // For ADD items, skip if field_2381 (Connected To) is populated
              if (isAdd) {
                var ctCell = dataTr.querySelector('td.field_2381');
                if (ctCell) {
                  var ctSpan = ctCell.querySelector('span[data-kn="connection-value"]');
                  if (ctSpan) {
                    SCW.debug(TAG, 'Strategy 3 skip (field_2381 populated):', rowId);
                    return; // jQuery .each() continue
                  }
                }
              }
              if (pendingClaimed[rowId]) {
                SCW.debug(TAG, 'Strategy 3 skip (claimed by pending CR):', rowId);
              } else if (!devMap[rowId]) {
                var nameCell = dataTr.querySelector('td.field_2365') || dataTr.querySelector('td.field_2379');
                var rowLabel = nameCell ? (nameCell.textContent || '').trim() : rowId;
                SCW.debug(TAG, 'Strategy 3 hit:', rowLabel, rowId);
                devMap[rowId] = { id: rowId, identifier: rowLabel };
              }
            }
          }
        });
      }
    }

    // Strategy 4+5: revision records (view_3823) — field_2698 direct, then JSON payload
    var revModel = findModel(CFG.revisionView);
    var revRecords = extractRecords(revModel);
    SCW.debug(TAG, 'revision records:', revRecords.length);
    for (var rri = 0; rri < revRecords.length; rri++) {
      var rr = revRecords[rri];
      var revBucketId = '';
      var revSource = '';
      // Strategy 4: field_2698 (direct bucket ID on revision record)
      var revBucket698 = rr['field_2698_raw'];
      if (Array.isArray(revBucket698) && revBucket698.length && revBucket698[0].id) {
        revBucketId = revBucket698[0].id;
        revSource = 'field_2698_raw';
      }
      if (!revBucketId) {
        var revBucket698Html = rr.field_2698 || '';
        if (typeof revBucket698Html === 'string') {
          var bm = revBucket698Html.match(/class="([0-9a-f]{24})"/i);
          if (bm) { revBucketId = bm[1]; revSource = 'field_2698 HTML'; }
        }
      }
      // Strategy 5: JSON payload parsing
      if (!revBucketId) {
        var jsonStr = stripHtml(rr[CFG.changeJsonField] || '');
        if (jsonStr) {
          try {
            var rj = JSON.parse(jsonStr);
            if (rj.proposalBucketId) { revBucketId = rj.proposalBucketId; revSource = 'JSON proposalBucketId'; }
          } catch (e) { /* skip */ }
        }
      }
      if (revBucketId === CAM_READER_BUCKET_ID) {
        var rlabel = rr.id;
        var rjStr = stripHtml(rr[CFG.changeJsonField] || '');
        if (rjStr) {
          try {
            var rjData = JSON.parse(rjStr);
            rlabel = rjData.displayLabel || rjData.productName || rr.id;
          } catch (e) { /* skip */ }
        }
        if (pendingClaimed[rr.id]) {
          SCW.debug(TAG, 'Strategy 4-5 skip (claimed by pending CR):', rlabel, rr.id);
        } else {
          SCW.debug(TAG, 'Strategy 4-5 (revision):', revSource, '→', rlabel, rr.id);
          if (!devMap[rr.id]) devMap[rr.id] = { id: rr.id, identifier: rlabel };
        }
      }
    }

    // Strategy 6: unsaved pending add items from the bid review grid
    var crApi = window.SCW && window.SCW.bidReview && window.SCW.bidReview.changeRequests;
    if (crApi && typeof crApi.getPending === 'function') {
      var pending = crApi.getPending();
      var pkgIds = Object.keys(pending);
      for (var pi = 0; pi < pkgIds.length; pi++) {
        var pkgItems = pending[pkgIds[pi]].items || [];
        for (var pii = 0; pii < pkgItems.length; pii++) {
          var pItem = pkgItems[pii];
          if (pItem.addToBid && pItem.proposalBucketId === CAM_READER_BUCKET_ID) {
            var pLabel = pItem.displayLabel || pItem.productName || pItem.rowId;
            var pId = pItem.sowItemId || pItem.rowId;
            if (pId && pendingClaimed[pId]) {
              SCW.debug(TAG, 'Strategy 6 skip (claimed by pending CR):', pLabel, pId);
            } else if (pId && !devMap[pId]) {
              SCW.debug(TAG, 'Strategy 6 (pending):', pLabel, pId);
              devMap[pId] = { id: pId, identifier: pLabel };
            }
          }
        }
      }
    }

    // MDF/IDF options — pull from view_3617 (MDF/IDF location records)
    var mdfMap = {};
    var mdfModel = findModel(MDF_IDF_VIEW);
    var mdfRecords = extractRecords(mdfModel);
    for (var mi = 0; mi < mdfRecords.length; mi++) {
      var mr = mdfRecords[mi];
      if (!mr.id || mdfMap[mr.id]) continue;
      var mdfLabel = stripHtml(mr.field_1642 || '') || mr.id;
      mdfMap[mr.id] = { id: mr.id, identifier: mdfLabel };
    }

    // Convert maps to sorted arrays
    function vals(map) {
      var arr = [];
      var keys = Object.keys(map);
      for (var k = 0; k < keys.length; k++) arr.push(map[keys[k]]);
      arr.sort(function (a, b) { return a.identifier.localeCompare(b.identifier); });
      return arr;
    }

    var result = { bidMdfIdf: vals(mdfMap), bidConnDevice: vals(devMap), bidConnTo: vals(toMap) };
    SCW.debug(TAG, 'RESULT → connDevice:', result.bidConnDevice.length,
      'connTo:', result.bidConnTo.length, 'mdfIdf:', result.bidMdfIdf.length, result);
    return result;
  }

  /**
   * Extract the survey-item record ID from a revision record's field_2644.
   * Tries _raw first (array of {id, identifier}), then parses the HTML string.
   */
  function getSurveyItemId(record) {
    var raw = record[CFG.surveyItemField + '_raw'];
    if (Array.isArray(raw) && raw.length && raw[0].id) return raw[0].id;
    // Fallback: parse connection HTML — look for 24-char hex in class attr
    var html = record[CFG.surveyItemField];
    if (typeof html === 'string') {
      var m = html.match(/class="([0-9a-f]{24})"/i);
      if (m) return m[1];
    }
    return null;
  }

  /**
   * Strip HTML tags from a value.
   */
  function stripHtml(v) {
    if (typeof v !== 'string') return String(v == null ? '' : v);
    return v.replace(/<[^>]*>/g, '').trim();
  }

  /**
   * Escape HTML special characters for safe injection.
   */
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
   * Build self-contained HTML card from a revision JSON object.
   * Mirrors change-requests.js buildItemHtml() so the stored card
   * renders identically whether it was created from the bid grid
   * or from the revision edit modal.
   */
  function buildRevisionHtml(data) {
    // Determine action type
    var action = data.removeFromBid ? 'remove' : data.addToBid ? 'add' : 'revise';
    var palette = action === 'add'    ? { color: '#16a34a', bg: '#f0fdf4', border: '#16a34a33', badge: '#dcfce7', badgeText: '#166534', label: 'ADD' }
                : action === 'remove' ? { color: '#dc2626', bg: '#fef2f2', border: '#dc262633', badge: '#fee2e2', badgeText: '#991b1b', label: 'REMOVE' }
                :                       { color: '#3b82f6', bg: '#eff6ff', border: '#3b82f633', badge: '#dbeafe', badgeText: '#1e40af', label: 'REVISE' };

    var r = data.requested || {};
    var c = data.current   || {};

    // Detect a Product (productName) from→to change so we can suppress
    // the redundant "— productName" suffix in the header (otherwise the
    // em-dash reads as ambiguous old/new). Buildup mirrors the field
    // diff loop below, just for productName.
    var hasProductChange = false;
    if (r.productName != null && c.productName != null
        && String(r.productName).trim() !== ''
        && String(c.productName).trim() !== String(r.productName).trim()) {
      hasProductChange = true;
    }

    var h = [];
    h.push('<div style="font-family:system-ui,-apple-system,sans-serif;font-size:13px;color:#1e293b;max-width:600px;">');
    h.push('<div style="background:' + palette.bg + ';border:1px solid ' + palette.border + ';border-radius:6px;padding:10px 14px;">');

    // Badge + item header
    h.push('<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">');
    h.push('<span style="display:inline-block;padding:1px 6px;border-radius:3px;background:' + palette.badge + ';color:' + palette.badgeText + ';font-size:10px;font-weight:700;letter-spacing:0.5px;">' + palette.label + '</span>');
    h.push('<span style="font-weight:600;font-size:13px;">' + escHtml(data.displayLabel || data.productName || 'Item') + '</span>');
    if (!hasProductChange && data.productName && data.displayLabel && data.productName !== data.displayLabel) {
      h.push('<span style="color:#64748b;font-size:12px;">&mdash; ' + escHtml(data.productName) + '</span>');
    }
    h.push('</div>');

    if (action === 'remove') {
      if (data.changeNotes) {
        h.push('<div style="font-size:12px;color:#64748b;font-style:italic;">&ldquo;' + escHtml(data.changeNotes) + '&rdquo;</div>');
      }
    } else {
      // Build field changes from EDIT_FIELDS (only show actual changes)
      var fieldRows = [];
      for (var fi = 0; fi < EDIT_FIELDS.length; fi++) {
        var d = EDIT_FIELDS[fi];
        var toVal = r[d.key];
        if (toVal == null || toVal === '') continue;
        var fromVal = c[d.key];
        // Skip fields where requested equals current (no actual change)
        if (fromVal != null && String(toVal).trim() === String(fromVal).trim()) continue;
        var isCurrency = d.key === 'rate';
        var isConn = d.type === 'connection';
        var fromStr = fromVal != null && fromVal !== '' ? escHtml(isCurrency ? fmtCurrencyHtml(fromVal) : String(fromVal)) : '&mdash;';
        var toStr = escHtml(isCurrency ? fmtCurrencyHtml(toVal) : String(toVal));
        if (isConn) {
          fromStr = fromStr.replace(/,\s*/g, '<br>');
          toStr = toStr.replace(/,\s*/g, '<br>');
        }
        fieldRows.push({ key: d.key, label: d.label, fromStr: fromStr, toStr: toStr });
      }

      // Hoist a Product change to the top — biggest swap should read first.
      fieldRows.sort(function (a, b) {
        if (a.key === 'productName' && b.key !== 'productName') return -1;
        if (b.key === 'productName' && a.key !== 'productName') return 1;
        return 0;
      });

      if (fieldRows.length) {
        h.push('<table style="width:100%;border-collapse:collapse;font-size:12px;">');
        for (var ri = 0; ri < fieldRows.length; ri++) {
          var fr = fieldRows[ri];
          var isProductRow = (fr.key === 'productName');
          var rowSize = isProductRow ? '13px' : '12px';
          var labelWeight = isProductRow ? '700' : '500';
          var toWeight = isProductRow ? '700' : '600';
          h.push('<tr>');
          h.push('<td style="padding:3px 8px 3px 0;color:#475569;white-space:nowrap;font-weight:' + labelWeight + ';font-size:' + rowSize + ';">' + escHtml(fr.label) + '</td>');
          if (action === 'revise') {
            h.push('<td style="padding:3px 8px;color:#94a3b8;text-decoration:line-through;font-size:' + rowSize + ';">' + fr.fromStr + '</td>');
            h.push('<td style="padding:3px 0;color:#94a3b8;font-size:' + rowSize + ';">&rarr;</td>');
          }
          h.push('<td style="padding:3px 8px;font-weight:' + toWeight + ';color:' + palette.color + ';font-size:' + rowSize + ';">' + fr.toStr + '</td>');
          h.push('</tr>');
        }
        h.push('</table>');
      }

      if (data.changeNotes) {
        h.push('<div style="font-size:12px;color:#64748b;font-style:italic;margin-top:6px;border-top:1px solid ' + palette.border + ';padding-top:4px;">&ldquo;' + escHtml(data.changeNotes) + '&rdquo;</div>');
      }
    }

    h.push('</div>');
    h.push('</div>');
    return h.join('');
  }

  /**
   * Build a revision entry from a raw record.
   */
  function buildRevEntry(rec) {
    var changeHtml = rec[CFG.changeHtmlField] || '';
    if (typeof changeHtml === 'string') changeHtml = changeHtml.trim();

    var changes = [];
    if (!changeHtml) {
      var fKeys = Object.keys(CFG.fields);
      for (var fi = 0; fi < fKeys.length; fi++) {
        var fd = CFG.fields[fKeys[fi]];
        var val = stripHtml(rec[fd.key] || '');
        if (!val || val === '&nbsp;' || val === '\u00a0') continue;
        if (fKeys[fi] === 'existing' || fKeys[fi] === 'exterior' || fKeys[fi] === 'plenum') {
          if (/^no$/i.test(val)) continue;
        }
        changes.push({ label: fd.label, value: val });
      }
    }

    var editHref = '';
    var domRow = document.getElementById(rec.id);
    if (domRow) {
      var link = domRow.querySelector('a.kn-link-page');
      if (link) editHref = link.getAttribute('href') || '';
    }

    // Parse JSON item data for editing
    var changeJson = null;
    var jsonRaw = rec[CFG.changeJsonField] || '';
    if (typeof jsonRaw === 'string') jsonRaw = stripHtml(jsonRaw).trim();
    if (jsonRaw) {
      try { changeJson = JSON.parse(jsonRaw); } catch (e) {
        console.warn('[BidRevInject] Failed to parse JSON for', rec.id, e);
      }
    }

    return {
      id: rec.id,
      parentRequestId: rec._parentRequestId || '',
      parentRequestLabel: rec._parentRequestLabel || '',
      editHref: editHref,
      changeHtml: changeHtml,
      changeJson: changeJson,
      changes: changes,
    };
  }

  /**
   * Read revision records from view_3823's Knack model AND DOM table.
   * DOM scraping is the primary source (most reliable for field_2695/2696 data);
   * model data supplements any records not found in the DOM.
   * Returns { map: surveyItemId → [entry], orphaned: [entry] }
   * Orphaned = records with no survey item connection (e.g. Add requests).
   */
  function buildRevisionMap() {
    // Always try DOM first — most reliable for rich-text / JSON fields
    var domRecords = scrapeFromDom();
    SCW.debug('[BidRevInject] DOM-scraped records:', domRecords.length);

    // Supplement with model data for records not found in the DOM
    var seen = {};
    for (var di = 0; di < domRecords.length; di++) {
      if (domRecords[di].id) seen[domRecords[di].id] = true;
    }

    var model = findModel(CFG.revisionView);
    var modelRecords = extractRecords(model);
    SCW.debug('[BidRevInject] Model records:', modelRecords.length);

    var records = domRecords.slice();
    for (var mi = 0; mi < modelRecords.length; mi++) {
      var mr = modelRecords[mi];
      if (mr.id && !seen[mr.id]) {
        records.push(mr);
        seen[mr.id] = true;
      }
    }
    SCW.debug('[BidRevInject] Total records (merged):', records.length);

    var map = {};
    var orphaned = [];
    for (var i = 0; i < records.length; i++) {
      var rec = records[i];
      var siId = getSurveyItemId(rec);
      var entry = buildRevEntry(rec);

      SCW.debug('[BidRevInject] Record', rec.id,
                  '| surveyItemId:', siId,
                  '| hasHtml:', !!entry.changeHtml,
                  '| hasJson:', !!entry.changeJson,
                  '| changes:', entry.changes.length);

      if (!siId) {
        // No survey item connection — orphaned add request
        entry.surveyItemId = '';
        orphaned.push(entry);
        continue;
      }

      entry.surveyItemId = siId;
      if (!map[siId]) map[siId] = [];
      map[siId].push(entry);
    }
    SCW.debug('[BidRevInject] Revision map:', Object.keys(map).length,
                'matched,', orphaned.length, 'orphaned');
    return { map: map, orphaned: orphaned };
  }

  /**
   * Scrape records from the view_3823 DOM table.
   * Works even when view_3823 is display:none — elements still exist in DOM.
   */
  function scrapeFromDom() {
    var viewEl = document.getElementById(CFG.revisionView);
    if (!viewEl) { SCW.debug('[BidRevInject] View element not found for', CFG.revisionView); return []; }
    var table = viewEl.querySelector('table.kn-table-table') || viewEl.querySelector('table.kn-table');
    if (!table) { SCW.debug('[BidRevInject] No DOM table for', CFG.revisionView); return []; }
    var rows = table.querySelectorAll('tbody > tr');
    if (!rows.length) rows = table.querySelectorAll('tr');
    SCW.debug('[BidRevInject] DOM table rows found:', rows.length);
    var records = [];
    for (var i = 0; i < rows.length; i++) {
      var tr = rows[i];
      var trId = tr.id || tr.getAttribute('data-record-id') || '';
      if (!trId) continue;
      var rec = { id: trId };
      // Extract field_2644 (survey item connection — blank = ADD)
      var siCell = tr.querySelector('td.' + CFG.surveyItemField);
      if (siCell) {
        var span = siCell.querySelector('span[data-kn="connection-value"]');
        if (!span) span = siCell.querySelector('span.kn-detail-body__value');
        if (!span) span = siCell.querySelector('span[class]');
        if (span) {
          // Knack puts the record ID as the span's class name
          var spanClass = (span.className || '').trim();
          var connId = '';
          if (/^[0-9a-f]{24}$/i.test(spanClass)) {
            connId = spanClass;
          } else {
            // Try to find a 24-char hex ID in any attribute
            var m2 = (siCell.innerHTML || '').match(/[0-9a-f]{24}/i);
            if (m2) connId = m2[0];
          }
          if (connId) {
            rec[CFG.surveyItemField + '_raw'] = [{ id: connId, identifier: span.textContent.trim() }];
          }
        }
      }
      // Extract field_2643 (parent revision request connection)
      var prCell = tr.querySelector('td.field_2643');
      if (prCell) {
        var prSpan = prCell.querySelector('span[data-kn="connection-value"]');
        if (prSpan) {
          var prClass = (prSpan.className || '').trim();
          if (/^[0-9a-f]{24}$/i.test(prClass)) {
            rec._parentRequestId = prClass;
            rec._parentRequestLabel = (prSpan.textContent || '').trim();
          }
        }
      }
      // Extract each data field
      var fKeys = Object.keys(CFG.fields);
      for (var fi = 0; fi < fKeys.length; fi++) {
        var fd = CFG.fields[fKeys[fi]];
        var cell = tr.querySelector('td.' + fd.key);
        if (cell) rec[fd.key] = cell.textContent.trim();
      }
      // Extract pre-built HTML field (rich text — keep innerHTML)
      var htmlCell = tr.querySelector('td.' + CFG.changeHtmlField);
      if (htmlCell) rec[CFG.changeHtmlField] = htmlCell.innerHTML.trim();
      // Extract JSON data field
      var jsonCell = tr.querySelector('td.' + CFG.changeJsonField);
      if (jsonCell) rec[CFG.changeJsonField] = jsonCell.textContent.trim();
      records.push(rec);
    }
    return records;
  }

  // ── DOM INJECTION ───────────────────────────────────────

  /**
   * Find the worksheet card wrapper for a given record ID in the target view.
   * The device-worksheet transform puts the record ID on the scw-ws-row <tr>
   * itself (not the original data <tr>).  The card lives inside that row.
   * Uses attribute selector because Knack IDs start with digits (invalid for #).
   */
  function findCardForRecord(viewEl, recordId) {
    var wsTr = viewEl.querySelector('tr.scw-ws-row[id="' + recordId + '"]');
    if (!wsTr) return null;
    return wsTr.querySelector('.scw-ws-card') || null;
  }

  /**
   * Build the badge element: colored action icon matching revision type.
   * Mirrors view_3586's scw-scr-action-btn style.
   * @param {Array} revisions — array of revision objects for this row
   */
  function makeBadge(revisions) {
    var action = 'revise';
    if (revisions.length) {
      var json = revisions[0].changeJson;
      if (json && typeof json === 'string') { try { json = JSON.parse(json); } catch (e) { json = null; } }
      if (json && json.action) action = json.action;
    }

    var iconCls = action === 'add'    ? 'fa-plus'
                : action === 'remove' ? 'fa-minus-circle'
                :                       'fa-pencil';
    var colorCls = action === 'add'    ? 'scw-scr-action-btn--add'
                 : action === 'remove' ? 'scw-scr-action-btn--remove'
                 :                       'scw-scr-action-btn--revise';

    var btn = document.createElement('button');
    btn.className = 'scw-scr-action-btn ' + colorCls;
    btn.type = 'button';
    btn.innerHTML = '<i class="fa ' + iconCls + '" style="font-size:14px;"></i>';
    btn.title = revisions.length + ' revision' + (revisions.length !== 1 ? 's' : '') + ' — click to expand';
    return btn;
  }

  // ── EDIT MODAL ──────────────────────────────────────────

  var MODAL_ID = 'scw-rev-edit-overlay';

  function closeEditModal() {
    var el = document.getElementById(MODAL_ID);
    if (el) el.remove();
  }

  /**
   * Open an edit modal pre-filled from the revision JSON.
   * Connection fields render as radio/checkbox lists matching the
   * comparison bid grid behavior.  On save the modified payload includes
   * both identifiers and IDs for every connection field.
   */
  function openEditModal(revisionId, jsonData, wrapEl, jsonRef) {
    closeEditModal();
    var data = jsonData || {};

    // Build connection options from view_3505 + view_3617
    var isAddItem = !!(data.addToBid || data.action === 'add');
    var selfRowId = data.rowId || data.sowItemId || '';
    var connOpts = buildConnOptions(null, { isAdd: isAddItem, selfId: selfRowId });

    // Derive field visibility from proposal bucket (mirrors init.js logic)
    var bucketId = data.proposalBucketId || '';
    var isCamReader = bucketId === CAM_READER_BUCKET_ID;
    // Check if the item has connection data (mapConnections equivalent)
    var hasConnData = !!(data.bidConnDevice || data.bidConnTo
      || (data.requested && (data.requested.bidConnDevice || data.requested.bidConnTo))
      || (data.current   && (data.current.bidConnDevice   || data.current.bidConnTo)));
    var vis = {
      qty:        true,
      cabling:    isCamReader,
      connDevice: hasConnData && !isCamReader,
    };

    var overlay = document.createElement('div');
    overlay.id = MODAL_ID;
    overlay.className = P + '-modal-overlay';
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeEditModal(); });

    var modal = document.createElement('div');
    modal.className = P + '-modal';

    // Header
    var header = document.createElement('div');
    header.className = P + '-modal-header';
    var title = document.createElement('div');
    title.className = P + '-modal-title';
    title.textContent = 'Edit Revision \u2014 ' + (data.displayLabel || data.productName || 'Item');
    header.appendChild(title);
    var closeBtn = document.createElement('button');
    closeBtn.className = P + '-modal-close';
    closeBtn.textContent = '\u00d7';
    closeBtn.addEventListener('click', closeEditModal);
    header.appendChild(closeBtn);
    modal.appendChild(header);

    // Body — build inputs from EDIT_FIELDS
    var body = document.createElement('div');
    body.className = P + '-modal-body';

    // Merge current + requested for pre-fill (requested wins)
    var current   = data.current   || {};
    var requested = data.requested || {};
    // Some revision records store revised values in data.fields (object or array)
    // rather than data.requested. Normalize into a flat lookup.
    var fieldsLookup = {};
    if (data.fields) {
      if (Array.isArray(data.fields)) {
        for (var fli = 0; fli < data.fields.length; fli++) {
          var fl = data.fields[fli];
          if (fl && fl.key && fl.value != null) fieldsLookup[fl.key] = fl.value;
        }
      } else if (typeof data.fields === 'object') {
        fieldsLookup = data.fields;
      }
    }
    SCW.debug('[BidRevInject] Edit modal data keys:', Object.keys(data),
      '| requested keys:', Object.keys(requested),
      '| current keys:', Object.keys(current),
      '| fields type:', Array.isArray(data.fields) ? 'array(' + data.fields.length + ')' : typeof data.fields,
      '| fieldsLookup keys:', Object.keys(fieldsLookup));
    var prefill = {};
    var prefillIds = {};
    for (var pi = 0; pi < EDIT_FIELDS.length; pi++) {
      var pk = EDIT_FIELDS[pi].key;
      // Priority: requested > fieldsLookup > top-level data > current
      if (requested[pk] != null) prefill[pk] = requested[pk];
      else if (fieldsLookup[pk] != null) prefill[pk] = fieldsLookup[pk];
      else if (data[pk] != null) prefill[pk] = data[pk];
      else if (current[pk] != null) prefill[pk] = current[pk];
      // Pre-fill IDs for connection fields
      if (EDIT_FIELDS[pi].idsKey) {
        var ik = EDIT_FIELDS[pi].idsKey;
        if (requested[ik] && requested[ik].length) prefillIds[pk] = requested[ik];
        else if (fieldsLookup[ik] && fieldsLookup[ik].length) prefillIds[pk] = fieldsLookup[ik];
        else if (data[ik] && data[ik].length) prefillIds[pk] = data[ik];
        else if (current[ik] && current[ik].length) prefillIds[pk] = current[ik];
      }
    }

    var inputs = {};
    for (var fi = 0; fi < EDIT_FIELDS.length; fi++) {
      var fd = EDIT_FIELDS[fi];

      // Skip fields hidden by proposal bucket visibility rules
      if (fd.visKey && !vis[fd.visKey]) continue;

      var val = prefill[fd.key] != null ? String(prefill[fd.key]) : '';

      // Skip empty non-essential fields to keep modal compact
      if (fd.type !== 'connection') {
        if (!val && fd.type === 'select') continue;
        if (!val && fd.key !== 'productName' && fd.key !== 'qty' && fd.key !== 'rate') continue;
      }

      var fRow = document.createElement('div');
      fRow.className = P + '-modal-field';
      var label = document.createElement('label');
      label.className = P + '-modal-label';
      label.textContent = fd.label;
      fRow.appendChild(label);

      var inp;
      if (fd.type === 'connection') {
        // ── Connection field: radio (single) or checkbox (multi) list ──
        var recs = connOpts[fd.key] || [];
        var curIds = prefillIds[fd.key] || [];
        // If we have label text but no IDs, resolve labels → IDs by matching options
        if (!curIds.length && prefill[fd.key]) {
          var labelStr = String(prefill[fd.key]);
          var labels = labelStr.split(',');
          var resolved = [];
          for (var li = 0; li < labels.length; li++) {
            var needle = labels[li].trim();
            if (!needle) continue;
            for (var ri2 = 0; ri2 < recs.length; ri2++) {
              if (recs[ri2].identifier === needle) { resolved.push(recs[ri2].id); break; }
            }
          }
          if (resolved.length) {
            curIds = resolved;
            prefillIds[fd.key] = resolved;
            SCW.debug('[SCW-connOpts] Resolved labels→IDs for', fd.key, ':', labels, '→', resolved);
          }
        }
        // Ensure already-selected IDs appear in the options (even if buildConnOptions missed them)
        if (curIds.length) {
          var curLabels = (prefill[fd.key] || '').split(',');
          var recsById = {};
          for (var rx = 0; rx < recs.length; rx++) recsById[recs[rx].id] = true;
          for (var cx = 0; cx < curIds.length; cx++) {
            if (!recsById[curIds[cx]]) {
              var cLabel = (curLabels[cx] || '').trim() || curIds[cx];
              recs.push({ id: curIds[cx], identifier: cLabel });
            }
          }
        }
        inp = document.createElement('div');
        inp.className = P + '-conn-list';

        if (!recs.length) {
          var emptyMsg = document.createElement('span');
          emptyMsg.className = P + '-conn-empty';
          emptyMsg.textContent = 'No available records';
          inp.appendChild(emptyMsg);
        }

        for (var ri = 0; ri < recs.length; ri++) {
          var rec = recs[ri];
          var item = document.createElement('div');
          item.className = P + '-conn-item';

          var ctrl = document.createElement('input');
          if (fd.single) {
            ctrl.type = 'radio';
            ctrl.name = P + '-radio-' + fd.key;
          } else {
            ctrl.type = 'checkbox';
          }
          ctrl.value = rec.id;
          ctrl.id = P + '-conn-' + fd.key + '-' + ri;
          // Check if this option is currently selected
          for (var ci = 0; ci < curIds.length; ci++) {
            if (curIds[ci] === rec.id) { ctrl.checked = true; break; }
          }
          item.appendChild(ctrl);

          var ctrlLabel = document.createElement('label');
          ctrlLabel.setAttribute('for', ctrl.id);
          ctrlLabel.textContent = rec.identifier || rec.id;
          item.appendChild(ctrlLabel);
          inp.appendChild(item);
        }

        inputs[fd.key] = inp;
        fRow.appendChild(inp);
        body.appendChild(fRow);
      } else if (fd.type === 'select') {
        inp = document.createElement('select');
        inp.className = P + '-modal-select';
        for (var oi = 0; oi < fd.options.length; oi++) {
          var opt = document.createElement('option');
          opt.value = fd.options[oi];
          opt.textContent = fd.options[oi] || '\u2014';
          inp.appendChild(opt);
        }
        inp.value = val;
        inputs[fd.key] = inp;
        fRow.appendChild(inp);
        body.appendChild(fRow);
      } else if (fd.multiline) {
        inp = document.createElement('textarea');
        inp.className = P + '-modal-input';
        inp.rows = 3;
        inp.value = val;
        inputs[fd.key] = inp;
        fRow.appendChild(inp);
        body.appendChild(fRow);
      } else {
        inp = document.createElement('input');
        inp.type = fd.type === 'number' ? 'number' : 'text';
        inp.className = P + '-modal-input';
        if (fd.type === 'number') inp.setAttribute('step', 'any');
        inp.value = val;
        inputs[fd.key] = inp;
        fRow.appendChild(inp);
        body.appendChild(fRow);
      }
    }

    // Notes
    var notesRow = document.createElement('div');
    notesRow.className = P + '-modal-field';
    var notesLabel = document.createElement('label');
    notesLabel.className = P + '-modal-label';
    notesLabel.textContent = 'Notes';
    notesRow.appendChild(notesLabel);
    var notesInput = document.createElement('textarea');
    notesInput.className = P + '-modal-input';
    notesInput.rows = 2;
    notesInput.placeholder = 'Optional notes about changes\u2026';
    notesRow.appendChild(notesInput);
    body.appendChild(notesRow);
    modal.appendChild(body);

    // ── Collect ONLY modified values from the form (skip unchanged) ──
    function collectModified() {
      var modified = {};
      for (var k = 0; k < EDIT_FIELDS.length; k++) {
        var d = EDIT_FIELDS[k];
        if (!inputs[d.key]) continue;

        if (d.type === 'connection') {
          var container = inputs[d.key];
          var selIds = [], selLabels = [];

          if (d.single) {
            var checked = container.querySelector('input[type="radio"]:checked');
            if (checked) {
              selIds.push(checked.value);
              var lbl = container.querySelector('label[for="' + checked.id + '"]');
              selLabels.push(lbl ? lbl.textContent : checked.value);
            }
          } else {
            var cbs = container.querySelectorAll('input[type="checkbox"]:checked');
            for (var si = 0; si < cbs.length; si++) {
              selIds.push(cbs[si].value);
              var lbl = container.querySelector('label[for="' + cbs[si].id + '"]');
              selLabels.push(lbl ? lbl.textContent : cbs[si].value);
            }
          }

          // Compare against prefill IDs — only include if changed
          var origIds = (prefillIds[d.key] || []).slice().sort();
          var newIds  = selIds.slice().sort();
          var changed = origIds.length !== newIds.length;
          if (!changed) {
            for (var ci = 0; ci < origIds.length; ci++) {
              if (origIds[ci] !== newIds[ci]) { changed = true; break; }
            }
          }
          if (changed) {
            modified[d.key] = selLabels.join(', ');
            modified[d.idsKey] = selIds;
          }
        } else {
          var v = (inputs[d.key].value || '').trim();
          var orig = prefill[d.key] != null ? String(prefill[d.key]).trim() : '';
          if (d.type === 'number') {
            var numV    = v    ? parseFloat(v)    : 0;
            var numOrig = orig ? parseFloat(orig) : 0;
            if (numV !== numOrig) modified[d.key] = numV;
          } else {
            if (v !== orig) modified[d.key] = v;
          }
        }
      }
      return modified;
    }

    // Footer
    var footer = document.createElement('div');
    footer.className = P + '-modal-footer';
    var cancelBtn = document.createElement('button');
    cancelBtn.className = P + '-btn ' + P + '-btn--cancel';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', closeEditModal);
    footer.appendChild(cancelBtn);

    // Save (update JSON on the revision record — no webhook)
    var saveOnlyBtn = document.createElement('button');
    saveOnlyBtn.className = P + '-btn ' + P + '-btn--edit';
    saveOnlyBtn.textContent = 'Save';
    saveOnlyBtn.addEventListener('click', function () {
      var modified = collectModified();
      var notes = notesInput.value.trim();

      // Merge modified values into the JSON and write back to field_2696
      var updated = JSON.parse(JSON.stringify(data)); // deep clone
      if (!updated.requested) updated.requested = {};
      var mKeys = Object.keys(modified);
      for (var mi = 0; mi < mKeys.length; mi++) {
        updated.requested[mKeys[mi]] = modified[mKeys[mi]];
      }
      if (notes) updated.changeNotes = notes;

      // Rebuild the per-item json snapshot (excludes html/json fields)
      var jsonSnap = JSON.parse(JSON.stringify(updated));
      delete jsonSnap.html;
      delete jsonSnap.json;
      updated.json = JSON.stringify(jsonSnap);

      // Build both JSON and HTML for the revision record
      var updatedJson = JSON.stringify(updated);
      var updatedHtml = buildRevisionHtml(updated);

      var putBody = {};
      putBody[CFG.changeJsonField] = updatedJson;
      putBody[CFG.changeHtmlField] = updatedHtml;
      // Also update the revision record's own payload fields
      if (CFG.revisionJsonField) putBody[CFG.revisionJsonField] = updatedJson;
      if (CFG.revisionHtmlField) putBody[CFG.revisionHtmlField] = updatedHtml;

      saveOnlyBtn.disabled = true;
      saveOnlyBtn.textContent = 'Saving\u2026';

      SCW.debug('[BidRevInject] Save PUT for', revisionId, '| JSON length:', updatedJson.length, '| HTML length:', updatedHtml.length);

      SCW.knackAjax({
        url:  SCW.knackRecordUrl(CFG.revisionView, revisionId),
        type: 'PUT',
        data: JSON.stringify(putBody),
        success: function () {
          SCW.debug('[BidRevInject] Saved JSON + HTML for', revisionId);
          // Update the in-memory reference so the next Edit click sees latest data
          if (jsonRef) jsonRef.data = updated;
          // Re-inject the updated HTML card into the DOM
          // wrapEl is the action-buttons wrapper; the HTML card is a sibling
          // inside the parent .scw-rev-item div
          if (wrapEl) {
            var itemDiv = wrapEl.parentElement;
            var htmlCard = itemDiv ? itemDiv.querySelector('.' + P + '-html-card') : null;
            if (htmlCard) {
              htmlCard.innerHTML = updatedHtml;
              postProcessHtmlCard(htmlCard);
            }
          }
          closeEditModal();
        },
        error: function (xhr) {
          console.error('[BidRevInject] Save failed for', revisionId, xhr.status, xhr.responseText);
          saveOnlyBtn.disabled = false;
          saveOnlyBtn.textContent = 'Save';
        },
      });
    });
    footer.appendChild(saveOnlyBtn);

    // Approve with Changes
    var approveBtn = document.createElement('button');
    approveBtn.className = P + '-btn ' + P + '-btn--approve';
    approveBtn.textContent = 'Approve with Changes';
    approveBtn.addEventListener('click', function () {
      var modified = collectModified();
      var notes = notesInput.value.trim();
      closeEditModal();
      submitRevisionAction(revisionId, 'approve_with_changes', '', wrapEl, {
        outcome: 'accepted with changes',
        modified: modified,
        notes: notes,
      });
    });
    footer.appendChild(approveBtn);
    modal.appendChild(footer);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }

  // ── ACTION BUTTONS ──────────────────────────────────────

  /**
   * Build Approve / Edit / Reject action buttons for a single revision.
   */
  function buildActionButtons(revisionId, changeJson) {
    // Mutable holder so the Edit button always sees the latest data
    // (updated after Save without needing to rebuild the DOM)
    var jsonRef = { data: changeJson };
    var wrap = document.createElement('div');

    // Already sent from this tab: Processing, never offered again.
    var sendGuard = window.SCW && SCW.revSendGuard;
    if (sendGuard && sendGuard.isSent(revisionId)) {
      wrap.appendChild(sendGuard.processingEl());
      return wrap;
    }

    var actions = document.createElement('div');
    actions.className = P + '-actions';

    var approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = P + '-btn ' + P + '-btn--approve';
    approveBtn.textContent = 'Approve';

    var editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = P + '-btn ' + P + '-btn--edit';
    editBtn.textContent = 'Edit';
    editBtn.style.display = 'none';

    var rejectBtn = document.createElement('button');
    rejectBtn.type = 'button';
    rejectBtn.className = P + '-btn ' + P + '-btn--reject';
    rejectBtn.textContent = 'Reject';

    actions.appendChild(editBtn);
    actions.appendChild(rejectBtn);
    actions.appendChild(approveBtn);
    wrap.appendChild(actions);

    // Reject notes — hidden until Reject is clicked
    var rejectWrap = document.createElement('div');
    rejectWrap.className = P + '-reject-wrap';

    var input = document.createElement('textarea');
    input.className = P + '-reject-input';
    input.placeholder = 'Reason for rejection (required)\u2026';
    input.rows = 2;
    rejectWrap.appendChild(input);

    var errorMsg = document.createElement('div');
    errorMsg.className = P + '-reject-error';
    rejectWrap.appendChild(errorMsg);

    var confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = P + '-reject-confirm';
    confirmBtn.textContent = 'Confirm Rejection';
    rejectWrap.appendChild(confirmBtn);

    wrap.appendChild(rejectWrap);

    // ── Approve handler ──
    approveBtn.addEventListener('click', function () {
      approveBtn.disabled = true;
      editBtn.disabled = true;
      rejectBtn.disabled = true;
      submitRevisionAction(revisionId, 'approve', '', wrap, { outcome: 'accepted' });
    });

    // ── Edit handler — open modal with latest data ──
    editBtn.addEventListener('click', function () {
      openEditModal(revisionId, jsonRef.data, wrap, jsonRef);
    });

    // ── Reject handler — toggle notes input ──
    rejectBtn.addEventListener('click', function () {
      rejectWrap.classList.toggle('is-open');
      if (rejectWrap.classList.contains('is-open')) {
        input.focus();
      }
    });

    // ── Confirm rejection ──
    confirmBtn.addEventListener('click', function () {
      var reason = input.value.trim();
      if (!reason) {
        errorMsg.textContent = 'A reason is required to reject.';
        input.focus();
        return;
      }
      errorMsg.textContent = '';
      approveBtn.disabled = true;
      editBtn.disabled = true;
      rejectBtn.disabled = true;
      confirmBtn.disabled = true;
      submitRevisionAction(revisionId, 'reject', reason, wrap, { outcome: 'rejected' });
    });

    return wrap;
  }

  /**
   * Submit an action for a revision record.
   * extra: { outcome, modified?, notes? }
   */
  function submitRevisionAction(revisionId, action, reason, wrapEl, extra) {
    extra = extra || {};
    var guard = window.SCW && SCW.revSendGuard;
    if (guard && guard.isSent(revisionId)) {
      if (wrapEl) { wrapEl.innerHTML = ''; wrapEl.appendChild(guard.processingEl()); }
      return;
    }

    // Build full item data from the revision record
    var revEntry = null;
    var result = buildRevisionMap();
    var allEntries = [];
    var siIds = Object.keys(result.map);
    for (var mi = 0; mi < siIds.length; mi++) {
      var arr = result.map[siIds[mi]];
      for (var ai = 0; ai < arr.length; ai++) allEntries.push(arr[ai]);
    }
    for (var oi = 0; oi < result.orphaned.length; oi++) allEntries.push(result.orphaned[oi]);
    for (var ei = 0; ei < allEntries.length; ei++) {
      if (allEntries[ei].id === revisionId) { revEntry = allEntries[ei]; break; }
    }

    var item = revEntry ? buildRevisionItem(revEntry) : { revisionLineItemId: revisionId };

    var payload = {
      actionType:  'revision_response',
      action:      action,
      outcome:     extra.outcome || action,
      timestamp:   new Date().toISOString(),
      totalItems:  1,
      revisionRequests: [{
        revisionRequestId: (revEntry && revEntry.parentRequestId) || '',
        items: [item],
      }],
    };
    if (reason)         payload.reason   = reason;
    if (extra.modified) payload.modified = extra.modified;
    if (extra.notes)    payload.notes    = extra.notes;

    try {
      var u = Knack.getUserAttributes();
      if (u) payload.user = { id: u.id || '', name: u.name || '', email: u.email || '' };
    } catch (ex) {}

    SCW.debug('[BidRevInject] Submitting', action, 'for', revisionId, payload);

    var webhookUrl = (window.SCW && window.SCW.bidReview && window.SCW.bidReview.CONFIG)
                   ? window.SCW.bidReview.CONFIG.revisionResponseWebhook
                   : '';
    if (!webhookUrl) {
      console.error('[BidRevInject] No webhook URL configured');
      return;
    }

    // Show processing feedback
    wrapEl.innerHTML = '';
    var spinner = document.createElement('div');
    spinner.style.cssText = 'padding:4px 10px;border-radius:4px;font-size:12px;font-weight:600;display:inline-block;margin-top:6px;background:#f1f5f9;color:#475569;';
    spinner.textContent = '\u23F3 Processing\u2026';
    wrapEl.appendChild(spinner);

    // Update field_2645 directly first, then fire webhook
    var directStatus = {};
    directStatus['field_2645'] = extra.outcome === 'rejected' ? 'Rejected' : 'Accepted';
    if (guard) {
      guard.putAll([{ id: revisionId, url: SCW.knackRecordUrl(CFG.revisionView, revisionId), data: directStatus }]);
      // Mark BEFORE posting: this line is never posted again from this tab.
      guard.markSent([revisionId]);
    } else {
      SCW.knackAjax({
        url: SCW.knackRecordUrl(CFG.revisionView, revisionId),
        type: 'PUT',
        data: JSON.stringify(directStatus),
        success: function () { SCW.debug('[BidRevInject] Status updated:', revisionId); },
        error: function () { console.warn('[BidRevInject] Status update failed:', revisionId); },
      });
    }

    SCW.knackAjax({
      url:  webhookUrl,
      type: 'POST',
      data: JSON.stringify(payload),
      timeout: 90000,
      success: function (resp) {
        SCW.debug('[BidRevInject]', action, 'response for', revisionId, resp);
        var badge = document.createElement('div');
        badge.style.cssText = 'padding:4px 10px;border-radius:4px;font-size:12px;font-weight:600;display:inline-block;margin-top:6px;';
        if (extra.outcome === 'rejected') {
          badge.style.background = '#fee2e2';
          badge.style.color = '#991b1b';
          badge.textContent = '\u2717 Rejected' + (reason ? ': ' + reason : '');
        } else if (extra.outcome === 'accepted with changes') {
          badge.style.background = '#dbeafe';
          badge.style.color = '#1e40af';
          badge.textContent = '\u2713 Accepted with changes';
        } else {
          badge.style.background = '#dcfce7';
          badge.style.color = '#166534';
          badge.textContent = '\u2713 Accepted';
        }
        wrapEl.innerHTML = '';
        wrapEl.appendChild(badge);

        // Refresh views to show updated data
        // 1) Wait for Make to finish updating Knack records
        // 2) Fetch view_3823 first (revision data source)
        // 3) Wait for view_3823's knack-view-render so its DOM is fresh
        // 4) Then fetch target views — their re-render triggers inject()
        //    which reads fresh view_3823 data
        // Parse resp if it came back as a raw JSON string
        if (typeof resp === 'string') {
          try { resp = JSON.parse(resp); } catch (e) { /* ignore */ }
        }
        if (resp && resp.success) {
          setTimeout(function () {
            var refreshTargets = function () {
              for (var vi = 0; vi < CFG.targetViews.length; vi++) {
                var vk = CFG.targetViews[vi];
                if (Knack.views[vk] && Knack.views[vk].model) {
                  Knack.views[vk].model.fetch();
                }
              }
              // Direct re-inject in case model.fetch doesn't trigger view render
              setTimeout(function () {
                for (var vi2 = 0; vi2 < CFG.targetViews.length; vi2++) {
                  inject(CFG.targetViews[vi2]);
                }
              }, 1500);
            };

            // Listen for view_3823 re-render before refreshing targets
            var onceNs = '.scwRevActionRefresh';
            var fired = false;
            $(document).off('knack-view-render.' + CFG.revisionView + onceNs)
                       .on('knack-view-render.' + CFG.revisionView + onceNs, function () {
              if (fired) return;
              fired = true;
              $(document).off('knack-view-render.' + CFG.revisionView + onceNs);
              SCW.debug('[BidRevInject] view_3823 re-rendered, refreshing targets');
              // Small delay to let DOM settle
              setTimeout(refreshTargets, 300);
            });

            // Fallback: if view_3823 doesn't fire render within 5s, refresh anyway
            setTimeout(function () {
              if (!fired) {
                fired = true;
                $(document).off('knack-view-render.' + CFG.revisionView + onceNs);
                SCW.debug('[BidRevInject] view_3823 render timeout, refreshing targets anyway');
                refreshTargets();
              }
            }, 5000);

            // Kick off view_3823 fetch
            if (Knack.views[CFG.revisionView] && Knack.views[CFG.revisionView].model) {
              Knack.views[CFG.revisionView].model.fetch();
            }
          }, 3000);
        }
      },
      error: function (xhr) {
        console.error('[BidRevInject]', action, 'failed for', revisionId, xhr.status, xhr.responseText);
        wrapEl.innerHTML = '';
        // Re-enable by rebuilding action buttons
        var errBadge = document.createElement('div');
        errBadge.style.cssText = 'padding:4px 10px;border-radius:4px;font-size:12px;font-weight:600;display:inline-block;margin-top:6px;background:#fee2e2;color:#991b1b;';
        errBadge.textContent = 'Failed to submit \u2014 please reload and try again.';
        wrapEl.appendChild(errBadge);
      },
    });
  }

  /**
   * Build the revision detail strip for one survey item's revisions.
   */
  function makeStrip(revisions) {
    var strip = document.createElement('div');
    strip.className = STRIP_CLS;

    var header = document.createElement('div');
    header.className = P + '-strip-header';
    header.textContent = 'Revisions (' + revisions.length + ')';
    strip.appendChild(header);

    for (var i = 0; i < revisions.length; i++) {
      var rev = revisions[i];
      var item = document.createElement('div');
      item.className = P + '-item';

      if (rev.changeHtml) {
        // Pre-built HTML card from change request payload
        var htmlWrap = document.createElement('div');
        htmlWrap.className = P + '-html-card';
        htmlWrap.innerHTML = rev.changeHtml;
        postProcessHtmlCard(htmlWrap);
        item.appendChild(htmlWrap);
      } else {
        // Fallback: tag-based rendering for older records
        var row = document.createElement('div');
        row.className = P + '-row';

        for (var ci = 0; ci < rev.changes.length; ci++) {
          var ch = rev.changes[ci];
          var tag = document.createElement('span');
          tag.className = P + '-tag';
          var lbl = document.createElement('span');
          lbl.className = P + '-tag-label';
          lbl.textContent = ch.label + ':';
          tag.appendChild(lbl);
          tag.appendChild(document.createTextNode(' ' + ch.value));
          row.appendChild(tag);
        }

        if (!rev.changes.length) {
          var empty = document.createElement('span');
          empty.className = P + '-tag';
          empty.textContent = '(no field changes)';
          row.appendChild(empty);
        }

        item.appendChild(row);
      }

      // ── Approve / Edit / Reject buttons ──
      item.appendChild(buildActionButtons(rev.id, rev.changeJson));

      strip.appendChild(item);
    }
    return strip;
  }

  /**
   * Main injection: for each target view, match revision records to rows
   * and inject badge + detail strip.
   */
  /**
   * Build a standalone orphan card for an add request with no matching
   * survey item in view_3505.
   */
  var CHEVRON_SVG = '<svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16">' +
    '<path fill-rule="evenodd" d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z" clip-rule="evenodd"/>' +
    '</svg>';

  /**
   * Read a field value from the revision JSON — checks top-level first,
   * then requested, then current.
   */
  function readJsonField(json, key) {
    if (!json) return '';
    if (json[key] != null && json[key] !== '') return String(json[key]);
    if (json.requested && json.requested[key] != null && json.requested[key] !== '') return String(json.requested[key]);
    if (json.current && json.current[key] != null && json.current[key] !== '') return String(json.current[key]);
    return '';
  }

  function makeOrphanCard(rev) {
    var d = rev.changeJson || {};
    var card = document.createElement('div');
    card.className = P + '-orphan-card';

    // ── Summary bar ──
    var summary = document.createElement('div');
    summary.className = P + '-orphan-summary';

    // Chevron
    var chevron = document.createElement('span');
    chevron.className = P + '-orphan-chevron';
    chevron.innerHTML = CHEVRON_SVG;
    summary.appendChild(chevron);

    // ADD badge
    var badge = document.createElement('span');
    badge.className = P + '-orphan-badge';
    badge.textContent = 'ADD';
    summary.appendChild(badge);

    // Label (displayLabel) — only for camera/reader items
    var dlabel = readJsonField(d, 'displayLabel');
    var bucketId = d.proposalBucketId || '';
    var isCamReader = bucketId === CAM_READER_BUCKET_ID;
    if (dlabel && isCamReader) {
      var labelEl = document.createElement('span');
      labelEl.className = P + '-orphan-label';
      labelEl.textContent = dlabel;
      summary.appendChild(labelEl);
    }

    // Product (if different from label, or always when label is hidden)
    var product = readJsonField(d, 'productName');
    var showProduct = product && (!isCamReader || product !== dlabel);
    if (showProduct) {
      if (isCamReader && dlabel) {
        var sep = document.createElement('span');
        sep.className = P + '-orphan-sep';
        sep.textContent = '\u00b7';
        summary.appendChild(sep);
      }
      var prodEl = document.createElement('span');
      prodEl.className = P + '-orphan-product';
      prodEl.textContent = product;
      summary.appendChild(prodEl);
    }

    // Labor description
    var laborDesc = readJsonField(d, 'laborDesc');
    if (laborDesc) {
      var ldSep = document.createElement('span');
      ldSep.className = P + '-orphan-sep';
      ldSep.textContent = '\u00b7';
      summary.appendChild(ldSep);
      var ldEl = document.createElement('span');
      ldEl.className = P + '-orphan-labordesc';
      ldEl.textContent = laborDesc;
      summary.appendChild(ldEl);
    }

    // Chits for boolean fields: Existing, Plenum, Exterior
    var chitFields = [
      { key: 'bidExistCabling', label: 'Existing' },
      { key: 'bidPlenum',       label: 'Plenum' },
      { key: 'bidExterior',     label: 'Exterior' },
    ];
    for (var chi = 0; chi < chitFields.length; chi++) {
      var cVal = readJsonField(d, chitFields[chi].key);
      if (/^yes$/i.test(cVal)) {
        var chit = document.createElement('span');
        chit.className = P + '-orphan-chit ' + P + '-orphan-chit--yes';
        chit.textContent = chitFields[chi].label;
        summary.appendChild(chit);
      }
    }

    // Right-aligned fields: Qty, Rate, Bid
    var rightWrap = document.createElement('span');
    rightWrap.className = P + '-orphan-right';

    var rightFields = [
      { key: 'qty',  label: 'Qty' },
      { key: 'rate', label: 'Rate', prefix: '$' },
    ];
    for (var rf = 0; rf < rightFields.length; rf++) {
      var rv = readJsonField(d, rightFields[rf].key);
      if (rv) {
        var rfWrap = document.createElement('span');
        rfWrap.className = P + '-orphan-field';
        var rfLabel = document.createElement('span');
        rfLabel.className = P + '-orphan-field-label';
        rfLabel.textContent = rightFields[rf].label;
        rfWrap.appendChild(rfLabel);
        var rfVal = document.createElement('span');
        rfVal.className = P + '-orphan-field-value';
        rfVal.textContent = (rightFields[rf].prefix || '') + rv;
        rfWrap.appendChild(rfVal);
        rightWrap.appendChild(rfWrap);
      }
    }
    summary.appendChild(rightWrap);
    card.appendChild(summary);

    // ── Detail panel ──
    var detail = document.createElement('div');
    detail.className = P + '-orphan-detail';

    var grid = document.createElement('div');
    grid.className = P + '-orphan-detail-grid';

    // Detail fields — everything not already in summary
    var detailFields = [
      { key: 'bidMdfIdf',       label: 'MDF/IDF' },
      { key: 'bidConnDevice',   label: 'Connected Devices' },
      { key: 'bidConnTo',       label: 'Connected To' },
      { key: 'bidDropLength',   label: 'Drop Length' },
      { key: 'bidConduit',      label: 'Conduit' },
      { key: 'bidExistCabling', label: 'Existing Cabling' },
      { key: 'bidPlenum',       label: 'Plenum' },
      { key: 'bidExterior',     label: 'Exterior' },
      { key: 'qty',             label: 'Qty' },
      { key: 'rate',            label: 'Rate' },
      { key: 'laborDesc',       label: 'Labor Description' },
      { key: 'changeNotes',     label: 'Notes' },
    ];
    for (var df = 0; df < detailFields.length; df++) {
      var dv = readJsonField(d, detailFields[df].key);
      if (!dv) continue;
      var dRow = document.createElement('div');
      dRow.className = P + '-orphan-detail-row';
      var dLabel = document.createElement('span');
      dLabel.className = P + '-orphan-detail-label';
      dLabel.textContent = detailFields[df].label;
      dRow.appendChild(dLabel);
      var dVal = document.createElement('span');
      dVal.className = P + '-orphan-detail-value';
      dVal.textContent = dv;
      dRow.appendChild(dVal);
      grid.appendChild(dRow);
    }
    detail.appendChild(grid);

    // Action buttons (approve/reject)
    detail.appendChild(buildActionButtons(rev.id, d));
    card.appendChild(detail);

    // Toggle expand/collapse
    summary.addEventListener('click', function () {
      var open = card.classList.toggle('is-expanded');
      chevron.classList.toggle('is-open', open);
      detail.classList.toggle('is-open', open);
    });

    return card;
  }

  /**
   * Extract the MDF/IDF label from a revision entry's JSON data.
   */
  function getRevMdfIdf(rev) {
    if (rev.changeJson && rev.changeJson.bidMdfIdf) return rev.changeJson.bidMdfIdf;
    if (rev.changeJson && rev.changeJson.requested && rev.changeJson.requested.bidMdfIdf) return rev.changeJson.requested.bidMdfIdf;
    if (rev.changeJson && rev.changeJson.current && rev.changeJson.current.bidMdfIdf) return rev.changeJson.current.bidMdfIdf;
    return '';
  }

  /**
   * Extract the numeric sort order from a revision entry's JSON data.
   */
  function getRevSortOrder(rev) {
    if (rev.changeJson && rev.changeJson.sortOrder != null) return Number(rev.changeJson.sortOrder) || 0;
    return 0;
  }

  /**
   * Read the numeric sort order (field_2218) from a worksheet data row.
   * The data row is tr[data-scw-worksheet]; field_2218 is a hidden cell.
   */
  function getRowSortOrder(wsRow) {
    // wsRow is a tr.scw-ws-row — its previous sibling is tr[data-scw-worksheet]
    var dataTr = wsRow.previousElementSibling;
    if (!dataTr || !dataTr.hasAttribute('data-scw-worksheet')) return Infinity;
    var cell = dataTr.querySelector('td.field_2218');
    if (!cell) return Infinity;
    var val = (cell.textContent || '').trim();
    var n = parseFloat(val);
    return isNaN(n) ? Infinity : n;
  }

  /**
   * Read a group header's MDF/IDF label. Robust to whether group-collapse has
   * wrapped the cell (.scw-group-inner) or not, and ignores our injected
   * chrome (collapse chevron + count/warning badges). Returns normalized text.
   */
  function groupHeaderLabel(headerTr) {
    var src = headerTr.querySelector('.scw-group-inner') ||
              headerTr.querySelector('td, th');
    if (!src) return '';
    // Clone so we can strip injected chrome without touching the live DOM.
    var clone = src.cloneNode(true);
    var drop = clone.querySelectorAll(
      '.scw-collapse-icon, .scw-group-badges, .scw-record-count, .scw-warning-count');
    for (var i = 0; i < drop.length; i++) {
      if (drop[i].parentNode) drop[i].parentNode.removeChild(drop[i]);
    }
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  /**
   * Find the group header <tr> whose text matches the given MDF/IDF label.
   * Returns the header row or null.
   */
  function findGroupHeader(viewEl, mdfIdf) {
    if (!mdfIdf) return null;
    var headers = viewEl.querySelectorAll('tr.kn-table-group');
    var target = String(mdfIdf).replace(/\s+/g, ' ').trim().toLowerCase();
    if (!target) return null;
    var labels = [];
    // 1) Exact (normalized) match.
    for (var i = 0; i < headers.length; i++) {
      var lbl = groupHeaderLabel(headers[i]).toLowerCase();
      labels.push(lbl);
      if (lbl === target) return headers[i];
    }
    // 2) Containment fallback — handles a prefix/suffix one side carries that
    //    the other doesn't (e.g. a trailing count, or an "MDF/IDF:" lead-in).
    for (var j = 0; j < headers.length; j++) {
      var l = labels[j];
      if (l && (l.indexOf(target) !== -1 || target.indexOf(l) !== -1)) return headers[j];
    }
    SCW.debug('[BidRevInject] No group header matched "' + target +
              '" — available group labels:', labels);
    return null;
  }

  /**
   * Find the last row belonging to a group (all sibling <tr>s after the
   * header until the next kn-table-group or kn-group-level-1).
   */
  function findLastRowInGroup(headerTr) {
    var last = headerTr;
    var next = headerTr.nextElementSibling;
    while (next) {
      if (next.classList.contains('kn-group-level-1')) break;
      last = next;
      next = next.nextElementSibling;
    }
    return last;
  }

  /**
   * Find the correct insertion point for an orphan row within a group
   * based on its sortOrder vs. existing worksheet rows' field_2218 values.
   * Returns the <tr> to insert BEFORE, or null to append at group end.
   *
   * Worksheet rows come in pairs: tr[data-scw-worksheet] (hidden data) +
   * tr.scw-ws-row (visible card).  We return the data row so the orphan
   * is inserted before the entire pair.
   */
  function findSortedInsertPoint(groupHeaderTr, sortOrder) {
    var row = groupHeaderTr.nextElementSibling;
    while (row) {
      if (row.classList.contains('kn-group-level-1')) break;
      if (row.classList.contains('scw-ws-row')) {
        var rowSort = getRowSortOrder(row);
        if (sortOrder < rowSort) {
          // Return the data row (previous sibling) so orphan goes before the pair
          var dataTr = row.previousElementSibling;
          return (dataTr && dataTr.hasAttribute('data-scw-worksheet')) ? dataTr : row;
        }
      }
      row = row.nextElementSibling;
    }
    return null; // append at end of group
  }

  /**
   * Render orphaned add requests within their matching MDF/IDF group,
   * interleaved at the correct sort position (by sortOrder / field_2218).
   * Falls back to a section at the top of the view for any unmatched orphans.
   */
  function renderOrphanSection(viewEl, orphans) {
    // Remove any previously injected orphan rows and fallback section
    var oldRows = viewEl.querySelectorAll('.' + ORPHAN_ROW_CLS);
    for (var ri = 0; ri < oldRows.length; ri++) oldRows[ri].remove();
    var existing = viewEl.querySelector('.' + P + '-orphan-section');
    if (existing) existing.remove();

    if (!orphans.length) return;

    // Sort orphans by sortOrder within each MDF/IDF group
    orphans.sort(function (a, b) {
      var aSort = getRevSortOrder(a);
      var bSort = getRevSortOrder(b);
      return aSort - bSort;
    });

    // Determine table colspan from the first group header or thead
    var firstGroupTd = viewEl.querySelector('tr.kn-table-group > td[colspan]');
    var colspan = firstGroupTd ? firstGroupTd.getAttribute('colspan') : '1';

    // Group orphans by MDF/IDF
    var byMdf = {};
    var ungrouped = [];
    for (var i = 0; i < orphans.length; i++) {
      var mdf = getRevMdfIdf(orphans[i]);
      if (mdf) {
        if (!byMdf[mdf]) byMdf[mdf] = [];
        byMdf[mdf].push(orphans[i]);
      } else {
        ungrouped.push(orphans[i]);
      }
    }

    // Insert grouped orphans into their matching table groups at sorted positions
    var mdfKeys = Object.keys(byMdf);
    for (var mi = 0; mi < mdfKeys.length; mi++) {
      var mdfKey = mdfKeys[mi];
      var groupHeader = findGroupHeader(viewEl, mdfKey);
      if (!groupHeader) {
        // No matching group — fall back to ungrouped
        for (var fi = 0; fi < byMdf[mdfKey].length; fi++) ungrouped.push(byMdf[mdfKey][fi]);
        continue;
      }
      var items = byMdf[mdfKey]; // already sorted by sortOrder
      for (var oi = 0; oi < items.length; oi++) {
        var tr = document.createElement('tr');
        tr.className = ORPHAN_ROW_CLS;
        tr.setAttribute('data-sort-order', getRevSortOrder(items[oi]));
        // Tag with the revision record id so navigateToRevision() can
        // scroll to it from the floating panel.
        if (items[oi].id) tr.setAttribute('data-rev-id', items[oi].id);
        var td = document.createElement('td');
        td.setAttribute('colspan', colspan);
        td.appendChild(makeOrphanCard(items[oi]));
        tr.appendChild(td);

        // Find the correct sorted position within this group
        var sortVal = getRevSortOrder(items[oi]);
        var insertBefore = findSortedInsertPoint(groupHeader, sortVal);
        if (insertBefore) {
          insertBefore.parentNode.insertBefore(tr, insertBefore);
        } else {
          // Append after the last row in this group
          var lastRow = findLastRowInGroup(groupHeader);
          if (lastRow.nextSibling) {
            lastRow.parentNode.insertBefore(tr, lastRow.nextSibling);
          } else {
            lastRow.parentNode.appendChild(tr);
          }
        }
      }
    }

    // Fallback: render ungrouped orphans at the top of the view
    if (ungrouped.length) {
      var section = document.createElement('div');
      section.className = P + '-orphan-section';
      var header = document.createElement('div');
      header.className = P + '-orphan-header';
      header.textContent = 'Add Requests (' + ungrouped.length + ')';
      section.appendChild(header);
      for (var ui = 0; ui < ungrouped.length; ui++) {
        var oCard = makeOrphanCard(ungrouped[ui]);
        if (ungrouped[ui].id) oCard.setAttribute('data-rev-id', ungrouped[ui].id);
        section.appendChild(oCard);
      }
      if (viewEl.firstChild) {
        viewEl.insertBefore(section, viewEl.firstChild);
      } else {
        viewEl.appendChild(section);
      }
    }

    SCW.debug('[BidRevInject] Rendered', orphans.length, 'orphaned adds (' +
                (orphans.length - ungrouped.length) + ' grouped, ' +
                ungrouped.length + ' ungrouped)');
  }

  var _injectRetries = 0;

  /**
   * Remove all previously-injected revision DOM: strips, badges, orphan rows,
   * orphan sections, group badges, and INJECTED flags.  Called at the top of
   * inject() so stale elements are always cleaned before (re-)injection.
   */
  function cleanupInjections(viewEl) {
    // Revision strips
    var strips = viewEl.querySelectorAll('.' + STRIP_CLS);
    for (var si = 0; si < strips.length; si++) strips[si].remove();
    // Revision badges on cards
    var badges = viewEl.querySelectorAll('.' + BADGE_CLS);
    for (var bi = 0; bi < badges.length; bi++) badges[bi].remove();
    // Orphan rows
    var orphRows = viewEl.querySelectorAll('.' + ORPHAN_ROW_CLS);
    for (var oi = 0; oi < orphRows.length; oi++) orphRows[oi].remove();
    // Orphan fallback section
    var orphSec = viewEl.querySelector('.' + P + '-orphan-section');
    if (orphSec) orphSec.remove();
    // Group header badges
    var grpBadges = viewEl.querySelectorAll('.' + GRP_BADGE_CLS);
    for (var gi = 0; gi < grpBadges.length; gi++) grpBadges[gi].remove();
    // Clear injected flags so cards can be re-injected
    var flagged = viewEl.querySelectorAll('[' + INJECTED + ']');
    for (var fi = 0; fi < flagged.length; fi++) flagged[fi].removeAttribute(INJECTED);
  }

  function inject(viewId) {
    var viewEl = document.getElementById(viewId);
    if (!viewEl) { SCW.debug('[BidRevInject] View element not found:', viewId); return; }

    // Always clean up previous injections before rebuilding
    cleanupInjections(viewEl);

    var result = buildRevisionMap();
    var revMap = result.map;
    var orphaned = result.orphaned;
    var siIds = Object.keys(revMap);
    if (!siIds.length && !orphaned.length) {
      SCW.debug('[BidRevInject] No revisions to inject');
      return;
    }

    // For matched revisions, verify the device-worksheet transform has run
    var wsRows = viewEl.querySelectorAll('tr.scw-ws-row');
    if (!wsRows.length && siIds.length) {
      _injectRetries++;
      if (_injectRetries < 10) {
        SCW.debug('[BidRevInject] No scw-ws-row found in', viewId, '— retrying in 500ms (attempt', _injectRetries + ')');
        setTimeout(function () { inject(viewId); }, 500);
      } else {
        console.warn('[BidRevInject] Gave up waiting for scw-ws-row after', _injectRetries, 'attempts');
      }
      // Render orphans even while waiting for worksheet rows
      renderOrphanSection(viewEl, orphaned);
      return;
    }
    _injectRetries = 0;

    // Reserve space for action button on ALL rows (prevents layout shift)
    // Insert AFTER the delete column wrapper (sibling, not child)
    for (var wi = 0; wi < wsRows.length; wi++) {
      var wsCard = wsRows[wi].querySelector('.scw-ws-card');
      if (!wsCard) continue;
      if (wsCard.querySelector('.scw-scr-action-wrap')) continue;
      var delBtn = wsCard.querySelector('.scw-ws-sum-delete');
      if (!delBtn) continue;
      // The delete button is inside a column wrapper span — insert after that wrapper
      var delCol = delBtn.parentNode;
      if (delCol && delCol.parentNode) {
        var placeholder = document.createElement('span');
        placeholder.className = 'scw-scr-action-wrap';
        placeholder.style.alignSelf = 'center';
        delCol.parentNode.insertBefore(placeholder, delCol.nextSibling);
      }
    }

    var injected = 0;
    for (var i = 0; i < siIds.length; i++) {
      var siId = siIds[i];
      var card = findCardForRecord(viewEl, siId);
      if (!card) {
        // No matching row in view_3505 — treat as orphaned add
        var unmatched = revMap[siId];
        for (var ui = 0; ui < unmatched.length; ui++) orphaned.push(unmatched[ui]);
        continue;
      }
      card.setAttribute(INJECTED, '1');

      var revisions = revMap[siId];

      // Action icon → fill the placeholder wrap created above
      var wrap = card.querySelector('.scw-scr-action-wrap');
      if (wrap && !wrap.childNodes.length) {
        var iconBtn = makeBadge(revisions);
        iconBtn.style.cursor = 'pointer';
        iconBtn.addEventListener('click', (function (cardEl) {
          return function (e) {
            e.stopPropagation();
            // Toggle the accordion open
            var chevron = cardEl.querySelector('.scw-ws-chevron');
            if (chevron) chevron.click();
          };
        })(card));
        wrap.appendChild(iconBtn);
      }

      // Revision strip → inside the detail panel (visible when expanded)
      var detail = card.querySelector('.scw-ws-detail');
      if (detail) {
        detail.appendChild(makeStrip(revisions));
      } else {
        var photoWrap = card.querySelector('.scw-ws-photo-wrap');
        if (photoWrap) {
          card.insertBefore(makeStrip(revisions), photoWrap);
        } else {
          card.appendChild(makeStrip(revisions));
        }
      }
      injected++;
    }
    SCW.debug('[BidRevInject] Injected revisions onto', injected, 'cards,',
                orphaned.length, 'orphaned adds');

    // Render orphaned add requests (includes any unmatched map entries)
    renderOrphanSection(viewEl, orphaned);

    // Inject change/add count badges into group headers
    injectGroupBadges(viewEl, siIds, revMap, orphaned);

    // Build floating revision bar (mirrors scw-sales-cr-bar)
    buildRevisionBar(viewEl, revMap, orphaned);
  }

  // ── NAVIGATION ────────────────────────────────────────────
  /**
   * Jump to a revision in context: find the target row (matched survey
   * item or orphan add), expand any collapsed group ancestors so the
   * row is visible, expand the worksheet card accordion, scroll the
   * row into view, and pulse it briefly to draw the eye.
   *
   * Big quotes hide revisions inside collapsed groups, so the floating
   * "Pending revisions" panel exposes the items but the user couldn\'t
   * see them in context. This is the bridge.
   *
   * @param {string} targetId — surveyItemId for matched revisions
   * @param {string} revId    — revision record id (fallback for orphans)
   */
  function navigateToRevision(targetId, revId) {
    var target = null;

    // Matched revision: find the worksheet row by record id.
    if (targetId) {
      target = document.querySelector('tr.scw-ws-row[id="' + targetId + '"]');
    }
    // Orphan add or unmatched: find by data-rev-id.
    if (!target && revId) {
      target = document.querySelector('tr[data-rev-id="' + revId + '"]') ||
               document.querySelector('[data-rev-id="' + revId + '"]');
    }
    if (!target) {
      SCW.debug('[BidRevInject] navigateToRevision: target not found',
                'targetId:', targetId, 'revId:', revId);
      return;
    }

    // Expand all collapsed group ancestors by clicking the headers.
    // group-collapse.js binds click handlers on .kn-table-group rows
    // that toggle .scw-collapsed and show child rows.
    var tbody = target.parentNode;
    if (tbody) {
      // Walk previous siblings, click any collapsed group header until
      // we hit a level-1 ancestor or the top of the table.
      var seenL1 = false;
      var prev = target.previousElementSibling;
      while (prev && !seenL1) {
        if (prev.classList && prev.classList.contains('kn-table-group')) {
          if (prev.classList.contains('scw-collapsed')) {
            try { prev.click(); } catch (e) {}
          }
          if (prev.classList.contains('kn-group-level-1')) seenL1 = true;
        }
        prev = prev.previousElementSibling;
      }
    }

    // Open the worksheet card accordion if collapsed.
    var chevron = target.querySelector('.scw-ws-chevron');
    var detail  = target.querySelector('.scw-ws-detail');
    if (chevron && detail && !detail.classList.contains('scw-ws-open')) {
      try { chevron.click(); } catch (e) {}
    }
    // Orphan card has its own accordion — open it too.
    var orphanCard = target.querySelector('.' + P + '-orphan-card');
    if (orphanCard && !orphanCard.classList.contains('is-expanded')) {
      var summary = orphanCard.querySelector('.' + P + '-orphan-summary');
      if (summary) {
        try { summary.click(); } catch (e) {}
      }
    }

    // Scroll into view + pulse highlight.
    var pulseEl = target.querySelector('.scw-ws-card') || target;
    setTimeout(function () {
      try {
        pulseEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (e) {
        pulseEl.scrollIntoView();
      }
      pulseEl.classList.remove(P + '-pulse');
      // Force reflow so the animation can re-trigger if pulsed twice in a row.
      void pulseEl.offsetWidth;
      pulseEl.classList.add(P + '-pulse');
      setTimeout(function () { pulseEl.classList.remove(P + '-pulse'); }, 1600);
    }, 60);
  }

  // ── FLOATING REVISION BAR ─────────────────────────────────
  var REV_BAR_ID = 'scw-rev-bar';
  var _revBarOpen = false;

  function buildRevisionBar(viewEl, revMap, orphaned) {
    // Remove existing bar
    var existing = document.getElementById(REV_BAR_ID);
    if (existing) existing.remove();

    // Collect all revisions into flat list
    var allRevs = [];
    var siIds = Object.keys(revMap);
    for (var i = 0; i < siIds.length; i++) {
      var revs = revMap[siIds[i]];
      for (var r = 0; r < revs.length; r++) allRevs.push(revs[r]);
    }
    for (var o = 0; o < orphaned.length; o++) allRevs.push(orphaned[o]);

    if (!allRevs.length) return;

    // Find accordion body to inject into
    var $view = $(viewEl);
    var $accBody = $view.closest('.scw-ktl-accordion__body');
    var container = $accBody.length ? $accBody[0] : viewEl.parentNode;

    var bar = document.createElement('div');
    bar.id = REV_BAR_ID;
    bar.style.cssText = 'position:sticky;bottom:0;z-index:100;background:#fff;border-top:2px solid #3b82f6;box-shadow:0 -4px 12px rgba(0,0,0,.1);font:13px/1.3 system-ui,-apple-system,sans-serif;margin-top:8px;';

    // Top row: count + buttons
    var topRow = document.createElement('div');
    topRow.style.cssText = 'display:flex;align-items:center;gap:12px;padding:10px 16px;';

    // Clickable count
    var countEl = document.createElement('div');
    countEl.style.cssText = 'font-weight:700;color:#0f172a;display:flex;align-items:center;gap:6px;cursor:pointer;';

    var chevron = document.createElement('span');
    chevron.className = 'scw-scr-bar-chevron' + (_revBarOpen ? ' is-open' : '');
    chevron.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 2 8 6 4 10"></polyline></svg>';
    countEl.appendChild(chevron);

    var numEl = document.createElement('span');
    numEl.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;border-radius:11px;background:#3b82f6;color:#fff;font-size:12px;font-weight:700;padding:0 6px;';
    numEl.textContent = String(allRevs.length);
    countEl.appendChild(numEl);
    countEl.appendChild(document.createTextNode(' pending revision' + (allRevs.length === 1 ? '' : 's')));

    countEl.addEventListener('click', function () {
      _revBarOpen = !_revBarOpen;
      var panel = bar.querySelector('.scw-rev-bar-panel');
      if (panel) panel.style.display = _revBarOpen ? 'flex' : 'none';
      chevron.className = 'scw-scr-bar-chevron' + (_revBarOpen ? ' is-open' : '');
    });

    topRow.appendChild(countEl);
    topRow.appendChild(document.createElement('div')).style.flex = '1';

    // Accept All button
    var acceptBtn = document.createElement('button');
    acceptBtn.className = 'scw-scr-bar-btn scw-scr-bar-btn--submit';
    acceptBtn.textContent = 'Accept All';
    acceptBtn.style.cssText = 'padding:7px 18px;border:none;border-radius:5px;font:600 13px/1 system-ui,sans-serif;cursor:pointer;background:#16a34a;color:#fff;';
    acceptBtn.addEventListener('click', function () {
      if (!window.confirm('Accept all ' + allRevs.length + ' revision(s)?')) return;
      fireRevisionAction('accept', allRevs, acceptBtn);
    });
    topRow.appendChild(acceptBtn);

    // Reject All button
    var rejectBtn = document.createElement('button');
    rejectBtn.className = 'scw-scr-bar-btn';
    rejectBtn.textContent = 'Reject All';
    rejectBtn.style.cssText = 'padding:7px 18px;border:none;border-radius:5px;font:600 13px/1 system-ui,sans-serif;cursor:pointer;background:#dc2626;color:#fff;';
    rejectBtn.addEventListener('click', function () {
      if (!window.confirm('Reject all ' + allRevs.length + ' revision(s)?')) return;
      fireRevisionAction('reject', allRevs, rejectBtn);
    });
    topRow.appendChild(rejectBtn);

    bar.appendChild(topRow);

    // Expandable panel
    var panel = document.createElement('div');
    panel.className = 'scw-rev-bar-panel';
    panel.style.cssText = 'display:' + (_revBarOpen ? 'flex' : 'none') + ';flex-direction:column;gap:6px;border-top:1px solid #e2e8f0;padding:8px 16px 12px;max-height:50vh;overflow-y:auto;';

    for (var j = 0; j < allRevs.length; j++) {
      var rev = allRevs[j];
      var json = rev.changeJson;
      if (json && typeof json === 'string') { try { json = JSON.parse(json); } catch (e) { json = null; } }

      var action = (json && json.action) || 'revise';
      var cardMod = action === 'remove' ? ' scw-scr-card--remove'
                  : action === 'add'    ? ' scw-scr-card--add'
                  :                       ' scw-scr-card--revise';

      var card = document.createElement('div');
      card.className = P + '-bar-card';
      card.style.cssText = 'margin:0;';
      // Tag so the click handler can navigate to the matching row in
      // the worksheet. surveyItemId is set for matched revisions;
      // orphan adds carry their own revision record id.
      if (rev.surveyItemId) card.setAttribute('data-rev-target-id', rev.surveyItemId);
      if (rev.id)           card.setAttribute('data-rev-id', rev.id);
      card.title = 'Click to jump to this row in the worksheet';
      (function (targetId, revId) {
        card.addEventListener('click', function (e) {
          // Don't hijack clicks on links / buttons inside the card
          if (e.target.closest('a,button,input,textarea,select')) return;
          navigateToRevision(targetId, revId);
        });
      })(rev.surveyItemId, rev.id);

      // Prefer the pre-built HTML card from field_2695
      if (rev.changeHtml) {
        card.innerHTML = rev.changeHtml;
        postProcessHtmlCard(card);
      } else {
        // Fallback: structured card
        card.className = 'scw-scr-card' + cardMod;
        card.style.cssText = 'margin:0;padding:10px 14px;border-radius:6px;font-size:12px;position:relative;';

        var headerText = action === 'add'    ? 'ADD'
                       : action === 'remove' ? 'REMOVAL'
                       :                       'CHANGE';
        var hdr = document.createElement('div');
        hdr.className = 'scw-scr-card-header';
        hdr.style.cssText = 'font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;margin-bottom:4px;';
        hdr.textContent = headerText;
        if (json && (json.displayLabel || json.productName)) {
          hdr.textContent += ' \u2014 ' + (json.displayLabel || json.productName);
        }
        card.appendChild(hdr);

        if (json && json.fields && json.fields.length) {
          for (var fi = 0; fi < json.fields.length; fi++) {
            var f = json.fields[fi];
            var row = document.createElement('div');
            row.style.cssText = 'display:flex;gap:6px;align-items:baseline;margin:2px 0;';
            var fromTo = action === 'revise' && f.from != null
              ? f.label + ': ' + f.from + ' \u2192 ' + f.to
              : f.label + ': ' + f.to;
            row.textContent = fromTo;
            card.appendChild(row);
          }
        } else if (rev.changes && rev.changes.length) {
          for (var ci = 0; ci < rev.changes.length; ci++) {
            var ch = rev.changes[ci];
            var chRow = document.createElement('div');
            chRow.style.cssText = 'display:flex;gap:6px;align-items:baseline;margin:2px 0;';
            chRow.textContent = ch.label + ': ' + ch.value;
            card.appendChild(chRow);
          }
        } else if (action === 'remove') {
          var rmRow = document.createElement('div');
          rmRow.textContent = 'Requesting removal';
          card.appendChild(rmRow);
        }

        if (json && json.changeNotes) {
          var notes = document.createElement('div');
          notes.style.cssText = 'font-style:italic;margin-top:4px;font-size:11px;';
          notes.textContent = '\u201c' + json.changeNotes + '\u201d';
          card.appendChild(notes);
        }
      }

      panel.appendChild(card);
    }

    bar.appendChild(panel);
    container.appendChild(bar);
  }

  // Sub-side revision response webhook (Accept / Reject of revision
  // requests Sales sent to the subcontractor). Same Make scenario the
  // per-card modal flow uses via window.SCW.bidReview.CONFIG
  // .revisionResponseWebhook — kept identical here so the bulk
  // "Accept All / Reject All" action bar doesn't fan-out to a stale
  // URL. The previously hardcoded 0cobxwo9… pointed at a deleted
  // scenario and was silently failing because every code path here
  // treats CORS-blocked / status 0 as success.
  var REV_ACTION_WEBHOOK = 'https://hook.us1.make.com/t6hczsjuia9l21d1u9ghfohmifw0r43f';

  // Survey record field keys (on view_3505 / view_3680 records)
  var SURVEY_FK = {
    productName:     'field_2379',
    qty:             'field_2399',
    rate:            'field_2400',
    laborDesc:       'field_2409',
    bidExistCabling: 'field_2370',
    bidPlenum:       'field_2371',
    bidExterior:     'field_2372',
    bidDropLength:   'field_2367',
    bidConduit:      'field_2368',
    bidConnDevice:   'field_2380',
    bidConnTo:       'field_2381',
    bidMdfIdf:       'field_2375',
  };
  // SOW field keys (from SOW line item, read through survey record's connected fields)
  var SOW_FK = {
    productName:     'field_1958',
    qty:             'field_1964',
    laborDesc:       'field_2019',
    bidExistCabling: 'field_2461',
    bidPlenum:       'field_1983',
    bidExterior:     'field_1984',
    bidDropLength:   'field_1965',
    bidConduit:      'field_2035',
    bidMdfIdf:       'field_1946',
  };
  var ALL_FIELD_KEYS = Object.keys(SURVEY_FK);

  function readModelRecord(viewKey, recordId) {
    try {
      var v = Knack.views[viewKey];
      if (!v || !v.model || !v.model.data) return null;
      var models = v.model.data.models || [];
      for (var i = 0; i < models.length; i++) {
        if (models[i].id === recordId) return models[i].attributes || models[i].toJSON();
      }
    } catch (e) {}
    return null;
  }

  function readFieldVal(rec, fieldKey) {
    if (!rec) return null;
    var raw = rec[fieldKey + '_raw'];
    if (raw != null) {
      if (Array.isArray(raw) && raw.length) {
        return raw.map(function (r) { return r.identifier || r.id || r; }).join(', ');
      }
      if (typeof raw === 'object' && raw.identifier) return raw.identifier;
      return raw;
    }
    var plain = rec[fieldKey];
    if (plain == null || plain === '' || plain === '&nbsp;' || plain === '\u00a0') return null;
    return String(plain).replace(/<[^>]*>/g, '').trim() || null;
  }

  function readFieldIds(rec, fieldKey) {
    if (!rec) return [];
    var raw = rec[fieldKey + '_raw'];
    if (Array.isArray(raw)) return raw.map(function (r) { return r.id || r; });
    return [];
  }

  function buildRevisionItem(rev) {
    var json = rev.changeJson;
    if (json && typeof json === 'string') { try { json = JSON.parse(json); } catch (e) { json = null; } }
    var cr = json ? JSON.parse(JSON.stringify(json)) : {};

    // Read live survey record from the target view's Knack model
    var surveyId = rev.surveyItemId || cr.bidRecordId || cr.rowId || '';
    var surveyRec = null;
    for (var tvi = 0; tvi < CFG.targetViews.length && !surveyRec; tvi++) {
      surveyRec = readModelRecord(CFG.targetViews[tvi], surveyId);
    }

    // Read SOW record (survey record has SOW connection field_2404)
    var sowRec = null;
    if (surveyRec) {
      var sowRaw = surveyRec.field_2404_raw;
      var sowId = Array.isArray(sowRaw) && sowRaw.length ? sowRaw[0].id : null;
      if (sowId) {
        // SOW items might be on a view on this page (view_3921-ish) — not guaranteed
        // Fall back to reading SOW fields from the survey record itself (they're connected)
      }
    }

    // Build flat item: CR value → survey value → SOW value
    var item = {
      action:              cr.action || 'revise',
      revisionLineItemId:  rev.id,
      parentRequestId:     rev.parentRequestId || '',
      surveyItemId:        surveyId,
      rowId:               cr.rowId || surveyId,
      bidRecordId:         cr.bidRecordId || surveyId,
      sowItemId:           cr.sowItemId || '',
      displayLabel:        cr.displayLabel || '',
      productName:         cr.productName || '',
      changeNotes:         cr.changeNotes || '',
      proposalBucket:      cr.proposalBucket || '',
      proposalBucketId:    cr.proposalBucketId || '',
    };

    // Populate all fields with layered fallback
    for (var fi = 0; fi < ALL_FIELD_KEYS.length; fi++) {
      var logicalKey = ALL_FIELD_KEYS[fi];
      var surveyFK = SURVEY_FK[logicalKey];
      var sowFK = SOW_FK[logicalKey];

      // Layer 1: CR requested value
      var val = cr[logicalKey] != null && cr[logicalKey] !== '' ? cr[logicalKey] : null;
      // Layer 2: live survey record
      if (val == null && surveyRec) val = readFieldVal(surveyRec, surveyFK);
      // Layer 3: SOW value (read from survey record's connected SOW fields)
      if (val == null && surveyRec && sowFK) val = readFieldVal(surveyRec, sowFK);

      item[logicalKey] = val;

      // Connection IDs: same layered approach
      var idsKey = logicalKey + 'Ids';
      var ids = (cr[idsKey] && cr[idsKey].length) ? cr[idsKey] : null;
      if (!ids && surveyRec) ids = readFieldIds(surveyRec, surveyFK);
      if (!ids && surveyRec && sowFK) ids = readFieldIds(surveyRec, sowFK);
      item[idsKey] = ids || [];
    }

    // Carry over fields array, html, and connection classification arrays
    if (cr.fields) item.fields = cr.fields;
    if (cr.ConnDevices_surveyitem) item.ConnDevices_surveyitem = cr.ConnDevices_surveyitem;
    if (cr.ConnDevices_sowitem)    item.ConnDevices_sowitem    = cr.ConnDevices_sowitem;
    if (cr.ConnTO_surveyitem)     item.ConnTO_surveyitem      = cr.ConnTO_surveyitem;
    if (cr.ConnTO_sowitem)        item.ConnTO_sowitem          = cr.ConnTO_sowitem;
    if (cr.current)               item.current                = cr.current;
    if (cr.requested)             item.requested              = cr.requested;
    if (rev.changeHtml) item.html = rev.changeHtml;
    if (rev.changes && rev.changes.length && !item.fields) {
      item.fields = rev.changes.map(function (c) {
        return { label: c.label, to: c.value };
      });
    }

    return item;
  }

  var _bulkBusy = false;
  function fireRevisionAction(action, revs, btn) {
    var guard = window.SCW && SCW.revSendGuard;
    if (_bulkBusy) return;
    // Lines already posted from this tab are never posted again.
    if (guard) {
      var fresh = guard.unsent(revs);
      if (!fresh.length) {
        btn.textContent = 'Already sent \u2014 processing\u2026';
        btn.disabled = true;
        return;
      }
      revs = fresh;
    }
    _bulkBusy = true;
    btn.disabled = true;
    btn.textContent = action === 'accept' ? 'Accepting\u2026' : 'Rejecting\u2026';

    // Group items by parent revision request
    var byParent = {};
    for (var i = 0; i < revs.length; i++) {
      var parentId = revs[i].parentRequestId || '_unknown';
      if (!byParent[parentId]) {
        byParent[parentId] = {
          revisionRequestId: revs[i].parentRequestId || '',
          revisionRequestLabel: revs[i].parentRequestLabel || '',
          items: [],
        };
      }
      byParent[parentId].items.push(buildRevisionItem(revs[i]));
    }

    var revisionRequests = [];
    var keys = Object.keys(byParent);
    for (var k = 0; k < keys.length; k++) revisionRequests.push(byParent[keys[k]]);

    var payload = {
      actionType: 'revision_response',
      action: action,
      timestamp: new Date().toISOString(),
      totalItems: revs.length,
      revisionRequests: revisionRequests,
    };

    // Add user info
    try {
      var u = Knack.getUserAttributes();
      if (u) payload.user = { id: u.id || '', name: u.name || '', email: u.email || '' };
    } catch (ex) {}

    SCW.debug('[BidRevInject] fireRevisionAction payload:', JSON.stringify(payload, null, 2));

    // 1. Update field_2645 on each revision line item directly
    var statusVal = action === 'accept' ? 'Accepted' : 'Rejected';
    var statusDone = 0;
    var statusTotal = revs.length;

    var statusFailed = 0;
    var ids = revs.map(function (r) { return r.id; });

    function fallbackLocalRefresh() {
      _bulkBusy = false;
      btn.textContent = statusFailed
        ? (revs.length + ' sent \u00b7 ' + statusFailed + ' status not updated yet')
        : (action === 'accept' ? 'Accepted \u2713' : 'Rejected \u2713');
      setTimeout(function () {
        if (Knack.views[CFG.revisionView] && Knack.views[CFG.revisionView].model) {
          Knack.views[CFG.revisionView].model.fetch();
        }
        setTimeout(function () {
          for (var t = 0; t < CFG.targetViews.length; t++) {
            inject(CFG.targetViews[t]);
          }
        }, 1500);
      }, 1000);
    }

    function onAllStatusUpdated() {
      // Fire webhook + wait for the response. On { success: true }
      // reload the page so every downstream view picks up the change
      // in one swoop instead of polling individually. On any other
      // outcome, fall back to the local re-inject path.
      btn.textContent = action === 'accept' ? 'Accepting\u2026' : 'Rejecting\u2026';
      // Mark BEFORE posting: these ids are never posted again from this tab.
      if (guard) guard.markSent(ids);
      SCW.knackAjax({
        url: REV_ACTION_WEBHOOK,
        type: 'POST',
        data: JSON.stringify(payload),
        success: function (resp) {
          var ok = !!(resp && (resp.success === true ||
            (typeof resp === 'string' && /"success"\s*:\s*true/.test(resp))));
          if (ok && !statusFailed) {
            btn.textContent = action === 'accept' ? 'Accepted \u2713' : 'Rejected \u2713';
            window.location.reload();
            return;
          }
          fallbackLocalRefresh();
        },
        error: function (xhr) {
          var st = (xhr && xhr.status) || 0;
          if (guard && st >= 400 && st < 500 && st !== 408 && st !== 429) guard.unmark(ids);
          fallbackLocalRefresh();
        }
      });
    }

    var statusData = {};
    statusData['field_2645'] = statusVal;
    var items = revs.map(function (r) {
      return { id: r.id, url: SCW.knackRecordUrl(CFG.revisionView, r.id), data: statusData };
    });
    if (guard) {
      guard.putAll(items).then(function (results) {
        statusDone = results.length;
        statusFailed = results.filter(function (x) { return !x || !x.ok; }).length;
        onAllStatusUpdated();
      });
    } else {
      var qi = 0;
      (function nextPut() {
        if (qi >= items.length) { onAllStatusUpdated(); return; }
        var it = items[qi++];
        SCW.knackAjax({ url: it.url, type: 'PUT', data: JSON.stringify(it.data),
          success: function () { statusDone++; nextPut(); },
          error: function () { statusDone++; statusFailed++; nextPut(); } });
      })();
    }
  }

  /**
   * Add "N changes  N adds" badges to each group header that has revisions.
   */
  function injectGroupBadges(viewEl, siIds, revMap, orphaned) {
    // Remove any previously injected badges
    var old = viewEl.querySelectorAll('.' + GRP_BADGE_CLS);
    for (var oi = 0; oi < old.length; oi++) old[oi].remove();

    var groupHeaders = viewEl.querySelectorAll('tr.kn-table-group');
    if (!groupHeaders.length) return;

    for (var gi = 0; gi < groupHeaders.length; gi++) {
      var header = groupHeaders[gi];
      var changes = 0;
      var adds = 0;
      var firstChangeRowId = '';   // surveyItemId of first flagged ws-row
      var firstAddRevId    = '';   // revision id of first orphan row

      // Count matched revisions (REVISE/REMOVE) in this group:
      // walk sibling rows until next group header
      var row = header.nextElementSibling;
      while (row) {
        if (row.classList.contains('kn-group-level-1')) break;
        if (row.classList.contains('scw-ws-row') && row.querySelector('[' + INJECTED + ']')) {
          changes++;
          if (!firstChangeRowId) firstChangeRowId = row.id || '';
        }
        if (row.classList.contains(ORPHAN_ROW_CLS)) {
          adds++;
          if (!firstAddRevId) firstAddRevId = row.getAttribute('data-rev-id') || '';
        }
        row = row.nextElementSibling;
      }

      if (!changes && !adds) continue;

      // Find the badges container in the header
      var badgesWrap = header.querySelector('.scw-group-badges');
      if (!badgesWrap) continue;

      // Build a clickable badge that navigates to the first matching
      // row in this group. Stop propagation so clicking the badge
      // doesn't also toggle the group header itself.
      function bindBadgeNav(badgeEl, surveyItemId, revRecordId) {
        badgeEl.setAttribute('data-rev-nav', '1');
        badgeEl.title = 'Jump to the first item below';
        badgeEl.addEventListener('click', function (e) {
          e.stopPropagation();
          e.preventDefault();
          navigateToRevision(surveyItemId, revRecordId);
        });
      }

      if (changes) {
        var changeBadge = document.createElement('span');
        changeBadge.className = GRP_BADGE_CLS + ' ' + GRP_BADGE_CLS + '--changes';
        changeBadge.textContent = changes + ' change' + (changes !== 1 ? 's' : '');
        bindBadgeNav(changeBadge, firstChangeRowId, '');
        badgesWrap.insertBefore(changeBadge, badgesWrap.firstChild);
      }
      if (adds) {
        var addBadge = document.createElement('span');
        addBadge.className = GRP_BADGE_CLS + ' ' + GRP_BADGE_CLS + '--adds';
        addBadge.textContent = adds + ' add' + (adds !== 1 ? 's' : '');
        bindBadgeNav(addBadge, '', firstAddRevId);
        badgesWrap.insertBefore(addBadge, badgesWrap.firstChild);
      }
    }
  }

  // ── EVENT BINDING ───────────────────────────────────────

  SCW.debug('[BidRevInject] IIFE executing — binding events for', CFG.revisionView, '→', CFG.targetViews.join(','));
  injectStyles();

  // We need both view_3823 and view_3505 to have rendered.
  // Track readiness and inject when both are available.
  var _ready = {};

  function tryInject(targetViewId) {
    // Delay to let device-worksheet finish its 150ms transform
    setTimeout(function () { inject(targetViewId); }, 350);
  }

  function onViewReady(viewId) {
    _ready[viewId] = true;
    SCW.debug('[BidRevInject] View ready:', viewId, '| all ready:', JSON.stringify(_ready));
    // Only inject once the revision view AND at least one target have rendered
    if (!_ready[CFG.revisionView]) return;
    for (var i = 0; i < CFG.targetViews.length; i++) {
      if (_ready[CFG.targetViews[i]]) {
        tryInject(CFG.targetViews[i]);
      }
    }
  }

  // Bind revision view render
  $(document).off('knack-view-render.' + CFG.revisionView + EVENT_NS)
             .on('knack-view-render.' + CFG.revisionView + EVENT_NS, function () {
    onViewReady(CFG.revisionView);
  });

  // Bind each target view render
  for (var ti = 0; ti < CFG.targetViews.length; ti++) {
    (function (tv) {
      $(document).off('knack-view-render.' + tv + EVENT_NS)
                 .on('knack-view-render.' + tv + EVENT_NS, function () {
        onViewReady(tv);
      });
    })(CFG.targetViews[ti]);
  }

  // Also re-inject after inline edits / re-renders on target views
  for (var ti2 = 0; ti2 < CFG.targetViews.length; ti2++) {
    (function (tv) {
      $(document).off('knack-cell-update.' + tv + EVENT_NS)
                 .on('knack-cell-update.' + tv + EVENT_NS, function () {
        // Clear injected flags so we re-inject
        var cards = document.querySelectorAll('#' + tv + ' [' + INJECTED + ']');
        for (var ci = 0; ci < cards.length; ci++) cards[ci].removeAttribute(INJECTED);
        setTimeout(function () { inject(tv); }, 400);
      });
    })(CFG.targetViews[ti2]);
  }

  // Reset on scene change + fallback polling
  $(document).off('knack-scene-render.any' + EVENT_NS)
             .on('knack-scene-render.any' + EVENT_NS, function () {
    _ready = {};
    _injectRetries = 0;

    // Fallback: poll for both views in case view-render events were missed
    // (e.g. view rendered before event handler was bound, or hidden views
    // that don't fire render events reliably).
    var pollCount = 0;
    var pollId = setInterval(function () {
      pollCount++;
      if (pollCount > 20) { clearInterval(pollId); return; }  // give up after 10s
      var revView = document.getElementById(CFG.revisionView);
      if (!revView) return;
      // Check each target view
      for (var pi = 0; pi < CFG.targetViews.length; pi++) {
        var tv = CFG.targetViews[pi];
        if (_ready[CFG.revisionView] && _ready[tv]) continue; // already handled
        var targetView = document.getElementById(tv);
        if (!targetView) continue;
        // Both views exist in the DOM — mark ready and inject
        SCW.debug('[BidRevInject] Fallback poll found both views:', CFG.revisionView, tv);
        _ready[CFG.revisionView] = true;
        _ready[tv] = true;
        clearInterval(pollId);
        tryInject(tv);
        return;
      }
    }, 500);
  });

})();
