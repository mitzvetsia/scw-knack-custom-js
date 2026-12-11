// jsdom smoke test: the survey page's bid TAB CARDS (sow-context.js cards mode, 2026-12-11). The
// reconcile page's SOW tab strip re-cut for a survey request's bids, with the BIDs grid (view_3507)
// folded in: one card per bid (B-number, Base / Variant, status, friendly name, matching SOW or an
// amber "No SOW from SCW", items, total, expiration, the extension ask), "Not on any bid", "All ·
// mixed", the "Add Alternative Bid" menu link as the last tab; under the open tab the notes, PDF,
// Delete bid (asks first); Preview bid is ON each card; the dashed last tab is "+ New bid", which ALWAYS asks how
// to start: copy a bid (sub-variant-bid's buttons) or start blank (the native add-bid link). The grid
// and the menu are hidden while the cards show (html.scw-bidtabs-on). Real FMM Towers ids.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body id="knack-body scene_1140"></body></html>',
  { url: 'https://scwinstallation.knack.com/installationservices#subcontractor-portal/site-survey-request-details/6a42dee01c276a3e931d89d1/' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document;
global.localStorage = window.localStorage;
function jq() { return jqObj; }
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, length: 0 };
jq.fn = {}; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
const B148 = '6a42dee1ed594ed246629b05', B223 = '6a6770dfa0c2723bace9e4e3', B477 = '6ae8f42d000ded01590cad9a';
const LBL = { [B148]: '61625280134-SR136-B148', [B223]: '61625280134-SR136-B223', [B477]: '61625280134-SR136-B477' };
const CAM = '6481e5ba38f283002898113c';
const conn = (id, name) => [{ id, identifier: name }];
const bidRef = ids => ids.map(id => ({ id, identifier: LBL[id] }));
const rec = (id, bids) => ({ id, field_2365: id.toUpperCase(), field_2379: 'Alta Reader', field_2399: 1, field_2400: 120,
  field_2366_raw: conn(CAM, 'Camera / Reader'), field_2375_raw: conn('L1', 'HEADEND'), field_2218: 10, field_2415_raw: bidRef(bids) });
const survey = [rec('r1', [B148]), rec('r2', [B148]), rec('r3', [B148, B477]), rec('r4', [B223]), rec('r5', [])];
const bidRows = [
  { id: B148, field_2414: LBL[B148], field_2550: 'Revisions Requested', field_2387_raw: [{ id: 'sow1388', identifier: '1388' }],
    field_2407: '$493,100.00', field_2635: '10/22/2026', field_2626_raw: { url: 'https://x/b148.pdf', filename: 'b148.pdf' } },
  { id: B223, field_2414: LBL[B223], field_2550: 'Draft', field_2387_raw: [], field_2407: '$62,250.00', field_2635: '10/25/2026',
    field_2626: '<a href="https://x/b223.pdf">b223.pdf</a>', field_3316: 'Yes', field_3316_raw: true, field_3317: '01/15/2027' },
  { id: B477, field_2414: LBL[B477], field_2550: 'Revisions Requested', field_2387_raw: [], field_2407: '$496,600.00',
    field_2635: '12/02/2026', field_2417: 'Alternative bid. SOW 2041.' }
];
window.Knack = { router: { current_scene_key: 'scene_1140' }, views: {
  view_3505: { model: { data: { models: survey.map(r => ({ attributes: r })) } } },
  view_3507: { model: { data: { models: bidRows.map(r => ({ attributes: r })) } } } } };
global.Knack = window.Knack;
window.SCW = { CONFIG: {}, worksheetV2: {}, debug() {}, onViewRender() {}, onSceneRender() {},
  sowColor: { dot: i => ['#2563eb', '#dc2626', '#16a34a'][i] || '#000', chipStyle: () => ({ bg: '#fff', border: '#000', text: '#000' }) } };
