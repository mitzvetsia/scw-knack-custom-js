// jsdom smoke test: client portal + System Setup Questionnaire fixes (2026-12-11, Romo).
//  - customer-questionnaire.js: photo rail capped at 3 + "+N more", lightbox pages through all
//  - customer-questionnaire-scene.js: lock banner never claims a sign-off with none on view_4047;
//    empty view_4047 hidden; keyword description hidden; customer back link → client portal
//  - client-questionnaire-list.js: empty state card; pending / submitted split when STATUS is served
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
let fails = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
}
function load(dom, files, extra) {
  const { window } = dom;
  global.window = window; global.document = window.document;
  const handlers = {};
  const jq = function () { return jqObj; };
  const jqObj = { on() { return jqObj; }, off() { return jqObj; }, trigger() { return jqObj; }, ready(fn) { if (fn) fn(); return jqObj; }, length: 0 };
  window.$ = jq; global.$ = jq;
  window.SCW = Object.assign({
    onViewRender(v, fn) { (handlers[v] = handlers[v] || []).push(fn); },
    onSceneRender() {}, isInternalUser() { return false; }
  }, extra || {});
  global.SCW = window.SCW;
  window.Knack = { views: {}, getUserAttributes() { return { email: 'tim@client.com' }; } };
  global.Knack = window.Knack;
  for (const f of files) {
    new Function('window', 'document', '$', 'Knack', 'SCW', fs.readFileSync(path.join(__dirname, '../../src/features/', f), 'utf8'))(window, window.document, jq, window.Knack, window.SCW);
  }
  return handlers;
}
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  // ── 1. Photo rail cap + lightbox paging ──
  {
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    load(dom, ['customer-questionnaire.js']);
    const cq = dom.window.SCW.customerQ;
    const list = Array.from({ length: 18 }, (_, i) => ({ id: 'p' + i, full: 'https://x/full' + i + '.jpg', thumb: 'https://x/t' + i + '.jpg' }));
    const host = dom.window.document.createElement('div');
    host.innerHTML = cq._photoStripHtml(list);
    const strip = host.firstChild;
    check('rail: 3 thumbnails + one "+N more" tile', [strip.querySelectorAll('img').length, strip.querySelectorAll('.scw-cq-photo-more').length, strip.querySelector('.scw-cq-photo-more').textContent], [3, 1, '+15 more']);
    check('rail: the strip still carries all 18 photos', cq._stripUrls(strip).length, 18);
    host.innerHTML = cq._photoStripHtml(list.slice(0, 3));
    check('rail: 3 photos → no "+N more" tile', host.querySelectorAll('.scw-cq-photo-more').length, 0);
    cq._openLightbox(list.map(p => p.full), 3);
    const lb = dom.window.document.querySelector('.scw-cq-lightbox');
    check('lightbox: opens at the "+N more" index (photo 4 of 18)', [lb.querySelector('img').getAttribute('src'), lb.querySelector('.scw-cq-lb-count').textContent], ['https://x/full3.jpg', '4 / 18']);
    lb.querySelector('.scw-cq-lb-next').click();
    check('lightbox: next pages forward', lb.querySelector('.scw-cq-lb-count').textContent, '5 / 18');
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    check('lightbox: arrow keys page back', lb.querySelector('.scw-cq-lb-count').textContent, '3 / 18');
    lb.querySelector('img').click();
    check('lightbox: a click on the photo closes it', !!dom.window.document.querySelector('.scw-cq-lightbox'), false);
    cq._openLightbox('https://x/one.jpg');
    check('lightbox: a single photo has no pager', !!dom.window.document.querySelector('.scw-cq-lb-nav'), false);
  }

  // ── 2. Questionnaire page (scene_1347) ──
  function scenePage(sig) {
    return '<!doctype html><html><body><div class="kn-back-link"><a href="#project-questionnaire">Back to Project Questionnaire</a></div>' +
      '<div id="kn-scene_1347">' +
      '<div id="view_4024" class="kn-view kn-details"><div class="view-header"><div class="kn-description">_oln</div></div>' +
      '<div class="kn-detail field_1772"><div class="kn-detail-body">' + sig.status + '</div></div></div>' +
      '<div id="view_4047" class="kn-view kn-details">' +
      '<div class="kn-detail field_1776"><div class="kn-detail-body">' + (sig.img ? '<img src="s.png">' : '') + '</div></div>' +
      '<div class="kn-detail field_1781"><div class="kn-detail-body">' + (sig.name || '') + '</div></div>' +
      '<div class="kn-detail field_1782"><div class="kn-detail-body">' + (sig.date || '') + '</div></div></div>' +
      '</div></body></html>';
  }
  {
    const dom = new JSDOM(scenePage({ status: 'PENDING TECH SUPPORT SIGNOFF' }));
    load(dom, ['customer-questionnaire-scene.js']);
    await wait(450);
    const d = dom.window.document;
    const sub = d.querySelector('.scw-cq-lock-sub');
    check('banner (Romo: tech support, no signature): no sign-off claimed', [!!sub, /sign-off received/i.test(sub && sub.textContent), sub && sub.textContent], [true, false, 'Submitted — with SCW for review. Contact your SCW representative if changes are needed.']);
    check('view_4047 with no signature / signer / date is hidden', d.getElementById('view_4047').classList.contains('scw-cq-signoff-empty'), true);
    check('keyword description "_oln" is hidden', d.querySelector('#view_4024 .kn-description').classList.contains('scw-cq-kw-desc'), true);
    const a = d.querySelector('.kn-back-link a');
    check('customer back link → client portal', [a.getAttribute('href'), a.textContent], ['#client-login', 'Back to Client Portal']);
  }
  {
    const dom = new JSDOM(scenePage({ status: 'PENDING PROJECT MANAGER SIGNOFF', img: true, name: 'Tim L', date: '12/08/2026' }));
    load(dom, ['customer-questionnaire-scene.js']);
    await wait(450);
    const d = dom.window.document;
    check('banner with a real sign-off names it and its date', d.querySelector('.scw-cq-lock-sub').textContent,
      'Client sign-off received on 12/08/2026 — with SCW for review. Contact your SCW representative if changes are needed.');
    check('view_4047 with a signature stays visible', d.getElementById('view_4047').classList.contains('scw-cq-signoff-empty'), false);
    check('complete status reads Completed', dom.window.SCW.cqScene.lockMessage('COMPLETE', false), 'Completed. Contact your SCW representative if changes are needed.');
    check('role lock keeps its own message', dom.window.SCW.cqScene.lockMessage('PENDING TECH SUPPORT SIGNOFF', true), 'Your role has view-only access to the project questionnaire.');
  }
  {
    const dom = new JSDOM(scenePage({ status: 'PENDING TECH SUPPORT SIGNOFF' }));
    load(dom, ['customer-questionnaire-scene.js'], { isInternalUser() { return true; } });
    await wait(450);
    const a = dom.window.document.querySelector('.kn-back-link a');
    check('staff keep the native back link', a.getAttribute('href'), '#project-questionnaire');
  }

  // ── 3. Client portal list (view_4145) ──
  function row(id, status, proposal) {
    return '<tr id="' + id + '">' +
      '<td class="kn-table-link"><a href="#client-login/install-system-setup-questionnairre-details/' + id + '/">view</a></td>' +
      '<td class="field_2936">' + (proposal ? '<span class="p1" data-kn="connection-value">SW1 | Q1</span>' : '&nbsp;') + '</td>' +
      '<td class="field_1768"><span class="q1" data-kn="connection-value">Q1</span></td>' +
      '<td class="field_1771"><span class="s1" data-kn="connection-value">Site ' + id.slice(-2) + '</span></td>' +
      '<td class="field_22"></td><td class="field_1770"></td>' +
      (status != null ? '<td class="field_1772">' + status + '</td>' : '') + '</tr>';
  }
  function listPage(rowsHtml, withStatus) {
    return '<!doctype html><html><body><div id="view_4145" class="kn-view"><div class="view-header"><h2>Please Complete…</h2>' +
      '<div class="kn-description">_oln=Quote</div></div><div class="kn-table-wrapper"><table>' +
      '<thead><tr><th>SOW_published proposal</th>' + (withStatus ? '<th class="field_1772">STATUS</th>' : '') + '</tr></thead><tbody>' +
      rowsHtml + '</tbody></table></div></div></body></html>';
  }
  {
    const dom = new JSDOM(listPage('<tr class="kn-tr-nodata"><td class="kn-td-nodata">No Pending System Setup Questionnaires</td></tr>'));
    load(dom, ['client-questionnaire-list.js']);
    await wait(260);
    const v = dom.window.document.getElementById('view_4145');
    check('empty: friendly card shown, native grid + description hidden (view class on)', [!!v.querySelector('[data-scw-cq-empty]'), v.classList.contains('scw-cq-on'), /Nothing needs your attention right now/.test(v.textContent)], [true, true, true]);
  }
  {
    const dom = new JSDOM(listPage(row('aaaaaaaaaaaaaaaaaaaaaa01', null, true) + row('aaaaaaaaaaaaaaaaaaaaaa02', null, false)));
    load(dom, ['client-questionnaire-list.js']);
    await wait(260);
    const v = dom.window.document.getElementById('view_4145');
    check('no STATUS column: today\'s cards, no sections', [v.querySelectorAll('.scw-cq-card').length, v.querySelectorAll('.scw-cq-sec').length, v.querySelectorAll('.scw-cq-cta').length], [2, 0, 2]);
  }
  {
    const dom = new JSDOM(listPage(
      row('aaaaaaaaaaaaaaaaaaaaaa01', 'PENDING CUSTOMER SIGNOFF', true) +
      row('aaaaaaaaaaaaaaaaaaaaaa02', 'PENDING TECH SUPPORT SIGNOFF', true) +
      row('aaaaaaaaaaaaaaaaaaaaaa03', 'COMPLETE', true), true));
    load(dom, ['client-questionnaire-list.js']);
    await wait(260);
    const v = dom.window.document.getElementById('view_4145');
    const secs = Array.from(v.querySelectorAll('.scw-cq-sec')).map(e => e.textContent);
    const done = Array.from(v.querySelectorAll('.scw-cq-card--done'));
    check('STATUS served: "Needs your input" then "Submitted"', secs, ['Needs your input', 'Submitted']);
    check('pending card keeps the Complete CTA', v.querySelector('.scw-cq-card:not(.scw-cq-card--done) .scw-cq-cta').textContent.replace(/\s+/g, ' ').trim(), 'Complete Your Questionnaire→');
    check('submitted cards: badges + "View your answers" to the details page', done.map(c => [c.querySelector('.scw-cq-badge').textContent, c.querySelector('.scw-cq-cta').textContent.replace(/→/, '').trim(), c.querySelector('.scw-cq-cta').getAttribute('href')]),
      [['Submitted · with SCW for review', 'View your answers', '#client-login/install-system-setup-questionnairre-details/aaaaaaaaaaaaaaaaaaaaaa02/'],
       ['Complete', 'View your answers', '#client-login/install-system-setup-questionnairre-details/aaaaaaaaaaaaaaaaaaaaaa03/']]);
  }
  {
    const dom = new JSDOM(listPage(row('aaaaaaaaaaaaaaaaaaaaaa02', 'COMPLETE', true), true));
    load(dom, ['client-questionnaire-list.js']);
    await wait(260);
    const v = dom.window.document.getElementById('view_4145');
    check('STATUS served, nothing pending: the friendly line under "Needs your input"', [!!v.querySelector('[data-scw-cq-empty]'), v.querySelectorAll('.scw-cq-card--done').length], [true, 1]);
  }
  console.log(fails ? 'RESULT: FAIL (' + fails + ')' : 'RESULT: PASS');
  process.exit(fails ? 1 : 0);
})();
