// jsdom test (2026-12-07, CO page "Previously Quoted Items", view_4088): "I need to be able to quickly
// filter down to the items previously quoted that are NOT currently on a CO."
// co-adopt.js puts a strip of pills under the panel's banner — All · Not on a change order · On this
// change order · On another change order (only when there is one) — classifies each card off its SOW
// set (field_2154), hides the cards that do not match, then the L2 headings and MDF/IDF groups left
// empty. The choice is kept per view in localStorage and survives a rebuild of the panel body.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const nodeTimeout = global.setTimeout;
const CO = '6b043f0e442cb7f4dac34ddf', OTHERCO = '6ac7c345cff43cc0b03799ee', BASE = '6a00000000000000000000a1', TYPECO = '6a00000000000000000000c2';
const dom = new JSDOM('<!doctype html><html><body></body></html>',
  { url: 'https://scwinstallation.knack.com/installationservices#deploy/6a8340eedcf0d777cfe17727/edit-change-order/' + CO + '/' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.MutationObserver = window.MutationObserver;
global.localStorage = window.localStorage;
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; } };
const jq = () => jqObj;
window.$ = jq; global.$ = jq;
window.SCW = { CONFIG: {}, worksheetV2: {}, knackRecordUrl: (v, id) => '/v/' + v + '/' + id, knackAjax() {} };
const conn = (id, name) => ({ id, identifier: name });
const recs = [
  { id: 'free1', field_2154_raw: [conn(BASE, '2221')] },
  { id: 'free2', field_2154_raw: [conn(BASE, '2221')] },
  { id: 'this1', field_2154_raw: [conn(BASE, '2221'), conn(CO, '2188CO')] },
  { id: 'oth1',  field_2154_raw: [conn(BASE, '2221'), conn(OTHERCO, '1838CO')] },
  { id: 'oth2',  field_2154_raw: [conn(TYPECO, 'Polyguard add-on')] },   // a CO known only by its Type
  { id: 'none',  field_2154_raw: [] }
];
const ns = window.SCW.worksheetV2;
const load = f => new Function('window', 'document', '$', 'SCW',
  fs.readFileSync(path.join(__dirname, '../../src/features/worksheet-v2/' + f), 'utf8'))(window, document, jq, window.SCW);
load('config.js');
let notify = null;
ns.data = { readRecords: v => (v === 'view_4088' ? recs : []), subscribe(vk, fn) { if (vk === 'view_4088') notify = fn; }, subscribeRendered() {} };
ns.sowContext = { isChangeOrderRef: (ref) => /CO$/.test(ref.identifier) || ref.id === TYPECO };
load('co-adopt.js');

// The panel as render.js builds it: banner, body, groups (HEADEND: free1 + this1 under an L2 heading;
// IDF 01: oth1 + oth2; Unassigned: free2 + none).
function card(id) { return '<div class="scw-ws-v2-card" data-scw-ws-v2-record="' + id + '"><div class="scw-ws-v2-row"><span class="scw-co-adopt-actioncell"></span></div></div>'; }
function build() {
  return '<div class="scw-ws-v2-banner"><span class="scw-ws-v2-title">Previously Quoted Items</span></div>' +
    '<div class="scw-ws-v2-body">' + bodyHtml() + '</div>';
}
function bodyHtml() {
  return '' +
      '<div class="scw-ws-v2-l1" data-g="h"><div class="scw-ws-v2-l1-body"><div class="scw-ws-v2-l2-head" data-h="cams">Cameras</div>' + card('free1') +
        '<div class="scw-ws-v2-l2-head" data-h="nvr">NVR</div>' + card('this1') + '</div></div>' +
      '<div class="scw-ws-v2-l1" data-g="i"><div class="scw-ws-v2-l1-body">' + card('oth1') + card('oth2') + '</div></div>' +
      '<div class="scw-ws-v2-l1" data-g="u"><div class="scw-ws-v2-l1-body">' + card('free2') + card('none') + '</div></div>';
}
const panel = document.createElement('div');
panel.id = 'scw-ws-v2-view_4088'; panel.className = 'scw-ws-v2';
panel.innerHTML = build();
document.body.appendChild(panel);

