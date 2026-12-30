// jsdom smoke test: withdrawn acceptances (2026-12-30) — acceptance-card.js + acceptance-withdraw.js.
// Was: accordion-header rollup harness (2026-10-30). The tally used to
// count every row whose "agreement signed" flag was No as "awaiting signature", so two change
// orders approved on the no-signature paths (field_3309 / field_3310) kept the deploy page's
// Paperwork tile on "Waiting" with "2 change orders awaiting signature". A row approved without a
// signature is settled: the pill goes green and reads "all accepted" (or "all signed" when every
// settled row carries a signature); only a genuinely unsigned row still waits.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://scwinstallation.knack.com/installationservices#deploy/59277492086' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.localStorage = window.localStorage;
const renders = {};
function jq() { return jqObj; }
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, length: 0 };
jq.fn = {}; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};
window.setTimeout = function (fn) { fn(); return 0; }; global.setTimeout = window.setTimeout;   // run renders at once
window.Knack = { views: {}, router: { current_scene_key: 'scene_1311' } }; global.Knack = window.Knack;
window.SCW = { CONFIG: {}, debug() {}, onViewRender(v, fn) { renders[v] = fn; } }; global.SCW = window.SCW;
const warns = []; console.warn = (...a) => warns.push(a.join(' '));
window.SCW.CONFIG.MAKE_ACCEPTANCE_WITHDRAW_WEBHOOK = 'https://hook.example/wd';
window.SCW.CONFIG.ACCEPTANCE_WITHDRAW_PREVIEW_EMAILS = ['micah.shearer@getscw.com'];
let userEmail = 'micah.shearer@getscw.com';
window.Knack.getUserAttributes = () => ({ id: 'u1', name: 'Micah S', email: userEmail });
window.SCW.knackAjax = () => {}; window.SCW.knackRecordUrl = () => '';
new Function('window', 'document', 'SCW', 'Knack',
  fs.readFileSync(path.join(__dirname, '../../src/features/acceptance-withdraw.js'), 'utf8'))(window, document, window.SCW, window.Knack);
new Function('window', 'document', '$', 'Knack', 'SCW',
  fs.readFileSync(path.join(__dirname, '../../src/features/acceptance-card.js'), 'utf8'))(window, document, jq, window.Knack, window.SCW);

const COLS = [['field_2755', 'Proposal'], ['field_2766', 'Signed'], ['field_2765', 'Paid'], ['field_2940', 'Terms'],
              ['field_3309', 'No sig'], ['field_3310', 'Not billable'], ['field_3311', 'Reason'],
              ['field_3334', 'Withdrawn'], ['field_3335', 'Wd reason'], ['field_3336', 'Wd at'], ['field_3337', 'Wd by']];
// One acceptance row as Builder renders it; `thin` grids (the sub dashboard) carry no flag columns.
function row(id, proposal, f, thin) {
  f = f || {};
  const cells = [['field_2755', proposal], ['field_2766', f.signed || 'No'], ['field_2765', f.paid || 'No'], ['field_2940', f.terms || 'No']]
    .concat(thin ? [] : [['field_3309', f.noSig || 'No'], ['field_3310', f.notBill || 'No'], ['field_3311', f.reason || ''],
      ['field_3334', f.wd || 'No'], ['field_3335', f.wdReason || ''], ['field_3336', f.wdAt || ''], ['field_3337', f.wdBy || '']]);
  return '<tr id="' + id + '">' + cells.map(c => '<td class="' + c[0] + '">' + c[1] + '</td>').join('') + '</tr>';
}
function grid(viewId, rows, thin) {
  const cols = thin ? COLS.slice(0, 4) : COLS;
  return '<div class="scw-ktl-accordion"><div class="scw-ktl-accordion__header"><span class="scw-acc-title">ACCEPTANCE</span>' +
    '<span class="scw-acc-count">' + rows.length + '</span></div><div class="scw-ktl-accordion__body">' +
    '<div class="kn-table kn-view" id="' + viewId + '"><div class="kn-table-wrapper"><table>' +
    '<thead><tr>' + cols.map(c => '<th class="' + c[0] + '">' + c[1] + '</th>').join('') + '</tr></thead>' +
    '<tbody>' + rows.join('') + '</tbody></table></div></div></div></div>';
}
function render(viewId, rows, thin) {
  document.body.innerHTML = '<div id="kn-scene_1311">' + grid(viewId, rows, thin) + '</div>';
  renders[viewId]();
  const acc = document.querySelector('.scw-ktl-accordion');
  const pill = acc.querySelector('.scw-acpt-rollup');
  return { text: pill ? pill.textContent : null, cls: pill ? pill.className.replace('scw-acpt-rollup ', '') : null,
           attention: acc.hasAttribute('data-scw-attention') };
}

