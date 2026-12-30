/*** PUBLISHED PROPOSAL — Render stored PDF HTML on scene_1279 ***/
(function () {
  'use strict';

  var SCENE_ID    = 'scene_1279';
  var VIEW_ID     = 'view_3813';
  var HTML_FIELD  = 'field_2680';
  var STYLE_ID    = 'scw-published-proposal-css';
  var IFRAME_ID   = 'scw-published-proposal-frame';
  var BTN_ID      = 'scw-published-proposal-print-btn';
  var NS          = '.scwPublishedProposal';

  // CTA buttons surfaced inside the iframe — one entry per source view
  // on the scene. Each entry's gate is evaluated against the published-
  // proposal record's attrs; if true, every action link inside that
  // view is mirrored as a button in the CTA bar (above the first
  // .view-title in the iframe).
  //
  //   view_3858 — "I'm Ready for a Site Survey" link, shown for GFE
  //               and Equipment-Only proposals (and only while no
  //               change requests have queued yet — once they have,
  //               the workflow is past the survey stage).
  //   view_3908 — "Accept Proposal" CTA, shown only when field_2747 = Yes.
  var CTA_CONFIGS = [
    {
      viewId: 'view_3858',
      gate: function (attrs) {
        if (readCrCount() > 0) return false;
        return isYesValue(attrs.field_2746) || isYesValue(attrs.field_2746_raw)
            || isYesValue(attrs.field_2748) || isYesValue(attrs.field_2748_raw);
      }
    },
    {
      viewId: 'view_3908',
      // Accept Proposal → a record-scoped child page of the proposal. Splice
      // the proposal record id onto the link's final path segment so the
      // connected Add form auto-fills the proposal connection (mirrors the
      // public token snippet, where the id is otherwise lost). Idempotent —
      // on this record-detail scene Knack may already include the id.
      // NEVER offered on a change-order proposal — a CO is accepted via the
      // issued e-signature agreement, not the Accept flow (which would fire
      // the base-scope acceptance pipeline). See isChangeOrderProposal().
      // Suppressed once the proposal is ACCEPTED (field_2990 acceptance
      // count >= 1 — replaced the old field_2991 FLAG_accepted gate, which
      // was never reliably written; see CLAUDE.md Known Issue #18) —
      // injectAcceptedBanner() renders a "this proposal has been accepted"
      // notice in the CTA's place instead.
      appendRecordId: true,
      gate: function (attrs) {
        if (isChangeOrderProposal()) return false;
        if (isProposalAccepted()) return false;
        return isYesValue(attrs.field_2747) || isYesValue(attrs.field_2747_raw);
      }
    }
  ];

  // ── CSS ──────────────────────────────────────────────────────

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;

    // Hide every configured CTA source view on the parent page — its
    // links/buttons are read out and re-injected inside the iframe by
    // the renderer. Showing it here would just duplicate.
    var hideRules = CTA_CONFIGS.map(function (c) {
      return '#' + c.viewId + ' { display: none !important; }';
    }).join('\n');

    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '/* Hide the entire detail view */',
      '#' + VIEW_ID + ' { display: none !important; }',
      hideRules,
      '/* Hide breadcrumb trail + view_3874 when this scene is active */',
      'body.scw-hide-crumbtrail .kn-crumbtrail,',
      'body.scw-hide-crumbtrail #view_3874 { display: none !important; }',
      '',
      '#' + IFRAME_ID + ' {',
      '  width: 100%; border: none;',
      '  background: #fff; min-height: 400px;',
      '}',
      '#' + BTN_ID + ' {',
      '  position: fixed; bottom: 24px; right: 24px; z-index: 9999;',
      '  padding: 12px 24px; font-size: 15px; font-weight: 700;',
      '  color: #fff; background: #07467c; border: none; border-radius: 6px;',
      '  cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,.25);',
      '}',
      '#' + BTN_ID + ':hover { opacity: 0.9; }',
    ].join('\n');
    document.head.appendChild(style);
  }

  // Inject immediately so view_3813 is hidden before Knack renders it
  injectStyles();

  // ── Extract raw HTML from Knack model ────────────────────────

  function getStoredHtml() {
    if (typeof Knack === 'undefined' || !Knack.views) return '';

    var view = Knack.views[VIEW_ID];
    if (view && view.model) {
      var attrs = view.model.attributes
               || (view.model.data && view.model.data.attributes)
               || null;
      if (attrs) {
        var html = attrs[HTML_FIELD + '_raw'] || attrs[HTML_FIELD] || '';
        if (html) return html;
      }
    }

    // Fallback: read from DOM
    var domEl = document.querySelector('#' + VIEW_ID + ' .kn-detail.' + HTML_FIELD + ' .kn-detail-body');
    if (domEl) return domEl.innerHTML || '';

    return '';
  }

  // ── Clean up Knack's mangled HTML and re-wrap with PDF CSS ───

  function buildFullHtml(fragment) {
    // Knack's rich text field strips <style>, <head>, <body>, <!DOCTYPE>
    // and converts newlines between block elements into <br> tags.

    // Strip wrapping <span> if Knack added one
    fragment = fragment.replace(/^<span>([\s\S]*)<\/span>$/i, '$1');

    // Remove <br> tags between block-level elements
    // These are spurious — Knack converted the \n separators from buildPdfHtml
    fragment = fragment.replace(/<br\s*\/?>\s*(?=<(?:div|table|thead|tbody|tfoot|tr|section|\/div|\/table|\/thead|\/tbody|\/tfoot|\/tr|\/section))/gi, '');
    fragment = fragment.replace(/(?:(?:<\/div>|<\/table>|<\/section>|<\/tr>|<\/tbody>|<\/tfoot>|<\/thead>))\s*<br\s*\/?>/gi, function (m) {
      return m.replace(/<br\s*\/?>/gi, '');
    });

    // Remove leading/trailing <br> tags
    fragment = fragment.replace(/^(\s*<br\s*\/?>\s*)+/i, '');
    fragment = fragment.replace(/(\s*<br\s*\/?>\s*)+$/i, '');

    // Also clean <br> right before/after closing block tags
    fragment = fragment.replace(/<br\s*\/?>\s*<\/div>/gi, '</div>');
    fragment = fragment.replace(/<br\s*\/?>\s*<\/td>/gi, '</td>');

    // Re-wrap connected device lists — Knack strips class attrs from spans
    // Matches patterns like (I-1, I-2, I-3) or (E-1) inside table cells
    fragment = fragment.replace(/\(([A-Z]-\d+(?:,\s*[A-Z]-\d+)*)\)/g, '<span class="connected-devices">($1)</span>');

    // Get the CSS from the PDF export module
    var css = '';
    if (window.SCW && window.SCW.pdfExport && window.SCW.pdfExport.getCss) {
      css = window.SCW.pdfExport.getCss();
    }

    // Scale up font sizes for comfortable on-screen reading
    // (the base CSS targets print at 11px body / 10px L4)
    var overrides = [
      'body { font-size: 14px; }',
      '.detail-label, .detail-value { font-size: 14px; }',
      '.richtext-content { font-size: 14px; }',
      // Pin the on-screen sizes the base sheet used before the PDF-only
      // scale-down (2026-07-31) — only the PDF shrinks.
      '.l1-header { font-size: 18px; }',
      '.l1-footer-title { font-size: 13px; }',
      '.l1-line--final .l1-footer-value { font-size: 15px; }',
      '.pt-title { font-size: 22px; }',
      '.pt-line--final:last-child .pt-label { font-size: 17px; }',
      '.pt-line--final:last-child .pt-value { font-size: 19px; }',
      '.l3-row td:first-child { font-size: 15px; }',
      // No padding-left here — labor/accessory rows sit flush with the
      // product header (v2 layout); this override used to re-indent them.
      '.l4-row td { font-size: 14px; letter-spacing: 0.3px; line-height: 1.6; }',
      '.l4-row td.col-qty, .l4-row td.col-cost { font-size: 14px; }',
      '.connected-devices { font-size: 13px; }',
      '.conn-line { font-size: 12.5px; }',
      '.product-table thead th { font-size: 11px; }',
      '.l2-header { font-size: 15px; }',
    ].join('\n');

    var html = [];
    html.push('<!DOCTYPE html>');
    html.push('<html><head><meta charset="utf-8">');
    html.push('<title>Proposal</title>');
    html.push('<style>');
    html.push(css);
    html.push(overrides);
    html.push('</style>');
    html.push('</head><body>');
    html.push(fragment);
    html.push('</body></html>');
    return html.join('\n');
  }

  // ── Render HTML in iframe ────────────────────────────────────

  function renderProposal(fullHtml) {
    injectStyles();

    var viewEl = document.getElementById(VIEW_ID);
    if (!viewEl) return;

    // Remove existing iframe if re-rendering
    var existing = document.getElementById(IFRAME_ID);
    if (existing) existing.remove();

    // Create iframe
    var iframe = document.createElement('iframe');
    iframe.id = IFRAME_ID;
    iframe.setAttribute('frameborder', '0');
    iframe.setAttribute('scrolling', 'no');

    // Insert iframe after the hidden view element
    viewEl.parentNode.insertBefore(iframe, viewEl.nextSibling);

    // Write HTML into iframe
    var doc = iframe.contentDocument || iframe.contentWindow.document;
    doc.open();
    doc.write(fullHtml);
    doc.close();

    // Auto-size iframe to content height
    function resizeIframe() {
      try {
        var body = doc.body;
        var docEl = doc.documentElement;
        if (body && docEl) {
          var height = Math.max(body.scrollHeight, body.offsetHeight, docEl.scrollHeight, docEl.offsetHeight);
          iframe.style.height = height + 40 + 'px';
        }
      } catch (e) {}
    }

    setTimeout(resizeIframe, 300);
    setTimeout(resizeIframe, 1000);
    setTimeout(resizeIframe, 3000);

    // Patch the expiration-date cell from the live record (field_2659)
    // — the HTML stored in field_2680 is a snapshot from the moment of
    // publish, but the published-proposal record's expiration date can
    // be edited after the fact. Show the current value, not the
    // snapshot.
    setTimeout(function () { patchExpirationDate(iframe); }, 250);
    setTimeout(function () { patchExpirationDate(iframe); }, 1200);

    // Expired-proposal banner — when field_2659 < today, drop an amber
    // notice at the top of the iframe body so staff who land here from
    // the sales totals panel (because the customer-link CTA pointed
    // them here instead of the live tokenized URL) immediately see why.
    setTimeout(function () { injectExpiredBanner(iframe); }, 250);
    setTimeout(function () { injectExpiredBanner(iframe); }, 1200);

    // Change-order proposals: "signed electronically — check your email"
    // notice up top (the Accept CTA is suppressed for COs, so this is the
    // customer's pointer to the actual signing path).
    setTimeout(function () { injectCoNoticeBanner(iframe); }, 250);
    setTimeout(function () { injectCoNoticeBanner(iframe); }, 1200);

    // Accepted proposals (field_2991): green "already accepted" notice
    // in the Accept CTA's place (the CTA gate suppresses the button).
    setTimeout(function () { injectAcceptedBanner(iframe); }, 250);
    setTimeout(function () { injectAcceptedBanner(iframe); }, 1200);

    // Inject the CTA bar inside the iframe, just above the first
    // .view-title — typically "Proposed Solution" — so it sits between
    // the project-address detail row and the line-items table.
    // Idempotent re-runs are guarded by .scw-cta-bar presence in the
    // iframe body. Resize after the bar lays out so the iframe height
    // includes it.
    setTimeout(function () { injectCtaIntoIframe(iframe, resizeIframe); }, 250);
    setTimeout(function () { injectCtaIntoIframe(iframe, resizeIframe); }, 1200);

    return fullHtml;
  }

  // ── CTA bar (CTA_CONFIGS → iframe) ───────────────────────────
  //
  // Each CTA_CONFIGS entry's gate is evaluated against the published-
  // proposal record's attrs; matching entries' action links get mirrored
  // as styled <a target=_top> buttons inside the iframe, inserted just
  // above the first .view-title.

  function isYesValue(v) {
    if (v === true) return true;
    if (typeof v === 'string') return /^(yes|true)$/i.test(v.trim());
    return false;
  }

  // ── Live expiration date (field_2659) ──────────────────────
  // The published HTML in field_2680 is a snapshot from publish-time
  // and bakes in whatever expiration date was on the SOW then. After
  // publish, the proposal record's expiration (field_2659) can be
  // edited — those edits should reflect on the page without
  // re-publishing the whole quote. Find the "Expiration Date" row in
  // the iframe's detail-table and overwrite its value cell with the
  // record's current field_2659 value.
  var EXPIRATION_FIELD = 'field_2659';

  function readLiveExpirationDate() {
    var attrs = readPublishedProposalAttrs();
    if (!attrs) return '';
    var raw = attrs[EXPIRATION_FIELD + '_raw'];
    if (raw && typeof raw === 'object') {
      // Knack date fields can come back as { date, date_formatted, … }
      if (raw.date_formatted) return String(raw.date_formatted).trim();
      if (raw.date)            return String(raw.date).trim();
    }
    var v = attrs[EXPIRATION_FIELD];
    if (v == null) return '';
    return String(v).replace(/<[^>]*>/g, '').trim();
  }

  // Returns true if the proposal's live expiration date (field_2659)
  // is strictly before today (calendar-day boundary).
  function isProposalExpired() {
    var raw = readLiveExpirationDate();
    if (!raw) return false;
    var d = new Date(raw);
    if (isNaN(d.getTime())) return false;
    var today = new Date(); today.setHours(0, 0, 0, 0);
    return d < today;
  }

  function injectExpiredBanner(iframe) {
    if (!iframe || !isProposalExpired()) return;
    var doc;
    try { doc = iframe.contentDocument || (iframe.contentWindow && iframe.contentWindow.document); }
    catch (e) { return; }
    if (!doc || !doc.body) return;
    if (doc.body.querySelector('.scw-expired-banner')) return;  // idempotent

    var banner = doc.createElement('div');
    banner.className = 'scw-expired-banner';
    banner.style.cssText =
      'margin: 0 0 18px 0; padding: 14px 18px;' +
      'background: #fffbeb; border: 1px solid #fde68a;' +
      'border-radius: 8px; color: #92400e;' +
      'font: 600 14px/1.45 system-ui, -apple-system, sans-serif;' +
      'text-align: left;';
    banner.innerHTML =
      '<div style="font-size:15px; font-weight:800; margin-bottom:4px;">' +
        'This proposal is expired' +
      '</div>' +
      '<div style="font-weight:500;">' +
        'Talk to the Ops team to get the expiration date updated before ' +
        're-sharing the customer link.' +
      '</div>';
    doc.body.insertBefore(banner, doc.body.firstChild);
  }

  function patchExpirationDate(iframe) {
    if (!iframe) return;
    var doc;
    try { doc = iframe.contentDocument || (iframe.contentWindow && iframe.contentWindow.document); }
    catch (e) { return; }
    if (!doc || !doc.body) return;

    var live = readLiveExpirationDate();
    if (!live) return;

    // Already patched? Skip — re-runs are idempotent.
    if (doc.body.querySelector('.detail-value[data-scw-live-exp]')) return;

    var labels = doc.body.querySelectorAll('td.detail-label');
    for (var i = 0; i < labels.length; i++) {
      var labelText = (labels[i].textContent || '').trim().toLowerCase();
      // Match "Expiration Date" / "Expires" — anything that starts
      // with "expir" is the expiration label. Overwriting also cleans up
      // an un-replaced _Expiration_Date_ token if Make's Replace step
      // ever misses it.
      if (!/^expir/.test(labelText)) continue;
      var valueCell = labels[i].nextElementSibling;
      if (valueCell && valueCell.classList && valueCell.classList.contains('detail-value')) {
        valueCell.textContent = live;
        valueCell.setAttribute('data-scw-live-exp', '1');
      }
      return;
    }

    // No expiration row in the snapshot at all — proposals published
    // while the SOW-side date was blank (the payload scraper drops empty
    // detail fields, and the token row only ships on NEW publishes).
    // Insert the row so the live field_2659 value still reaches the
    // page: right after the Proposal ID row when present, else at the
    // top of the first detail-table.
    var table = doc.body.querySelector('table.detail-table');
    if (!table) return;
    var tr = doc.createElement('tr');
    var labelTd = doc.createElement('td');
    labelTd.className = 'detail-label';
    labelTd.textContent = 'Expiration Date';
    var valueTd = doc.createElement('td');
    valueTd.className = 'detail-value';
    valueTd.setAttribute('data-scw-live-exp', '1');
    valueTd.textContent = live;
    tr.appendChild(labelTd);
    tr.appendChild(valueTd);

    var anchorRow = null;
    for (var p = 0; p < labels.length; p++) {
      if (/^proposal\s*id/i.test((labels[p].textContent || '').trim())) {
        anchorRow = labels[p].parentNode;
        break;
      }
    }
    if (anchorRow && anchorRow.parentNode) {
      anchorRow.parentNode.insertBefore(tr, anchorRow.nextSibling);
    } else {
      var tbody = table.tBodies[0] || table;
      tbody.insertBefore(tr, tbody.firstChild);
    }
  }

  function readPublishedProposalAttrs() {
    try {
      var v = window.Knack && Knack.views && Knack.views[VIEW_ID];
      var attrs = v && v.model && (v.model.attributes
                  || (v.model.data && v.model.data.attributes));
      return attrs || null;
    } catch (e) { return null; }
  }

  // Read field_2728 (count of pending change requests) off the SOW
  // detail view that's also on this scene (view_3874). Returns 0 if
  // the view or the field isn't populated yet.
  var SOW_DETAIL_VIEW = 'view_3874';
  var CR_COUNT_FIELD  = 'field_2728';

  // ── Change-order detection ──────────────────────────────────
  // A CO proposal is e-signed via the issued CO agreement — the standard
  // Accept flow is suppressed and a "check your email" notice shows
  // instead. Two signals, best-effort (both missing → NOT a CO, so base
  // proposals keep their button):
  //   1. SOW Type (field_2952 = "change order") read off view_3874 —
  //      requires that field on the view (the view is display:none on
  //      this scene, so adding it is invisible).
  //   2. Fallback heuristic: the proposal display name / SOW number
  //      carries the CO suffix (…SW1410CO…), per the CO numbering
  //      convention (field_2122 = "<deal>-SW####CO").
  var SOW_TYPE_FIELD = 'field_2952';
  function isChangeOrderProposal() {
    try {
      var v = window.Knack && Knack.views && Knack.views[SOW_DETAIL_VIEW];
      var attrs = v && v.model && (v.model.attributes
                  || (v.model.data && v.model.data.attributes));
      if (attrs) {
        var raw = attrs[SOW_TYPE_FIELD + '_raw'];
        var t = String(raw != null ? raw : (attrs[SOW_TYPE_FIELD] || ''))
          .replace(/<[^>]*>/g, '').trim().toLowerCase();
        if (t) return t.indexOf('change order') !== -1;
      }
    } catch (e) { /* fall through to heuristic */ }
    var p = readPublishedProposalAttrs();
    if (p) {
      var nm = (String(p.field_2665 || '') + ' ' + String(p.field_2663 || ''))
        .replace(/<[^>]*>/g, '');
      if (/SW\d+CO\b/i.test(nm)) return true;
    }
    return false;
  }

  // ── CO lifecycle state (issued vs pre-issue preview) ─────────
  // An ISSUED CO has a live signature request out → the blue "check
  // your email" banner. A PRE-ISSUE preview (the "Publish CO Preview"
  // stepper action — published record exists, nothing sent to sign)
  // shows review copy + an optional "request the signature copy" CTA
  // instead. Status = CO Status (field_2953) read off the SOW detail
  // view. ⚠️ Builder: field_2953 must be ADDED to view_3874 — while it
  // isn't readable, every CO keeps today's issued-style banner
  // (blank/unknown NEVER reads as preview), so nothing regresses.
  var CO_STATUS_FIELD = 'field_2953';
  function readCoStatus() {
    try {
      var v = window.Knack && Knack.views && Knack.views[SOW_DETAIL_VIEW];
      var attrs = v && v.model && (v.model.attributes
                  || (v.model.data && v.model.data.attributes));
      if (!attrs) return '';
      var raw = attrs[CO_STATUS_FIELD + '_raw'];
      var val = (raw != null && raw !== '') ? raw : attrs[CO_STATUS_FIELD];
      if (Object.prototype.toString.call(val) === '[object Array]') val = val.join(' ');
      return String(val == null ? '' : val)
        .replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').trim();
    } catch (e) { return ''; }
  }
  // 'preview' ONLY on a positive pre-issue status read; blank or
  // unreadable falls back to 'issued' (today's behavior).
  function coBannerState() {
    var s = readCoStatus().toLowerCase();
    if (!s) return 'issued';
    var k = SCW.coStatus.key(s);
    return (k === 'sent' || k === 'approved' || k === 'declined' || /applied/.test(s)) ? 'issued' : 'preview';
  }
  function coSignatureRequestWebhook() {
    var u = (window.SCW && SCW.CONFIG &&
             SCW.CONFIG.MAKE_CO_SIGNATURE_REQUEST_WEBHOOK) || '';
    return /PLACEHOLDER/.test(u) ? '' : u;
  }

  // Customer-facing notice for issued COs — replaces the Accept CTA.
  // Names the signer when the install agreement contact (field_1089) is
  // on the proposal record; falls back to generic copy.
  var CO_CONTACT_FIELD = 'field_1089';
  function injectCoNoticeBanner(iframe) {
    if (!iframe || !isChangeOrderProposal()) return;
    var doc;
    try { doc = iframe.contentDocument || (iframe.contentWindow && iframe.contentWindow.document); }
    catch (e) { return; }
    if (!doc || !doc.body) return;
    if (doc.body.querySelector('.scw-co-esign-banner')) return;  // idempotent

    var contact = '';
    var attrs = readPublishedProposalAttrs();
    if (attrs) {
      var cRaw = attrs[CO_CONTACT_FIELD + '_raw'];
      contact = String(cRaw != null && typeof cRaw !== 'object'
          ? cRaw : (attrs[CO_CONTACT_FIELD] || ''))
        .replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    }
    function escBanner(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c];
      });
    }

    var state = coBannerState();
    var title, body;
    if (state === 'preview') {
      // Pre-issue preview: nothing has been sent for signature — this is
      // a review copy the client can deliberate on.
      title = 'Change order preview';
      body = 'This is a review copy of the proposed change order — nothing ' +
        'has been sent for signature yet. Questions or changes? Contact ' +
        'your SCW representative.';
    } else {
      title = 'This change order is signed electronically';
      body = contact
        ? 'The signature request was sent by email to <b>' + escBanner(contact) +
          '</b> — check that inbox for a message from SCW to review and sign ' +
          'this change order.'
        : 'The signature request was sent by email — check your inbox for a ' +
          'message from SCW to review and sign this change order.';
    }

    var banner = doc.createElement('div');
    banner.className = 'scw-co-esign-banner';
    banner.style.cssText =
      'margin: 0 0 18px 0; padding: 14px 18px;' +
      'background: #eff6ff; border: 1px solid #bfdbfe;' +
      'border-radius: 8px; color: #1e40af;' +
      'font: 600 14px/1.45 system-ui, -apple-system, sans-serif;' +
      'text-align: left;';
    banner.innerHTML =
      '<div style="font-size:15px; font-weight:800; margin-bottom:4px;">' +
        title +
      '</div>' +
      '<div style="font-weight:500;">' + body + '</div>';

    // Preview-state CTA — the client-side nudge that stands in for the
    // Issue button: posts a tiny notify payload so ops runs Issue from
    // the preview page. Only renders once the webhook is configured.
    if (state === 'preview') {
      var hookUrl = coSignatureRequestWebhook();
      if (hookUrl) {
        var btn = doc.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Ready to approve? Request the signature copy';
        btn.style.cssText =
          'display: inline-block; margin-top: 10px; padding: 9px 18px;' +
          'background: #0f4c75; color: #fff; border: 1px solid #0f4c75;' +
          'border-radius: 6px; cursor: pointer;' +
          'font: 600 13.5px/1.3 system-ui, -apple-system, sans-serif;';
        btn.addEventListener('click', function () {
          if (btn.disabled) return;
          btn.disabled = true;
          btn.textContent = 'Sending…';
          var attrsNow = readPublishedProposalAttrs() || {};
          $.ajax({
            url: hookUrl,
            type: 'POST',
            contentType: 'application/json',
            data: JSON.stringify({
              source:              'published-co-page',
              publishedProposalId: attrsNow.id || '',
              proposalName:        String(attrsNow.field_2665 || attrsNow.field_2656 || '')
                                     .replace(/<[^>]*>/g, '').trim(),
              coStatus:            readCoStatus(),
              pageUrl:             window.location.href
            }),
            success: function () { markSent(); },
            error: function (xhr) {
              // status 0 = CORS-opaque response; the POST still landed
              // on Make's side (same treatment as the CR submit path).
              if (xhr && xhr.status === 0) { markSent(); return; }
              btn.disabled = false;
              btn.textContent = 'Something went wrong — try again';
            }
          });
          function markSent() {
            var done = doc.createElement('div');
            done.style.cssText =
              'margin-top: 10px; font: 700 13.5px/1.4 system-ui, sans-serif;' +
              'color: #166534;';
            done.textContent =
              '✓ Thanks — your SCW team has been notified and will send the ' +
              'signature request shortly.';
            banner.replaceChild(done, btn);
          }
        });
        banner.appendChild(btn);
      }
    }
    doc.body.insertBefore(banner, doc.body.firstChild);
  }
  // ── Accepted proposal (field_2990 acceptance count >= 1) ─────────
  // True when the proposal counts as accepted. Replaced the old
  // field_2991 FLAG_accepted gate (the flag was never reliably written —
  // CLAUDE.md Known Issue #18) with the field_2990 count: accepted when
  // it reads GREATER THAN 1. Checked on BOTH records on this scene (the
  // published-proposal record and the SOW detail view) so it works
  // wherever Builder exposes field_2990. Fails safe: missing/blank/
  // non-numeric field → not accepted, the Accept CTA keeps showing.
  var ACCEPT_COUNT_FIELD = 'field_2990';
  function readAcceptCount(attrs) {
    if (!attrs) return NaN;
    var raw = attrs[ACCEPT_COUNT_FIELD + '_raw'];
    var val = (raw != null && raw !== '') ? raw : attrs[ACCEPT_COUNT_FIELD];
    var n = Number(String(val == null ? '' : val)
      .replace(/<[^>]*>/g, '').replace(/[^0-9.\-]/g, ''));
    return isNaN(n) ? NaN : n;
  }
  function isAcceptedCount(n) { return !isNaN(n) && n >= 1; }
  // Tripwire: the accept form page (accept-proposal-guard.js) records the
  // proposal id in localStorage the moment its form submits, so THIS
  // browser treats the proposal as accepted at once — field_2990 is a
  // Knack count that catches up seconds later, and that gap (plus a Back
  // button) is how a rep accepted twice.
  var TRIPWIRE_PREFIX = 'scw:proposal-accepted:';
  function markAcceptedHere(id) {
    if (!id) return;
    try { window.localStorage.setItem(TRIPWIRE_PREFIX + id, new Date().toISOString()); } catch (e) { /* optional */ }
  }
  // The tripwire only has to bridge the seconds until field_2990 catches
  // up. After TRIPWIRE_TTL_MS the record decides alone (2026-12-30: an
  // acceptance can now be WITHDRAWN, which drops the count back to 0, and a
  // marker that never expired would hide the Accept button in that browser
  // for good). An expired marker is removed.
  var TRIPWIRE_TTL_MS = 10 * 60 * 1000;
  function acceptedHereAt(id) {
    if (!id) return '';
    try {
      var v = window.localStorage.getItem(TRIPWIRE_PREFIX + id) || '';
      if (!v) return '';
      var t = Date.parse(v);
      if (!isNaN(t) && Date.now() - t > TRIPWIRE_TTL_MS) {
        window.localStorage.removeItem(TRIPWIRE_PREFIX + id);
        return '';
      }
      return v;
    } catch (e) { return ''; }
  }
  function isProposalAccepted() {
    var attrs = readPublishedProposalAttrs();
    if (attrs && attrs.id && acceptedHereAt(attrs.id)) return true;
    var n = readAcceptCount(attrs);
    if (!isNaN(n)) return isAcceptedCount(n);
    try {
      var v = window.Knack && Knack.views && Knack.views[SOW_DETAIL_VIEW];
      var sattrs = v && v.model && (v.model.attributes
                  || (v.model.data && v.model.data.attributes));
      var n2 = readAcceptCount(sattrs);
      if (!isNaN(n2)) return isAcceptedCount(n2);
    } catch (e) { /* not accepted */ }
    return false;
  }
  // Shared with accept-proposal-guard.js (the accept form page): one
  // reading of "accepted", one tripwire.
  window.SCW = window.SCW || {};
  window.SCW.proposalAccept = {
    sceneId: SCENE_ID, viewId: VIEW_ID, countField: ACCEPT_COUNT_FIELD,
    readAcceptCount: readAcceptCount, isAcceptedCount: isAcceptedCount,
    markAcceptedHere: markAcceptedHere, acceptedHereAt: acceptedHereAt
  };

  // Green "already accepted" notice — takes the Accept CTA's spot (just
  // above the first .view-title) when field_2990 (>= 1) says the proposal
  // has been accepted. COs are excluded: they carry their own e-sign banner.
  function injectAcceptedBanner(iframe) {
    if (!iframe || isChangeOrderProposal() || !isProposalAccepted()) return;
    var doc;
    try { doc = iframe.contentDocument || (iframe.contentWindow && iframe.contentWindow.document); }
    catch (e) { return; }
    if (!doc || !doc.body) return;
    if (doc.body.querySelector('.scw-accepted-banner')) return;  // idempotent

    var banner = doc.createElement('div');
    banner.className = 'scw-accepted-banner';
    banner.style.cssText =
      'margin: 16px 0 24px 0; padding: 14px 18px;' +
      'background: #f0fdf4; border: 1px solid #86efac;' +
      'border-radius: 8px; color: #166534;' +
      'font: 600 14px/1.45 system-ui, -apple-system, sans-serif;' +
      'text-align: left;';
    banner.innerHTML =
      '<div style="font-size:15px; font-weight:800; margin-bottom:4px;">' +
        '✓ This proposal has been accepted!' +
      '</div>' +
      '<div style="font-weight:500;">No further action is needed — ' +
        'our team will be in touch with next steps.</div>';

    var firstTitle = doc.body.querySelector('.view-title');
    if (firstTitle && firstTitle.parentNode) {
      firstTitle.parentNode.insertBefore(banner, firstTitle);
    } else {
      doc.body.insertBefore(banner, doc.body.firstChild);
    }
  }

  function readCrCount() {
    try {
      var v = window.Knack && Knack.views && Knack.views[SOW_DETAIL_VIEW];
      var attrs = v && v.model && (v.model.attributes
                  || (v.model.data && v.model.data.attributes));
      if (!attrs) return 0;
      var raw = attrs[CR_COUNT_FIELD + '_raw'];
      var val = (raw != null) ? raw : attrs[CR_COUNT_FIELD];
      var n = Number(String(val == null ? '' : val).replace(/[^0-9.\-]/g, ''));
      return isNaN(n) ? 0 : n;
    } catch (e) { return 0; }
  }

  function readLinksFromView(viewId) {
    var src = document.getElementById(viewId);
    if (!src) return [];
    var anchors = src.querySelectorAll('a.kn-link, a.kn-link-page, a.kn-button, button.kn-button');
    var out = [];
    for (var i = 0; i < anchors.length; i++) {
      var el = anchors[i];
      var label = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!label) continue;
      var href = el.getAttribute && el.getAttribute('href');
      out.push({ label: label, href: href || '' });
    }
    return out;
  }

  // Append a Knack record id as the final hash path segment, e.g.
  //   #project-proposal/accept-proposal3  →  …/accept-proposal3/<id>
  // Idempotent — won't double-append if the id is already the last segment.
  function appendRecordIdToHref(href, recordId) {
    if (!href || !recordId) return href;
    if (new RegExp('/' + recordId + '/?$').test(href)) return href;  // already there
    return href.replace(/\/?$/, '/') + recordId;
  }

  function gatherCtaLinks() {
    var attrs = readPublishedProposalAttrs();
    if (!attrs) return [];
    var recordId = attrs.id;
    var all = [];
    for (var i = 0; i < CTA_CONFIGS.length; i++) {
      var cfg = CTA_CONFIGS[i];
      try {
        if (!cfg.gate(attrs)) continue;
      } catch (e) { continue; }
      var links = readLinksFromView(cfg.viewId);
      for (var j = 0; j < links.length; j++) {
        if (cfg.appendRecordId && recordId) {
          links[j].href = appendRecordIdToHref(links[j].href, recordId);
        }
        all.push(links[j]);
      }
    }
    return all;
  }

  function injectCtaIntoIframe(iframe, onAfter) {
    if (!iframe) return;
    var doc;
    try { doc = iframe.contentDocument || (iframe.contentWindow && iframe.contentWindow.document); }
    catch (e) { return; }
    if (!doc || !doc.body) return;
    if (doc.body.querySelector('.scw-cta-bar')) return;     // already injected

    var links = gatherCtaLinks();
    if (!links.length) return;

    var firstTitle = doc.body.querySelector('.view-title');
    if (!firstTitle) return;     // no anchor to insert before

    var bar = doc.createElement('div');
    bar.className = 'scw-cta-bar';
    bar.style.cssText =
      'margin: 16px 0 24px 0; padding: 14px 18px;' +
      'background: #fff5e6; border: none;' +
      'border-radius: 8px; display: flex; gap: 10px;' +
      'flex-direction: column; align-items: stretch;';

    for (var i = 0; i < links.length; i++) {
      var btn = doc.createElement('a');
      btn.textContent = links[i].label;
      if (links[i].href) btn.setAttribute('href', links[i].href);
      // target=_top so the link navigates the parent window — keeping
      // it _self would scope the navigation to the iframe and break
      // Knack routing.
      btn.setAttribute('target', '_top');
      btn.style.cssText =
        'display: block; width: 100%; box-sizing: border-box;' +
        'padding: 10px 22px; font-size: 15px; font-weight: 400;' +
        'background: orange; color: #fff; text-decoration: none;' +
        'border-radius: 6px; box-shadow: 0 1px 3px rgba(0,0,0,.18);' +
        'text-align: center;';
      bar.appendChild(btn);
    }

    firstTitle.parentNode.insertBefore(bar, firstTitle);
    if (typeof onAfter === 'function') onAfter();
  }

  // ── Print button ─────────────────────────────────────────────

  function injectPrintButton(fullHtml) {
    if (document.getElementById(BTN_ID)) return;

    var btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.textContent = 'Print Proposal';

    btn.addEventListener('click', function () {
      var win = window.open('', '_blank');
      if (!win) {
        alert('Popup blocked — please allow popups for this site and try again.');
        return;
      }
      win.document.write(fullHtml);
      win.document.close();
      setTimeout(function () { win.print(); }, 600);
    });

    document.body.appendChild(btn);
  }

  // ── Init ─────────────────────────────────────────────────────

  // Remove breadcrumb class when navigating away
  $(document).on('knack-scene-render.any' + NS, function (event, scene) {
    if (scene.key !== SCENE_ID) {
      document.body.classList.remove('scw-hide-crumbtrail');
      var oldBtn = document.getElementById(BTN_ID);
      if (oldBtn) oldBtn.remove();
    }
  });

  // If any CTA source view renders later than the iframe is built
  // (Knack doesn't guarantee view-render order), retry the iframe
  // injection then.
  for (var ci = 0; ci < CTA_CONFIGS.length; ci++) {
    (function (vid) {
      $(document).on('knack-view-render.' + vid + NS, function () {
        var iframe = document.getElementById(IFRAME_ID);
        if (iframe) injectCtaIntoIframe(iframe);
      });
    })(CTA_CONFIGS[ci].viewId);
  }

  $(document).on('knack-scene-render.' + SCENE_ID + NS, function () {
    document.body.classList.add('scw-hide-crumbtrail');
    setTimeout(function () {
      var raw = getStoredHtml();
      if (!raw) {
        SCW.debug('[SCW Published Proposal] No HTML found in ' + HTML_FIELD);
        return;
      }
      SCW.debug('[SCW Published Proposal] Raw fragment:', raw.length, 'chars');
      var fullHtml = buildFullHtml(raw);
      SCW.debug('[SCW Published Proposal] Full HTML:', fullHtml.length, 'chars');
      renderProposal(fullHtml);
      injectPrintButton(fullHtml);
    }, 500);
  });
})();
