// jsdom smoke test: the deploy page's add-note form (view_4162) as Builder has
// it since November 2026 — Notes + Note Date + Account inputs. A Knack
// connection input carries a hidden <input class="connection"> whose value is
// URL-encoded JSON ("%5B%5D" with nothing picked). The save used to send that
// string as the author, Knack stored a blank author, and the "Push Note to
// ClickUp and Slack" scenario stops on a note with no author (2026-11-30).
// The author is now always the logged-in user, the created record is checked,
// and a missing author is written through the notes grid and reported.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://scwinstallation.knack.com/installationservices#deploy/x' });
const { window } = dom; const { document } = window;
global.window = window; global.document = document;
const handlers = {};
function jq() { return jqObj; }
const jqObj = { on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; },
  ready(fn) { if (fn) fn(); return jqObj; }, find() { return jqObj; }, closest() { return jqObj; }, data() { return null; }, attr() { return null; }, length: 0 };
jq.fn = {}; window.$ = jq; window.jQuery = jq; global.$ = jq;

const ME = '5dade39c51af1a0018546de7';        // the logged-in user
const OTHER = '67c777168c7fe10308ebaebd';     // someone else in the Account list
const PROJECT = '6abfbe020984f5dec88b3686';
const SOW = '6ac7c345cff43cc0b03799ee';
const calls = []; let fetched = 0;
let respond = () => ({ record: { id: 'new1' } });
const model = { data: { models: [] }, fetch() { fetched++; } };
window.Knack = { views: { view_4135: { model } }, router: { current_scene_key: 'scene_1311' },
  api_url: 'https://api.knack.com', application_id: 'app', getUserToken() { return 't'; }, getUserAttributes() { return { id: ME }; } };
global.Knack = window.Knack;
window.SCW = { CONFIG: {}, knackRecordUrl(v, id) { return '/' + v + '/' + id; },
  knackAjax(o) {
    const call = { url: o.url, type: o.type || 'PUT', body: o.data ? JSON.parse(o.data) : undefined };
    calls.push(call);
    const r = respond(call);
    if (r && r.fail) o.error({ status: r.fail }); else o.success(r);
  } };
global.SCW = window.SCW;
new Function('window', 'document', '$', 'Knack', 'SCW',
  fs.readFileSync(path.join(__dirname, '../../src/features/pinned-notes.js'), 'utf8'))(window, document, jq, window.Knack, window.SCW);

document.body.innerHTML = '<div id="kn-scene_1311"><div class="kn-view kn-details" id="view_3938"><h1>Project</h1></div>' +
  '<div class="kn-view kn-form" id="view_4162"><form action="#" method="post">' +
    '<div class="kn-input kn-input-paragraph_text" id="kn-input-field_328" data-input-id="field_328"><label class="kn-label">Notes</label><textarea id="field_328" name="field_328"></textarea></div>' +
    '<div class="kn-input kn-input-date_time" id="kn-input-field_327" data-input-id="field_327"><label class="kn-label">Note Date</label>' +
      '<input id="view_4162-field_327" name="date" type="text" value="11/30/2026"><input id="view_4162-field_327-time" name="time" type="text" value="9:00am"></div>' +
    '<div class="kn-input kn-input-connection" id="kn-input-field_678" data-input-id="field_678"><label class="kn-label">Account</label>' +
      '<select id="view_4162-field_678" name="field_678"><option value="">Select</option><option value="' + OTHER + '">Someone Else</option></select>' +
      '<input type="hidden" class="connection" name="field_678" value="%5B%5D"></div>' +
    // Two more connection carriers: one empty, one holding a pick.
    '<input type="hidden" class="connection" name="field_687" value="%5B%5D">' +
    '<input type="hidden" class="connection" name="field_2142" value="' + encodeURIComponent(JSON.stringify([SOW])) + '">' +
    '<input type="hidden" name="field_329" value="' + PROJECT + '">' +
    '<div class="kn-submit"><button class="kn-button is-primary" type="submit">Submit</button></div></form></div>' +
  '<div class="kn-view kn-table" id="view_4135"><div class="kn-table-wrapper"><table class="kn-table"><thead><tr><th>Notes</th></tr></thead><tbody><tr><td class="kn-td-nodata">No Data</td></tr></tbody></table></div></div></div>';
const fire = () => (handlers['knack-view-render.view_4135.scwPinnedNotes'] || []).forEach(fn => fn());
fire();

