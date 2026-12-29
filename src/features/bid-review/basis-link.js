/*** BID REVIEW — BASIS BID → SOW LINK ***/
/**
 * When a bid becomes a SOW's basis (SOW field_2942 → bid package), also put
 * that SOW on the bid's REL_scopes of work (field_2387, object_115 → object_106,
 * many-to-many). Micah, 2026-12-29: "When a bid is selected as the basis for
 * a scope of work, we should also create the link between the scope of work
 * and the bid." Make 05.08 (bid submit) passes field_2387 to 06.02 as the SOW
 * to sync; a bid with no link skipped the SOW sync and the AE's scope message
 * (J&P bids 582 / 583).
 *
 * Rules:
 *  - ADD only, never replace and never remove: read the bid fresh through the
 *    bid grid (view_3573), append the SOW at the END (05.08 maps the first SOW,
 *    so the existing first link stays first), PUT the whole list. A failed or
 *    unreadable read writes nothing (it could wipe other links).
 *  - One link write at a time (two SOWs picking the same bid would otherwise
 *    overwrite each other's read-modify-write).
 *  - Skip the K1 sentinel, the request-K2 choice, a cleared basis and the
 *    synthetic no-SOW grid id.
 *  - A write that does not land says so in a toast: a silent missing link is
 *    the bug being fixed.
 *
 * Writes: SCW.bidBasisLink.link(sowId, pkgId) → Promise<{ ok, status, already }>
 */
(function () {
  'use strict';

  window.SCW = window.SCW || {};
  var HEX = /^[a-f0-9]{24}$/i;
  var RETRY = { attempts: 4, baseMs: 1200, jitterMs: 400 };

  function cfg() {
    var c = (window.SCW.bidReview && window.SCW.bidReview.CONFIG) || {};
    return {
      view:  c.bidPackagesViewKey || 'view_3573',
      field: 'field_2387'
    };
  }
  function toast(msg, type) {
    var br = window.SCW.bidReview;
    if (br && typeof br.renderToast === 'function') { try { br.renderToast(msg, type); return; } catch (e) {} }
    if (type === 'error') console.warn('[scw-basis-link] ' + msg);
  }
  function unwrap(r) { return (r && r.record) ? r.record : r; }
  function idsOf(rec, field) {
    if (!rec) return null;
    var raw = rec[field + '_raw'];
    if (Array.isArray(raw)) {
      var out = [];
      for (var i = 0; i < raw.length; i++) {
        var id = raw[i] && (raw[i].id || raw[i]);
        if (typeof id === 'string' && id) out.push(id);
      }
      return out;
    }
    if (raw && raw.id) return [raw.id];
    // No _raw: read the ids off the formatted cell's connection spans.
    if (typeof rec[field] === 'string') {
      var m = rec[field].match(/class="([a-f0-9]{24})"/gi) || [];
      return m.map(function (x) { return x.replace(/^class="|"$/g, ''); });
    }
    if (rec[field] == null && !(field in rec) && !((field + '_raw') in rec)) return null; // field not served
    return [];
  }
  function transient(s) { s = Number(s) || 0; return s === 0 || s === 408 || s === 429 || s >= 500; }
  function call(opts) {
    return new Promise(function (resolve, reject) {
      function go(n) {
        var p;
        try { p = window.SCW.knackAjax(opts); } catch (e) { reject({ status: 0 }); return; }
        if (!p || typeof p.then !== 'function') { reject({ status: 0 }); return; }
        p.then(function (r) { resolve(unwrap(r)); }, function (xhr) {
          var st = xhr && xhr.status;
          if (n < RETRY.attempts && transient(st)) {
            setTimeout(function () { go(n + 1); },
              RETRY.baseMs * Math.pow(2, n - 1) + Math.random() * RETRY.jitterMs);
            return;
          }
          reject(xhr || { status: 0 });
        });
      }
      go(1);
    });
  }
  /** Keep the page's own copy of the bid in step, so the soft default and the
   *  sibling-SOW gate read the link without a refetch. */
  function patchLocal(view, field, pkgId, rec) {
    try {
      var v = window.Knack && Knack.views && Knack.views[view];
      var models = (v && v.model && v.model.data && v.model.data.models) || [];
      for (var i = 0; i < models.length; i++) {
        var m = models[i];
        if (!m || (m.id !== pkgId && !(m.attributes && m.attributes.id === pkgId))) continue;
        var a = m.attributes || m;
        a[field + '_raw'] = rec[field + '_raw'] || a[field + '_raw'];
        if (rec[field] != null) a[field] = rec[field];
      }
    } catch (e) { /* best effort */ }
  }

  var chain = Promise.resolve();

  function linkNow(sowId, pkgId) {
    var c = cfg();
    if (!(window.SCW.knackAjax && window.SCW.knackRecordUrl)) return Promise.resolve({ ok: false, status: 0, skipped: true });
    var url = window.SCW.knackRecordUrl(c.view, pkgId);
    return call({ url: url, type: 'GET', cache: false }).then(function (rec) {
      var ids = idsOf(rec, c.field);
      if (ids === null) {
        console.warn('[scw-basis-link] ' + c.view + ' did not return ' + c.field + ' for bid ' + pkgId + ' — nothing written');
        throw { status: 0, why: 'unreadable' };
      }
      if (ids.indexOf(sowId) !== -1) return { ok: true, already: true };
      var body = {};
      body[c.field] = ids.concat([sowId]);
      return call({ url: url, type: 'PUT', data: JSON.stringify(body) }).then(function (out) {
        var after = idsOf(out, c.field);
        if (after && after.indexOf(sowId) === -1) throw { status: 200, why: 'not-applied' };
        if (out) patchLocal(c.view, c.field, pkgId, out);
        return { ok: true, already: false };
      });
    });
  }

  function link(sowId, pkgId) {
    if (!sowId || !pkgId || !HEX.test(String(sowId)) || !HEX.test(String(pkgId))) {
      return Promise.resolve({ ok: false, skipped: true });
    }
    var run = chain.then(function () { return linkNow(sowId, pkgId); });
    chain = run.catch(function () {});   // one at a time; a failure never blocks the next
    return run.catch(function (err) {
      var st = (err && err.status) || 0;
      var why = err && err.why === 'not-applied'
        ? 'Knack did not apply it'
        : (err && err.why === 'unreadable' ? 'the bid could not be read' : 'HTTP ' + st);
      console.warn('[scw-basis-link] linking SOW ' + sowId + ' to bid ' + pkgId + ' failed:', why);
      toast('The basis is saved, but the bid is not linked to this SOW (' + why + '). ' +
        'Bid submissions will not sync this SOW until it is — pick the basis again or tell SCW ops.', 'error');
      return { ok: false, status: st, why: err && err.why };
    });
  }

  window.SCW.bidBasisLink = { link: link, _idsOf: idsOf, _retry: RETRY };
})();
/*** END BID REVIEW — BASIS BID → SOW LINK ***/
