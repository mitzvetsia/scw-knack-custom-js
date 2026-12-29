// jsdom smoke test: "+ Add to SOW" on the reconcile page's "Unmatched bid items" grid (2026-12-29).
// The synthetic grid's id "__no_sow__" was sent to Make 06.01 as the SOW and failed "Malformed Record
// ID" (Anaheim, bid 583). Micah: "if I'm focused on a SOW, add to SOW should just default to that SOW".
// The button now names the real SOW tab open now or last open, the click sends that SOW, a SOW that
// already carries the same product asks first, and no action can send the placeholder at all.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>',
  { url: 'https://scwinstallation.knack.com/installationservices#team-calendar/project-dashboard/69f0d4b567a35332e743cc27/review-bids/69f0d4b567a35332e743cc27' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.localStorage = window.localStorage;
function Deferred() {
  const cbs = { done: [], fail: [], always: [] }; let state = 'pending', val;
  const p = {
    done(f) { state === 'resolved' ? f(val) : cbs.done.push(f); return p; },
    fail(f) { state === 'rejected' ? f(val) : cbs.fail.push(f); return p; },
    always(f) { state !== 'pending' ? f(val) : cbs.always.push(f); return p; },
    then(ok, ko) { if (ok) p.done(ok); if (ko) p.fail(ko); return p; }
  };
  const d = {
    resolve(v) { state = 'resolved'; val = v; cbs.done.concat(cbs.always).forEach(f => f(v)); return d; },
    reject(v) { state = 'rejected'; val = v; cbs.fail.concat(cbs.always).forEach(f => f(v)); return d; },
    promise() { return p; }
  };
  return d;
}
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready() { return jqObj; }, find() { return jqObj; }, length: 0 };
function jq() { return jqObj; }
jq.fn = {}; jq.extend = Object.assign; jq.Deferred = Deferred;
window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
const realTimeout = setTimeout; window.setTimeout = function () {}; // the post-send grid refreshes

