// jsdom smoke test: accept-proposal-guard.js keeps a proposal from being accepted twice on the
// accept form page (#…/accept-proposal3/<id>): the submit button locks after the first click, the
// form submit trips a per-browser wire the proposal page's CTA gate also reads, and a record check
// (field_2990) replaces the form with a notice — on render AND again at submit.
//
// 2026-12-30: the record check read only the staff proposal page's view (scene_1279 / view_3813),
// which refuses a logged-out customer (401), so the public link was never guarded. It now reads the
// public proposal page's list view (scene_1321 / view_3952) first, asks view_3813 only with a login,
// and re-reads at submit so a form already open elsewhere is caught.
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const ID = 'c3c3c3c3c3c3c3c3c3c3c3c3';
// jsdom has no form submission; a submit click's activation behavior logs "not implemented" — drop it.
const vc = new VirtualConsole(); vc.sendTo(console, { omitJSDOMErrors: true });
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://scwinstallation.knack.com/installationservices#project-proposal/view-proposal/' + ID + '/accept-proposal3/' + ID, virtualConsole: vc });
const { window } = dom; const { document } = window;
global.window = window; global.document = document;
const handlers = {};
function jq() { return jqObj; }
const jqObj = { on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, length: 0 };
jq.fn = {}; window.$ = jq; window.jQuery = jq; global.$ = jq;

