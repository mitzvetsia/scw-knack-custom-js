// jsdom smoke test: picking a bid as a SOW's basis also puts that SOW on the bid's REL_scopes of work
// (field_2387), 2026-12-29 (Micah: "When a bid is selected as the basis for a scope of work, we should
// also create the link"). Make 05.08 hands field_2387 to 06.02 as the SOW to sync; J&P bids 582 / 583
// had none, so the sync and the AE's message were skipped.
//   A. bid-review/basis-link.js: reads the bid fresh, APPENDS the SOW (existing first link stays first),
//      no write when already linked, never writes when the read fails or does not carry the field,
//      retries a 429, says so when Knack did not apply it, runs one link at a time, skips non-ids.
//   B. sub-bid-diff/render.js writeBasis calls it after the basis PUT lands — not for a cleared basis.
//   C. bid-review/init.js "Update SOW to match Bid" stamp calls it after its basis PUT.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body id="knack-body scene_1155"></body></html>',
  { url: 'https://scwinstallation.knack.com/installationservices#review-bids/6a2c00010000000000001111' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document;
function jq() { return jqObj; }
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, length: 0 };
jq.fn = {}; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
const store = new Map();
const ls = { getItem(k) { return store.has(k) ? store.get(k) : null; }, setItem(k, v) { store.set(k, String(v)); }, removeItem(k) { store.delete(k); } };
Object.defineProperty(window, 'localStorage', { value: ls, configurable: true });
global.localStorage = ls;
window.Knack = { views: {}, router: { current_scene_key: 'scene_1155' } }; global.Knack = window.Knack;

