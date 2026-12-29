// jsdom smoke test: "Close change order…" on the CO page (co-stage-strip.js, 2026-12-29).
// The ops strip offers Close on Draft / Sub Pricing / Ops Review / Issued (never Accepted, never a
// CO whose acceptance already says signed), only to the preview logins while that list is set. The
// window asks why (Withdrawn / Rejected by SCW / Declined by client) and a required note, posts
// ONE payload to MAKE_CO_CLOSE_WEBHOOK, and flips the strip to the closed card only on Make's own
// { ok:true }. Void / Declined show the closed card + Reopen; the sub strip says don't do the work.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://scwinstallation.knack.com/installationservices#manage-change-order/69f0d4b567a35332e743cc27' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.localStorage = window.localStorage;
function jq() { return jqObj; }
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, length: 0 };
jq.fn = {}; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
let user = { id: 'u1', name: 'Micah Shearer', email: 'micah.shearer@getscw.com' };
window.Knack = { views: {}, getUserAttributes: () => user }; global.Knack = window.Knack;
window.SCW = { CONFIG: { MAKE_CO_CLOSE_WEBHOOK: 'https://hook.example/close', CO_CLOSE_PREVIEW_EMAILS: ['micah.shearer@getscw.com'] },
  debug() {}, onViewRender() {}, onSceneRender() {}, worksheetV2: { data: { readRecords() { return []; } } } };
global.SCW = window.SCW;
require('../_co-status.js')(window);
window.alert = () => {};
let posts = [], reply = { status: 200, body: '{"ok":true,"status":"Void"}' };
window.fetch = global.fetch = function (url, opts) {
  posts.push({ url, body: JSON.parse(opts.body) });
  return Promise.resolve({ ok: reply.status < 300, status: reply.status, text: () => Promise.resolve(reply.body) });
};
new Function('window', 'document', '$', 'Knack', 'SCW',
  fs.readFileSync(path.join(__dirname, '../../src/features/co-stage-strip.js'), 'utf8'))(window, document, jq, window.Knack, window.SCW);

let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const tick = () => new Promise(r => setTimeout(r, 0));
const ops = window.SCW.coStage, sub = window.SCW.coStageSub;

function setup(status, extra, acc) {
  ops._setOptimistic(''); sub._setOptimistic('');
  document.body.innerHTML =
    '<div id="view_4092"><form><div class="scw-co-hdr"><span class="scw-co-hdr-pill">' + status + '</span></div>' +
      '<div id="kn-input-field_2123"><input value="2160CO"></div><div id="kn-input-field_2126"><input value="Inline Fusion Splicing"></div>' +
    '</form></div>' +
    '<div id="view_4121"><form><div class="scw-co-hdr"><span class="scw-co-hdr-pill">' + status + '</span></div></form></div>' +
    '<div id="view_4109"></div><div id="view_4122"></div><div id="view_4125"></div><div id="view_4164"></div>';
  const rec = Object.assign({ id: '69f0d4b567a35332e743cc27', field_2953: status }, extra || {});
  window.Knack.views = {
    view_4109: { model: { attributes: rec } },
    view_4122: { model: { attributes: rec } },
    view_4125: { model: { data: { models: [{ id: 'prop1' }] } } },
    view_4164: { model: { data: { models: acc ? [{ attributes: acc }] : [] } } }
  };
}
const strip = () => document.getElementById('scw-co-stage');
const closeBtn = () => strip().querySelector('[data-scw-co-act="close"]');
const ovl = () => document.getElementById('scw-co-skip-ovl');

