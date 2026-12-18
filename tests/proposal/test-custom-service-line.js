// jsdom smoke test: a Services line whose product is the "Custom Service" placeholder prints like a
// description-only service — no "Custom Service · qty · $0" product row, just the typed description
// with its qty + labor (Mike McGandy, 2026-12-18). A real catalog service keeps its product row.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://scwinstallation.knack.com/installationservices#proposal/x' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.DOMParser = window.DOMParser; global.Node = window.Node;
function jq() { return jqObj; }
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, length: 0 };
jq.fn = {}; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
window.Knack = { views: {}, router: { current_scene_key: 'scene_1096' } }; global.Knack = window.Knack;
window.SCW = { CONFIG: {}, debug() {}, onViewRender() {}, onSceneRender() {} }; global.SCW = window.SCW;
for (const f of ['proposal-grid-v2.js', 'proposal-pdf-export.js']) {
  new Function('window', 'document', '$', 'Knack', 'SCW',
    fs.readFileSync(path.join(__dirname, '../../src/features/' + f), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
const grid = window.SCW.proposalGridV2, pdf = window.SCW.pdfExport;
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const conn = (id, name) => [{ id, identifier: name }];
const SVC = '6977caa7f246edf67b52cbcd', CUSTOM = '6adb74e2c9204f4488ef5d11';
const base = {
  field_1946_raw: [], field_1946: '', field_2228_raw: conn('pt', 'Video'),
  field_2219_raw: conn(SVC, 'Other Services'), field_2219: 'Other Services', field_2218_raw: conn('so', '60'), field_2218: '60',
  field_2464_raw: [], field_2464: '', field_2303_raw: 0, field_2201_raw: 0, field_2201: '$0.00'
};
const money = n => '$' + n.toFixed(2);
function line(id, product, productId, desc, qty, labor, hw) {
  return Object.assign({}, base, { id, field_2208: product, field_1949_raw: productId ? conn(productId, product) : [],
    field_2019: desc, field_1964_raw: qty, field_1964: String(qty), field_2028_raw: labor, field_2028: money(labor),
    field_2201_raw: hw || 0, field_2201: money(hw || 0), field_2203_raw: labor + (hw || 0), field_2203: money(labor + (hw || 0)) });
}
const custom   = line('c1', 'Custom Service -', CUSTOM, 'Pull and terminate 48 replacement drops.', 48, 6669);
const byName   = line('c2', 'Custom Service', '', 'Lift rental for the warehouse.', 1, 900);
const catalog  = line('s1', 'Onboarding Fee', 'prod-onb', 'Technician plugs in the onboarding hardware.', 1, 150, 500);
const plain    = line('p1', '', '', 'Permit filing with the city.', 1, 250);
window.Knack.views.view_4140 = { model: { data: { models: [custom, byName, catalog, plain].map(a => ({ attributes: a })) } } };

const data = grid.buildPublishData('view_3341');
const svc = data.sections.reduce((a, s) => a.concat(s.buckets || []), []).find(b => /service/i.test(b.label || ''));
check('only the catalog service keeps a product row; the Custom Service lines join the description-only lines',
  svc.products.map(p => p.label).sort(), ['', 'Onboarding Fee']);
check('each Custom Service description is its own line with its qty and labor',
  svc.products.find(p => p.label === '').lineItems.map(li => [li.label, li.qty, li.cost]),
  [['Pull and terminate 48 replacement drops.', 48, '$6,669.00'], ['Lift rental for the warehouse.', 1, '$900.00'], ['Permit filing with the city.', 1, '$250.00']]);
const html = pdf.buildPdfHtml({ views: [Object.assign({ type: 'grid', title: 'T' }, data)] });
check('PDF never prints "Custom Service"', /Custom Service/.test(html), false);
check('PDF keeps the catalog service name and the custom description',
  [html.indexOf('Onboarding Fee') > 0, html.indexOf('Pull and terminate 48 replacement drops.') > 0], [true, true]);

// A Custom-named product in a NON-services bucket is left alone (the rule is for services only).
const eq = Object.assign({}, custom, { id: 'e1', field_2219_raw: conn('bk', 'Other Equipment'), field_2219: 'Other Equipment', field_2218_raw: conn('so2', '20'), field_2218: '20' });
window.Knack.views.view_4140 = { model: { data: { models: [{ attributes: eq }] } } };
const eqData = grid.buildPublishData('view_3341');
check('outside the Services bucket the product row stays',
  eqData.sections[0].buckets[0].products[0].label, 'Custom Service -');

console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
