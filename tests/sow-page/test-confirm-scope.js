// jsdom smoke test: sales "Confirm Scope of Work" (ClickUp 86bbu9qnu, 2026-12-16). The button sits in the
// sales change-request bar; it needs a submitted bid, is greyed while change requests are pending, greys
// once the current version is confirmed, comes back ("Confirm again") when the line items change, and
// posts ONE payload to Make 07.07 with the version fingerprint. Drives the real config / state / styles /
// render / confirm-scope modules.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const SOW = '6a0000000000000000000b02';
const COMPANY = '6a000000000000000000c0c0';
const dom = new JSDOM('<!doctype html><html><body><div id="view_3586"></div><div id="view_4155"></div></body></html>', {
  url: 'https://scwinstallation.knack.com/installationservices#sales-portal/company-details/' +
    COMPANY + '/scope-of-work-details/' + SOW + '/'
});
const { window } = dom; const { document } = window;
global.window = window; global.document = document;
global.localStorage = window.localStorage; global.sessionStorage = window.sessionStorage;
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; },
  find() { return jqObj; }, each() { return jqObj; }, closest() { return jqObj; }, length: 0 };
function jq(sel) {
  if (typeof sel === 'string' && sel.charAt(0) === '#') {
    const el = document.getElementById(sel.slice(1));
    if (el) { const o = Object.create(jqObj); o.length = 1; o[0] = el; o.closest = () => ({ length: 0 }); o.find = () => jqObj; return o; }
  }
  return jqObj;
}
jq.fn = {};
jq.Deferred = () => { const d = { resolve() { return d; }, promise() { return d; }, then() { return d; }, fail() { return d; } }; return d; };
window.$ = jq; window.jQuery = jq; global.$ = jq;

const items = [
  { id: 'li1', field_1949_raw: [{ id: 'p1', identifier: 'Deputy 8.0' }], field_1964_raw: 1, field_1946_raw: [{ id: 'm1', identifier: 'IDF 1' }], field_2020: 'Install camera', field_2461_raw: false, field_1984_raw: true, field_1965: '100', field_2197_raw: [], field_2219_raw: [{ id: 'b1' }], field_2150_raw: 150 },
  { id: 'li2', field_1949_raw: [{ id: 'p2', identifier: 'Switch' }], field_1964_raw: 1, field_1946_raw: [{ id: 'm1' }], field_2020: 'Install switch', field_2219_raw: [{ id: 'b2' }] }
];
const sowAttrs = { id: SOW, field_2996_raw: 1, field_2706_raw: true };
const surveys = [{ id: 's1', field_2955_raw: { date: '12/01/2026' } }];
window.Knack = {
  views: {
    view_3586: { model: { data: { models: items.map(a => ({ attributes: a })) } } },
    view_3827: { model: { attributes: sowAttrs } },
    view_4155: { model: { data: { models: surveys.map(a => ({ attributes: a })) } } }
  },
  getUserAttributes() { return { id: 'u1', name: 'Andrew Langdon', email: 'micah.shearer@getscw.com' }; },
  router: { current_scene_key: 'scene_1116' }
};
global.Knack = window.Knack;
window.SCW = { CONFIG: { MAKE_CONFIRM_SCOPE_WEBHOOK: 'https://hook.us1.make.com/test' }, debug() {}, onViewRender() {},
  knackAjax() { return jq.Deferred(); }, knackRecordUrl() { return ''; } };
global.SCW = window.SCW;
const posts = [];
let replyStatus = 200, replyBody = '{"ok":true,"confirmedAt":"12/16/2026 1:05pm"}';
window.fetch = global.fetch = (url, opts) => {
  posts.push({ url, body: JSON.parse(opts.body) });
  return Promise.resolve({ ok: replyStatus < 300, status: replyStatus, text: () => Promise.resolve(replyBody) });
};
function load(rel) {
  new Function('window', 'document', '$', 'Knack', 'SCW',
    fs.readFileSync(path.join(__dirname, '../../src/features/sales-change-request/', rel), 'utf8'))(window, document, jq, window.Knack, window.SCW);
}
['config.js', 'state.js', 'styles.js', 'render.js', 'confirm-scope.js'].forEach(load);
const ns = window.SCW.salesCR;
ns.detectSowRecordId();
ns._state.onPage = () => true;
ns.showToast = () => {};

let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const bar = () => document.getElementById(ns.CONFIG.barId);
const btn = () => bar().querySelector('[data-scw-confirm-scope]');
const chip = () => bar().querySelector('[data-scw-confirm-status]');
const tick = () => new Promise(r => setTimeout(r, 0));

