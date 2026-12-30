// jsdom smoke test: co-cards.js "open change orders" banner (ops deploy page, scene_1311).
// Haverstraw 2026-12-29: change orders sat in Ops Review / Issued for months and nobody saw
// them. Every CO that is neither Approved nor closed is listed above the stage tiles: status,
// whose move it is, how long it has been open; amber once one is past 7 days.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://scwinstallation.knack.com/installationservices#deploy/x' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document;
const handlers = {};
function jq() { return jqObj; }
const jqObj = { on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, length: 0 };
jq.fn = {}; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
window.Knack = { views: {}, router: { current_scene_key: 'scene_1311' } }; global.Knack = window.Knack;
window.SCW = { CONFIG: {}, debug() {} }; global.SCW = window.SCW;
require('../_co-status.js')(window);
new Function('window', 'document', '$', 'Knack', 'SCW',
  fs.readFileSync(path.join(__dirname, '../../src/features/co-cards.js'), 'utf8'))(window, document, jq, window.Knack, window.SCW);

// A Knack id made N days ago (ObjectId: first 8 hex = creation seconds).
const idDaysAgo = (d, tail) => Math.floor((Date.now() - d * 86400000) / 1000).toString(16).padStart(8, '0') + tail;
const row = (id, name, number, status, extra) =>
  '<tr id="' + id + '">' +
    '<td class="field_2126">' + name + '</td>' +
    '<td class="field_2122">' + number + '</td>' +
    '<td class="field_2953">' + status + '</td>' +
    (extra || '') +
    '<td class="kn-table-link"><a class="kn-link-page" href="#deploy/x/change-order/' + id + '">Edit</a></td>' +
  '</tr>';
const grid = (viewId, rows, extraTh) =>
  '<div class="kn-table kn-view" id="' + viewId + '"><div class="kn-table-wrapper"><table>' +
    '<thead><tr><th class="field_2126">Name</th><th class="field_2122">SOW id</th>' +
      '<th class="field_2953">Status</th>' + (extraTh || '') + '<th class="kn-table-link"></th></tr></thead>' +
    '<tbody>' + rows.join('') + '</tbody></table></div></div>';
function scene(sceneId, grids) {
  document.body.innerHTML = '<div id="kn-' + sceneId + '"><nav id="scw-deploy-nav"></nav>' + grids.join('') + '</div>';
}
const fire = (key) => (handlers['knack-view-render.any.scwCoCards'] || []).forEach(fn => fn({}, { key: key || 'view_4076' }));
const bar = () => document.getElementById('scw-co-limbo');
const names = () => [...bar().querySelectorAll('.scw-co-limbo__name')].map(n => n.textContent);

let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}

const travel = idDaysAgo(43, 'aaaaaaaaaaaaaaaa');
const splice = idDaysAgo(41, 'bbbbbbbbbbbbbbbb');
const credit = idDaysAgo(19, 'cccccccccccccccc');
const fresh  = idDaysAgo(2,  'dddddddddddddddd');
const sentCo = idDaysAgo(60, 'eeeeeeeeeeeeeeee');
const closed = idDaysAgo(90, 'ffffffffffffffff');

// ── Haverstraw-shaped page: two open, one approved, one closed; the All Associated SOWs grid
//    (view_4161) lists the same COs again plus the base SOW (no status) ──
const coRows = [
  row(travel, 'Travel Adjustment', '57368374379-SW2150CO', 'With Sub for Pricing'),
  row(splice, 'Inline Fusion Splicing', '57368374379-SW2160CO', 'SCW Review'),
  row(credit, 'Mounting Equipment Credit', '57368374379-SW2246CO', 'Approved'),
  row(closed, 'Old idea', '57368374379-SW2001CO', 'Withdrawn')
];
scene('scene_1311', [grid('view_4076', coRows),
  grid('view_4161', coRows.concat([row(idDaysAgo(120, '1111111111111111'), 'Base scope', '57368374379-SW1900', '')]))]);
fire();
check('the banner sits above the stage tiles', [!!bar(), bar() && bar().nextElementSibling.id], [true, 'scw-deploy-nav']);
check('lists only open COs, once each, oldest first (both grids, base SOW and Approved / Withdrawn left out)',
  names(), ['Travel Adjustment', 'Inline Fusion Splicing']);
check('title counts them and says they are not approved',
  bar().querySelector('.scw-co-limbo__title').textContent, '2 open change orders \u2014 not approved');
check('both past 7 days → amber, and says so',
  [bar().className, bar().querySelector('.scw-co-limbo__stale').textContent], ['is-stale', 'all open more than 7 days']);
check('each row says whose move it is',
  [...bar().querySelectorAll('.scw-co-limbo__court')].map(n => n.textContent),
  ['Waiting on the Sub: their pricing', 'Waiting on SCW: review it and send it to the client, or close it']);
