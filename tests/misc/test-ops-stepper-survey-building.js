// jsdom test: while a survey send on a project may still be running in Make 04.04, the 06.04 steps
// (Request Alternative Bid, Update Subcontractor Bid Request) lock on EVERY SOW of that project
// (2026-12-18 — SR513, 2026-12-16: 06.04 started 50 s into a 187 s 04.04 run from a different SOW on
// the same project and duplicated survey items). Drives the real ops-stepper.js:
//   - Mark Ready that sends a survey stamps the project (the id after build-sow/ in the address);
//   - another SOW of that project: Request Alt Bid locked, the reason on its title, an amber notice,
//     and a click opens nothing; Update Subcontractor Bid Request locked the same way;
//   - a different project, an expired stamp, or an address with no project: not locked.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const P1 = '6b22bee4068bcff8578d0001', P2 = '6b22bee4068bcff8578d0002';
const SOW_A = '6b22bee4068bcff8578dfbc9', SOW_B = '6b22c5cf66cb5c303da70f48';
const dom = new JSDOM('<!doctype html><html><body></body></html>',
  { url: 'https://scwinstallation.knack.com/installationservices#projects/build-sow/' + P1 + '/proposal/' + SOW_A });
const { window } = dom; const { document } = window;
global.window = window; global.document = document;
try { Object.defineProperty(global, 'localStorage', { value: window.localStorage, configurable: true, writable: true }); } catch (e) {}
const handlers = {};
const posts = [];
function jq() { return jqObj; }
const jqObj = { on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; },
  ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, closest() { return jqObj; }, data() { return null; }, attr() { return null; }, length: 0 };
jq.fn = {}; jq.extend = Object.assign; window.$ = jq; window.jQuery = jq; global.$ = jq;
jq.ajax = function (o) {
  posts.push({ url: o.url, body: JSON.parse(o.data || '{}') });
  setTimeout(() => o.success({ success: true }, 'success', { status: 200 }), 0);
};
window.Knack = { views: {}, router: { current_scene_key: 'scene_1096' }, getUserAttributes() { return { id: 'u1', name: 'Ops', email: 'ops@getscw.com' }; } };
global.Knack = window.Knack;
window.SCW = { CONFIG: { MAKE_OPS_MARK_READY_WEBHOOK: 'https://hook/mark-ready', MAKE_SEND_PENDING_SURVEY_WEBHOOK: 'https://hook/send-survey',
    MAKE_OPS_REQUEST_ALT_BID_WEBHOOK: 'https://hook/alt-bid', MAKE_OPS_UPDATE_MATCHING_BID_WEBHOOK: 'https://hook/alt-bid' },
  debug() {}, onViewRender() {}, onSceneRender() {},
  knackRecordUrl(v, id) { return 'https://api/' + v + '/' + id; }, knackAjax() { return { then() {} }; } };
global.SCW = window.SCW;
const alerts = []; window.alert = global.alert = (m) => { alerts.push(m); };
window.close = () => {};
function detail(key, text) { return '<div class="kn-detail ' + key + '"><div class="kn-detail-body">' + text + '</div></div>'; }
// flags: { f2706, f2723, f2728 }; pending: a PENDING request linked to this SOW
function page(sow, flags, pending, proj) {
  document.body.innerHTML =
    '<div class="kn-view" id="view_3345"></div>' +
    '<div class="kn-view kn-details" id="view_3861">' +
      detail('field_2952', 'proposal') + detail('field_2706', flags.f2706) + detail('field_2723', flags.f2723) + detail('field_2728', flags.f2728) +
    '</div>' +
    '<div class="kn-view kn-table" id="view_3897"><table><tbody>' +
      '<tr id="6b22e46ca605cd85ef79fa9a"><td class="field_2347">Secure Vision Solutions</td><td class="field_2345">-SR513</td></tr>' +
    '</tbody></table></div>' +
    '<div class="kn-view kn-table" id="view_4141"><table><tbody>' +
      (pending ? '<tr id="6b22e46ca605cd85ef790001"><td class="field_2992">PENDING</td><td class="field_2329"><span class="' + sow +
        '" data-kn="connection-value">x</span></td></tr>' : '<tr class="kn-tr-nodata"><td>No data</td></tr>') +
    '</tbody></table></div>';
  const src = { id: sow };
  if (proj && proj.rel) src.field_2119_raw = [{ id: proj.rel, identifier: 'P' }];
  window.Knack.views = { view_3861: { model: { attributes: src } },
    view_3897: { model: { data: { models: [{ attributes: { id: '6b22e46ca605cd85ef79fa9a', field_2345: 'SR513' } }] } } } };
  if (proj && proj.view) window.Knack.views.view_3349 = { model: { attributes: { id: proj.view } } };
}
page(SOW_A, { f2706: 'Yes', f2723: 'No', f2728: '0' }, true, { view: P1 });
new Function('window', 'document', '$', 'Knack', 'SCW', fs.readFileSync(path.join(__dirname, '../../src/features/ops-stepper.js'), 'utf8'))(window, document, jq, window.Knack, window.SCW);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const stepBy = re => [...document.querySelectorAll('#view_3345 .scw-step-action')].find(a => re.test(a.textContent));
const rerender = () => (handlers['knack-view-render.view_3861.scwOpsStepper'] || []).forEach(fn => fn());
const KEY = p => 'scw-ops-survey-building:' + p;
const go = async (hash, sow, flags, pending, proj) => { window.location.hash = hash; page(sow, flags, pending, proj); rerender(); await sleep(260); };