let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const rowsTxt = () => [...document.querySelectorAll('.scw-acpt-row')].map(el =>
  (/SW\d+(CO)?/.exec(el.textContent) || ['?'])[0] + (el.classList.contains('scw-acpt-row--withdrawn') ? ':wd' : ''));

// 1. The double accept: one live, one withdrawn. The duplicate flag goes, nothing waits on the
//    withdrawn one, and it sinks to the bottom greyed with its reason.
let r = render('view_3914', [
  row('a1', 'X-SW2210 | 20261217-12854', { wd: 'Yes', wdReason: 'Accepted twice by mistake', wdAt: '12/30/2026 10:00am', wdBy: 'Micah S <m@x>' }),
  row('a2', 'X-SW2210 | 20261217-12854', { signed: 'Yes', terms: 'Yes' })
]);
check('withdrawn row is not waiting and not a duplicate', r, { text: 'all signed', cls: 'scw-acpt-rollup--ok', attention: false });
check('withdrawn row sinks to the bottom', rowsTxt(), ['SW2210', 'SW2210:wd']);
const wdEl = document.querySelector('.scw-acpt-row--withdrawn');
check('no "accepted twice" pill anywhere', !!document.querySelector('.is-dup'), false);
check('withdrawn pill + date', wdEl.querySelector('.scw-acpt-status').textContent, 'Withdrawn · 12/30/2026');
check('ops sees the reason and who', /Accepted twice by mistake · Micah S/.test(wdEl.querySelector('.scw-acpt-reason').textContent), true);
const fold = document.querySelector('details.scw-acpt-wdfold');
check('withdrawn rows are folded away, closed', [!!fold, fold && fold.open, fold && fold.contains(wdEl), fold && fold.querySelector('summary').textContent],
  [true, false, true, '1 withdrawn agreement']);
check('the accordion count leaves the withdrawn row out', document.getElementById('view_3914').getAttribute('data-scw-acc-count'), '1');
check('withdrawn row has no editors / greenlight / withdraw', wdEl.querySelectorAll('[data-edit-field],[data-greenlight],[data-withdraw]').length, 0);

// 2. The button: only on an unsigned, unpaid, not-approved, not-withdrawn row, for a preview login.
render('view_3914', [
  row('b1', 'X-SW1 | 20261201-1', {}),
  row('b2', 'X-SW2 | 20261201-2', { signed: 'Yes' }),
  row('b3', 'X-SW3 | 20261201-3', { paid: 'Yes' }),
  row('b4', 'X-SW4CO | 20261201-4', { noSig: 'Yes' }),
  row('b5', 'X-SW5CO | 20261201-5', {})
]);
const withBtn = () => [...document.querySelectorAll('.scw-acpt-row')].filter(el => el.querySelector('[data-withdraw]'))
  .map(el => (/SW\d+(CO)?/.exec(el.textContent) || ['?'])[0]);
check('button only on unsigned + unpaid + not approved rows', withBtn(), ['SW1', 'SW5CO']);
check('withdraw is a link in the status line, not among the document tiles',
  [!!document.querySelector('.scw-acpt-status [data-withdraw].scw-acpt-wdlink'), !!document.querySelector('.scw-acpt-actions [data-withdraw]')], [true, false]);
check('no withdrawn rows → no fold, no count override',
  [!!document.querySelector('.scw-acpt-wdfold'), document.getElementById('view_3914').hasAttribute('data-scw-acc-count')], [false, false]);