check('each row says how long it has been open',
  [...bar().querySelectorAll('.scw-co-limbo__age')].map(n => n.textContent), ['open 43 days', 'open 41 days']);
check('status pills use the new names with the definition on hover',
  [...bar().querySelectorAll('.scw-co-limbo__pill')].map(n => [n.textContent, /Waiting on the Sub|SCW checks it/.test(n.title)]),
  [['With Sub for Pricing', true], ['SCW Review', true]]);
check('Open follows the grid\'s own link in a new tab',
  [...bar().querySelectorAll('.scw-co-limbo__btn')].map(a => [a.getAttribute('href'), a.getAttribute('target')]),
  [['#deploy/x/change-order/' + travel, '_blank'], ['#deploy/x/change-order/' + splice, '_blank']]);

// ── Old names still read; a fresh one is not "stale" ──
scene('scene_1311', [grid('view_4076', [
  row(fresh, 'New CO', 'P-SW2400CO', 'Draft'),
  row(sentCo, 'Sent one', 'P-SW2300CO', 'Issued')])]);
fire();
check('old stored names still count (Issued = Sent to Client)', names(), ['Sent one', 'New CO']);
check('only the old one is stale',
  [...bar().querySelectorAll('.scw-co-limbo__row')].map(r => r.classList.contains('is-stale')), [true, false]);
check('mixed → "1 open more than 7 days"', bar().querySelector('.scw-co-limbo__stale').textContent, '1 open more than 7 days');

// ── All fresh → calm, no stale note ──
scene('scene_1311', [grid('view_4076', [row(fresh, 'New CO', 'P-SW2400CO', 'SCW Review')])]);
fire();
check('all fresh → slate banner, no stale note', [bar().className, bar().querySelector('.scw-co-limbo__stale')], ['', null]);
check('singular title', bar().querySelector('.scw-co-limbo__title').textContent, '1 open change order \u2014 not approved');

// ── Signed but the status never moved → the row says so instead of "waiting on the client" ──
scene('scene_1311', [grid('view_4076',
  [row(sentCo, 'Signed one', 'P-SW2300CO', 'Sent to Client', '<td class="field_1234-field_2766">Yes</td>')],
  '<th class="field_1234-field_2766">Signed</th>')]);
fire();
check('a signed CO stuck at Sent to Client reads "Signed · status not updated"',
  bar().querySelector('.scw-co-limbo__court').textContent, 'Signed \u00b7 status not updated');

// ── Nothing open → no banner ──
scene('scene_1311', [grid('view_4076', [row(credit, 'Done', 'P-SW2246CO', 'Approved')])]);
fire();
check('nothing open → the banner is removed', bar(), null);

// ── Sub dashboard (2026-12-30): the Sub's version — SCW Review / Sent to Client only, in the
//    Sub's words, no age; pricing (own bar) and drafts are left out ──
scene('scene_1353', [grid('view_4123', [
  row(splice, 'Inline Fusion Splicing', 'P-SW2160CO', 'SCW Review'),
  row(sentCo, 'Plastic Sheeting', 'P-SW2300CO', 'Sent to Client'),
  row(fresh, 'Being priced', 'P-SW2301CO', 'With Sub for Pricing'),
  row(travel, 'A draft', 'P-SW2302CO', 'Draft'),
  row(closed, 'Done', 'P-SW2246CO', 'Approved')])]);
fire('view_4123');
check('sub: banner lists only SCW Review + Sent to Client', names().sort(), ['Inline Fusion Splicing', 'Plastic Sheeting']);
check('sub: amber, "don\u2019t start this work"', [bar().className, /not approved yet \u2014 don\u2019t start this work/.test(bar().querySelector('.scw-co-limbo__title').textContent)], ['is-sub', true]);
check('sub: the Sub\u2019s own status line', [...bar().querySelectorAll('.scw-co-limbo__court')].map(e => e.textContent).sort(),
  [SCW.coStatus.subLine('SCW Review'), SCW.coStatus.subLine('Sent to Client')].sort());
check('sub: no age, no ops nudge', [bar().querySelectorAll('.scw-co-limbo__age').length, /Waiting on/.test(bar().textContent)], [0, false]);
check('sub: the pricing bar still asks for the one being priced', !!document.getElementById('scw-co-alert'), true);
check('sub: the banner sits under the pricing bar', document.getElementById('scw-co-alert').nextElementSibling === bar(), true);
scene('scene_1353', [grid('view_4123', [row(fresh, 'Being priced', 'P-SW2301CO', 'With Sub for Pricing')])]);
fire('view_4123');
check('sub: only pricing open → no banner (the pricing bar covers it)', bar(), null);

check('ageDays reads a Knack id; junk → null',
  [SCW.coCards._ageDays(idDaysAgo(10, '0000000000000000')), SCW.coCards._ageDays('nope')], [10, null]);

console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS');
process.exit(fails ? 1 : 0);
