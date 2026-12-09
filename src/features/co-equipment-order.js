/*** CO EQUIPMENT ORDER — "create an equipment order?" on the no-signature approvals ***/
/**
 * 2026-12-09 (Polyguard SW2188CO): a change order approved through "Authorize as not
 * billable" ran 13.06b, which called 11.06 (equipment order). 11.06 stopped only because
 * the acceptance had no contact (field_1089): nobody signs on that path. It does not check
 * price or billability, so with a contact it would have ordered 33 cameras + 30 mounts
 * that were already on site. "Approve without client signature" has the same missing
 * contact, so a billable CO approved that way that DOES need equipment silently got none.
 *
 * Both no-signature windows now ask:
 *   - "Are we shipping equipment for this change order?" (default Yes; off, with a note,
 *     when no line would be ordered), sent as `createEquipmentOrder`;
 *   - the client contact (required on Approve without signature; required on the
 *     not-billable path only when an order is created), sent as `contactId` / `contactName`.
 * Every CO approval also sends `approvalPath`: 'signed' | 'no-signature' | 'not-billable'.
 *
 * This module holds the pieces both windows share:
 *   countOrderLines(records)  — the lines 11.06 would order: a product (field_1949), qty > 0
 *                               (field_1964), bucket not Services / Assumptions (field_2219),
 *                               CO action not Remove (field_2965).
 *   buildToggle(count)        — the Yes / No block.
 *   loadContacts(sowId, cb)   — the project's contacts off view_4124 ("CORE_contacts" on
 *                               Preview Proposal), from the page's own model when the grid is
 *                               on the page, else by that page's address with the SOW as its
 *                               record (the cross-page read proven on view_4166).
 */