(async function () {
  localStorage.clear();
  // 1. Which stages offer Close.
  const offered = {};
  for (const st of ['Draft', 'Pending Sub Pricing', 'Ops Review', 'Issued', 'Accepted', 'Void', 'Declined']) {
    setup(st); ops.refresh(); offered[st] = !!closeBtn();
  }
  check('Close on the four open stages only', offered,
    { Draft: true, 'Pending Sub Pricing': true, 'Ops Review': true, Issued: true, Accepted: false, Void: false, Declined: false });
  const offeredNew = {};
  for (const st of ['With Sub for Pricing', 'SCW Review', 'Sent to Client', 'Approved', 'Withdrawn', 'Rejected by SCW', 'Declined by Client']) {
    setup(st); ops.refresh(); offeredNew[st] = !!closeBtn();
  }
  check('the new status names: Close on the open stages only', offeredNew,
    { 'With Sub for Pricing': true, 'SCW Review': true, 'Sent to Client': true, Approved: false,
      Withdrawn: false, 'Rejected by SCW': false, 'Declined by Client': false });
  setup('Ops Review'); ops.refresh();
  check('Close is first (destructive first) and the stage verbs follow',
    [...strip().querySelectorAll('.scw-co-stage-actions .scw-co-stage-btn')].map(b => b.getAttribute('data-scw-co-act')),
    ['close', 'sendback', 'nb-authorize', 'preview-issue']);

  // 2. Gates: another login, no hook, a signed acceptance.
  user = { name: 'Lee', email: 'lee@getscw.com' };
  setup('Ops Review'); ops.refresh();
  check('a login off the preview list gets no Close', !!closeBtn(), false);
  window.SCW.CONFIG.CO_CLOSE_PREVIEW_EMAILS = [];
  ops.refresh();
  check('an empty preview list = every ops login', !!closeBtn(), true);
  user = { name: 'Micah Shearer', email: 'micah.shearer@getscw.com' };
  window.SCW.CONFIG.MAKE_CO_CLOSE_WEBHOOK = 'PLACEHOLDER';
  ops.refresh();
  check('no hook → no Close', !!closeBtn(), false);
  window.SCW.CONFIG.MAKE_CO_CLOSE_WEBHOOK = 'https://hook.example/close';
  setup('Issued', {}, { id: 'a', field_2755_raw: [{ id: 'prop1' }], field_2766: 'Yes', field_2766_raw: true });
  ops.refresh();
  check('a signed acceptance (drift) → no Close', !!closeBtn(), false);
  setup('Draft'); ops.refresh();
  check('the sub strip never offers Close', !!document.querySelector('#view_4121 [data-scw-co-act="close"]'), false);

  // 3. The window on Ops Review: Withdrawn by default, the note is required.
  setup('Ops Review'); ops.refresh(); posts = [];
  closeBtn().click();
  check('window opens, titled with the CO number, Withdrawn picked, no eSignatures warning',
    [!!ovl(), ovl().querySelector('.scw-co-skip-title').textContent,
     ovl().querySelector('input[name="scw-co-close-why"]:checked').value, !!ovl().querySelector('.scw-co-close-warn')],
    [true, 'Close change order SW2160CO?', 'withdrawn', false]);
  check('buttons: Keep it open | Close change order',
    [...ovl().querySelectorAll('.scw-co-skip-btns button')].map(b => b.textContent), ['Keep it open', 'Close change order']);
  check('says the Sub is told (they have seen it)', /The Sub is told on their task/.test(ovl().textContent), true);
  ovl().querySelector('[data-close="go"]').click();
  check('no note → refused, nothing posted', [ovl().querySelector('.scw-co-skip-err').hidden, posts.length], [false, 0]);
  const rej = ovl().querySelector('input[value="rejected"]');
  rej.checked = true; rej.dispatchEvent(new window.Event('change', { bubbles: true }));
  ovl().querySelector('.scw-co-skip-note').value = 'Client said the splicing was not needed.';
  ovl().querySelector('[data-close="go"]').click();
  await tick(); await tick(); await tick();
  const p = posts[0] && posts[0].body;
  check('one POST to the close hook with the payload',
    [posts.length, posts[0] && posts[0].url, p.stepId, p.changeOrderId, p.coNumber, p.closeAs, p.closeLabel, p.status,
     p.note, p.withdrawAgreement, p.sendToSub, p.previousStatus, p.closedBy.email],
    [1, 'https://hook.example/close', 'close-change-order', '69f0d4b567a35332e743cc27', '2160CO', 'rejected', 'Rejected by SCW',
     'Rejected by SCW', 'Client said the splicing was not needed.', false, true, 'Ops Review', 'micah.shearer@getscw.com']);
  check('on { ok:true } the window closes and the strip shows the closed card + Reopen',
    [!!ovl(), ops.getStatus(), !!strip().querySelector('.scw-co-closed'),
     strip().querySelector('.scw-co-closed-title').textContent, !!strip().querySelector('[data-scw-co-act="reopen"]'), !!closeBtn()],
    [false, 'Rejected by SCW', true, 'Closed · Rejected by SCW', true, false]);
  check('the closer keeps a marker until the status view serves the fields',
    ops.getCloseInfo().label, 'Rejected by SCW');

  // 4. Issued: Declined by client by default, the withdraw warning, the agreement flag.
  localStorage.clear();
  setup('Issued'); ops.refresh(); posts = [];
  reply = { status: 200, body: '{"ok":true,"status":"Declined"}' };
  closeBtn().click();
  check('Issued: Declined by client picked, the eSignatures warning, the withdraw button',
    [ovl().querySelector('input[name="scw-co-close-why"]:checked').value, !!ovl().querySelector('.scw-co-close-warn'),
     ovl().querySelector('[data-close="go"]').textContent], ['declined', true, 'Withdraw agreement & close']);
  ovl().querySelector('.scw-co-skip-note').value = 'Client declined.';
  ovl().querySelector('[data-close="go"]').click();
  await tick(); await tick(); await tick();
  check('Issued payload: Declined, withdrawAgreement', [posts[0].body.status, posts[0].body.withdrawAgreement], ['Declined by Client', true]);

  // 5. A Draft that the Sub never saw.
  setup('Draft'); ops.refresh(); posts = [];
  closeBtn().click();
  check('Draft: the Sub is not told', /The Sub never saw this change order/.test(ovl().textContent), true);
  ovl().querySelector('.scw-co-skip-note').value = 'Entered by mistake.';
  reply = { status: 200, body: 'Accepted' };
  ovl().querySelector('[data-close="go"]').click();
  await tick(); await tick(); await tick();
  check('a bare "Accepted" (scenario off) does NOT close: window stays with a message, status unchanged',
    [posts[0].body.sendToSub, !!ovl(), /did not confirm/.test(ovl().querySelector('.scw-co-skip-err').textContent), ops.getStatus()],
    [false, true, true, 'Draft']);
  reply = { status: 409, body: '{"ok":false,"error":"accepted","status":"Accepted"}' };
  ovl().querySelector('[data-close="go"]').click();
  await tick(); await tick(); await tick();
  check('409 accepted → says it cannot be closed', /already Approved/.test(ovl().querySelector('.scw-co-skip-err').textContent), true);
  ovl().querySelector('[data-close="cancel"]').click();
  check('Keep it open closes the window', !!ovl(), false);

  // 6. The fields served by the status view win; the sub strip's wording.
  localStorage.clear();
  setup('Void', { field_3331: 'Withdrawn: Not needed per client.', field_3332: 'Jon Carter <jon.carter@getscw.com>', field_3333: '12/29/2026 2:10pm' });
  ops.refresh();
  check('closed card from the record: label, who, note',
    [strip().querySelector('.scw-co-closed-title').textContent, /by Jon Carter/.test(strip().querySelector('.scw-co-closed-meta').textContent),
     strip().querySelector('.scw-co-closed-note').textContent], ['Closed · Withdrawn', true, 'Not needed per client.']);
  sub.refresh();
  const subEl = document.querySelector('#view_4121 #scw-co-stage') || document.getElementById('scw-co-stage');
  check('sub strip: closed, don\'t do this work, with the reason',
    /Don’t do this work/.test(subEl.textContent) && /Not needed per client/.test(subEl.textContent), true);
  setup('Ops Review'); sub.refresh();
  check('sub strip before Accepted: Not approved — don\'t start this work',
    /Not approved — don’t start this work/.test(document.getElementById('scw-co-stage').textContent), true);
  setup('Accepted'); sub.refresh();
  check('sub strip on Accepted: Approved — go ahead',
    /Approved — go ahead/.test(document.getElementById('scw-co-stage').textContent), true);

  // 7. Issued close window names the client email; reopening a closed CO sends the reopen notice.
  setup('Issued'); ops.refresh();
  closeBtn().click();
  check('Issued window: the client is emailed on Withdrawn / Rejected (not Declined)',
    /client is emailed that they do not need to sign it/.test(ovl().textContent) && /Declined by Client: no email/.test(ovl().textContent), true);
  ovl().querySelector('[data-close="cancel"]').click();
  setup('Draft'); ops.refresh();
  check('a Draft window does not mention a client email', (closeBtn().click(), /client is emailed/.test(ovl().textContent)), false);
  ovl().querySelector('[data-close="cancel"]').click();

  const puts = [];
  window.SCW.knackRecordUrl = (v, id) => 'https://api.example/' + v + '/' + id;
  window.SCW.knackAjax = o => { puts.push({ url: o.url, body: JSON.parse(o.data) }); return Promise.resolve({}); };
  window.confirm = () => true;
  localStorage.clear();
  setup('Withdrawn', { field_3331: 'Withdrawn: Not needed per client.', field_3332: 'Jon Carter <jon.carter@getscw.com>' });
  ops.refresh(); posts = [];
  strip().querySelector('[data-scw-co-act="reopen"]').click();
  await tick(); await tick(); await tick();
  const rp = posts[0] && posts[0].body;
  check('reopen: status PUT SCW Review, then ONE reopen notice to the close hook',
    [puts.length && puts[0].body.field_2953, posts.length, posts[0] && posts[0].url, rp && rp.stepId, rp && rp.changeOrderId,
     rp && rp.coNumber, rp && rp.coName, rp && rp.previousStatus, rp && rp.closeLabel, rp && rp.reopenedBy.email],
    ['SCW Review', 1, 'https://hook.example/close', 'reopen-change-order', '69f0d4b567a35332e743cc27',
     '2160CO', 'Inline Fusion Splicing', 'Withdrawn', 'Withdrawn', 'micah.shearer@getscw.com']);
  puts.length = 0; posts = [];
  setup('Sent to Client'); ops.refresh();
  const rb = strip().querySelector('[data-scw-co-act="reopen"]');
  if (rb) { rb.click(); await tick(); await tick(); await tick(); }
  check('reopening a Sent to Client CO (not closed) sends no notice', [!!rb, posts.length], [true, 0]);

  console.log(fails ? 'RESULT: ' + fails + ' FAILED' : 'RESULT: all passed');
  process.exit(fails ? 1 : 0);
})();
