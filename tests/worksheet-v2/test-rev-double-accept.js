// jsdom test: a change-request answer is never posted to Make twice (2026-12-10).
// Cobblestone, 2026-12-07: "Accept all" fired 16 status PUTs at once, Knack answered 429 to some,
// the failures counted as done, the lines still read Pending, and a second "Accept all" posted
// them to Make 07.06 again (six cameras created twice). Drives the real revision-send-guard.js
// and worksheet-v2/change-requests.js fireBulkAction.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://x.knack.com/app#survey/' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document;
function jq() { return jqObj; }
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; }, length: 0 };
jq.fn = {}; jq.extend = Object.assign; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.Knack = { getUserAttributes() { return { id: 'u1', name: 'Sub', email: 'sub@example.com' }; }, views: {} };
global.Knack = window.Knack;

const WEBHOOK = 'https://hook.example/rev';
const puts = [];      // { id, status }
const posts = [];     // payloads
let fail429 = {};     // id -> attempts that answer 429 (Infinity = always)
window.SCW = {
  CONFIG: {}, worksheetV2: {}, debug() {},
  bidReview: { CONFIG: { revisionResponseWebhook: WEBHOOK } },
  knackRecordUrl: (v, id) => 'https://api.knack.com/v1/pages/scene_1/views/' + v + '/records/' + id,
  knackAjax(o) {
    setTimeout(() => {
      if (o.url === WEBHOOK) { posts.push(JSON.parse(o.data)); o.success && o.success({ success: true }); return; }
      const id = o.url.split('/').pop();
      const left = fail429[id] || 0;
      if (left > 0) { fail429[id] = left - 1; puts.push({ id, status: 429 }); o.error && o.error({ status: 429 }); return; }
      puts.push({ id, status: 200 }); o.success && o.success({});
    }, 1);
  }
};
global.SCW = window.SCW;
function load(rel) {
  new Function('window', 'document', '$', 'Knack', 'SCW', fs.readFileSync(path.join(__dirname, '../../src/features/' + rel), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
load('revision-send-guard.js');
load('worksheet-v2/change-requests.js');
const G = window.SCW.revSendGuard;
G.CONFIG.baseBackoffMs = 2; G.CONFIG.gapMs = 0; G.CONFIG.jitterMs = 1;
const CR = window.SCW.worksheetV2.changeRequests;

let fails = 0;
function ok(cond, msg) { if (cond) console.log('ok - ' + msg); else { fails++; console.log('FAIL - ' + msg); } }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function postedIds() {
  const ids = [];
  posts.forEach((p) => p.revisionRequests.forEach((rr) => rr.items.forEach((it) => ids.push(it.revisionLineItemId))));
  return ids;
}
function rev(id) { return { id, parentRequestId: 'req1', changeJson: { action: 'add' }, changes: [] }; }

(async function () {
  // 1. putAll: concurrency cap and retry on 429.
  G._reset();
  let inFlight = 0, maxInFlight = 0;
  const realAjax = window.SCW.knackAjax;
  window.SCW.knackAjax = function (o) {
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    const done = (fn) => (arg) => { inFlight--; fn && fn(arg); };
    realAjax({ url: o.url, data: o.data, success: done(o.success), error: done(o.error) });
  };
  fail429 = { a2: 2 };
  const res = await G.putAll(['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((id) => ({ id, url: 'u/' + id, data: {} })));
  window.SCW.knackAjax = realAjax;
  ok(maxInFlight <= 2, 'putAll keeps at most 2 requests in flight (saw ' + maxInFlight + ')');
  ok(res.every((r) => r.ok), 'a 429 that clears on retry settles as ok');
  ok(puts.filter((p) => p.id === 'a2').length === 3, 'the 429 line was retried until it landed (3 attempts)');

  // 2. "Accept all" with permanent 429 on two status PUTs, then a second click.
  G._reset(); puts.length = 0; posts.length = 0;
  fail429 = { r3: Infinity, r4: Infinity };
  const all = ['r1', 'r2', 'r3', 'r4', 'r5'].map(rev);
  const btn = document.createElement('button');
  CR._fireBulkAction('accept', all, btn);
  await wait(400);
  ok(posts.length === 1, 'first Accept all posts the webhook once');
  ok(postedIds().sort().join(',') === 'r1,r2,r3,r4,r5', 'first post carries all five lines');
  ok(puts.filter((p) => p.id === 'r3').length === G.CONFIG.maxAttempts, 'a refused status PUT is retried ' + G.CONFIG.maxAttempts + ' times, then given up');
  const toast = document.getElementById('scw-ws-v2-rev-toast') || document.querySelector('[id$="-toast"]');
  ok(toast && /2 status not updated yet/.test(toast.textContent), 'the toast says two statuses did not update');

  // The refetch still shows r3 / r4 as Pending → the user clicks Accept all again.
  fail429 = {};
  const btn2 = document.createElement('button');
  CR._fireBulkAction('accept', [rev('r3'), rev('r4')], btn2);
  await wait(200);
  const ids = postedIds();
  ok(posts.length === 1, 'the second Accept all posts nothing');
  ['r1', 'r2', 'r3', 'r4', 'r5'].forEach((id) => ok(ids.filter((x) => x === id).length === 1, 'exactly one webhook POST for ' + id));

  // 3. The card shows Processing instead of Approve / Reject for a sent line.
  const wrap = CR._buildActionButtons('r3', {});
  ok(wrap.querySelector('[data-scw-rev-sending]') && !wrap.querySelector('button'), 'a sent line renders Processing, no buttons');
  const wrapNew = CR._buildActionButtons('r9', {});
  ok(wrapNew.querySelectorAll('button').length >= 2, 'an unsent line still has its buttons');

  // 4. The sent set survives a reload of the tab (sessionStorage) and expires.
  ok(/r3/.test(window.sessionStorage.getItem('scwRevSent') || ''), 'sent ids are kept in sessionStorage');
  const s = JSON.parse(window.sessionStorage.getItem('scwRevSent'));
  s.r3 = Date.now() - G.CONFIG.ttlMs - 1; window.sessionStorage.setItem('scwRevSent', JSON.stringify(s));
  G._reload();   // as after a page reload: the set is read back from storage
  ok(G.isSent('r1') && !G.isSent('r3'), 'an entry past the 10-minute window no longer blocks');

  console.log('RESULT ' + (fails ? 'FAIL (' + fails + ')' : 'PASS'));
  process.exit(fails ? 1 : 0);
})();
