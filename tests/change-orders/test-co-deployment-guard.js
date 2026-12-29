// jsdom test: a change order needs a deployment to change (2026-11-29). SW1890CO was drafted,
// issued and signed on a project that had been accepted on Knack 1 and not converted: it had no
// deployment records (INSTALL_line items), so Make had nothing to apply the signature to.
// co-deployment-guard.js reads "no deployment" off the CO page's own install-items grid
// (view_4086: every install item on the CO's project, no filter) and, from any other page, off
// the same grid through the CO page's address — with a control read of the CO's own lines so a
// wrong page crumb (which returns empty) can never read as "no deployment". co-stage-strip.js
// replaces the forward verbs with an amber notice and refuses them on a click; the ways back
// (Recall, Reopen) stay. Only a definite "none" blocks: unknown never does.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://scwinstallation.knack.com/installationservices#edit-change-order/6ac4e33e22269e5adb6eff60' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.localStorage = window.localStorage;
const handlers = {};
function jq() { return jqObj; }
const jqObj = { on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; },
  ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, length: 0 };
jq.fn = {}; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
window.Knack = { views: {}, api_url: 'https://api.knack.com', router: { current_scene_key: 'scene_1362' } }; global.Knack = window.Knack;
const ajax = [];
let answers = {};   // viewKey → total | 'fail'
window.SCW = { CONFIG: {}, debug() {}, onViewRender() {}, onSceneRender() {},
  worksheetV2: { data: { readRecords() { return [{ id: 'l1' }]; } } },
  knackAjax(o) {
    ajax.push(o.url);
    const m = /views\/(view_\d+)\/records/.exec(o.url);
    const a = answers[m && m[1]];
    setTimeout(() => { if (a === 'fail' || a === undefined) o.error({ status: 403 }); else o.success({ records: a ? [{ id: 'r' }] : [], total_records: a }); }, 0);
  } };
