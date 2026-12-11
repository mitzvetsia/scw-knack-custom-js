/*** FEATURE: client System Setup Questionnaire list (view_4145/4146) ********
 *
 * Client-facing replacement for the raw questionnaire grids on the client
 * portal. Each row renders as a card — site name, installation project,
 * address — with ONE prominent "Complete Your Questionnaire" CTA.
 *
 * Deployments (same columns on both):
 *   view_4145 — the client-login landing list
 *   view_4146 — the same list embedded on the site-details2 child page
 *               (its native link hrefs are nested under site-details2/…;
 *               the slug-substring match below picks them up unchanged)
 *
 * The CTA target is DYNAMIC per row:
 *   • SOW_published proposal (field_2936) populated →
 *       …install-system-setup-questionnairre-details/<id>/
 *   • else Quote (field_1768) populated →
 *       …edit-system-setup-questionnaire/<id>/
 *   • neither → no button (nothing sensible to open).
 *
 * The native table stays in the DOM as the data source (hidden via a class
 * only once cards actually rendered, so Knack's own empty state still shows
 * when there are no rows). The hrefs are read from the row's two native
 * link columns when present — Knack owns those slugs — with the literal
 * paths above as fallback. The view description (which leaks the "_oln="
 * keyword text to clients) is hidden whenever the cards are live.
 *
 * Empty state (2026-12-11): with no rows the customer used to see Knack's raw
 * grid (column headers, "No Pending System Setup Questionnaires") and the
 * "_oln=Quote" keyword leaking from the description. Now the native grid and
 * description are hidden there too and one calm card says "Nothing needs your
 * attention right now".
 *
 * Submitted questionnaires (2026-12-11): both grids were filtered in Builder
 * to STATUS (field_1772) = PENDING CUSTOMER SIGNOFF with no STATUS column.
 * Once the filter is removed and the column added, rows split into "Needs your
 * input" (the CTA cards above) and "Submitted" (a status badge + "View your
 * answers" → the details page, read-only for customers past their sign-off).
 * Without a field_1772 cell the module behaves exactly as before.
 *
 * SPA-navigation safety nets: the portal's Vue-rendered pages can miss the
 * legacy knack-*-render events or wipe injected DOM on in-app navigation
 * (raw grid until refresh without this) — a hashchange retry sweep plus a
 * debounced body observer re-run the transform whenever a target view has
 * rows but no cards.
 ****************************************************************************/