const SOW_A = '6a2c000100000000000a1105', SOW_B = '6a2c000100000000000b1150', SOW_C = '6a2c000100000000000c1200';
const PKG8 = '6a2c0001000000000000b008', PKG9 = '6a2c0001000000000000b009';
// Server-side bid records (what a GET through view_3573 returns).
const server = {
  [PKG8]: { id: PKG8, field_2387_raw: [{ id: SOW_A, identifier: '1105' }] },
  [PKG9]: { id: PKG9, field_2387_raw: [] }
};
const calls = [];
const plan = { GET: [], PUT: [] };   // statuses consumed per call: 'ok' | number | 'nofield' | 'ignore'
window.SCW = {
  CONFIG: {}, debug() {}, onViewRender() {}, onSceneRender() {},
  knackRecordUrl(v, id) { return 'https://api/' + v + '/' + id; },
  knackAjax(o) {
    const parts = o.url.split('/'); const id = parts.pop(); const view = parts.pop();
    const step = plan[o.type] && plan[o.type].length ? plan[o.type].shift() : 'ok';
    calls.push({ type: o.type, view, id, body: o.data ? JSON.parse(o.data) : null, step });
    return new Promise((res, rej) => setTimeout(() => {
      if (typeof step === 'number') return rej({ status: step });
      if (view !== 'view_3573') return res({ record: { id } });            // the SOW basis PUTs
      const rec = server[id] || { id };
      if (o.type === 'GET') return res(step === 'nofield' ? { record: { id } } : { record: JSON.parse(JSON.stringify(rec)) });
      if (step !== 'ignore') rec.field_2387_raw = o_ids(JSON.parse(o.data).field_2387);
      return res({ record: JSON.parse(JSON.stringify(rec)) });
    }, 2));
  }
};
function o_ids(ids) { return ids.map(id => ({ id, identifier: id.slice(-4) })); }
global.SCW = window.SCW;
const toasts = [];
function load(f) {
  new Function('window', 'document', '$', 'Knack', 'SCW',
    fs.readFileSync(path.join(__dirname, '../../src/features/' + f), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
load('bid-review/config.js');
window.SCW.bidReview.renderToast = (m, t) => toasts.push([t, m]);
load('bid-review/basis-link.js');
const bl = window.SCW.bidBasisLink;
bl._retry.baseMs = 5; bl._retry.jitterMs = 0;
console.warn = () => {};
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const linkPuts = () => calls.filter(c => c.type === 'PUT' && c.view === 'view_3573');
const ids = pkg => server[pkg].field_2387_raw.map(x => x.id);

(async () => {
  // ── A. the helper ──
  let r = await bl.link(SOW_B, PKG8);
  check('appends the SOW after the existing link (first link stays first)', ids(PKG8), [SOW_A, SOW_B]);
  check('one GET, one PUT through view_3573', calls.map(c => c.type + ' ' + c.view), ['GET view_3573', 'PUT view_3573']);
  check('result ok, not already', [r.ok, r.already], [true, false]);

  calls.length = 0;
  r = await bl.link(SOW_A, PKG8);
  check('already linked → read only, no write', [r.already, linkPuts().length], [true, 0]);

  calls.length = 0; toasts.length = 0;
  plan.GET.push(403);
  r = await bl.link(SOW_C, PKG9);
  check('a refused read writes nothing and says so', [r.ok, linkPuts().length, toasts.length, ids(PKG9)], [false, 0, 1, []]);

  calls.length = 0; toasts.length = 0;
  plan.GET.push('nofield');
  r = await bl.link(SOW_C, PKG9);
  check('a read without the field writes nothing (it could wipe other links)', [r.ok, linkPuts().length, toasts.length], [false, 0, 1]);

  calls.length = 0; toasts.length = 0;
  plan.PUT.push(429);
  r = await bl.link(SOW_C, PKG9);
  check('a 429 on the write is retried and lands', [r.ok, linkPuts().map(c => c.step), ids(PKG9)], [true, [429, 'ok'], [SOW_C]]);

  calls.length = 0; toasts.length = 0;
  plan.PUT.push('ignore');
  r = await bl.link(SOW_B, PKG9);
  check('a 200 that did not add the SOW is reported, not called linked', [r.ok, r.why, toasts.length], [false, 'not-applied', 1]);

  // one at a time: two SOWs picking the same bid both end up on it
  server[PKG9].field_2387_raw = [];
  calls.length = 0; toasts.length = 0;
  await Promise.all([bl.link(SOW_A, PKG9), bl.link(SOW_B, PKG9)]);
  check('two links on one bid at once: both kept (serialised read-modify-write)', ids(PKG9), [SOW_A, SOW_B]);
  check('calls ran in order GET, PUT, GET, PUT', calls.map(c => c.type), ['GET', 'PUT', 'GET', 'PUT']);

  calls.length = 0;
  r = await bl.link('K1', PKG9);
  const r2 = await bl.link(SOW_A, '__request_k2__');
  const r3 = await bl.link('__no_sow__', PKG9);
  check('non-record ids are skipped without a call', [r.skipped, r2.skipped, r3.skipped, calls.length], [true, true, true, 0]);

  // ── B. writeBasis wiring ──
  for (const f of ['bid-review-v2/config.js', 'bid-review-v2/transform.js', 'bid-review-v2/card.js',
    'sub-bid-diff/config.js', 'sub-bid-diff/pdf-html.js', 'sub-bid-diff/render.js']) load(f);
  const linked = [];
  window.SCW.bidBasisLink = { link(s, p) { linked.push([s, p]); return Promise.resolve({ ok: true }); } };
  const sowRec = { id: SOW_C, field_2942_raw: [], field_2941_raw: '' };
  window.Knack.views.view_3918 = { model: { data: { models: [{ id: SOW_C, attributes: sowRec }] } } };
  window.Knack.views.view_3573 = { model: { data: { models: [] } } };
  document.body.innerHTML = '<div id="scw-bid-review-v2"><div class="scw-bid-review-v2__sow" data-sow-id="' + SOW_C + '">' +
    '<div class="scw-bid-review-v2__sow-header">1200</div></div></div>';
  const sbd = window.SCW.subBidDiff.render;
    sbd._writeBasis(SOW_C, PKG9);
  await sleep(60);
  check('a saved basis links the bid to the SOW', linked, [[SOW_C, PKG9]]);
  linked.length = 0;
  sbd._writeBasis(SOW_C, '');
  await sleep(60);
  check('a cleared basis links nothing', linked, []);

  // ── C. "Update SOW to match Bid" stamp ──
  const initSrc = fs.readFileSync(path.join(__dirname, '../../src/features/bid-review/init.js'), 'utf8');
  const stamp = initSrc.slice(initSrc.indexOf('function stampBasisBidOnAdopt'), initSrc.indexOf('ns.dispatchHeaderAction'));
  check('the adopt stamp links after its basis PUT', /put\.then\(function \(\) \{ window\.SCW\.bidBasisLink\.link\(sowId, pkgId\)/.test(stamp), true);

  console.log(fails ? 'RESULT: ' + fails + ' FAILED' : 'RESULT: all passed');
  process.exit(fails ? 1 : 0);
})();
