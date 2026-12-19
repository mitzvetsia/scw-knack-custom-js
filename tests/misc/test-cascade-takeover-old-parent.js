// jsdom smoke test: when a Connected Devices (field_1957) save takes cameras another device still claims,
// that device's forward list is rewritten once without them (2026-12-19, Gil, SOW 2113). Harness from
// test-sow-cascade-connected-devices.js.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://scwinstallation.knack.com/installationservices#build-sow/x' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.CustomEvent = window.CustomEvent;
const handlers = {};
function jq() { return jqObj; }
const jqObj = { on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; },
  ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, closest() { return jqObj; }, data() { return null; }, attr() { return null; },
  each() { return jqObj; }, length: 0 };
jq.fn = {}; jq.extend = Object.assign; window.$ = jq; window.jQuery = jq; global.$ = jq;
const puts = [];
window.fetch = (url, opts) => {
  const m = /views\/(view_\d+)\/records\/([0-9a-f]{24})/.exec(url);
  puts.push({ view: m[1], id: m[2], body: JSON.parse(opts.body) });
  return Promise.resolve({ ok: true, status: 200 });
};
window.Knack = { application_id: 'app', getUserToken: () => 'tok', views: {}, router: { current_scene_key: 'scene_1085' } }; global.Knack = window.Knack;
window.SCW = { CONFIG: {}, debug() {}, onViewRender() {}, onSceneRender() {},
  knackRecordUrl: (v, id) => 'https://api/v1/pages/scene_1085/views/' + v + '/records/' + id };
global.SCW = window.SCW;
new Function('window', 'document', '$', 'Knack', 'SCW',
  fs.readFileSync(path.join(__dirname, '../../src/features/mirror-connection-sync.js'), 'utf8'))(window, document, jq, window.Knack, window.SCW);

const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const H = s => ('6a2c00010000000000000000' + s).slice(-24);
const NVR = H('a64'), SW1 = H('b01'), SW2 = H('b02');
const CAM = []; for (let i = 1; i <= 8; i++) CAM.push(H('c0' + i));
const ref = ids => ids.map(id => ({ id, identifier: id.slice(-3) }));
const short = ids => ids.map(x => x.slice(-3));
function models(recs) { return { model: { data: { models: recs.map(r => ({ id: r.id, attributes: r })) } } }; }
let server;
function seed(blankBack) {
  server = {};
  server[NVR] = { id: NVR, field_1957_raw: ref(CAM), field_2197_raw: [] };
  [SW1, SW2].forEach(s => server[s] = { id: s, field_1957_raw: [], field_2197_raw: [] });
  CAM.forEach((c, i) => server[c] = { id: c, field_1957_raw: [], field_2197_raw: (blankBack && i >= 4) ? [] : ref([NVR]) });
}
puts.length = 0;
window.fetch = (url, opts) => {
  const m = /records\/([0-9a-f]{24})/.exec(url); const body = JSON.parse(opts.body);
  puts.push({ id: m[1], body });
  for (const k of Object.keys(body)) server[m[1]][k + '_raw'] = ref(body[k]);
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) });
};
function refetch() { window.Knack.views.view_3962 = models(Object.values(server).map(r => JSON.parse(JSON.stringify(r)))); }
async function save(sw, take) {
  refetch();
  server[sw].field_1957_raw = ref(take);           // the picker's own PUT
  const m = window.Knack.views.view_3962.model.data.models.find(x => x.id === sw);
  m.attributes.field_1957_raw = ref(take);
  puts.length = 0;
  (handlers['knack-cell-update.view_3962.scwSilentRegroup'] || []).forEach(fn => fn(null, { key: 'view_3962' }, m.attributes, 'field_1957', take));
  await sleep(4000);
  return puts.filter(p => p.id === NVR).map(p => short(p.body.field_1957));
}
(async () => {
  // 1. Four cameras that point back at the NVR are taken over by one switch in one save.
  seed(false);
  check('one save taking four cameras from the NVR writes the NVR ONCE, without all four',
    await save(SW1, CAM.slice(0, 4)), [short(CAM.slice(4))]);
  check('the taken cameras now point at the switch', CAM.slice(0, 4).map(c => short(server[c].field_2197_raw.map(r => r.id))[0]), short([SW1, SW1, SW1, SW1]));
  // 2. The NVR still LISTS cameras whose own Connected To is blank (drift): the picker offers them
  //    as free, so there is no takeover; the NVR's list must still drop them.
  seed(true);
  await save(SW1, CAM.slice(0, 4));
  check('cameras with a blank back-pointer that the NVR still lists are dropped from it when another device takes them',
    await save(SW2, CAM.slice(4)), [[]]);
  check('the NVR lists nothing it no longer has', server[NVR].field_1957_raw.length, 0);
  // 3. A save that touches nothing another parent claims writes no other parent.
  seed(false);
  await save(SW1, CAM.slice(0, 4));
  check('re-saving the same selection writes the NVR no more', await save(SW1, CAM.slice(0, 4)), []);
  console.log(fails ? fails + ' FAILED' : 'all passed');
  process.exit(fails ? 1 : 0);
})();