userEmail = 'someone@getscw.com';
render('view_3914', [row('b1', 'X-SW1 | 20261201-1', {})]);
check('not on the preview list → no button', withBtn(), []);
userEmail = 'micah.shearer@getscw.com';
render('view_4066', [row('b1', 'X-SW1 | 20261201-1', {})]);
check('never on the Sub dashboard', document.querySelectorAll('[data-withdraw]').length, 0);

// 3. Sub dashboard: the withdrawn row shows greyed, pill only (no reason), and is not waiting.
r = render('view_4066', [row('c1', 'X-SW7CO | 20261201-7', { wd: 'Yes', wdReason: 'internal', wdBy: 'Micah S' }),
  row('c2', 'X-SW6 | 20261201-6', { signed: 'Yes' })]);
check('sub: withdrawn CO is not "awaiting signature"', r.text, 'all signed');
check('sub: no reason line on the withdrawn row', !!document.querySelector('.scw-acpt-row--withdrawn .scw-acpt-reason'), false);

// 4. The window: refuses without a reason, posts the payload, flips on { ok: true } only.
let posted = null, reply = { status: 200, body: '{"ok":true}' };
window.fetch = global.fetch = (url, opts) => { posted = { url, body: JSON.parse(opts.body) };
  return Promise.resolve({ ok: reply.status < 300, status: reply.status, text: () => Promise.resolve(reply.body) }); };
const WD = window.SCW.acceptanceWithdraw;
let done = 0;
WD.open({ acceptanceId: 'a9', proposalId: 'p9', proposalLabel: 'X-SW9 | 1', changeOrder: false, contractId: 'c-1', hasInvoice: true }, () => done++);
const ovl = () => document.querySelector('.scw-acpt-wd-ovl');
ovl().querySelector('[data-wd="go"]').click();
check('no reason → refused, nothing posted', [posted, ovl().querySelector('.scw-acpt-wd__err').textContent.slice(0, 7)], [null, 'Say why']);
ovl().querySelector('.scw-acpt-wd__note').value = 'Duplicate';
ovl().querySelector('[data-wd="go"]').click();
(async () => {
  await new Promise(r => process.nextTick(r)); await new Promise(r => process.nextTick(r));
  await new Promise(r => process.nextTick(r)); await new Promise(r => process.nextTick(r));
  check('payload', [posted.url, posted.body.stepId, posted.body.acceptanceId, posted.body.reason, posted.body.withdrawnBy.email, posted.body.contractId],
    ['https://hook.example/wd', 'withdraw-acceptance', 'a9', 'Duplicate', 'micah.shearer@getscw.com', 'c-1']);
  check('ok → window closes, onDone runs', [!!ovl(), done], [false, 1]);
  reply = { status: 409, body: '{"ok":false,"error":"paid"}' };
  WD.open({ acceptanceId: 'a9', proposalLabel: 'X' }, () => done++);
  ovl().querySelector('.scw-acpt-wd__note').value = 'x';
  ovl().querySelector('[data-wd="go"]').click();
  for (let i = 0; i < 6; i++) await new Promise(r => process.nextTick(r));
  check('refusal → stays open with the reason', [!!ovl(), /payment on it/.test(ovl().querySelector('.scw-acpt-wd__err').textContent), done], [true, true, 1]);
  reply = { status: 200, body: 'Accepted' };
  ovl().querySelector('[data-wd="go"]').click();
  for (let i = 0; i < 6; i++) await new Promise(r => process.nextTick(r));
  check('bare "Accepted" → not treated as done', [!!ovl(), /did not confirm/.test(ovl().querySelector('.scw-acpt-wd__err').textContent)], [true, true]);
  window.SCW.CONFIG.MAKE_ACCEPTANCE_WITHDRAW_WEBHOOK = 'PLACEHOLDER';
  check('PLACEHOLDER hook → not allowed', WD.allowed(), false);
  console.log(fails ? 'RESULT: ' + fails + ' FAILED' : 'RESULT: all passed');
  process.exit(fails ? 1 : 0);
})();
