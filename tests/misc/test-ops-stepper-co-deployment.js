// jsdom test: the proposal preview page (scene_1096) will not issue a change order on a project
// with no deployment records (2026-11-29). The page has no install-items grid, so the stepper
// asks co-deployment-guard.js, which reads the CO page's grid through that page's address (with
// its control read). Drives the real co-deployment-guard.js + ops-stepper.js: a definite "none"
// locks "Issue Change Order" and "Approve without client signature" with the reason on the
// tooltip and an amber line under the title; "Publish CO Preview" stays free; an "ok" or an
// unreadable answer changes nothing; a base SOW is never asked.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://scwinstallation.knack.com/installationservices#proposal/6ac4e33e22269e5adb6eff60' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document;
const handlers = {};
function jq() { return jqObj; }
const jqObj = { on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; },
  ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, closest() { return jqObj; }, data() { return null; }, attr() { return null; }, length: 0 };
jq.fn = {}; jq.extend = Object.assign; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.Knack = { views: {}, api_url: 'https://api.knack.com', router: { current_scene_key: 'scene_1096' },
  getUserAttributes() { return { id: 'u1', name: 'Ops', email: 'ops@getscw.com' }; } };
global.Knack = window.Knack;
const ajax = [];
let answers = {};
window.SCW = { CONFIG: { MAKE_CO_ISSUE_WEBHOOK: 'https://hook.example/co', CO_APPROVE_WITHOUT_SIGNATURE_READY: true }, debug() {}, onViewRender() {}, onSceneRender() {},
  knackRecordUrl(v, id) { return 'https://api/' + v + '/' + id; },
  knackAjax(o) {
    ajax.push(o.url);
    const m = /views\/(view_\d+)\/records/.exec(o.url);
    const a = answers[m && m[1]];
    setTimeout(() => { if (a === 'fail' || a === undefined) { if (o.error) o.error({ status: 403 }); } else if (o.success) o.success({ records: a ? [{ id: 'r' }] : [], total_records: a }); }, 0);
    return { then() {} };
  } };
global.SCW = window.SCW;
const alerts = []; window.alert = global.alert = (m) => { alerts.push(m); };
console.warn = () => {}; console.info = () => {};
function detail(key, text) { return '<div class="kn-detail ' + key + '"><div class="kn-detail-body">' + text + '</div></div>'; }
function page(type, id) {
  document.body.innerHTML =
    '<div class="kn-view" id="view_3345"></div>' +
    '<div class="kn-view kn-details" id="view_3861">' + detail('field_2952', type) + detail('field_2728', '0') + '</div>';
  window.Knack.views = { view_3861: { model: { attributes: { id: id || '6ac4e33e22269e5adb6eff60' } } } };
}
page('change order');
for (const f of ['co-deployment-guard.js', 'ops-stepper.js']) {
  new Function('window', 'document', '$', 'Knack', 'SCW', fs.readFileSync(path.join(__dirname, '../../src/features/' + f), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const txt = el => (el ? el.textContent : '').replace(/\s+/g, ' ').trim();
const stepOf = re => [...document.querySelectorAll('#view_3345 .scw-step-action')].find(a => re.test(a.textContent));
const issue = () => stepOf(/Issue Change Order/);
const approve = () => stepOf(/Approve without client signature/);
const preview = () => stepOf(/Publish CO Preview/);
const line = () => document.querySelector('#view_3345 [data-scw-ops-co-nodeploy]');
const rerender = () => (handlers['knack-view-render.view_3861.scwOpsStepper'] || []).forEach(fn => fn());
const G = window.SCW.coDeployment;

(async () => {
  // 1. The project has no deployment records: 0 install items, the CO's own lines found.
  G._reset(); ajax.length = 0; answers = { view_4086: 0, view_4079: 3 };
  rerender();
  await sleep(320);
  check('the stepper asked once through the CO page’s address',
    [ajax.length, /scene_1362\/views\/view_4086\/records/.test(ajax[0] || ''), /edit-change-order_id=6ac4e33e22269e5adb6eff60/.test(ajax[0] || '')],
    [2, true, true]);
  check('Issue Change Order is locked, the tooltip says why',
    [!!issue(), issue() && issue().classList.contains('is-disabled'), /This project has no deployment records yet/.test(issue() && issue().title)],
    [true, true, true]);
  check('Approve without client signature is locked too', [!!approve(), approve() && approve().classList.contains('is-disabled')], [true, true]);
  check('Publish CO Preview stays free (it sends nothing for signature)', [!!preview(), preview() && preview().classList.contains('is-disabled')], [true, false]);
  check('an amber line under the title names the lock',
    [/^Issue is locked\. This project has no deployment records yet/.test(txt(line())), /Convert the project first, then reload this page\./.test(txt(line()))],
    [true, true]);
  check('the reason is exported for tooling', /no deployment records/.test(window.SCW.opsStepper.coDeploymentBlockReason()), true);
  const n = ajax.length;
  rerender(); await sleep(320);
  check('a re-render inside the cache window asks nothing again', ajax.length, n);

  // 2. A project WITH deployment records.
  G._reset(); ajax.length = 0; answers = { view_4086: 56 };
  rerender(); await sleep(320);
  check('56 install items: both steps free, no amber line',
    [issue().classList.contains('is-disabled'), approve().classList.contains('is-disabled'), !!line(), window.SCW.opsStepper.coDeploymentBlockReason()],
    [false, false, false, '']);

  // 3. Cannot tell → never locked.
  G._reset(); ajax.length = 0; answers = { view_4086: 0, view_4079: 0 };
  rerender(); await sleep(320);
  check('0 install items but the control read is empty too: not locked', [issue().classList.contains('is-disabled'), !!line()], [false, false]);

  G._reset(); ajax.length = 0; answers = { view_4086: 'fail' };
  rerender(); await sleep(320);
  check('the read is refused: not locked', [issue().classList.contains('is-disabled'), !!line()], [false, false]);

  // 4. A base SOW is never asked.
  G._reset(); ajax.length = 0; answers = { view_4086: 0, view_4079: 3 };
  page('base scope');
  rerender(); await sleep(320);
  check('base scope: no read, no amber line, no CO steps', [ajax.length, !!line(), !!issue()], [0, false, false]);

  console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL harness threw: ' + (e && e.stack || e)); process.exit(1); });
