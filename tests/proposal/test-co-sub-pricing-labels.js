// Node smoke test: the CO sub-pricing document (SCW.pdfExport.buildCoSubBidDoc) names every row.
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
new Function('window', 'document', '$', 'Knack', 'SCW',
  fs.readFileSync(path.join(__dirname, '../../src/features/proposal-pdf-export.js'), 'utf8'))(window, document, jq, window.Knack, window.SCW);
const build = window.SCW.pdfExport.buildCoSubBidDoc;


let fails = 0;
function check(label, ok, extra) { if (!ok) fails++; console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  ' + (extra || ''))); }
const svc = { id: '6977caa7f246edf67b52cbcd', identifier: 'Other Services' };
const row = (o) => Object.assign({ field_1958_raw: '', field_1963_raw: '', field_1949_raw: [], field_1946_raw: [],
  field_2219_raw: [svc], field_2965_raw: '' }, o);
// SW2204CO's lines (published 2026-12-30): service lines with no label, text only in field_2020.
const snap = { view_4140: [
  row({ field_2020_raw: 'Lead Weekend Hours Adjustment. 8 hrs per tech per day for Saturday &amp; Sunday Work.', field_1964_raw: 72, field_2150_raw: 70 }),
  row({ field_2020_raw: 'Assistant/Spotter Weekend Hours Adjustment.', field_1964_raw: 72, field_2150_raw: 50 }),
  row({ field_2020_raw: '<p>Additional Lift for Additional Crews (Monthly)</p>', field_1964_raw: 1, field_2150_raw: 4680 }),
  row({ field_2020_raw: 'Travel Expenses for Additional Crews', field_1964_raw: 40, field_2150_raw: 275 }),
  row({ field_1958_raw: 'E-001', field_1964_raw: 1, field_2150_raw: 125, field_2219_raw: [{ id: 'c', identifier: 'Cameras' }] }),
  row({ field_1949_raw: [{ id: 'p', identifier: 'Onboarding Fee' }], field_2020_raw: 'Plug in hardware', field_1964_raw: 1, field_2150_raw: 10 }),
  row({ field_2020_raw: '', field_1964_raw: 1, field_2150_raw: 5 })
] };
const html = build(snap, '65204543644-SW2204CO');
const cells = [...html.matchAll(/<tr class="l3-row"><td>([^<]*)<\/td>/g)].map((m) => m[1]);
check('no row reads "Line item"', cells.every((c) => c !== 'Line item'), JSON.stringify(cells));
check('description names the line (entities decoded)', cells[0] === 'Lead Weekend Hours Adjustment. 8 hrs per tech per day for Saturday &amp; Sunday Work.', cells[0]);
check('tags stripped', cells[2] === 'Additional Lift for Additional Crews (Monthly)', cells[2]);
check('a label still wins', cells.includes('E-001'), JSON.stringify(cells));
check('product + description', cells.includes('Onboarding Fee — Plug in hardware'), JSON.stringify(cells));
check('nothing else → the bucket', cells.includes('Other Services'), JSON.stringify(cells));
check('total unchanged', /CO Sub Total<\/span><span class="pt-value">\$24,460\.00/.test(html), (html.match(/CO Sub Total.{0,80}/) || [''])[0]);
console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