(function () {
  'use strict';

  var VIEWS    = ['view_4145', 'view_4146'];
  var STYLE_ID = 'scw-cq-css';
  var WRAP_CLS = 'scw-cq-cards';
  var ON_CLS   = 'scw-cq-on';
  var EVENT_NS = '.scwClientQuest';

  var F = {
    publishedProposal: 'field_2936',   // SOW_published proposal (connection)
    quote:             'field_1768',   // Quote (connection)
    site:              'field_1771',   // Site (connection)
    address:           'field_22',     // Address (connection, multi-line)
    project:           'field_1770',   // Installation Project (connection)
    status:            'field_1772'    // STATUS (multiple choice) — optional column
  };
  var EMPTY_TITLE = 'Nothing needs your attention right now';
  var EMPTY_SUB   = 'When SCW sends you a System Setup Questionnaire to complete, it will appear here.';
  // Fallback hash paths (used only when the native link cells are absent).
  var LINK_PROPOSAL = '#client-login/install-system-setup-questionnairre-details/{id}/';
  var LINK_QUOTE    = '#client-login/edit-system-setup-questionnaire/{id}/';
  // Substrings that identify which native link column is which (matches the
  // nested site-details2/… variants on view_4146 too).
  var SLUG_PROPOSAL = 'install-system-setup-questionnairre-details';
  var SLUG_QUOTE    = 'edit-system-setup-questionnaire';

  var CLIP_SVG =
    '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="8" y="2" width="8" height="4" rx="1"></rect>' +
    '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path>' +
    '<path d="M9 12h6"></path><path d="M9 16h4"></path></svg>';
  var PIN_SVG =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"></path>' +
    '<circle cx="12" cy="10" r="3"></circle></svg>';

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css = '';
    for (var i = 0; i < VIEWS.length; i++) {
      var V = '#' + VIEWS[i];
      css +=
        // Cards live; native grid + keyword-leaking description hidden.
        V + '.' + ON_CLS + ' .kn-table-wrapper,' +
        V + '.' + ON_CLS + ' .kn-records-nav,' +
        V + '.' + ON_CLS + ' .kn-description{display:none !important;}' +
        V + ' .' + WRAP_CLS + '{display:grid;gap:14px;max-width:760px;' +
          'margin:6px 0 10px;font-family:system-ui,-apple-system,sans-serif;}' +
        V + ' .scw-cq-card{position:relative;background:#fff;' +
          'border:1px solid #dbe4ee;border-left:4px solid #0f4c75;border-radius:12px;' +
          'box-shadow:0 2px 10px rgba(15,23,42,.06);padding:18px 20px;}' +
        V + ' .scw-cq-badge{position:absolute;top:14px;right:16px;' +
          'font:700 10.5px/1.2 system-ui,sans-serif;letter-spacing:.05em;' +
          'text-transform:uppercase;color:#b45309;background:#fffbeb;' +
          'border:1px solid #fde68a;border-radius:999px;padding:4px 10px;}' +
        V + ' .scw-cq-site{display:flex;align-items:center;gap:9px;' +
          'font:700 17px/1.3 system-ui,sans-serif;color:#0f172a;margin:0 90px 4px 0;}' +
        V + ' .scw-cq-site svg{color:#0f4c75;flex:none;}' +
        V + ' .scw-cq-project{font:600 13px/1.4 system-ui,sans-serif;' +
          'color:#475569;margin:0 0 10px;}' +
        V + ' .scw-cq-addr{display:flex;gap:7px;align-items:flex-start;' +
          'font:400 13px/1.55 system-ui,sans-serif;color:#64748b;margin:0 0 16px;}' +
        V + ' .scw-cq-addr svg{flex:none;margin-top:3px;color:#94a3b8;}' +
        V + ' .scw-cq-cta{display:inline-flex;align-items:center;gap:9px;' +
          'padding:12px 22px;font:600 14px/1 system-ui,sans-serif;color:#fff !important;' +
          'background:#0f4c75;border:1px solid #0a3a63;border-radius:8px;' +
          'text-decoration:none !important;transition:background .12s;cursor:pointer;}' +
        V + ' .scw-cq-cta:hover{background:#0a3a63;color:#fff;}' +
        V + ' .scw-cq-cta-arrow{font-size:15px;line-height:1;}' +
        V + ' .scw-cq-sec{font:700 12px/1.3 system-ui,sans-serif;letter-spacing:.05em;' +
          'text-transform:uppercase;color:#64748b;margin:8px 0 -4px;}' +
        V + ' .scw-cq-card--done{border-left-color:#94a3b8;}' +
        V + ' .scw-cq-card--done .scw-cq-site svg{color:#64748b;}' +
        V + ' .scw-cq-badge--done{color:#334155;background:#f1f5f9;border-color:#cbd5e1;}' +
        V + ' .scw-cq-badge--complete{color:#166534;background:#f0fdf4;border-color:#bbf7d0;}' +
        V + ' .scw-cq-cta--ghost{color:#0f4c75 !important;background:#fff;border-color:#bcd6ef;}' +
        V + ' .scw-cq-cta--ghost:hover{background:#eef5fc;color:#0f4c75 !important;}' +
        V + ' .scw-cq-empty{background:#fff;border:1px solid #dbe4ee;border-radius:12px;' +
          'padding:18px 20px;display:flex;gap:12px;align-items:flex-start;}' +
        V + ' .scw-cq-empty svg{color:#15803d;flex:none;margin-top:1px;}' +
        V + ' .scw-cq-empty-title{font:700 15px/1.35 system-ui,sans-serif;color:#0f172a;}' +
        V + ' .scw-cq-empty-sub{font:400 13px/1.5 system-ui,sans-serif;color:#64748b;margin-top:3px;}' +
        '@media (max-width:640px){' +
          V + ' .scw-cq-card{padding:16px;}' +
          V + ' .scw-cq-cta{display:flex;justify-content:center;width:100%;}' +
          V + ' .scw-cq-badge{position:static;display:inline-block;margin:0 0 8px;}' +
        '}';
    }
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = css;
    document.head.appendChild(s);
  }

  function cellHasConnection(tr, fieldKey) {
    var td = tr.querySelector('td.' + fieldKey);
    if (!td) return false;
    var span = td.querySelector('span[data-kn="connection-value"]');
    return !!(span && (span.textContent || '').trim());
  }
  function cellText(tr, fieldKey) {
    var td = tr.querySelector('td.' + fieldKey);
    if (!td) return '';
    var span = td.querySelector('span[data-kn="connection-value"]');
    return ((span || td).textContent || '').replace(/\s+/g, ' ').trim();
  }
  // Address keeps its <br> line breaks — return sanitized text lines.
  function cellLines(tr, fieldKey) {
    var td = tr.querySelector('td.' + fieldKey);
    if (!td) return [];
    var span = td.querySelector('span[data-kn="connection-value"]') || td;
    var html = span.innerHTML || '';
    var parts = html.split(/<br\s*\/?>/i);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var t = parts[i].replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ').trim();
      if (t) out.push(t);
    }
    return out;
  }
  function esc(sv) {
    return String(sv == null ? '' : sv).replace(/[&<>"']/g, function (c) {
      return ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c];
    });
  }
  /** The native link columns carry the authoritative hrefs — find the one
   *  whose path contains `slug`. Falls back to the literal template. */
  function nativeHref(tr, slug, fallbackTpl, id) {
    var links = tr.querySelectorAll('td.kn-table-link a[href]');
    for (var i = 0; i < links.length; i++) {
      var h = links[i].getAttribute('href') || '';
      if (h.indexOf(slug) !== -1) return h;
    }
    return fallbackTpl.replace('{id}', id);
  }

  var CHECK_SVG =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="10"></circle><path d="m8 12 3 3 5-6"></path></svg>';

  function emptyHtml() {
    return '<div class="scw-cq-empty" data-scw-cq-empty="1">' + CHECK_SVG +
      '<div><div class="scw-cq-empty-title">' + esc(EMPTY_TITLE) + '</div>' +
      '<div class="scw-cq-empty-sub">' + esc(EMPTY_SUB) + '</div></div></div>';
  }
  /** STATUS → { pending, label, kind } for a row (field_1772 cell text). */
  function statusOf(tr) {
    var t = cellText(tr, F.status);
    var low = t.toLowerCase();
    if (!t || (/customer/.test(low) && /sign\s*off|signoff/.test(low))) return { pending: true, label: '', kind: '' };
    if (/complete/.test(low)) return { pending: false, label: 'Complete', kind: 'complete' };
    return { pending: false, label: 'Submitted · with SCW for review', kind: 'done' };
  }
  /** Rendered data rows (Knack's own "no data" row has no record id). */
  function dataRows(view) {
    var all = view.querySelectorAll('tbody tr[id]'), out = [];
    for (var i = 0; i < all.length; i++) if (/^[0-9a-f]{24}$/i.test(all[i].id)) out.push(all[i]);
    return out;
  }
  /** True once Knack has rendered the grid (rows, or its empty row). */
  function gridRendered(view) {
    return !!view.querySelector('table tbody');
  }
  function mount(view, wrap) {
    var header = view.querySelector('.view-header');
    if (header && header.parentNode) header.parentNode.insertBefore(wrap, header.nextSibling);
    else view.insertBefore(wrap, view.firstChild);
    view.classList.add(ON_CLS);
  }

  function submittedCardHtml(tr, st) {
    var site    = cellText(tr, F.site) || 'Your Installation';
    var project = cellText(tr, F.project);
    var href = cellHasConnection(tr, F.publishedProposal)
      ? nativeHref(tr, SLUG_PROPOSAL, LINK_PROPOSAL, tr.id) : '';
    return '<span class="scw-cq-badge scw-cq-badge--' + st.kind + '">' + esc(st.label) + '</span>' +
      '<div class="scw-cq-site">' + CLIP_SVG + '<span>' + esc(site) + '</span></div>' +
      (project ? '<div class="scw-cq-project">' + esc(project) + '</div>' : '') +
      (href
        ? '<a class="scw-cq-cta scw-cq-cta--ghost" href="' + esc(href) + '">' +
            '<span>View your answers</span><span class="scw-cq-cta-arrow">&rarr;</span></a>'
        : '');
  }

  function transform(viewKey) {
    var view = document.getElementById(viewKey);
    if (!view) return;
    injectStyles();

    var old = view.querySelector('.' + WRAP_CLS);
    if (old && old.parentNode) old.parentNode.removeChild(old);
    view.classList.remove(ON_CLS);

    var rows = dataRows(view);
    var wrap = document.createElement('div');
    wrap.className = WRAP_CLS;

    if (!rows.length) {
      // Empty state: only once Knack has drawn the grid, so a list still
      // loading never flashes "nothing to do".
      if (!gridRendered(view)) return;
      wrap.innerHTML = emptyHtml();
      mount(view, wrap);
      return;
    }

    var hasStatus = !!view.querySelector('td.' + F.status + ', th.' + F.status);
    var submitted = [];
    var built = 0;

    for (var r = 0; r < rows.length; r++) {
      var tr = rows[r];
      if (hasStatus) {
        var st = statusOf(tr);
        if (!st.pending) { submitted.push({ tr: tr, st: st }); continue; }
      }

      // Dynamic CTA: published proposal wins, else quote, else no button.
      var href = '';
      if (cellHasConnection(tr, F.publishedProposal)) {
        href = nativeHref(tr, SLUG_PROPOSAL, LINK_PROPOSAL, tr.id);
      } else if (cellHasConnection(tr, F.quote)) {
        href = nativeHref(tr, SLUG_QUOTE, LINK_QUOTE, tr.id);
      }

      var site    = cellText(tr, F.site) || 'Your Installation';
      var project = cellText(tr, F.project);
      var lines   = cellLines(tr, F.address);

      var html =
        '<span class="scw-cq-badge">Action needed</span>' +
        '<div class="scw-cq-site">' + CLIP_SVG + '<span>' + esc(site) + '</span></div>' +
        (project ? '<div class="scw-cq-project">' + esc(project) + '</div>' : '') +
        (lines.length
          ? '<div class="scw-cq-addr">' + PIN_SVG + '<span>' +
              lines.map(esc).join('<br>') + '</span></div>'
          : '') +
        (href
          ? '<a class="scw-cq-cta" href="' + esc(href) + '">' +
              '<span>Complete Your Questionnaire</span>' +
              '<span class="scw-cq-cta-arrow">&rarr;</span></a>'
          : '');

      var card = document.createElement('div');
      card.className = 'scw-cq-card';
      card.setAttribute('data-scw-cq-record', tr.id);
      card.innerHTML = html;
      wrap.appendChild(card);
      built++;
    }

    if (hasStatus) {
      // Two sections: what still needs the customer, then what they sent.
      var head = document.createElement('div');
      head.className = 'scw-cq-sec';
      head.textContent = 'Needs your input';
      wrap.insertBefore(head, wrap.firstChild);
      if (!built) wrap.insertAdjacentHTML('beforeend', emptyHtml());
      if (submitted.length) {
        wrap.insertAdjacentHTML('beforeend', '<div class="scw-cq-sec">Submitted</div>');
        for (var k = 0; k < submitted.length; k++) {
          var sc = document.createElement('div');
          sc.className = 'scw-cq-card scw-cq-card--done';
          sc.setAttribute('data-scw-cq-record', submitted[k].tr.id);
          sc.setAttribute('data-scw-cq-status', submitted[k].st.kind);
          sc.innerHTML = submittedCardHtml(submitted[k].tr, submitted[k].st);
          wrap.appendChild(sc);
        }
      }
      mount(view, wrap);
      return;
    }

    if (!built) return;
    mount(view, wrap);
  }

  function transformAll() {
    for (var i = 0; i < VIEWS.length; i++) transform(VIEWS[i]);
  }

  VIEWS.forEach(function (viewKey) {
    if (window.SCW && typeof SCW.onViewRender === 'function') {
      SCW.onViewRender(viewKey, function () {
        setTimeout(function () { transform(viewKey); }, 30);
      }, EVENT_NS);
    }
  });
  $(document).off('knack-scene-render.any' + EVENT_NS)
    .on('knack-scene-render.any' + EVENT_NS, function () { setTimeout(transformAll, 120); });

  // ── SPA-navigation resilience ─────────────────────────────────────────
  // (See header note.) Both nets are no-ops when the cards are already
  // live — needsRun() false, so our own insert can't loop the observer.
  function needsRun(viewKey) {
    var view = document.getElementById(viewKey);
    if (!view) return false;
    if (view.querySelector('.' + WRAP_CLS)) return false;
    return gridRendered(view);
  }
  function runNeeded() {
    for (var i = 0; i < VIEWS.length; i++) {
      if (needsRun(VIEWS[i])) transform(VIEWS[i]);
    }
  }
  var _sweepTimers = [];
  function sweep() {
    for (var i = 0; i < _sweepTimers.length; i++) clearTimeout(_sweepTimers[i]);
    _sweepTimers = [];
    var delays = [200, 600, 1500, 3000];
    for (var d = 0; d < delays.length; d++) {
      _sweepTimers.push(setTimeout(runNeeded, delays[d]));
    }
  }
  window.addEventListener('hashchange', sweep);
  sweep();   // cover the initial load racing the bundle download too
  var _obsT = 0;
  try {
    new MutationObserver(function () {
      if (_obsT) return;
      _obsT = setTimeout(function () {
        _obsT = 0;
        runNeeded();
      }, 180);
    }).observe(document.body, { childList: true, subtree: true });
  } catch (eObs) { /* no MutationObserver — the sweeps still cover it */ }
})();
/*** END FEATURE: client System Setup Questionnaire list *********************/
