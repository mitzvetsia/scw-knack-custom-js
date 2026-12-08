// jsdom smoke test: bid-review/change-requests.js — "also remove from the SOW" on a Remove request
// (2026-10-22, ClickUp 86bcdrp7m; hardened 2026-10-29). The Remove modal offers the box only when the
// bid line maps to a SOW line item, with a hint naming what the item keeps (and, for an accessory whose
// parent stays, that it comes back); the flag + the SOW it was ticked for ride the pending item, its
// card, the payload, the HTML and the plain text; on submit (200 or a CORS-opaque 0) the page GETs each
// flagged line item and PUTs its SOW set minus THAT SOW through view_3921 — grouped per SOW, 2 in
// flight, retried on 5xx, a permanent 4xx reported, one toast for all — then fires Knack's own
// knack-cell-update so the mirror cascade runs. The unlink starts before the submit housekeeping and
// survives it throwing.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body id="knack-body scene_1155"></body></html>',
  { url: 'https://scwinstallation.knack.com/installationservices#team-calendar/project-dashboard/69f0d4b567a35332e743cc27/review-bids/69f0d4b567a35332e743cc27' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.sessionStorage = window.sessionStorage;
global.Event = window.Event;
// The module logs every unlink step — keep the run readable, keep the lines for one assertion.
const logs = [];
console.info = (...a) => logs.push(['info', a.join(' ')]);
console.warn = (...a) => logs.push(['warn', a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')]);
// jQuery stub: Deferred + when (the submit returns a promise), document.trigger capture.
const triggers = [];
function Deferred() {
  const cbs = { done: [], fail: [] }; let state = 'pending', val;
  const d = {
    resolve(v) { if (state === 'pending') { state = 'resolved'; val = v; cbs.done.forEach(f => f(v)); } return d; },
    reject(v) { if (state === 'pending') { state = 'rejected'; val = v; cbs.fail.forEach(f => f(v)); } return d; },
    promise() { return { then(ok, ko) { if (ok) (state === 'resolved' ? ok(val) : cbs.done.push(ok)); if (ko) (state === 'rejected' ? ko(val) : cbs.fail.push(ko)); return this; }, done(f) { return this.then(f); }, fail(f) { return this.then(null, f); } }; },
    then(ok, ko) { return d.promise().then(ok, ko); }
  };
  return d;
}
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger(name, args) { triggers.push({ name, args }); return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, length: 0 };
function jq() { return jqObj; }
jq.fn = {}; jq.Deferred = Deferred; jq.when = function () { const d = Deferred(); d.resolve(); return d.promise(); };
jq.extend = Object.assign; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
// SOW line items on the reconcile grid's model (view_3921). li4 is a bracket whose parent is li1.
const SOW_A = 'aaaaaaaaaaaaaaaaaaaaaaaa', SOW_B = 'bbbbbbbbbbbbbbbbbbbbbbbb', SOW_C = 'cccccccccccccccccccccccc';
const SOW_NAMES = { [SOW_A]: '1589', [SOW_B]: '1628', [SOW_C]: '1700' };
const li = (id, label, sows, extra) => Object.assign({ id, field_1950: label, field_1949: 'Vista Dome 4MP', field_2154_raw: sows.map(s => ({ id: s, identifier: SOW_NAMES[s] })) }, extra || {});
const items = {
  li1: li('li1', 'C-001', [SOW_A, SOW_B]), li2: li('li2', 'C-002', [SOW_A]), li3: li('li3', 'C-003', [SOW_A, SOW_B]),
  li4: li('li4', 'MB-001', [SOW_A, SOW_B], { field_1949: 'Wall Mount Bracket', field_2464_raw: [{ id: 'li1', identifier: 'C-001' }] }),
  li5: li('li5', 'C-005', [SOW_A, SOW_B]),
  // "Not on this SOW" rows on 1589's tab: li6 lives on 1628 only, li8 on 1628 + 1700; li7 is on no SOW.
  li6: li('li6', 'C-006', [SOW_B]), li7: li('li7', 'C-007', []), li8: li('li8', 'C-008', [SOW_B, SOW_C]),
};
window.Knack = {
  api_url: 'https://api.knack.com', router: { current_scene_key: 'scene_1155' },
  getUserAttributes() { return { id: 'u1', name: 'Micah', email: 'x@getscw.com' }; }, getUserToken() { return 'tok'; },
  views: { view_3921: { model: { data: { models: Object.values(items).map(a => ({ attributes: a })) } } } }
};
global.Knack = window.Knack;
const reqs = [];
window.SCW = { CONFIG: {}, bidReview: {}, debug() {}, onViewRender() {}, onSceneRender() {},
  knackAjax(o) { reqs.push(o); return {}; },
  knackRecordUrl(v, id) { return 'https://api.knack.com/v1/pages/scene_1155/views/' + v + '/records/' + id; } };
global.SCW = window.SCW;
function load(rel) {
  new Function('window', 'document', '$', 'Knack', 'SCW',
    fs.readFileSync(path.join(__dirname, '../../src/features/' + rel), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
load('bid-review/config.js');
const v1 = window.SCW.bidReview;
const toasts = []; v1.renderToast = (m, t) => toasts.push([t, m]); v1.rerender = () => {};
load('bid-review/change-requests.js');
const cr = v1.changeRequests;
Object.assign(cr._unlink, { gapMs: 0, baseMs: 1, jitterMs: 0, attempts: 3, secondPassMs: 5 });
let refreshes = 0; v1.refresh = () => { refreshes++; };
const notice = () => document.getElementById('scw-bid-cr-unlink-notice');

let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const txt = el => (el ? el.textContent : '').replace(/\s+/g, ' ').trim();
const modal = () => document.getElementById('scw-bid-cr-overlay');
const q = (sel) => modal().querySelector(sel);
const openRemove = (rowId, itemId, label, extra) => cr.openRemove(Object.assign({
  rowId, pkgId: 'pkgA', pkgName: 'SVS', surveyId: 'sr1', sowId: SOW_A, sowName: '1589',
  sowItemId: itemId, displayLabel: label, productName: 'Vista Dome 4MP', cell: { id: rowId, productName: 'Vista Dome 4MP' }
}, extra || {}));
const last = (type, re) => reqs.slice().reverse().find(r => r.type === type && (!re || re.test(r.url)));
const bodies = (type) => reqs.filter(r => r.type === type).map(r => ({ url: r.url.split('/records/')[1], body: r.data ? JSON.parse(r.data) : null }));
const lastToast = () => toasts[toasts.length - 1];

(async () => {
  // ── the Remove modal ─────────────────────────────────────────────────────────────────────────
  openRemove('bid1', 'li1', 'C-001');
  let chk = q('[data-scw-cr-remove-sow]');
  check('a bid line that maps to a SOW line item offers the box, unticked, naming the SOW and what the item keeps',
    [!!chk, chk && chk.checked, txt(q('.scw-bid-cr-modal__sowunlink .scw-bid-cr-modal__checkbox-item')), txt(q('.scw-bid-cr-modal__sowunlink-hint'))],
    [true, false, 'Also remove this item from SOW 1589', 'Happens on this page the moment the change request is submitted — Make is not involved. It stays on SOW 1628.']);
  chk.checked = true;
  q('.scw-bid-cr-modal__textarea').value = 'duplicate of C-004';
  q('.scw-bid-cr-modal__btn--remove').click();
  let pend = cr.getPending().pkgA;
  check('the removal is queued with the flag, the SOW id and name it was ticked for; the toast says the item also leaves the SOW',
    [pend.items.length, pend.items[0].removeFromBid, pend.items[0].removeFromSow, pend.items[0].removeFromSowId, pend.items[0].removeFromSowName, lastToast()[1]],
    [1, true, true, SOW_A, '1589', 'Removal added to change request — the item also leaves SOW 1589 when it is submitted']);
  // Re-opening the pending removal shows its note and its choice.
  openRemove('bid1', 'li1', 'C-001');
  check('re-opening a pending removal prefills the note and the box', [q('.scw-bid-cr-modal__textarea').value, q('[data-scw-cr-remove-sow]').checked], ['duplicate of C-004', true]);
  q('.scw-bid-cr-modal__btn--cancel').click();
  // An item on this SOW only.
  openRemove('bid2', 'li2', 'C-002');
  check('an item on no other SOW: the hint says it will be left unassigned, not deleted',
    txt(q('.scw-bid-cr-modal__sowunlink-hint')), 'Happens on this page the moment the change request is submitted — Make is not involved. It is on no other SOW, so it will be left unassigned (on no scope of work) — it is not deleted.');
  q('[data-scw-cr-remove-sow]').checked = true;
  q('.scw-bid-cr-modal__btn--remove').click();
  // A bid-only line (no SOW line item) has nothing to unlink.
  openRemove('bid9', '', 'E-009');
  check('a bid-only line offers no box', !!q('[data-scw-cr-remove-sow]'), false);
  q('.scw-bid-cr-modal__btn--remove').click();
  pend = cr.getPending().pkgA;
  check('three removals queued; only the two with a SOW line item carry the flag', pend.items.map(i => [i.rowId, !!i.removeFromSow]), [['bid1', true], ['bid2', true], ['bid9', false]]);
  // An accessory whose parent stays on the SOW: the hint says it comes back.
  openRemove('bid4', 'li4', 'MB-001');
  check('an accessory of a parent on this SOW: the hint says accessories follow their parent and how to drop it for good',
    txt(q('.scw-bid-cr-modal__sowunlink-hint')),
    'Happens on this page the moment the change request is submitted — Make is not involved. It stays on SOW 1628. It is an accessory of C-001, which stays on this SOW: accessories follow their parent, so it comes back the next time C-001\'s SOW changes — to drop it for good, remove it under C-001 on the worksheet, or remove C-001 from the SOW too.');
  q('.scw-bid-cr-modal__btn--cancel').click();

  // ── card, payload, HTML, plain text ──────────────────────────────────────────────────────────
  const card = cr.buildSummaryCard(pend.items[0], 'pkgA', 'SVS');
  check('the pending card says the item also leaves the SOW', txt(card.querySelector('.scw-bid-cr-card__row--sow')), 'Also leaves SOW 1589 when submitted');
  const card9 = cr.buildSummaryCard(pend.items[2], 'pkgA', 'SVS');
  check('a plain removal card has no such line', !!card9.querySelector('.scw-bid-cr-card__row--sow'), false);
  check('the plan groups the flagged removals by their SOW', cr.planSowUnlinks(pend).groups.map(g => [g.sowId, g.sowName, g.items.map(i => i.sowItemId)]), [[SOW_A, '1589', ['li1', 'li2']]]);

  // ── submit: webhook first, then the SOW unlinks through a 2-wide queue ───────────────────────
  reqs.length = 0; toasts.length = 0; triggers.length = 0; logs.length = 0;
  cr.submitForPackage('pkgA', { silent: true });
  check('one webhook POST, every removal in it, the flag riding each item', [reqs.length, reqs[0].type, JSON.parse(reqs[0].data).items.map(i => [i.action, i.removeFromSow])],
    [1, 'POST', [['remove', true], ['remove', true], ['remove', false]]]);
  const payloadHtml = JSON.parse(reqs[0].data).html, payloadText = JSON.parse(reqs[0].data).plainText;
  check('the HTML and the plain text name the SOW half of the two flagged removals', [(payloadHtml.match(/Also removed from SOW 1589 when this request was submitted/g) || []).length, (payloadText.match(/Also removed from SOW 1589 when this request was submitted/g) || []).length], [2, 2]);
  reqs[0].success({ success: true });
  await sleep(10);
  check('after the webhook accepts: the pending package is gone and the two SOW line items are read back (2 in flight)',
    [!!cr.getPending().pkgA, reqs.length, bodies('GET').map(b => b.url)], [false, 3, ['li1', 'li2']]);
  check('the batch is logged', logs.some(l => /remove from SOW aaaaaaaaaaaaaaaaaaaaaaaa: 2 item\(s\) through view_3921/.test(l[1])), true);
  // Authoritative reads answer; the PUTs follow with this SOW removed.
  reqs[1].success(items.li1); reqs[2].success(items.li2);
  await sleep(10);
  check('one PUT per item with the SOW set minus this SOW (the lone-SOW item goes to none)',
    bodies('PUT').map(b => [b.url, b.body.field_2154]), [['li1', [SOW_B]], ['li2', []]]);
  const put1 = last('PUT', /li1/), put2 = last('PUT', /li2/);
  put1.success(Object.assign({}, items.li1, { field_2154_raw: [{ id: SOW_B, identifier: '1628' }] }));
  put2.success(Object.assign({}, items.li2, { field_2154_raw: [] }));
  await sleep(10);
  check('each landed PUT fires Knack\'s own cell-update for view_3921 (the mirror cascade\'s trigger) with the field key',
    triggers.filter(t => t.name === 'knack-cell-update.view_3921').map(t => [t.args[0].key, t.args[1].id, t.args[2]]), [['view_3921', 'li1', 'field_2154'], ['view_3921', 'li2', 'field_2154']]);
  check('the toast reports the SOW half', lastToast(), ['success', 'Removed 2 items from SOW 1589.']);

  // ── failure path + CORS-opaque webhook ───────────────────────────────────────────────────────
  openRemove('bid3', 'li3', 'C-003');
  q('[data-scw-cr-remove-sow]').checked = true;
  q('.scw-bid-cr-modal__btn--remove').click();
  reqs.length = 0; toasts.length = 0; triggers.length = 0;
  cr.submitForPackage('pkgA', { silent: true });
  reqs[0].error({ status: 0 });            // Make reached, response CORS-opaque — still a send
  await sleep(10);
  check('a status-0 webhook response still counts as sent and starts the unlink', [!!cr.getPending().pkgA, reqs.length, reqs[1].type], [false, 2, 'GET']);
  reqs[1].success(items.li3);
  await sleep(10);
  check('the PUT goes out', bodies('PUT').map(b => [b.url, b.body.field_2154]), [['li3', [SOW_B]]]);
  last('PUT').error({ status: 500 });      // transient → retried
  await sleep(10);
  check('a 500 is retried', bodies('PUT').length, 2);
  last('PUT').error({ status: 403 });      // permanent → reported
  await sleep(10);
  check('a permanent 4xx is not retried; no cascade event; the toast names the item, the status and the SOW, and asks for the worksheet',
    [bodies('PUT').length, triggers.filter(t => t.name === 'knack-cell-update.view_3921').length, lastToast()],
    [2, 0, ['error', 'Could not remove C-003 (HTTP 403) from SOW 1589 — take them off on the worksheet.']]);
  // The toast is gone in seconds; the notice stays, says why, and can re-send.
  check('a failure also leaves a notice that stays: the count, the item and its SOW, the reason in plain words, three buttons (primary last)',
    [!!notice(), txt(notice().querySelector('.scw-cr-un__head')), txt(notice().querySelector('.scw-cr-un__item')), txt(notice().querySelector('.scw-cr-un__why')),
     Array.from(notice().querySelectorAll('.scw-cr-un__btn')).map(b => b.textContent)],
    [true, '1 item was NOT removed from the SOW', 'C-003 · SOW 1589',
     'Knack refused the write (HTTP 403): this login or this page is not allowed to change the item, or the session has expired.', ['Close', 'Copy details', 'Try again']]);
  check('the last run is kept for the console', [cr.lastUnlinkReport().groups[0].results[0].status, cr.lastUnlinkReport().groups[0].results[0].step], [403, 'write']);
  reqs.length = 0; toasts.length = 0; refreshes = 0;
  notice().querySelector('[data-scw-cr-un="retry"]').click();
  await sleep(10);
  check('Try again re-reads only the failed item; the button says so and is off meanwhile',
    [bodies('GET').map(b => b.url), notice().querySelector('[data-scw-cr-un="retry"]').disabled, notice().querySelector('[data-scw-cr-un="retry"]').textContent], [['li3'], true, 'Trying again…']);
  last('GET', /li3/).success(items.li3);
  await sleep(10);
  last('PUT', /li3/).success(Object.assign({}, items.li3, { field_2154_raw: [{ id: SOW_B, identifier: '1628' }] }));
  await sleep(10);
  check('the retry lands: the notice comes down, the toast reports the removal, the grids are re-read once',
    [!!notice(), lastToast(), refreshes], [false, ['success', 'Removed 1 item from SOW 1589.'], 1]);

  // ── one package, removals ticked on two SOW tabs: each unlink goes to ITS SOW ─────────────────
  // (the pending package is keyed by the bid alone; before 2026-10-29 every flagged removal went to
  // the SOW the package was first opened from)
  openRemove('bid1', 'li1', 'C-001');                                   // ticked on 1589's tab
  q('[data-scw-cr-remove-sow]').checked = true; q('.scw-bid-cr-modal__btn--remove').click();
  openRemove('bid5', 'li5', 'C-005', { sowId: SOW_B, sowName: '1628' }); // ticked on 1628's tab
  check('the box names the SOW of the tab the user is on', txt(q('.scw-bid-cr-modal__sowunlink .scw-bid-cr-modal__checkbox-item')), 'Also remove this item from SOW 1628');
  q('[data-scw-cr-remove-sow]').checked = true; q('.scw-bid-cr-modal__btn--remove').click();
  pend = cr.getPending().pkgA;
  check('the package still carries the SOW it was opened from; the items carry their own', [pend.sowId, pend.items.map(i => [i.sowItemId, i.removeFromSowId])], [SOW_A, [['li1', SOW_A], ['li5', SOW_B]]]);
  check('the second item\'s card names ITS SOW', txt(cr.buildSummaryCard(pend.items[1], 'pkgA', 'SVS').querySelector('.scw-bid-cr-card__row--sow')), 'Also leaves SOW 1628 when submitted');
  check('two groups, in order', cr.planSowUnlinks(pend).groups.map(g => [g.sowName, g.items.map(i => i.sowItemId)]), [['1589', ['li1']], ['1628', ['li5']]]);
  reqs.length = 0; toasts.length = 0; triggers.length = 0;
  cr.submitForPackage('pkgA', { silent: true });
  reqs[0].success({ success: true });
  await sleep(10);
  check('group 1 runs first: only its item is read', bodies('GET').map(b => b.url), ['li1']);
  reqs[1].success(items.li1);
  await sleep(10);
  last('PUT', /li1/).success(Object.assign({}, items.li1, { field_2154_raw: [{ id: SOW_B, identifier: '1628' }] }));
  await sleep(10);
  check('then group 2: its item is read and unlinked from the OTHER SOW', [bodies('GET').map(b => b.url), bodies('PUT').map(b => [b.url, b.body.field_2154])], [['li1', 'li5'], [['li1', [SOW_B]]]]);
  last('GET', /li5/).success(items.li5);
  await sleep(10);
  check('the second PUT takes 1628 off and keeps 1589', bodies('PUT').map(b => [b.url, b.body.field_2154]), [['li1', [SOW_B]], ['li5', [SOW_A]]]);
  last('PUT', /li5/).success(Object.assign({}, items.li5, { field_2154_raw: [{ id: SOW_A, identifier: '1589' }] }));
  await sleep(10);
  check('ONE toast for both groups, naming each SOW', lastToast(), ['success', 'Removed 1 item from SOW 1589 and 1 item from SOW 1628.']);

  // ── an item flagged before the per-item stamp existed falls back to the package's SOW ─────────
  cr.addSilent('pkgA', 'SVS', SOW_A, '1589', { rowId: 'bid2', bidRecordId: 'bid2', sowItemId: 'li2', displayLabel: 'C-002', productName: 'Vista Dome 4MP', removeFromBid: true, removeFromSow: true, removeFromSowName: '1589', current: {}, requested: {}, changeNotes: '' }, 'sr1');
  check('no removeFromSowId → the package\'s SOW', cr.planSowUnlinks(cr.getPending().pkgA).groups.map(g => [g.sowId, g.items.map(i => i.sowItemId)]), [[SOW_A, ['li2']]]);
  cr.dismissPendingItem('pkgA', 'bid2');

  // ── no SOW anywhere: nothing is written and the toast says so ────────────────────────────────
  cr.addSilent('pkgZ', 'SVS', '', '', { rowId: 'bidz', bidRecordId: 'bidz', sowItemId: 'li2', displayLabel: 'C-002', productName: 'Vista Dome 4MP', removeFromBid: true, removeFromSow: true, current: {}, requested: {}, changeNotes: '' }, 'sr1');
  check('the plan lists the removal under "no SOW"', [cr.planSowUnlinks(cr.getPending().pkgZ).groups.length, cr.planSowUnlinks(cr.getPending().pkgZ).noSow.map(i => i.sowItemId)], [0, ['li2']]);
  reqs.length = 0; toasts.length = 0; logs.length = 0;
  cr.submitForPackage('pkgZ', { silent: true });
  reqs[0].success({ success: true });
  await sleep(10);
  check('no GET / PUT; an error toast names the problem; a console warning lists the item',
    [reqs.length, lastToast(), logs.some(l => l[0] === 'warn' && /1 flagged removal\(s\) name no SOW/.test(l[1]))],
    [1, ['error', 'Could not remove 1 item from the SOW — the request names no SOW; take them off on the worksheet.'], true]);

  // ── the unlink survives the submit housekeeping throwing ─────────────────────────────────────
  openRemove('bid3', 'li3', 'C-003');
  q('[data-scw-cr-remove-sow]').checked = true; q('.scw-bid-cr-modal__btn--remove').click();
  const errs = []; const origErr = console.error; console.error = (...a) => errs.push(a[0]);
  v1.rerender = () => { throw new Error('boom'); };
  reqs.length = 0; toasts.length = 0;
  cr.submitForPackage('pkgA', { silent: true });
  reqs[0].success({ success: true });
  await sleep(10);
  v1.rerender = () => {}; console.error = origErr;
  check('rerender throwing after the webhook: the package is still cleared, the error is logged, and the unlink still starts',
    [!!cr.getPending().pkgA, errs, bodies('GET').map(b => b.url)], [false, ['[BidReview CR] rerender after submit failed'], ['li3']]);
  reqs[1].success(items.li3);
  await sleep(10);
  last('PUT', /li3/).success(Object.assign({}, items.li3, { field_2154_raw: [{ id: SOW_B, identifier: '1628' }] }));
  await sleep(10);
  check('… and completes', lastToast(), ['success', 'Removed 1 item from SOW 1589.']);

  // ── an accessory whose parent stays on the SOW: unlinked, but flagged in the toast ───────────
  openRemove('bid4', 'li4', 'MB-001');
  q('[data-scw-cr-remove-sow]').checked = true; q('.scw-bid-cr-modal__btn--remove').click();
  reqs.length = 0; toasts.length = 0; logs.length = 0;
  cr.submitForPackage('pkgA', { silent: true });
  reqs[0].success({ success: true });
  await sleep(10);
  reqs[1].success(items.li4);
  await sleep(10);
  check('the bracket is still unlinked', bodies('PUT').map(b => [b.url, b.body.field_2154]), [['li4', [SOW_B]]]);
  last('PUT', /li4/).success(Object.assign({}, items.li4, { field_2154_raw: [{ id: SOW_B, identifier: '1628' }] }));
  await sleep(10);
  check('the toast says it follows its parent and where to drop it for good; the console warns too',
    [lastToast(), logs.some(l => l[0] === 'warn' && /MB-001 is an accessory of C-001, which stays on SOW/.test(l[1]))],
    [['success', 'Removed 1 item from SOW 1589. MB-001 is an accessory of C-001 (still on SOW 1589) and comes back the next time its SOW changes — remove it under C-001 on the worksheet to drop it for good.'], true]);
  // The parent in the same batch: the cascade carries the bracket — no warning.
  const res2 = await (async () => {
    const p = cr.removeItemsFromSow([{ sowItemId: 'li1', displayLabel: 'C-001' }, { sowItemId: 'li4', displayLabel: 'MB-001' }], SOW_A);
    await sleep(5); last('GET', /li1/).success(items.li1); last('GET', /li4/).success(items.li4);
    await sleep(5); last('PUT', /li1/).success(Object.assign({}, items.li1, { field_2154_raw: [{ id: SOW_B }] })); last('PUT', /li4/).success(Object.assign({}, items.li4, { field_2154_raw: [{ id: SOW_B }] }));
    return p;
  })();
  check('parent + accessory in one batch: neither result is flagged', res2.map(r => [r.itemId, r.ok, r.followsParent]), [['li1', true, ''], ['li4', true, '']]);

  // ── an item already off the SOW is a no-op ───────────────────────────────────────────────────
  reqs.length = 0; toasts.length = 0;
  const res = await (async () => { const p = cr.removeItemsFromSow([{ sowItemId: 'li1', displayLabel: 'C-001' }], SOW_A); await sleep(5); last('GET').success(Object.assign({}, items.li1, { field_2154_raw: [{ id: SOW_B }] })); return p; })();
  check('an item that no longer carries the SOW is left alone (GET only, no PUT)', [res.map(r => [r.ok, r.noop]), bodies('PUT').length], [[[true, true]], 0]);

  // ── a "Not on this SOW" row: the box aims at the SOW(s) the item IS on (2026-11-05) ──────────
  // (SOW 1580's tab, the switch and its cameras on 1145 only: the box offered 1580, the write was
  // "already off 1580", nothing left the SOW)
  for (const k of Object.keys(cr.getPending())) { cr.getPending()[k].items.slice().forEach(i => cr.dismissPendingItem(k, i.rowId)); }
  openRemove('bid6', 'li6', 'C-006');                                   // on 1628 only, opened on 1589's tab
  check('the box names the SOW the item is on, not the tab\'s; the hint says so and that it will be left unassigned',
    [txt(q('.scw-bid-cr-modal__sowunlink .scw-bid-cr-modal__checkbox-item')), txt(q('.scw-bid-cr-modal__sowunlink-hint'))],
    ['Also remove this item from SOW 1628', 'Happens on this page the moment the change request is submitted — Make is not involved. This item is not on SOW 1589; it is on SOW 1628. It leaves that SOW and will be left unassigned (on no scope of work) — it is not deleted.']);
  q('[data-scw-cr-remove-sow]').checked = true; q('.scw-bid-cr-modal__btn--remove').click();
  check('the queued removal carries 1628 as its target; the toast and the card name it',
    [lastToast()[1], (p => [p.removeFromSowId, p.removeFromSowName, p.removeFromSowIds, p.removeFromSowNames])(cr.getPending().pkgA.items[0]),
     txt(cr.buildSummaryCard(cr.getPending().pkgA.items[0], 'pkgA', 'SVS').querySelector('.scw-bid-cr-card__row--sow'))],
    ['Removal added to change request — the item also leaves SOW 1628 when it is submitted', [SOW_B, '1628', [SOW_B], ['1628']], 'Also leaves SOW 1628 when submitted']);
  openRemove('bid7', 'li7', 'C-007');                                   // on no SOW at all
  check('an item on no SOW offers no box (nothing to unlink)', !!q('[data-scw-cr-remove-sow]'), false);
  q('.scw-bid-cr-modal__btn--cancel').click();
  openRemove('bid8', 'li8', 'C-008');                                   // on 1628 + 1700
  check('an item on two other SOWs: the box names both', txt(q('.scw-bid-cr-modal__sowunlink .scw-bid-cr-modal__checkbox-item')), 'Also remove this item from SOWs 1628, 1700');
  q('[data-scw-cr-remove-sow]').checked = true; q('.scw-bid-cr-modal__btn--remove').click();
  check('the plan: one group per SOW the items leave — 1628 (both), 1700 (C-008)',
    cr.planSowUnlinks(cr.getPending().pkgA).groups.map(g => [g.sowName, g.items.map(i => i.sowItemId)]), [['1628', ['li6', 'li8']], ['1700', ['li8']]]);
  check('the exported helper: on this SOW → the grid\'s; not on it → its own; on none → null',
    [cr.unlinkTarget('li1', SOW_A, '1589'), cr.unlinkTarget('li6', SOW_A, '1589'), cr.unlinkTarget('li7', SOW_A, '1589'), cr.unlinkTarget('nope', SOW_A, '1589')],
    [{ ids: [SOW_A], names: ['1589'], onThis: true }, { ids: [SOW_B], names: ['1628'], onThis: false }, null, { ids: [SOW_A], names: ['1589'], onThis: true }]);
  reqs.length = 0; toasts.length = 0; triggers.length = 0;
  cr.submitForPackage('pkgA', { silent: true });
  reqs[0].success({ success: true });
  await sleep(10);
  last('GET', /li6/).success(items.li6); last('GET', /li8/).success(items.li8);
  await sleep(10);
  check('group 1628: C-006 goes to no SOW, C-008 keeps 1700', bodies('PUT').map(b => [b.url, b.body.field_2154]), [['li6', []], ['li8', [SOW_C]]]);
  last('PUT', /li6/).success(Object.assign({}, items.li6, { field_2154_raw: [] }));
  last('PUT', /li8/).success(Object.assign({}, items.li8, { field_2154_raw: [{ id: SOW_C, identifier: '1700' }] }));
  await sleep(10);
  last('GET', /li8/).success(Object.assign({}, items.li8, { field_2154_raw: [{ id: SOW_C, identifier: '1700' }] }));
  await sleep(10);
  check('group 1700: C-008 is read again and goes to no SOW', bodies('PUT').map(b => [b.url, b.body.field_2154]), [['li6', []], ['li8', [SOW_C]], ['li8', []]]);
  last('PUT', /li8/).success(Object.assign({}, items.li8, { field_2154_raw: [] }));
  await sleep(10);
  check('one toast names both SOWs', lastToast(), ['success', 'Removed 2 items from SOW 1628 and 1 item from SOW 1700.']);

  // ── the view-scoped GET reply comes wrapped as { record: {…} } (SOW 1273, 2026-11-05) ────────
  // (read off the wrapper, the SOW list was empty → "already off — nothing to write" → the item
  // stayed on the SOW; the toast said "was already off SOW 1273")
  openRemove('bid3', 'li3', 'C-003');
  q('[data-scw-cr-remove-sow]').checked = true; q('.scw-bid-cr-modal__btn--remove').click();
  reqs.length = 0; toasts.length = 0; triggers.length = 0; logs.length = 0;
  cr.submitForPackage('pkgA', { silent: true });
  reqs[0].success({ success: true });
  await sleep(10);
  last('GET', /li3/).success({ record: items.li3 });
  await sleep(10);
  check('a wrapped GET reply is unwrapped: the PUT goes out with this SOW removed', bodies('PUT').map(b => [b.url, b.body.field_2154]), [['li3', [SOW_B]]]);
  last('PUT', /li3/).success({ record: Object.assign({}, items.li3, { field_2154_raw: [{ id: SOW_B, identifier: '1628' }] }) });
  await sleep(10);
  check('a wrapped PUT reply feeds the cell-update with the record', triggers.filter(t => t.name === 'knack-cell-update.view_3921').map(t => [t.args[1].id, t.args[1].field_2154_raw.map(r => r.id)]), [['li3', [SOW_B]]]);
  check('… and the toast reports the removal', lastToast(), ['success', 'Removed 1 item from SOW 1589.']);
  // A reply that carries no SOW field at all is never "already off": the write is made from the SOW list
  // the page has loaded (what the tray's "+ Add to this SOW" writes from); with neither, it is reported.
  openRemove('bid5', 'li5', 'C-005');
  q('[data-scw-cr-remove-sow]').checked = true; q('.scw-bid-cr-modal__btn--remove').click();
  reqs.length = 0; toasts.length = 0; logs.length = 0;
  cr.submitForPackage('pkgA', { silent: true });
  reqs[0].success({ success: true });
  await sleep(10);
  last('GET', /li5/).success({ id: 'li5', field_1950: 'C-005' });
  await sleep(10);
  check('a reply without the SOW field: the PUT is made from the loaded grid\'s list; a console warning names the field and the view',
    [bodies('PUT').map(b => [b.url, b.body.field_2154]), logs.some(l => l[0] === 'warn' && /C-005 — the read-back carries no field_2154 \(is it a column on view_3921\?\) — writing from the SOW list this page has loaded/.test(l[1]))],
    [[['li5', [SOW_B]]], true]);
  last('PUT', /li5/).success({ record: { id: 'li5' } });     // a reply that cannot confirm it
  await sleep(10);
  check('… a reply that carries no SOW field cannot contradict the write: reported as removed, flagged unverified',
    [lastToast(), cr.lastUnlinkReport().groups[0].results[0].verified, cr.lastUnlinkReport().groups[0].results[0].source], [['success', 'Removed 1 item from SOW 1589.'], false, 'grid']);
  // Not loaded on the page either: nothing to write from.
  reqs.length = 0; toasts.length = 0; logs.length = 0;
  let resU = await (async () => { const p = cr.removeItemsFromSow([{ sowItemId: 'ghost', displayLabel: 'G-001' }], SOW_A); await sleep(5); last('GET').success({ id: 'ghost' }); return p; })();
  check('no SOW field in the reply and the item not loaded: no PUT, reported as unreadable',
    [bodies('PUT').length, resU.map(r => [r.ok, r.unreadable, r.step])], [0, [[false, true, 'read']]]);

  // ── a reply with only the formatted cell (no _raw): the ids are read off the connection spans ──
  // (read as "no SOWs", that reply ended "already off — nothing to write")
  reqs.length = 0;
  let resF = await (async () => {
    const p = cr.removeItemsFromSow([{ sowItemId: 'li2', displayLabel: 'C-002' }], SOW_A);
    await sleep(5); last('GET').success({ id: 'li2', field_2154: '<span class="' + SOW_A + '" data-kn="connection-value">1589</span>' });
    await sleep(5); last('PUT').success({ record: { id: 'li2', field_2154: '', field_2154_raw: [] } });
    return p;
  })();
  check('formatted-only reply: the SOW is found and written off', [bodies('PUT').map(b => [b.url, b.body.field_2154]), resF.map(r => [r.ok, !!r.noop, r.verified])], [[['li2', []]], [[true, false, true]]]);

  // ── the read-back is refused: the write is made from the loaded grid's list ───────────────────
  reqs.length = 0; logs.length = 0;
  let resG = await (async () => {
    const p = cr.removeItemsFromSow([{ sowItemId: 'li1', displayLabel: 'C-001' }], SOW_A);
    await sleep(5); last('GET').error({ status: 404 });
    await sleep(5); last('PUT').success(Object.assign({}, items.li1, { field_2154_raw: [{ id: SOW_B }] }));
    return p;
  })();
  check('a refused read is not the end: one GET, the PUT from the grid\'s list, ok',
    [bodies('GET').length, bodies('PUT').map(b => [b.url, b.body.field_2154]), resG.map(r => [r.ok, r.source])], [1, [['li1', [SOW_B]]], [[true, 'grid']]]);

  // ── a 200 that changed nothing is NOT a removal ───────────────────────────────────────────────
  openRemove('bid3', 'li3', 'C-003');
  q('[data-scw-cr-remove-sow]').checked = true; q('.scw-bid-cr-modal__btn--remove').click();
  reqs.length = 0; toasts.length = 0; triggers.length = 0;
  cr.submitForPackage('pkgA', { silent: true });
  reqs[0].success({ success: true });
  await sleep(10);
  last('GET', /li3/).success(items.li3);
  await sleep(10);
  last('PUT', /li3/).success({ record: items.li3 });         // Knack answers 200, the record still lists 1589
  await sleep(10);
  check('the reply still lists the SOW: reported as not applied, no cascade event, the notice says what to check',
    [lastToast(), triggers.filter(t => t.name === 'knack-cell-update.view_3921').length, txt(notice().querySelector('.scw-cr-un__why'))],
    [['error', 'Could not remove C-003 (Knack answered the write but the item is still on the SOW) from SOW 1589 — take them off on the worksheet.'], 0,
     'Knack answered the write but the item is still on the SOW. The SOW column may not be editable on this page’s line-item grid.']);
  notice().querySelector('[data-scw-cr-un="close"]').click();
  check('Close takes the notice down', !!notice(), false);

  // ── Knack's own words reach the notice ────────────────────────────────────────────────────────
  openRemove('bid3', 'li3', 'C-003');
  q('[data-scw-cr-remove-sow]').checked = true; q('.scw-bid-cr-modal__btn--remove').click();
  reqs.length = 0; toasts.length = 0;
  cr.submitForPackage('pkgA', { silent: true });
  reqs[0].success({ success: true });
  await sleep(10);
  last('GET', /li3/).success(items.li3);
  await sleep(10);
  last('PUT', /li3/).error({ status: 400, responseText: JSON.stringify({ errors: [{ field: 'field_2240', message: 'LABEL_drop prefix is required.' }] }) });
  await sleep(10);
  check('a 400 with Knack\'s message: the notice quotes it',
    txt(notice().querySelector('.scw-cr-un__why')), 'Knack refused the write (HTTP 400). Knack says: “LABEL_drop prefix is required.”');
  notice().querySelector('[data-scw-cr-un="close"]').click();

  // ── busy (429) through every retry: one more pass later, which lands ──────────────────────────
  openRemove('bid3', 'li3', 'C-003');
  q('[data-scw-cr-remove-sow]').checked = true; q('.scw-bid-cr-modal__btn--remove').click();
  reqs.length = 0; toasts.length = 0; logs.length = 0;
  cr.submitForPackage('pkgA', { silent: true });
  reqs[0].success({ success: true });
  await sleep(10);
  last('GET', /li3/).success(items.li3);
  await sleep(10);
  for (let k = 0; k < 3; k++) { last('PUT', /li3/).error({ status: 429 }); await sleep(12); }
  check('three 429s use up the retries; a second pass is announced and re-reads the item',
    [bodies('PUT').length, logs.some(l => /1 item\(s\) hit a busy or dropped request — one more pass/.test(l[1])), bodies('GET').length], [3, true, 2]);
  last('GET', /li3/).success(items.li3);
  await sleep(10);
  last('PUT', /li3/).success(Object.assign({}, items.li3, { field_2154_raw: [{ id: SOW_B, identifier: '1628' }] }));
  await sleep(10);
  check('the second pass lands: a success toast, no notice, the result marked as a second pass',
    [lastToast(), !!notice(), cr.lastUnlinkReport().groups[0].results[0].secondPass], [['success', 'Removed 1 item from SOW 1589.'], false, true]);

  console.log(fails ? 'RESULT: ' + fails + ' failed' : 'RESULT: all passed');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