const SOW_A = 'aaaaaaaaaaaaaaaaaaaaaaaa', SOW_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const sowLine = (id, product, sows) => ({ id, field_1949_raw: [{ id: 'p' + id, identifier: product }], field_2154_raw: sows.map(s => ({ id: s })) });
window.Knack = {
  router: { current_scene_key: 'scene_1155' },
  views: { view_3921: { model: { data: { models: [
    { attributes: sowLine('l1', 'Admiral Pro 16 NVR', [SOW_B]) },
    { attributes: sowLine('l2', 'Vista Dome 4MP', [SOW_A]) }
  ] } } } }
};
global.Knack = window.Knack;
const posts = [];
window.SCW = {
  CONFIG: {}, debug() {}, onViewRender() {}, onSceneRender() {},
  knackAjax(o) { posts.push(JSON.parse(o.data)); if (o.success) o.success({}); const d = Deferred(); d.resolve({}); return d.promise(); }
};
global.SCW = window.SCW;
function load(rel) {
  new Function('window', 'document', '$', 'Knack', 'SCW',
    fs.readFileSync(path.join(__dirname, '../../src/features/' + rel), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
load('bid-review/config.js');
const br = window.SCW.bidReview;
const toasts = [];
br.renderToast = (m, t) => toasts.push([t, m]);
br.injectStyles = function () {};
br.loadRawData = () => Deferred().promise(); // the silent refresh after a send (never settles)
br.CONFIG.addToSowWebhook = 'https://hook.example/0601';
load('bid-review/actions.js');
try { load('bid-review/init.js'); } catch (e) { /* the bootstrap after the exports needs the page */ }
for (const f of ['config.js', 'transform.js', 'basis-filter.js', 'card.js', 'header.js']) {
  try { load('bid-review-v2/' + f); } catch (e) { console.log('load ' + f + ': ' + e.message); }
}
const v2 = window.SCW.bidReviewV2;
let confirmAnswer = true; const asked = [];
window.SCW.worksheetV2 = { confirmModal(o) { asked.push(o); return Promise.resolve(confirmAnswer); } };

let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const tick = () => new Promise(r => realTimeout(r, 0));

v2.lastState = { sowGrids: [
  { sowId: SOW_A, sowName: '2235', rows: [] },
  { sowId: SOW_B, sowName: '2240', rows: [] },
  { sowId: '__no_sow__', sowName: 'Bid items (no matching SOW)', rows: [] }
] };
const hdr = v2.header;

function addBtn(product) {
  const b = document.createElement('button');
  b.setAttribute('data-action', 'row_add_to_sow');
  b.setAttribute('data-row-id', 'row' + Math.random().toString(16).slice(2));
  b.setAttribute('data-sow-id', '__no_sow__');
  b.setAttribute('data-product-name', product);
  b.textContent = '+ Add to SOW';
  document.body.appendChild(b);
  return b;
}

(async function () {
  // 1. Nothing focused yet: the Original (lowest number) is the default.
  check('default with no tab history = the Original', hdr.defaultAddSow(), { id: SOW_A, name: '2235' });

  // 2. The user opens SOW 2240, then the Unmatched tab: the add goes to 2240.
  hdr.setActive(SOW_B);
  hdr.setActive('__no_sow__');
  check('default = the last real SOW tab open', hdr.defaultAddSow(), { id: SOW_B, name: '2240' });
  const b1 = addBtn('Vista Dome 4MP');
  hdr.relabelUnmatchedAdds();
  check('the button names the SOW it adds to', b1.textContent, '+ Add to SOW 2240');

  // 3. Click: no duplicate on 2240 → sent with the real SOW id, never the placeholder.
  posts.length = 0;
  br.dispatchCRAction(b1);
  await tick();
  check('one 06.01 call', posts.length, 1);
  check('it carries SOW 2240', posts[0] && posts[0].sowId, SOW_B);
  check('the usual success toast follows', toasts.some(t => t[0] === 'success'), true);

  // 4. The SOW already has the same product (a hand-added NVR) → ask first; Cancel sends nothing.
  posts.length = 0; asked.length = 0; confirmAnswer = false;
  const b2 = addBtn('Admiral Pro 16 NVR');
  br.dispatchCRAction(b2);
  await tick(); await tick();
  check('duplicate product on the SOW asks first', asked.length, 1);
  check('the question names the SOW and the product', /2240/.test(asked[0].title) && /Admiral Pro 16 NVR/.test(asked[0].body), true);
  check('Cancel sends nothing', posts.length, 0);
  confirmAnswer = true;
  br.dispatchCRAction(b2);
  await tick(); await tick();
  check('"Add another line" sends it to 2240', posts.map(p => p.sowId), [SOW_B]);

  // 5. Backstop: the placeholder never leaves the page, whatever the action.
  posts.length = 0; toasts.length = 0;
  let rejected = false;
  br.submitAction({ actionType: 'row_add_to_sow', reviewRowId: 'r', sowId: '__no_sow__' }).fail(() => { rejected = true; });
  check('submitAction refuses the placeholder', [rejected, posts.length], [true, 0]);
  check('and says why', toasts.some(t => t[0] === 'error' && /no SOW/.test(t[1])), true);

  // 6. No real SOW on the page: the button is disabled and a click sends nothing.
  v2.lastState = { sowGrids: [{ sowId: '__no_sow__', sowName: 'x', rows: [] }] };
  hdr.setActive('__no_sow__');
  localStorage.clear();
  const b3 = addBtn('Thing');
  hdr.relabelUnmatchedAdds();
  check('no SOW to add to → button disabled', b3.disabled, true);
  posts.length = 0;
  br.dispatchCRAction(b3);
  await tick();
  check('and a click sends nothing', posts.length, 0);

  console.log(fails ? 'RESULT: ' + fails + ' FAILED' : 'RESULT: all passed');
  process.exit(fails ? 1 : 0);
})();