(async () => {
  await sleep(260);
  // ── Mark Ready on SOW A sends the survey and stamps project P1 ──
  check('nothing stamped before the send', window.localStorage.getItem(KEY(P1)), null);
  stepBy(/Mark Ready/).click();
  await sleep(50);
  document.querySelector('.scw-ops-modal-submit').click();
  await sleep(400);
  check('the survey send went out', posts.map(p => p.url), ['https://hook/mark-ready', 'https://hook/send-survey']);
  const stamp = JSON.parse(window.localStorage.getItem(KEY(P1)) || 'null');
  check('the send stamps the project, naming the SOW it came from', [!!(stamp && stamp.at), stamp && stamp.sowId], [true, SOW_A]);

  // ── SOW B on the same project: Request Alt Bid offered by its flags, but locked ──
  const altFlags = { f2706: 'No', f2723: 'No', f2728: '1' };
  await go('#proposal-sow-previews/proposals/proposal/' + SOW_B, SOW_B, altFlags, false, { view: P1 });
  let alt = stepBy(/Request Alternative Bid/);
  check('same project, other SOW: Request Alt Bid is locked',
    [!!alt, alt && alt.classList.contains('is-disabled')], [true, true]);
  check('its title says why and when it frees up',
    /Make may still be creating its line items .* Available again at \d{1,2}:\d\d[ap]m\./.test(alt.getAttribute('title') || ''), true);
  check('an amber notice under the title says the survey is still being created',
    /Survey still being created\./.test((document.querySelector('[data-scw-ops-survey-building]') || {}).textContent || ''), true);
  posts.length = 0;
  alt.click(); await sleep(50);
  check('a click opens no picker and sends nothing', [!!document.querySelector('.scw-ops-modal'), posts.length], [false, 0]);
  check('the reason is exported', /may still be creating/.test(window.SCW.opsStepper.surveyBuildBlockReason()), true);

  // ── Update Subcontractor Bid Request locks the same way ──
  await go('#proposal-sow-previews/proposals/proposal/' + SOW_B, SOW_B, { f2706: 'Yes', f2723: 'Yes', f2728: '0' }, false, { rel: P1 });
  const upd = stepBy(/Update Subcontractor Bid Request/);
  check('Update Subcontractor Bid Request is locked too (project read off the SOW header field_2119)', [!!upd, upd && upd.classList.contains('is-disabled')], [true, true]);

  // ── a different project is not touched ──
  await go('#projects/build-sow/' + P1 + '/proposal/' + SOW_B, SOW_B, altFlags, false, { view: P2 });
  alt = stepBy(/Request Alternative Bid/);
  check('another project (the view outranks a stale build-sow id in the address): available, no notice',
    [alt.classList.contains('is-disabled'), !!document.querySelector('[data-scw-ops-survey-building]')], [false, false]);

  // ── the address alone (no project view, no field_2119) still names the project ──
  await go('#projects/build-sow/' + P1 + '/proposal/' + SOW_B, SOW_B, altFlags, false);
  check('address fallback: locked', stepBy(/Request Alternative Bid/).classList.contains('is-disabled'), true);
  // ── nothing names the project: fail open ──
  await go('#proposal/' + SOW_B, SOW_B, altFlags, false);
  check('no project anywhere: not locked', stepBy(/Request Alternative Bid/).classList.contains('is-disabled'), false);

  // ── the window ends: unlocked, the stale stamp removed ──
  window.localStorage.setItem(KEY(P1), JSON.stringify({ at: Date.now() - 6 * 60 * 1000, sowId: SOW_A }));
  await go('#proposal/' + SOW_B, SOW_B, altFlags, false, { view: P1 });
  check('after 5 minutes: available again, the stamp is gone',
    [stepBy(/Request Alternative Bid/).classList.contains('is-disabled'), window.localStorage.getItem(KEY(P1))], [false, null]);

  console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS');
  process.exit(fails ? 1 : 0);
})();
