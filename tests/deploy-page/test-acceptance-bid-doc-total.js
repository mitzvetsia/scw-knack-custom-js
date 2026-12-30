// jsdom smoke test: acceptance-card.js reads the sub's total off the LINE-ITEM bid document (2026-12-30).
// Toyota 801 SW2109 (bid 498) read "no sub bid on file": since 2026-10-28 the bid document
// (sub-bid-document.js) prints its total as `.bid-grand-total` → "Bid total" | "$12,450.00", and
// totalFromBidDoc only knew the old `.pt-value` total. Now it reads both, and the "Bid total" label
// off the text when the class is gone.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://scwinstallation.knack.com/installationservices#deploy/63222296454' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.localStorage = window.localStorage;
const renders = {};
function jq() { return jqObj; }
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, length: 0 };
jq.fn = {}; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
window.setTimeout = function (fn) { fn(); return 0; }; global.setTimeout = window.setTimeout;
window.Knack = { views: {}, router: { current_scene_key: 'scene_1311' } }; global.Knack = window.Knack;
window.SCW = { CONFIG: {}, debug() {}, onViewRender(v, fn) { renders[v] = fn; } }; global.SCW = window.SCW;
console.warn = () => {};
new Function('window', 'document', '$', 'Knack', 'SCW',
  fs.readFileSync(path.join(__dirname, '../../src/features/acceptance-card.js'), 'utf8'))(window, document, jq, window.Knack, window.SCW);

const COLS = [['field_2755', 'Proposal'], ['field_2766', 'Signed'], ['field_2765', 'Paid'], ['field_2940', 'Terms'],
              ['field_3309', 'No sig'], ['field_3310', 'Not billable'], ['field_3311', 'Reason'],
              ['field_2669', 'Equipment total'], ['field_2668', 'Install total'], ['field_2670', 'Project total'], ['field_2944', 'Bid doc']];
const usd = n => n == null ? '' : '$' + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
// One acceptance row as Builder renders it: the proposal money through the connection, the bid document
// (the sub's grand total) as Knack renders the stored fragment.
function row(id, proposal, f) {
  f = f || {};
  const doc = f.doc != null ? f.doc : f.sub == null ? '&nbsp;' :
    '<div class="project-totals"><div class="pt-line pt-line--grand-total"><span class="pt-label">Grand Total</span><span class="pt-value">' + usd(f.sub) + '</span></div></div>';
  const cells = [['field_2755', proposal], ['field_2766', f.signed || 'No'], ['field_2765', f.paid || 'No'], ['field_2940', f.terms || 'No'],
    ['field_3309', f.noSig || 'No'], ['field_3310', f.notBill || 'No'], ['field_3311', ''],
    ['field_2669', f.equip == null ? '' : usd(f.equip)], ['field_2668', f.install == null ? '' : usd(f.install)],
    ['field_2670', f.equip == null && f.install == null ? '' : usd((f.equip || 0) + (f.install || 0))], ['field_2944', doc]];
  return '<tr id="' + id + '">' + cells.map(c => '<td class="' + c[0] + '">' + c[1] + '</td>').join('') + '</tr>';
}
function grid(viewId, rows) {
  return '<div class="scw-ktl-accordion"><div class="scw-ktl-accordion__header"><span class="scw-acc-title">ACCEPTANCE</span>' +
    '<span class="scw-acc-count">' + rows.length + '</span></div><div class="scw-ktl-accordion__body">' +
    '<div class="kn-table kn-view" id="' + viewId + '"><div class="kn-table-wrapper"><table>' +
    '<thead><tr>' + COLS.map(c => '<th class="' + c[0] + '">' + c[1] + '</th>').join('') + '</tr></thead>' +
    '<tbody>' + rows.join('') + '</tbody></table></div></div></div></div>';
}
function render(viewId, rows) {
  document.body.innerHTML = '<div id="kn-scene_1311">' + grid(viewId, rows) + '</div>';
  renders[viewId]();
  return [...document.querySelectorAll('.scw-acpt-foot')].map(band => ({
    cls: band.className.replace('scw-acpt-foot', '').trim(),
    cap: band.querySelector('.scw-acpt-foot__cap').textContent,
    note: (band.querySelector('.scw-acpt-foot__note') || {}).textContent || '',
    split: band.querySelector('.scw-acpt-split') ? [...band.querySelector('.scw-acpt-split').children].map(c => c.textContent).join(' ') : '',
    lines: [...band.querySelectorAll('.scw-acpt-line__val')].map(v => [v.textContent, v.nextSibling.textContent.trim()])
  }));
}
const wrapped = () => !!document.querySelector('.scw-acpt-foots');
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
function laborCol() {
  return document.body.textContent.replace(/\s+/g, ' ');
}
const P = '65204543644-';
const NEW_DOC = '<div class="scw-bid-doc-body"><div style="padding:4px 8px"><span>Project Wide Services</span><span>$12,450.00</span></div>' +
  '<div class="bid-grand-total"><span>Bid total</span><span style="text-align:right">$12,450.00</span></div>' +
  '<div>4 priced items · 89 SCW-provided (89 units), not priced</div></div>';
render('view_3914', [row('a1', P + 'SW2109 | 20261120-12591', { signed: 'Yes', terms: 'Yes', equip: 107450, install: 129091, doc: NEW_DOC })]);
let t = laborCol();
check('new bid document: the sub total is read ($12,450.00 billed by sub)', /\$12,450\.00\s*billed by sub/.test(t), true);
check('new bid document: no "no sub bid on file"', /no sub bid on file/.test(t), false);

const BARE = '<div><div><span>Bid total</span><span>$12,450.00</span></div></div>';
render('view_3914', [row('a1', P + 'SW2109 | 20261120-12591', { signed: 'Yes', terms: 'Yes', equip: 107450, install: 129091, doc: BARE })]);
check('class stripped: the "Bid total" label still reads', /\$12,450\.00\s*billed by sub/.test(laborCol()), true);

render('view_3914', [row('a1', P + 'SW1564 | 20260910-11561', { signed: 'Yes', terms: 'Yes', equip: 2200, install: 5559, sub: 4535 })]);
check('old bid document (.pt-value) still reads', /\$4,535\.00\s*billed by sub/.test(laborCol()), true);

render('view_3914', [row('a1', P + 'SW2204CO | 20261230-12937', { signed: 'Yes', equip: 0, install: 27638 })]);
check('no document: still "no sub bid on file"', /no sub bid on file/.test(laborCol()), true);

console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
