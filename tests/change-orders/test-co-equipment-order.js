// jsdom smoke test: "Create an equipment order?" + the approving contact on the two no-signature CO
// approvals (2026-12-09, Polyguard SW2188CO). 13.06b calls 11.06 (equipment order) after every CO
// approval; 11.06 orders every product line and needs the acceptance's contact. On the not-billable
// path nobody signs, so there was no contact and the run stopped — by accident, since 11.06 would
// have reordered 63 lines already on site. Both windows now ask whether to order (default Yes, off
// when no line would be ordered) and which contact, and every CO approval names its approvalPath.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>',
  { url: 'https://scwinstallation.knack.com/installationservices#edit-change-order/6a0000000000000000000c01' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document; global.localStorage = window.localStorage;
function jq() { return jqObj; }
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; },
  ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, closest() { return jqObj; },
  data() { return null; }, attr() { return null; }, length: 0 };
jq.fn = {}; jq.extend = Object.assign; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};

const conn = (id, name) => [{ id, identifier: name || id }];
const SERVICES = '6977caa7f246edf67b52cbcd', ASSUMPTIONS = '697b7a023a31502ec68b3303', CAMS = 'b00000000000000000000001';
const line = (id, o) => Object.assign({ id, field_1949_raw: conn('p' + id, 'Product ' + id), field_1964_raw: 1,
  field_2219_raw: conn(CAMS, 'Cameras'), field_2965: 'Add' }, o || {});
let coLines = [
  line('l1'), line('l2', { field_1964_raw: 3 }),
  line('l3', { field_2965: 'Remove', field_1964_raw: -1 }),                   // a removal: never ordered
  line('l4', { field_2219_raw: conn(SERVICES, 'Other Services') }),          // a service
  line('l5', { field_2219_raw: conn(ASSUMPTIONS, 'Assumptions') }),          // an assumption
  line('l6', { field_1949_raw: [] }),                                         // no product
  line('l7', { field_1964_raw: 0 })                                           // qty 0
];
function contact(id, first, last, email) {
  return { attributes: { id, field_198: first + ' ' + last, field_198_raw: { first, last },
    field_195: '', field_195_raw: '', field_196: email, field_196_raw: email ? { email } : '' } };
}
window.Knack = {
  api_url: 'https://api.knack.com',
  router: { current_scene_key: 'scene_1096' },
  views: {
    view_4124: { model: { data: { models: [contact('c1', 'Steven', 'Kirk', ''), contact('c2', 'Jane', 'Doe', 'jane@client.com')] } } },
    view_4140: { model: { data: { models: coLines.map(a => ({ attributes: a })) } } }
  }
};
global.Knack = window.Knack;
const posts = [], ajax = [];
window.fetch = (url, opts) => { posts.push({ url, body: JSON.parse(opts.body) });
  return Promise.resolve({ ok: true, text: () => Promise.resolve('{"success":true}') }); };
global.fetch = window.fetch;
window.alert = () => {};
window.SCW = {
  CONFIG: { MAKE_CO_ISSUE_WEBHOOK: 'https://hook.example/co', CO_AUTHORIZE_NOT_BILLABLE_READY: true },
  debug() {}, onViewRender() {}, onSceneRender() {},
  knackRecordUrl(v, id) { return 'https://api/' + v + '/' + id; },
  knackAjax(o) { ajax.push(o); return { then() {} }; },
  worksheetV2: { data: { readRecords(vk) { return vk === 'view_4079' ? coLines : []; } } }
};
global.SCW = window.SCW;
require('../_co-status.js')(window);
const load = f => new Function('window', 'document', '$', 'Knack', 'SCW',
  fs.readFileSync(path.join(__dirname, '../../src/features/' + f), 'utf8'))(window, document, jq, window.Knack, window.SCW);
load('co-equipment-order.js');
load('ops-stepper.js');

let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const tick = () => new Promise(r => setTimeout(r, 0));
const txt = el => (el ? el.textContent : '').replace(/\s+/g, ' ').trim();
const EO = window.SCW.coEquipOrder;

