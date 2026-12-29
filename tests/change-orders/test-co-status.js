// SCW.coStatus (co-status.js): the 2026-12-29 rename. Old and new stored names
// resolve to one key; every key has a name, a definition and the Sub's line;
// the legend highlights the current status and states the Sub rule.
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>');
const window = dom.window;
window.SCW = {};
const cs = require('../_co-status.js')(window);
let failed = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}

const pairs = {
  'Draft': 'draft', 'Pending Sub Pricing': 'pricing', 'With Sub for Pricing': 'pricing',
  'Ops Review': 'review', 'SCW Review': 'review', 'Issued': 'sent', 'Sent to Client': 'sent',
  'Accepted': 'approved', 'Approved': 'approved', 'Void': 'withdrawn', 'Withdrawn': 'withdrawn',
  'Rejected by SCW': 'rejected', 'Declined': 'declined', 'Declined by Client': 'declined',
  '<span>Ops Review</span>': 'review', '': '', 'Something else': ''
};
check('old and new names resolve to the same key', Object.keys(pairs).map(k => cs.key(k)), Object.values(pairs));
check('an old Void with a "Rejected by SCW:" reason is rejected', cs.key('Void', 'Rejected by SCW: too expensive'), 'rejected');
check('labels show the new names for old values',
  ['Pending Sub Pricing', 'Ops Review', 'Issued', 'Accepted', 'Declined', 'Void'].map(s => cs.label(s)),
  ['With Sub for Pricing', 'SCW Review', 'Sent to Client', 'Approved', 'Declined by Client', 'Withdrawn']);
check('steps 0..4 for the open stages, -1 for closed / unknown',
  ['Draft', 'With Sub for Pricing', 'SCW Review', 'Sent to Client', 'Approved', 'Withdrawn', 'Declined', ''].map(s => cs.step(s)),
  [0, 1, 2, 3, 4, -1, -1, -1]);
check('closed / approved / settled', [cs.isClosed('Void'), cs.isClosed('Rejected by SCW'), cs.isClosed('Issued'),
  cs.isApproved('Accepted'), cs.isSettled('Approved'), cs.isSettled('Declined by Client'), cs.isSettled('SCW Review')],
  [true, true, false, true, true, true, false]);
check('every status has a definition and a Sub line; only Approved says go ahead',
  cs.LIST.map(r => [!!r.def, /go ahead/i.test(r.sub)]),
  cs.LIST.map(r => [true, r.key === 'approved']));
check('title = name — definition', cs.title('Issued'), 'Sent to Client — The agreement is out for the client’s signature.');
const host = window.document.createElement('div');
host.innerHTML = cs.legendHtml('Ops Review', true);
check('legend: closed by default, the rule, eight rows, the current one marked, Sub lines shown',
  [host.querySelector('details').open, /Only Approved means the work may be done/.test(host.textContent),
   host.querySelectorAll('dt').length, host.querySelector('dt.is-cur').textContent, /don’t start this work/.test(host.textContent)],
  [false, true, 8, 'SCW Review', true]);
console.log(failed ? 'RESULT: ' + failed + ' FAILED' : 'RESULT: all passed');
process.exit(failed ? 1 : 0);
