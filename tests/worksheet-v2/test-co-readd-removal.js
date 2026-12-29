// jsdom test (2026-11-30, CO page): "I have a line item that was removed via CO and now we're adding it
// back… because it was removed via CO earlier the quantity got flipped to -1. Now that we're adding it
// back I need the quantity flipped back to a positive number."
// A removal is a line of its own: Make 13.02 [6] creates it with quantity × −1, CO Action = Remove and
// the install item as its target, and [8] points the install record's Removed-by-CO at that line. It
// has no install item of its own, so it is listed in "Previously Quoted Items", and "+ Add Item" wrote
// only the SOW link and CO Action = Add. Now:
//   • adding it back writes the quantity positive in the same PUT (co-adopt.js fireAdopt)
//   • a line added back BEFORE this build is corrected once, only while the change order is editable
//     (healReAdded) — a hand-typed negative quantity on an ordinary line is never touched
//   • taking it off the change order puts it back as the removal it was (init.js unlink)
//   • the install-items panel says "Being added back", not "Slated for removal" (co-remove.js)
//   • "Remove from this change order" wears a minus, not the broken link the "not connected" warning
//     beside it uses (card.js)
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const nodeTimeout = global.setTimeout;   // Node's own timer: jsdom's, handed to the global, recurses
const PROJ = '6a8340eedcf0d777cfe17727', CO = '6b043f0e442cb7f4dac34ddf', OLDCO = '6ac7c345cff43cc0b03799ee', ALT = '6a00000000000000000000a1';
const dom = new JSDOM('<!doctype html><html><body></body></html>',
  { url: 'https://scwinstallation.knack.com/installationservices#deploy/' + PROJ + '/edit-change-order/' + CO + '/' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.Event = window.Event;
global.MutationObserver = window.MutationObserver;
const alerts = [];
window.alert = m => alerts.push(String(m)); global.alert = window.alert;
window.confirm = () => true; global.confirm = window.confirm;
function jq() { return jqObj; }
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; },
  find() { return jqObj; }, ajaxError() { return jqObj; }, length: 0 };
jq.fn = {};
jq.Deferred = function () {
  let state = 'pending', value; const cbs = [];
  const d = {
    resolve(v) { if (state === 'pending') { state = 'resolved'; value = v; cbs.splice(0).forEach(f => f(v)); } return d; },
    reject() { return d; }, promise() { return d; },
    then(ok) { const n = jq.Deferred(); const run = v => n.resolve(ok ? ok(v) : v); if (state === 'resolved') run(value); else cbs.push(run); return n.promise(); }
  };
  return d;
};
window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};

const CAM = '6481e5ba38f283002898113c', SVC = '6977caa7f246edf67b52cbcd';
const conn = (id, name) => [{ id, identifier: name }];
const MDF = conn('L1', 'HEADEND');
const base = (id, extra) => Object.assign({ id, field_1946_raw: MDF, field_2464_raw: [], field_2207_raw: [],
  field_2219_raw: conn(CAM, 'Camera / Reader'), field_1949: 'Bastion 4.0 - 26ZV4M-4ID', field_1949_raw: conn('pBas', 'Bastion 4.0 - 26ZV4M-4ID') }, extra);