setTimeout(() => {
  let fails = 0;
  function check(label, got, want) {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) fails++;
    console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
  }
  const form = document.getElementById('view_4162');
  const ta = form.querySelector('#field_328');
  const save = () => form.querySelector('.scw-notes-addform__save').click();
  const d = new Date(), pad = n => (n < 10 ? '0' : '') + n, h = d.getHours();
  const NOW = { date: pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + '/' + d.getFullYear(), hours: String(h % 12 === 0 ? 12 : h % 12), minutes: pad(d.getMinutes()), am_pm: h < 12 ? 'AM' : 'PM' };
  const status = () => form.querySelector('.scw-notes-compose__status').textContent;

  check('the form is adopted; the Note Date and Account inputs are out of sight (nobody is asked who or when)',
    [form.classList.contains('scw-notes-addform'), form.querySelector('#kn-input-field_327').style.getPropertyValue('display'), form.querySelector('#kn-input-field_678').style.getPropertyValue('display'),
     form.querySelector('#kn-input-field_327').style.getPropertyPriority('display'), form.querySelector('#kn-input-field_328').style.getPropertyValue('display')],
    [true, 'none', 'none', 'important', '']);

  // 1. Nothing picked in Account: the carrier's "%5B%5D" must never be the author.
  respond = c => c.type === 'POST' ? { record: { id: 'new1', field_678_raw: [{ id: ME, identifier: 'Me' }], field_327_raw: { date: NOW.date } } } : { record: { id: 'new1' } };
  ta.value = 'Tech on site.';
  save();
  check('Save POSTs the note with the logged-in user as author and now as the date — never the carrier text',
    calls[0],
    { url: 'https://api.knack.com/v1/pages/scene_1311/views/view_4162/records', type: 'POST',
      body: { field_328: 'Tech on site.', field_327: NOW, field_2142: SOW, field_329: PROJECT, field_678: ME } });
  check('an empty connection carrier is not sent; one holding a pick is sent as the id',
    ['field_687' in calls[0].body, calls[0].body.field_2142], [false, SOW]);
  check('the created record shows author + date: no second write, one refetch, the form is cleared',
    [calls.length, fetched, ta.value, status()], [1, 1, '', 'Note saved.']);

  // 2. Someone else picked in the (hidden) Account list: the author is still the person logged in.
  form.querySelector('#view_4162-field_678').value = OTHER;
  form.querySelector('input.connection[name="field_678"]').value = encodeURIComponent(JSON.stringify([OTHER]));
  ta.value = 'Second note.';
  save();
  check('a value sitting in the Account input never replaces the logged-in user', calls[1].body.field_678, ME);
  form.querySelector('#view_4162-field_678').value = '';
  form.querySelector('input.connection[name="field_678"]').value = '%5B%5D';

  // 3. Knack takes the POST but stores no author: the grid write follows.
  calls.length = 0; fetched = 0;
  respond = c => c.type === 'POST' ? { record: { id: 'new2', field_678_raw: [], field_327_raw: { date: NOW.date } } }
    : { record: { id: 'new2', field_678_raw: [{ id: ME, identifier: 'Me' }] } };
  ta.value = 'Third note.';
  save();
  check('a created record with no author gets it through the notes grid (only what is missing), then the refetch',
    [calls.length, calls[1], fetched],
    [2, { url: '/view_4135/new2', type: 'PUT', body: { field_678: ME } }, 1]);
  check('and nothing is reported when that write lands', status(), 'Note saved.');

  // 4. The grid ignores the write too: said in the status line, not only the console.
  calls.length = 0;
  respond = c => c.type === 'POST' ? { record: { id: 'new3', field_678_raw: [], field_327_raw: { date: NOW.date } } }
    : { record: { id: 'new3', field_678_raw: [] } };
  ta.value = 'Fourth note.';
  save();
  check('a note that still has no author is reported where the user is looking',
    [calls.length, /without its author/.test(status()), /ClickUp and Slack/.test(status())], [2, true, true]);

  // 5. The follow-up write fails outright.
  calls.length = 0;
  respond = c => c.type === 'POST' ? { record: { id: 'new4', field_678_raw: [], field_327_raw: { date: NOW.date } } } : { fail: 403 };
  ta.value = 'Fifth note.';
  save();
  check('a refused follow-up write is reported the same way', [calls.length, /without its author/.test(status())], [2, true]);

  console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS');
  process.exit(fails ? 1 : 0);
}, 300);