(async () => {
  // ── the line count mirrors 11.06 ──
  check('only product lines with qty > 0, not services / assumptions / removals, count',
    [EO.countOrderLines(coLines), coLines.filter(EO.isOrderLine).map(r => r.id)], [2, ['l1', 'l2']]);

  // ── Approve without client signature (ops-stepper modal) ──
  const api = window.SCW.opsStepper;
  let submitted = null;
  api._openModal({ title: 'Approve without client signature', submitLabel: 'Approve & Bill', notesRequired: true,
    notesLabel: 'Reason — who approved, and how',
    recipient: { view: 'view_4124', question: 'Client contact who approved', required: true, requireEmail: false,
      prefillReason: true, fields: { name: 'field_198', phone: 'field_195', email: 'field_196' } },
    equipmentOrder: { linesView: 'view_4140' }
  }, (notes, ctx) => { submitted = { notes, ctx }; });
  const m = document.querySelector('.scw-ops-modal');
  const sel = m.querySelector('select.scw-ops-modal-recipient');
  const ta = m.querySelector('textarea');
  const eo = m.querySelector('[data-scw-co-eo]');
  check('the window asks the order question, defaulting to Yes, and counts the lines',
    [/Are we shipping equipment for this change order\? Create an equipment order\./.test(txt(eo)),
     eo.querySelector('input[value="yes"]').checked, /2 equipment lines would be ordered/.test(txt(eo))], [true, true, true]);
  m.querySelector('.scw-ops-modal-submit').click(); await tick();
  check('no contact picked: refused', submitted, null);
  sel.value = 'c1'; sel.dispatchEvent(new window.Event('change'));
  check('picking the contact prefills the reason with their name', ta.value, 'Steven Kirk approved by ');
  ta.value = 'Steven Kirk approved by email 12/08';
  m.querySelector('.scw-ops-modal-submit').click(); await tick();
  check('a contact with no email is enough here (nothing is e-signed); the order choice rides along',
    [submitted && submitted.ctx.recipient.id, submitted && submitted.ctx.equipmentOrder], ['c1', { create: true, lines: 2 }]);
  m.closest('.scw-ops-modal-overlay') && m.closest('.scw-ops-modal-overlay').remove();

  // "No equipment order" chosen
  submitted = null;
  api._openModal({ title: 'x', submitLabel: 'Go',
    recipient: { view: 'view_4124', required: true, requireEmail: false, fields: { name: 'field_198', phone: 'field_195', email: 'field_196' } },
    equipmentOrder: { linesView: 'view_4140' } }, (notes, ctx) => { submitted = ctx; });
  let m2 = document.querySelectorAll('.scw-ops-modal')[document.querySelectorAll('.scw-ops-modal').length - 1];
  m2.querySelector('select.scw-ops-modal-recipient').value = 'c2';
  m2.querySelector('select.scw-ops-modal-recipient').dispatchEvent(new window.Event('change'));
  m2.querySelector('[data-scw-co-eo] input[value="no"]').checked = true;
  m2.querySelector('.scw-ops-modal-submit').click(); await tick();
  check('"No equipment order" is sent as create: false', submitted && submitted.equipmentOrder, { create: false, lines: 2 });
  document.querySelectorAll('.scw-ops-modal-overlay').forEach(o => o.remove());

  // A CO with no order line: the toggle is off and says so
  window.Knack.views.view_4140.model.data.models = [line('s1', { field_2219_raw: conn(SERVICES) })].map(a => ({ attributes: a }));
  api._openModal({ title: 'x', submitLabel: 'Go', equipmentOrder: { linesView: 'view_4140' } }, () => {});
  const eo3 = document.querySelector('[data-scw-co-eo]');
  check('no equipment lines: "no order will be created", both choices disabled',
    [/No equipment lines — no order will be created\./.test(txt(eo3)), eo3.querySelector('input[value="yes"]').disabled,
     eo3.querySelector('input[value="no"]').checked], [true, true, true]);
  document.querySelectorAll('.scw-ops-modal-overlay').forEach(o => o.remove());

  // The Issue step's email rule is unchanged
  submitted = null;
  api._openModal({ title: 'Issue', submitLabel: 'Issue',
    recipient: { view: 'view_4124', required: true, fields: { name: 'field_198', phone: 'field_195', email: 'field_196' } } },
    (notes, ctx) => { submitted = ctx; });
  const m4 = document.querySelector('.scw-ops-modal');
  m4.querySelector('select.scw-ops-modal-recipient').value = 'c1';
  m4.querySelector('select.scw-ops-modal-recipient').dispatchEvent(new window.Event('change'));
  m4.querySelector('.scw-ops-modal-submit').click(); await tick();
  check('Issue still refuses a contact with no email', [submitted, /Add an email/.test(txt(m4.querySelector('.scw-ops-modal-error')))], [null, true]);
  document.querySelectorAll('.scw-ops-modal-overlay').forEach(o => o.remove());

  // ── Authorize as not billable (co-stage-strip window) ──
  document.body.setAttribute('id', 'knack-body scene_1362');
  window.Knack.router.current_scene_key = 'scene_1362';
  delete window.Knack.views.view_4124;           // not on the CO page: read cross-page
  load('co-stage-strip.js');
  const st = window.SCW.coStage;
  check('the strip exposes the window seam', typeof st._authorizeNotBillable, 'function');
  st._authorizeNotBillable();
  const ovl = document.getElementById('scw-co-skip-ovl');
  const eoN = ovl.querySelector('[data-scw-co-eo]');
  check('the not-billable window asks the order question with the CO\'s line count, default Yes',
    [!!eoN, eoN && eoN.querySelector('input[value="yes"]').checked, /2 equipment lines would be ordered/.test(txt(eoN))], [true, true, true]);
  const read = ajax.find(a => a.type === 'GET');
  check('the contacts are read off view_4124 by the preview page\'s address with the CO as its record',
    read && read.url, 'https://api.knack.com/v1/scenes/scene_1096/views/view_4124/records?format=both&rows_per_page=1000&proposal_id=6a0000000000000000000c01');
  read.success({ records: [{ id: 'c2', field_198_raw: { first: 'Jane', last: 'Doe' }, field_196_raw: { email: 'jane@client.com' } }] });
  const cSel = ovl.querySelector('.scw-co-eo__contact select');
  ovl.querySelector('.scw-co-nb-note').value = 'SCW absorbs the swap';
  ovl.querySelector('[data-nb="go"]').click(); await tick();
  check('ordering with no ship-to contact is refused, nothing sent',
    [posts.length, /Pick the ship-to contact/.test(txt(ovl.querySelector('.scw-co-skip-err')))], [0, true]);
  ovl.querySelector('[data-scw-co-eo] input[value="no"]').checked = true;
  ovl.querySelector('[data-scw-co-eo]').dispatchEvent(new window.Event('change'));
  check('"No equipment order" hides the contact picker', ovl.querySelector('.scw-co-eo__contact').style.display, 'none');
  ovl.querySelector('[data-scw-co-eo] input[value="yes"]').checked = true;
  ovl.querySelector('[data-scw-co-eo]').dispatchEvent(new window.Event('change'));
  cSel.value = 'c2';
  ovl.querySelector('[data-nb="go"]').click(); await tick(); await tick();
  const p = posts[0] && posts[0].body;
  check('the payload names the path, the order and the contact',
    p && [p.stepId, p.approvalPath, p.createEquipmentOrder, p.equipmentOrderLines, p.contactId, p.contactName],
    ['authorize-not-billable', 'not-billable', true, 2, 'c2', 'Jane Doe']);
  const marker = JSON.parse(window.localStorage.getItem('scw-co-not-billable:6a0000000000000000000c01') || 'null');
  check('the same-browser marker remembers the order choice', marker && marker.equipmentOrder, true);

  // ── The accepted card reads "no equipment order" back off the acceptance reason ──
  // (no Builder flag: Make 13.03 appends " · No equipment order" to field_3311 on a No).
  window.localStorage.removeItem('scw-co-not-billable:6a0000000000000000000c01');
  window.Knack.views.view_4109 = { model: { attributes: { id: '6a0000000000000000000c01', field_2953: 'Accepted' } } };
  window.Knack.views.view_4125 = { model: { data: { models: [{ id: 'pub1', attributes: { id: 'pub1' } }] } } };
  const accRow = (reason) => ({ model: { data: { models: [{ attributes: { id: 'acc1',
    field_2755_raw: [{ id: 'pub1', identifier: 'x' }], field_3310: 'Yes', field_3310_raw: true,
    field_3309: 'Yes', field_3309_raw: true, field_2766: 'No', field_2766_raw: false, field_3311: reason } }] } } });
  window.Knack.views.view_4164 = accRow('SCW absorbs the swap \u00b7 No equipment order');
  let acc = st.getAcceptance();
  check('a reason ending in the Make suffix reads as no equipment order, the suffix stripped',
    acc && [acc.equipmentOrder, acc.reason, acc.notBillable], [false, 'SCW absorbs the swap', true]);
  window.Knack.views.view_4164 = accRow('SCW absorbs the swap');
  acc = st.getAcceptance();
  check('no suffix and no marker = not known (an older acceptance)', acc && [acc.equipmentOrder, acc.reason], [null, 'SCW absorbs the swap']);

  console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL harness threw: ' + (e && e.stack || e)); process.exit(1); });