// "Previously Quoted Items" (view_4088 serves no CO action and no target):
const quoted = [
  base('rmOld', { field_1950: 'E-002', field_1964: '-1', field_1964_raw: -1, field_2154_raw: conn(OLDCO, '1838CO') }),          // an earlier CO's removal line
  base('plain', { field_1950: 'E-010', field_1964: '2', field_1964_raw: 2, field_2154_raw: conn(ALT, '1590') }),                // an ordinary quoted line
  base('negHand', { field_1950: 'E-011', field_1964: '-1', field_1964_raw: -1, field_2154_raw: conn(ALT, '1590') }),           // a negative nobody's removal
  base('adopted', { field_1950: 'E-020', field_1964: '1', field_1964_raw: 1,
    field_2154_raw: conn(ALT, '1590').concat(conn(CO, '1926CO')) })                                                            // already on this CO: "✓ Added"
];
// The CO worksheet (view_4079 serves both fields):
const co = [
  base('rmShared', { field_1950: 'E-003', field_1964: '-1', field_1964_raw: -1, field_2965: 'Add', field_2966_raw: conn('dev3', 'E-003'),
    field_2154_raw: conn(OLDCO, '1838CO').concat(conn(CO, '1926CO')) }),                                                       // added back before this build
  base('credit', { field_1950: '', field_1964: '-2', field_1964_raw: -2, field_2965: 'Add', field_2154_raw: conn(CO, '1926CO'),
    field_2219_raw: conn(SVC, 'Other Services'), field_1949: '', field_1949_raw: [], field_2020: 'Goodwill credit' }),          // hand-typed credit, no target
  base('adopted', { field_1950: 'E-020', field_1964: '1', field_1964_raw: 1, field_2965: 'Add',
    field_2154_raw: conn(ALT, '1590').concat(conn(CO, '1926CO')) }),                                                           // an ordinary adopted line
  base('fixed', { field_1950: 'E-004', field_1964: '1', field_1964_raw: 1, field_2965: 'Add', field_2966_raw: conn('dev4', 'E-004'),
    field_2154_raw: conn(OLDCO, '1838CO').concat(conn(CO, '1926CO')) }),                                                       // a removal line already made positive
  base('own', { field_1950: 'E-030', field_1964: '1', field_1964_raw: 1, field_2965: 'Add', field_2154_raw: conn(CO, '1926CO') })
];
// The project's install items (view_4086): Removed-by-CO names the removal LINE (13.02 [8]).
const installs = [
  { id: 'dev2', field_2802: 'E-002', field_2790: 'Bastion 4.0', field_2789: 1, field_2967_raw: conn('rmOld', 'Bastion 4.0') },
  { id: 'dev3', field_2802: 'E-003', field_2790: 'Bastion 4.0', field_2789: 1, field_2967_raw: conn('rmShared', 'Bastion 4.0') },
  { id: 'dev4', field_2802: 'E-004', field_2790: 'Bastion 4.0', field_2789: 1, field_2967_raw: conn('fixed', 'Bastion 4.0') },
  { id: 'dev9', field_2802: 'E-009', field_2790: 'Bastion 4.0', field_2789: 1 }
];
const byView = { view_4088: quoted, view_4079: co, view_4086: installs };
const models = recs => ({ model: { fetch() {}, data: {
  get(id) { const a = recs.find(r => r.id === id); return a ? { attributes: a, set(o) { Object.assign(a, o); } } : null; },
  toJSON() { return recs; }, models: recs.map(r => ({ id: r.id, attributes: r })), length: recs.length
} } });
window.Knack = { views: { view_4088: models(quoted), view_4079: models(co), view_4086: models(installs) },
  router: { current_scene_key: 'scene_1362' }, getUserAttributes() { return { id: 'u1', name: 'Ops', email: 'ops@getscw.com' }; } };
global.Knack = window.Knack;

const ajax = [], refetched = [], rendered = {};
let status = 'Draft';
window.SCW = {
  CONFIG: {}, worksheetV2: {}, debug() {}, onViewRender() {}, onSceneRender() {}, isInternalUser() { return true; },
  coStage: { getStatus: () => status },
  knackRecordUrl(v, id) { return '/v/' + v + '/' + id; },
  knackAjax(o) { ajax.push({ url: o.url, type: o.type, body: o.data ? JSON.parse(o.data) : null }); if (o.success) o.success({ record: {} }); }
};
global.SCW = window.SCW;
require('../_co-status.js')(window);
const load = f => new Function('window', 'document', '$', 'Knack', 'SCW',
  fs.readFileSync(path.join(__dirname, '../../src/features/worksheet-v2/' + f), 'utf8'))(window, document, jq, window.Knack, window.SCW);
