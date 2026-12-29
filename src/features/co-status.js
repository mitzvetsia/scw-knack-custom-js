/*** CHANGE ORDER STATUS — one vocabulary, one definition per status ***/
/**
 * SCW.coStatus — the change-order status (SOW field_2953) in ONE place.
 *
 * Renamed 2026-12-29 ("we just need very clear definitions of what these
 * statuses mean throughout"). Every CO surface reads a status through
 * `key(text)` and shows `label` / `def` / `sub` from here, so the words are
 * the same on the CO page, the Sub's pages, the deploy cards and the docs.
 *
 *   key        stored value (write this)   old stored value (still read)
 *   draft      Draft                       Draft
 *   pricing    With Sub for Pricing        Pending Sub Pricing
 *   review     SCW Review                  Ops Review
 *   sent       Sent to Client              Issued
 *   approved   Approved                    Accepted
 *   withdrawn  Withdrawn                   Void
 *   rejected   Rejected by SCW             (Void + "Rejected by SCW:" reason)
 *   declined   Declined by Client          Declined
 *
 * The old names stay readable for good (records, Make runs and cached pages
 * written before the migration); nothing new writes them.
 *
 * Rule for the Sub: ONLY Approved means the work may be done.
 */
(function () {
  'use strict';
  window.SCW = window.SCW || {};

  var LIST = [
    { key: 'draft', name: 'Draft', step: 0,
      owner: 'SCW',
      def: 'SCW is writing it. Nobody outside SCW has seen it.',
      sub: 'Not approved — don’t start this work.' },
    { key: 'pricing', name: 'With Sub for Pricing', step: 1,
      owner: 'Sub',
      def: 'Sent to the Sub. Waiting on the Sub’s prices.',
      sub: 'Not approved — price it, but don’t start this work.' },
    { key: 'review', name: 'SCW Review', step: 2,
      owner: 'SCW',
      def: 'Priced (or pricing skipped). SCW checks it and prepares the client agreement.',
      sub: 'Not approved — SCW is reviewing your pricing. Don’t start this work.' },
    { key: 'sent', name: 'Sent to Client', step: 3,
      owner: 'Client',
      def: 'The agreement is out for the client’s signature.',
      sub: 'Not approved — waiting on the client’s signature. Don’t start this work.' },
    { key: 'approved', name: 'Approved', step: 4,
      owner: '',
      def: 'The client signed, or SCW approved it without a signature. The install scope is updated.',
      sub: 'Approved — go ahead.' },
    { key: 'withdrawn', name: 'Withdrawn', step: -1, closed: true,
      owner: '',
      def: 'SCW pulled it: not needed any more, or replaced by another change order. Never done.',
      sub: 'Closed — don’t do this work.' },
    { key: 'rejected', name: 'Rejected by SCW', step: -1, closed: true,
      owner: '',
      def: 'SCW won’t do it as proposed. Never done.',
      sub: 'Closed — don’t do this work.' },
    { key: 'declined', name: 'Declined by Client', step: -1, closed: true,
      owner: '',
      def: 'The client said no; the agreement is withdrawn. Never done.',
      sub: 'Closed — don’t do this work.' }
  ];
  var BY = {};
  for (var i = 0; i < LIST.length; i++) BY[LIST[i].key] = LIST[i];

  function clean(s) {
    return String(s == null ? '' : s).replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  /** Status text (new or old name, HTML ok) → key, '' when blank/unknown.
   *  `reason` (field_3331 text) splits an old "Void" into withdrawn / rejected. */
  function key(text, reason) {
    var s = clean(text);
    if (!s) return '';
    if (/^draft/.test(s)) return 'draft';
    if (/sub pricing|sub for pricing/.test(s)) return 'pricing';
    if (/ops review|scw review/.test(s)) return 'review';
    if (/^issued|sent to client/.test(s)) return 'sent';
    if (/^(accepted|approved)/.test(s)) return 'approved';
    if (/rejected/.test(s)) return 'rejected';
    if (/^withdrawn/.test(s)) return 'withdrawn';
    if (/^void/.test(s)) return /^\s*rejected/i.test(clean(reason)) ? 'rejected' : 'withdrawn';
    if (/declined/.test(s)) return 'declined';
    return '';
  }

  function get(k) { return BY[k] || null; }
  function name(k) { return BY[k] ? BY[k].name : ''; }
  /** Display label for any stored text (old names show as the new ones). */
  function label(text, reason) {
    var k = key(text, reason);
    return k ? BY[k].name : String(text == null ? '' : text).trim();
  }
  function def(text, reason) { var k = key(text, reason); return k ? BY[k].def : ''; }
  function subLine(text, reason) { var k = key(text, reason); return k ? BY[k].sub : ''; }
  function step(text) { var k = key(text); return k ? BY[k].step : -1; }
  function isClosed(text) { var k = key(text); return !!(k && BY[k].closed); }
  function isApproved(text) { return key(text) === 'approved'; }
  /** Settled = nothing left to do on the stage (approved or closed). */
  function isSettled(text) { var k = key(text); return k === 'approved' || !!(k && BY[k].closed); }
  /** Hover text: "<Name> — <definition>". */
  function title(text, reason) {
    var k = key(text, reason);
    return k ? BY[k].name + ' — ' + BY[k].def : '';
  }

  function esc(t) {
    return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  var STYLE_ID = 'scw-co-status-css';
  function injectCss() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      '.scw-co-legend{margin:6px 0 0;font-size:12px;color:#475569;}',
      '.scw-co-legend>summary{cursor:pointer;color:#64748b;font-size:12px;list-style:none;display:inline-block;}',
      '.scw-co-legend>summary::-webkit-details-marker{display:none;}',
      '.scw-co-legend>summary:before{content:"\\24D8 ";}',
      '.scw-co-legend[open]>summary{margin-bottom:6px;}',
      '.scw-co-legend-rule{font-weight:600;color:#0f172a;margin:0 0 6px;}',
      '.scw-co-legend-list{display:grid;grid-template-columns:max-content 1fr;gap:3px 12px;margin:0;}',
      '.scw-co-legend-list dt{font-weight:600;color:#334155;margin:0;}',
      '.scw-co-legend-list dd{margin:0;}',
      '.scw-co-legend-list .is-cur{color:#0f172a;background:#fef9c3;border-radius:3px;padding:0 4px;}',
      '.scw-co-legend-sep{grid-column:1 / -1;border-top:1px dashed #cbd5e1;margin:3px 0;font-size:11px;' +
        'color:#94a3b8;padding-top:2px;}'
    ].join('');
    document.head.appendChild(st);
  }
  /** "What the statuses mean" disclosure (closed by default); the current
   *  status is highlighted. forSub = the Sub's wording. */
  function legendHtml(currentText, forSub, reason) {
    injectCss();
    var cur = key(currentText, reason);
    var rows = '';
    for (var i = 0; i < LIST.length; i++) {
      var r = LIST[i];
      if (r.key === 'withdrawn') rows += '<div class="scw-co-legend-sep">Closed \u2014 never done</div>';
      var c = r.key === cur ? ' class="is-cur"' : '';
      rows += '<dt' + c + '>' + esc(r.name) + '</dt><dd' + c + '>' + esc(r.def) +
        (forSub ? ' <i>' + esc(r.sub) + '</i>' : '') + '</dd>';
    }
    return '<details class="scw-co-legend"><summary>What the statuses mean</summary>' +
      '<div class="scw-co-legend-rule">Only <b>Approved</b> means the work may be done.</div>' +
      '<dl class="scw-co-legend-list">' + rows + '</dl></details>';
  }

  window.SCW.coStatus = {
    legendHtml: legendHtml,
    LIST: LIST,
    key: key, get: get, name: name, label: label, def: def, subLine: subLine,
    step: step, isClosed: isClosed, isApproved: isApproved, isSettled: isSettled,
    title: title
  };
})();