const PUB = 'https://api.knack.com/v1/pages/scene_1321/views/view_3952/records/' + ID;
const STAFF = 'https://api.knack.com/v1/pages/scene_1279/views/view_3813/records/' + ID;
// Per source: a count (number) the record carries, 'deny' (401), 'gone' (404), 'nofield' (record without field_2990).
let behave = { pub: 0, staff: 0 };
let token = 't';
let defer = false; let pending = [];
const gets = [];
window.Knack = { views: {}, router: { current_scene_key: 'scene_9999' }, api_url: 'https://api.knack.com', application_id: 'app', getUserToken() { return token; } }; global.Knack = window.Knack;
function answer(o) {
  const b = o.url === PUB ? behave.pub : o.url === STAFF ? behave.staff : 'gone';
  if (b === 'deny') return o.error({ status: 401 });
  if (b === 'gone') return o.error({ status: 404 });
  const rec = { id: ID };
  if (b !== 'nofield') rec.field_2990 = String(b);
  o.success(rec);
}
window.SCW = { CONFIG: {}, debug() {}, knackAjax(o) { gets.push(o.url); if (defer) pending.push(() => answer(o)); else answer(o); } };
global.SCW = window.SCW;
for (const f of ['published-proposal-render.js', 'accept-proposal-guard.js']) {
  new Function('window', 'document', '$', 'Knack', 'SCW', fs.readFileSync(path.join(__dirname, '../../src/features/' + f), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
function scene() {
  document.body.innerHTML = '<div id="kn-scene_9999" class="kn-scene"><h1>Accept</h1><div class="kn-view kn-form" id="view_9001"><form><input name="x"><div class="kn-submit"><button type="submit" class="kn-button is-primary">Submit</button></div></form></div></div>';
  (handlers['knack-scene-render.any.scwAcceptGuard'] || []).forEach(fn => fn());
}
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const form = () => document.getElementById('view_9001');
const notice = () => document.getElementById('scw-accept-guard-notice');
const btn = () => form().querySelector('button[type="submit"]');
// Real click: returns whether the guard held it back (defaultPrevented).
const click = () => { const e = new window.MouseEvent('click', { bubbles: true, cancelable: true }); btn().dispatchEvent(e); return e.defaultPrevented; };
// Watch what reaches the form's own handlers (Knack's submit handler sits there).
let reached = 0;
function watchForm() { form().addEventListener('click', (e) => { if (e.target.closest('button[type="submit"]')) reached++; }); }
function reset(b, tok) { behave = b; token = tok; gets.length = 0; reached = 0; window.localStorage.clear(); }

(async () => {
  const A = window.SCW.proposalAccept;
  check('one reading of accepted, shared by the proposal page and the guard', [typeof A.isAcceptedCount, A.isAcceptedCount(A.readAcceptCount({ field_2990: '2' })), A.isAcceptedCount(A.readAcceptCount({ field_2990: '1' })), A.isAcceptedCount(A.readAcceptCount({ field_2990: '0' })), A.isAcceptedCount(A.readAcceptCount({}))], ['function', true, true, false, false]);

  // 1. Staff, not accepted: the public view answers first, the form stands.
  reset({ pub: 0, staff: 0 }, 't'); scene(); await wait(120); watchForm();
  check('staff, not accepted: the form stands, read through the PUBLIC view first (one read for the burst of renders)', [form().classList.contains('scw-accept-guard-hidden'), !!notice(), gets], [false, false, [PUB]]);
  gets.length = 0;
  check('submit: the click is held while the record is read again', click(), true);
  await wait(20);
  check('…not accepted → the same click goes through to the form, after one fresh read', [reached, gets], [1, [PUB]]);
  check('submit once: a second click inside the window is swallowed', [click(), reached], [true, 1]);
  (handlers['knack-form-submit.any.scwAcceptGuard'] || []).forEach(fn => fn({}, {}, {}));
  check('form submit trips the per-browser wire for this proposal', !!window.localStorage.getItem('scw:proposal-accepted:' + ID), true);
  scene(); await wait(120);
  check('re-rendered with the wire tripped: form replaced by the notice, link back to the proposal', [form().classList.contains('scw-accept-guard-hidden'), !!notice(), notice() && notice().querySelector('a').getAttribute('href')], [true, true, '#project-proposal/view-proposal/' + ID + '/']);

  // 1b. The wire expires (2026-12-30: an acceptance can be withdrawn): a marker older than
  //     10 minutes no longer counts, and is removed; the record decides.
  window.localStorage.setItem('scw:proposal-accepted:' + ID, new Date(Date.now() - 11 * 60 * 1000).toISOString());
  check('an 11-minute-old wire no longer counts and is cleared', [A.acceptedHereAt(ID), window.localStorage.getItem('scw:proposal-accepted:' + ID)], ['', null]);
  window.localStorage.setItem('scw:proposal-accepted:' + ID, new Date(Date.now() - 60 * 1000).toISOString());
  check('a 1-minute-old wire still counts', !!A.acceptedHereAt(ID), true);

  // 2. Logged-out customer: the staff view would answer 401 — never asked.
  reset({ pub: 2, staff: 'deny' }, ''); scene(); await wait(120);
  check('logged out, already accepted: blocked off the public view, the staff view never asked', [form().classList.contains('scw-accept-guard-hidden'), !!notice(), gets], [true, true, [PUB]]);
  check('logged out: the sources are the public view only', window.SCW.acceptGuard.sources().map(s => s.viewId), ['view_3952']);

  // 3. Form already open (rendered while not accepted), another acceptance lands, then Submit.
  reset({ pub: 0, staff: 'deny' }, ''); scene(); await wait(120); watchForm();
  check('logged out, not accepted yet: the form stands', [form().classList.contains('scw-accept-guard-hidden'), !!notice()], [false, false]);
  behave.pub = 1; gets.length = 0;
  check('another acceptance landed elsewhere: the submit is held', click(), true);
  await wait(20);
  check('…the fresh read says accepted → the click never reaches the form, the notice replaces it', [reached, form().classList.contains('scw-accept-guard-hidden'), !!notice(), gets], [0, true, true, [PUB]]);

  // 4. A click while the read is still out is held too (no second request).
  reset({ pub: 0, staff: 0 }, ''); scene(); await wait(120); watchForm();
  defer = true; gets.length = 0;
  check('read in flight: first click held', click(), true);
  check('read in flight: a second click is held too, no second read', [click(), gets.length, btn().classList.contains('scw-accept-guard-busy')], [true, 1, true]);
  defer = false; pending.splice(0).forEach(fn => fn()); await wait(20);
  check('…the read comes back not accepted: ONE click goes through, the busy mark is gone', [reached, btn().classList.contains('scw-accept-guard-busy')], [1, false]);

  // 5. Read failure: every source refused → fail open on render and at submit.
  reset({ pub: 'deny', staff: 'deny' }, 't'); scene(); await wait(120); watchForm();
  check('read failure (both refused): the form stands, both sources tried', [form().classList.contains('scw-accept-guard-hidden'), gets], [false, [PUB, STAFF]]);
  gets.length = 0;
  check('read failure at submit: held, then let through (fails open)', click(), true);
  await wait(20);
  check('…the click reached the form', reached, 1);

  // 6. Staff, superseded proposal: the public list no longer serves it → the staff view answers.
  reset({ pub: 'gone', staff: 2 }, 't'); scene(); await wait(120);
  check('staff, public view has no record: the staff view answers and blocks', [form().classList.contains('scw-accept-guard-hidden'), !!notice(), gets], [true, true, [PUB, STAFF]]);

  // 7. A record without field_2990 counts as unknown, not as "not accepted".
  reset({ pub: 'nofield', staff: 1 }, 't'); scene(); await wait(120);
  check('public record without the count: falls through to the staff view', [!!notice(), gets], [true, [PUB, STAFF]]);

  console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS');
  process.exit(fails ? 1 : 0);
})();
