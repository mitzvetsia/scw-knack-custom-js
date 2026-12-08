// jsdom smoke test: bid-review/change-requests.js — a revision line never carries a dead SOW link
// (2026-12-03, Darke Metals). A SOW line deleted after the row was built (a swapped mount, a dropped
// default bracket) left its id on the pending item; Make 07.04 sent it as field_2708 and Knack refused
// the revision line (500), so the removal never reached the sub. The submit payload now drops an id
// the fully loaded SOW items grid (view_3921) does not have, keeps it when the grid cannot say, and
// names the dropped id on the entry (sowItemGone).
// Harness copied from test-cr-remove-from-sow.js:
// (2026-10-22, ClickUp 86bcdrp7m; hardened 2026-10-29). The Remove modal offers the box only when the
// bid line maps to a SOW line item, with a hint naming what the item keeps (and, for an accessory whose
// parent stays, that it comes back); the flag + the SOW it was ticked for ride the pending item, its
// card, the payload, the HTML and the plain text; on submit (200 or a CORS-opaque 0) the page GETs each
// flagged line item and PUTs its SOW set minus THAT SOW through view_3921 — grouped per SOW, 2 in
// flight, retried on 5xx, a permanent 4xx reported, one toast for all — then fires Knack's own
// knack-cell-update so the mirror cascade runs. The unlink starts before the submit housekeeping and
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

const models = window.Knack.views.view_3921.model.data;
// 1. Grid complete (server total = loaded): li1 is live, 'deadbeef…' is gone.
models.total_records = models.models.length;
const DEAD = 'dddddddddddddddddddddddd';
check('live id kept', cr.liveSowItemId('li1'), 'li1');
check('dead id dropped on a complete grid', cr.liveSowItemId(DEAD), '');
check('blank stays blank', cr.liveSowItemId(''), '');
cr.addSilent('pkg1', 'Bid 521', SOW_A, '1589', { rowId: 'sv1', bidRecordId: 'sv1', sowItemId: DEAD, displayLabel: 'RA-I-007 box mount', removeFromBid: true, changeNotes: 'remove' });
cr.addSilent('pkg1', 'Bid 521', SOW_A, '1589', { rowId: 'sv2', bidRecordId: 'sv2', sowItemId: 'li2', displayLabel: 'C-002', removeFromBid: true, changeNotes: 'remove' });
let pl = cr._buildSubmitPayload('pkg1');
const byRow = (p, r) => p.items.find(x => x.rowId === r);
check('payload: dead link not sent', byRow(pl, 'sv1').sowItemId, '');
check('payload: dead link named', byRow(pl, 'sv1').sowItemGone, DEAD);
check('payload: live link sent', byRow(pl, 'sv2').sowItemId, 'li2');
check('payload: live link not flagged', byRow(pl, 'sv2').sowItemGone, undefined);
check('console names the dropped link', logs.some(l => l[0] === 'warn' && /RA-I-007 box mount: SOW line d+ is no longer on the project/.test(l[1])), true);
// 2. Grid truncated (loaded < server total): cannot say → the id rides unchanged.
models.total_records = models.models.length + 50;
check('truncated grid keeps the id', cr.liveSowItemId(DEAD), DEAD);
pl = cr._buildSubmitPayload('pkg1');
check('payload on a truncated grid keeps it', byRow(pl, 'sv1').sowItemId, DEAD);
// 3. No server total stamped: cannot say either.
delete models.total_records;
check('no total keeps the id', cr.liveSowItemId(DEAD), DEAD);
// 4. Grid not on the page.
const saved = window.Knack.views.view_3921; delete window.Knack.views.view_3921;
check('no grid keeps the id', cr.liveSowItemId(DEAD), DEAD);
window.Knack.views.view_3921 = saved;

console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