global.SCW = window.SCW;
require('../_co-status.js')(window);
const alerts = []; window.alert = global.alert = m => { alerts.push(m); };
const quiet = console.warn; console.warn = () => {}; console.info = () => {};
for (const f of ['co-deployment-guard.js', 'co-stage-strip.js']) {
  new Function('window', 'document', '$', 'Knack', 'SCW', fs.readFileSync(path.join(__dirname, '../../src/features/' + f), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const G = window.SCW.coDeployment, ops = window.SCW.coStage, sub = window.SCW.coStageSub;
const strip = () => document.getElementById('scw-co-stage');
const note = () => strip() && strip().querySelector('[data-scw-co-nodeploy]');
const btn = a => strip() && strip().querySelector('[data-scw-co-act="' + a + '"]');
const txt = el => (el ? el.textContent : '').replace(/\s+/g, ' ').trim();

// The CO page: header form, status view, and the install-items grid in one of four shapes:
//   n > 0 rows · 'empty' (Knack's "no data" row) · 'bare' (in the DOM, model empty, not yet
//   rendered) · 'absent' (not on the page).
function page(status, installs, opts) {
  opts = opts || {};
  G._reset();
  document.body.innerHTML =
    '<div id="view_4092"><form><div class="scw-co-hdr"><span class="scw-co-hdr-pill">' + status + '</span></div></form></div>' +
    '<div id="view_4109"></div><div id="view_4125"></div><div id="view_4164"></div>' +
    (installs === 'absent' ? '' :
      '<div id="view_4086"><table><tbody>' +
        (installs === 'empty' ? '<tr class="kn-tr-nodata"><td class="kn-td-nodata">No data</td></tr>' : '') +
      '</tbody></table></div>');
  const rows = typeof installs === 'number' ? Array.from({ length: installs }, (_, i) => ({ id: 'i' + i })) : [];
  window.Knack.views = {
    view_4109: { model: { attributes: { id: '6ac4e33e22269e5adb6eff60', field_2953: status } } },
    view_4125: { model: { data: { models: [] } } },
    view_4164: { model: { data: { models: [] } } }
  };
  if (installs !== 'absent') {
    const data = { models: rows };
    if (opts.total != null) data.total_records = opts.total;
    window.Knack.views.view_4086 = { model: { data: data } };
  }
  ops.refresh();
}

(async () => {
  // ── 1. On the page: the four shapes of the grid ──────────────────────────────────────────
  page('Draft', 56);
  check('56 install items → ok; Draft keeps Send to Sub and Skip, no notice',
    [G.onPage(), !!btn('send'), !!btn('skip'), !!note(), ops.hasNoDeployment()],
    [{ state: 'ok', count: 56 }, true, true, false, false]);

  page('Draft', 'bare');
  check('grid in the DOM but not rendered yet → unknown, nothing blocked',
    [G.onPage().state, !!btn('send'), !!note()], ['unknown', true, false]);

  page('Draft', 'absent');
  check('no install grid on the page → unknown, nothing blocked', [G.onPage().state, !!btn('send'), !!note()], ['unknown', true, false]);

  page('Draft', 'bare', { total: 12 });
  check('model empty but Knack reports 12 on the server → ok', G.onPage(), { state: 'ok', count: 12 });

  page('Draft', 'empty');
  check('rendered and empty → none', [G.onPage(), ops.hasNoDeployment()], [{ state: 'none', count: 0 }, true]);
  check('Draft: no Send to Sub, no Skip — the amber notice instead', [!!btn('send'), !!btn('skip'), !!note()], [false, false, true]);
  check('the notice says what is missing, why, and what to do',
    [txt(note().querySelector('.scw-co-stage-drift-title')),
     /nothing is listed under What We’re Installing/.test(txt(note())),
     /accepted on Knack 1 and has not been converted to Knack 2/.test(txt(note())),
     /Convert the project first, then reload this page\./.test(txt(note())),
     /cannot be sent to the sub, issued or authorized until then/.test(txt(note()))],
    ['No deployment records on this project', true, true, true, true]);

  // the render event is the other proof of "rendered" (a grid with no "no data" row)
  page('Draft', 'bare');
  (handlers['knack-view-render.view_4086.scwCoDeployment'] || []).forEach(fn => fn());
  check('render event seen + empty model → none', G.onPage().state, 'none');

  // ── 2. Every stage ───────────────────────────────────────────────────────────────────────
  page('Ops Review', 'empty');
  check('Ops Review: no Preview & Issue, no Authorize, no Send back — the notice',
    [!!btn('preview-issue'), !!btn('nb-authorize'), !!btn('sendback'), !!note()], [false, false, false, true]);

  page('Pending Sub Pricing', 'empty');
  check('with the sub: Recall stays, the notice says to recall',
    [!!btn('recall'), !!note(), /Recall it from the sub until the project is converted/.test(txt(note()))], [true, true, true]);

  page('Issued', 'empty');
  check('Issued: Reopen stays, the notice says convert before the client signs',
    [!!btn('reopen'), !!note(), /already out for signature: convert the project before the client signs, or reopen/.test(txt(note()))],
    [true, true, true]);

  page('Accepted', 'empty');
  check('Accepted: nothing to refuse, no notice', !!note(), false);

  page('Ops Review', 34);
  check('a project WITH deployment records: Ops Review has all three exits',
    [!!btn('sendback'), !!btn('nb-authorize'), !!btn('preview-issue'), !!note()], [true, true, true, false]);

  check('the sub strip never reads it', sub.hasNoDeployment(), false);

  // ── 3. The click is refused too (the grid arrived after the buttons were drawn) ──────────
  page('Draft', 'bare');
  check('buttons drawn while the grid was unread', !!btn('send'), true);
  window.Knack.views.view_4086.model.data.models = [];
  G._markRendered('view_4086');
  alerts.length = 0;
  btn('send').click();
  check('Send to Sub is refused with the reason, and the strip redraws with the notice',
    [alerts.length, /can’t move forward yet\.\n\nThis project has no deployment records yet/.test(alerts[0] || ''), !!btn('send'), !!note()],
    [1, true, false, true]);

  // ── 4. From another page: the cross-page read and its control ─────────────────────────────
  document.body.innerHTML = '';   // the preview page has no install grid
  const ID = '6ac4e33e22269e5adb6eff60';
  const run = () => new Promise(res => G.check(ID, res));

  G._reset(); ajax.length = 0; answers = { view_4086: 0, view_4079: 4 };
  let r = await run();
  check('0 install items + the CO’s own lines found with the same address → none', [r.state, r.count], ['none', 0]);
  check('both reads go through the CO page’s address with its crumb, one row each',
    [ajax.length,
     /\/v1\/scenes\/scene_1362\/views\/view_4086\/records\?/.test(ajax[0]), /edit-change-order_id=6ac4e33e22269e5adb6eff60/.test(ajax[0]),
     /rows_per_page=1(&|$)/.test(ajax[0]), /\/views\/view_4079\/records\?/.test(ajax[1]), /edit-change-order_id=6ac4e33e22269e5adb6eff60/.test(ajax[1])],
    [2, true, true, true, true, true]);
  check('the answer is cached', [G.cached(ID).state, (await run()).state, ajax.length], ['none', 'none', 2]);

  G._reset(); ajax.length = 0; answers = { view_4086: 56 };
  r = await run();
  check('install items found → ok, no control read needed', [r.state, r.count, ajax.length], ['ok', 56, 1]);

  G._reset(); ajax.length = 0; answers = { view_4086: 0, view_4079: 0 };
  r = await run();
  check('0 install items AND 0 lines (the crumb did not work) → unknown, never "none"', [r.state, ajax.length], ['unknown', 2]);

  G._reset(); ajax.length = 0; answers = { view_4086: 0, view_4079: 'fail' };
  check('control read refused → unknown', (await run()).state, 'unknown');

  G._reset(); ajax.length = 0; answers = { view_4086: 'fail' };
  r = await run();
  check('install read refused → unknown, one request', [r.state, ajax.length], ['unknown', 1]);

  G._reset(); ajax.length = 0; answers = { view_4086: 0, view_4079: 2 };
  const both = await Promise.all([run(), run(), run()]);
  check('three callers at once share one pair of requests', [both.map(x => x.state), ajax.length], [['none', 'none', 'none'], 2]);

  check('no id → unknown, no request', [(await new Promise(res => G.check('', res))).state, ajax.length], ['unknown', 2]);

  console.warn = quiet;
  console.log(fails ? 'RESULT: ' + fails + ' FAILED' : 'RESULT: all passed');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL harness threw: ' + (e && e.stack || e)); process.exit(1); });
