// jsdom smoke test: the "+ Add to SOW" modal when the product catalog (SCW.productMap, Builder
// snippet) has NOT loaded — 2026-12-10, Graham: a new sales SOW whose only rows were its default
// assumptions offered those assumptions under "Camera or Reader", and typing a model found nothing.
// The fallback list now honours the item type, the modal says the catalog is missing, and it fills
// itself in when 'scw-mounting-box-products-ready' fires.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const PID = '6a286df9cccc376ebd6e5525', SOW = '69dd0f8333dbe73a5cdfc652';
const dom = new JSDOM('<!doctype html><html><body></body></html>',
  { url: 'https://scwinstallation.knack.com/installationservices#team-calendar/project-dashboard/' + PID + '/build-sow/' + PID });
const { window } = dom; const { document } = window;
global.window = window; global.document = document;
function jq() { return jqObj; }
const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, length: 0 };
jq.fn = {}; window.$ = jq; window.jQuery = jq; global.$ = jq;
window.setInterval = function () {}; global.setInterval = function () {};

const ASSUME = '697b7a023a31502ec68b3399', CAM = '6481e5ba38f283002898bbbb';
const B_CAM = '6481e5ba38f283002898113c', B_ASSUME = '697b7a023a31502ec68b3303';
window.Knack = {
  router: { current_scene_key: 'scene_1085' },
  getUserAttributes() { return { id: 'u1', name: 'Graham', email: 'graham@getscw.com' }; },
  views: {
    view_3962: { model: { data: { models: [
      { attributes: { id: 'li1', field_1949_raw: [{ id: ASSUME, identifier: 'Default: Site Access' }], field_2219_raw: [{ id: B_ASSUME, identifier: 'Assumptions' }], field_2154_raw: [{ id: SOW, identifier: '2222' }] } }
    ] } } },
    view_3325: { model: { data: { models: [ { attributes: { id: SOW, field_2122: '2222', field_2126: 'Base' } } ] } } },
    view_3577: { model: { data: { models: [ { attributes: { id: 'm1', field_1642_raw: 'HEADEND: MDF' } } ] } } }
  }
};
global.Knack = window.Knack;
window.SCW = { CONFIG: { MAKE_SOW_ADD_ITEMS_WEBHOOK: 'PLACEHOLDER' }, worksheetV2: {}, debug() {}, onViewRender() {}, onSceneRender() {} };
global.SCW = window.SCW;
const warn = console.warn; console.warn = function () {};
for (const f of ['config.js', 'sow-add-item-form.js']) {
  new Function('window', 'document', '$', 'Knack', 'SCW', 'fetch',
    fs.readFileSync(path.join(__dirname, '../../src/features/worksheet-v2/' + f), 'utf8'))(window, document, jq, window.Knack, window.SCW, function () {});
}
const form = window.SCW.worksheetV2.sowAddForm;
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
const q = s => document.querySelector(s), qa = s => Array.from(document.querySelectorAll(s));
const texts = s => qa(s).map(e => e.textContent.trim());

form.open({ viewKey: 'view_3962' });
check('no catalog: the modal says so', !!q('[data-scw-sowadd-nocatalog]'), true);
q('.scw-sowadd__chip[data-bucket="' + B_CAM + '"]').click();
check('no catalog: Camera or Reader does NOT offer the SOW\'s assumptions', texts('.scw-sowadd__opt'), []);
q('.scw-sowadd__chip.is-on').click();
q('.scw-sowadd__chip[data-bucket="' + B_ASSUME + '"]').click();
check('no catalog: Assumptions still offers the assumption already on the SOW', texts('.scw-sowadd__opt'), ['Default: Site Access']);
q('.scw-sowadd__chip.is-on').click();
q('.scw-sowadd__chip[data-bucket="' + B_CAM + '"]').click();

// The catalog lands while the modal is open.
window.SCW.productMap = { [CAM]: { name: 'Detective 8.0 v5 - 26DV8-V5', buckets: [B_CAM] }, [ASSUME]: { name: 'Default: Site Access', buckets: [B_ASSUME] } };
window.SCW.productBucketMap = { [CAM]: [B_CAM], [ASSUME]: [B_ASSUME] };
document.dispatchEvent(new window.CustomEvent('scw-mounting-box-products-ready'));
check('catalog arrives: the notice goes', !!q('[data-scw-sowadd-nocatalog]'), false);
check('catalog arrives: the camera bucket stays chosen and lists the camera', [q('.scw-sowadd__chip.is-on') && q('.scw-sowadd__chip.is-on').getAttribute('data-bucket'), texts('.scw-sowadd__opt')], [B_CAM, ['Detective 8.0 v5 - 26DV8-V5']]);
q('[data-act="cancel"]').click();
document.dispatchEvent(new window.CustomEvent('scw-mounting-box-products-ready'));
check('closed: a later ready event does not reopen anything', !!q('.scw-sowadd'), false);
console.warn = warn;
console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS');
process.exit(fails ? 1 : 0);
