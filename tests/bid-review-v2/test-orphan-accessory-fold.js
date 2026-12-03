// jsdom smoke test: orphaned SCW-provided accessory lines fold under their device on the reconcile
// grid (2026-12-03, Darke Metals). A bid line whose SOW accessory line was deleted (field_2404 empty →
// a bid-only row) used to render as its own "Not on any SOW" row. When it names its device
// (REL_parent field_2416), carries no labor on any bid and says Require Sub Bid = No, it now folds:
// listed in the device's bid cell with "Remove from the bid", counted in a bar above the grid, left out
// of the grid rows. A priced line, a Require-Sub-Bid-Yes line, a line whose parent is not on the grid,
// and a line on another SOW (other-sow) stay rows. The button posts to Make 06.09 through
// bid-orphan-cleanup.js (payload checked). Harness copied from test-not-on-sow-rows.js.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body id="knack-body scene_1155"></body></html>',
  { url: 'https://scwinstallation.knack.com/installationservices#review-bids/6a2c00010000000000001111' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document;
function jq() { return jqObj; }
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, length: 0 };
jq.fn = {}; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
window.Knack = { views: {}, router: { current_scene_key: 'scene_1155' } }; global.Knack = window.Knack;
window.SCW = { CONFIG: {}, debug() {}, onViewRender() {}, onSceneRender() {} }; global.SCW = window.SCW;
window.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
function load(f) {
  new Function('window', 'document', '$', 'Knack', 'SCW',
    fs.readFileSync(path.join(__dirname, '../../src/features/' + f), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
for (const f of ['bid-review/config.js', 'bid-review-v2/config.js', 'bid-review-v2/transform.js', 'bid-review-v2/card.js', 'bid-orphan-cleanup.js']) load(f);

const ns = window.SCW.bidReviewV2;
const T = ns.transform, card = ns.card;
const FK = window.SCW.bidReview.CONFIG.fieldKeys, SFK = window.SCW.bidReview.CONFIG.sowItemFieldKeys;
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const conn = (id, name) => [{ id, identifier: name }];
const CAM = '6481e5ba38f283002898113c';
const SOW_A = '6a2c000100000000000a1105', SOW_B = '6a2c000100000000000b1684';
const NAME = { [SOW_A]: '1105', [SOW_B]: '1684' };
const ref = ids => ids.map(id => ({ id, identifier: NAME[id] }));
const PKG8 = '6a2c0001000000000000bid8';
function item(id, sows, label, fee) {
  const r = { id, field_1949_raw: conn('p' + id, 'Informant Dual Vision'), field_1958: 'Informant Dual Vision', field_1950: label,
    field_1964: 1, field_2219_raw: conn(CAM, 'Camera / Reader'), field_1946_raw: conn('m1', 'MDF - Clubhouse'), field_2218: 10 };
  r[SFK.sow + '_raw'] = ref(sows); r[SFK.fee] = fee; r[SFK.installFee] = 50; r[SFK.equipmentTotal] = 500;
  return r;
}
function bid(id, o) {
  const r = { id };
  r[FK.sow + '_raw'] = ref(o.sows || []);
  r[FK.bidPackage + '_raw'] = conn(o.pkg || PKG8, 'Bid 8');
  r[FK.relatedSowItem + '_raw'] = o.item ? conn(o.item, o.label || 'X') : [];
  r[FK.proposalBucket + '_raw'] = conn(CAM, 'Camera');
  r[FK.mdfIdf + '_raw'] = conn('m1', 'MDF - Clubhouse');
  r[FK.displayLabel] = o.label || ''; r[FK.productName] = 'Informant Dual Vision';
  r[FK.qty] = 1; r[FK.rate] = o.labor; r[FK.labor] = o.labor;
  if (o.parent) r.field_2416_raw = conn(o.parent, 'parent');
  if (o.rsb != null) r[FK.requireSubBid] = o.rsb;
  if (o.product) r[FK.productName] = o.product;
  if (o.notes) r[FK.notes] = o.notes;
  return r;
}
const sowItems = [
  item('iA',  [SOW_A], 'I-001',    700),   // on the SOW being reviewed
  item('iB',  [SOW_B], 'RA-I-002', 750),   // on 1684 only — Bid 8 prices it
  item('iB0', [SOW_B], 'RA-I-009', 0),     // on 1684 only — Bid 8 lists it at $0
  item('iC',  [SOW_B], 'RA-I-020', 300)    // on 1684 only — on NO bid → tray material
];
const bids = [
  bid('bA',  { item: 'iA',  label: 'I-001',    labor: 700 }),
  bid('bB',  { item: 'iB',  label: 'RA-I-002', labor: 750 }),   // other-sow on the 1105 grid
  bid('bB0', { item: 'iB0', label: 'RA-I-009', labor: 0 }),     // other-sow at $0 — still a gap
  bid('bE',  { item: null,  label: 'E-003',    labor: 400 }),   // bid-only (item on no SOW)
  bid('bE0', { item: null,  label: 'E-004',    labor: 0 })      // bid-only at $0 — placeholder, suppressed
];


function flatRows(grid) {
  const out = [];
  for (const g of grid.groups) { out.push(...(g.rows || [])); for (const s of (g.subgroups || [])) out.push(...(s.rows || [])); }
  return out;
}
function rowById(grid, id) { return flatRows(grid).find(r => r.id === id) || null; }


const sowItems2 = [
  item('iA', [SOW_A], 'I-001', 700),    // camera on the SOW
  item('iF', [SOW_A], 'I-002', 700)     // second camera
];
const bids2 = [
  bid('bA',  { item: 'iA', label: 'I-001', labor: 700 }),
  bid('bF',  { item: 'iF', label: 'I-002', labor: 700 }),
  // Orphans: SOW line deleted → no field_2404; name the camera's BID record as parent.
  bid('o1', { item: null, label: 'I-001', labor: 0, parent: 'bA', rsb: 'No', product: 'Electrical Box Mount' }),
  bid('o2', { item: null, label: 'I-001', labor: 0, parent: 'bA', rsb: false, product: 'Wall Mount Bracket' }),
  bid('o3', { item: null, label: 'I-002', labor: 0, parent: 'bF', rsb: 'No', product: 'Pendant Mount', notes: 'Pendant goes on the beam' }),
  // Stay rows:
  bid('k1', { item: null, label: 'I-001', labor: 25, parent: 'bA', rsb: 'No', product: 'Priced bracket' }),
  bid('k2', { item: null, label: 'I-001', labor: 0, parent: 'bA', rsb: 'Yes', product: 'RSB yes mount' }),
  bid('k3', { item: null, label: 'X-9',   labor: 0, parent: 'zzzzzzzzzzzzzzzzzzzzzzzz', rsb: 'No', product: 'Parent gone' }),
  bid('k4', { item: null, label: 'E-004', labor: 0, rsb: 'No', product: 'No parent at all' })
];
const pkgs2 = [{ id: PKG8, field_2636: 'Bid 521', field_2550: 'Submitted' }];
const st = T.buildState(bids2, sowItems2, pkgs2);
const g = st.sowGrids.find(x => x.sowId === SOW_A);
const ids = flatRows(g).map(r => r.id).sort();
check('folded orphans are not grid rows; the rest stay', ids, ['bA', 'bF', 'k1', 'k2', 'k3', 'k4']);
check('folded orphans are not in grid.rows (totals / diff panel)', g.rows.some(r => ['o1', 'o2', 'o3'].includes(r.id)), false);
const pA = rowById(g, 'bA'), pF = rowById(g, 'bF');
check('camera I-001 carries its two orphans on Bid 521', (pA.orphanAcc[PKG8] || []).map(e => [e.id, e.productName]),
  [['o1', 'Electrical Box Mount'], ['o2', 'Wall Mount Bracket']]);
check('camera I-002 carries its one', (pF.orphanAcc[PKG8] || []).map(e => e.id), ['o3']);
check('grid-level list per bid', (g.orphanAccessories[PKG8] || []).map(e => e.id), ['o1', 'o2', 'o3']);
check('column total unchanged by the fold (orphans are $0)', g.packages[0].subBidTotal, 700 + 700 + 25);

// card: the device cell lists them with the button; the bar above the grid offers all three.
const td = card.buildBidCell(pA.cellsByPackage[PKG8], pA, g.packages[0], SOW_A, false);
const box = td.querySelector('.scw-bid-review-v2__orphan-acc');
check('device cell shows the orphan box', !!box, true);
check('box lists both accessories', box && [...box.querySelectorAll('li')].map(li => li.textContent), ['Electrical Box Mount', 'Wall Mount Bracket']);
const cbtn = box && box.querySelector('[data-action="orphan_acc_off_bid"]');
check('cell button carries the bid + the two survey ids', cbtn && [cbtn.getAttribute('data-pkg-id'), cbtn.getAttribute('data-ids'), cbtn.getAttribute('data-sow-id'), cbtn.getAttribute('data-bid-name')], [PKG8, 'o1,o2', SOW_A, 'Bid 521']);
check('cell button names the bid', cbtn && cbtn.textContent, 'Remove these 2 from Bid 521');
check('cell box says what Remove does', box && /deletes a line with nothing on it from the survey\. A line with a note or a photo is kept on the survey instead: off Bid 521, no longer under its device, with an SCW note saying why\./.test(box.textContent), true);
const tdF = card.buildBidCell(pF.cellsByPackage[PKG8], pF, g.packages[0], SOW_A, false);
check('a line with a sub note is tagged kept', [...tdF.querySelectorAll('.scw-bid-review-v2__orphan-acc-list li')].map(li => li.textContent), ['Pendant Mount has a sub note · kept']);
check('cell head names the bid', box && box.querySelector('.scw-bid-review-v2__orphan-acc-head').textContent, '2 accessories on Bid 521, not on any SOW · no labor');
const tdK = card.buildBidCell(rowById(g, 'k1').cellsByPackage[PKG8], rowById(g, 'k1'), g.packages[0], SOW_A, false);
check('a row without orphans has no box', !!tdK.querySelector('.scw-bid-review-v2__orphan-acc'), false);
const section = card.buildSowSection(g);
const bar = section.querySelector('.scw-bid-review-v2__orphan-bar');
check('bar above the grid', !!bar, true);
const bbtn = bar && bar.querySelector('[data-action="orphan_acc_off_bid"]');
check('bar button takes all three', bbtn && [bbtn.getAttribute('data-ids'), bbtn.textContent], ['o1,o2,o3', 'Remove these 3 from Bid 521']);
check('bar names the bid and the count', bar && /Bid 521 still lists 3 SCW-provided accessories that no SOW line carries/.test(bar.textContent), true);
check('bar names each accessory with its device', bar && [...bar.querySelectorAll('.scw-bid-review-v2__orphan-bar-list li')].map(li => li.textContent),
  ['Electrical Box Mount on I-001', 'Wall Mount Bracket on I-001', 'Pendant Mount on I-002 has a sub note · kept']);
check('bar says what Remove does', bar && /Removing them deletes a line with nothing on it from the survey\. A line with a note or a photo is kept on the survey instead: off Bid 521, no longer under its device, with an SCW note saying why\. The sub is not sent a change request\./.test(bar.textContent), true);
const noOrph = T.buildState(bids, sowItems, [{ id: PKG8, field_2636: 'Bid 8' }]).sowGrids.find(x => x.sowId === SOW_A);
check('no bar when nothing folds', !!card.buildSowSection(noOrph).querySelector('.scw-bid-review-v2__orphan-bar'), false);

// basis filter hiding the bid's column: nothing folds onto it (the rows park as husks as before).
ns.basisFilter = { hiddenFor() { const h = {}; h[PKG8] = true; return h; }, basisOf() { return ''; } };
const gh = T.buildState(bids2, sowItems2, pkgs2).sowGrids.find(x => x.sowId === SOW_A);
check('hidden column: no fold', Object.keys(gh.orphanAccessories || {}).length, 0);
delete ns.basisFilter;

// bid-orphan-cleanup.js: takeOffBid posts one payload; afterSowLinesDeleted reads Bid Source first.
const posts = [];
jq.ajax = function (o) { posts.push(JSON.parse(o.data)); setTimeout(() => o.success && o.success('Accepted'), 0); };
window.SCW.CONFIG.MAKE_BID_ORPHAN_CLEANUP_WEBHOOK = 'https://hook.us1.make.com/test';
window.Knack.getUserAttributes = () => ({ email: 'ops@getscw.com' });
(async () => {
  const res = await window.SCW.bidOrphans.takeOffBid(PKG8, ['o1', 'o2'], { sowId: SOW_A, bidName: 'Bid 521' });
  check('takeOffBid ok', res.ok, true);
  check('takeOffBid payload', posts[0], { reason: 'reconcile-take-off-bid', packageId: PKG8, bidName: 'Bid 521', surveyItemIds: ['o1', 'o2'], sowId: SOW_A, triggeredBy: 'ops@getscw.com' });
  window.Knack.views.view_3962 = { model: { data: { models: [
    { attributes: { id: 'L1', field_2630_raw: [{ id: 'sv1', identifier: 'x' }] } },
    { attributes: { id: 'L2', field_2630_raw: [] } },
    { attributes: { id: 'L3', field_2630_raw: [{ id: 'sv3', identifier: 'y' }, { id: 'sv1', identifier: 'x' }] } }
  ] } } };
  const O = window.SCW.bidOrphans;
  check('deletes on view_3962 queue the Bid Source ids', O.afterSowLinesDeleted('view_3962', ['L1', 'L2', 'L3']), 2);
  check('deletes on a view without Bid Source send nothing', O.afterSowLinesDeleted('view_3586', ['L1']), 0);
  await O._flush();
  check('worksheet payload', posts[1], { reason: 'sow-line-deleted', packageId: '', surveyItemIds: ['sv1', 'sv3'], sowLineIds: ['L1', 'L3'], viewKey: 'view_3962', triggeredBy: 'ops@getscw.com' });
  window.SCW.CONFIG.MAKE_BID_ORPHAN_CLEANUP_WEBHOOK = 'PLACEHOLDER';
  check('no hook: nothing queued', O.afterSowLinesDeleted('view_3962', ['L1']), 0);
  // The confirm window names every line + its device, says what happens; Keep / Esc = no.
  const items = g.orphanAccessories[PKG8];
  let p = O.confirmTakeOff({ bidName: 'Bid 521', items });
  let modal = document.querySelector('.scw-bo-modal');
  check('confirm title', modal && modal.querySelector('.scw-bo-title').textContent, 'Remove these 3 lines from Bid 521?');
  check('confirm lists each line with its device', modal && [...modal.querySelectorAll('.scw-bo-list li')].map(li => li.textContent),
    ['Electrical Box Mount on I-001', 'Wall Mount Bracket on I-001', 'Pendant Mount on I-002 has a sub note · kept']);
  check('confirm says what happens', modal && [...modal.querySelectorAll('.scw-bo-what li')].map(li => li.textContent), [
    'A line with nothing on it is deleted from the survey, so it also leaves any other bid it is on.',
    'A line with a note or a photo is kept on the survey: it leaves Bid 521, is no longer attached to its device, and gets an SCW note saying it was taken off and why. One line above has a sub note.',
    'The bid total does not change, and the sub is not sent a change request.']);
  check('confirm buttons: destructive-last order', modal && [...modal.querySelectorAll('.scw-bo-actions button')].map(b => b.textContent), ['Keep them', 'Remove 3 from Bid 521']);
  modal.querySelector('.scw-bo-go').click();
  check('Remove resolves true', await p, true);
  check('window closed', !!document.querySelector('.scw-bo-modal'), false);
  p = O.confirmTakeOff({ bidName: 'Bid 521', items: items.slice(0, 1) });
  check('one line reads singular', document.querySelector('.scw-bo-title').textContent, 'Remove this line from Bid 521?');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  check('Esc resolves false', await p, false);

  console.log(fails ? fails + ' FAILED' : 'all passed');
  process.exit(fails ? 1 : 0);
})();
