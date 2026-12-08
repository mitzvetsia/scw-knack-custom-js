// jsdom test: the SOW delete window and a PENDING survey request linked to the SOW
// (sow-delete-confirm.js, 2026-12-08). Deleting a SOW empties the request's REL_scope of work
// (field_2329), and Mark Ready then sends nothing (LATC 68715772796). The window reads the
// request off the proposal-preview grid (view_4141 on scene_1096, by that page's address),
// names it, and moves it to another SOW on the project before the delete.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const A = 'a'.repeat(24), B = 'b'.repeat(24), C = 'c'.repeat(24), R1 = '1'.repeat(24), R2 = '2'.repeat(24);
const row = (id, sw) => '<tr id="' + id + '"><td class="field_2122">68715772796-SW' + sw + '</td><td><a class="kn-link-delete" href="#">x</a></td></tr>';
const dom = new JSDOM('<!doctype html><html><body>' +
  '<div class="kn-view" id="view_3325"><table><tbody>' + row(A, '2228') + row(B, '2222') + row(C, '2230CO') + '</tbody></table></div>' +
  '</body></html>', { url: 'https://x.knack.com/app#projects/project-dashboard/p/build-sow/p' });
const { window } = dom;
const document = window.document;
global.window = window; global.document = document;

const deleted = [];
document.getElementById('view_3325').addEventListener('click', (e) => {
  const a = e.target.closest('a.kn-link-delete');
  if (a) deleted.push(a.closest('tr').id);
});

const model = (rows) => ({ model: { data: { models: rows.map((a) => ({ id: a.id, attributes: a })) } } });
window.Knack = {
  api_url: 'https://api.knack.com',
  views: {
    view_3325: model([
      { id: A, field_2122: '68715772796-SW2228', field_2126: 'LATC - 5th Floor', field_2706: 'Yes', field_2737: 0 },
      { id: B, field_2122: '68715772796-SW2222', field_2126: 'LATC - Equipment', field_2737: 0 },
      { id: C, field_2122: '68715772796-SW2230CO', field_2126: 'CO #1', field_2737: 0 }
    ])
  }
};
global.Knack = window.Knack;

// The network: GETs answer from `reads` (a function or a value), PUTs from `puts` (a queue).
const calls = [];
let reads = null, puts = [];
window.SCW = {
  knackAjax(opts) {
    calls.push({ type: opts.type, url: opts.url, data: opts.data });
    const answer = opts.type === 'GET' ? (typeof reads === 'function' ? reads(opts) : reads) : puts.shift();
    if (answer === 'hold') return;                         // never answers (loading state)
    setTimeout(() => {
      if (answer && answer.status) opts.error({ status: answer.status });
      else opts.success(answer);
    }, 0);
  },
  knackRecordUrl: (v, id) => 'https://api.knack.com/v1/pages/scene_1096/views/' + v + '/records/' + id
};
global.SCW = window.SCW;

new Function('window', 'document', 'Knack', 'SCW',
  fs.readFileSync(path.join(__dirname, '../../src/features/sow-delete-confirm.js'), 'utf8'))(window, document, window.Knack, window.SCW);
const M = window.SCW.sowDeleteConfirm;
M.CONFIG.armMs = 20;

let fails = 0;
function ok(cond, msg) { if (cond) console.log('ok - ' + msg); else { fails++; console.log('FAIL - ' + msg); } }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const linkOf = (id) => document.querySelector('#view_3325 tr[id="' + id + '"] a.kn-link-delete');
const dialog = () => document.querySelector('.scw-sdc-overlay');
const txt = () => (dialog() ? dialog().textContent.replace(/\s+/g, ' ') : '');
const delBtn = () => dialog().querySelector('[data-scw-sdc-delete]');
const keepBtn = () => dialog().querySelector('[data-scw-sdc-keep]');
const sel = () => dialog().querySelector('[data-scw-sdc-move]');
const tick = () => { const a = dialog().querySelector('[data-scw-sdc-ack]'); a.checked = true; a.dispatchEvent(new window.Event('change', { bubbles: true })); };
const pending = (id, sow) => ({ id, field_2992: 'PENDING', field_1195: '12/08/2026', field_2330_raw: [{ id: 'u', identifier: 'Andrew Langdon' }],
  field_2329_raw: [{ id: sow, identifier: 'x' }] });
const reset = () => { calls.length = 0; puts = []; };

