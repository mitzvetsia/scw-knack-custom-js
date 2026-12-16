// jsdom smoke test: bid-review/change-requests.js — "Revise bid to match" (sourceFromSow) records the
// BID's value as the "from" side (2026-12-16, KO Storage SW1924 / bid B481). The modal prefills from a
// SOW-shaped cell; the saved item's `current` used to be read off that cell, so a camera at IDF 4 on
// the bid and B Building on the SOW went to the sub as "MDF/IDF: B Building → B Building" and was read
// as no change. Also: a field whose from == to never reaches the card, the payload fields, the HTML or
// the plain text, and the reciprocal diff runs against the bid's connections.
// Harness copied from test-cr-dead-sow-link.js.
// survives it throwing.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body id="knack-body scene_1155"></body></html>',
  { url: 'https://scwinstallation.knack.com/installationservices#team-calendar/project-dashboard/69f0d4b567a35332e743cc27/review-bids/69f0d4b567a35332e743cc27' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.sessionStorage = window.sessionStorage;
global.Event = window.Event;
// The module logs every unlink step — keep the run readable, keep the lines for one assertion.
const logs = [];
console.info = (...a) => logs.push(['info', a.join(' ')]);
console.warn = (...a) => logs.push(['warn', a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')]);
// jQuery stub: Deferred + when (the submit returns a promise), document.trigger capture.
const triggers = [];
function Deferred() {
  const cbs = { done: [], fail: [] }; let state = 'pending', val;
  const d = {
    resolve(v) { if (state === 'pending') { state = 'resolved'; val = v; cbs.done.forEach(f => f(v)); } return d; },
    reject(v) { if (state === 'pending') { state = 'rejected'; val = v; cbs.fail.forEach(f => f(v)); } return d; },
    promise() { return { then(ok, ko) { if (ok) (state === 'resolved' ? ok(val) : cbs.done.push(ok)); if (ko) (state === 'rejected' ? ko(val) : cbs.fail.push(ko)); return this; }, done(f) { return this.then(f); }, fail(f) { return this.then(null, f); } }; },
    then(ok, ko) { return d.promise().then(ok, ko); }
  };
  return d;
}
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger(name, args) { triggers.push({ name, args }); return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, length: 0 };
function jq() { return jqObj; }
jq.fn = {}; jq.Deferred = Deferred; jq.when = function () { const d = Deferred(); d.resolve(); return d.promise(); };
jq.extend = Object.assign; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
// SOW line items on the reconcile grid's model (view_3921). li4 is a bracket whose parent is li1.
const SOW_A = 'aaaaaaaaaaaaaaaaaaaaaaaa', SOW_B = 'bbbbbbbbbbbbbbbbbbbbbbbb', SOW_C = 'cccccccccccccccccccccccc';
const SOW_NAMES = { [SOW_A]: '1589', [SOW_B]: '1628', [SOW_C]: '1700' };
const li = (id, label, sows, extra) => Object.assign({ id, field_1950: label, field_1949: 'Vista Dome 4MP', field_2154_raw: sows.map(s => ({ id: s, identifier: SOW_NAMES[s] })) }, extra || {});
const items = {
  li1: li('li1', 'C-001', [SOW_A, SOW_B]), li2: li('li2', 'C-002', [SOW_A]), li3: li('li3', 'C-003', [SOW_A, SOW_B]),
  li4: li('li4', 'MB-001', [SOW_A, SOW_B], { field_1949: 'Wall Mount Bracket', field_2464_raw: [{ id: 'li1', identifier: 'C-001' }] }),
  li5: li('li5', 'C-005', [SOW_A, SOW_B]),
  // "Not on this SOW" rows on 1589's tab: li6 lives on 1628 only, li8 on 1628 + 1700; li7 is on no SOW.
  li6: li('li6', 'C-006', [SOW_B]), li7: li('li7', 'C-007', []), li8: li('li8', 'C-008', [SOW_B, SOW_C]),
};
window.Knack = {
  api_url: 'https://api.knack.com', router: { current_scene_key: 'scene_1155' },
  getUserAttributes() { return { id: 'u1', name: 'Micah', email: 'x@getscw.com' }; }, getUserToken() { return 'tok'; },
  views: { view_3921: { model: { data: { models: Object.values(items).map(a => ({ attributes: a })) } } } }
};
global.Knack = window.Knack;
const reqs = [];
window.SCW = { CONFIG: {}, bidReview: {}, debug() {}, onViewRender() {}, onSceneRender() {},
  knackAjax(o) { reqs.push(o); return {}; },
  knackRecordUrl(v, id) { return 'https://api.knack.com/v1/pages/scene_1155/views/' + v + '/records/' + id; } };
global.SCW = window.SCW;
function load(rel) {
  new Function('window', 'document', '$', 'Knack', 'SCW',
    fs.readFileSync(path.join(__dirname, '../../src/features/' + rel), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
load('bid-review/config.js');
const v1 = window.SCW.bidReview;
const toasts = []; v1.renderToast = (m, t) => toasts.push([t, m]); v1.rerender = () => {};
load('bid-review/change-requests.js');
const cr = v1.changeRequests;
Object.assign(cr._unlink, { gapMs: 0, baseMs: 1, jitterMs: 0, attempts: 3, secondPassMs: 5 });
let refreshes = 0; v1.refresh = () => { refreshes++; };
const notice = () => document.getElementById('scw-bid-cr-unlink-notice');

let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}

// The bid line: camera E-002 at IDF 4, qty 1. The SOW line: same camera at B Building.
const bidCell = { id: 'bid1', productName: 'Deputy 8.0', qty: 1, rate: 150, laborDesc: 'Install camera',
  bidMdfIdf: 'HEADEND: : IDF 4', bidMdfIdfIds: ['mdf4'], bidConnTo: 'SW-01', bidConnToIds: ['sw1'],
  bidExistCabling: 'No', bidPlenum: 'No', bidExterior: 'Yes', bidDropLength: '100', bidConduit: '0' };
const sowCell = { id: 'bid1', productName: 'Deputy 8.0', qty: 1, rate: 150, laborDesc: 'Install camera',
  bidMdfIdf: 'HEADEND: : B Building', bidMdfIdfIds: [], bidConnDevice: '', bidConnDeviceIds: [], bidConnTo: '', bidConnToIds: [],
  bidExistCabling: 'No', bidPlenum: 'No', bidExterior: 'Yes', bidDropLength: '100', bidConduit: '0' };
cr.open({
  rowId: 'row1', pkgId: 'pkg1', pkgName: 'B481', sowId: SOW_A, sowName: '1589', sowItemId: 'li1',
  displayLabel: 'E-002', productName: 'Deputy 8.0', cell: sowCell, bidCell: bidCell, sourceFromSow: true,
  connOptions: { bidMdfIdf: [{ id: 'mdf4', identifier: 'HEADEND: : IDF 4' }, { id: 'mdfB', identifier: 'HEADEND: : B Building' }],
    bidConnTo: [{ id: 'sw1', identifier: 'SW-01' }], bidConnDevice: [] },
  gridRows: [], visibility: { qty: true, cabling: true, connDevice: false },
});
const checkedMdf = document.querySelector('[data-field="bidMdfIdf"] input:checked') ||
  Array.from(document.querySelectorAll('input[type="radio"]:checked')).find(r => r.value === 'mdfB' || r.value === 'mdf4');
check('modal prefills the SOW MDF/IDF', checkedMdf && checkedMdf.value, 'mdfB');
document.querySelector('.scw-bid-cr-modal__btn--add').click();
const item = (cr.getPending().pkg1 || { items: [] }).items.find(i => i.rowId === 'row1');
check('item saved', !!item, true);
check('from = the bid MDF/IDF', item.current.bidMdfIdf, 'HEADEND: : IDF 4');
check('from carries the bid ids', item.current.bidMdfIdfIds, ['mdf4']);
check('to = the SOW MDF/IDF', item.requested.bidMdfIdf, 'HEADEND: : B Building');
const pl = cr._buildSubmitPayload('pkg1');
const entry = pl.items.find(x => x.rowId === 'row1');
const mdfField = entry.fields.find(f => f.field === 'bidMdfIdf');
check('payload field from → to', mdfField && [mdfField.from, mdfField.to], ['HEADEND: : IDF 4', 'HEADEND: : B Building']);
check('plain text reads IDF 4 → B Building', /MDF\/IDF: HEADEND: : IDF 4 → HEADEND: : B Building/.test(entry.plainText), true);
// Connected To: the SOW cell has none, the bid has SW-01 — the form falls back to the bid, so no change.
check('unchanged Connected To not sent', entry.fields.some(f => f.field === 'bidConnTo'), false);

// A no-op line saved before the fix (from == to) never reaches the sub.
cr.addSilent('pkg2', 'B482', SOW_A, '1589', { rowId: 'row2', bidRecordId: 'bid2', displayLabel: 'E-003',
  current: { bidMdfIdf: 'HEADEND: : B Building', qty: 2, bidConnTo: 'SW-01', bidConnToIds: ['sw1'] },
  requested: { bidMdfIdf: 'HEADEND: : B Building', bidMdfIdfIds: ['mdfB'], qty: 3, bidConnTo: 'SW-01', bidConnToIds: ['sw2'] },
  changeNotes: '' });
const e2 = cr._buildSubmitPayload('pkg2').items[0];
check('old no-op MDF/IDF dropped', e2.fields.some(f => f.field === 'bidMdfIdf'), false);
check('real qty change kept', e2.fields.filter(f => f.field === 'qty').map(f => [f.from, f.to]), [[2, 3]]);
check('same label, different record kept', e2.fields.some(f => f.field === 'bidConnTo'), true);
check('plain text has no no-op line', /MDF\/IDF/.test(e2.plainText), false);
const card = cr.buildSummaryCard(cr.getPending().pkg2.items[0], 'pkg2', 'B482');
check('card has no no-op row', /MDF\/IDF/.test(card.textContent), false);
check('summary has no no-op', /MDF\/IDF/.test(cr.summarizeItem(cr.getPending().pkg2.items[0])), false);

console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