for (const f of ['config.js', 'card.js', 'groups.js', 'summary.js', 'warnings.js', 'bulk.js']) load(f);
const ns = window.SCW.worksheetV2;
ns.data = {
  readRecords: v => byView[v] || [], subscribe() {}, attachListeners() {},
  subscribeRendered(vk, fn) { (rendered[vk] = rendered[vk] || []).push(fn); },
  refetchAndNotify: v => refetched.push(v), refetchRecordAndNotify() {}, notify() {}
};
let confirmOpts = null;
ns.confirmModal = o => { confirmOpts = o; return Promise.resolve(true); };
ns.picker = { open() {} };
window.setTimeout = function () {}; global.setTimeout = window.setTimeout;   // init.js's deferred mount
load('init.js');
window.setTimeout = nodeTimeout; global.setTimeout = nodeTimeout;
load('co-adopt.js');
load('co-remove.js');

const sleep = ms => new Promise(r => nodeTimeout(r, ms));
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const A = ns.coAdopt;
const putFor = id => ajax.filter(a => a.url === '/v/view_4079/' + id).map(a => a.body);
function adoptClick(id) {
  const b = document.createElement('button');
  b.className = 'scw-co-adopt-btn';
  b.setAttribute('data-scw-co-adopt', id);
  b.setAttribute('data-scw-co-adopt-view', 'view_4088');
  document.body.appendChild(b);
  b.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
}