(async () => {
  // ── loading: the delete waits for the read ──
  reads = 'hold';
  click(linkOf(A));
  await wait(40);
  ok(/Checking for a pending survey request/.test(txt()) && delBtn().disabled, 'while the request read is out, the window says so and the delete stays off');
  ok(/\/v1\/scenes\/scene_1096\/views\/view_4141\/records\?/.test(calls[0].url) && calls[0].url.indexOf('proposal_id=' + A) > 0,
    'the read is the proposal-preview grid, by that page\'s address with the SOW as its record');
  click(keepBtn()); reset();

  // ── one pending request: named, moved, then deleted ──
  reads = { records: [pending(R1, A)] };
  click(linkOf(A));
  await wait(40);
  ok(/A pending survey request is linked to SOW 2228 \(requested 12\/08\/2026 by Andrew Langdon\)/.test(txt()) &&
     /Mark Ready will no longer send it/.test(txt()), 'the request is named, with why it matters');
  const opts = Array.from(sel().options).map((o) => o.textContent);
  ok(sel().value === B && opts.length === 2 && /SOW 2222 · LATC - Equipment/.test(opts[0]) && /Leave it unlinked/.test(opts[1]),
    'the move list offers the project\'s other SOWs (no change order) and "leave it unlinked"; the first SOW is chosen');
  ok(delBtn().disabled && /Move the request & delete SOW 2228/.test(delBtn().textContent), 'it needs the tick; the button says it moves the request');
  tick();
  puts = [{ record: { id: R1, field_2329_raw: [{ id: B, identifier: '2222' }] } }];
  click(delBtn());
  await wait(40);
  const put = calls.find((c) => c.type === 'PUT');
  ok(put && put.url === 'https://api.knack.com/v1/pages/scene_1096/views/view_4141/records/' + R1 && JSON.parse(put.data).field_2329[0] === B,
    'the request is moved by a PUT of REL_scope of work through view_4141');
  ok(deleted.length === 1 && deleted[0] === A && !dialog(), '… and only then is the SOW deleted');
  reset();

  // ── leave it unlinked: no PUT ──
  reads = { records: [pending(R1, A)] };
  click(linkOf(A));
  await wait(40);
  sel().value = ''; sel().dispatchEvent(new window.Event('change', { bubbles: true }));
  tick();
  ok(/^Yes, delete SOW 2228$/.test(delBtn().textContent), '"leave it unlinked" turns the button back to a plain delete');
  click(delBtn());
  await wait(20);
  ok(!calls.some((c) => c.type === 'PUT') && deleted.length === 2, 'leaving it unlinked deletes without moving anything');
  reset();

  // ── the move is refused: nothing is deleted ──
  reads = { records: [pending(R1, A)] };
  click(linkOf(A));
  await wait(40);
  tick();
  puts = [{ status: 403 }];
  click(delBtn());
  await wait(40);
  ok(deleted.length === 2 && !!dialog() && /Could not move the survey request.*HTTP 403.*Nothing was deleted/.test(txt()),
    'a refused move deletes nothing and says why');
  ok(delBtn().disabled === false, 'the user can try again');

  // ── a 200 that did not apply counts as a failure ──
  puts = [{ record: { id: R1, field_2329_raw: [] } }];
  click(delBtn());
  await wait(40);
  ok(deleted.length === 2 && /Knack did not apply the change/.test(txt()), 'a reply that does not name the new SOW is not counted as moved');

  // ── a busy reply is retried ──
  puts = [{ status: 429 }, { record: { id: R1, field_2329_raw: [{ id: B }] } }];
  click(delBtn());
  await wait(900);
  ok(calls.filter((c) => c.type === 'PUT').length === 4 && deleted.length === 3 && deleted[2] === A, 'a 429 is retried, then the SOW is deleted');
  reset();

  // ── two requests: both moved ──
  reads = { records: [pending(R1, A), pending(R2, A)] };
  click(linkOf(A));
  await wait(40);
  ok(/2 pending survey requests are linked to SOW 2228/.test(txt()), 'several requests are counted and listed');
  tick();
  puts = [{ record: { field_2329_raw: [{ id: B }] } }, { record: { field_2329_raw: [{ id: B }] } }];
  click(delBtn());
  await wait(40);
  ok(calls.filter((c) => c.type === 'PUT').length === 2 && deleted.length === 4, 'each request is moved before the delete');
  reset();

  // ── no request: nothing extra, no tick for a light SOW ──
  reads = { records: [] };
  click(linkOf(B));
  await wait(40);
  ok(!/survey request/.test(txt()) && !dialog().querySelector('[data-scw-sdc-ack]') && !delBtn().disabled, 'no request: the window is as before');
  click(keepBtn()); reset();

  // ── the read fails: a warning, the delete is not blocked ──
  reads = { status: 403 };
  click(linkOf(B));
  await wait(40);
  ok(/Could not check for a pending survey request on SOW 2222/.test(txt()) && !delBtn().disabled, 'a failed read warns and does not block');
  click(keepBtn()); reset();

  // ── the only SOW on the project: nowhere to move it ──
  window.Knack.views.view_3325.model.data.models = window.Knack.views.view_3325.model.data.models.filter((m) => m.id === A);
  reads = { records: [pending(R1, A)] };
  click(linkOf(A));
  await wait(40);
  ok(!sel() && /no other scope of work on this project to move it to/.test(txt()), 'with no other SOW the window says the request stays unlinked');
  click(keepBtn());

  console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS');
  process.exit(fails ? 1 : 0);
})();