(async () => {
  ns.renderActionBar();
  check('button in the bar', !!btn(), true);
  check('enabled: bid submitted, nothing pending, never confirmed', [btn().disabled, btn().disabled ? btn().title : ''], [false, '']);
  check('label', btn().textContent, 'Confirm Scope of Work');
  const order = Array.from(bar().querySelectorAll('button')).map(b => b.textContent);
  check('sits just before Submit Changes', order.slice(-2), ['Confirm Scope of Work', 'Submit Changes']);

  // Pending change requests grey it.
  ns._state.setPending({ li1: { rowId: 'li1', action: 'revise', current: {}, requested: { field_1964: 2 } } });
  ns.renderActionBar();
  check('greyed with a pending change', btn().disabled, true);
  check('says why', /Submit them as a revision or clear them first/.test(btn().title), true);
  ns._state.setPending({});

  // No submitted bid → greyed.
  surveys[0].field_2955_raw = '';
  ns.renderActionBar();
  check('greyed with no submitted bid', btn().disabled, true);
  check('names the bid', /not submitted a bid/.test(btn().title), true);
  sowAttrs.field_2996_raw = 0; surveys[0].field_2955_raw = { date: '12/01/2026' };
  ns.renderActionBar();
  check('greyed with no bid on this SOW', /No bid has been made for this SOW/.test(btn().title), true);
  sowAttrs.field_2996_raw = 1;

  // Fingerprint ignores pricing, follows scope.
  const fp1 = ns.confirmScope.fingerprint();
  items[0].field_2150_raw = 999;
  check('a price change is not a scope change', ns.confirmScope.fingerprint(), fp1);
  items[1].field_1964_raw = 2;
  check('a qty change is', ns.confirmScope.fingerprint() !== fp1, true);
  items[1].field_1964_raw = 1;
  check('fingerprint shape', /^v1-2-[0-9a-f]{8}$/.test(fp1), true);

  // Confirm: modal → one POST.
  ns.renderActionBar();
  btn().click();
  const go = document.querySelector('[data-scw-confirm-go]');
  check('modal opens', !!go, true);
  document.querySelector('#' + ns.CONFIG.prefix + '-confirm-overlay textarea').value = 'looks right';
  go.click();
  await tick(); await tick(); await tick();
  check('one POST to the 07.07 hook', posts.length, 1);
  const pl = posts[0].body;
  check('payload', [pl.action, pl.sowId, pl.fingerprint, pl.lineItemCount, pl.note, pl.confirmedBy.name],
    ['confirm-scope', SOW, fp1, 2, 'looks right', 'Andrew Langdon']);
  check('modal closed', !!document.querySelector('[data-scw-confirm-go]'), false);
  ns.renderActionBar();
  check('now reads confirmed (marker)', chip() && chip().getAttribute('data-scw-confirm-status'), 'current');
  check('button greyed for the confirmed version', btn().disabled, true);

  // The record wins once Builder serves the fields; a changed scope reads stale.
  sowAttrs.field_3329 = fp1; sowAttrs.field_3328 = 'Andrew Langdon <a@x.com>'; sowAttrs.field_3327 = '12/16/2026 1:05pm';
  window.Knack.views.view_3586.model.data.models.push({ attributes: { id: 'li3', field_1949_raw: [{ id: 'p3' }], field_1964_raw: 1 } });
  ns.renderActionBar();
  check('stale after a line item is added', chip().getAttribute('data-scw-confirm-status'), 'stale');
  check('chip names who, without the email', /by Andrew Langdon — scope changed since/.test(chip().textContent), true);
  check('button available again', [btn().disabled, btn().textContent], [false, 'Confirm Scope again']);

  // A refused send keeps the modal open and says so.
  replyStatus = 500; replyBody = '';
  btn().click();
  document.querySelector('[data-scw-confirm-go]').click();
  await tick(); await tick(); await tick();
  check('failure keeps the modal', !!document.querySelector('[data-scw-confirm-go]'), true);
  check('failure says HTTP 500', /HTTP 500/.test(document.querySelector('.' + ns.CONFIG.prefix + '-confirm-err').textContent), true);

  // Preview gate: another login sees no button.
  window.Knack.getUserAttributes = () => ({ id: 'u2', name: 'Someone', email: 'someone@getscw.com' });
  ns.CONFIG.confirmScope.previewEmails = ['micah.shearer@getscw.com'];
  ns.renderActionBar();
  check('hidden for a login off the preview list', !!btn(), false);
  ns.CONFIG.confirmScope.previewEmails = [];
  ns.renderActionBar();
  check('empty list = every login sees it', !!btn(), true);

  console.log(fails ? fails + ' FAILED' : 'all passed');
  process.exit(fails ? 1 : 0);
})();
