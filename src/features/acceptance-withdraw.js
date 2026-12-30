/*** FEATURE: Withdraw an acceptance (ops, DEPLOY acceptances card) *********
 *
 * 2026-12-30 — "we need a withdraw function and status for these
 * acceptances". A proposal accepted twice (65428215720), a CO re-issued
 * while its first agreement still sits unsigned: the acceptance record, its
 * eSignatures request and its Xero invoices stay live, and nothing on the
 * page could take them back. This module is the ops "Withdraw acceptance…"
 * window the acceptance card (acceptance-card.js, view_3914 on DEPLOY)
 * opens from a row. It writes NOTHING itself: one POST to
 * SCW.CONFIG.MAKE_ACCEPTANCE_WITHDRAW_WEBHOOK, and Make does the rest:
 *
 *   1. re-read the acceptance; refuse when it is signed, paid, approved
 *      without a signature, not billable, or already withdrawn;
 *   2. find its Xero invoices (equipment: field_2758; installation:
 *      field_3338, else by reference, exactly one match) and refuse when
 *      either carries a payment or the match is ambiguous;
 *   3. withdraw the eSignatures request (field_1843);
 *   4. void the unpaid invoices;
 *   5. write FLAG_withdrawn field_3334 = Yes, INPUT_withdrawn reason
 *      field_3335, DATE_withdrawn field_3336, SYS_withdrawn by field_3337;
 *   6. a change order's status goes back to SCW Review only when this was
 *      the CO's newest acceptance;
 *   7. post in the project's Slack thread. The client is NOT emailed and
 *      the Sub is NOT notified (decided 2026-12-30).
 *
 * Payload: { stepId: 'withdraw-acceptance', acceptanceId, proposalId,
 *   proposalLabel, changeOrder, contractId, reason, withdrawnBy {name,email},
 *   source, sentAt }
 * Reply: 200 { ok: true, steps: { agreement, invoices: [...] } } — or
 *   { ok: false, error: 'signed' | 'paid' | 'approved' | 'withdrawn' |
 *   'ambiguous-invoice' | …, message }. The row flips only on Make's own
 *   { ok: true }; a bare "Accepted" means the scenario is off.
 *
 * Gate: the hook (PLACEHOLDER = no button anywhere) and
 * ACCEPTANCE_WITHDRAW_PREVIEW_EMAILS (empty = every ops login).
 ****************************************************************************/