global.SCW = window.SCW;
for (const f of ['config.js', 'card.js', 'groups.js', 'summary.js', 'sow-filter.js', 'sow-context.js']) {
  new Function('window', 'document', '$', 'Knack', 'SCW',
    fs.readFileSync(path.join(__dirname, '../../src/features/worksheet-v2/' + f), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
const ns = window.SCW.worksheetV2;
ns.data = { readRecords: vk => (vk === 'view_3505' ? survey : []) };
ns.render = { renderView() {} };
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const txt = el => el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
const click = (el, init) => el.dispatchEvent(new window.MouseEvent('click', Object.assign({ bubbles: true, cancelable: true }, init || {})));
try { window.localStorage.clear(); window.sessionStorage.clear(); } catch (e) {}

(async () => {
// The native BIDs grid + the Add Alternative Bid menu, as Knack renders them.
const grid = document.createElement('div'); grid.id = 'view_3507';
grid.innerHTML = '<table><tbody>' + bidRows.map(r =>
  '<tr id="' + r.id + '"><td><a href="#subcontractor-portal/site-survey-request-details/6a42dee01c276a3e931d89d1/edit-bid-package/' + r.id + '/">view</a></td>' +
  (r.id === B148 ? '<td></td>' : '<td><a class="kn-link-delete" href="#">delete</a></td>') + '</tr>').join('') + '</tbody></table>';
document.body.appendChild(grid);
let deleted = '';
grid.addEventListener('click', e => { const a = e.target.closest('a.kn-link-delete'); if (a) { e.preventDefault(); deleted = a.closest('tr').id; } });
const menu = document.createElement('div'); menu.id = 'view_3571';
menu.innerHTML = '<a href="#subcontractor-portal/site-survey-request-details/6a42dee01c276a3e931d89d1/add-bid/">Add Alternative Bid</a>';
document.body.appendChild(menu);
const P = document.createElement('div'); P.id = 'scw-ws-v2-view_3505'; P.className = 'scw-ws-v2';
P.innerHTML = '<div class="scw-ws-v2-banner"></div><div class="scw-ws-v2-body"></div>'; document.body.appendChild(P);

check('the live config turns the cards on for the survey worksheet',
  ns.CONFIG.views.filter(v => v.sourceViewKey === 'view_3505')[0].sowContext.cards, true);
check('the deal-prefixed bid id parses: B148 = 148, so Base / Variant works on real bids',
  [ns.sowContext.parseRef('61625280134-SR136-B148', '', 'bid').num, ns.sowContext.parseRef('BD-2', '', 'bid').num], [148, 2]);

// ── nothing stored, 3 bids → the strip asks which ─────────────────────────────────────────────
ns.sowFilter.mount('view_3505');
const bar = () => P.querySelector(':scope > .scw-ws-v2-sowctx');
const cards = () => Array.from(P.querySelectorAll('.scw-bidtabs-tab'));
check('cards render inside the bar; the grid-hiding class is on <html>; the bar is not sticky (cards class)',
  [!!bar(), bar().classList.contains('scw-ws-v2-sowctx--cards'), document.documentElement.classList.contains('scw-bidtabs-on'),
   !!document.getElementById('scw-bidtabs-css') && /scw-bidtabs-on #view_3507/.test(document.getElementById('scw-bidtabs-css').textContent)],
  [true, true, true, true]);
check('one card per bid in B-number order, then "Not on any bid", "All · mixed", the create-variant tab',
  cards().map(c => c.classList.contains('scw-bidtabs-tab--add') ? txt(c) : txt(c.querySelector('.scw-bidtabs-num'))),
  ['B148', 'B223', 'B477', 'Not on any bid', 'All · mixed', '+ New bidcopy a bid or start blank']);
check('no "Add alternative bid" link anywhere in the strip', /Add alternative bid/i.test(txt(bar())), false);
// No bid open: the tab opens the "how to start" menu — one variant button per bid, then Start blank.
click(P.querySelector('[data-scw-bidtabs-variant-menu]'));
await new Promise(r => setTimeout(r, 5));
const vmenu = () => document.querySelector('.scw-bidtabs-menu');
check('with no bid open, + New bid asks: copy a bid (one variant button per bid) or start blank (the native add-bid link)',
  [!!vmenu(), txt(vmenu().querySelector('.scw-bidtabs-menu-q')), Array.from(vmenu().querySelectorAll('.scw-svb-bid-btn')).map(b => b.getAttribute('data-bid-id')),
   vmenu().querySelector('[data-scw-bidtabs-blank]').getAttribute('href'), /^Start blank/.test(txt(vmenu().querySelector('[data-scw-bidtabs-blank]'))),
   vmenu().querySelectorAll('.scw-bidtabs-menu-open').length],
  [true, 'How do you want to start the new bid?', [B148, B223, B477], '#subcontractor-portal/site-survey-request-details/6a42dee01c276a3e931d89d1/add-bid/', true, 0]);
document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await new Promise(r => setTimeout(r, 5));
check('Esc closes the menu', !!vmenu(), false);
const c148 = cards()[0], c223 = cards()[1], c477 = cards()[2];
check('B148: Base, status tone, "For SOW 1388", item count, total + expiry',
  [txt(c148.querySelector('.scw-bidtabs-kind')), c148.querySelector('.scw-bidtabs-stat').className.split(' ').pop(),
   txt(c148.querySelector('.scw-bidtabs-sow')), /^3 items/.test(txt(c148.querySelector('.scw-bidtabs-counts'))), Array.from(c148.querySelector('.scw-bidtabs-money').children).map(txt).join(' ')],
  ['Base', 'scw-bidtabs-stat--rev', 'For SOW 1388', true, '$493,100.00 expires 10/22/2026']);
check('B223: Variant, Draft tone, amber "No SOW from SCW", the extension ask',
  [txt(c223.querySelector('.scw-bidtabs-kind')), c223.querySelector('.scw-bidtabs-stat').className.split(' ').pop(),
   txt(c223.querySelector('.scw-bidtabs-warn')), txt(c223.querySelector('.scw-bidtabs-ext'))],
  ['Variant', 'scw-bidtabs-stat--draft', 'No SOW from SCW', 'SCW asked to extend to 01/15/2027']);
check('nothing chosen: the panel waits and the detail row asks which bid',
  [P.classList.contains('scw-ws-v2--sow-unchosen'), /Which bid are you working on\?/.test(txt(P.querySelector('.scw-bidtabs-detail--pick')))], [true, true]);
check('the basis SCW chose is never shown on the sub page', /basis/i.test(txt(bar())), false);

// ── pick B223 ──────────────────────────────────────────────────────────────────────────────────
click(c223);
ns.sowFilter.mount('view_3505');
const on = cards().filter(c => c.classList.contains('is-on')).map(c => txt(c.querySelector('.scw-bidtabs-num')));
check('a click works on that bid: its card is the open tab, the panel is released', [on, P.classList.contains('scw-ws-v2--sow-unchosen')], [['B223'], false]);
const det = P.querySelector('.scw-bidtabs-detail');
check('under B223: the no-SOW notice, the PDF link off the formatted cell, Delete bid (variant moved to the tab strip)',
  [/no scope of work from SCW/.test(txt(det.querySelector('.scw-bidtabs-notice'))), det.querySelector('.scw-bidtabs-facts a').getAttribute('href'),
   Array.from(det.querySelectorAll('.scw-bidtabs-acts > *')).map(b => txt(b))],
  [true, 'https://x/b223.pdf', ['Delete bid']]);
const addTab = P.querySelector('.scw-bidtabs-tab--add');
check('with B223 open, the dashed tab still asks (it is not a variant button itself)',
  [addTab.classList.contains('scw-svb-bid-btn'), addTab.hasAttribute('data-scw-bidtabs-variant-menu'), txt(addTab)], [false, true, '+ New bidcopy a bid or start blank']);
click(addTab);
await new Promise(r => setTimeout(r, 5));
check('the menu marks B223 as the open bid and still offers Start blank',
  [Array.from(vmenu().querySelectorAll('.scw-svb-bid-btn')).filter(b => b.querySelector('.scw-bidtabs-menu-open')).map(b => b.getAttribute('data-bid-id')),
   !!vmenu().querySelector('[data-scw-bidtabs-blank]')], [[B223], true]);
document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await new Promise(r => setTimeout(r, 5));
check('every bid card carries its own Preview bid link (none on the synthetic tabs); the detail row has none',
  [cards().map(c => !!c.querySelector('[data-scw-bidtabs-preview]')), !!det.querySelector('[data-scw-bidtabs-preview]')],
  [[true, true, true, false, false, false], false]);
check('a card\'s Preview bid goes to the bid page the grid row links to',
  cards()[1].querySelector('[data-scw-bidtabs-preview]').getAttribute('href'),
  '#subcontractor-portal/site-survey-request-details/6a42dee01c276a3e931d89d1/edit-bid-package/' + B223 + '/');

// Delete asks first; Keep it does nothing; the confirm clicks the row's own delete link.
click(det.querySelector('[data-scw-bidtabs-delete]'));
const dlg = () => document.querySelector('.scw-bidtabs-dlg');
check('Delete bid opens a confirm naming the bid and its items; focus on Keep it',
  [!!dlg(), txt(dlg().querySelector('h3')), /1 item stay on the survey/.test(txt(dlg())), document.activeElement && document.activeElement.hasAttribute('data-scw-bidtabs-keep')],
  [true, 'Delete bid B223?', true, true]);
click(dlg().querySelector('[data-scw-bidtabs-keep]'));
check('Keep it closes and deletes nothing', [!!dlg(), deleted], [false, '']);
click(P.querySelector('[data-scw-bidtabs-delete]'));
click(dlg().querySelector('[data-scw-bidtabs-confirm]'));
check('the confirm clicks the grid row\'s own delete link', [!!dlg(), deleted], [false, B223]);

// ── B148 has no delete link on the grid → no Delete button; notes / no-PDF wording on B477 ──────
click(cards()[0]); ns.sowFilter.mount('view_3505');
check('B148: no Delete (the grid offers none), its SOW means no notice',
  [Array.from(P.querySelectorAll('.scw-bidtabs-acts > *')).map(b => txt(b)), !!P.querySelector('.scw-bidtabs-notice')],
  [[], false]);
click(cards()[2]); ns.sowFilter.mount('view_3505');
check('B477: its notes and "No bid PDF yet" under the tab',
  [/Notes Alternative bid\. SOW 2041\./.test(txt(P.querySelector('.scw-bidtabs-facts'))), /No bid PDF yet/.test(txt(P.querySelector('.scw-bidtabs-facts')))], [true, true]);

// ── the card's Preview link never switches the tab; Enter on a card does ──────────────────────
const before = cards().filter(c => c.classList.contains('is-on')).map(c => txt(c.querySelector('.scw-bidtabs-num')));
const pv = cards()[0].querySelector('[data-scw-bidtabs-preview]');
pv.addEventListener('click', e => e.preventDefault());   // jsdom: no navigation
click(pv); ns.sowFilter.mount('view_3505');
check('clicking B148\'s Preview link leaves the open tab alone', cards().filter(c => c.classList.contains('is-on')).map(c => txt(c.querySelector('.scw-bidtabs-num'))), before);
check('cards are focusable tabs (div role=tab, tabindex 0)', [cards()[0].tagName, cards()[0].getAttribute('role'), cards()[0].getAttribute('tabindex')], ['DIV', 'tab', '0']);
cards()[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
ns.sowFilter.mount('view_3505');
check('Enter on a card picks it', cards().filter(c => c.classList.contains('is-on')).map(c => txt(c.querySelector('.scw-bidtabs-num'))), ['B148']);

// ── All · mixed ────────────────────────────────────────────────────────────────────────────────
click(cards()[4]); ns.sowFilter.mount('view_3505');
check('"All · mixed" is the open tab and the detail says the counts combine',
  [cards()[4].classList.contains('is-on'), /counts and totals combine/.test(txt(P.querySelector('.scw-bidtabs-detail--mixed')))], [true, true]);

console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS');
process.exit(fails ? 1 : 0);
})();
