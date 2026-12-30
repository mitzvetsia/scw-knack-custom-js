// jsdom smoke test: the bid document knows when view_3550 holds only part of the bid (Builder page size 100),
// pages the rest in through change-record-limit, says so on the page, and the submit refuses until complete.
// page and the bid PDF. Driven by the real module and the real proposal-pdf-export over records
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'https://scwinstallation.knack.com/installationservices#bids/edit-bid-package/6ae14fd6c1102c4a50124d4d' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.DOMParser = window.DOMParser; global.Node = window.Node;
function jq() { return jqObj; }
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, ajaxError() { return jqObj; }, length: 0 };
jq.fn = {}; jq.ajax = () => ({ done() { return this; }, fail() { return this; } });
window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
window.Knack = { views: {}, router: { current_scene_key: 'scene_1149' }, getUserAttributes: () => ({ id: 'u', name: 'Tester', email: 'tester@getscw.com' }) };
global.Knack = window.Knack;
const renders = [];
window.SCW = {
  CONFIG: {}, debug() {}, onViewRender(v, fn) { renders.push([v, fn]); }, onSceneRender() {},
  isInternalUser() { return true; },
  projectId: { resolve() { return { id: '60524852230', source: 'derived' }; } }   // no banner()/footer(): the module's inline fallback renders
};
global.SCW = window.SCW;
for (const f of ['sub-bid-document.js', 'proposal-pdf-export.js']) {
  new Function('window', 'document', '$', 'Knack', 'SCW',
    fs.readFileSync(path.join(__dirname, '../../src/features/' + f), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
const bd = window.SCW.bidDocument, pdf = window.SCW.pdfExport;
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const textOf = el => (el ? el.textContent : '').replace(/\s+/g, ' ').trim();

// ── the scene: view_3552 (bid header details) + view_3550 (the grid, hidden under the document) ──
const B465 = '6ae14fd6c1102c4a50124d4d', B24 = '6a14c1687cae8915d175c51c';
const ALL = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sr20-bid-items.json'), 'utf8'));
const onBid = bidId => ALL.filter(r => (r.field_2415_raw || []).some(b => b.id === bidId));
function scene(header) {
  document.body.innerHTML =
    '<div id="kn-scene_1149" class="kn-scene">' +
      '<div id="view_3552" class="kn-view kn-details">' +
        '<div class="kn-label-none field_2638"><div class="kn-detail-body">' + header.title + ' |</div></div>' +
        '<div class="kn-detail field_2635"><div class="kn-detail-label">Expiration Date</div><div class="kn-detail-body">' + header.expires + '</div></div>' +
        '<div class="kn-detail field_666"><div class="kn-detail-label">Client Site</div><div class="kn-detail-body">Testies Coat Factory - Montague, MI</div></div>' +
        '<div class="kn-detail field_2410"><div class="kn-detail-label">Project Address</div><div class="kn-detail-body">11 Richland Street, Asheville, NC 28806</div></div>' +
        '<div class="kn-detail field_2631" style="display:none"><div class="kn-detail-label">CU task</div><div class="kn-detail-body">86xyz</div></div>' +
      '</div>' +
      '<div id="view_3550" class="kn-view kn-table">' +
        '<div class="view-header"><h2>Bid Items</h2></div>' +
        '<div class="kn-table-wrapper"><table class="kn-table"><tbody><tr id="6ae14fdd2c7afed0f49507bd"><td>Scout 8.0</td></tr></tbody></table></div>' +
        '<div class="kn-records-nav"></div>' +
      '</div>' +
      '<div id="view_3679" class="kn-view kn-form"><form><button type="submit">Finalize &amp; Submit to SCW</button></form></div>' +
    '</div>';
}
function load(records) {
  window.Knack.views.view_3550 = { model: { data: { models: records.map(r => ({ attributes: r })) }, view: { rows_per_page: 1000 } } };
}

// Bid 498 (Toyota 801, 2026-11-20): 227 items on the bid, the grid held its first 100.
const recs = onBid(B465);
scene({ title: '60524852230-SR20-B465', expires: '11/27/2026' });
let paged = [];
window.SCW.recordLimit = { forceFullLoad(v) { paged.push(v); }, totalOf(v, d) { return d && d.total_records; } };
window.Knack.views.view_3550 = { model: { data: { models: recs.slice(0, 2).map(r => ({ attributes: r })), total_records: recs.length }, view: {} } };
check('completeness: 2 of N is not complete', bd.completeness('view_3550'), { loaded: 2, total: recs.length, complete: false });
bd.render('view_3550');
check('a short grid asks change-record-limit to page in the rest', paged, ['view_3550']);
const note = document.querySelector('#view_3550 .scw-bid-doc-note--partial');
check('the page says the totals are incomplete', !!note && /Still loading this bid: 2 of/.test(note.textContent), true);

// Every item loaded → complete, no note, no paging.
paged = [];
window.Knack.views.view_3550 = { model: { data: { models: recs.map(r => ({ attributes: r })), total_records: recs.length }, view: {} } };
check('completeness: all loaded', bd.completeness('view_3550').complete, true);
bd.render('view_3550');
check('a complete grid pages nothing', paged, []);
check('no partial note once complete', !!document.querySelector('#view_3550 .scw-bid-doc-note--partial'), false);

// No total anywhere (an older model) → treated as complete; nothing to compare.
window.Knack.views.view_3550 = { model: { data: { models: recs.map(r => ({ attributes: r })) }, view: {} } };
window.SCW.recordLimit = undefined;
check('unknown total counts as complete', bd.completeness('view_3550').complete, true);

// The submit gate in proposal-pdf-export reads completeness before it posts.
const src = fs.readFileSync(path.join(__dirname, '../../src/features/proposal-pdf-export.js'), 'utf8');
check('the sub-bid submit refuses a partial document', /bidDocument\.completeness\(\)[\s\S]{0,200}if \(!bdc\.complete\)/.test(src), true);

console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