(function () {
  'use strict';

  window.SCW = window.SCW || {};
  var STYLE_ID = 'scw-acpt-wd-css';

  function cfg() { return (window.SCW && SCW.CONFIG) || {}; }
  function hook() {
    var url = cfg().MAKE_ACCEPTANCE_WITHDRAW_WEBHOOK || '';
    return (url && !/PLACEHOLDER/.test(url)) ? url : '';
  }
  function who() {
    try {
      var u = (typeof Knack !== 'undefined' && typeof Knack.getUserAttributes === 'function')
        ? Knack.getUserAttributes() : null;
      if (!u || typeof u !== 'object') return {};
      var n = u.name;
      if (n && typeof n === 'object') n = ((n.first || '') + ' ' + (n.last || '')).trim();
      return { id: u.id || '', name: n || '', email: u.email || '' };
    } catch (e) { return {}; }
  }
  /** The button shows: the hook is set and the login is on the preview list
   *  (empty list = every login that sees the ops card). */
  function allowed() {
    if (!hook()) return false;
    var list = cfg().ACCEPTANCE_WITHDRAW_PREVIEW_EMAILS || [];
    if (!list.length) return true;
    var em = String(who().email || '').toLowerCase();
    for (var i = 0; i < list.length; i++) {
      if (String(list[i]).toLowerCase() === em) return true;
    }
    return false;
  }
  /** Only an acceptance nothing has happened on yet: no signature, no
   *  no-signature approval, no payment, not withdrawn already. */
  function eligible(s) {
    return !!s && !s.signed && !s.noSig && !s.notBill && !s.paid && !s.withdrawn;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function injectCss() {
    if (document.getElementById(STYLE_ID)) return;
    var css =
      '.scw-acpt-wd-ovl{position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:100000;' +
        'display:flex;align-items:center;justify-content:center;padding:16px}' +
      '.scw-acpt-wd{background:#fff;border-radius:10px;border-top:4px solid #b91c1c;max-width:520px;' +
        'width:100%;box-shadow:0 20px 50px rgba(0,0,0,.25);padding:20px 22px;font-size:14px;color:#1f2937}' +
      '.scw-acpt-wd__title{font-size:17px;font-weight:700;margin:0 0 2px}' +
      '.scw-acpt-wd__sub{color:#64748b;font-size:13px;margin-bottom:12px}' +
      '.scw-acpt-wd__lbl{display:block;font-weight:600;font-size:12px;text-transform:uppercase;' +
        'letter-spacing:.04em;color:#475569;margin:12px 0 4px}' +
      '.scw-acpt-wd__note{width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:6px;' +
        'padding:8px;font:inherit;resize:vertical}' +
      '.scw-acpt-wd__list{margin:0;padding-left:18px;line-height:1.5}' +
      '.scw-acpt-wd__list li{margin:2px 0}' +
      '.scw-acpt-wd__err{margin-top:10px;color:#b91c1c;font-size:13px}' +
      '.scw-acpt-wd__btns{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}' +
      '.scw-acpt-wd__btn{border-radius:6px;padding:8px 14px;font-weight:600;cursor:pointer;' +
        'border:1px solid #cbd5e1;background:#fff;color:#1f2937}' +
      '.scw-acpt-wd__btn--go{background:#b91c1c;border-color:#b91c1c;color:#fff}' +
      '.scw-acpt-wd__btn[disabled]{opacity:.6;cursor:progress}';
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = css;
    document.head.appendChild(st);
  }

  function post(payload) {
    return fetch(hook(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (resp) {
      return resp.text().then(function (txt) {
        var body = null;
        try { body = txt ? JSON.parse(txt) : null; } catch (e) { body = null; }
        if (resp.ok && body && body.ok === true) return { ok: true, body: body };
        if (body && body.ok === false) {
          return { ok: false, refresh: true, message: refusal(body) };
        }
        if (resp.ok) {
          return { ok: false, refresh: true, message: 'Sent, but Make did not confirm the withdraw. ' +
            'Reload the page in a minute to see whether it went through before trying again.' };
        }
        return { ok: false, message: 'Could not withdraw the acceptance (HTTP ' + resp.status + '). Try again.' };
      });
    }, function (e) {
      return { ok: false, message: 'Could not reach Make: ' + (e && e.message ? e.message : e) + '. Try again.' };
    });
  }
  function refusal(body) {
    var why = {
      signed: 'The agreement is signed, so this acceptance stands. Changes need a change order.',
      paid: 'An invoice on this acceptance has a payment on it. Nothing was withdrawn; sort the payment out in Xero first.',
      approved: 'This acceptance was approved without a signature, so it stands.',
      withdrawn: 'This acceptance is already withdrawn.',
      'ambiguous-invoice': 'This acceptance stores no invoice id, but Xero has an invoice for this quote. Make did not guess whose it is. Nothing was withdrawn; sort it out in Xero by hand.'
    }[body.error];
    return why || (body.message ? String(body.message) : 'Make refused the withdraw (' + (body.error || 'no reason given') + ').');
  }

  /** The window. info: { acceptanceId, proposalId, proposalLabel,
   *  changeOrder, contractId, hasInvoice }. onDone(body) after Make's
   *  { ok: true }; onRefresh() after a refusal that means the row changed. */
  function open(info, onDone, onRefresh) {
    if (!allowed() || !info || !info.acceptanceId) return null;
    injectCss();
    var old = document.querySelector('.scw-acpt-wd-ovl');
    if (old) old.remove();
    var ovl = document.createElement('div');
    ovl.className = 'scw-acpt-wd-ovl';
    var happens =
      '<li>The acceptance is marked <b>Withdrawn</b> with your reason. The record stays for history.</li>' +
      (info.contractId
        ? '<li>The e-signature request is withdrawn, so it can no longer be signed.</li>'
        : '<li>There is no e-signature request on record to withdraw.</li>') +
      (info.hasInvoice
        ? '<li>Its unpaid Xero invoices (equipment and installation) are voided. If either has a payment, nothing happens and you are told.</li>'
        : '<li>No Xero invoice is linked. If Xero still has an invoice for this quote, Make stops and nothing is withdrawn (sort it out in Xero by hand).</li>') +
      (info.changeOrder
        ? '<li>If this was the change order\u2019s current agreement, the change order goes back to <b>SCW Review</b>.</li>'
        : '<li>Nothing else on the project changes.</li>') +
      '<li>The project\u2019s Slack thread is told. The client is not emailed and the Sub is not notified.</li>' +
      '<li>It stops counting as accepted: totals, the Paperwork tile and the Accept button ignore it.</li>';
    ovl.innerHTML =
      '<div class="scw-acpt-wd" role="dialog" aria-modal="true">' +
        '<div class="scw-acpt-wd__title">Withdraw this acceptance?</div>' +
        '<div class="scw-acpt-wd__sub">' + esc(info.proposalLabel || 'Proposal') + '</div>' +
        '<label class="scw-acpt-wd__lbl">Why (required)' +
          '<textarea class="scw-acpt-wd__note" rows="3" placeholder="' +
            esc('e.g. Accepted twice by mistake; keeping the other one.') + '"></textarea></label>' +
        '<div class="scw-acpt-wd__lbl">What happens</div>' +
        '<ul class="scw-acpt-wd__list">' + happens + '</ul>' +
        '<div class="scw-acpt-wd__err" hidden></div>' +
        '<div class="scw-acpt-wd__btns">' +
          '<button type="button" class="scw-acpt-wd__btn" data-wd="cancel">Keep it</button>' +
          '<button type="button" class="scw-acpt-wd__btn scw-acpt-wd__btn--go" data-wd="go">Withdraw acceptance</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(ovl);
    var note = ovl.querySelector('.scw-acpt-wd__note');
    var errEl = ovl.querySelector('.scw-acpt-wd__err');
    var go = ovl.querySelector('[data-wd="go"]');
    var sending = false;
    function err(m) { errEl.hidden = !m; errEl.textContent = m || ''; }
    function close() { if (!sending && ovl.parentNode) ovl.parentNode.removeChild(ovl); }
    setTimeout(function () { try { note.focus(); } catch (e) { /* jsdom */ } }, 0);
    ovl.addEventListener('click', function (e) {
      if (sending) return;
      if (e.target === ovl) { close(); return; }
      var b = e.target.closest && e.target.closest('[data-wd]');
      if (!b) return;
      if (b.getAttribute('data-wd') === 'cancel') { close(); return; }
      var reason = (note.value || '').trim();
      if (!reason) { err('Say why: the reason is kept on the record and posted in Slack.'); return; }
      err('');
      sending = true;
      go.disabled = true;
      go.textContent = 'Withdrawing\u2026';
      var u = who();
      post({
        stepId: 'withdraw-acceptance',
        acceptanceId: info.acceptanceId,
        proposalId: info.proposalId || '',
        proposalLabel: info.proposalLabel || '',
        changeOrder: !!info.changeOrder,
        contractId: info.contractId || '',
        reason: reason,
        withdrawnBy: { name: u.name || '', email: u.email || '' },
        source: 'acceptance-card',
        sentAt: new Date().toISOString()
      }).then(function (r) {
        sending = false;
        if (r.ok) {
          close();
          if (typeof onDone === 'function') onDone(r.body);
          return;
        }
        go.disabled = false;
        go.textContent = 'Withdraw acceptance';
        err(r.message);
        if (r.refresh && typeof onRefresh === 'function') onRefresh();
      });
    });
    return ovl;
  }

  SCW.acceptanceWithdraw = { allowed: allowed, eligible: eligible, open: open, _post: post };
})();
/*** END FEATURE: Withdraw an acceptance ************************************/