(function () {
  'use strict';

  window.SCW = window.SCW || {};
  var STYLE_ID = 'scw-co-equip-order-css';

  var CONFIG = {
    fields: {
      product: 'field_1949',
      qty:     'field_1964',
      bucket:  'field_2219',
      action:  'field_2965'
    },
    skipBuckets: ['6977caa7f246edf67b52cbcd',   // Other Services
                  '697b7a023a31502ec68b3303'],  // Assumptions
    contacts: {
      view:   'view_4124',
      scene:  'scene_1096',
      crumb:  'proposal_id',
      name:   'field_198',
      email:  'field_196',
      phone:  'field_195',
      timeoutMs: 8000
    }
  };

  function plain(v) {
    return String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function ids(rec, fk) {
    var raw = rec && rec[fk + '_raw'];
    if (!raw) return [];
    if (!Array.isArray(raw)) raw = [raw];
    var out = [];
    for (var i = 0; i < raw.length; i++) if (raw[i] && raw[i].id) out.push(raw[i].id);
    return out;
  }
  function num(rec, fk) {
    var raw = rec && rec[fk + '_raw'];
    var n = typeof raw === 'number' ? raw : parseFloat(plain(raw != null ? raw : rec && rec[fk]).replace(/[$,\s]/g, ''));
    return isNaN(n) ? null : n;
  }

  /** The lines 11.06 would put on an equipment order. */
  function isOrderLine(rec) {
    var F = CONFIG.fields;
    if (!rec || !ids(rec, F.product).length) return false;
    var q = num(rec, F.qty);
    if (q != null && q <= 0) return false;
    var b = ids(rec, F.bucket);
    for (var i = 0; i < b.length; i++) if (CONFIG.skipBuckets.indexOf(b[i]) >= 0) return false;
    var act = plain(rec[F.action + '_raw'] != null && typeof rec[F.action + '_raw'] !== 'object'
      ? rec[F.action + '_raw'] : rec[F.action]);
    if (/remove/i.test(act)) return false;
    return true;
  }
  function countOrderLines(records) {
    var n = 0;
    for (var i = 0; i < (records || []).length; i++) if (isOrderLine(records[i])) n++;
    return n;
  }
  function modelRecords(viewKey) {
    try {
      var v = window.Knack && Knack.views && Knack.views[viewKey];
      var ms = (v && v.model && v.model.data && v.model.data.models) || [];
      return ms.map(function (m) { return m.attributes || m; });
    } catch (e) { return []; }
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = [
      '.scw-co-eo{border:1px solid #cbd5e1;border-radius:8px;padding:9px 11px;margin:0 0 12px;background:#f8fafc;',
      '  font:400 12.5px/1.45 system-ui,-apple-system,sans-serif;color:#334155;text-align:left;}',
      '.scw-co-eo__q{font-weight:600;color:#1e293b;margin-bottom:6px;}',
      '.scw-co-eo__opts{display:flex;gap:16px;flex-wrap:wrap;}',
      '.scw-co-eo__opts label{display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:600;}',
      '.scw-co-eo__opts input{margin:0;accent-color:#0f4c75;}',
      '.scw-co-eo__n{margin-top:5px;color:#475569;}',
      '.scw-co-eo--none .scw-co-eo__opts{opacity:.55;pointer-events:none;}',
      '.scw-co-eo__contact{margin-top:9px;}',
      '.scw-co-eo__contact select{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:6px 7px;',
      '  border:1px solid #cbd5e1;border-radius:6px;background:#fff;font:400 12.5px/1.3 system-ui,sans-serif;color:#1e293b;}'
    ].join('\n');
    document.head.appendChild(s);
  }

  /**
   * The Yes / No block. Returns { element, value() → true|false, onChange(fn) }.
   * count 0 → "No equipment lines — no order will be created", value() false, disabled.
   */
  function buildToggle(count, opts) {
    injectStyles();
    opts = opts || {};
    var none = !(count > 0);
    var name = 'scw-co-eo-' + Math.random().toString(36).slice(2, 8);
    var el = document.createElement('div');
    el.className = 'scw-co-eo' + (none ? ' scw-co-eo--none' : '');
    el.setAttribute('data-scw-co-eo', '');
    el.innerHTML =
      '<div class="scw-co-eo__q">Are we shipping equipment for this change order? Create an equipment order.</div>' +
      '<div class="scw-co-eo__opts">' +
        '<label><input type="radio" name="' + name + '" value="yes"' + (none ? ' disabled' : ' checked') + '> Yes, create an equipment order</label>' +
        '<label><input type="radio" name="' + name + '" value="no"' + (none ? ' disabled checked' : '') + '> No equipment order</label>' +
      '</div>' +
      '<div class="scw-co-eo__n" data-scw-co-eo-n>' + (none
        ? 'No equipment lines — no order will be created.'
        : count + ' equipment ' + (count === 1 ? 'line' : 'lines') + ' would be ordered' +
          (opts.whereNote ? ' ' + esc(opts.whereNote) : '') + '.') + '</div>';
    var listeners = [];
    el.addEventListener('change', function () { listeners.forEach(function (f) { f(api.value()); }); });
    var api = {
      element: el,
      count: count || 0,
      value: function () {
        if (none) return false;
        var c = el.querySelector('input[value="yes"]');
        return !!(c && c.checked);
      },
      onChange: function (fn) { listeners.push(fn); }
    };
    return api;
  }

  function contactFrom(rec) {
    var C = CONFIG.contacts;
    var nr = rec[C.name + '_raw'];
    var name = (nr && typeof nr === 'object')
      ? [nr.title, nr.first, nr.middle, nr.last].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
      : plain(nr != null ? nr : rec[C.name]);
    var er = rec[C.email + '_raw'];
    var email = (er && typeof er === 'object') ? String(er.email || '').trim() : plain(er != null ? er : rec[C.email]);
    var pr = rec[C.phone + '_raw'];
    var phone = (pr && typeof pr === 'object') ? String(pr.formatted || pr.full || '').trim() : plain(pr != null ? pr : rec[C.phone]);
    return { id: rec.id, name: name, email: email, phone: phone };
  }

  /** cb(err, [{ id, name, email, phone }]) — the project's contacts. */
  function loadContacts(sowId, cb) {
    var C = CONFIG.contacts;
    var onPage = window.Knack && Knack.views && Knack.views[C.view];
    if (onPage) {
      var recs = modelRecords(C.view).filter(function (r) { return r && r.id; });
      cb(null, recs.map(contactFrom));
      return;
    }
    if (!sowId || !window.Knack || !Knack.api_url) { cb({ status: 'no-sow' }); return; }
    var url = Knack.api_url + '/v1/scenes/' + C.scene + '/views/' + C.view +
      '/records?format=both&rows_per_page=1000&' + encodeURIComponent(C.crumb) + '=' + encodeURIComponent(sowId);
    var done = false;
    var timer = setTimeout(function () { if (!done) { done = true; cb({ status: 'timeout' }); } }, C.timeoutMs);
    var opts = {
      url: url, type: 'GET', cache: false,
      success: function (resp) {
        if (done) return;
        done = true; clearTimeout(timer);
        var recs = (resp && resp.records) || [];
        cb(null, recs.filter(function (r) { return r && r.id; }).map(contactFrom));
      },
      error: function (xhr) {
        if (done) return;
        done = true; clearTimeout(timer);
        cb({ status: xhr && xhr.status });
      }
    };
    if (SCW.knackAjax) SCW.knackAjax(opts);
    else if (window.$ && $.ajax) $.ajax(opts);
    else { done = true; clearTimeout(timer); cb({ status: 0 }); }
  }

  /**
   * A contact <select> block. Returns { element, value() → {id,name,email,phone}|null, setContacts(list|null, errText) }.
   */
  function buildContactPicker(label) {
    injectStyles();
    var el = document.createElement('label');
    el.className = 'scw-co-eo__contact';
    el.innerHTML = '<span class="scw-co-eo__q"></span><select disabled><option value="">Loading contacts…</option></select>';
    el.querySelector('.scw-co-eo__q').textContent = label;
    var sel = el.querySelector('select');
    var list = [];
    return {
      element: el,
      select: sel,
      setContacts: function (contacts, errText) {
        list = contacts || [];
        sel.innerHTML = '';
        var ph = document.createElement('option');
        ph.value = '';
        ph.textContent = errText || (list.length ? '— choose a contact —' : 'No contacts on this project');
        sel.appendChild(ph);
        list.forEach(function (c) {
          var o = document.createElement('option');
          o.value = c.id;
          o.textContent = [c.name, c.email].filter(Boolean).join(' — ') || c.id;
          sel.appendChild(o);
        });
        sel.disabled = !list.length;
      },
      value: function () {
        for (var i = 0; i < list.length; i++) if (list[i].id === sel.value) return list[i];
        return null;
      }
    };
  }

  SCW.coEquipOrder = {
    CONFIG: CONFIG,
    isOrderLine: isOrderLine,
    countOrderLines: countOrderLines,
    countOnView: function (viewKey) { return countOrderLines(modelRecords(viewKey)); },
    buildToggle: buildToggle,
    loadContacts: loadContacts,
    buildContactPicker: buildContactPicker
  };
})();
/*** END CO EQUIPMENT ORDER ***/