const sleep = ms => new Promise(r => nodeTimeout(r, ms));
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const shown = () => Array.from(panel.querySelectorAll('.scw-ws-v2-card')).filter(c => !c.classList.contains('scw-co-adopt-filtered')).map(c => c.getAttribute('data-scw-ws-v2-record'));
const hiddenGroups = () => Array.from(panel.querySelectorAll('.scw-ws-v2-l1.scw-co-adopt-filtered')).map(g => g.getAttribute('data-g'));
const hiddenHeads = () => Array.from(panel.querySelectorAll('.scw-ws-v2-l2-head.scw-co-adopt-filtered')).map(g => g.getAttribute('data-h'));
const pills = () => Array.from(panel.querySelectorAll('[data-scw-co-adopt-filter]')).map(p => p.getAttribute('data-scw-co-adopt-filter') + ':' + p.querySelector('.scw-co-adopt-filter__n').textContent + (p.classList.contains('is-active') ? '*' : ''));
const click = k => panel.querySelector('[data-scw-co-adopt-filter="' + k + '"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

(async () => {
  const S = ns.coAdopt._coStatusOf;
  check('classify: on this CO / another CO by suffix / another CO by Type / base only / no SOW',
    ['this1', 'oth1', 'oth2', 'free1', 'none'].map(id => S(recs.find(r => r.id === id), CO, 'view_4088')),
    ['this', 'other', 'other', 'free', 'free']);
  delete ns.sowContext;
  check('without sowContext the CO suffix still counts', [S(recs[3], CO, 'view_4088'), S(recs[4], CO, 'view_4088')], ['other', 'free']);
  ns.sowContext = { isChangeOrderRef: (ref) => /CO$/.test(ref.identifier) || ref.id === TYPECO };

  notify(); await sleep(5);
  check('the strip sits right under the banner', panel.children[1].className, 'scw-co-adopt-filter');
  check('pills with counts, All active by default', pills(), ['all:6*', 'free:3', 'this:1', 'other:2']);
  check('All shows every card', shown(), ['free1', 'this1', 'oth1', 'oth2', 'free2', 'none']);

  click('free');
  check('Not on a change order: only the free cards', shown(), ['free1', 'free2', 'none']);
  check('…the group with nothing left is hidden', hiddenGroups(), ['i']);
  check('…and the L2 heading with nothing left under it', hiddenHeads(), ['nvr']);
  check('…the pill is the active one', pills(), ['all:6', 'free:3*', 'this:1', 'other:2']);
  check('the choice is kept', window.localStorage.getItem('scwCoAdoptFilter:view_4088'), 'free');

  // The body is rebuilt (a refetch) → the filter is re-applied, the strip is not duplicated.
  panel.querySelector('.scw-ws-v2-body').innerHTML = bodyHtml();
  notify(); await sleep(5);
  check('after a rebuild: still filtered', shown(), ['free1', 'free2', 'none']);
  check('…one strip', panel.querySelectorAll('.scw-co-adopt-filter').length, 1);

  click('this');
  check('On this change order', [shown(), hiddenGroups()], [['this1'], ['i', 'u']]);
  click('other');
  check('On another change order', shown(), ['oth1', 'oth2']);
  click('all');
  check('All again: nothing hidden', [shown().length, hiddenGroups(), hiddenHeads()], [6, [], []]);

  // No other CO on the page → that pill is left off.
  recs[3].field_2154_raw = [conn(BASE, '2221')]; recs[4].field_2154_raw = [];
  notify(); await sleep(5);
  check('no item on another change order: that pill is not offered', pills(), ['all:6*', 'free:5', 'this:1']);

  console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
  process.exit(fails ? 1 : 0);
})();
