// Node smoke test: invoice lines built from a proposal's JSON snapshot (SCW.pdfExport.buildInvoiceItems).
// Covers where a proposal-level ("lump sum") discount lands: it comes off EQUIPMENT as one negative
// "Proposal Discount" line, installation stays whole, and the invoice still foots to the proposal total.
// Only a discount larger than the equipment subtotal spills onto the labor line.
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
// No grid model loaded: labor comes from the snapshot rows (field_2028_raw).
window.Knack = { views: {}, router: { current_scene_key: 'scene_1096' } }; global.Knack = window.Knack;
window.SCW = { CONFIG: {}, debug() {}, onViewRender() {}, onSceneRender() {} }; global.SCW = window.SCW;
new Function('window', 'document', '$', 'Knack', 'SCW',
  fs.readFileSync(path.join(__dirname, '../../src/features/proposal-pdf-export.js'), 'utf8'))(window, document, jq, window.Knack, window.SCW);
const build = window.SCW.pdfExport.buildInvoiceItems;

let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const r2 = (n) => Math.round(n * 100) / 100;
const sum = (list) => r2(list.reduce((a, x) => a + x.lineTotal, 0));
// One snapshot row: bucket, sku, name, qty, net unit price, labor value.
const row = (bucket, sku, name, qty, unit, labor) => ({
  field_2219_raw: [{ id: 'b', identifier: bucket }], field_1963_raw: sku, field_1958_raw: name,
  field_1964_raw: qty, field_2268_raw: unit, field_2269_raw: r2(qty * unit), field_2028_raw: labor, field_2218: 1
});
const totals = (disc) => ({ lines: [
  { type: 'total', label: 'Equipment Total', value: '$0.00' },
  { type: 'disc', label: 'Line Item Discounts', value: '–$50.00' },       // already inside the net unit prices: must be ignored
  ...(disc ? [{ type: 'disc', label: 'Proposal Discount', value: '–$' + disc.toFixed(2) }] : []),
  { type: 'total', label: 'Grand Total', value: '$0.00' }
] });
// Equipment $3,000 (2 × $1,000 cameras + $1,000 recorder), installation $2,500.
const snap = () => ({ view_3896: [
  row('Cameras', 'CAM-1', 'Camera', 2, 1000, 1500),
  row('Recorders', 'NVR-1', 'Recorder', 1, 1000, 500),
  row('Other Services', '', '', 1, 0, 500)
] });

// 1. No proposal discount: nothing changes.
let it = build(snap(), 'SW1', totals(0), false);
check('no proposal discount: equipment lines only, labor whole, total foots',
  [it.equipment.length, sum(it.equipment), it.labor.lineTotal, it.invoiceTotal, it.proposalDiscount, it.proposalDiscountOnEquipment, it.proposalDiscountOnLabor],
  [2, 3000, 2500, 5500, 0, 0, 0]);

// 2. Proposal discount smaller than equipment: one negative equipment line, labor untouched.
it = build(snap(), 'SW1', totals(825.3), false);
const disc = it.equipment[it.equipment.length - 1];
check('proposal discount comes off equipment as one negative line',
  [disc.description, disc.qty, disc.unitPrice, disc.lineTotal, disc.isProposalDiscount, disc.sku],
  ['Proposal Discount', 1, -825.3, -825.3, true, '']);
check('product lines keep their unit prices; installation is not discounted',
  [it.equipment.slice(0, -1).map(e => [e.sku, e.qty, e.unitPrice, e.lineTotal]), it.labor.lineTotal, it.labor.laborSubtotal, it.labor.proposalDiscount],
  [[['CAM-1', 2, 1000, 2000], ['NVR-1', 1, 1000, 1000]], 2500, 2500, 0]);
check('equipment nets to list minus discount and the invoice foots to the proposal total',
  [sum(it.equipment), it.invoiceTotal, it.proposalDiscount, it.proposalDiscountOnEquipment, it.proposalDiscountOnLabor],
  [2174.7, 4674.7, 825.3, 825.3, 0]);
check('every line is Xero-safe: no negative quantity, qty × unit = line total',
  it.equipment.concat([it.labor]).every(e => e.qty > 0 && r2(e.qty * e.unitPrice) === e.lineTotal), true);

// 3. Discount larger than the equipment subtotal: equipment nets to zero, only the excess comes off labor.
it = build(snap(), 'SW1', totals(3400), false);
check('discount above the equipment subtotal: equipment nets to 0, the excess comes off labor',
  [sum(it.equipment), it.labor.lineTotal, it.labor.proposalDiscount, it.invoiceTotal, it.proposalDiscountOnEquipment, it.proposalDiscountOnLabor],
  [0, 2100, 400, 2100, 3000, 400]);

// 4. Services-only proposal (no equipment): the discount has nowhere else to go.
it = build({ view_3896: [row('Other Services', '', '', 1, 0, 2000)] }, 'SW1', totals(150), false);
check('no equipment at all: the whole discount falls to labor, no discount line',
  [it.equipment.length, it.labor.lineTotal, it.invoiceTotal, it.proposalDiscountOnEquipment, it.proposalDiscountOnLabor],
  [0, 1850, 1850, 0, 150]);

// 5. Change order that nets positive with a proposal discount: same rule.
it = build({ view_3896: [row('Cameras', 'CAM-1', 'Camera', 3, 1000, 900), row('Cameras', 'CAM-9', 'Old camera', -1, 400, -100)] }, 'SW2CO', totals(260), true);
check('change order: discount is a negative equipment line, lines stay Xero-safe, total foots',
  [it.isCredit, sum(it.equipment), it.labor.lineTotal, it.invoiceTotal, it.equipment.every(e => e.qty > 0), it.equipment.filter(e => e.isProposalDiscount).map(e => e.lineTotal)],
  [false, 2340, 800, 3140, true, [-260]]);

console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS');
process.exit(fails ? 1 : 0);
