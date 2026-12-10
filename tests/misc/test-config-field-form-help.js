// jsdom test: the "Add INSTALL_config field" form (view_4017) gets a guide, a hint per input and live checks.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://x.knack.com/app#manage-config-fields/' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document;
let renderCb = null;
window.SCW = { onViewRender(v, fn) { if (v === 'view_4017') renderCb = fn; } };
function inp(fk, html) { return '<div class="kn-input" id="kn-input-' + fk + '">' + html + '</div>'; }
document.body.innerHTML = '<div id="view_4017"><form>' +
  inp('field_2924', '<select><option>IP Cameras</option></select>') +
  inp('field_2925', '<input type="text" value="">') +
  inp('field_2922', '<input type="text" value="">') +
  inp('field_2923', '<select><option value="">Select...</option><option>Short text</option><option>Single Select</option><option>Multi Select</option><option>yes-no</option><option>Checkbox</option></select>') +
  inp('field_2929', '<textarea></textarea>') +
  inp('field_2926', '<select><option>No</option></select>') +
  inp('field_2927', '<input type="text">') +
  inp('field_2931', '<input type="text">') +
  inp('field_2928', '<select><option>Yes</option></select>') +
  inp('field_2933', '<input type="radio">') +
  inp('field_2989', '<select><option>Yes</option></select>') +
  inp('field_2938', '<textarea></textarea>') +
  '</form></div>';
new Function('window', 'document', 'SCW', fs.readFileSync(path.join(__dirname, '../../src/features/config-field-form-help.js'), 'utf8'))(window, document, window.SCW);

let fails = 0;
function ok(c, m) { if (c) console.log('ok - ' + m); else { fails++; console.log('FAIL - ' + m); } }
const view = document.getElementById('view_4017');
renderCb(); renderCb();
ok(view.querySelectorAll('.scw-cfh-guide').length === 1, 'one guide panel, even after two renders');
ok(view.querySelectorAll('.scw-cfh-hint').length === 12, 'a hint under each of the 12 inputs, no duplicates');
const live = (fk) => view.querySelector('[data-scw-cfh-live="' + fk + '"]').textContent;
function set(fk, val) {
  const el = view.querySelector('#kn-input-' + fk + ' select, #kn-input-' + fk + ' textarea, #kn-input-' + fk + ' input');
  if (el.tagName === 'SELECT') { [...el.options].forEach((o, i) => { if (o.text === val) el.selectedIndex = i; }); }
  else el.value = val;
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
}
const box = view.querySelector('#kn-input-field_2929 textarea');
ok(box.placeholder === '', 'no placeholder before a type is picked');
ok(!view.querySelector('#kn-input-field_2929').classList.contains('scw-cfh-dim'), 'choices not dimmed while no type is picked');
set('field_2923', 'Single Select');
ok(/one choice per line/i.test(box.placeholder) && /Continuous\nMotion only/.test(box.placeholder), 'Single Select puts the instructions in the box');
set('field_2923', 'Short text');
ok(box.placeholder === '', 'a non-select type takes them out again');
set('field_2922', 'Recording Schedule');
ok(/recording_schedule/.test(live('field_2925')), 'blank key shows the key the label makes');
set('field_2925', 'Rec Sched');
ok(/lowercase/.test(live('field_2925')) && /rec_sched/.test(live('field_2925')), 'a malformed key is flagged with a suggestion');
set('field_2923', 'Multi Select');
ok(/needs at least one choice/.test(live('field_2929')), 'a select with no choices is flagged');
set('field_2929', 'Continuous, Motion only, Scheduled');
ok(/ONE choice with commas/.test(live('field_2929')), 'comma-separated choices are called out');
set('field_2929', 'Continuous\nMotion only\n\n  Scheduled  ');
ok(/3 choices/.test(live('field_2929')) && view.querySelectorAll('.scw-cfh-chip').length === 3, 'one per line previews as 3 chips');
set('field_2931', 'Always');
ok(/not one of the choices/.test(live('field_2931')), 'a default that is not a choice is flagged');
set('field_2931', 'Scheduled');
ok(live('field_2931') === '', 'a default that is a choice passes');
set('field_2923', 'Short text');
ok(/ignored/.test(live('field_2929')), 'choices on a non-select type are flagged as ignored');
set('field_2923', 'Checkbox');
ok(/Yes \/ No/.test(live('field_2923')), 'Checkbox says it shows as Yes / No');
console.log('RESULT ' + (fails ? 'FAIL (' + fails + ')' : 'PASS'));
process.exit(fails ? 1 : 0);