(async () => {
  // ── 1. What counts as a removal line ─────────────────────────────────────────────────────
  check('an install record’s Removed-by-CO names the line → a removal line (the adopt panel serves no action / target)',
    A.isRemovalLine(quoted[0], 'view_4079'), true);
  check('an ordinary quoted line is not', A.isRemovalLine(quoted[1], 'view_4079'), false);
  check('a negative quantity alone is not (no install record names it, no target)', A.isRemovalLine(quoted[2], 'view_4079'), false);
  check('on the CO worksheet: a target + a negative quantity is enough', A.isRemovalLine(co[0], 'view_4079'), true);
  check('a removal line already made positive is still known as one (the install record names it)', A.isRemovalLine(co[3], 'view_4079'), true);
  check('quantity is read off the raw value, else the text', [A.qtyOf({ field_1964_raw: -1 }), A.qtyOf({ field_1964: '-3' }), A.qtyOf({})], [-1, -3, null]);

  // ── 2. "+ Add Item" on the earlier change order's removal line ───────────────────────────
  ajax.length = 0;
  adoptClick('rmOld');
  await sleep(20);
  check('adding the removal line back: SOW link + CO Action = Add + the quantity POSITIVE, one PUT through the CO worksheet',
    putFor('rmOld'), [{ field_2154: [OLDCO, CO], field_2965: 'Add', field_1964: 1 }]);
  ajax.length = 0;
  adoptClick('plain');
  await sleep(20);
  check('an ordinary quoted line: quantity not written', putFor('plain'), [{ field_2154: [ALT, CO], field_2965: 'Add' }]);
  ajax.length = 0;
  adoptClick('negHand');
  await sleep(20);
  check('a negative quantity that is nobody’s removal: left as typed', putFor('negHand'), [{ field_2154: [ALT, CO], field_2965: 'Add' }]);

  // ── 3. A line added back before this build ───────────────────────────────────────────────
  const panel = document.createElement('div');
  panel.id = 'scw-ws-v2-view_4079';
  document.body.appendChild(panel);
  ajax.length = 0; refetched.length = 0; A._reset();
  check('one line needs correcting', A.healReAdded('view_4079'), 1);
  check('…its quantity is written positive, nothing else on it', putFor('rmShared'), [{ field_1964: 1 }]);
  check('the hand-typed credit (no target), the ordinary adopted line, the already-positive one and the CO’s own line are not written',
    ajax.filter(a => !/rmShared$/.test(a.url)).length, 0);
  check('the worksheet is re-read after the write', refetched.indexOf('view_4079') !== -1, true);
  ajax.length = 0;
  check('once per page load', [A.healReAdded('view_4079'), ajax.length], [0, 0]);

  for (const s of ['Issued', 'Accepted', 'Pending Sub Pricing', '']) {
    status = s; A._reset(); ajax.length = 0;
    check('status "' + s + '": nothing is written', [A.healReAdded('view_4079'), ajax.length], [0, 0]);
  }
  status = 'Ops Review'; A._reset(); ajax.length = 0;
  check('Ops Review is still editable: corrected', [A.healReAdded('view_4079'), putFor('rmShared').length], [1, 1]);
  status = 'Draft'; A._reset(); ajax.length = 0;
  panel.classList.add('scw-ws-v2--readonly');
  check('a locked worksheet: nothing is written', [A.healReAdded('view_4079'), ajax.length], [0, 0]);
  panel.classList.remove('scw-ws-v2--readonly');
  const stage = window.SCW.coStage; delete window.SCW.coStage; A._reset();
  check('no stage strip on the page (the sub’s page): nothing is written', [A.healReAdded('view_4079'), ajax.length], [0, 0]);
  window.SCW.coStage = stage;

  // wired to the CO worksheet's render
  A._reset(); ajax.length = 0;
  check('the correction is wired to the CO worksheet’s render', (rendered.view_4079 || []).length > 0, true);
  (rendered.view_4079 || []).forEach(fn => fn());
  await sleep(480);
  check('…and runs after it', putFor('rmShared'), [{ field_1964: 1 }]);

  // ── 4. Taking it off the change order again ──────────────────────────────────────────────
  function unlinkClick(id) {
    const b = document.createElement('button');
    b.setAttribute('data-scw-ws-v2-unlink', id);
    b.setAttribute('data-scw-ws-v2-view', 'view_4079');
    b.setAttribute('data-scw-ws-v2-co', CO);
    document.body.appendChild(b);
    confirmOpts = null;
    b.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  }
  ajax.length = 0;
  unlinkClick('rmShared');
  await sleep(20);
  check('a removal line goes back as the removal it was: off this CO, CO Action = Remove, quantity negative',
    putFor('rmShared'), [{ field_2154: [OLDCO], field_2965: 'Remove', field_1964: -1 }]);
  check('…and the question says so', /removal line from an earlier change order/.test((confirmOpts && confirmOpts.body) || ''), true);
  ajax.length = 0;
  unlinkClick('fixed');
  await sleep(20);
  check('the same for one whose quantity was already positive', putFor('fixed'), [{ field_2154: [OLDCO], field_2965: 'Remove', field_1964: -1 }]);
  // The "Previously Quoted Items" panel lists the same record with its "✓ Added" pill.
  const native4088 = document.createElement('div'); native4088.id = 'view_4088'; document.body.appendChild(native4088);
  const ap = document.createElement('div');
  ap.id = 'scw-ws-v2-view_4088';
  ap.innerHTML = '<div class="scw-ws-v2-card" data-scw-ws-v2-record="adopted"><div class="scw-ws-v2-row" data-scw-co-adopt-row="1">' +
    '<label class="scw-co-adopt-checkcell"><input type="checkbox" class="scw-co-adopt-check" style="visibility:hidden"></label>' +
    '<span class="scw-co-adopt-actioncell"><span class="scw-co-adopt-added">✓ Added</span></span></div></div>';
  document.body.appendChild(ap);
  const apAct = () => ap.querySelector('.scw-co-adopt-actioncell');
  ajax.length = 0; refetched.length = 0;
  unlinkClick('adopted');
  await sleep(20);
  check('an ordinary adopted line: off this CO, action cleared, quantity untouched (as before)',
    putFor('adopted'), [{ field_2154: [ALT], field_2965: '' }]);
  check('…with the usual question', /adopted from survey\/bid/.test((confirmOpts && confirmOpts.body) || ''), true);
  check('the Previously Quoted panel flips the row back to "+ Add Item" at once, no reload',
    [!!apAct().querySelector('.scw-co-adopt-added'), !!apAct().querySelector('.scw-co-adopt-btn[data-scw-co-adopt="adopted"]'),
     ap.querySelector('.scw-co-adopt-check').style.visibility],
    [false, true, '']);
  check('…its loaded record no longer names this change order (a re-decorate cannot put the pill back)',
    quoted.find(r => r.id === 'adopted').field_2154_raw.map(x => x.id), [ALT]);
  check('…and both lists are re-read from the server', [refetched.indexOf('view_4079') !== -1, refetched.indexOf('view_4088') !== -1], [true, true]);

  // ── 5. The button on the card ────────────────────────────────────────────────────────────
  const card = ns.card.buildCard(co[2], 'view_4079');
  const btn = card.querySelector('[data-scw-ws-v2-unlink="adopted"]');
  check('an adopted row carries "Remove from this change order"', [!!btn, btn && btn.getAttribute('aria-label')], [true, 'Remove from this change order']);
  check('…as a minus in a circle, not the broken link',
    [!!(btn && btn.querySelector('svg circle')), btn ? btn.querySelectorAll('svg line').length : -1, !!(btn && btn.querySelector('svg path'))],
    [true, 1, false]);
  const own = ns.card.buildCard(co[4], 'view_4079');
  check('the CO’s own line keeps its trash', [!!own.querySelector('[data-scw-ws-v2-unlink]'), !!own.querySelector('.scw-ws-v2-trash')], [false, true]);

  // ── 6. The install-items panel names the add-back ────────────────────────────────────────
  const ip = document.createElement('div');
  ip.id = 'scw-ws-v2-view_4086';
  ip.innerHTML = '<div class="scw-ws-v2-banner"></div>' + ['dev2', 'dev3', 'dev9'].map(id =>
    '<div class="scw-ws-v2-card" data-scw-ws-v2-record="' + id + '"><div class="scw-ws-v2-row">' +
    '<div class="scw-ws-v2-cell scw-ws-v2-cell--product"><span class="scw-ws-v2-product-name">Bastion 4.0</span></div></div></div>').join('');
  document.body.appendChild(ip);
  (rendered.view_4086 || []).forEach(fn => fn());
  await sleep(30);
  const act = id => { const c = ip.querySelector('[data-scw-ws-v2-record="' + id + '"] .scw-co-remove-actioncell'); return c ? c.textContent.replace(/\s+/g, ' ').trim() : '(none)'; };
  check('removed by an earlier CO and added back by a line on this one: "Being added back"', /Being added back/.test(act('dev3')), true);
  check('…no Add Removal / Swap on it', !!ip.querySelector('[data-scw-ws-v2-record="dev3"] button'), false);
  check('removed by an earlier CO, nothing on this one: still reads as removed', /Slated for removal/.test(act('dev2')), true);
  check('a live item keeps Add Removal', /Add Removal/.test(act('dev9')), true);

  // The line leaves the change order: the CO worksheet's render alone repaints the install panel.
  co.splice(co.findIndex(r => r.id === 'rmShared'), 1);
  (rendered.view_4079 || []).forEach(fn => fn());
  await sleep(30);
  check('taken off the change order: the install row stops reading "Being added back" on the CO worksheet’s render',
    [/Being added back/.test(act('dev3')), /Slated for removal/.test(act('dev3'))], [false, true]);

  console.log(fails ? 'RESULT: ' + fails + ' FAILED' : 'RESULT: all passed');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL harness threw: ' + (e && e.stack || e)); process.exit(1); });
