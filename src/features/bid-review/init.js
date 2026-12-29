/*** BID REVIEW — INITIALIZATION ***/
/**
 * Orchestrates the Bid Review Matrix feature:
 *   1. Binds to Knack view render
 *   2. Loads data → transforms → renders
 *   3. Installs a single delegated click handler for all actions
 *
 * Reads : SCW.bidReview.CONFIG, .injectStyles, .loadRawData,
 *         .buildState, .collectEligible, .renderMatrix,
 *         .showLoading, .submitAction, .renderToast
 * Writes: SCW.bidReview.refresh()
 */
(function () {
  'use strict';

  var ns  = (window.SCW.bidReview = window.SCW.bidReview || {});
  var CFG = ns.CONFIG;

  var INIT_FLAG = 'data-scw-bid-review-init';
  var CAM_READER_BUCKET_ID = '6481e5ba38f283002898113c';

  // Current state — kept in closure for the click handler
  var _state = null;
  var _mdfIdfRecords = [];  // MDF/IDF location records from view_3822

  // ── load → transform → render pipeline ──────────────────────

  function runPipeline() {
    // Hard scene gate — the matrix mount lives outside any scene
    // container (inserted as a sibling of view_44, the nav menu) so
    // Knack's scene swap doesn't clean it up. If a view-render event
    // for one of our watched views fires while the user is on a
    // sibling scene (e.g. Build SOWs on scene_1140 happens to share a
    // view key, or a stale render event drains late), bail before
    // creating the mount. The cleanup handler still runs on real
    // scene transitions to tear down any matrix that did sneak in.
    var sceneKey = (window.Knack && Knack.router && Knack.router.current_scene_key) || '';
    if (sceneKey && sceneKey !== CFG.sceneKey) {
      if (CFG.debug) {
        SCW.debug('[BidReview] runPipeline skipped — current scene', sceneKey,
          'is not', CFG.sceneKey);
      }
      return;
    }

    ns.showLoading();

    ns.loadRawData().then(function (raw) {
      _state = ns.buildState(raw.records, raw.sowItems || [], raw.bidPackages || []);
      ns._state = _state;
      _mdfIdfRecords = raw.mdfIdfRecords || [];

      if (CFG.debug) {
        SCW.debug('[BidReview] State built:',
          _state.sowGrids.length, 'SOW grids,',
          _state.allPackages.length, 'packages,',
          _mdfIdfRecords.length, 'MDF/IDF records');
      }

      // Rehydrate change request drafts from Knack BEFORE the mount gate —
      // with v2 owning the page renderMatrix returns null (v1 grid dead),
      // but the CR engine still needs its drafts for v2's pending cards.
      if (ns.changeRequests && ns.changeRequests.rehydrate) {
        ns.changeRequests.rehydrate(_state.sowGrids);
      }

      var mount = ns.renderMatrix(_state);
      if (!mount) return;   // v2 owns the page / wrong scene
      attachClickHandler(mount);
    }).fail(function (err) {
      console.error('[BidReview] Pipeline failed:', err);
      ns.renderToast('Failed to load comparison data', 'error');
    });
  }

  /** Silent refresh — re-fetches data and re-renders without the loading spinner. */
  var _silentRefreshRunning = false;

  // Off-DOM cache of moved wsTrs — populated by refreshSilently right
  // before it rebuilds the bid-review mount, drained by injectWorksheetCard
  // when reopenExpandedRows fires. This is what makes panel state survive a
  // refresh: direct-edit PUTs don\'t re-render view_3921 (so a fresh wsTr
  // never gets built there), but the wsTr already in the expand cell has
  // the user\'s changes — we just need to keep it alive across the rebuild.
  var _preservedCards = {};

  // Set when refreshSilently() is called while another run is in
  // flight. After the in-flight run finishes, we fire one more pass
  // so the latest server state — the whole reason the caller asked
  // for a refresh — actually lands in the UI. Without this, the
  // common race during Copy-to-SOW (polling refresh in flight when
  // the webhook success handler also calls refreshSilently()) drops
  // the success-driven refresh entirely and the grid stays showing
  // pre-Make state.
  var _silentRefreshQueued = false;

  function refreshSilently() {
    // Same scene gate as runPipeline — late silent-refresh callbacks
    // arriving after the user has navigated away should be a no-op.
    var sceneKey = (window.Knack && Knack.router && Knack.router.current_scene_key) || '';
    if (sceneKey && sceneKey !== CFG.sceneKey) {
      return $.Deferred().resolve().promise();
    }

    if (_silentRefreshRunning) {
      _silentRefreshQueued = true;
      return $.Deferred().resolve().promise();
    }
    _silentRefreshRunning = true;

    // Pluck every injected wsTr off the DOM and into the preserve cache
    // BEFORE renderMatrix wipes the mount. Detaching is enough — the
    // node stays in memory as long as we hold a reference.
    var ids = Object.keys(_expandedSowItems);
    for (var p = 0; p < ids.length; p++) {
      var pid = ids[p];
      var existing = document.querySelector(
        '.scw-bid-review__expand-row[data-expand-for="' + pid + '"] tr.scw-ws-row[id="' + pid + '"]'
      );
      if (existing) {
        existing.parentNode.removeChild(existing);
        _preservedCards[pid] = existing;
      }
    }

    return ns.loadRawData().then(function (raw) {
      _state = ns.buildState(raw.records, raw.sowItems || [], raw.bidPackages || []);
      ns._state = _state;
      _mdfIdfRecords = raw.mdfIdfRecords || [];
      var mount = ns.renderMatrix(_state);
      if (!mount) return;   // wrong scene — renderMatrix refused
      attachClickHandler(mount);
      reopenExpandedRows();
    }).fail(function (err) {
      if (CFG.debug) console.warn('[BidReview] Silent refresh failed:', err);
    }).always(function () {
      _silentRefreshRunning = false;
      // Drain a queued follow-up. Done after clearing the running
      // flag so the queued call actually proceeds. Only one queued
      // pass is kept (re-queuing during the follow-up resets the
      // flag again, so callers piling on still converge).
      if (_silentRefreshQueued) {
        _silentRefreshQueued = false;
        refreshSilently();
      }
    });
  }

  function reopenExpandedRows() {
    var ids = Object.keys(_expandedSowItems);
    for (var i = 0; i < ids.length; i++) {
      var sowItemId = ids[i];
      // Key can be a sow-item id (regular rows) or a bid record id
      // (bid-only rows), so match either attribute or bid-only rows
      // never reopen after a full refresh.
      var tr = document.querySelector(
        '.scw-bid-review__row[data-sow-item-id="' + sowItemId + '"], ' +
        '.scw-bid-review__row[data-row-id="' + sowItemId + '"]'
      );
      if (tr && tr.getAttribute('aria-expanded') !== 'true') {
        toggleRowExpand(tr);
      }
    }
    // Anything left in the cache had no destination row — drop it so
    // we don\'t leak DOM across rebuilds.
    _preservedCards = {};
  }

  // ── find a SOW grid from the current state ──────────────────

  function findSowGrid(sowId) {
    if (!_state) return null;
    for (var i = 0; i < _state.sowGrids.length; i++) {
      if (_state.sowGrids[i].sowId === sowId) return _state.sowGrids[i];
    }
    return null;
  }

  // Resolve the { grid, row, cell, pkgId } a CR button targets. The button's
  // data-row-id is matched first (within the button's SOW grid, then any
  // grid), but a bid item whose "source of truth" SOW line item lives on a
  // DIFFERENT SOW than the panel it's rendered in (an off-SOW row) can carry a
  // row identity that diverges between v2's render and v1's _state — so we ALSO
  // match by the specific bid record id (data-bid-record-id), which uniquely
  // identifies the cell (or a stacked duplicate). Without this, Revise/Remove
  // on off-SOW rows silently no-op because the row lookup misses.
  function resolveBidTarget(rowId, pkgId, sowId, bidRecordId) {
    if (!_state || !_state.sowGrids) return null;
    var grids = _state.sowGrids;
    var primary = findSowGrid(sowId);
    var order = [];
    if (primary) order.push(primary);
    for (var g = 0; g < grids.length; g++) if (grids[g] !== primary) order.push(grids[g]);

    for (var oi = 0; oi < order.length; oi++) {
      var grid = order[oi];
      var rows = grid.rows || [];
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (rowId && row.id === rowId) {
          return { grid: grid, row: row, cell: (pkgId ? row.cellsByPackage[pkgId] : null), pkgId: pkgId };
        }
        if (bidRecordId) {
          var cbp = row.cellsByPackage || {};
          for (var pk in cbp) {
            if (!Object.prototype.hasOwnProperty.call(cbp, pk)) continue;
            var c = cbp[pk];
            if (!c) continue;
            if (c.id === bidRecordId) return { grid: grid, row: row, cell: c, pkgId: pk };
            if (c.dupes) {
              for (var d = 0; d < c.dupes.length; d++) {
                if (c.dupes[d] && c.dupes[d].id === bidRecordId) {
                  return { grid: grid, row: row, cell: c, pkgId: pk };
                }
              }
            }
          }
        }
      }
    }
    return null;
  }

  // Project record id — scene_1155 is reached via a nested nav path
  // (#team-calendar/project-dashboard/<projectId>/review-bids/<projectId>).
  // Pull the id that follows project-dashboard, falling back to the first
  // 24-hex id in the hash.
  function getProjectId() {
    var hash = (window.location.hash || '');
    var m = hash.match(/project-dashboard\/([a-f0-9]{24})/i);
    if (m) return m[1];
    m = hash.match(/[a-f0-9]{24}/i);
    return m ? m[0] : '';
  }

  // ── delegated click handler ─────────────────────────────────

  function attachClickHandler(mount) {
    if (!mount || mount.getAttribute(INIT_FLAG)) return;
    mount.setAttribute(INIT_FLAG, '1');

    // Close overflow menus on any click outside
    document.addEventListener('click', function () {
      var open = document.querySelectorAll('.scw-bid-review__overflow--open');
      for (var i = 0; i < open.length; i++) open[i].classList.remove('scw-bid-review__overflow--open');
    });

    mount.addEventListener('click', function (e) {
      // Panel close — × button or any click on the header bar. Look up
      // the live row through the DOM (the expand-row's previous sibling)
      // rather than a captured closure, so close still works after a
      // silent refresh has replaced the original rowTr.
      if (e.target.closest('.scw-bid-review__panel-close')
          || e.target.closest('.scw-bid-review__panel-header')) {
        var openExpand = e.target.closest('.scw-bid-review__expand-row');
        var liveRow = openExpand && openExpand.previousElementSibling;
        if (liveRow && liveRow.classList.contains('scw-bid-review__row')) {
          e.preventDefault();
          e.stopPropagation();
          toggleRowExpand(liveRow);
        }
        return;
      }

      // Expandable row toggle (must run before button-action match so the
      // row click only fires when nothing more specific intercepted it).
      var rowTrigger = e.target.closest('.scw-bid-review__row--expandable');
      if (rowTrigger
        && !e.target.closest('[data-action]')
        && !e.target.closest('.scw-bid-review__btn')
        && !e.target.closest('.scw-bid-review__overflow')
        && !e.target.closest('.scw-bid-review__overflow-item')
        && !e.target.closest('.scw-bid-review__cell-action')
        && !e.target.closest('.scw-bid-review__inline-add-btn')
        && !e.target.closest('a')
        && !e.target.closest('input')) {
        toggleRowExpand(rowTrigger);
        return;
      }

      // Match buttons, clickable cards, or overflow menu items
      var button = e.target.closest('.scw-bid-review__btn')
        || e.target.closest('.scw-bid-cr-card[data-action]')
        || e.target.closest('.scw-bid-review__overflow-item[data-action]')
        || e.target.closest('.scw-bid-review__cell-action[data-action]')
        || e.target.closest('.scw-bid-review__inline-add-btn[data-action]')
        || e.target.closest('.scw-ops-margin-warning__btn[data-action]')
        || e.target.closest('.scw-bid-review__docs-link-btn[data-action]')
        || e.target.closest('.scw-bid-review__docs-unlink-btn[data-action]')
        || e.target.closest('.scw-bid-review__docs-chip[data-action]')
        || e.target.closest('.scw-bid-review__docs-other-toggle[data-action]');
      if (!button) return;

      // Close overflow menu after picking an item
      var overflow = button.closest('.scw-bid-review__overflow');
      if (overflow) overflow.classList.remove('scw-bid-review__overflow--open');

      var action = button.getAttribute('data-action');
      if (!action) return;

      if (button.classList.contains('scw-bid-review__btn--busy')) return;

      if (action === 'cell_request_change') {
        handleChangeRequest(button);
      } else if (action === 'cell_request_change_from_sow') {
        handleChangeRequest(button, { sourceFromSow: true });
      } else if (action === 'cell_remove_from_bid') {
        handleRemoveFromBid(button);
      } else if (action === 'cell_disconnect_from_sow') {
        handleDisconnectFromSow(button);
      } else if (action === 'cell_add_to_bid') {
        handleAddToBid(button);
      } else if (action === 'cr_submit') {
        var pkgId = button.getAttribute('data-pkg-id');
        if (ns.changeRequests && ns.changeRequests.submitForPackage) {
          ns.changeRequests.submitForPackage(pkgId);
        }
      } else if (action === 'cr_clear_all') {
        if (ns.changeRequests && ns.changeRequests.clear) {
          if (window.confirm('Clear all pending change requests?')) {
            ns.changeRequests.clear();
          }
        }
      } else if (action === 'create_new_sow') {
        handleCreateNewSow(button);
      } else if (action === 'add_pm_mobilization') {
        handleAddPmMobilization(button);
      } else if (action === 'doc_link_to_sow') {
        handleDocLinkToSow(button);
      } else if (action === 'doc_unlink_from_sow') {
        handleDocUnlinkFromSow(button);
      } else if (action === 'doc_filter') {
        handleDocFilter(button);
      } else if (action === 'docs_toggle_other') {
        var section = button.closest('.scw-bid-review__docs-other');
        if (section) {
          var c = section.getAttribute('data-collapsed') === '1';
          section.setAttribute('data-collapsed', c ? '0' : '1');
        }
      } else if (action === 'set_project_margin') {
        handleSetProjectMargin(button);
      } else if (action === 'package_reopen_bid') {
        handleReopenBid(button);
      } else if (action === 'package_create_sow') {
        handleCreateNewSowForPackage(button);
      } else if (action.indexOf('package_') === 0) {
        handlePackageAction(button, action);
      } else if (action.indexOf('row_') === 0) {
        handleRowAction(button, action);
      }
    });

    // Survey Costs input — save on blur. Lives on the SOW status bar
    // (one input per SOW), writes back to the SOW record via Knack's
    // records API. data-sow-id and data-field carry the target.
    mount.addEventListener('change', function (e) {
      var costsInput = e.target.closest('.scw-bid-review__sow-metric-input[data-action="sow_survey_costs"]');
      if (costsInput) { handleSurveyCostsSave(costsInput); return; }
      // SOW Name input — sibling save path that PUTs raw text instead
      // of stripping to a number, then echoes the new name into the
      // section header so the visible title stays in sync.
      var nameInput = e.target.closest('.scw-bid-review__sow-name-input[data-action="sow_name_update"]');
      if (nameInput) { handleSowNameSave(nameInput); return; }
      // Proposal expiration date — inline date input in the SOW header's
      // published-proposal block. PUTs field_2659 on the proposal record
      // through the proposal source view (view_3920), which has inline
      // edit enabled on this field.
      var expInput = e.target.closest('input[data-action="proposal_exp_update"]');
      if (expInput) handleProposalExpSave(expInput);
    }, true);
  }

  // ── Expandable row → inject view_3921 worksheet card ─────────
  // When a user clicks a sowItem row, find the matching wsTr that
  // device-worksheet rendered in view_3921's tbody (id === sowItemId)
  // and move it into a child tr under the bid review row.
  //
  // We move (not clone) so Knack's inline-edit handlers keep their
  // model + record-id wiring. On view_3921 re-renders, device-worksheet
  // rebuilds the wsTr fresh — the listener at the bottom of this
  // section re-injects it for any rows still in the expanded set.

  var _expandedSowItems = Object.create(null);

  // Expand layout
  // -------------
  // When a row is opened, the original <tr> is hidden (via CSS rule
  // keyed on aria-expanded="true") and replaced visually by a panel
  // that takes its place. The panel has three columns:
  //
  //   [photo viewer slot] [worksheet card] [bid details]
  //
  // The photo-viewer column is present but empty/hidden until
  // openWithPhoto() populates it. Bid details is built from clones of
  // the data row's bid-package cells + actions cell, so all the data
  // and action attrs come over and the delegated click handler keeps
  // working on the clones.
  function toggleRowExpand(tr) {
    var sowItemId = tr.getAttribute('data-sow-item-id');
    var bidOnly   = !sowItemId && tr.classList.contains('scw-bid-review__row--bid-only');
    // Key the expand-row off whichever id is available — sowItemId for
    // regular rows, the bid record id for bid-only rows.
    var expandKey = sowItemId || (bidOnly ? tr.getAttribute('data-row-id') : null);
    if (!expandKey) return;

    var expandTr = tr.nextElementSibling;
    var alreadyHasExpand = expandTr && expandTr.classList.contains('scw-bid-review__expand-row')
      && expandTr.getAttribute('data-expand-for') === expandKey;

    if (alreadyHasExpand && expandTr.classList.contains('scw-bid-review__expand-row--open')) {
      // Commit any in-flight inline edit before collapsing — clicking
      // close doesn't blur the focused input on its own, so without
      // this the user's typing never reaches the save path.
      var focused = expandTr.querySelector(':focus');
      if (focused && typeof focused.blur === 'function') focused.blur();
      // Park the wsTr back in view_3921's tbody so the next reopen can
      // find it. Otherwise it lives inside the closed expand-row, gets
      // wiped on the next silent refresh, and reopening shows
      // "Loading editor…" forever (view_3921 never re-renders to
      // recreate the wsTr because direct-edit PUTs bypass it).
      if (sowItemId) {
        var wsTr = expandTr.querySelector('tr.scw-ws-row[id="' + sowItemId + '"]');
        if (wsTr) {
          var sowView = document.getElementById(CFG.sowItemsViewKey);
          var sowTbody = sowView ? sowView.querySelector('table.kn-table-table tbody') : null;
          if (sowTbody) sowTbody.appendChild(wsTr);
        }
      }
      expandTr.classList.remove('scw-bid-review__expand-row--open');
      tr.setAttribute('aria-expanded', 'false');
      delete _expandedSowItems[expandKey];
      return;
    }

    if (!alreadyHasExpand) {
      expandTr = document.createElement('tr');
      expandTr.className = 'scw-bid-review__expand-row';
      expandTr.setAttribute('data-expand-for', expandKey);
      var td = document.createElement('td');
      td.className = 'scw-bid-review__expand-cell';
      td.setAttribute('colspan', String(tr.children.length));
      expandTr.appendChild(td);
      tr.parentNode.insertBefore(expandTr, tr.nextSibling);
    }

    expandTr.classList.add('scw-bid-review__expand-row--open');
    tr.setAttribute('aria-expanded', 'true');
    _expandedSowItems[expandKey] = true;
    buildExpandPanel(tr, expandTr.firstElementChild, sowItemId);

    // If the row has photos, mount the side-by-side viewer too so the
    // reviewer doesn't have to click the thumb separately.
    if (ns.scrapeRowPhotoUrls) {
      // scrapeRowPhotoUrls keys on the wsTr's id attribute, which is
      // the SOW item id (the original Knack record id from view_3921)
      // — NOT the bid record id we put in data-row-id. Use
      // data-sow-item-id for the lookup, matching how
      // buildPhotosCell(row.sowItem) feeds the same function at
      // cell-build time. Falls back to data-row-id for any synthetic
      // rows that happen to share the same id space (no-bid /
      // surveyed-no-bid rows where row.id === row.sowItem).
      var sowId = tr.getAttribute('data-sow-item-id');
      var bidId = tr.getAttribute('data-row-id');
      var urls = (sowId || bidId)
        ? ns.scrapeRowPhotoUrls(sowId || null, bidId || null)
        : null;
      if (urls && urls.length) openWithPhoto(tr, urls, 0);
    }
  }

  // Build the 3-column panel inside the expand cell. Idempotent —
  // safe to call again after silent refresh.
  function buildExpandPanel(rowTr, hostTd, sowItemId) {
    if (!hostTd) return;

    hostTd.innerHTML = '';

    var panel = document.createElement('div');
    panel.className = 'scw-bid-review__panel';

    panel.appendChild(buildPanelHeader(rowTr));

    var layout = document.createElement('div');
    layout.className = 'scw-bid-review__panel-cols';

    // Photo viewer column — left. Empty/hidden until openWithPhoto fills it.
    var photoCol = document.createElement('div');
    photoCol.className = 'scw-bid-review__panel-col scw-bid-review__panel-col--photo';
    layout.appendChild(photoCol);

    // Worksheet card column — middle. Hosts the wsTr from view_3921.
    var wsCol = document.createElement('div');
    wsCol.className = 'scw-bid-review__panel-col scw-bid-review__panel-col--worksheet';
    layout.appendChild(wsCol);

    // Bid details column — right. Cloned per-package cells + actions cell.
    var bidCol = buildBidDetailsColumn(rowTr);
    layout.appendChild(bidCol);

    panel.appendChild(layout);
    hostTd.appendChild(panel);

    if (sowItemId) {
      injectWorksheetCard(sowItemId, wsCol);

      // The worksheet card carries Knack's native row delete link, but
      // scene_1155 has no delete route wired for view_3921 — so clicking it
      // just routed the user to the home page and deleted nothing. Replace
      // it with a real, API-backed delete of the SOW line item record.
      rewirePanelDeleteLink(wsCol, rowTr, sowItemId);

      // Force the worksheet detail panel open so users see the full editor,
      // not just the summary header.
      var toggleZone = wsCol.querySelector('.scw-ws-toggle-zone');
      var detail = wsCol.querySelector('.scw-ws-detail');
      if (toggleZone && detail && !detail.classList.contains('scw-ws-open')) {
        toggleZone.click();
      }
    } else {
      // Bid-only row — no SOW line item exists yet. Show a placeholder so
      // the layout still reads as three columns (photo | sow | bid).
      var ph = document.createElement('div');
      ph.className = 'scw-bid-review__expand-empty-sow';
      ph.textContent = 'No SOW line item — this bid record is not connected to a SOW item yet.';
      wsCol.appendChild(ph);
    }
  }

  function rewirePanelDeleteLink(wsCol, rowTr, sowItemId) {
    if (!wsCol || !rowTr) return;
    var delLink = wsCol.querySelector('.scw-ws-sum-delete a, a.kn-link-delete');
    if (!delLink) return;

    // Replace the node to drop Knack's own navigation handlers.
    var newLink = delLink.cloneNode(true);
    newLink.removeAttribute('href');
    newLink.setAttribute('title', 'Delete this line item');
    delLink.parentNode.replaceChild(newLink, delLink);

    newLink.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (!sowItemId || newLink.getAttribute('data-busy')) return;

      var lblEl = rowTr.querySelector('.scw-bid-review__row-label');
      var itemName = (lblEl && (lblEl.textContent || '').trim()) || 'this line item';

      if (!window.confirm(
        'Delete ' + itemName + '?\n\n' +
        'This permanently deletes the line item record. If it is connected ' +
        'to more than one SOW it will be removed from all of them.'
      )) return;

      newLink.setAttribute('data-busy', '1');
      newLink.style.pointerEvents = 'none';

      SCW.knackAjax({
        url:  SCW.knackRecordUrl(CFG.sowItemsViewKey, sowItemId),
        type: 'DELETE',
        success: function () {
          ns.renderToast('Line item deleted', 'success');
          var v = Knack && Knack.views && Knack.views[CFG.sowItemsViewKey];
          if (v && v.model && typeof v.model.fetch === 'function') {
            v.model.fetch().always(function () { if (ns.refresh) ns.refresh(); });
          } else if (ns.refresh) {
            ns.refresh();
          }
        },
        error: function (xhr) {
          newLink.removeAttribute('data-busy');
          newLink.style.pointerEvents = '';
          if (CFG.debug) console.warn('[BidReview] Delete line item failed:', xhr && xhr.status, xhr && xhr.responseText);
          ns.renderToast('Delete failed — please try again', 'error');
        }
      });
    });
  }

  function buildPanelHeader(rowTr) {
    var header = document.createElement('div');
    header.className = 'scw-bid-review__panel-header';

    var title = document.createElement('div');
    title.className = 'scw-bid-review__panel-title';

    // [LABEL] [PRODUCT NAME] [Equip $X] [Install $Y]
    // Read each piece from the (now hidden) data row.
    var labelCell = rowTr.children[0];
    var sowCell   = rowTr.children[2];

    function readText(scope, sel) {
      if (!scope) return '';
      var el = scope.querySelector(sel);
      return el ? (el.textContent || '').trim() : '';
    }

    var label   = readText(labelCell, '.scw-bid-review__row-label');
    var product = readText(sowCell,   '.scw-bid-review__cell-label');
    var equip   = readText(labelCell, '.scw-bid-review__row-total--equip .scw-bid-review__row-total-value');
    var install = readText(labelCell, '.scw-bid-review__row-total--install .scw-bid-review__row-total-value');

    function chip(cls, text) {
      var s = document.createElement('span');
      s.className = 'scw-bid-review__panel-title-' + cls;
      s.textContent = text;
      return s;
    }

    if (label)   title.appendChild(chip('label',   label));
    if (product) title.appendChild(chip('product', product));
    if (equip)   title.appendChild(chip('equip',   'Equip: ' + equip));
    if (install) title.appendChild(chip('install', 'Install: ' + install));
    header.appendChild(title);

    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'scw-bid-review__panel-close';
    close.setAttribute('title', 'Close');
    close.textContent = '×';
    header.appendChild(close);

    // Clicks on the header bar / × are wired via the delegated mount
    // handler in attachClickHandler so they survive silent refreshes
    // that detach the original rowTr reference.
    header.style.cursor = 'pointer';
    header.setAttribute('title', 'Click to close');

    return header;
  }

  // Right-side column. Each bid-package cell + the row-actions cell
  // are cloned out of the (now-hidden) data row and stacked vertically.
  // Delegated click handlers on the table mount keep working on the
  // clones because they're selector-based (clones carry the same
  // classes + data-* attrs).
  function buildBidDetailsColumn(rowTr) {
    var col = document.createElement('div');
    col.className = 'scw-bid-review__panel-col scw-bid-review__panel-col--bid';

    // Read column labels from thead, mapped by column index.
    var labels = [];
    var table = rowTr.closest('table');
    if (table) {
      var ths = table.querySelectorAll('thead th');
      for (var t = 0; t < ths.length; t++) {
        labels.push((ths[t].textContent || '').replace(/\s+/g, ' ').trim());
      }
    }

    // Skip cell index 0 (label — shown in header), 1 (photos — own
    // column), 2 (SOW detail — shown in worksheet card). Everything
    // from index 3 onward is bid packages + actions.
    var cells = rowTr.children;
    for (var i = 3; i < cells.length; i++) {
      var card = document.createElement('div');
      card.className = 'scw-bid-review__bid-card';
      if (labels[i]) {
        var lbl = document.createElement('div');
        lbl.className = 'scw-bid-review__bid-card-label';
        lbl.textContent = labels[i];
        card.appendChild(lbl);
      }
      var body = document.createElement('div');
      body.className = 'scw-bid-review__bid-card-body';
      // Move the cell's children into a div. We can't transplant the
      // <td> itself (it'd lose its meaning) and we want the original
      // <td> to remain on the hidden row so subsequent re-renders
      // (silent refresh, change-request updates) still write to it.
      // Clone preserves attrs + handlers attached by delegation.
      var clone = cells[i].cloneNode(true);
      // Move clone's children into body; throw away the wrapping <td>
      while (clone.firstChild) body.appendChild(clone.firstChild);
      card.appendChild(body);
      col.appendChild(card);
    }
    return col;
  }

  // Open the row's expand panel AND mount a side-by-side photo
  // viewer in the panel's left column. Thumbnail strip lets the
  // reviewer flip between photos without leaving the editor.
  function openWithPhoto(rowTr, urls, activeIdx) {
    if (!rowTr || !urls || !urls.length) return;
    if (activeIdx == null || activeIdx < 0 || activeIdx >= urls.length) activeIdx = 0;

    if (rowTr.getAttribute('aria-expanded') !== 'true') {
      toggleRowExpand(rowTr);
    }

    var expandTr = rowTr.nextElementSibling;
    if (!expandTr || !expandTr.classList.contains('scw-bid-review__expand-row')) return;
    var photoCol = expandTr.querySelector('.scw-bid-review__panel-col--photo');
    if (!photoCol) return;

    var existing = photoCol.querySelector('.scw-bid-review__photo-viewer');
    if (existing) {
      updatePhotoViewer(existing, urls, activeIdx);
      return;
    }

    photoCol.classList.add('scw-bid-review__panel-col--photo-active');
    photoCol.appendChild(buildPhotoViewer(urls, activeIdx));
  }

  function buildPhotoViewer(urls, activeIdx) {
    var wrap = document.createElement('div');
    wrap.className = 'scw-bid-review__photo-viewer';

    var stage = document.createElement('div');
    stage.className = 'scw-bid-review__photo-viewer-stage';
    stage.setAttribute('title', 'Click photo to zoom');

    var openLink = document.createElement('a');
    openLink.className = 'scw-bid-review__photo-viewer-open';
    openLink.target = '_blank';
    openLink.rel = 'noopener';
    openLink.title = 'Open full size in a new tab';
    openLink.textContent = 'Open ↗';
    // Don't trigger zoom when the user means "open in new tab".
    openLink.addEventListener('click', function (e) { e.stopPropagation(); });
    stage.appendChild(openLink);

    var img = document.createElement('img');
    img.alt = '';
    stage.appendChild(img);

    // Click the image to enlarge it in a fullscreen lightbox. Doesn't
    // close anything in the panel — just shows the picture big.
    stage.addEventListener('click', function (e) {
      if (e.target.closest('.scw-bid-review__photo-viewer-open')) return;
      openLightbox(img.src);
    });
    wrap.appendChild(stage);

    var strip = document.createElement('div');
    strip.className = 'scw-bid-review__photo-viewer-strip';
    wrap.appendChild(strip);

    updatePhotoViewer(wrap, urls, activeIdx);
    return wrap;
  }

  // Fullscreen image overlay for "zoom in on the photo". Click
  // anywhere on the dimmed backdrop or press Escape to dismiss.
  function openLightbox(url) {
    if (!url) return;
    var overlay = document.createElement('div');
    overlay.className = 'scw-bid-review__lightbox';
    var img = document.createElement('img');
    img.src = url;
    img.alt = '';
    overlay.appendChild(img);

    function dismiss() {
      overlay.parentNode && overlay.parentNode.removeChild(overlay);
      document.removeEventListener('keydown', onKey);
    }
    function onKey(e) { if (e.key === 'Escape') dismiss(); }

    overlay.addEventListener('click', dismiss);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
  }

  function updatePhotoViewer(viewer, urls, activeIdx) {
    var stageImg  = viewer.querySelector('.scw-bid-review__photo-viewer-stage img');
    var openLink  = viewer.querySelector('.scw-bid-review__photo-viewer-open');
    var strip     = viewer.querySelector('.scw-bid-review__photo-viewer-strip');
    if (stageImg) stageImg.src = urls[activeIdx];
    if (openLink) openLink.href = urls[activeIdx];

    if (!strip) return;
    strip.innerHTML = '';
    // Strip only matters when there are multiple photos to flip between
    if (urls.length < 2) { strip.style.display = 'none'; return; }
    strip.style.display = '';
    for (var i = 0; i < urls.length; i++) {
      (function (idx) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'scw-bid-review__photo-viewer-thumb' +
          (idx === activeIdx ? ' scw-bid-review__photo-viewer-thumb--active' : '');
        btn.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          updatePhotoViewer(viewer, urls, idx);
        });
        var img = document.createElement('img');
        img.src = urls[idx];
        img.alt = '';
        img.loading = 'lazy';
        btn.appendChild(img);
        strip.appendChild(btn);
      })(i);
    }
  }

  function injectWorksheetCard(sowItemId, hostTd) {
    if (!hostTd) return;
    // Already has a card from a previous expand — leave it. The view_3921
    // re-render listener handles refresh after edits.
    if (hostTd.querySelector('tr.scw-ws-row[id="' + sowItemId + '"]')) return;
    // Prefer a wsTr we detached just before the silent refresh — that
    // preserves the user\'s in-flight edits across the rebuild even when
    // view_3921 didn\'t re-render (direct-edit PUTs bypass it).
    var wsTr = _preservedCards[sowItemId];
    if (wsTr) {
      delete _preservedCards[sowItemId];
    } else {
      // device-worksheet renders wsTr inside view_3921's tbody with id=recordId
      wsTr = document.querySelector(
        '#' + CFG.sowItemsViewKey + ' tr.scw-ws-row[id="' + sowItemId + '"]'
      );
    }
    if (!wsTr) {
      // wsTr was missing from both preserve cache and view_3921 — likely a
      // race between Knack tearing down the view\'s tbody and device-
      // worksheet rebuilding the wsTrs. Retry by polling for up to ~3s.
      hostTd.innerHTML = '<div class="scw-bid-review__expand-loading">Loading editor…</div>';
      var attempts = 0;
      var poll = setInterval(function () {
        attempts++;
        var found = document.querySelector(
          '#' + CFG.sowItemsViewKey + ' tr.scw-ws-row[id="' + sowItemId + '"]'
        );
        if (found) {
          clearInterval(poll);
          // Re-run inject so the move + display:none strip happens too.
          injectWorksheetCard(sowItemId, hostTd);
        } else if (attempts >= 30) {
          clearInterval(poll);
          // Last-ditch: kick view_3921 to re-fetch + re-render so
          // device-worksheet rebuilds the wsTr.
          var v = Knack.views && Knack.views[CFG.sowItemsViewKey];
          if (v && v.model && typeof v.model.fetch === 'function') {
            v.model.fetch();
          }
        }
      }, 100);
      return;
    }
    // Move the entire wsTr into our cell. Wrap in a mini-table so the row
    // renders correctly outside its original tbody.
    // group-collapse hides rows in collapsed L1 groups via inline display:none;
    // strip that so the moved card is always visible.
    wsTr.style.display = '';
    hostTd.innerHTML = '';
    var miniTable = document.createElement('table');
    miniTable.className = 'scw-bid-review__expand-table';
    var miniTbody = document.createElement('tbody');
    miniTbody.appendChild(wsTr);
    miniTable.appendChild(miniTbody);
    hostTd.appendChild(miniTable);
  }

  // After ANY edit on the SOW item (direct-edit save, Knack inline-edit,
  // chip toggle, etc.), run a silent refresh of the bid-review grid so
  // cached totals like field_2028 / field_2269 in the SOW column reflect
  // the new values. refreshSilently() rebuilds the grid then reopens
  // whichever rows were expanded, re-pulling their (now-rebuilt) wsTr
  // in the process.
  //   - scw-record-saved             → fired by device-worksheet after
  //                                    every direct-edit AJAX PUT (bypasses
  //                                    knack-view-render entirely).
  //   - knack-view-render.view_3921  → fires on full view re-render
  //   - knack-cell-update.view_3921  → fires per-cell after Knack inline-edit
  // Single-row patch state.
  //
  // _pendingPatchIds collects recordIds known to have changed during
  // the current debounce window. _needsFullRefresh is set when we
  // receive an event with no recordId (knack-view-render etc.) —
  // those are "something changed but I don't know what", so we fall
  // back to a full pipeline.
  //
  // When the debounce fires:
  //   - If _needsFullRefresh OR any pending id isn't in current state,
  //     run the full pipeline (refreshSilently).
  //   - Otherwise, patch each row's <tr> in place.
  var _refreshDebounce      = null;
  var _pendingPatchIds      = Object.create(null);
  var _needsFullRefresh     = false;

  function scheduleSilentRefresh(opts) {
    // When bid-review-v2 owns the page (replaceV1), v1's matrix is hidden and
    // v2 renders the live grid off the SAME source views. v1 refreshing its
    // hidden matrix on every edit is pure background churn — worse, the 4-view
    // model.fetch it does fires knack-view-render storms that make v2's grid
    // JUMP and re-render twice per edit. Skip it: v1 stays a pure library here
    // (its one-time initial render already populated _state for the functions
    // v2 calls into). Reversible — flip replaceV1 to false to restore v1.
    var v2cfg = window.SCW && SCW.bidReviewV2 && SCW.bidReviewV2.CONFIG;
    if (v2cfg && v2cfg.enabled !== false && v2cfg.replaceV1) return;
    var rid = opts && opts.recordId;
    if (rid) {
      _pendingPatchIds[rid] = true;
    } else {
      _needsFullRefresh = true;
    }
    if (_refreshDebounce) clearTimeout(_refreshDebounce);
    // 700ms gives every event in a single user action (scw-record-saved
    // + knack-cell-update + knack-view-render — typically all fire
    // within ~150ms of each other after a chip toggle / inline edit)
    // a chance to coalesce into one refresh.
    _refreshDebounce = setTimeout(applyPendingRefresh, 700);
  }

  function applyPendingRefresh() {
    var ids = Object.keys(_pendingPatchIds);
    _pendingPatchIds = Object.create(null);
    // Read + clear the flag, but DON'T let it force the full path on its
    // own when we know which record(s) changed (see below).
    _needsFullRefresh = false;

    // Prefer the in-place single-row patch whenever we have edited
    // record id(s). patchRows() rebuilds just those rows (so derived grid
    // cells — Install Fee, Sub Bid totals — reflect the edit) and
    // recomputes every SOW header total from the FRESH full model, all
    // WITHOUT wiping the table. A full refreshSilently() tears out every
    // expanded panel and rebuilds+reopens them, which is what was
    // collapsing open line items the moment an edit completed: a
    // device-worksheet re-render fires knack-view-render.view_3921 with no
    // recordId, coalesces into this debounce window, and used to force the
    // disruptive full path. patchRows() self-detects structural changes
    // (row add/remove, MDF/IDF regroup) and falls back to refreshSilently()
    // when an in-place patch isn't valid, so dropping the flag-gate here is
    // safe — we only ever skip the wipe when the change really was a plain
    // in-place edit. Pure no-recordId events (ids empty) still full-refresh.
    if (!ids.length || !_state) {
      refreshSilently();
      return;
    }
    var ok = patchRows(ids);
    if (!ok) {
      // patch path bailed (unknown row, missing data, etc.) — fall
      // back to the full pipeline so the grid still ends up correct.
      refreshSilently();
    }
  }

  // Patch one or more rows in place. Returns false if any row isn't
  // representable as a single-row update (new record, deletion, MDF/IDF
  // group change, etc.); caller falls back to a full refresh.
  //
  // Strategy:
  //   1. Refetch all 4 source views from the Knack model in-memory
  //      (fast, no API). buildState gives us the fresh row data.
  //   2. For each pending id, locate the row in new state AND the
  //      old <tr> in the DOM. Bail if anything is missing.
  //   3. Build a fresh <tr> with ns.buildDataRow and swap it in.
  //   4. Update SOW header totals (Install / Sub Bid) — they depend
  //      on the whole grid, so we recompute and re-write just those
  //      cells without rebuilding the rest of the table.
  function patchRows(recordIds) {
    var oldExpanded = Object.assign({}, _expandedSowItems);
    var raw;
    try {
      // ns.loadRawData() is async — but the data already lives in the
      // Knack model on the page. We still need the promise interface;
      // just run it synchronously enough to keep the patch fast.
    } catch (e) { return false; }

    // loadRawData is a $.Deferred; resolve, then patch synchronously.
    var loadPromise = ns.loadRawData();
    if (!loadPromise || typeof loadPromise.then !== 'function') return false;

    loadPromise.then(function (rawData) {
      var newState = ns.buildState(rawData.records, rawData.sowItems || [], rawData.bidPackages || []);
      var allOk = true;

      for (var i = 0; i < recordIds.length; i++) {
        var rid = recordIds[i];
        var oldLoc = locateRowInState(_state, rid);
        var newLoc = locateRowInState(newState, rid);

        // Row was added or removed — structural change, full refresh.
        if (!oldLoc || !newLoc) { allOk = false; break; }
        // MDF/IDF group changed — row moved between groups. Full refresh.
        if (oldLoc.grid.sowId !== newLoc.grid.sowId
          || oldLoc.row.mdfIdfLabel !== newLoc.row.mdfIdfLabel) {
          allOk = false; break;
        }

        var oldTr = findRowTr(rid);
        if (!oldTr) { allOk = false; break; }

        var newTr = ns.buildDataRow(newLoc.row, newLoc.grid.packages, newLoc.grid.sowId);
        // Preserve the aria-expanded state so an open panel stays open
        // visually while we swap.
        if (oldTr.getAttribute('aria-expanded') === 'true') {
          newTr.setAttribute('aria-expanded', 'true');
        }
        oldTr.parentNode.replaceChild(newTr, oldTr);
      }

      if (!allOk) {
        refreshSilently();
        return;
      }

      // Patches landed — commit the new state and refresh header totals.
      _state = newState;
      ns._state = _state;
      updateSowHeaderTotals(newState);

      // Keep expanded panels in sync — buildDataRow built a collapsed
      // <tr>, so if a row was open we need to reopen the panel beneath
      // it. _expandedSowItems is unchanged across the patch.
      Object.keys(oldExpanded).forEach(function (sid) {
        var tr = document.querySelector(
          '.scw-bid-review__row--expandable[data-sow-item-id="' + sid + '"], ' +
          '.scw-bid-review__row--expandable[data-row-id="' + sid + '"]'
        );
        if (tr && tr.getAttribute('aria-expanded') !== 'true') {
          // Trigger expand by clicking through toggleRowExpand
          toggleRowExpand(tr);
        }
      });
    }).fail(function () {
      refreshSilently();
    });

    return true;
  }

  function locateRowInState(state, recordId) {
    if (!state || !state.sowGrids) return null;
    for (var gi = 0; gi < state.sowGrids.length; gi++) {
      var grid = state.sowGrids[gi];
      for (var ri = 0; ri < grid.rows.length; ri++) {
        var r = grid.rows[ri];
        if (r.id === recordId || r.sowItem === recordId) {
          return { grid: grid, row: r, gridIdx: gi, rowIdx: ri };
        }
      }
    }
    return null;
  }

  function findRowTr(recordId) {
    return document.querySelector(
      '.scw-bid-review__row[data-row-id="' + recordId + '"], ' +
      '.scw-bid-review__row[data-sow-item-id="' + recordId + '"]'
    );
  }

  // Recompute and re-write just the SOW header totals (Install Total
  // / Sub Bid Total) without rebuilding the rest of the table. Reads
  // the same projections renderMatrix uses.
  function updateSowHeaderTotals(state) {
    if (!state || !state.sowGrids || !ns.refreshHeaderTotals) return;
    // Delegate to render.js so the partial refresh recomputes values,
    // per-bid deltas, and the SOW gap flag with the exact same logic as
    // the full render (and writes each total to its correct slot).
    state.sowGrids.forEach(function (grid) {
      ns.refreshHeaderTotals(grid);
    });
  }

  // Wrap the handlers so jQuery event-arg-2 (the payload) reaches scheduleSilentRefresh.
  function onSavedEvent(_ev, payload) { scheduleSilentRefresh(payload); }

  $(document).on('scw-record-saved' + CFG.eventNs + 'Expand', onSavedEvent);
  $(document).on('knack-view-render.' + CFG.sowItemsViewKey + CFG.eventNs + 'Expand',
    function () { scheduleSilentRefresh(); });
  $(document).on('knack-cell-update.' + CFG.sowItemsViewKey + CFG.eventNs + 'Expand',
    function (_ev, _viewModel, record) {
      scheduleSilentRefresh(record && record.id ? { recordId: record.id } : null);
    });

  // ── Survey Costs save (per-SOW, on blur) ────────────────────

  function handleSowNameSave(input) {
    var sowId    = input.getAttribute('data-sow-id');
    var fieldKey = input.getAttribute('data-field');
    if (!sowId || !fieldKey) return;

    var newName = (input.value || '').trim();

    var writeView = CFG.surveyCostsWriteView || CFG.nextStepViewKey;
    if (!writeView || !SCW.knackRecordUrl) {
      console.warn('[BidReview] SOW Name save skipped — no write view configured');
      return;
    }

    input.classList.remove('scw-bid-review__sow-name-input--saved');
    input.classList.add('scw-bid-review__sow-name-input--saving');

    var payload = {};
    payload[fieldKey] = newName;

    SCW.knackAjax({
      url:  SCW.knackRecordUrl(writeView, sowId),
      type: 'PUT',
      data: JSON.stringify(payload),
      success: function (resp) {
        input.classList.remove('scw-bid-review__sow-name-input--saving');
        input.classList.add('scw-bid-review__sow-name-input--saved');
        if (typeof SCW.syncKnackModel === 'function') {
          SCW.syncKnackModel(writeView, sowId, resp, fieldKey, newName);
        }
        // Echo the new name into the matching SOW section's collapsible
        // title so the header stays in sync without a full re-render.
        var section = input.closest('.scw-bid-review__sow-section');
        var titleText = section && section.querySelector('.scw-bid-review__sow-title-text');
        if (titleText) titleText.textContent = newName;
        // Refresh view_3325 / view_3918 so any other readers update.
        try {
          var v = Knack && Knack.views && Knack.views[CFG.nextStepViewKey];
          if (v && v.model && typeof v.model.fetch === 'function') v.model.fetch();
        } catch (e2) { /* ignore */ }
      },
      error: function (xhr) {
        input.classList.remove('scw-bid-review__sow-name-input--saving');
        if (CFG.debug) console.warn('[BidReview] SOW Name save failed:', xhr && xhr.status, xhr && xhr.responseText);
        ns.renderToast('SOW Name save failed', 'error');
      }
    });
  }

  // Save the proposal expiration date — the inline date input in the
  // SOW header's published-proposal block. Mirrors handleSurveyCostsSave:
  // optimistic UI state via saving/saved classes, single PUT through
  // SCW.knackAjax with auth headers, syncKnackModel patches the cached
  // proposal data so the next grid render reflects the new date.
  function handleProposalExpSave(input) {
    var recordId = input.getAttribute('data-record-id');
    var fieldKey = input.getAttribute('data-field');
    var viewKey  = input.getAttribute('data-view');
    if (!recordId || !fieldKey || !viewKey || !SCW.knackRecordUrl) return;

    // <input type="date"> gives ISO; Knack expects MM/DD/YYYY.
    var iso = (input.value || '').trim();
    var mdy = '';
    var m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) mdy = parseInt(m[2], 10) + '/' + parseInt(m[3], 10) + '/' + m[1];

    input.classList.remove('scw-bid-review__pq-exp-input--saved');
    input.classList.add('scw-bid-review__pq-exp-input--saving');

    var payload = {};
    payload[fieldKey] = mdy;   // empty string clears the date

    SCW.knackAjax({
      url:  SCW.knackRecordUrl(viewKey, recordId),
      type: 'PUT',
      data: JSON.stringify(payload),
      success: function (resp) {
        input.classList.remove('scw-bid-review__pq-exp-input--saving');
        input.classList.add('scw-bid-review__pq-exp-input--saved');
        if (typeof SCW.syncKnackModel === 'function') {
          try { SCW.syncKnackModel(viewKey, recordId, resp, fieldKey, mdy); }
          catch (e) { /* non-fatal */ }
        }
        // Mirror the expiration onto the SOW record's field_2135 (a DIFFERENT
        // record). The SOW id is on the enclosing section; the SOW write view
        // is the same one survey-costs/next-step use (view_3918). Best-effort.
        if (typeof SCW.mirrorProposalExpToSow === 'function') {
          var sowId = input.getAttribute('data-sow-id');
          if (!sowId && input.closest) {
            var section = input.closest('.scw-bid-review__sow-section[data-sow-id]');
            sowId = section && section.getAttribute('data-sow-id');
          }
          var sowExpView = CFG.surveyCostsWriteView || CFG.nextStepViewKey;
          if (sowId) SCW.mirrorProposalExpToSow(sowId, mdy, sowExpView);
        }
        // Refresh the proposal source view so the expired-state badge
        // and any downstream pills update without a full reload.
        try {
          var v = Knack && Knack.views && Knack.views[viewKey];
          if (v && v.model && typeof v.model.fetch === 'function') v.model.fetch();
        } catch (e2) { /* ignore */ }
      },
      error: function (xhr) {
        input.classList.remove('scw-bid-review__pq-exp-input--saving');
        if (CFG.debug) console.warn('[BidReview] Proposal exp save failed:', xhr && xhr.status, xhr && xhr.responseText);
        ns.renderToast('Expiration date save failed', 'error');
      }
    });
  }

  function handleSurveyCostsSave(input) {
    var sowId    = input.getAttribute('data-sow-id');
    var fieldKey = input.getAttribute('data-field');
    if (!sowId || !fieldKey) return;

    var raw    = (input.value || '').trim();
    var numStr = raw.replace(/[^0-9.\-]/g, '');
    var num    = numStr === '' ? null : parseFloat(numStr);
    if (num !== null && !isFinite(num)) return;

    var writeView = CFG.surveyCostsWriteView || CFG.nextStepViewKey;
    if (!writeView || !SCW.knackRecordUrl) {
      console.warn('[BidReview] Survey Costs save skipped — no write view configured');
      return;
    }

    input.classList.remove('scw-bid-review__sow-metric-input--saved');
    input.classList.add('scw-bid-review__sow-metric-input--saving');

    var payload = {};
    payload[fieldKey] = (num === null ? '' : num);

    SCW.knackAjax({
      url:  SCW.knackRecordUrl(writeView, sowId),
      type: 'PUT',
      data: JSON.stringify(payload),
      success: function (resp) {
        input.classList.remove('scw-bid-review__sow-metric-input--saving');
        // Dropped-write check: a view-scoped PUT answers 200 even when the
        // write view doesn't expose field_2750 (Knack just ignores the
        // field). The response record tells the truth — a $0 that "saved"
        // but came back blank would leave the Preview gate up forever.
        var rec = resp && resp.record && typeof resp.record === 'object' ? resp.record : resp;
        if (rec && typeof rec === 'object' && Object.prototype.hasOwnProperty.call(rec, fieldKey + '_raw')) {
          var back = rec[fieldKey + '_raw'];
          var backNum = (back === '' || back == null) ? null
            : parseFloat(String(back).replace(/[^0-9.\-]/g, ''));
          var landed = (num === null)
            ? (backNum === null || !isFinite(backNum))
            : (backNum !== null && isFinite(backNum) && Math.abs(backNum - num) < 0.005);
          if (!landed) {
            console.warn('[BidReview] Survey Costs write was ignored by Knack — ' + fieldKey +
              ' must be an editable field on ' + writeView + ' (Builder).', { sent: num, got: back });
            ns.renderToast('Knack didn’t keep Survey Costs — ' + fieldKey +
              ' isn’t editable on ' + writeView + '. Add it in Builder.', 'error');
            return;
          }
        }
        input.classList.add('scw-bid-review__sow-metric-input--saved');
        if (typeof SCW.syncKnackModel === 'function') {
          SCW.syncKnackModel(writeView, sowId, resp, fieldKey, payload[fieldKey]);
        }
        // Reflect the answer NOW: formatted value, the red note, and the
        // Preview pill's gate in this SOW section (the status bar itself is
        // only rebuilt when a grid source view re-renders — see
        // opsReview.applySurveyCostsAnswer).
        try {
          if (SCW.opsReview && typeof SCW.opsReview.applySurveyCostsAnswer === 'function') {
            SCW.opsReview.applySurveyCostsAnswer(input, num);
          }
        } catch (e3) { /* best-effort */ }
        // Refresh the SOW view so the next-step block + margin update.
        try {
          var v = Knack && Knack.views && Knack.views[CFG.nextStepViewKey];
          if (v && v.model && typeof v.model.fetch === 'function') v.model.fetch();
        } catch (e2) { /* ignore */ }
      },
      error: function (xhr) {
        input.classList.remove('scw-bid-review__sow-metric-input--saving');
        if (CFG.debug) console.warn('[BidReview] Survey Costs save failed:', xhr && xhr.status, xhr && xhr.responseText);
        ns.renderToast('Survey Costs save failed', 'error');
      }
    });
  }

  // ── Link an existing project DOC_file to this SOW ──
  //
  // The "+ Link" button on the SOW header's "Available from project"
  // section PUTs the DOC_files record's field_2143 (SOW connection)
  // with the existing connection ids + this SOW id. After save, the
  // doc disappears from "Available" and shows up under "linked" on
  // the next pipeline pass (init.js's refresh-on-edit listener
  // rebuilds the matrix after view_3926 re-renders).
  function handleDocLinkToSow(button) {
    var docId   = button.getAttribute('data-doc-id');
    var sowId   = button.getAttribute('data-sow-id');
    var current = (button.getAttribute('data-current-sows') || '')
                    .split(',').filter(Boolean);
    if (!docId || !sowId) return;
    if (current.indexOf(sowId) !== -1) return; // already linked

    var writeView = CFG.docFilesViewKey;
    if (!writeView || !SCW.knackRecordUrl) {
      ns.renderToast('Link skipped — doc files view not configured', 'error');
      return;
    }

    setBusy(button, true);

    var nextSows = current.concat([sowId]);
    var payload  = {};
    payload['field_2143'] = nextSows;

    SCW.knackAjax({
      url:  SCW.knackRecordUrl(writeView, docId),
      type: 'PUT',
      data: JSON.stringify(payload),
      success: function () {
        ns.renderToast('Document linked to SOW', 'success');
        // Refresh view_3926 so the docs index rebuilds on the next
        // pipeline pass (event-binding in init re-runs renderMatrix
        // after a knack-view-render).
        try {
          var v = Knack && Knack.views && Knack.views[writeView];
          if (v && v.model && typeof v.model.fetch === 'function') v.model.fetch();
        } catch (e) { /* ignore */ }
      },
      error: function (xhr) {
        setBusy(button, false);
        if (CFG.debug) console.warn('[BidReview] Link doc → SOW failed:', xhr && xhr.status, xhr && xhr.responseText);
        var msg = 'Link failed';
        if (xhr && xhr.status === 403) {
          msg = 'Link failed — view_3926 must allow inline-edit on field_2143';
        }
        ns.renderToast(msg, 'error');
      }
    });
  }

  // ── Disconnect (NOT delete) a DOC_file from this SOW ──
  //
  // Removes this SOW id from the doc's field_2143 connection. The
  // DOC_files record itself stays — only the connection to this SOW
  // is severed. After save, the doc moves from "Linked" to
  // "Available from project" on the next pipeline pass.
  function handleDocUnlinkFromSow(button) {
    var docId   = button.getAttribute('data-doc-id');
    var sowId   = button.getAttribute('data-sow-id');
    var current = (button.getAttribute('data-current-sows') || '')
                    .split(',').filter(Boolean);
    if (!docId || !sowId) return;

    var nextSows = [];
    for (var i = 0; i < current.length; i++) {
      if (current[i] !== sowId) nextSows.push(current[i]);
    }
    if (nextSows.length === current.length) return; // wasn't linked

    var writeView = CFG.docFilesViewKey;
    if (!writeView || !SCW.knackRecordUrl) {
      ns.renderToast('Unlink skipped — doc files view not configured', 'error');
      return;
    }

    setBusy(button, true);

    var payload = {};
    payload['field_2143'] = nextSows;

    SCW.knackAjax({
      url:  SCW.knackRecordUrl(writeView, docId),
      type: 'PUT',
      data: JSON.stringify(payload),
      success: function () {
        ns.renderToast('Document disconnected from SOW', 'success');
        try {
          var v = Knack && Knack.views && Knack.views[writeView];
          if (v && v.model && typeof v.model.fetch === 'function') v.model.fetch();
        } catch (e) { /* ignore */ }
      },
      error: function (xhr) {
        setBusy(button, false);
        if (CFG.debug) console.warn('[BidReview] Unlink doc from SOW failed:', xhr && xhr.status, xhr && xhr.responseText);
        var msg = 'Unlink failed';
        if (xhr && xhr.status === 403) {
          msg = 'Unlink failed — view_3926 must allow inline-edit on field_2143';
        }
        ns.renderToast(msg, 'error');
      }
    });
  }

  // ── Doc-type filter chip click ──
  //
  // Sets data-filter on the panel and toggles the active chip class.
  // The actual show/hide of items is JS-driven (CSS attribute
  // selectors can't dynamically match arbitrary values).
  function handleDocFilter(button) {
    var panel = button.closest('.scw-bid-review__docs');
    if (!panel) return;
    var value = button.getAttribute('data-filter') || '__all__';

    var chips = panel.querySelectorAll('.scw-bid-review__docs-chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].classList.toggle('is-active', chips[i] === button);
    }
    panel.setAttribute('data-filter', value);

    var items = panel.querySelectorAll('.scw-bid-review__docs-item');
    for (var j = 0; j < items.length; j++) {
      var t = items[j].getAttribute('data-doc-type') || '__none__';
      var show = value === '__all__' || t === value;
      items[j].style.display = show ? '' : 'none';
    }
  }

  // ── Bump project margin (margin-low warning button) ──
  //
  // view_3923 is a FORM rendering field_2158 as an editable input.
  // Click flow: set the input via .val + change (so Knack\'s internal
  // model syncs), submit the form, reload the page once Knack fires
  // its update-record event (or after a 3s timeout fallback).
  var MARGIN_FORM_VIEW = 'view_3923';

  /** Refetch the next-step SOW grid (view_3918). Its re-render is what the
   *  page listens for: v1's onViewRender hook asks v2 to repaint, and v2's
   *  section signature now carries this row (margin.js rowSignature), so
   *  the SOW header rebuilds with the fresh margin / survey costs. */
  function refetchNextStepView() {
    try {
      var v = Knack && Knack.views && Knack.views[CFG.nextStepViewKey];
      if (v && v.model && typeof v.model.fetch === 'function') v.model.fetch();
    } catch (e) { /* ignore */ }
  }

  function handleSetProjectMargin(button) {
    var sowId     = button.getAttribute('data-sow-id') || '';
    var marginVal = parseFloat(button.getAttribute('data-margin-value'));
    var marginPct = button.getAttribute('data-margin-pct') || '';
    if (!isFinite(marginVal)) marginVal = parseFloat(marginPct) / 100;
    if (!isFinite(marginVal)) return;

    if (!window.confirm(
      'Bump project margin to ' + marginPct + '% on this SOW?'
    )) return;

    var decNum = Math.round(marginVal * 10000) / 10000;
    if (!ns.margin || typeof ns.margin.save !== 'function') {
      legacyMarginFormSubmit(button, decNum, marginPct);
      return;
    }
    // Direct view-based PUT (margin.js save): the record the write form
    // addresses, verified from the response record. No form submit, no page
    // reload — the SOW header repaints from the refetched row instead.
    setBusy(button, true);
    ns.margin.save({ sowId: sowId, decimal: decNum, writeView: CFG.marginWriteView || MARGIN_FORM_VIEW },
      function (res) {
        if (res.ok) {
          ns.renderToast('Project margin set to ' + marginPct + '%' +
            (res.scope === 'form' ? ' (the project-level margin — every SOW on it)' : '') +
            ' — recalculating…', 'success');
          setBusy(button, false);
          button.disabled = true;      // the rebuilt header brings the right buttons back
          refetchNextStepView();
          return;
        }
        setBusy(button, false);
        if (res.reason === 'ignored') {
          ns.renderToast('Knack didn’t keep the margin — ' + (CFG.projectMarginField || 'field_2158') +
            ' isn’t editable on ' + res.view + '. Add it to that form in Builder.', 'error');
          return;
        }
        if (res.reason === 'unavailable' || res.reason === 'no-record' ||
            (res.reason === 'http' && res.status >= 400 && res.status < 500)) {
          // The view-based write can't reach the record from here — the old
          // form-submit flow edits whatever record the form is bound to.
          console.warn('[BidReview] set_project_margin: view-based PUT ' + res.reason +
            (res.status ? ' (HTTP ' + res.status + ')' : '') + ' — falling back to the form submit', res);
          legacyMarginFormSubmit(button, decNum, marginPct);
          return;
        }
        ns.renderToast('Margin update failed' + (res.status ? ' (HTTP ' + res.status + ')' : '') +
          ' — please try again', 'error');
      });
  }

  // The pre-2026-10-16 path, kept as the fallback: set the hidden form's
  // input, submit the form, reload once Knack confirms the update.
  function legacyMarginFormSubmit(button, marginVal, marginPct) {
    setBusy(button, true);

    // Knack inconsistently prefixes form-input ids with the view key.
    // For field_2158 on view_3923 the actual rendered id is plain
    // `field_2158` (no view prefix), while sibling selects DO get the
    // `view_3923-field_2159` form. Scope the lookup to the view
    // container and try every shape Knack might produce.
    var marginFieldKey = CFG.projectMarginField || 'field_2158';
    var $view = $('#' + MARGIN_FORM_VIEW);
    var $input = $view.find(
      '#' + MARGIN_FORM_VIEW + '-' + marginFieldKey + ',' +
      '#' + marginFieldKey + ',' +
      'input[name="' + marginFieldKey + '"]'
    ).first();
    if (!$view.length || !$input.length) {
      console.warn('[BidReview] ' + MARGIN_FORM_VIEW + ' margin input not found');
      ns.renderToast('Margin form not on page — cannot update', 'error');
      setBusy(button, false);
      return;
    }

    // field_2158 is a percent field that expects the decimal form
    // (0.1710, not 17.10). data-margin-value is already the decimal;
    // fall back to dividing the percent by 100 if it\'s missing.
    var decNum = isFinite(marginVal) ? marginVal : (parseFloat(marginPct) / 100);
    if (!isFinite(decNum)) {
      console.warn('[BidReview] invalid margin value', marginVal, marginPct);
      setBusy(button, false);
      return;
    }
    $input.val(decNum.toFixed(4)).trigger('change');

    // Block-the-world overlay. The earlier version only changed the
    // button text — the rest of the page stayed interactive, so a
    // colleague clicking elsewhere or hitting refresh while the PUT
    // was in flight could abort the save and the safety-net reload
    // would still fire, leaving the SOW with the old margin. The
    // overlay covers the page during save, blocks pointer + keyboard
    // events, and shows what's happening.
    var overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:100002;' +
      'background:rgba(15,23,42,.55);' +
      'display:flex;align-items:center;justify-content:center;' +
      'font:600 15px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;' +
      'color:#1e293b;';
    var modal = document.createElement('div');
    modal.style.cssText =
      'background:#fff;padding:20px 28px;border-radius:6px;' +
      'box-shadow:0 10px 30px rgba(0,0,0,.25);min-width:280px;text-align:center;';
    modal.innerHTML =
      '<div style="font-size:13px;color:#64748b;text-transform:uppercase;' +
      'letter-spacing:.05em;margin-bottom:8px;">Updating SOW</div>' +
      '<div>Setting project margin to ' + escapeHtmlInline(marginPct) + '%…</div>' +
      '<div style="margin-top:10px;font:400 12px/1.4 system-ui;color:#64748b;">' +
      'Please don’t refresh or navigate away.</div>';
    overlay.appendChild(modal);
    // Swallow clicks and keyboard so a stray click can't dismiss the
    // form or trigger another action mid-save.
    overlay.addEventListener('click',    function (e) { e.stopPropagation(); e.preventDefault(); });
    overlay.addEventListener('keydown',  function (e) { e.stopPropagation(); e.preventDefault(); });
    document.body.appendChild(overlay);

    // Discourage navigation during the save. Modern browsers ignore
    // the custom message but still show their generic confirm prompt.
    function beforeUnload(e) {
      e.preventDefault();
      e.returnValue = '';
      return '';
    }
    window.addEventListener('beforeunload', beforeUnload);

    var done = false;
    function finish(ok) {
      if (done) return;
      done = true;
      window.removeEventListener('beforeunload', beforeUnload);
      $(document).off('knack-record-update.' + MARGIN_FORM_VIEW + 'BumpMargin');
      $(document).off('knack-form-submit.'   + MARGIN_FORM_VIEW + 'BumpMargin');
      $(document).off('knack-form-submit-error.' + MARGIN_FORM_VIEW + 'BumpMargin');
      if (ok) {
        // Knack's record-update fires AFTER the PUT response, so by
        // here the margin is persisted. Reload to show the new value.
        window.location.reload();
      } else {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        setBusy(button, false);
        ns.renderToast('Margin update failed — please try again', 'error');
      }
    }

    // record-update is the only event that proves the PUT succeeded.
    // form-submit fires before the AJAX, so don't treat it as a
    // success signal — only use it to extend the watchdog if needed.
    $(document).on(
      'knack-record-update.' + MARGIN_FORM_VIEW + 'BumpMargin',
      function () { finish(true); }
    );
    $(document).on(
      'knack-form-submit-error.' + MARGIN_FORM_VIEW + 'BumpMargin',
      function () { finish(false); }
    );

    // Safety net — bumped from 6s to 25s. The previous 6s timeout was
    // tight enough that on a slow connection the reload could fire
    // mid-PUT, leaving the form save aborted. 25s is generous enough
    // to cover slow networks while still rescuing the user if Knack
    // never fires record-update for some reason.
    setTimeout(function () {
      if (!done) {
        console.warn('[BidReview] margin update watchdog fired — reloading');
        finish(true);
      }
    }, 25000);

    // Submit the form. Knack's submit binding lives on the form\'s
    // own submit button; clicking it triggers validation + Knack\'s
    // internal save flow.
    var $form = $view.find('form').first();
    if ($form.length) {
      var $submit = $form.find('button[type="submit"], input[type="submit"]').first();
      if ($submit.length) {
        $submit.trigger('click');
      } else {
        $form.trigger('submit');
      }
    } else {
      console.warn('[BidReview] ' + MARGIN_FORM_VIEW + ' form not found');
      finish(false);
    }
  }

  function escapeHtmlInline(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ── Add PM & Mobilization line item (margin-low warning button) ──

  function handleAddPmMobilization(button) {
    var sowId   = button.getAttribute('data-sow-id');
    var sowName = button.getAttribute('data-sow-name') || sowId;
    if (!sowId) return;

    if (!window.confirm(
      'Add a Project Management & Mobilization line item to ' + sowName + '?'
    )) return;

    // Pull the current Survey Costs value from the input on the same
    // SOW status bar — Make's scenario uses it to compute the new
    // line-item amount. Numeric pass-through (no $ formatting).
    var surveyCostsRaw = '';
    var surveyCostsNum = null;
    var input = document.querySelector(
      '.scw-bid-review__sow-metric-input[data-action="sow_survey_costs"]' +
      '[data-sow-id="' + sowId + '"]'
    );
    if (input) {
      surveyCostsRaw = (input.value || '').trim();
      var stripped = surveyCostsRaw.replace(/[^0-9.\-]/g, '');
      if (stripped !== '') {
        var n = parseFloat(stripped);
        if (isFinite(n)) surveyCostsNum = n;
      }
    }

    setBusy(button, true);
    ns.submitAction({
      actionType:       'add_pm_mobilization',
      sowId:            sowId,
      surveyCosts:      surveyCostsNum,
      surveyCostsRaw:   surveyCostsRaw,
      surveyCostsField: CFG.surveyCostsField || '',
    }).done(function (resp) {
      // Only refresh when Make confirmed it actually created the
      // record. Make signals via {success: true} once the SOW Line
      // Item write has committed.
      if (!resp || resp.success !== true) {
        if (CFG.debug) {
          SCW.debug('[BidReview] add_pm_mobilization: webhook returned non-success', resp);
        }
        return;
      }
      // Force view_3921 (unbid SOW items) to refetch so the just-
      // created PM line item lands in its model BEFORE refreshSilently
      // rebuilds the comparison state. refreshSilently → loadRawData
      // reads from the Knack model, so a stale model = missing row.
      var sowItemsView = Knack && Knack.views && Knack.views[CFG.sowItemsViewKey];
      if (sowItemsView && sowItemsView.model && typeof sowItemsView.model.fetch === 'function') {
        sowItemsView.model.fetch().always(function () {
          refreshSilently();
        });
      } else {
        refreshSilently();
      }
      // The new line item moves the SOW's totals + margin on labor: refetch
      // the next-step grid too so the header's margin / warning repaint.
      refetchNextStepView();
    }).always(function () {
      setBusy(button, false);
    });
  }

  // ── package-level action ────────────────────────────────────

  function findPackageName(grid, pkgId) {
    for (var i = 0; i < grid.packages.length; i++) {
      if (grid.packages[i].id === pkgId) return grid.packages[i].name;
    }
    return pkgId;
  }

  /**
   * Build MDF/IDF dropdown options from view_3822 records.
   * Each record becomes { id, identifier }.
   */
  function buildMdfIdfOptions() {
    var opts = [];
    var seen = {};
    for (var i = 0; i < _mdfIdfRecords.length; i++) {
      var rec = _mdfIdfRecords[i];
      if (!rec.id || seen[rec.id]) continue;
      seen[rec.id] = true;
      // Use field_1642 for the display label
      var name = rec.field_1642 || '';
      if (typeof name === 'string') name = name.replace(/<[^>]*>/g, '').trim();
      opts.push({ id: rec.id, identifier: name || rec.id });
    }
    opts.sort(function (a, b) { return a.identifier.localeCompare(b.identifier); });
    return opts;
  }

  /**
   * Build Connected Devices + Connected To dropdown options from grid rows.
   * Used by the Add to Bid modal for camera/reader items.
   * Returns { bidConnDevice: [...], bidConnTo: [...] }
   */
  /**
   * Build a set of camera/reader IDs that are already claimed as Connected
   * Devices on ANY record (existing bid cells + pending change requests).
   * Excludes the given selfId so the current item's own selections don't
   * block themselves from appearing.
   */
  function buildClaimedDeviceSet(grid, selfId) {
    var TAG = '[ClaimedDevices]';
    var claimed = {};
    SCW.debug(TAG, 'Building claimed set, selfId:', selfId);
    // 1. Existing bid records — scan all cells across all packages
    for (var ri = 0; ri < grid.rows.length; ri++) {
      var row = grid.rows[ri];
      var pkgs = Object.keys(row.cellsByPackage);
      for (var pi = 0; pi < pkgs.length; pi++) {
        var c = row.cellsByPackage[pkgs[pi]];
        if (c.id === selfId) continue; // skip self
        var ids = c.bidConnDeviceIds || [];
        if (ids.length) SCW.debug(TAG, '  bid cell', c.id, 'bidConnDeviceIds:', ids);
        for (var di = 0; di < ids.length; di++) claimed[ids[di]] = true;
      }
    }
    // 2. Pending change requests — check requested bidConnDeviceIds
    var crApi = ns.changeRequests;
    if (crApi && typeof crApi.getPending === 'function') {
      var pending = crApi.getPending();
      var pkeys = Object.keys(pending);
      SCW.debug(TAG, '  pending packages:', pkeys.length);
      for (var pk = 0; pk < pkeys.length; pk++) {
        var items = pending[pkeys[pk]].items || [];
        for (var ii = 0; ii < items.length; ii++) {
          var it = items[ii];
          SCW.debug(TAG, '  pending item:', it.rowId, 'bidRecordId:', it.bidRecordId,
            'displayLabel:', it.displayLabel,
            'req.bidConnDevice:', it.requested && it.requested.bidConnDevice,
            'req.bidConnDeviceIds:', it.requested && it.requested.bidConnDeviceIds);
          // Skip self
          if (it.bidRecordId === selfId || it.rowId === selfId) {
            SCW.debug(TAG, '    → SKIPPED (self)');
            continue;
          }
          var reqIds = (it.requested && it.requested.bidConnDeviceIds) || [];
          for (var qi = 0; qi < reqIds.length; qi++) claimed[reqIds[qi]] = true;
        }
      }
    } else {
      console.warn(TAG, '  ns.changeRequests or getPending not available!');
    }
    var claimedKeys = Object.keys(claimed);
    SCW.debug(TAG, 'Final claimed set (' + claimedKeys.length + '):', claimedKeys);
    return claimed;
  }

  function buildAddConnOptions(grid, selfId) {
    var claimed = buildClaimedDeviceSet(grid, selfId);
    var connDevOpts = [], connToOpts = [];
    var seenDev = {}, seenTo = {};

    for (var ci = 0; ci < grid.rows.length; ci++) {
      var cr = grid.rows[ci];
      var cpkgs = Object.keys(cr.cellsByPackage);

      // noBid / surveyNoBid rows
      if ((cr.noBid || cr.surveyNoBid) && cpkgs.length === 0) {
        var nbLbl = cr.displayLabel || cr.sowProduct || cr.productName || cr.id;
        if (cr.sowProduct && cr.displayLabel && cr.displayLabel !== cr.sowProduct
            && nbLbl.indexOf(cr.sowProduct) === -1) {
          nbLbl = cr.displayLabel + ' \u2014 ' + cr.sowProduct;
        }
        var nbIsCR = cr.proposalBucketId === CAM_READER_BUCKET_ID;
        if (nbIsCR && !seenDev[cr.id] && !claimed[cr.id]) {
          seenDev[cr.id] = true;
          connDevOpts.push({ id: cr.id, identifier: nbLbl, noBid: true, rowId: cr.id });
        }
        var nbMapConn = /^yes$/i.test(String(cr.sowMapConn || '').trim());
        if (nbMapConn && !seenTo[cr.id]) {
          seenTo[cr.id] = true;
          connToOpts.push({ id: cr.id, identifier: nbLbl, noBid: true, rowId: cr.id });
        }
        continue;
      }

      for (var cp = 0; cp < cpkgs.length; cp++) {
        var cc = cr.cellsByPackage[cpkgs[cp]];
        if (!cc.id) continue;

        var lbl = cr.displayLabel || cr.productName || cc.productName || cc.id;
        if (cr.productName && cr.displayLabel && cr.displayLabel !== cr.productName
            && lbl.indexOf(cr.productName) === -1) {
          lbl = cr.displayLabel + ' \u2014 ' + cr.productName;
        }

        var isCR = cr.proposalBucketId === CAM_READER_BUCKET_ID;
        var connToBlank = !cc.bidConnTo || String(cc.bidConnTo).trim() === '';

        if (!seenDev[cc.id] && isCR && connToBlank && !claimed[cc.id]) {
          seenDev[cc.id] = true;
          connDevOpts.push({ id: cc.id, identifier: lbl });
        }
        if (!seenTo[cc.id] && cc.mapConnections) {
          seenTo[cc.id] = true;
          connToOpts.push({ id: cc.id, identifier: lbl });
        }
      }
    }

    return { bidConnDevice: connDevOpts, bidConnTo: connToOpts };
  }

  function findPackageSurveyId(grid, pkgId) {
    for (var i = 0; i < grid.packages.length; i++) {
      if (grid.packages[i].id === pkgId) return grid.packages[i].surveyId || '';
    }
    return '';
  }

  // ── create-new-sow handler (toolbar button) ─────────────────

  function handleCreateNewSow(button) {
    if (!_state) {
      ns.renderToast('Comparison data not loaded yet', 'error');
      return;
    }

    var payload = ns.buildCreateNewSowPayload(_state);
    payload.projectId = getProjectId();
    var matched = (payload.matchedSowItems || []).length;
    var orphans = (payload.orphanBidRecords || []).length;

    if (!matched && !orphans) {
      ns.renderToast('No matched SOW items or orphan bid records to send', 'info');
      return;
    }

    if (!window.confirm(
      'Create a new SOW from ' + matched + ' matched SOW item' +
      (matched === 1 ? '' : 's') + ' and ' + orphans + ' orphan bid record' +
      (orphans === 1 ? '' : 's') + '?'
    )) {
      return;
    }

    button.classList.add('scw-bid-review__btn--busy');
    button.disabled = true;

    ns.submitAction(payload).always(function () {
      button.classList.remove('scw-bid-review__btn--busy');
      button.disabled = false;
    });
  }

  // Per-bid "+ Create new SOW" — fires the create-new-SOW webhook scoped
  // to just this subcontractor's bid (Make builds a whole new SOW from
  // it). Distinct from handleCreateNewSow, which spans the whole state.
  function handleCreateNewSowForPackage(button) {
    if (!_state) {
      ns.renderToast('Comparison data not loaded yet', 'error');
      return;
    }
    var pkgId = button.getAttribute('data-package-id');
    var sowId = button.getAttribute('data-sow-id');
    var grid  = findSowGrid(sowId);
    if (!grid) { ns.renderToast('SOW grid not found', 'error'); return; }

    var payload = ns.buildCreateNewSowForPackagePayload(grid, pkgId);
    payload.projectId = getProjectId();
    var count = (payload.matchedSowItems || []).length + (payload.orphanBidRecords || []).length;
    if (!count) {
      ns.renderToast('This bid has no line items to build a SOW from', 'info');
      return;
    }

    var pkgName = findPackageName(grid, pkgId) || 'this bid';

    function labelOf(it) {
      return it.displayLabel || it.sowItemLabel || it.productName || it.label || '';
    }

    confirmItemSelection({
      title:    'Create new SOW from bid',
      subtitle: pkgName + ' → new SOW',
      confirmLabel: 'Create SOW',
      emptyText: 'This bid has no line items to build a SOW from.',
      groups: [
        { title: 'Existing SOW items', kind: 'matched', items: payload.matchedSowItems || [], labelOf: labelOf },
        { title: 'Bid-only items (no SOW match yet)', kind: 'orphan', items: payload.orphanBidRecords || [], labelOf: labelOf }
      ],
      onConfirm: function (selected) {
        payload.matchedSowItems  = selected.matched || [];
        payload.orphanBidRecords = selected.orphan  || [];

        if (!payload.matchedSowItems.length && !payload.orphanBidRecords.length) {
          ns.renderToast('No items selected — nothing to create', 'info');
          return;
        }

        setBusy(button, true);
        showCopyToast('Creating a new SOW from ' + pkgName + '…');

        ns.submitAction(payload)
          .done(function () {
            if (CFG.debug) SCW.debug('[BidReview] Create new SOW webhook completed — reloading page');
            if (ns.persistAccordionState) ns.persistAccordionState();
            window.location.reload();
          })
          .fail(function (xhr) {
            if (CFG.debug) SCW.debug('[BidReview] Create new SOW webhook timeout/error (status ' + (xhr && xhr.status) + ')');
          })
          .always(function () {
            hideCopyToast();
            setBusy(button, false);
          });
      }
    });
  }

  function handlePackageAction(button, actionType) {
    if (!_state) return;

    var pkgId  = button.getAttribute('data-package-id');
    var sowId  = button.getAttribute('data-sow-id');
    var grid   = findSowGrid(sowId);

    if (!grid) {
      ns.renderToast('SOW grid not found', 'error');
      return;
    }

    // Copy to SOW uses the structured payload builder
    if (actionType === 'package_copy_to_sow') {
      handleCopyToSow(button, pkgId, grid);
      return;
    }

    var rowIds = ns.collectEligible(pkgId, actionType, grid);

    if (!rowIds.length) {
      ns.renderToast('No eligible rows for this action', 'info');
      return;
    }

    var pkgName = findPackageName(grid, pkgId);

    var verb = actionType === 'package_adopt_all'      ? 'Adopt'
             : actionType === 'package_create_missing'  ? 'Create'
             : 'Adopt + Create';

    var confirmed = window.confirm(
      verb + ' ' + rowIds.length + ' row(s) from ' + pkgName +
      ' into ' + grid.sowName + '?'
    );
    if (!confirmed) return;

    setBusy(button, true);

    ns.submitAction({
      actionType: actionType,
      packageId:  pkgId,
      sowId:      sowId,
      rowIds:     rowIds,
    }).done(function () {
      refreshSilently();
    }).always(function () {
      setBusy(button, false);
    });
  }

  // ── Reopen Bid — status → Draft + unlock line items ─────────
  //
  // Puts a submitted bid back into an editable state:
  //   1. bid package status (field_2550) → "Draft"  (write via view_3573)
  //   2. every line item on that bid: lock flag (field_2551) → "No"
  //      (write via the bid-review source view, CFG.viewKey)
  // All client-side view PUTs — no webhook. Refreshes the matrix after.
  function handleReopenBid(button) {
    if (!_state) return;

    var pkgId = button.getAttribute('data-package-id');
    var sowId = button.getAttribute('data-sow-id');
    var grid  = findSowGrid(sowId);
    if (!grid) { ns.renderToast('SOW grid not found', 'error'); return; }

    if (!SCW.knackRecordUrl || !SCW.knackAjax) {
      ns.renderToast('Cannot reopen — Knack helpers unavailable', 'error');
      return;
    }

    var statusField = CFG.fieldKeys.bidStatus;          // field_2550
    var lockField   = 'field_2551';                      // line-item finalize/lock
    var pkgView     = CFG.bidPackagesViewKey;            // view_3573 (bid package)
    var itemView    = CFG.viewKey;                       // view_3680 (bid line items)

    // Collect every line item record id for this package across the grid.
    var itemIds = [];
    var seen = {};
    for (var i = 0; i < grid.rows.length; i++) {
      var cell = grid.rows[i].cellsByPackage && grid.rows[i].cellsByPackage[pkgId];
      if (cell && cell.id && !seen[cell.id]) { seen[cell.id] = true; itemIds.push(cell.id); }
    }

    var pkgName = findPackageName(grid, pkgId) || 'this bid';
    if (!window.confirm(
      'Reopen ' + pkgName + '?\n\nThis sets the bid status back to Draft and ' +
      'unlocks ' + itemIds.length + ' line item' + (itemIds.length === 1 ? '' : 's') +
      ' so they can be edited again.'
    )) return;

    setBusy(button, true);
    // In-process feedback: a persistent spinner toast that ticks as each line
    // item unlocks, so a wide bid (30+ PUTs over several seconds) reads as
    // "working" rather than frozen. Replaced by the success/partial toast +
    // grid refresh once every record has settled.
    showCopyToast('Reopening ' + pkgName + ' — unlocking ' + itemIds.length +
      ' item' + (itemIds.length === 1 ? '' : 's') + '…');

    // ── Reliability layer (mirrors mirror-connection-sync.js) ──────
    // Knack rate-limits at ~10 req/s; a wide bid (30+ items) bursts past
    // that and loses PUTs to 429s. So: cap concurrency, and retry
    // transient failures (429 / 5xx / 408 / network) with exponential
    // backoff + jitter. Permanent 4xx (403/404/400) don't retry.
    var MAX_CONCURRENT = 4;
    var MAX_ATTEMPTS   = 4;
    var BASE_BACKOFF   = 350;

    function isTransient(status) {
      return status === 0 || status === 408 || status === 429 ||
             (status >= 500 && status <= 599);
    }

    // Resolves to { ok, recordId, status } either way — a single failed
    // PUT never rejects the batch (which would show a false "failed"
    // toast while the rest landed). Caller tallies the results.
    function putWithRetry(viewId, recordId, fieldKey, value) {
      return new Promise(function (resolve) {
        var attempt = 0;
        var data = {};
        data[fieldKey] = value;
        function go() {
          attempt++;
          SCW.knackAjax({
            url:  SCW.knackRecordUrl(viewId, recordId),
            type: 'PUT',
            data: JSON.stringify(data),
            success: function (resp) {
              if (typeof SCW.syncKnackModel === 'function') {
                SCW.syncKnackModel(viewId, recordId, resp, fieldKey, value);
              }
              resolve({ ok: true, recordId: recordId });
            },
            error: function (xhr) {
              var status = xhr && xhr.status;
              if (isTransient(status) && attempt < MAX_ATTEMPTS) {
                var delay = BASE_BACKOFF * Math.pow(2, attempt - 1) +
                            Math.floor(Math.random() * 250);
                if (CFG.debug) {
                  console.warn('[BidReview] transient PUT ' + status + ' on ' + recordId +
                    ' — retry ' + attempt + '/' + (MAX_ATTEMPTS - 1) + ' in ' + delay + 'ms');
                }
                setTimeout(go, delay);
                return;
              }
              if (CFG.debug) {
                console.warn('[BidReview] Reopen PUT failed for', viewId, recordId, fieldKey,
                  '→', status, xhr && xhr.responseText);
              }
              resolve({ ok: false, recordId: recordId, status: status });
            }
          });
        }
        go();
      });
    }

    // Concurrency-limited runner — keeps at most maxConcurrent PUTs in
    // flight, starting the next as each settles. Results preserve order.
    function runBatched(taskFns, maxConcurrent) {
      return new Promise(function (resolve) {
        var results = [];
        var next = 0, running = 0, settled = 0;
        if (!taskFns.length) { resolve(results); return; }
        function pump() {
          while (running < maxConcurrent && next < taskFns.length) {
            var idx = next++;
            running++;
            taskFns[idx]().then(function (res) {
              results[this.idx] = res;
              running--; settled++;
              if (settled === taskFns.length) resolve(results);
              else pump();
            }.bind({ idx: idx }));
          }
        }
        pump();
      });
    }

    // Status flip first (so we always know its outcome), then the
    // line-item unlocks batched through the concurrency-limited queue.
    putWithRetry(pkgView, pkgId, statusField, 'Draft').then(function (statusRes) {
      var unlockedSoFar = 0;
      var itemTasks = itemIds.map(function (id) {
        return function () {
          return putWithRetry(itemView, id, lockField, 'No').then(function (res) {
            if (res.ok) unlockedSoFar++;
            updateCopyToastMessage('Reopening ' + pkgName + ' — unlocked ' +
              unlockedSoFar + ' of ' + itemIds.length + ' item' +
              (itemIds.length === 1 ? '' : 's') + '…');
            return res;
          });
        };
      });
      return runBatched(itemTasks, MAX_CONCURRENT).then(function (itemResults) {
        var failedItems = 0;
        for (var r = 0; r < itemResults.length; r++) if (!itemResults[r].ok) failedItems++;
        var unlocked = itemIds.length - failedItems;

        // Drop the in-process toast; the outcome toast + grid refresh below
        // now reflect the finished state.
        hideCopyToast();

        if (!statusRes.ok && failedItems === itemIds.length) {
          ns.renderToast('Reopen failed — please retry', 'error');
        } else if (statusRes.ok && failedItems === 0) {
          ns.renderToast('Bid reopened — status set to Draft and ' +
            unlocked + ' item' + (unlocked === 1 ? '' : 's') + ' unlocked', 'success');
          // A sub's held re-price request (quote-extension: SOW status "Re-Price Requested"):
          // this reopen IS the decision — tell Make so the status, the deal tasks and the
          // sub's comment follow. No-op on any other SOW.
          try {
            var qx = window.SCW && SCW.quoteExtension;
            if (qx && typeof qx.afterReopenBid === 'function') qx.afterReopenBid(sowId);
          } catch (eQx) { /* never blocks the reopen */ }
        } else {
          var parts = [];
          parts.push(statusRes.ok ? 'status set to Draft' : 'status NOT updated');
          parts.push(unlocked + '/' + itemIds.length + ' items unlocked');
          ns.renderToast('Bid partially reopened — ' + parts.join('; ') +
            '. Check the console for details.', 'info');
        }
        // Fire ClickUp webhook (fire-and-forget — failure here doesn't
        // undo the Knack writes that already landed).
        if (CFG.reopenBidWebhook) {
          var user = null;
          try {
            var u = (typeof Knack !== 'undefined' && Knack.getUserAttributes)
              ? Knack.getUserAttributes() : null;
            if (u && typeof u === 'object') {
              user = { id: u.id || '', name: u.name || '', email: u.email || '' };
            }
          } catch (e) {}
          SCW.knackAjax({
            url:  CFG.reopenBidWebhook,
            type: 'POST',
            data: JSON.stringify({
              bidId:     pkgId,
              projectId: getProjectId(),
              user:      user
            }),
            error: function (xhr) {
              if (CFG.debug) console.warn('[BidReview] Reopen webhook failed', xhr && xhr.status);
            }
          });
        }

        refreshSilently();
      });
    }).then(function () { setBusy(button, false); });
  }

  // ── Copy to SOW — processing toast + poll refresh ────────────

  var COPY_TOAST_ID  = 'scw-bid-review-copy-toast';
  var COPY_CSS_ID    = 'scw-bid-review-copy-css';
  var COPY_POLL_MS    = 5000;     // poll every 5s
  var COPY_TIMEOUT_MS = 120000;  // stop after 2 minutes
  var _copyPollTimer  = null;

  function injectCopyToastStyle() {
    if (document.getElementById(COPY_CSS_ID)) return;
    var s = document.createElement('style');
    s.id = COPY_CSS_ID;
    s.textContent = [
      '#' + COPY_TOAST_ID + ' {',
      '  position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);',
      '  background: #1e3a5f; color: #fff; padding: 12px 20px;',
      '  border-radius: 8px; font-size: 13px; font-weight: 500;',
      '  box-shadow: 0 4px 12px rgba(0,0,0,.18); z-index: 10000;',
      '  display: flex; align-items: center; gap: 10px;',
      '  transition: opacity 300ms ease;',
      '}',
      '#' + COPY_TOAST_ID + ' .scw-copy-spinner {',
      '  width: 14px; height: 14px; border: 2px solid rgba(255,255,255,.3);',
      '  border-top-color: #fff; border-radius: 50%;',
      '  animation: scwCopySpin .8s linear infinite; flex-shrink: 0;',
      '}',
      '#' + COPY_TOAST_ID + ' .scw-copy-close {',
      '  background: none; border: none; color: rgba(255,255,255,.7);',
      '  font-size: 18px; cursor: pointer; padding: 0 0 0 6px;',
      '  line-height: 1; font-weight: 700; flex-shrink: 0;',
      '}',
      '#' + COPY_TOAST_ID + ' .scw-copy-close:hover { color: #fff; }',
      '@keyframes scwCopySpin { to { transform: rotate(360deg); } }'
    ].join('\n');
    document.head.appendChild(s);
  }

  function showCopyToast(message) {
    injectCopyToastStyle();
    hideCopyToast(true); // remove any existing toast instantly

    var toast = document.createElement('div');
    toast.id = COPY_TOAST_ID;

    var spinner = document.createElement('span');
    spinner.className = 'scw-copy-spinner';
    toast.appendChild(spinner);

    var msg = document.createElement('span');
    msg.className = 'scw-copy-msg';
    msg.textContent = message;
    toast.appendChild(msg);

    var closeBtn = document.createElement('button');
    closeBtn.className = 'scw-copy-close';
    closeBtn.textContent = '\u00d7';
    closeBtn.title = 'Dismiss and stop refreshing';
    closeBtn.addEventListener('click', function () {
      stopCopyPoll();
      hideCopyToast();
    });
    toast.appendChild(closeBtn);

    document.body.appendChild(toast);
  }

  // Update the persistent toast's message in place (progress ticks) without
  // tearing it down + rebuilding (which flashes the spinner).
  function updateCopyToastMessage(message) {
    var toast = document.getElementById(COPY_TOAST_ID);
    if (!toast) return;
    var msg = toast.querySelector('.scw-copy-msg');
    if (msg) msg.textContent = message;
  }

  function hideCopyToast(instant) {
    var toast = document.getElementById(COPY_TOAST_ID);
    if (!toast) return;
    if (instant) { toast.remove(); return; }
    toast.style.opacity = '0';
    setTimeout(function () { if (toast.parentNode) toast.remove(); }, 350);
  }

  // Poll while a copy-to-SOW sync runs in Make. Each tick re-reads the grid
  // (the v2 data layer's refetchAll — every source view from the server, one
  // rebuild — else v1's silent refresh). With `opts` naming the SOW + bid
  // being synced, the poll also watches the v2 grid's remaining differences
  // for that bid's cells on that SOW and stops on its own: none left for two
  // ticks → done; the same count for COPY_STABLE_TICKS ticks in a row → Make
  // is done and what is left is not something the sync writes (the toast
  // says how many lines still differ). Neither is judged before COPY_GRACE_MS
  // (Make has not necessarily started). Otherwise it runs to COPY_TIMEOUT_MS.
  var COPY_STABLE_TICKS = 4;       // 4 × COPY_POLL_MS with no change → settled
  var COPY_GRACE_MS     = 15000;   // no verdict before Make had this long
  function startCopyPoll(opts) {
    stopCopyPoll();
    var elapsed = 0, lastCount = null, stable = 0, zeros = 0;

    _copyPollTimer = setInterval(function () {
      elapsed += COPY_POLL_MS;
      // What the grid shows NOW — the previous tick's re-read has landed.
      var remaining = opts ? copySyncRemaining(opts.sowId, opts.pkgId) : null;
      if (remaining != null && elapsed >= COPY_GRACE_MS) {
        zeros  = (remaining === 0) ? zeros + 1 : 0;
        stable = (remaining === lastCount) ? stable + 1 : 0;
        if (zeros >= 2) {
          stopCopyPoll();
          hideCopyToast();
          ns.renderToast(opts.sowName + ' now matches ' + opts.pkgName, 'success');
          return;
        }
        if (stable >= COPY_STABLE_TICKS) {
          stopCopyPoll();
          hideCopyToast();
          ns.renderToast('Sync applied \u2014 ' + remaining + ' line' + (remaining === 1 ? '' : 's') +
            ' on ' + opts.sowName + ' still differ' + (remaining === 1 ? 's' : '') + ' from ' +
            opts.pkgName + ' (see the flagged cells)', 'info');
          return;
        }
      }
      lastCount = remaining;
      copyPollTick();

      if (elapsed >= COPY_TIMEOUT_MS) {
        stopCopyPoll();
        hideCopyToast();
        ns.renderToast('Sync may still be processing \u2014 refresh to check', 'info');
      }
    }, COPY_POLL_MS);
  }
  // One re-read of the grid: the v2 data layer refetches every source view
  // from the server and rebuilds once; v1's silent refresh otherwise.
  function copyPollTick() {
    try {
      var v2d = window.SCW.bidReviewV2 && window.SCW.bidReviewV2.data;
      if (v2d && typeof v2d.refetchAll === 'function') { v2d.refetchAll(); return; }
    } catch (e) {}
    refreshSilently();
  }
  // Differences the v2 grid still shows between this bid's cells and the SOW
  // items on this SOW (getMismatches .any per matched row, over every group
  // and subgroup of that SOW's grid) — null when the v2 state is not there.
  function copySyncRemaining(sowId, pkgId) {
    var v2 = window.SCW.bidReviewV2;
    var st = v2 && v2.lastState, T = v2 && v2.transform;
    if (!st || !st.sowGrids || !T || typeof T.getMismatches !== 'function') return null;
    for (var g = 0; g < st.sowGrids.length; g++) {
      var grid = st.sowGrids[g];
      if (!grid || grid.sowId !== sowId) continue;
      var lists = [grid.rows || []], groups = grid.groups || [];
      for (var i = 0; i < groups.length; i++) {
        lists.push(groups[i].rows || []);
        var subs = groups[i].subgroups || [];
        for (var j = 0; j < subs.length; j++) lists.push(subs[j].rows || []);
      }
      var n = 0, seen = {};
      for (var l = 0; l < lists.length; l++) {
        for (var r = 0; r < lists[l].length; r++) {
          var row = lists[l][r];
          if (!row || !row.sowItem || seen[row.id]) continue;
          seen[row.id] = true;
          var cell = row.cellsByPackage && row.cellsByPackage[pkgId];
          if (!cell) continue;
          var m = null;
          try { m = T.getMismatches(row, cell); } catch (e) {}
          if (m && m.any) n++;
        }
      }
      return n;
    }
    return null;   // that SOW's grid is not in the state (yet)
  }
  ns.copySyncRemaining = copySyncRemaining;   // test seam

  function stopCopyPoll() {
    if (_copyPollTimer) {
      clearInterval(_copyPollTimer);
      _copyPollTimer = null;
    }
  }

  var COPYSYNC_CSS_ID     = 'scw-bid-review-copysync-css';
  var COPYSYNC_OVERLAY_ID = 'scw-bid-review-copysync-overlay';

  function injectCopySyncStyle() {
    if (document.getElementById(COPYSYNC_CSS_ID)) return;
    var s = document.createElement('style');
    s.id = COPYSYNC_CSS_ID;
    s.textContent = [
      '#' + COPYSYNC_OVERLAY_ID + ' {',
      '  position: fixed; inset: 0; background: rgba(15,23,42,.45);',
      '  z-index: 10001; display: flex; align-items: center; justify-content: center;',
      '}',
      '#' + COPYSYNC_OVERLAY_ID + ' .scw-copysync-modal {',
      '  background: #fff; border-radius: 10px; width: 460px; max-width: calc(100vw - 32px);',
      '  max-height: calc(100vh - 64px); display: flex; flex-direction: column;',
      '  box-shadow: 0 12px 40px rgba(0,0,0,.25); overflow: hidden;',
      '}',
      '.scw-copysync-modal__header { padding: 16px 18px 12px; border-bottom: 1px solid #e2e8f0; }',
      '.scw-copysync-modal__title { font-size: 16px; font-weight: 700; color: #07467c; }',
      '.scw-copysync-modal__subtitle { font-size: 12px; color: #64748b; margin-top: 2px; }',
      '.scw-copysync-modal__body { padding: 14px 18px; overflow-y: auto; font-size: 13px; color: #334155; }',
      '.scw-copysync-modal__summary { margin-bottom: 12px; }',
      '.scw-copysync-modal__group { margin-bottom: 14px; }',
      '.scw-copysync-modal__group-head {',
      '  display: flex; align-items: center; justify-content: space-between;',
      '  font-weight: 700; color: #334155; margin-bottom: 6px;',
      '}',
      '.scw-copysync-modal__group-toggle {',
      '  background: none; border: none; padding: 0; cursor: pointer;',
      '  font-size: 12px; font-weight: 600; color: #2563eb;',
      '}',
      '.scw-copysync-modal__group-toggle:hover { text-decoration: underline; }',
      '.scw-copysync-modal__items { max-height: 200px; overflow-y: auto;',
      '  border: 1px solid #e2e8f0; border-radius: 8px; padding: 4px 0; }',
      '.scw-copysync-modal__item {',
      '  display: flex; align-items: center; gap: 8px; padding: 5px 12px;',
      '  line-height: 1.35; cursor: pointer;',
      '}',
      '.scw-copysync-modal__item:hover { background: #f8fafc; }',
      '.scw-copysync-modal__item input { flex-shrink: 0; }',
      '.scw-copysync-modal__toggle {',
      '  display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px;',
      '  background: #fff7ed; border: 1px solid #fed7aa; border-radius: 8px;',
      '}',
      '.scw-copysync-modal__toggle input { margin-top: 2px; flex-shrink: 0; }',
      '.scw-copysync-modal__toggle-label { font-weight: 600; color: #9a3412; }',
      '.scw-copysync-modal__toggle-hint { font-weight: 400; color: #9a3412; opacity: .85; display: block; margin-top: 2px; }',
      '.scw-copysync-modal__footer { padding: 12px 18px; border-top: 1px solid #e2e8f0;',
      '  display: flex; justify-content: flex-end; gap: 10px; }',
      '.scw-copysync-modal__btn { padding: 8px 16px; border-radius: 6px; font-size: 13px;',
      '  font-weight: 600; cursor: pointer; border: 1px solid transparent; }',
      '.scw-copysync-modal__btn--cancel { background: #fff; color: #475569; border-color: #cbd5e1; }',
      '.scw-copysync-modal__btn--cancel:hover { background: #f1f5f9; }',
      '.scw-copysync-modal__btn--go { background: #07467c; color: #fff; }',
      '.scw-copysync-modal__btn--go:hover { background: #063a66; }'
    ].join('\n');
    document.head.appendChild(s);
  }

  function closeCopySyncModal() {
    var o = document.getElementById(COPYSYNC_OVERLAY_ID);
    if (o && o.parentNode) o.parentNode.removeChild(o);
  }

  // Confirm modal for Update SOW to match Bid. Lists every item the sync
  // will touch — grouped into Updates, New items, and Disconnections —
  // each as a checkbox the user can deselect to leave that item alone.
  // Calls onConfirm({ updates, creates, removals }) with only the
  // still-checked items.
  function confirmCopyToSow(opts) {
    injectCopySyncStyle();
    closeCopySyncModal();

    var overlay = document.createElement('div');
    overlay.id = COPYSYNC_OVERLAY_ID;
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) closeCopySyncModal();
    });

    var modal = document.createElement('div');
    modal.className = 'scw-copysync-modal';

    var header = document.createElement('div');
    header.className = 'scw-copysync-modal__header';
    var title = document.createElement('div');
    title.className = 'scw-copysync-modal__title';
    title.textContent = 'Update SOW to match Bid';
    var subtitle = document.createElement('div');
    subtitle.className = 'scw-copysync-modal__subtitle';
    subtitle.textContent = opts.pkgName + ' → ' + opts.sowName;
    header.appendChild(title);
    header.appendChild(subtitle);
    modal.appendChild(header);

    var body = document.createElement('div');
    body.className = 'scw-copysync-modal__body';

    // Track every rendered checkbox alongside the payload item it controls.
    var rows = [];   // { cb, kind: 'updates'|'creates'|'removals', item }

    // Render one titled group of item checkboxes. Includes a select-all /
    // none toggle in the group header for long lists.
    function renderGroup(titleText, kind, items) {
      if (!items || !items.length) return;

      var section = document.createElement('div');
      section.className = 'scw-copysync-modal__group';

      var head = document.createElement('div');
      head.className = 'scw-copysync-modal__group-head';
      var headLabel = document.createElement('span');
      headLabel.textContent = titleText + ' (' + items.length + ')';
      head.appendChild(headLabel);
      var toggleAll = document.createElement('button');
      toggleAll.type = 'button';
      toggleAll.className = 'scw-copysync-modal__group-toggle';
      toggleAll.textContent = 'Deselect all';
      head.appendChild(toggleAll);
      section.appendChild(head);

      var groupCbs = [];
      var list = document.createElement('div');
      list.className = 'scw-copysync-modal__items';
      for (var i = 0; i < items.length; i++) {
        var rowLabel = document.createElement('label');
        rowLabel.className = 'scw-copysync-modal__item';
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = true;
        var span = document.createElement('span');
        span.textContent = items[i].label || items[i].sowItemId || items[i].bidRecordId || 'Item';
        rowLabel.appendChild(cb);
        rowLabel.appendChild(span);
        list.appendChild(rowLabel);
        rows.push({ cb: cb, kind: kind, item: items[i] });
        groupCbs.push(cb);
      }
      section.appendChild(list);

      toggleAll.addEventListener('click', function () {
        var anyChecked = false;
        for (var c = 0; c < groupCbs.length; c++) { if (groupCbs[c].checked) { anyChecked = true; break; } }
        var next = !anyChecked;
        for (var c2 = 0; c2 < groupCbs.length; c2++) groupCbs[c2].checked = next;
        toggleAll.textContent = next ? 'Deselect all' : 'Select all';
      });

      body.appendChild(section);
    }

    renderGroup('Update existing SOW items', 'updates', opts.payload.updates);
    renderGroup('Create new SOW items',      'creates', opts.payload.creates);
    renderGroup('Disconnect from SOW (on the SOW, not in this bid)', 'removals', opts.payload.removals);

    if (!rows.length) {
      var empty = document.createElement('div');
      empty.className = 'scw-copysync-modal__summary';
      empty.textContent = 'No items will be updated or created.';
      body.appendChild(empty);
    }

    modal.appendChild(body);

    var footer = document.createElement('div');
    footer.className = 'scw-copysync-modal__footer';
    var cancelBtn = document.createElement('button');
    cancelBtn.className = 'scw-copysync-modal__btn scw-copysync-modal__btn--cancel';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', closeCopySyncModal);
    var goBtn = document.createElement('button');
    goBtn.className = 'scw-copysync-modal__btn scw-copysync-modal__btn--go';
    goBtn.textContent = 'Update SOW';
    goBtn.addEventListener('click', function () {
      var selected = { updates: [], creates: [], removals: [] };
      for (var r = 0; r < rows.length; r++) {
        if (rows[r].cb.checked) selected[rows[r].kind].push(rows[r].item);
      }
      closeCopySyncModal();
      opts.onConfirm(selected);
    });
    footer.appendChild(cancelBtn);
    footer.appendChild(goBtn);
    modal.appendChild(footer);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }

  // Generic per-item selection modal (same look as Update SOW to match
  // Bid). opts: { title, subtitle, confirmLabel, emptyText,
  // groups: [{ title, kind, items, labelOf }], onConfirm(selected) }
  // where selected[kind] is the array of still-checked items.
  function confirmItemSelection(opts) {
    injectCopySyncStyle();
    closeCopySyncModal();

    var overlay = document.createElement('div');
    overlay.id = COPYSYNC_OVERLAY_ID;
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) closeCopySyncModal();
    });

    var modal = document.createElement('div');
    modal.className = 'scw-copysync-modal';

    var header = document.createElement('div');
    header.className = 'scw-copysync-modal__header';
    var title = document.createElement('div');
    title.className = 'scw-copysync-modal__title';
    title.textContent = opts.title || 'Confirm';
    header.appendChild(title);
    if (opts.subtitle) {
      var subtitle = document.createElement('div');
      subtitle.className = 'scw-copysync-modal__subtitle';
      subtitle.textContent = opts.subtitle;
      header.appendChild(subtitle);
    }
    modal.appendChild(header);

    var body = document.createElement('div');
    body.className = 'scw-copysync-modal__body';

    var rows = [];   // { cb, kind, item }

    function renderGroup(group) {
      if (!group || !group.items || !group.items.length) return;
      var section = document.createElement('div');
      section.className = 'scw-copysync-modal__group';

      var head = document.createElement('div');
      head.className = 'scw-copysync-modal__group-head';
      var headLabel = document.createElement('span');
      headLabel.textContent = group.title + ' (' + group.items.length + ')';
      head.appendChild(headLabel);
      var toggleAll = document.createElement('button');
      toggleAll.type = 'button';
      toggleAll.className = 'scw-copysync-modal__group-toggle';
      toggleAll.textContent = 'Deselect all';
      head.appendChild(toggleAll);
      section.appendChild(head);

      var groupCbs = [];
      var list = document.createElement('div');
      list.className = 'scw-copysync-modal__items';
      for (var i = 0; i < group.items.length; i++) {
        var item = group.items[i];
        var rowLabel = document.createElement('label');
        rowLabel.className = 'scw-copysync-modal__item';
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = true;
        var span = document.createElement('span');
        span.textContent = (group.labelOf ? group.labelOf(item) : '') ||
          item.label || item.displayLabel || item.productName ||
          item.sowItemId || item.bidRecordId || 'Item';
        rowLabel.appendChild(cb);
        rowLabel.appendChild(span);
        list.appendChild(rowLabel);
        rows.push({ cb: cb, kind: group.kind, item: item });
        groupCbs.push(cb);
      }
      section.appendChild(list);

      toggleAll.addEventListener('click', function () {
        var anyChecked = false;
        for (var c = 0; c < groupCbs.length; c++) { if (groupCbs[c].checked) { anyChecked = true; break; } }
        var next = !anyChecked;
        for (var c2 = 0; c2 < groupCbs.length; c2++) groupCbs[c2].checked = next;
        toggleAll.textContent = next ? 'Deselect all' : 'Select all';
      });

      body.appendChild(section);
    }

    for (var g = 0; g < (opts.groups || []).length; g++) renderGroup(opts.groups[g]);

    if (!rows.length) {
      var empty = document.createElement('div');
      empty.className = 'scw-copysync-modal__summary';
      empty.textContent = opts.emptyText || 'Nothing to include.';
      body.appendChild(empty);
    }
    modal.appendChild(body);

    var footer = document.createElement('div');
    footer.className = 'scw-copysync-modal__footer';
    var cancelBtn = document.createElement('button');
    cancelBtn.className = 'scw-copysync-modal__btn scw-copysync-modal__btn--cancel';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', closeCopySyncModal);
    var goBtn = document.createElement('button');
    goBtn.className = 'scw-copysync-modal__btn scw-copysync-modal__btn--go';
    goBtn.textContent = opts.confirmLabel || 'Confirm';
    goBtn.addEventListener('click', function () {
      var selected = {};
      for (var g2 = 0; g2 < (opts.groups || []).length; g2++) {
        selected[opts.groups[g2].kind] = [];
      }
      for (var r = 0; r < rows.length; r++) {
        if (rows[r].cb.checked) {
          if (!selected[rows[r].kind]) selected[rows[r].kind] = [];
          selected[rows[r].kind].push(rows[r].item);
        }
      }
      closeCopySyncModal();
      opts.onConfirm(selected);
    });
    footer.appendChild(cancelBtn);
    footer.appendChild(goBtn);
    modal.appendChild(footer);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }

  function handleCopyToSow(button, pkgId, grid) {
    var payload = ns.buildCopyToSowPayload(pkgId, grid);

    var disc = (payload.disconnectBids || []).length;
    var total = payload.updates.length + payload.creates.length +
                payload.removals.length + disc;
    if (total === 0) {
      ns.renderToast('Nothing to update \u2014 SOW already matches this bid', 'info');
      return;
    }

    // Friction gate: syncing the bid into the SOW wholesale is meant for
    // the FIRST submission from SVS. On re-submissions it can clobber
    // SOW-side edits made since, so make the user say so explicitly
    // before the item-selection modal opens.
    if (!window.confirm(
      'Are you sure you want to update the SOW to match this bid?\n\n' +
      'Typically this should be done on the FIRST submission from SVS \u2014 ' +
      'NOT on subsequent submissions.'
    )) return;

    var pkgName = findPackageName(grid, pkgId);

    confirmCopyToSow({
      pkgName: pkgName,
      sowName: grid.sowName,
      payload: payload,
      onConfirm: function (selected) {
        // Honor per-item deselection: only sync the items the user left
        // checked in the confirm modal.
        payload.updates  = selected.updates  || [];
        payload.creates  = selected.creates  || [];
        payload.removals = selected.removals || [];

        // Duplicate-bid disconnects are always applied (not deselectable).
        var disc2 = (payload.disconnectBids || []).length;
        var total2 = payload.updates.length + payload.creates.length +
                     payload.removals.length + disc2;
        if (total2 === 0) {
          ns.renderToast('Nothing to update \u2014 SOW already matches this bid', 'info');
          return;
        }

        var summary = [];
        if (payload.updates.length)  summary.push(payload.updates.length  + ' update(s)');
        if (payload.creates.length)  summary.push(payload.creates.length  + ' new item(s)');
        if (payload.removals.length) summary.push(payload.removals.length + ' disconnected from SOW');
        if (disc2) summary.push(disc2 + ' duplicate bid item(s) disconnected');

        showCopyToast('Updating ' + grid.sowName + ' to match ' + pkgName + ': ' + summary.join(', ') + '\u2026');
        startCopyPoll({ sowId: grid.sowId, pkgId: pkgId, sowName: grid.sowName, pkgName: pkgName });

        setBusy(button, true);

        ns.submitAction(payload)
          .done(function () {
        // The 200 means RECEIVED, not done: 06.02's Webhook Response module
        // sits right after its trigger, so Make answers before a single SOW
        // write, and the sync itself runs for tens of seconds on a real bid.
        // Reloading here (the behaviour until 2026-10-28) put the PRE-sync
        // grid back on screen — "the scenario does not appear to be syncing
        // the labels". The poll started above keeps re-reading the grid in
        // place until this bid's cells on this SOW stop differing from the
        // SOW items (see startCopyPoll); only the toast changes here.
        if (CFG.debug) SCW.debug('[BidReview] Copy to SOW webhook accepted — polling until the sync lands');
        updateCopyToastMessage('Updating ' + grid.sowName + ' to match ' + pkgName +
          ' \u2014 Make is applying the changes; the grid re-reads every few seconds\u2026');
      })
      .fail(function (xhr) {
        // Timeout or error — keep polling; Make may still be processing
        if (CFG.debug) {
          SCW.debug('[BidReview] Webhook timeout/error (status ' +
            (xhr && xhr.status) + ') — continuing to poll');
        }
      })
          .always(function () {
            setBusy(button, false);
          });
      }
    });
  }

  // ── change request (per-cell) ────────────────────────────────

  function handleChangeRequest(button, opts) {
    if (!_state || !ns.changeRequests) return;
    opts = opts || {};

    var rowId = button.getAttribute('data-row-id');
    var pkgId = button.getAttribute('data-package-id');
    var sowId = button.getAttribute('data-sow-id');
    var bidRecordId = button.getAttribute('data-bid-record-id') || '';

    // Resolve grid/row/cell robustly (matches by bid record id too, so
    // off-SOW rows whose identity diverges from v1's _state still resolve).
    var t = resolveBidTarget(rowId, pkgId, sowId, bidRecordId);
    // Fall back to the button's SOW grid so the noBid branch below (which
    // needs a grid even with no matched row/cell) still has one.
    var grid = (t && t.grid) || findSowGrid(sowId);
    if (!grid) return;
    var row = t && t.row;
    // No matched row at all → nothing to revise (noBid add-editing is keyed
    // off the row, so without one there's nothing to open).
    if (!row) {
      // Still allow the noBid add-edit path when a bare row exists in the grid.
      for (var i = 0; i < grid.rows.length; i++) {
        if (grid.rows[i].id === rowId) { row = grid.rows[i]; break; }
      }
      if (!row) return;
    }
    if (t && t.pkgId) pkgId = t.pkgId;

    var cell = (t && t.cell) || row.cellsByPackage[pkgId];
    if (!cell) {
      // noBid or surveyNoBid row — re-open add modal for editing the pending add-to-bid item
      if ((row.noBid || row.surveyNoBid) && ns.changeRequests && ns.changeRequests.openAddItem) {
        var pendingData = ns.changeRequests.getPending();
        var pendItem = null;
        if (pendingData[pkgId]) {
          var pitems = pendingData[pkgId].items;
          for (var pi2 = 0; pi2 < pitems.length; pi2++) {
            if (pitems[pi2].rowId === rowId) { pendItem = pitems[pi2]; break; }
          }
        }
        var isCR2 = row.proposalBucketId === CAM_READER_BUCKET_ID;
        var hasMapConn2 = /^yes$/i.test(String(row.sowMapConn || '').trim())
                       || /^yes$/i.test(String(row.bidMapConn || '').trim());
        var showConn2 = hasMapConn2 && !isCR2;
        var addConnOpts2 = { bidMdfIdf: buildMdfIdfOptions() };
        if (showConn2 || isCR2) {
          var ac2 = buildAddConnOptions(grid, rowId);
          addConnOpts2.bidConnDevice = ac2.bidConnDevice;
          addConnOpts2.bidConnTo     = ac2.bidConnTo;
        }
        ns.changeRequests.openAddItem({
          rowId:        rowId,
          pkgId:        pkgId,
          pkgName:      findPackageName(grid, pkgId),
          surveyId:     findPackageSurveyId(grid, pkgId),
          sowId:        sowId,
          sowName:      grid.sowName,
          sowItemId:    row.sowItem || '',
          displayLabel: row.displayLabel,
          productName:  row.productName,
          sowProduct:       row.sowProduct,
          sowQty:           row.sowQty,
          sowFee:           row.sowFee,
          sowLaborDesc:     row.sowLaborDesc,
          sowExistCabling:  row.sowExistCabling,
          sowPlenum:        row.sowPlenum,
          sowExterior:      row.sowExterior,
          sowDropLength:    row.sowDropLength,
          sowConduit:       row.sowConduit,
          sowMdfIdf:        row.mdfIdf || '',
          sowMdfIdfIds:     row.mdfIdfIds || [],
          proposalBucket:   row.proposalBucket || '',
          proposalBucketId: row.proposalBucketId || '',
          sortOrder:        row.sortOrder || 0,
          sowMapConn:       row.sowMapConn || '',
          connOptions:      addConnOpts2,
          gridRows:         grid.rows,
          // Qty: the limit-to-quantity-one flag lives on the bid record
          // (field_2373) and this is a no-bid-record row — nothing to read,
          // so default visible. (The old sowQty > 1 gate blocked requesting
          // a quantity bump on a qty-1 line item.)
          visibility:       { qty: true, cabling: isCR2, connDevice: showConn2 },
          existing:         pendItem,
          // Preserve reinstate identity when re-editing a pending reinstate
          // CR. Without these, re-saving drops the reinstate marker + the bid
          // record id (the existing view_3680 record Make re-links), so the
          // CR degrades into a plain "add" with a null bidRecordId.
          reinstate:        !!(pendItem && pendItem.reinstate),
          bidRecordId:      (pendItem && pendItem.bidRecordId) || '',
        });
      }
      return;
    }

    // Build per-field connection dropdown options from the grid rows.
    // field_2380 (Connected Devices): cameras/readers not yet wired
    // field_2381 (Connected To): networking / headend items
    var claimed = buildClaimedDeviceSet(grid, cell.id);
    var connDevOpts = [], connToOpts = [];
    var seenDev = {}, seenTo = {};

    // Always include currently-connected records so they show pre-selected
    var curDevIds = cell.bidConnDeviceIds || [];
    var curToIds  = cell.bidConnToIds || [];
    var curDevSet = {}, curToSet = {};
    for (var di = 0; di < curDevIds.length; di++) curDevSet[curDevIds[di]] = true;
    for (var ti = 0; ti < curToIds.length; ti++)  curToSet[curToIds[ti]] = true;

    for (var ci = 0; ci < grid.rows.length; ci++) {
      var cr = grid.rows[ci];
      var cpkgs = Object.keys(cr.cellsByPackage);

      // noBid / surveyNoBid rows: no bid cells, but include as connection options
      if ((cr.noBid || cr.surveyNoBid) && cpkgs.length === 0) {
        var nbLbl = cr.displayLabel || cr.sowProduct || cr.productName || cr.id;
        if (cr.sowProduct && cr.displayLabel && cr.displayLabel !== cr.sowProduct
            && nbLbl.indexOf(cr.sowProduct) === -1) {
          nbLbl = cr.displayLabel + ' \u2014 ' + cr.sowProduct;
        }
        var nbIsCamReader = cr.proposalBucketId === CAM_READER_BUCKET_ID;
        // Connected Devices: camera/reader noBid items — skip if claimed elsewhere
        if (nbIsCamReader && !seenDev[cr.id]) {
          seenDev[cr.id] = true;
          connDevOpts.push({ id: cr.id, identifier: nbLbl, noBid: true, rowId: cr.id, currentConnTo: null });
        }
        // Connected To: noBid items with mapConnections flag (field_2231)
        var nbMapConn = /^yes$/i.test(String(cr.sowMapConn || '').trim());
        if (nbMapConn && !seenTo[cr.id]) {
          seenTo[cr.id] = true;
          connToOpts.push({ id: cr.id, identifier: nbLbl, noBid: true, rowId: cr.id });
        }
        continue;
      }

      for (var cp = 0; cp < cpkgs.length; cp++) {
        var cc = cr.cellsByPackage[cpkgs[cp]];
        if (!cc.id || cc.id === cell.id) continue; // skip self

        var lbl = cr.displayLabel || cr.productName || cc.productName || cc.id;
        if (cr.productName && cr.displayLabel && cr.displayLabel !== cr.productName
            && lbl.indexOf(cr.productName) === -1) {
          lbl = cr.displayLabel + ' \u2014 ' + cr.productName;
        }

        var isCamReader = cr.proposalBucketId === CAM_READER_BUCKET_ID;

        // Connected Devices: show ALL Camera/Reader items with current connection info
        if (isCamReader && !seenDev[cc.id]) {
          seenDev[cc.id] = true;
          var connTo = cc.bidConnTo ? String(cc.bidConnTo).trim() : '';
          connDevOpts.push({
            id: cc.id,
            identifier: lbl,
            currentConnTo: connTo || null,
          });
        }

        // Connected To: items where field_2374 (mapConnections) is Yes, or currently selected
        if (!seenTo[cc.id] && (cc.mapConnections || curToSet[cc.id])) {
          seenTo[cc.id] = true;
          connToOpts.push({ id: cc.id, identifier: lbl });
        }
      }
    }

    if (CFG.debug) {
      SCW.debug('[BidReview] connDevOpts:', connDevOpts.length,
                  'connToOpts:', connToOpts.length);
    }

    // SOW-source revisions reshape row.sow* into a cell-shape so the
    // existing CR modal\'s prefill logic (cell[fd.key]) reads from the
    // SOW item record. The CR still targets the bid cell — we\'re just
    // asking the bidder to match SOW values.
    var modalCell = cell;
    if (opts.sourceFromSow) {
      var rate = (row.sowQty > 0 && row.sowFee > 0) ? (row.sowFee / row.sowQty) : 0;
      modalCell = {
        id:               cell.id,
        productName:      row.sowProduct || row.productName,
        qty:              row.sowQty,
        rate:             rate,
        laborDesc:        row.sowLaborDesc,
        bidExistCabling:  row.sowExistCabling,
        bidPlenum:        row.sowPlenum,
        bidExterior:      row.sowExterior,
        bidDropLength:    row.sowDropLength,
        bidConduit:       row.sowConduit,
        bidConnDevice:    row.sowConnDevice || '',
        bidConnDeviceIds: row.sowConnDeviceIds || [],
        bidConnTo:        '',
        bidConnToIds:     [],
        bidMdfIdf:        row.sowMdfIdf || '',
        bidMdfIdfIds:     [],
        requireSubBid:    cell.requireSubBid,
      };
      // Designator — prefer the SOW item's ACTUAL prefix/number off the
      // view_3921 model (field_2240_raw carries the exact record id +
      // label; field_1951 the number). Fall back to parsing the computed
      // label ("RA-E-009" → "RA-E-" + 9), which the CR modal resolves to
      // an id by matching the option list's display text. Keys are set
      // ONLY when a value is found — an absent key falls back to the
      // bid's current designator (no change requested).
      try {
        var siViewKey = (ns.CONFIG && ns.CONFIG.sowItemsViewKey) || 'view_3921';
        var siView = window.Knack && Knack.views && Knack.views[siViewKey];
        var siModels = siView && siView.model && siView.model.data &&
                       siView.model.data.models;
        for (var sim = 0; sim < (siModels ? siModels.length : 0); sim++) {
          var siAttrs = siModels[sim] && siModels[sim].attributes;
          if (!siAttrs || siAttrs.id !== row.sowItem) continue;
          var pRaw = siAttrs.field_2240_raw;
          if (Array.isArray(pRaw) && pRaw.length && pRaw[0] && pRaw[0].id) {
            modalCell.bidDropPrefix    = pRaw[0].identifier || '';
            modalCell.bidDropPrefixIds = [pRaw[0].id];
          }
          var dnRaw = siAttrs.field_1951_raw != null
            ? siAttrs.field_1951_raw : siAttrs.field_1951;
          var dn = parseFloat(String(dnRaw == null ? '' : dnRaw)
            .replace(/[^0-9.\-]/g, ''));
          if (isFinite(dn)) modalCell.dropNumber = dn;
          break;
        }
      } catch (e) { /* model not loaded — label parse below covers it */ }
      if (modalCell.bidDropPrefix == null) {
        var sowDesigLbl = String(row.sowItemLabel || '').trim();
        var desigMatch = /^(.*?)(\d+)\s*$/.exec(sowDesigLbl);
        if (desigMatch && desigMatch[1]) {
          modalCell.bidDropPrefix = desigMatch[1];
          if (modalCell.dropNumber == null) {
            modalCell.dropNumber = parseInt(desigMatch[2], 10);
          }
        }
      }
    }

    ns.changeRequests.open({
      rowId:        rowId,
      pkgId:        pkgId,
      pkgName:      findPackageName(grid, pkgId),
      surveyId:     findPackageSurveyId(grid, pkgId),
      sowId:        sowId,
      sowName:      grid.sowName,
      sowItemId:    row.sowItem || '',
      displayLabel: row.displayLabel,
      productName:  row.productName,
      cell:         modalCell,
      // Always pass the real bid record as bidCell — the modal\'s
      // change-detection logic compares form values against it. When
      // sourceFromSow, modalCell holds SOW values and bidCell keeps
      // the bid values so the diff reads correctly.
      bidCell:      cell,
      sourceFromSow: !!opts.sourceFromSow,
      connOptions:  { bidConnDevice: connDevOpts, bidConnTo: connToOpts, bidMdfIdf: buildMdfIdfOptions() },
      gridRows:     grid.rows,
      // Field visibility DERIVES from the record — not from data-vis-*
      // attrs on the button that opened the modal (v2's comparison-grid
      // buttons carry none, which used to compute all-false and hide Qty +
      // the cabling group entirely). Rules:
      //   • cabling group (Existing / Plenum / Exterior / Drop / Conduit)
      //     → proposal bucket is Camera or Reader (render.js showCabling).
      //   • qty → hidden only when the bid record's FLAG_limit-to-quantity-
      //     one (field_2373 → cell.limitQtyOne) is set.
      //   • connected devices → map-connection flag Yes on either side.
      visibility: (function () {
        var isCamReaderBkt = row.proposalBucketId === CAM_READER_BUCKET_ID ||
          /^(cameras?|readers?)$/i.test(String(row.proposalBucket || '').trim());
        var yes = function (v) { return v && /^yes$/i.test(String(v).trim()); };
        return {
          qty:        !(cell && cell.limitQtyOne),
          cabling:    isCamReaderBkt,
          connDevice: yes(row.sowMapConn) || yes(row.bidMapConn) ||
                      yes(cell && cell.bidMapConn),
        };
      })(),
    });
  }

  // ── remove from bid (per-cell) ────────────────────────────────

  function handleRemoveFromBid(button) {
    if (!_state || !ns.changeRequests) return;

    var rowId = button.getAttribute('data-row-id');
    var pkgId = button.getAttribute('data-package-id');
    var sowId = button.getAttribute('data-sow-id');
    var bidRecordId = button.getAttribute('data-bid-record-id') || '';

    var t = resolveBidTarget(rowId, pkgId, sowId, bidRecordId);
    if (!t || !t.row) return;
    var grid = t.grid;
    var row  = t.row;
    var cell = t.cell;
    pkgId = t.pkgId || pkgId;
    if (!cell) return;

    // v2 stacked-duplicate override: when two bid line items on one bid
    // map to the same SOW item, the grid collapses them into one row, so
    // cellsByPackage[pkgId] is only the FIRST. The v2 Remove button on a
    // stacked duplicate carries data-bid-record-id for the SPECIFIC bid
    // record the user clicked — act on that record, not the kept one.
    // (The PRIMARY Remove now also carries data-bid-record-id === cell.id;
    // the mismatch check keeps this a no-op there.)
    if (bidRecordId && bidRecordId !== cell.id) {
      cell = {
        id:          bidRecordId,
        productName: button.getAttribute('data-bid-product') || cell.productName
      };
    }

    ns.changeRequests.openRemove({
      // Key the pending item by the button's data-row-id so v2's pending-card
      // lookup (findPendingItem by its own row.id) still matches.
      rowId:        rowId,
      pkgId:        pkgId,
      pkgName:      findPackageName(grid, pkgId),
      surveyId:     findPackageSurveyId(grid, pkgId),
      sowId:        grid.sowId,
      sowName:      grid.sowName,
      sowItemId:    row.sowItem || '',
      displayLabel: row.displayLabel,
      productName:  row.productName,
      cell:         cell,
    });
  }

  // ── create a NEW SOW line item from a (duplicate) bid record ──────
  // For the "keep both" case where two bid line items on one bid map to
  // the SAME SOW item: split one off onto its own new SOW line item.
  // The bid record isn't its own grid row (the grid collapses dupes), so
  // pull the FULL raw record straight from the bid view (view_3680) model
  // by id and ship it through the existing Add-to-SOW webhook — Make
  // builds the new SOW item from sourceRecord. (Re-pointing the bid
  // record's REL_sow-line-item at the new SOW item is the Make scenario's
  // job — the bid auto-sync may need a tweak for this path.)
  function handleCreateSowFromBid(button) {
    var bidId = button.getAttribute('data-bid-record-id') ||
                button.getAttribute('data-row-id');
    var sowId = button.getAttribute('data-sow-id');
    if (!bidId) return;

    var FKsow = (CFG.fieldKeys && CFG.fieldKeys.relatedSowItem) || 'field_2404';

    var raw = null;
    try {
      var v = Knack.views && Knack.views[CFG.viewKey];   // view_3680 (bids)
      var models = (v && v.model && v.model.data && v.model.data.models) || [];
      for (var i = 0; i < models.length; i++) {
        var a = models[i] && models[i].attributes;
        if (a && a.id === bidId) { raw = a; break; }
      }
    } catch (e) { /* fall through */ }
    if (!raw) {
      if (ns.renderToast) ns.renderToast('Could not find the bid record to copy', 'error');
      return;
    }

    // The SOW item this bid was SHARING (for Make context).
    var prevSowItemId = '';
    try {
      var rc = raw[FKsow + '_raw'];
      if (Array.isArray(rc) && rc[0]) prevSowItemId = rc[0].id || '';
      else if (rc && rc.id) prevSowItemId = rc.id;
    } catch (e2) { /* ignore */ }

    // sourceRecord Make receives — SOW connection CLEARED so the bid
    // auto-sync treats it as unconnected (won't update the shared SOW
    // item) and the NEW SOW item becomes this bid item's source of truth.
    var sourceRecord = $.extend({}, raw);
    sourceRecord[FKsow] = '';
    sourceRecord[FKsow + '_raw'] = [];

    setBusy(button, true);

    function fireWebhook() {
      ns.submitAction({
        actionType:           'row_add_to_sow',
        reviewRowId:          bidId,
        sowId:                sowId,
        sourceRecord:         sourceRecord,
        // Signal this is the duplicate-split path: field_2404 has been
        // cleared on the bid record; create a fresh SOW item and point
        // this bid record's REL_sow-line-item at it (NOT the old one).
        clearedSowConnection: true,
        previousSowItemId:    prevSowItemId
      }).done(function () {
        refreshSilently();
        if (ns.renderToast) ns.renderToast('New SOW line item requested', 'success');
      }).always(function () {
        setBusy(button, false);
      });
    }

    // Clear field_2404 on the bid record NOW (view-based PUT) so the
    // disconnect is persisted before the auto-sync can read the stale
    // connection. If the PUT fails (e.g. field not editable on this
    // view), still fire the webhook — the cleared payload + flag let
    // Make do the clear server-side.
    try {
      var body = {};
      body[FKsow] = [];   // empty connection = cleared
      SCW.knackAjax({
        url:  SCW.knackRecordUrl(CFG.viewKey, bidId),
        type: 'PUT',
        data: JSON.stringify(body),
        success: function (resp) {
          try {
            if (typeof SCW.syncKnackModel === 'function') {
              SCW.syncKnackModel(CFG.viewKey, bidId, resp, FKsow, '');
            }
          } catch (e3) { /* ignore */ }
          fireWebhook();
        },
        error: function () { fireWebhook(); }
      });
    } catch (e4) {
      fireWebhook();
    }
  }

  // ── re-link a bid item to a DIFFERENT SOW line item ───────────────
  // Bid line items carry their "source of truth" SOW line item on
  // REL_sow-line-item (field_2404). When a bid item gets criss-crossed —
  // pointed at the WRONG SOW item — reviewers need to re-point it without
  // deleting/recreating anything. Opens the worksheet-v2 picker over EVERY
  // SOW line item loaded on the scene (view_3921 pools all SOWs on the
  // project, so cross-SOW criss-crosses are fixable too; groups compose
  // "SW-#### · MDF" exactly like the Connected Devices picker here) and
  // PUTs the chosen id to field_2404 through the bid source view
  // (view_3680) — the same write path the duplicate-split clear uses.
  function handleRelinkBid(button) {
    var bidId = button.getAttribute('data-bid-record-id');
    if (!bidId) return;

    var FKsow  = (CFG.fieldKeys && CFG.fieldKeys.relatedSowItem) || 'field_2404';
    var sowFK  = (CFG.fieldKeys && CFG.fieldKeys.sow) || 'field_2154';
    var picker = window.SCW && SCW.worksheetV2 && SCW.worksheetV2.picker;
    if (!picker || typeof picker.open !== 'function') {
      if (ns.renderToast) ns.renderToast('Re-link unavailable — picker module not loaded', 'error');
      return;
    }

    function modelAttrs(viewKey) {
      var out = [];
      try {
        var v = Knack.views && Knack.views[viewKey];
        var ms = (v && v.model && v.model.data && v.model.data.models) || [];
        for (var i = 0; i < ms.length; i++) {
          if (ms[i] && ms[i].attributes && ms[i].attributes.id) out.push(ms[i].attributes);
        }
      } catch (e) { /* fall through */ }
      return out;
    }

    // The bid record — current field_2404 selection. The field can be
    // multi-valued (data quirk); re-linking normalizes it to exactly one.
    var bidRec = null;
    var bids = modelAttrs(CFG.viewKey);
    for (var b = 0; b < bids.length; b++) {
      if (bids[b].id === bidId) { bidRec = bids[b]; break; }
    }
    if (!bidRec) {
      if (ns.renderToast) ns.renderToast('Could not find the bid record to re-link', 'error');
      return;
    }
    var sel = [];
    var selRaw = bidRec[FKsow + '_raw'];
    if (Array.isArray(selRaw)) {
      for (var s = 0; s < selRaw.length; s++) {
        if (selRaw[s] && selRaw[s].id) sel.push(selRaw[s].id);
      }
    } else if (selRaw && selRaw.id) {
      sel.push(selRaw.id);
    }

    var candidates = modelAttrs(CFG.sowItemsViewKey);
    if (!candidates.length) {
      if (ns.renderToast) ns.renderToast('SOW line items not loaded yet — try again in a moment', 'error');
      return;
    }

    // ── "Unclaimed first" partition ─────────────────────────────────
    // SOW line items that NO bid item points at (via field_2404) are the
    // likely criss-cross targets — float them to the TOP of the picker,
    // with the SOW + MDF/IDF called out in the group label. Claims are
    // scoped to the SAME bid package as the record being re-linked
    // (sibling packages bid the full scope, so their pointers don't make
    // an item "taken" for this bid); a record with no package falls back
    // to page-wide claims. The record being re-linked doesn't claim its
    // own current target.
    var FKpkg = (CFG.fieldKeys && CFG.fieldKeys.bidPackage) || 'field_2415';
    function firstConnId(rec, fk) {
      var raw = rec && rec[fk + '_raw'];
      if (Array.isArray(raw)) return (raw[0] && raw[0].id) || null;
      return (raw && raw.id) || null;
    }
    var myPkgId = firstConnId(bidRec, FKpkg);
    var claimed = {};
    for (var cb = 0; cb < bids.length; cb++) {
      var br = bids[cb];
      if (!br || br.id === bidId) continue;
      if (myPkgId && firstConnId(br, FKpkg) !== myPkgId) continue;
      var claimRaw = br[FKsow + '_raw'];
      if (Array.isArray(claimRaw)) {
        for (var ci = 0; ci < claimRaw.length; ci++) {
          if (claimRaw[ci] && claimRaw[ci].id) claimed[claimRaw[ci].id] = true;
        }
      } else if (claimRaw && claimRaw.id) {
        claimed[claimRaw.id] = true;
      }
    }

    // "SW-#### · MDF" grouping — same composition as the Connected Devices
    // picker on this multi-SOW scene (worksheet-v2/init.js view_3921 branch).
    // Unclaimed items get their own rank:-1 groups (picker orders by rank
    // first) so they read as a distinct "needs a bid item" band up top.
    var mdfGroup = picker.groupByMdfIdf;
    function sowTag(rec) {
      var raw = rec && rec[sowFK + '_raw'];
      var ids = [], labels = [];
      if (Array.isArray(raw)) {
        for (var i = 0; i < raw.length; i++) {
          if (raw[i] && raw[i].id) {
            ids.push(raw[i].id);
            var l = String(raw[i].identifier || '').replace(/<[^>]*>/g, '').trim();
            if (l) labels.push(l);
          }
        }
      }
      return { id: ids.join('+'), label: labels.join(' + ') };
    }
    function groupBy(rec) {
      var m = (typeof mdfGroup === 'function') ? mdfGroup(rec)
        : { id: '__unknown', label: 'No MDF / IDF' };
      var t = sowTag(rec);
      var base = (!t.id && m.id === '__unknown') ? m : {
        id:    (t.id || '__nosow') + '::' + m.id,
        label: (t.label || 'No SOW') + ' · ' + m.label
      };
      if (!claimed[rec.id]) {
        return {
          id:    'unclaimed::' + base.id,
          label: '⚠ No bid item yet — ' + (base.label || 'No MDF / IDF'),
          rank:  -1
        };
      }
      return base;
    }

    // Worksheet-style option label (drop label · product) with the same
    // degenerate-server-label cleanup the Connected Devices picker uses —
    // field_1950 can render as "<recordId> (<mdfLabel>)" for rows with no
    // real drop label; never show a raw record id.
    function itemLabel(rec) {
      var lbl  = (rec.field_1950 || '').toString().replace(/<[^>]*>/g, '').trim();
      var prod = (rec.field_1949 || '').toString().replace(/<[^>]*>/g, '').trim();
      var hexWrap = lbl.match(/^[a-f0-9]{24}\s*\(([^)]+)\)\s*$/i);
      if (hexWrap) lbl = '';
      else if (/^[a-f0-9]{24}(\s|\b|$)/i.test(lbl)) lbl = '';
      if (/^[a-f0-9]{24}(\s|\b|$)/i.test(prod)) prod = '';
      var loc = hexWrap ? ' (' + hexWrap[1].trim() + ')' : '';
      if (lbl && prod) return lbl + ' · ' + prod;
      if (prod) return prod + loc;
      if (lbl)  return lbl;
      // Service/assumption rows carry no drop label and no product — their
      // human-readable identity is the labor description (field_2020).
      var desc = (rec.field_2020 || '').toString()
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
        .trim();
      if (desc) {
        if (desc.length > 90) desc = desc.slice(0, 89) + '…';
        return desc + loc;
      }
      return hexWrap ? '(unnamed item)' + loc : rec.id;
    }

    picker.open({
      sourceViewKey: CFG.viewKey,   // PUT through view_3680 (bid records)
      recordId:      bidId,
      fieldKey:      FKsow,
      label:         'Set source-of-truth SOW line item',
      selectedIds:   sel,
      candidates:    candidates,
      groupBy:       groupBy,
      itemLabel:     itemLabel,
      multi:         false,
      onSaved:       function (ids) {
        if (ns.renderToast) {
          ns.renderToast(ids && ids.length
            ? 'Bid item re-linked to the selected SOW item'
            : 'Bid item disconnected from its SOW item', 'success');
        }
        // Server-truth reload → v1 _state rebuild; the model fetches it
        // fires re-render v2 too (knack-view-render → notifyDebounced).
        refreshSilently();
      }
    });
  }

  // ── Link EXISTING bid item(s) to a SOW line item ──────────────────
  // Re-link, entered from the SOW item's side. A "Not surveyed" cell means
  // no bid record points at this SOW line item through field_2404 — but
  // the bid item usually EXISTS and is just pointing somewhere else:
  //   • a revised / copied SOW got fresh line items while the sub's bid
  //     records still point at the ORIGINAL SOW's items. The bid item is
  //     then not even a row in this SOW's grid (transform.js sends it to
  //     the "Items not on this SOW" tray), so nothing here could reach it;
  //   • the bid item was taken off the bid (no package) and sits in the
  //     collapsed Removed subgroup, where Re-link never rendered.
  // Re-link only renders inside a POPULATED bid cell, so from this grid
  // those records had no handle at all.
  //
  // Opens the worksheet-v2 picker over EVERY bid record loaded on the
  // scene (view_3680) — on this bid, on another bid, or on no bid — and
  // writes this SOW item into each chosen record's field_2404. The write
  // is a UNION: the record keeps any line item it already points at (a
  // bid item legitimately serves line items on two SOWs — groupBySow
  // buckets it into both grids); to MOVE it instead, Re-link from the now-
  // populated cell normalizes the pointer to one item. Unchecking a pre-
  // selected record drops this SOW item from its pointer (the same write
  // "Unlink from this SOW item" does). Bid membership (field_2415) is
  // never touched here — a linked item that is not on this bid renders
  // "Removed from bid + Reinstate", the existing change-request path for
  // putting it on the sub's bid.
  //
  // Picker groups (rank asc): same product on this bid → same product
  // elsewhere → the rest of this bid → each other bid → not on any bid.
  // The Bid membership line, filter pills and the "different Bid" flag are
  // the picker's own (sowFilter / anchorSowIds keyed on field_2415). The
  // candidates are BID records (view_3680), not SOW line items, so the
  // MDF/IDF record-picker convention (CLAUDE.md) does not apply — they
  // carry no field_1946, and the question being answered is "which bid
  // item", i.e. bid membership + product; items within a group still use
  // the picker's canonical sort (field_2218, then label).
  function handleLinkBidItems(button) {
    var sowItemId = button.getAttribute('data-sow-item-id');
    if (!sowItemId) return;
    var pkgId = button.getAttribute('data-package-id') || '';

    var FK     = CFG.fieldKeys || {};
    var SFK    = CFG.sowItemFieldKeys || {};
    var FKsow  = FK.relatedSowItem || 'field_2404';
    var FKpkg  = FK.bidPackage     || 'field_2415';
    var FKprod = FK.field2627      || 'field_2627';   // product connection on the bid record
    var FKlbl  = FK.displayLabel   || 'field_2365';
    var FKname = FK.productName    || 'field_2379';
    var FKdesc = FK.laborDesc      || 'field_2409';
    var SFKlbl = SFK.displayLabel  || 'field_1950';
    var SFKprd = SFK.product       || 'field_1949';
    var SFKsow = SFK.sow           || 'field_2154';
    var picker = window.SCW && SCW.worksheetV2 && SCW.worksheetV2.picker;
    if (!picker || typeof picker.open !== 'function') {
      if (ns.renderToast) ns.renderToast('Link unavailable — picker module not loaded', 'error');
      return;
    }

    function modelAttrs(viewKey) {
      var out = [];
      try {
        var v = Knack.views && Knack.views[viewKey];
        var ms = (v && v.model && v.model.data && v.model.data.models) || [];
        for (var i = 0; i < ms.length; i++) {
          if (ms[i] && ms[i].attributes && ms[i].attributes.id) out.push(ms[i].attributes);
        }
      } catch (e) { /* fall through */ }
      return out;
    }
    function plain(v) {
      return String(v == null ? '' : v).replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    }
    function connRaw(rec, fk) {
      var raw = rec && rec[fk + '_raw'];
      if (Array.isArray(raw)) return raw;
      return (raw && raw.id) ? [raw] : [];
    }
    function connIds(rec, fk) {
      var raw = connRaw(rec, fk), out = [];
      for (var i = 0; i < raw.length; i++) if (raw[i] && raw[i].id) out.push(raw[i].id);
      return out;
    }
    var HEX_RE = /^[a-f0-9]{24}(\s|\b|$)/i;

    var bids = modelAttrs(CFG.viewKey);
    if (!bids.length) {
      if (ns.renderToast) ns.renderToast('Bid items not loaded yet — try again in a moment', 'error');
      return;
    }

    // SOW line items (view_3921): the target's product for the same-product
    // partition, and every item's name for the candidates' "Linked to" line.
    // sowNameById = plain name (used as the connection identifier when the
    // local model is patched); sowLabelById = name + its SOW(s), for display.
    var sowRec = null;
    var sowNameById  = Object.create(null);
    var sowLabelById = Object.create(null);
    var items = modelAttrs(CFG.sowItemsViewKey);
    for (var si = 0; si < items.length; si++) {
      var it = items[si];
      var l1 = plain(it[SFKlbl]), p1 = plain(it[SFKprd]);
      if (HEX_RE.test(l1)) l1 = '';
      if (HEX_RE.test(p1)) p1 = '';
      var nm = (l1 && p1) ? (l1 + ' · ' + p1) : (p1 || l1 || it.id);
      var sws = [];
      var swRaw = connRaw(it, SFKsow);
      for (var sw = 0; sw < swRaw.length; sw++) {
        var swl = plain(swRaw[sw] && swRaw[sw].identifier);
        if (swl) sws.push(swl);
      }
      sowNameById[it.id]  = nm;
      sowLabelById[it.id] = sws.length ? (nm + ' (SOW ' + sws.join(', ') + ')') : nm;
      if (it.id === sowItemId) sowRec = it;
    }
    var productId  = sowRec ? (connIds(sowRec, SFKprd)[0] || '') : '';
    var targetName = (sowRec && sowLabelById[sowItemId]) ||
      plain(button.getAttribute('data-display-label')) ||
      plain(button.getAttribute('data-product-name')) || 'this SOW line item';

    // Bid package id → label, read off the bid records' own connections.
    var pkgLabel = Object.create(null);
    // Pre-selected: every bid record already pointing at this SOW item.
    var selected = [];
    var candidates = [];
    var bidById = Object.create(null);
    for (var b = 0; b < bids.length; b++) {
      var br = bids[b];
      if (!br || !br.id) continue;
      bidById[br.id] = br;
      var pr = connRaw(br, FKpkg);
      for (var p = 0; p < pr.length; p++) {
        if (pr[p] && pr[p].id && !pkgLabel[pr[p].id]) {
          pkgLabel[pr[p].id] = plain(pr[p].identifier) || pr[p].id;
        }
      }
      var linkedRaw = connRaw(br, FKsow);
      if (connIds(br, FKsow).indexOf(sowItemId) !== -1) selected.push(br.id);
      // Shallow copy: the picker's secondary line (`sub`) must never land on
      // Knack's live model attributes.
      var cand = {};
      for (var k in br) if (Object.prototype.hasOwnProperty.call(br, k)) cand[k] = br[k];
      var linkedNames = [];
      for (var li = 0; li < linkedRaw.length; li++) {
        var lr = linkedRaw[li];
        if (!lr || !lr.id) continue;
        linkedNames.push(sowLabelById[lr.id] || plain(lr.identifier) || 'another line item');
      }
      cand.sub = linkedNames.length
        ? 'Linked to: ' + linkedNames.join(' · ')
        : 'Not linked to any SOW line item';
      candidates.push(cand);
    }
    var thisBidLabel = pkgId ? (pkgLabel[pkgId] || 'this bid') : '';

    function onThisBid(rec)   { return !!pkgId && connIds(rec, FKpkg).indexOf(pkgId) !== -1; }
    function sameProduct(rec) { return !!productId && connIds(rec, FKprod)[0] === productId; }
    function groupBy(rec) {
      var pk = connIds(rec, FKpkg);
      var same = sameProduct(rec);
      if (same && onThisBid(rec)) {
        return { id: 'same-this', label: 'Same product · on bid ' + thisBidLabel, rank: -2 };
      }
      if (same) {
        return { id: 'same-other', rank: -1,
                 label: 'Same product · ' + (pk.length ? 'on other bids' : 'not on any bid') };
      }
      if (onThisBid(rec)) return { id: 'bid::' + pkgId, label: 'On bid ' + thisBidLabel, rank: 0 };
      if (pk.length) {
        var names = [];
        for (var pn = 0; pn < pk.length; pn++) names.push(pkgLabel[pk[pn]] || pk[pn]);
        return { id: 'bid::' + pk.join('+'), label: 'On bid ' + names.join(' + '), rank: 1 };
      }
      return { id: 'nobid', label: 'Not on any bid (removed from bid)', rank: 2 };
    }
    function itemLabel(rec) {
      var lbl = plain(rec[FKlbl]), prod = plain(rec[FKname]);
      if (HEX_RE.test(lbl)) lbl = '';
      if (HEX_RE.test(prod)) prod = '';
      // field_2365 falls back to the product name when the drop label is
      // empty (the NanoBeam kits) — don't print "X · X".
      if (lbl && prod && lbl !== prod) return lbl + ' · ' + prod;
      if (prod || lbl) return prod || lbl;
      var desc = plain(rec[FKdesc]);
      if (desc.length > 90) desc = desc.slice(0, 89) + '…';
      return desc || rec.id;
    }

    // One field_2404 PUT per CHANGED record, run one at a time (a handful at
    // most — nowhere near Knack's rate limit — and every result is tallied,
    // never thrown). Resolves with the tally; rejects only when a record
    // failed, which keeps the picker open so the user can retry.
    function save(ids) {
      var d = $.Deferred();
      var queue = [];
      for (var a = 0; a < ids.length; a++) {
        if (selected.indexOf(ids[a]) === -1) queue.push({ id: ids[a], add: true });
      }
      for (var r = 0; r < selected.length; r++) {
        if (ids.indexOf(selected[r]) === -1) queue.push({ id: selected[r], add: false });
      }
      var tally = { added: 0, removed: 0, failed: 0 };
      if (!queue.length) { d.resolve(tally); return d.promise(); }
      function next() {
        var job = queue.shift();
        if (!job) {
          if (tally.failed) {
            d.reject(new Error(tally.failed + ' bid item' + (tally.failed === 1 ? '' : 's') +
              ' could not be saved — try again'));
          } else {
            d.resolve(tally);
          }
          return;
        }
        var rec = bidById[job.id];
        var cur = rec ? connIds(rec, FKsow) : [];
        var nextIds = job.add
          ? (cur.indexOf(sowItemId) === -1 ? cur.concat([sowItemId]) : cur)
          : cur.filter(function (x) { return x !== sowItemId; });
        var body = {};
        body[FKsow] = nextIds;
        try {
          SCW.knackAjax({
            url:  SCW.knackRecordUrl(CFG.viewKey, job.id),
            type: 'PUT',
            data: JSON.stringify(body),
            success: function (resp) {
              try {
                if (typeof SCW.syncKnackModel === 'function') {
                  var rawObjs = [];
                  for (var n = 0; n < nextIds.length; n++) {
                    rawObjs.push({ id: nextIds[n], identifier: sowNameById[nextIds[n]] || nextIds[n] });
                  }
                  SCW.syncKnackModel(CFG.viewKey, job.id, resp, FKsow, rawObjs);
                }
              } catch (eSync) { /* the refetch re-reads server truth anyway */ }
              if (job.add) tally.added++; else tally.removed++;
              next();
            },
            error: function (xhr) {
              tally.failed++;
              console.warn('[scw-bid-review] link bid item: PUT failed', job.id, xhr && xhr.status);
              next();
            }
          });
        } catch (ePut) {
          tally.failed++;
          next();
        }
      }
      next();
      return d.promise();
    }

    picker.open({
      // Nominal — the save hook writes each chosen BID record itself.
      sourceViewKey: CFG.viewKey,
      recordId:      sowItemId,
      fieldKey:      FKsow,
      label:         'Link bid items → ' + targetName,
      selectedIds:   selected,
      candidates:    candidates,
      groupBy:       groupBy,
      itemLabel:     itemLabel,
      multi:         true,
      sowFilter:     { fieldKey: FKpkg, label: 'Bid', nameById: pkgLabel },
      anchorSowIds:  pkgId ? [pkgId] : [],
      save:          save,
      onSaved:       function (ids, tally) {
        if (ns.renderToast) {
          var t = tally || {};
          var msg;
          if (!t.added && !t.removed) {
            msg = 'No changes to bid item links';
          } else {
            msg = (t.added ? t.added + ' bid item' + (t.added === 1 ? '' : 's') + ' linked' : '') +
                  (t.added && t.removed ? ', ' : '') +
                  (t.removed ? t.removed + ' unlinked' : '');
          }
          ns.renderToast(msg, 'success');
        }
        // Server-truth reload → v1 _state rebuild; the model fetches it
        // fires re-render v2 too (knack-view-render → notifyDebounced).
        refreshSilently();
      }
    });
  }

  // ── Unlink a bid item from THIS SOW item ───────────────────
  // The different-bid stacked block's remedy: a bid item that lives on
  // ANOTHER bid has its field_2404 pointing at this SOW item, so it
  // stacks under this bid's cell as noise. Clear THIS SOW item out of
  // that pointer (field_2404 can be multi-valued — any other targets are
  // kept). The record itself, its own bid membership, and its pricing
  // are untouched.
  function handleUnlinkBidSowItem(button) {
    var bidId     = button.getAttribute('data-bid-record-id');
    var sowItemId = button.getAttribute('data-sow-item-id');
    if (!bidId || !sowItemId) return;

    var FKsow = (CFG.fieldKeys && CFG.fieldKeys.relatedSowItem) || 'field_2404';

    var bidView = Knack && Knack.views && Knack.views[CFG.viewKey];
    var models  = bidView && bidView.model && bidView.model.data &&
                  bidView.model.data.models;
    var attrs = null;
    if (models) {
      for (var i = 0; i < models.length; i++) {
        if (models[i] && models[i].id === bidId) {
          attrs = models[i].attributes || {};
          break;
        }
      }
    }
    if (!attrs) {
      ns.renderToast('Could not locate the bid record on the page', 'error');
      return;
    }

    var keep = [];
    var found = false;
    var raw = attrs[FKsow + '_raw'];
    if (Array.isArray(raw)) {
      for (var r = 0; r < raw.length; r++) {
        if (!raw[r] || !raw[r].id) continue;
        if (raw[r].id === sowItemId) { found = true; continue; }
        keep.push(raw[r].id);
      }
    } else if (raw && raw.id) {
      if (raw.id === sowItemId) found = true;
      else keep.push(raw.id);
    }
    if (!found) {
      ns.renderToast('That bid item no longer points at this SOW item', 'info');
      refreshSilently();
      return;
    }

    var prod = (button.getAttribute('data-bid-product') || '').trim() ||
               'this bid item';
    if (!window.confirm(
      'Unlink ' + prod + ' from this SOW item?\n\n' +
      'The bid item is NOT deleted and stays on its own bid — only its ' +
      'pointer at this SOW item is cleared, so it stops stacking here.'
    )) return;

    setBusy(button, true);
    var payload = {};
    payload[FKsow] = keep;   // empty array clears the connection
    SCW.knackAjax({
      url:  SCW.knackRecordUrl(CFG.viewKey, bidId),
      type: 'PUT',
      data: JSON.stringify(payload),
      success: function (resp) {
        if (typeof SCW.syncKnackModel === 'function') {
          SCW.syncKnackModel(CFG.viewKey, bidId, resp, FKsow, keep);
        }
        setBusy(button, false);
        ns.renderToast('Bid item unlinked from this SOW item', 'success');
        refreshSilently();
      },
      error: function (xhr) {
        setBusy(button, false);
        ns.renderToast('Unlink failed (' + (xhr && xhr.status) +
          ') — try again', 'error');
      }
    });
  }

  // ── disconnect from SOW (per-row, on SOW detail cell) ──────
  // Removes this SOW's id from the SOW Line Item's field_2154
  // connection (the SOW connection is multi-value — a single line
  // item can be on 1+ SOWs). The line item itself is NOT deleted; if
  // it's connected to other SOWs, it stays on those.
  //
  // Read path: Knack.views[view_3921].model lookup by record id →
  // field_2154_raw (array of {id, identifier}). Filter out the
  // current sowId. PUT the remaining ids to view_3921 via
  // SCW.knackAjax / SCW.knackRecordUrl. SCW.syncKnackModel keeps the
  // local model in sync so the silent refresh sees the new value.

  function handleDisconnectFromSow(button) {
    var rowId      = button.getAttribute('data-row-id');
    var sowId      = button.getAttribute('data-sow-id');
    var sowItemId  = button.getAttribute('data-sow-item-id');
    if (!sowId || !sowItemId) return;

    var grid = findSowGrid(sowId);
    var row  = null;
    if (grid) {
      for (var i = 0; i < grid.rows.length; i++) {
        if (grid.rows[i].id === rowId) { row = grid.rows[i]; break; }
      }
    }
    var sowName  = (grid && grid.sowName)        || 'this SOW';
    var itemName = (row && (row.displayLabel || row.productName)) || 'this line item';

    // ── Find accessories (mounting brackets, etc.) whose parent
    // line item (field_2464) points at this SOW item AND that are
    // connected to this SOW via field_2154. They have to be
    // disconnected too — otherwise they end up as orphan rows in
    // the Mounting Hardware section after the parent is removed.
    var accessoryField = 'field_2464';
    function findAccessoryRecords() {
      var v = Knack && Knack.views && Knack.views[CFG.sowItemsViewKey];
      var ms = v && v.model && v.model.data && v.model.data.models;
      var out = [];
      if (!ms) return out;
      for (var i = 0; i < ms.length; i++) {
        var m = ms[i];
        var a = m.attributes || {};
        var parentRaw = a[accessoryField + '_raw'];
        if (!Array.isArray(parentRaw) || !parentRaw.length) continue;
        var parentId = parentRaw[0] && parentRaw[0].id;
        if (parentId !== sowItemId) continue;
        var sowRaw = a[CFG.fieldKeys.sow + '_raw'];
        var connected = false;
        var remaining = [];
        if (Array.isArray(sowRaw)) {
          for (var j = 0; j < sowRaw.length; j++) {
            var s = sowRaw[j];
            if (!s || !s.id) continue;
            if (s.id === sowId) connected = true;
            else remaining.push(s.id);
          }
        }
        if (!connected) continue;
        out.push({ id: m.id, remainingSowIds: remaining });
      }
      return out;
    }
    var accessoryRecords = findAccessoryRecords();
    var accessoryCount   = accessoryRecords.length;
    var accessoryNote    = accessoryCount
      ? '\n\nThis will also disconnect ' + accessoryCount +
        ' linked accessory ' + (accessoryCount === 1 ? 'row' : 'rows') +
        ' (e.g. mounting brackets) from ' + sowName + '.'
      : '';

    if (!window.confirm(
      'Disconnect ' + itemName + ' from ' + sowName + '?\n\n' +
      'The line item itself will NOT be deleted. It will stay on any other ' +
      'SOWs it is connected to. Only the link between this line item and ' +
      sowName + ' is being removed.' + accessoryNote
    )) return;

    var view = Knack && Knack.views && Knack.views[CFG.sowItemsViewKey];
    var model = view && view.model && view.model.data && view.model.data.models;
    var record = null;
    if (model) {
      for (var mi = 0; mi < model.length; mi++) {
        if (model[mi].id === sowItemId) { record = model[mi]; break; }
      }
    }
    if (!record) {
      ns.renderToast('Could not locate SOW line item record on the page', 'error');
      return;
    }

    var attrs = record.attributes || {};
    var raw = attrs[CFG.fieldKeys.sow + '_raw'];
    var currentIds = [];
    if (Array.isArray(raw)) {
      for (var ri = 0; ri < raw.length; ri++) {
        if (raw[ri] && raw[ri].id) currentIds.push(raw[ri].id);
      }
    }
    if (!currentIds.length) {
      ns.renderToast('No SOW connection found on this line item', 'error');
      return;
    }

    var remainingIds = [];
    for (var ci = 0; ci < currentIds.length; ci++) {
      if (currentIds[ci] !== sowId) remainingIds.push(currentIds[ci]);
    }
    if (remainingIds.length === currentIds.length) {
      // SOW id wasn't on the record — UI is out of sync but the
      // user's intent is already satisfied. Refresh and bail.
      ns.renderToast('Line item was already disconnected from this SOW', 'info');
      ns.refresh && ns.refresh();
      return;
    }

    setBusy(button, true);

    var fieldKey = CFG.fieldKeys.sow; // field_2154
    var payload = {};
    payload[fieldKey] = remainingIds; // empty array clears the connection

    // The grid groups rows by field_2154 on TWO sources: SOW item
    // records (view_3921) AND bid records (view_3680). Both reference
    // the same SOW via the same field key. To make the comparison grid
    // actually drop the row from this SOW's section, we have to clear
    // the connection on both — clearing just the SOW item leaves the
    // bid record still pointing at this SOW, so the row keeps showing
    // up under this SOW even though the disconnect succeeded.
    function readBidRecordSowIds() {
      var bidView = Knack && Knack.views && Knack.views[CFG.viewKey];
      var bidModel = bidView && bidView.model && bidView.model.data
                     && bidView.model.data.models;
      if (!bidModel) return null;
      for (var mi = 0; mi < bidModel.length; mi++) {
        if (bidModel[mi].id === rowId) {
          var bAttrs = bidModel[mi].attributes || {};
          var bRaw = bAttrs[fieldKey + '_raw'];
          var ids = [];
          if (Array.isArray(bRaw)) {
            for (var bi = 0; bi < bRaw.length; bi++) {
              if (bRaw[bi] && bRaw[bi].id && bRaw[bi].id !== sowId) ids.push(bRaw[bi].id);
            }
          }
          return ids;
        }
      }
      return null;
    }

    function fetchBoth(done) {
      var pending = 0;
      function tick() { pending--; if (pending <= 0) done(); }

      var sowItemsView = Knack && Knack.views && Knack.views[CFG.sowItemsViewKey];
      if (sowItemsView && sowItemsView.model && typeof sowItemsView.model.fetch === 'function') {
        pending++;
        sowItemsView.model.fetch().always(tick);
      }
      var bidView = Knack && Knack.views && Knack.views[CFG.viewKey];
      if (bidView && bidView.model && typeof bidView.model.fetch === 'function') {
        pending++;
        bidView.model.fetch().always(tick);
      }
      if (pending === 0) done();
    }

    SCW.knackAjax({
      url:  SCW.knackRecordUrl(CFG.sowItemsViewKey, sowItemId),
      type: 'PUT',
      data: JSON.stringify(payload),
      success: function (resp) {
        if (typeof SCW.syncKnackModel === 'function') {
          SCW.syncKnackModel(CFG.sowItemsViewKey, sowItemId, resp, fieldKey, remainingIds);
        }

        // Second stage: clear this SOW from the bid record's
        // field_2154 (so the comparison grid stops grouping the bid
        // under this SOW) AND from any accessory SOW items whose
        // field_2464 parent is the row we just disconnected (so
        // mounting brackets etc. don't strand in the Mounting
        // Hardware section). Fire in parallel; finish when all done.
        var bidIds = readBidRecordSowIds();
        var pending = 0;
        var accessoryFailures = 0;
        var bidFailed = false;

        function maybeFinish() {
          if (pending > 0) return;
          setBusy(button, false);
          var msg = 'Line item disconnected from ' + sowName;
          if (accessoryCount) {
            var cleared = accessoryCount - accessoryFailures;
            if (cleared > 0) {
              msg += ' (' + cleared + ' accessory ' +
                     (cleared === 1 ? 'row' : 'rows') + ' also cleared)';
            }
            if (accessoryFailures) {
              msg += ' — ' + accessoryFailures + ' accessory ' +
                     (accessoryFailures === 1 ? 'row' : 'rows') +
                     ' failed to update';
            }
          }
          if (bidFailed) {
            ns.renderToast('SOW item disconnected, but the bid record still references this SOW. Try again to clear it fully.', 'info');
          } else {
            ns.renderToast(msg, accessoryFailures ? 'info' : 'success');
          }
          fetchBoth(function () { if (ns.refresh) ns.refresh(); });
        }

        // Bid record PUT
        if (bidIds !== null) {
          pending++;
          var bidPayload = {};
          bidPayload[fieldKey] = bidIds;
          SCW.knackAjax({
            url:  SCW.knackRecordUrl(CFG.viewKey, rowId),
            type: 'PUT',
            data: JSON.stringify(bidPayload),
            success: function (bResp) {
              if (typeof SCW.syncKnackModel === 'function') {
                SCW.syncKnackModel(CFG.viewKey, rowId, bResp, fieldKey, bidIds);
              }
              pending--; maybeFinish();
            },
            error: function (bxhr) {
              if (CFG.debug) console.warn('[BidReview] Disconnect bid-record PUT failed:', bxhr && bxhr.status, bxhr && bxhr.responseText);
              bidFailed = true;
              pending--; maybeFinish();
            }
          });
        }

        // Accessory PUTs (one per child SOW item, parallel)
        for (var ai = 0; ai < accessoryRecords.length; ai++) {
          (function (rec) {
            pending++;
            var accPayload = {};
            accPayload[fieldKey] = rec.remainingSowIds;
            SCW.knackAjax({
              url:  SCW.knackRecordUrl(CFG.sowItemsViewKey, rec.id),
              type: 'PUT',
              data: JSON.stringify(accPayload),
              success: function (aResp) {
                if (typeof SCW.syncKnackModel === 'function') {
                  SCW.syncKnackModel(CFG.sowItemsViewKey, rec.id, aResp, fieldKey, rec.remainingSowIds);
                }
                pending--; maybeFinish();
              },
              error: function (axhr) {
                if (CFG.debug) console.warn('[BidReview] Accessory disconnect PUT failed for', rec.id, ':', axhr && axhr.status, axhr && axhr.responseText);
                accessoryFailures++;
                pending--; maybeFinish();
              }
            });
          })(accessoryRecords[ai]);
        }

        // Nothing to do in the second stage — finish immediately.
        if (pending === 0) maybeFinish();
      },
      error: function (xhr) {
        setBusy(button, false);
        if (CFG.debug) console.warn('[BidReview] Disconnect from SOW failed:', xhr && xhr.status, xhr && xhr.responseText);
        ns.renderToast('Disconnect failed — please try again', 'error');
      }
    });
  }

  // ── add to bid (per-cell, for No Bid rows) ─────────────────

  function handleAddToBid(button) {
    if (!_state || !ns.changeRequests) return;

    var rowId = button.getAttribute('data-row-id');
    var pkgId = button.getAttribute('data-package-id');
    var sowId = button.getAttribute('data-sow-id');

    var grid = findSowGrid(sowId);
    if (!grid) return;

    var row = null;
    for (var i = 0; i < grid.rows.length; i++) {
      if (grid.rows[i].id === rowId) { row = grid.rows[i]; break; }
    }
    // v1 drops rows that are on NO SOW and NO bid (buildState:
    // `if (!hasBid && !hasSow) continue`) — exactly the bid-review-v2
    // "Removed — no longer on any SOW or bid" rows that show "+ Add to bid".
    // The SOW grid still exists (only the row was dropped), so synthesize the
    // missing row from the prefill attrs v2 stamps on the button, then let the
    // normal add flow run. Without this the click was a silent no-op.
    if (!row) {
      var attr = function (n) { return button.getAttribute(n) || ''; };
      var pName = attr('data-product-name');
      var pLabel = attr('data-display-label');
      if (!pName && !pLabel) return;   // no v2 prefill → genuinely nothing to add
      var mId = attr('data-mdf-idf-id');
      row = {
        id:               rowId,
        sowItem:          attr('data-sow-item-id'),
        displayLabel:     pLabel,
        productName:      pName,
        proposalBucket:   attr('data-proposal-bucket'),
        proposalBucketId: attr('data-proposal-bucket-id'),
        sortOrder:        parseFloat(attr('data-sort-order')) || 0,
        mdfIdf:           attr('data-mdf-idf'),
        mdfIdfIds:        mId ? [mId] : [],
        // SOW-side snapshot for the modal's pre-fill.
        sowProduct:       pName,
        sowQty:           parseFloat(attr('data-add-qty')) || '',
        sowFee:           parseFloat(attr('data-add-fee')) || '',
        sowLaborDesc:     attr('data-add-desc'),
        // Unknown for a fully-removed item — leave blank (modal fields default).
        sowMapConn: '', bidMapConn: '',
        sowExistCabling: '', sowPlenum: '', sowExterior: '',
        sowDropLength: '', sowConduit: ''
      };
    }

    // Derive visibility from proposal bucket (same logic as render.js)
    var isCamReader = row.proposalBucketId === CAM_READER_BUCKET_ID;
    var hasMapConn = /^yes$/i.test(String(row.sowMapConn || '').trim())
                   || /^yes$/i.test(String(row.bidMapConn || '').trim());
    var showConn = hasMapConn && !isCamReader;
    var vis = {
      // No bid record here to read FLAG_limit-to-quantity-one from →
      // default visible. (Was gated on sowQty > 1, which blocked
      // requesting a quantity bump on a qty-1 item.)
      qty:        true,
      cabling:    isCamReader,
      connDevice: showConn,
    };

    // Build connection options when Connected Devices or Connected To is visible
    var connOpts = { bidMdfIdf: buildMdfIdfOptions() };
    if (showConn || isCamReader) {
      var addConn = buildAddConnOptions(grid);
      connOpts.bidConnDevice = addConn.bidConnDevice;
      connOpts.bidConnTo     = addConn.bidConnTo;
    }

    // Re-opening an EXISTING pending add-to-bid CR (click its card) must
    // prefill from the pending edits, not a blank SOW form. Look it up and
    // pass it as `existing` (mirrors handleChangeRequest's noBid branch); a
    // fresh add finds nothing here and stays SOW-prefilled.
    var addPend = null;
    if (typeof ns.changeRequests.getPending === 'function') {
      var addPendData = ns.changeRequests.getPending() || {};
      if (addPendData[pkgId] && addPendData[pkgId].items) {
        var apItems = addPendData[pkgId].items;
        for (var ap = 0; ap < apItems.length; ap++) {
          if (apItems[ap].rowId === rowId) { addPend = apItems[ap]; break; }
        }
      }
    }

    if (ns.changeRequests.openAddItem) {
      ns.changeRequests.openAddItem({
        rowId:        rowId,
        pkgId:        pkgId,
        pkgName:      findPackageName(grid, pkgId),
        surveyId:     findPackageSurveyId(grid, pkgId),
        sowId:        sowId,
        sowName:      grid.sowName,
        sowItemId:    row.sowItem || '',
        displayLabel: row.displayLabel,
        productName:  row.productName,
        // SOW data for pre-fill
        sowProduct:       row.sowProduct,
        sowQty:           row.sowQty,
        sowFee:           row.sowFee,
        sowLaborDesc:     row.sowLaborDesc,
        sowExistCabling:  row.sowExistCabling,
        sowPlenum:        row.sowPlenum,
        sowExterior:      row.sowExterior,
        sowDropLength:    row.sowDropLength,
        sowConduit:       row.sowConduit,
        sowMdfIdf:        row.mdfIdf || '',
        sowMdfIdfIds:     row.mdfIdfIds || [],
        proposalBucket:   row.proposalBucket || '',
        proposalBucketId: row.proposalBucketId || '',
        sortOrder:        row.sortOrder || 0,
        sowMapConn:       row.sowMapConn || '',
        connOptions:      connOpts,
        gridRows:         grid.rows,
        visibility:       vis,
        // Prefill from the pending CR when re-editing (null on a fresh add).
        existing:         addPend,
        reinstate:        !!(addPend && addPend.reinstate),
        bidRecordId:      (addPend && addPend.bidRecordId) || ''
      });
    } else {
      ns.renderToast('Add to Bid not yet implemented', 'info');
    }
  }

  // ── reinstate (per-cell, for "Removed from bid" rows) ───────
  //
  // Distinct from Add to Bid: the bid RECORD still exists (just unlinked
  // from this package). Reinstate must NOT create a new bid record — it
  // RE-LINKS the existing one. We produce a REVISE-type pending CR item
  // (addToBid:false) carrying the existing bid record id + a reinstate
  // marker, prefilled from the removed record's snapshot so the reviewer
  // sees what's being put back. Make branches on `reinstate:true` +
  // `bidRecordId` to re-link rather than insert.
  function handleReinstate(button) {
    if (!_state || !ns.changeRequests || !ns.changeRequests.openAddItem) {
      ns.renderToast('Reinstate not available', 'info');
      return;
    }
    var rowId       = button.getAttribute('data-row-id');
    var pkgId       = button.getAttribute('data-package-id');
    var sowId       = button.getAttribute('data-sow-id');
    var bidRecordId = button.getAttribute('data-bid-record-id') || rowId;
    var sowItemId   = button.getAttribute('data-sow-item-id') || '';
    var label       = button.getAttribute('data-display-label') || '';
    var product     = button.getAttribute('data-product-name') || '';
    var snapQty     = button.getAttribute('data-reinstate-qty');
    var snapFee     = button.getAttribute('data-reinstate-fee');
    var snapDesc    = button.getAttribute('data-reinstate-desc') || '';

    var grid = findSowGrid(sowId);
    var sowName = grid ? grid.sowName : '';

    ns.changeRequests.openAddItem({
      reinstate:    true,
      bidRecordId:  bidRecordId,
      rowId:        rowId,
      pkgId:        pkgId,
      pkgName:      grid ? findPackageName(grid, pkgId) : '',
      surveyId:     grid ? findPackageSurveyId(grid, pkgId) : '',
      sowId:        sowId,
      sowName:      sowName,
      sowItemId:    sowItemId,
      displayLabel: label || product,
      productName:  product,
      // Prefill the reinstate CR from the removed bid record's snapshot.
      sowProduct:   product,
      sowQty:       (snapQty !== '' && snapQty != null) ? snapQty : '',
      sowFee:       (snapFee !== '' && snapFee != null) ? snapFee : '',
      sowLaborDesc: snapDesc,
      proposalBucket:   '',
      proposalBucketId: '',
      sortOrder:        0,
      connOptions:      { bidMdfIdf: buildMdfIdfOptions() },
      visibility:       { qty: true },
    });
  }

  // ── row-level action ────────────────────────────────────────

  // The synthetic "Bid items (no matching SOW)" grid's id. It is a page
  // grouping, never a Knack record: sent as a sowId it made Make 06.01 fail
  // "Malformed Record ID" (Anaheim, bid 583, 2026-12-29).
  var NO_SOW_PLACEHOLDER = '__no_sow__';
  ns.NO_SOW_PLACEHOLDER = NO_SOW_PLACEHOLDER;

  /** Lines already on SOW `sowId` that carry this product (by name) — the
   *  hand-added lines "+ Add to SOW" would duplicate. Read off the SOW items
   *  grid (view_3921). */
  function sowLinesWithProduct(sowId, productName) {
    var want = String(productName || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!sowId || !want) return 0;
    var viewKey = (CFG && CFG.sowItemsViewKey) || 'view_3921';
    var pf = (CFG && CFG.sowItemFieldKeys && CFG.sowItemFieldKeys.product) || 'field_1949';
    var n = 0;
    try {
      var models = (Knack.views[viewKey] && Knack.views[viewKey].model &&
        Knack.views[viewKey].model.data && Knack.views[viewKey].model.data.models) || [];
      for (var i = 0; i < models.length; i++) {
        var a = models[i] && (models[i].attributes || models[i]);
        if (!a) continue;
        var sows = a.field_2154_raw || [], onSow = false;
        for (var j = 0; j < sows.length; j++) if (sows[j] && sows[j].id === sowId) { onSow = true; break; }
        if (!onSow) continue;
        var pr = a[pf + '_raw'], name = '';
        if (Array.isArray(pr) && pr[0]) name = pr[0].identifier || '';
        else name = String(a[pf] || '').replace(/<[^>]*>/g, '');
        if (String(name).replace(/\s+/g, ' ').trim().toLowerCase() === want) n++;
      }
    } catch (e) { return 0; }
    return n;
  }

  function askYesNo(opts) {
    var wsv2 = window.SCW && SCW.worksheetV2;
    if (wsv2 && typeof wsv2.confirmModal === 'function') return wsv2.confirmModal(opts);
    return Promise.resolve(window.confirm(opts.title + '\n\n' + opts.text));
  }

  function findRowAnywhere(sowId, rowId) {
    var grid = findSowGrid(sowId);
    if (grid) {
      for (var i = 0; i < grid.rows.length; i++) if (grid.rows[i].id === rowId) return grid.rows[i];
    }
    if (_state) {
      for (var g = 0; g < _state.sowGrids.length; g++) {
        var rws = _state.sowGrids[g].rows;
        for (var r = 0; r < rws.length; r++) if (rws[r].id === rowId) return rws[r];
      }
    }
    return null;
  }

  function handleRowAction(button, actionType) {
    var rowId = button.getAttribute('data-row-id');
    var sowId = button.getAttribute('data-sow-id');

    // An unmatched bid line has no SOW of its own: add it to the SOW tab the
    // user is focused on (or last had open), never send the placeholder.
    if (sowId === NO_SOW_PLACEHOLDER || !sowId) {
      if (actionType !== 'row_add_to_sow') {
        ns.renderToast('This bid line is on no SOW yet. Open a SOW tab and act on it there.', 'error');
        return;
      }
      var hdr = window.SCW && SCW.bidReviewV2 && SCW.bidReviewV2.header;
      var target = hdr && typeof hdr.defaultAddSow === 'function' ? hdr.defaultAddSow() : null;
      if (!target || !target.id || target.id === NO_SOW_PLACEHOLDER) {
        ns.renderToast('No SOW to add this to. Open the SOW tab it belongs on first.', 'error');
        return;
      }
      var src = findRowAnywhere(sowId, rowId);
      var prod = (src && src.productName) || button.getAttribute('data-product-name') || '';
      var dupes = sowLinesWithProduct(target.id, prod);
      if (!dupes) { sendRowAction(button, actionType, target.id, sowId); return; }
      var esc = function (x) { return String(x == null ? '' : x).replace(/[&<>"']/g, function (c) { return ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]; }); };
      var line = 'SOW ' + target.name + ' already has ' + dupes + ' line' + (dupes === 1 ? '' : 's') +
        ' with ' + prod + ', not tied to this bid line. If it is the same equipment, adding makes a second line.';
      askYesNo({
        title: 'SOW ' + target.name + ' already has this product',
        body: esc(line),
        text: line,
        cancelLabel: 'Cancel',
        okLabel: 'Add another line'
      }).then(function (ok) { if (ok) sendRowAction(button, actionType, target.id, sowId); });
      return;
    }
    sendRowAction(button, actionType, sowId, sowId);
  }

  function sendRowAction(button, actionType, sowId, lookupSowId) {
    var rowId = button.getAttribute('data-row-id');
    var pkgId = button.getAttribute('data-package-id');

    setBusy(button, true);

    var payload = {
      actionType:  actionType,
      reviewRowId: rowId,
    };

    if (pkgId) payload.packageId = pkgId;
    if (sowId) payload.sowId     = sowId;

    // row_add_to_sow needs the FULL source line-item record so Make can
    // build the SOW item. Find the row in state (by sowId, then any grid)
    // and ship its raw record (every field_NNNN + field_NNNN_raw).
    if (actionType === 'row_add_to_sow') {
      var srcRow = findRowAnywhere(lookupSowId || sowId, rowId);
      if (srcRow && srcRow._rawRecord) payload.sourceRecord = srcRow._rawRecord;
    }

    ns.submitAction(payload).done(function () {
      refreshSilently();
    }).always(function () {
      setBusy(button, false);
    });
  }

  // ── busy state helper ───────────────────────────────────────

  function setBusy(button, busy) {
    if (busy) {
      button.classList.add('scw-bid-review__btn--busy');
      button.setAttribute('data-original-text', button.textContent);
      button.textContent = 'Sending\u2026';
    } else {
      button.classList.remove('scw-bid-review__btn--busy');
      var orig = button.getAttribute('data-original-text');
      if (orig) button.textContent = orig;
    }
  }

  // ── public: refresh ─────────────────────────────────────────

  ns.refresh = function refresh() {
    runPipeline();
  };

  // Public dispatcher so v2's header buttons can reuse v1's action
  // handlers verbatim. `button` must carry data-action / data-package-id /
  // data-sow-id; v1 looks the SOW grid up in its own _state (which is live
  // because v2 renders on the same scene). Returns true if dispatched.
  // "Update SOW to match Bid" also records WHICH bid the SOW is now based on:
  // stamp the SOW's REL_proposal basis (field_2942 → bid package) so the
  // sub-bid-diff basis is set without a separate pick. Fire-and-forget; the
  // adopt webhook handles the value copy.
  function stampBasisBidOnAdopt(button) {
    try {
      var sowId = button.getAttribute('data-sow-id');
      var pkgId = button.getAttribute('data-package-id');
      if (!sowId || !pkgId || sowId === '__no_sow__') return;
      if (!(window.SCW && typeof SCW.knackAjax === 'function' && SCW.knackRecordUrl)) return;
      var writeView = (window.SCW.bidReview && window.SCW.bidReview.CONFIG &&
        window.SCW.bidReview.CONFIG.surveyCostsWriteView) || 'view_3918';
      var body = { field_2942: [pkgId] };
      var put = SCW.knackAjax({
        url: SCW.knackRecordUrl(writeView, sowId),
        type: 'PUT', data: JSON.stringify(body)
      });
      // Once the basis lands, the bid also names this SOW (add-only).
      if (put && typeof put.then === 'function' && window.SCW.bidBasisLink) {
        put.then(function () { window.SCW.bidBasisLink.link(sowId, pkgId); });
      }
    } catch (e) { /* fail soft — basis can still be picked manually */ }
  }

  ns.dispatchHeaderAction = function dispatchHeaderAction(button) {
    if (!button) return false;
    var action = button.getAttribute('data-action');
    if (!action) return false;
    if (button.classList.contains('scw-bid-review__btn--busy')) return false;
    if (action === 'package_copy_to_sow') {
      stampBasisBidOnAdopt(button);
      handlePackageAction(button, action);
    } else if (action === 'package_create_sow') {
      handleCreateNewSowForPackage(button);
    } else if (action === 'package_reopen_bid') {
      handleReopenBid(button);
    } else {
      return false;
    }
    return true;
  };

  // Public dispatcher for change-request actions so v2 can drive v1's CR
  // flow (modals + pending state + submit) verbatim. `button` carries the
  // same data-action / data-row-id / data-package-id / data-sow-id (and
  // data-pkg-id for cr_submit) attrs v1's own click handler reads. v1's
  // _state is live (same scene), so row lookups by id resolve. Returns
  // true if dispatched.
  // Bulk Change Request: apply the SAME `requested` field changes (+ optional
  // changeNotes) to EVERY selected SOW line item that has a bid record on
  // `pkgId`. Selected rows are identified by SOW line-item id (row.sowItem).
  // Rows with no bid on this package are skipped. Merges into an existing
  // pending item for the same row rather than clobbering it. Returns
  // { applied, skipped }. Driven by bid-review-v2's bulk-CR modal.
  ns.addBulkChangeRequest = function (pkgId, sowItemIds, requested, changeNotes) {
    if (!_state || !_state.sowGrids || !ns.changeRequests) return { applied: 0, skipped: 0 };
    requested = requested || {};
    var fieldKeys = [];
    for (var fk in requested) if (Object.prototype.hasOwnProperty.call(requested, fk)) fieldKeys.push(fk);
    if (!fieldKeys.length && !(changeNotes && changeNotes.trim())) return { applied: 0, skipped: 0 };

    var want = Object.create(null);
    for (var i = 0; i < (sowItemIds || []).length; i++) want[sowItemIds[i]] = true;

    var pending = (ns.changeRequests.getPending && ns.changeRequests.getPending()) || {};
    function existingFor(rowId) {
      var b = pending[pkgId];
      if (!b || !b.items) return null;
      for (var x = 0; x < b.items.length; x++) if (b.items[x].rowId === rowId) return b.items[x];
      return null;
    }

    var applied = 0, skipped = 0, seenRows = Object.create(null);
    for (var g = 0; g < _state.sowGrids.length; g++) {
      var grid = _state.sowGrids[g];
      var pkgName  = findPackageName(grid, pkgId);
      var surveyId = findPackageSurveyId(grid, pkgId);
      for (var r = 0; r < grid.rows.length; r++) {
        var row = grid.rows[r];
        if (!row || !row.sowItem || !want[row.sowItem] || seenRows[row.id]) continue;
        var cell = row.cellsByPackage && row.cellsByPackage[pkgId];
        if (!cell || !cell.id) { skipped++; continue; }   // no bid on this package
        seenRows[row.id] = true;

        // Merge onto any existing pending item for this row so a prior CR
        // isn't wiped — overlay the bulk fields on top.
        var prior = existingFor(row.id);
        var rowRequested = {}, current = {};
        if (prior) {
          for (var pk in prior.requested) if (Object.prototype.hasOwnProperty.call(prior.requested, pk)) rowRequested[pk] = prior.requested[pk];
          for (var ck in prior.current)   if (Object.prototype.hasOwnProperty.call(prior.current, ck))   current[ck]      = prior.current[ck];
        }
        for (var f = 0; f < fieldKeys.length; f++) {
          var k = fieldKeys[f];
          rowRequested[k] = requested[k];
          if (cell[k] != null && cell[k] !== '') current[k] = cell[k];
        }
        var notes = (changeNotes && changeNotes.trim())
          ? changeNotes : (prior ? prior.changeNotes : '');

        ns.changeRequests.addSilent(pkgId, pkgName, grid.sowId, grid.sowName, {
          rowId:            row.id,
          bidRecordId:      cell.id,
          sowItemId:        row.sowItem,
          displayLabel:     row.displayLabel,
          productName:      cell.productName || row.productName,
          proposalBucket:   row.proposalBucket || '',
          proposalBucketId: row.proposalBucketId || '',
          current:          current,
          requested:        rowRequested,
          changeNotes:      notes || ''
        }, surveyId);
        applied++;
      }
    }
    return { applied: applied, skipped: skipped };
  };

  // Bulk Removal: queue a remove-from-bid CR on EVERY selected SOW line item
  // that has a bid record on `pkgId`. Same row walk as addBulkChangeRequest;
  // same pending-item shape as openRemoveModal — in particular the item is
  // keyed by the BID RECORD id (cell.id), not the grid row's meta id, so an
  // off-SOW row shared across bids targets the right bid record. Returns
  // { applied, skipped }. Driven by bid-review-v2's bulk-CR modal.
  ns.addBulkRemoveFromBid = function (pkgId, sowItemIds, changeNotes, opts) {
    if (!_state || !_state.sowGrids || !ns.changeRequests) return { applied: 0, skipped: 0 };

    var want = Object.create(null);
    for (var i = 0; i < (sowItemIds || []).length; i++) want[sowItemIds[i]] = true;

    // The grid the user selected the rows in comes first (`opts.sowId`, the
    // section's SOW): a SOW item the page shows on two SOW tabs (matched on its
    // own, "Not on this SOW" on the other) is queued ONCE, for that section —
    // its "Also remove from SOW" then names the SOW being reviewed, not
    // whichever tab v1's state lists first (2026-10-29).
    var grids = _state.sowGrids.slice();
    var preferred = (opts && opts.sowId) ? findSowGrid(opts.sowId) : null;
    if (preferred) { grids.splice(grids.indexOf(preferred), 1); grids.unshift(preferred); }

    var applied = 0, skipped = 0, seenRows = Object.create(null), seenItems = Object.create(null);
    for (var g = 0; g < grids.length; g++) {
      var grid = grids[g];
      var pkgName  = findPackageName(grid, pkgId);
      var surveyId = findPackageSurveyId(grid, pkgId);
      for (var r = 0; r < grid.rows.length; r++) {
        var row = grid.rows[r];
        if (!row || !row.sowItem || !want[row.sowItem] || seenRows[row.id] || seenItems[row.sowItem]) continue;
        var cell = row.cellsByPackage && row.cellsByPackage[pkgId];
        if (!cell || !cell.id) { skipped++; continue; }   // no bid on this package
        seenRows[row.id] = true;
        seenItems[row.sowItem] = true;

        // Where "Also remove from SOW" writes for THIS item: the grid's SOW, or —
        // a "Not on this SOW" row — the SOW(s) the item is on (change-requests.js
        // unlinkTarget). null = the item is on no SOW, nothing to unlink.
        var also = !!(opts && opts.removeFromSow);
        var target = null;
        if (also) {
          target = ns.changeRequests.unlinkTarget
            ? ns.changeRequests.unlinkTarget(row.sowItem, grid.sowId, grid.sowName)
            : { ids: [grid.sowId || ''], names: [grid.sowName || ''], onThis: true };
        }

        ns.changeRequests.addSilent(pkgId, pkgName, grid.sowId, grid.sowName, {
          rowId:            cell.id,
          bidRecordId:      cell.id,
          sowItemId:        row.sowItem,
          displayLabel:     row.displayLabel,
          productName:      cell.productName || row.productName,
          proposalBucket:   row.proposalBucket || '',
          proposalBucketId: row.proposalBucketId || '',
          removeFromBid:    true,
          // Opt-in SOW unlink on submit (change-requests.js "Remove from the
          // SOW on submit") — the bulk modal's second box. The SOW is the
          // grid's own, stamped on the item (the package may span SOW tabs).
          removeFromSow:      also && !!target,
          removeFromSowId:    target ? target.ids[0] : (grid.sowId || ''),
          removeFromSowName:  target ? target.names.join(', ') : (grid.sowName || ''),
          removeFromSowIds:   target ? target.ids.slice() : [],
          removeFromSowNames: target ? target.names.slice() : [],
          current:          {},
          requested:        {},
          changeNotes:      (changeNotes || '').trim()
        }, surveyId);
        applied++;
      }
    }
    return { applied: applied, skipped: skipped };
  };

  ns.dispatchCRAction = function dispatchCRAction(button) {
    if (!button) return false;
    var action = button.getAttribute('data-action');
    if (!action) return false;
    if (action === 'cell_request_change')          { handleChangeRequest(button); return true; }
    if (action === 'cell_request_change_from_sow')  { handleChangeRequest(button, { sourceFromSow: true }); return true; }
    if (action === 'cell_remove_from_bid')          { handleRemoveFromBid(button); return true; }
    if (action === 'cell_add_to_bid')               { handleAddToBid(button); return true; }
    if (action === 'cell_reinstate')                { handleReinstate(button); return true; }
    if (action === 'cell_create_sow_from_bid')      { handleCreateSowFromBid(button); return true; }
    if (action === 'cell_relink_bid')               { handleRelinkBid(button); return true; }
    if (action === 'cell_link_bid_item')            { handleLinkBidItems(button); return true; }
    if (action === 'cell_unlink_bid_sowitem')       { handleUnlinkBidSowItem(button); return true; }
    if (action === 'cr_submit') {
      var pkgId = button.getAttribute('data-pkg-id');
      if (ns.changeRequests && ns.changeRequests.submitForPackage) {
        ns.changeRequests.submitForPackage(pkgId);
      }
      return true;
    }
    if (action === 'cr_preview') {
      var pvPkgId = button.getAttribute('data-pkg-id');
      if (ns.changeRequests && ns.changeRequests.preview) {
        ns.changeRequests.preview(pvPkgId);
      }
      return true;
    }
    if (action === 'cr_clear_all') {
      if (ns.changeRequests && ns.changeRequests.clear &&
          window.confirm('Clear all pending change requests?')) {
        ns.changeRequests.clear();
      }
      return true;
    }
    // Row-level actions (e.g. row_add_to_sow) — v2's cell buttons route
    // here too, and v1 binds clicks to its own grid mount so it never
    // sees v2's buttons. Hand them to the shared row-action handler.
    if (action.indexOf('row_') === 0) { handleRowAction(button, action); return true; }
    return false;
  };

  // Public dispatcher for the project-docs controls v1 renders inside the
  // SOW status bar. v2 injects that status bar into its own header DOM via
  // buildSowStatusBar, but v1's click listener is bound to v1's grid mount
  // (not document), so these buttons never fire on the v2 reconcile page.
  // v2's document-level listener calls this verbatim. Returns true if
  // dispatched.
  // Public dispatcher for the margin-recovery buttons (Add PM & Mobilization /
  // Increase project margin) v1 renders inside the SOW status bar. Same story
  // as dispatchDocsAction: v2 injects that status bar into its own header DOM,
  // but v1's click listener is bound to v1's grid mount — so on the v2
  // comparison grid these buttons rendered but did nothing. v2's document-
  // level listener routes them here. Returns true if dispatched.
  ns.dispatchMarginAction = function dispatchMarginAction(button) {
    if (!button) return false;
    var action = button.getAttribute('data-action');
    if (!action) return false;
    if (action === 'add_pm_mobilization') { handleAddPmMobilization(button); return true; }
    if (action === 'set_project_margin')  { handleSetProjectMargin(button);  return true; }
    return false;
  };

  ns.dispatchDocsAction = function dispatchDocsAction(button) {
    if (!button) return false;
    var action = button.getAttribute('data-action');
    if (!action) return false;
    if (action === 'doc_link_to_sow')     { handleDocLinkToSow(button); return true; }
    if (action === 'doc_unlink_from_sow') { handleDocUnlinkFromSow(button); return true; }
    if (action === 'doc_filter')          { handleDocFilter(button); return true; }
    if (action === 'docs_toggle_other') {
      var section = button.closest('.scw-bid-review__docs-other');
      if (section) {
        var c = section.getAttribute('data-collapsed') === '1';
        section.setAttribute('data-collapsed', c ? '0' : '1');
      }
      return true;
    }
    return false;
  };

  // Public change dispatcher for the SOW metric inputs v2 renders via
  // buildSowStatusBar (exposed from render.js). Mirrors v1's mount change
  // listener.
  // Expose the API-loaded MDF/IDF location records (view_3822) so v2 can
  // resolve survey notes (field_2457) by record id or display label
  // (field_1642) without relying on the DOM-rendered columns.
  ns.getMdfIdfRecords = function getMdfIdfRecords() { return _mdfIdfRecords || []; };

  ns.dispatchMetricChange = function dispatchMetricChange(input) {
    if (!input) return false;
    if (input.matches('.scw-bid-review__sow-metric-input[data-action="sow_survey_costs"]')) {
      handleSurveyCostsSave(input); return true;
    }
    if (input.matches('.scw-bid-review__sow-name-input[data-action="sow_name_update"]')) {
      handleSowNameSave(input); return true;
    }
    if (input.matches('input[data-action="proposal_exp_update"]')) {
      handleProposalExpSave(input); return true;
    }
    return false;
  };

  // Photo thumb click handler in render.js calls this to open the
  // editor with a side-by-side photo viewer pane.
  ns.openWithPhoto = openWithPhoto;

  /** Lightweight re-render from existing state (no data refetch). */
  ns.rerender = function rerender() {
    if (!_state) return;
    var mount = ns.renderMatrix(_state);
    attachClickHandler(mount);
    if (ns.changeRequests && ns.changeRequests.rehydrate) {
      ns.changeRequests.rehydrate(_state.sowGrids);
    }
  };

  ns.lookupCell = function (rowId, pkgId) {
    if (!_state) return null;
    // Primary: match the row by id. Fallback: match the package cell whose own
    // bid record id equals rowId — a removal CR is keyed by the exact bid
    // record (cell.id), which on an off-SOW row shared across bids differs from
    // the row's meta id, so a plain row-id match would miss the cell.
    var fallback = null;
    for (var g = 0; g < _state.sowGrids.length; g++) {
      var rows = _state.sowGrids[g].rows;
      for (var r = 0; r < rows.length; r++) {
        if (rows[r].id === rowId) return rows[r].cellsByPackage[pkgId] || null;
        if (!fallback) {
          var c = rows[r].cellsByPackage && rows[r].cellsByPackage[pkgId];
          if (c && c.id === rowId) fallback = c;
        }
      }
    }
    return fallback;
  };

  /**
   * Create a bid CR from a sales revision record.
   * Called by the sales-revision-column when user clicks "Create Bid CR".
   *
   * @param {Object} opts
   * @param {string} opts.sowItemId  — SOW line item record ID (field_2708)
   * @param {string} opts.action     — 'remove' | 'revise' | 'add'
   * @param {string} opts.changeNotes — pre-filled notes from the revision
   * @param {Object} opts.revJson    — full revision JSON data
   */
  ns.createBidCRFromRevision = function (opts) {
    if (!_state || !ns.changeRequests) return;

    var sowItemId  = opts.sowItemId || '';

    // Find the grid row that matches this SOW item
    var grid = null, row = null;
    for (var g = 0; g < _state.sowGrids.length; g++) {
      var sg = _state.sowGrids[g];
      for (var r = 0; r < sg.rows.length; r++) {
        if (sg.rows[r].sowItem === sowItemId || sg.rows[r].id === sowItemId) {
          grid = sg;
          row = sg.rows[r];
          break;
        }
      }
      if (row) break;
    }

    if (!grid || !row) {
      if (ns.renderToast) ns.renderToast('Could not find matching grid row', 'error');
      return;
    }

    var pkgIds = Object.keys(row.cellsByPackage);
    if (!pkgIds.length && grid.packages) {
      for (var pi = 0; pi < grid.packages.length; pi++) {
        pkgIds.push(grid.packages[pi].id);
      }
    }
    if (!pkgIds.length) {
      if (ns.renderToast) ns.renderToast('No bid packages available', 'error');
      return;
    }

    // Read values from the revision line item record in view_3842 DOM
    var REV_FIELD_MAP = {
      rate:            'field_2648',
      laborDesc:       'field_2649',
      bidExistCabling: 'field_2650',
      bidExterior:     'field_2651',
      bidPlenum:       'field_2652',
      bidConduit:      'field_2718',
      bidDropLength:   'field_2719',
    };

    function readRevisionRecord(revRecordId) {
      var requested = {};
      if (!revRecordId) return requested;
      var tr = document.getElementById(revRecordId);
      if (!tr) {
        var viewEl = document.getElementById('view_3842');
        if (viewEl) tr = viewEl.querySelector('tr[id="' + revRecordId + '"]');
      }
      if (!tr) return requested;

      for (var logicalKey in REV_FIELD_MAP) {
        var fk = REV_FIELD_MAP[logicalKey];
        var td = tr.querySelector('td.' + fk);
        if (!td) continue;
        var val = (td.textContent || '').replace(/[\u00a0\s]+/g, ' ').trim();
        if (val && val !== '&nbsp;') requested[logicalKey] = val;
      }

      // Connection fields: bidConnDevice (field_2646), bidConnTo (field_2647), bidMdfIdf (field_2720)
      var connFields = [
        { key: 'bidConnDevice', field: 'field_2646', idsKey: 'bidConnDeviceIds' },
        { key: 'bidConnTo',     field: 'field_2647', idsKey: 'bidConnToIds' },
        { key: 'bidMdfIdf',     field: 'field_2720', idsKey: 'bidMdfIdfIds' },
      ];
      for (var ci = 0; ci < connFields.length; ci++) {
        var cf = connFields[ci];
        var ctd = tr.querySelector('td.' + cf.field);
        if (!ctd) continue;
        var spans = ctd.querySelectorAll('span[data-kn="connection-value"]');
        if (!spans.length) continue;
        var labels = [], ids = [];
        for (var si = 0; si < spans.length; si++) {
          var cid = (spans[si].className || '').trim();
          var lbl = (spans[si].textContent || '').trim();
          if (/^[0-9a-f]{24}$/i.test(cid)) { ids.push(cid); labels.push(lbl); }
        }
        if (labels.length) requested[cf.key] = labels.join(', ');
        if (ids.length) requested[cf.idsKey] = ids;
      }

      return requested;
    }

    function doOpen(pkgId) {
      var action = opts.action || 'revise';
      var revJson = opts.revJson || {};
      var notes = revJson.changeNotes || opts.changeNotes || '';

      // Map JSON requested fields (sales CR field keys → bid modal keys)
      var jr = revJson.requested || {};
      var SALES_MAP = {
        field_1949: 'sowProduct',      field_1964: 'sowQty',
        field_2150: 'sowFee',          field_2020: 'sowLaborDesc',
        field_2461: 'sowExistCabling', field_1984: 'sowExterior',
        field_1983: 'sowPlenum',       field_1965: 'sowDropLength',
        field_2035: 'sowConduit',      field_1946: 'sowMdfIdf',
        field_1957: 'sowConnDevice',   field_2197: 'sowConnTo',
      };
      var mapped = {};
      for (var sk in SALES_MAP) {
        if (jr[sk] != null && jr[sk] !== '') mapped[SALES_MAP[sk]] = jr[sk];
        if (jr[sk + '_ids']) mapped[SALES_MAP[sk] + 'Ids'] = jr[sk + '_ids'];
      }
      // Top-level JSON fields as fallback
      if (!mapped.sowProduct && revJson.productName) mapped.sowProduct = revJson.productName;
      // Normalize boolean "true"/"false" → "Yes"/"No"
      var boolKeys = ['sowExistCabling', 'sowExterior', 'sowPlenum'];
      for (var bi = 0; bi < boolKeys.length; bi++) {
        var bv = mapped[boolKeys[bi]];
        if (bv === 'true') mapped[boolKeys[bi]] = 'Yes';
        else if (bv === 'false') mapped[boolKeys[bi]] = 'No';
      }

      if (action === 'add') {
        row._revOverlay = {
          sowProduct:      mapped.sowProduct || row.sowProduct || '',
          sowQty:          mapped.sowQty || row.sowQty || '',
          sowFee:          mapped.sowFee || row.sowFee || '',
          sowLaborDesc:    mapped.sowLaborDesc || row.sowLaborDesc || '',
          sowExistCabling: mapped.sowExistCabling || row.sowExistCabling || '',
          sowPlenum:       mapped.sowPlenum || row.sowPlenum || '',
          sowExterior:     mapped.sowExterior || row.sowExterior || '',
          sowDropLength:   mapped.sowDropLength || row.sowDropLength || '',
          sowConduit:      mapped.sowConduit || row.sowConduit || '',
          sowMdfIdf:       mapped.sowMdfIdf || row.sowMdfIdf || '',
          sowMdfIdfIds:    mapped.sowMdfIdfIds || row.sowMdfIdfIds || [],
          sowConnDevice:   mapped.sowConnDevice || '',
          sowConnDeviceIds: mapped.sowConnDeviceIds || [],
          sowConnTo:       mapped.sowConnTo || '',
          sowConnToIds:    mapped.sowConnToIds || [],
        };
      } else if (action !== 'remove') {
        // For REVISE: merge JSON values into the cell using bid logical keys
        var BID_MAP = {
          field_1949: 'productName', field_1964: 'qty', field_2150: 'rate',
          field_2020: 'laborDesc', field_2461: 'bidExistCabling',
          field_1984: 'bidExterior', field_1983: 'bidPlenum',
          field_1965: 'bidDropLength', field_2035: 'bidConduit',
          field_1946: 'bidMdfIdf',
        };
        var cell = row.cellsByPackage[pkgId];
        if (cell) {
          for (var bk in BID_MAP) {
            if (jr[bk] != null && jr[bk] !== '') cell[BID_MAP[bk]] = jr[bk];
            if (jr[bk + '_ids']) cell[BID_MAP[bk] + 'Ids'] = jr[bk + '_ids'];
          }
        }
      }

      executeBidCR(grid, row, pkgId, action, notes, {
        salesRevisionId: opts.revisionRecordId || '',
        salesRevisionRequestId: opts.revisionRequestId || '',
      });
      delete row._revOverlay;
    }

    var choices = [];
    for (var p = 0; p < pkgIds.length; p++) {
      choices.push({ id: pkgIds[p], name: findPackageName(grid, pkgIds[p]) });
    }
    if (choices.length === 1) {
      doOpen(choices[0].id);
    } else {
      showPackagePicker(choices, doOpen);
    }
  };

  function executeBidCR(grid, row, pkgId, action, notes, revMeta) {
    var cell = row.cellsByPackage[pkgId];

    var params = {
      rowId:        row.id,
      pkgId:        pkgId,
      pkgName:      findPackageName(grid, pkgId),
      surveyId:     findPackageSurveyId(grid, pkgId),
      sowId:        grid.sowId,
      sowName:      grid.sowName,
      sowItemId:    row.sowItem || '',
      displayLabel: row.displayLabel,
      productName:  row.productName,
      cell:         cell || {},
      revMeta:      revMeta || null,
      proposalBucket:   row.proposalBucket || '',
      proposalBucketId: row.proposalBucketId || '',
    };

    if (action === 'remove') {
      if (!cell) return;
      params.prefillNotes = notes;
      ns.changeRequests.openRemove(params);
    } else if (action === 'add') {
      // Add to bid — use the add-item flow
      // If _revOverlay exists (from sales revision), use revision data as prefill
      var ov = row._revOverlay || {};
      params.sowProduct    = ov.sowProduct || row.sowProduct || row.productName || '';
      params.sowQty        = ov.sowQty || row.sowQty || '';
      params.sowLaborDesc  = ov.sowLaborDesc || row.sowLaborDesc || '';
      params.sowFee        = ov.sowFee || row.sowFee || '';
      params.sowExistCabling = ov.sowExistCabling || row.sowExistCabling || '';
      params.sowPlenum     = ov.sowPlenum || row.sowPlenum || '';
      params.sowExterior   = ov.sowExterior || row.sowExterior || '';
      params.sowDropLength = ov.sowDropLength || row.sowDropLength || '';
      params.sowConduit    = ov.sowConduit || row.sowConduit || '';
      params.sowMdfIdf     = ov.sowMdfIdf || row.sowMdfIdf || '';
      params.sowMdfIdfIds  = ov.sowMdfIdfIds || row.sowMdfIdfIds || [];
      params.sowConnDevice    = ov.sowConnDevice || '';
      params.sowConnDeviceIds = ov.sowConnDeviceIds || [];
      params.sowConnTo        = ov.sowConnTo || '';
      params.sowConnToIds     = ov.sowConnToIds || [];
      params.sowMapConn    = row.sowMapConn || '';
      // Build connection options from grid rows
      var addConnDev = [], addConnTo = [];
      var addSeenDev = {}, addSeenTo = {};
      var ADD_CAM = '6481e5ba38f283002898113c';
      for (var aci = 0; aci < grid.rows.length; aci++) {
        var acr = grid.rows[aci];
        var acpkgs = Object.keys(acr.cellsByPackage);
        for (var acpi = 0; acpi < acpkgs.length; acpi++) {
          var acc = acr.cellsByPackage[acpkgs[acpi]];
          if (!acc.id) continue;
          var acLbl = acr.displayLabel || acr.productName || acc.productName || acc.id;
          if (acr.proposalBucketId === ADD_CAM && !addSeenDev[acc.id]) {
            addSeenDev[acc.id] = true;
            var acConnTo = acc.bidConnTo ? String(acc.bidConnTo).trim() : '';
            addConnDev.push({ id: acc.id, identifier: acLbl, currentConnTo: acConnTo || null });
          }
          if (acc.mapConnections && !addSeenTo[acc.id]) {
            addSeenTo[acc.id] = true;
            addConnTo.push({ id: acc.id, identifier: acLbl });
          }
        }
      }
      params.connOptions = { bidConnDevice: addConnDev, bidConnTo: addConnTo, bidMdfIdf: buildMdfIdfOptions() };
      // Visibility: connDevice only if field_2231=Yes on SOW row;
      // cabling (includes Connected To) only if bucket is Camera or Reader
      var showConn = (row.sowMapConn === 'Yes' || row.sowMapConn === 'true');
      var isCamReader = (row.proposalBucketId === '6481e5ba38f283002898113c');
      params.visibility    = { qty: true, cabling: isCamReader, connDevice: showConn };
      params.gridRows      = grid.rows;
      ns.changeRequests.openAddItem(params);
    } else {
      if (!cell) return;
      // Build connection options from grid rows (same as normal revise flow)
      var connDevOpts2 = [], connToOpts2 = [];
      var seenDev2 = {}, seenTo2 = {};
      var CAM_READER = '6481e5ba38f283002898113c';
      for (var cri = 0; cri < grid.rows.length; cri++) {
        var cr = grid.rows[cri];
        var cpkgs = Object.keys(cr.cellsByPackage);
        for (var cpi = 0; cpi < cpkgs.length; cpi++) {
          var cc = cr.cellsByPackage[cpkgs[cpi]];
          if (!cc.id || cc.id === cell.id) continue;
          var lbl = cr.displayLabel || cr.productName || cc.productName || cc.id;
          if (cr.proposalBucketId === CAM_READER && !seenDev2[cc.id]) {
            seenDev2[cc.id] = true;
            var connTo2 = cc.bidConnTo ? String(cc.bidConnTo).trim() : '';
            connDevOpts2.push({ id: cc.id, identifier: lbl, currentConnTo: connTo2 || null });
          }
          if (cc.mapConnections && !seenTo2[cc.id]) {
            seenTo2[cc.id] = true;
            connToOpts2.push({ id: cc.id, identifier: lbl });
          }
        }
      }
      var showConn2 = cell.mapConnections || row.sowMapConn === 'Yes' || row.sowMapConn === 'true';
      var isCamReader2 = (row.proposalBucketId === CAM_READER);
      params.connOptions = { bidConnDevice: connDevOpts2, bidConnTo: connToOpts2, bidMdfIdf: buildMdfIdfOptions() };
      params.visibility = { qty: true, cabling: isCamReader2, connDevice: showConn2 };
      params.gridRows = grid.rows;
      ns.changeRequests.open(params);
    }
  }

  /**
   * Batch-convert an array of sales revision data into pending bid CRs
   * for a specific package. No modals — items are created silently.
   *
   * @param {Array} revisions — [{sowItemId, action, changeNotes, revJson, revisionRecordId}]
   * @param {string} pkgId    — target bid package
   */
  ns.batchConvertRevisions = function (revisions, pkgId) {
    if (!_state || !ns.changeRequests) return 0;

    var count = 0;
    for (var i = 0; i < revisions.length; i++) {
      var rev = revisions[i];
      var action = rev.action || 'revise';
      var sowItemId = rev.sowItemId || '';

      // Find matching grid row
      var grid = null, row = null;
      for (var g = 0; g < _state.sowGrids.length; g++) {
        var sg = _state.sowGrids[g];
        for (var r = 0; r < sg.rows.length; r++) {
          if (sg.rows[r].sowItem === sowItemId || sg.rows[r].id === sowItemId) {
            grid = sg; row = sg.rows[r]; break;
          }
        }
        if (row) break;
      }
      if (!grid || !row) continue;

      var cell = row.cellsByPackage[pkgId] || {};
      var pkgName = findPackageName(grid, pkgId);
      var surveyId = findPackageSurveyId(grid, pkgId);

      var item;
      if (action === 'remove') {
        item = {
          rowId:         row.id,
          bidRecordId:   cell.id || null,
          sowItemId:     row.sowItem || '',
          displayLabel:  row.displayLabel,
          productName:   row.productName || cell.productName || '',
          removeFromBid: true,
          current:       {},
          requested:     {},
          changeNotes:   rev.changeNotes || '',
          salesRevisionId: rev.revisionRecordId || '',
          salesRevisionRequestId: rev.revisionRequestId || '',
        };
      } else if (action === 'add') {
        var req = {};
        if (rev.revJson) {
          req.productName = rev.revJson.productName || row.sowProduct || '';
          if (row.sowQty) req.qty = row.sowQty;
        }
        item = {
          rowId:        row.id,
          bidRecordId:  null,
          sowItemId:    row.sowItem || row.id,
          displayLabel: row.displayLabel || row.sowProduct || '',
          productName:  req.productName || row.sowProduct || row.productName || '',
          addToBid:     true,
          current:      {},
          requested:    req,
          changeNotes:  rev.changeNotes || '',
          salesRevisionId: rev.revisionRecordId || '',
          salesRevisionRequestId: rev.revisionRequestId || '',
        };
      } else {
        // Revise — snapshot current from cell, apply revision fields
        var current = {};
        var requested = {};
        if (rev.revJson && rev.revJson.fields) {
          for (var fi = 0; fi < rev.revJson.fields.length; fi++) {
            var f = rev.revJson.fields[fi];
            if (f.from != null) current[f.field] = f.from;
            requested[f.field] = f.to;
            if (f.fromIds) current[f.field + 'Ids'] = f.fromIds;
            if (f.toIds) requested[f.field + 'Ids'] = f.toIds;
          }
        }
        item = {
          rowId:        row.id,
          bidRecordId:  cell.id || null,
          sowItemId:    row.sowItem || '',
          displayLabel: row.displayLabel,
          productName:  row.productName || cell.productName || '',
          current:      current,
          requested:    requested,
          changeNotes:  rev.changeNotes || '',
          salesRevisionId: rev.revisionRecordId || '',
          salesRevisionRequestId: rev.revisionRequestId || '',
          revisionFields: (rev.revJson && rev.revJson.fields) || [],
        };
      }

      ns.changeRequests.addSilent(pkgId, pkgName, grid.sowId, grid.sowName, item, surveyId);
      count++;
    }

    if (ns.rerender) ns.rerender();
    return count;
  };

  function showPackagePicker(choices, onSelect) {
    var overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;';
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });

    var modal = document.createElement('div');
    modal.style.cssText = 'background:#fff;border-radius:10px;padding:20px;min-width:240px;font:13px/1.45 system-ui,sans-serif;';
    modal.innerHTML = '<div style="font-size:16px;font-weight:700;margin-bottom:12px;">Select Bid Package</div>';

    for (var i = 0; i < choices.length; i++) {
      var btn = document.createElement('button');
      btn.style.cssText = 'display:block;width:100%;padding:8px 14px;margin-bottom:6px;border:1px solid #e2e8f0;border-radius:5px;background:#f8fafc;color:#1e293b;font:600 13px/1 system-ui,sans-serif;cursor:pointer;text-align:left;';
      btn.textContent = choices[i].name;
      btn.setAttribute('data-pkg-id', choices[i].id);
      btn.addEventListener('click', function () {
        var pkgId = this.getAttribute('data-pkg-id');
        overlay.remove();
        onSelect(pkgId);
      });
      modal.appendChild(btn);
    }

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }

  // ── force views to load 1000 records per page ───────────────

  /**
   * Set a view's "per page" dropdown to 1000 so Knack natively loads
   * all records into its model cache. Returns true if the view already
   * had 1000 selected (ready to proceed); false if we just changed it
   * (Knack will re-render the view with full data).
   */
  // Bounded (2026-10-20): ONE push to 1000 per view instance, and only when
  // the dropdown actually offers 1000. Unbounded, a dropdown that could not
  // take the value (no such option, or Knack re-rendering it back to the
  // Builder default) re-triggered `change` on EVERY render → Knack refetched
  // and re-rendered the 1000-row grid every couple of seconds, and its
  // deferred post-render scroll jumped the reconcile page to the top each
  // time — a silent fetch loop (paired 'message' / 'setTimeout' violations
  // in the console, nothing else). change-record-limit.js already runs the
  // same push once per view instance; this is only the belt-and-braces copy.
  function ensureFullPage(viewKey) {
    var $view = $('#' + viewKey);
    var $select = $view.find('select[name="limit"]');
    if (!$select.length || $select.val() === '1000') return true;
    if ($view.data('scwBrFullPage')) return true;                  // one push per view instance
    if (!$select.find('option[value="1000"]').length) return true;  // Knack cannot take it
    $view.data('scwBrFullPage', true);
    $select.val('1000').trigger('change');
    return false; // Knack will re-render — not ready yet
  }

  // ── multi-view readiness tracking ────────────────────────────
  //
  // The matrix depends on three Knack views:
  //   view_3680  — bid records (primary)
  //   view_3921  — unbid SOW items (noBid rows)
  //   view_3573  — bid packages (PDF links)
  //
  // On first page load the secondary views may not have rendered
  // when the primary fires.  We track all three and only run the
  // pipeline once all are ready — or after a fallback timeout so
  // the grid still appears (the API adapter retries for missing data).

  var _viewsReady      = {};
  var _pipelineQueued  = false;
  var _fallbackTimer   = null;

  function allViewsReady() {
    if (!_viewsReady[CFG.viewKey]) return false;
    if (!_viewsReady[CFG.sowItemsViewKey]) return false;
    if (CFG.bidPackagesViewKey && !_viewsReady[CFG.bidPackagesViewKey]) return false;
    return true;
  }

  function schedulePipeline() {
    if (_pipelineQueued) return;
    _pipelineQueued = true;
    if (_fallbackTimer) { clearTimeout(_fallbackTimer); _fallbackTimer = null; }
    setTimeout(function () {
      _pipelineQueued = false;
      runPipeline();
    }, CFG.renderDelay);
  }

  function checkViewsAndRun() {
    if (!_viewsReady[CFG.viewKey]) return;   // primary must be ready
    if (allViewsReady()) {
      schedulePipeline();
    }
  }

  // ── init on view render ─────────────────────────────────────

  function init() {
    ns.injectStyles();

    // Primary view — bid records
    SCW.onViewRender(CFG.viewKey, function () {
      var ready = ensureFullPage(CFG.viewKey);
      if (!ready) return;    // Knack will re-render with full data

      // Kick SOW items pagination if already visible (belt-and-suspenders)
      ensureFullPage(CFG.sowItemsViewKey);

      _viewsReady[CFG.viewKey] = true;
      checkViewsAndRun();

      // Fallback: if secondary views haven't rendered within 3 s,
      // run anyway — loadRawData will use the API adapter for missing data.
      if (!_fallbackTimer && !allViewsReady()) {
        _fallbackTimer = setTimeout(function () {
          _fallbackTimer = null;
          if (!allViewsReady()) {
            if (CFG.debug) {
              SCW.debug('[BidReview] Timeout waiting for:',
                !_viewsReady[CFG.sowItemsViewKey] ? CFG.sowItemsViewKey : '',
                CFG.bidPackagesViewKey && !_viewsReady[CFG.bidPackagesViewKey] ? CFG.bidPackagesViewKey : '');
            }
            schedulePipeline();
          }
        }, 3000);
      }
    }, CFG.eventNs);

    // SOW items view — unbid rows (noBid)
    SCW.onViewRender(CFG.sowItemsViewKey, function () {
      var ready = ensureFullPage(CFG.sowItemsViewKey);
      if (!ready) return;
      _viewsReady[CFG.sowItemsViewKey] = true;
      checkViewsAndRun();
    }, CFG.eventNs + 'Sow');

    // Bid packages view — PDF links
    if (CFG.bidPackagesViewKey) {
      SCW.onViewRender(CFG.bidPackagesViewKey, function () {
        _viewsReady[CFG.bidPackagesViewKey] = true;
        checkViewsAndRun();
      }, CFG.eventNs + 'Pkg');
    }

    // Change request view — pending CR counts + links (DOM-scraped)
    if (CFG.changeRequestViewKey) {
      SCW.onViewRender(CFG.changeRequestViewKey, function () {
        // Route through the debounced scheduler so a CR-view render
        // bursting alongside knack-cell-update + scw-record-saved
        // collapses into one refresh instead of three.
        if (_state) scheduleSilentRefresh();
      }, CFG.eventNs + 'Cr');
    }

    // Next-step source view — when view_3325 re-renders (e.g. after a
    // Survey Costs save or an ops-stepper action elsewhere), re-render
    // the SOW status bars so margin / next-step / proposal info refresh.
    // Lightweight rerender — no data refetch on bid-review side.
    if (CFG.nextStepViewKey) {
      SCW.onViewRender(CFG.nextStepViewKey, function () {
        if (_state && ns.rerender) ns.rerender();
        // v2 owns the page: renderMatrix above is a no-op there, and v2's
        // data layer doesn't watch this view — so the status bars v2 embeds
        // (margin / next step / survey costs / Preview pill) never
        // refreshed after a Survey Costs save or an ops-stepper action.
        // Ask v2 to rebuild from the fresh row DOM. Debounced, and the
        // save fires on `change` (blur/Enter) so the input no longer has
        // focus by the time the rebuild replaces it.
        try {
          var v2 = window.SCW.bidReviewV2;
          if (v2 && v2.CONFIG && v2.CONFIG.replaceV1 && v2.data &&
              typeof v2.data.notifyDebounced === 'function') {
            v2.data.notifyDebounced();
          }
        } catch (eV2) { /* best-effort */ }
      }, CFG.eventNs + 'NextStep');
    }
    // ── Scene cleanup ───────────────────────────────────────────
    // The matrix mount (#bid-review-matrix) is inserted as a sibling of
    // view_44 (the global nav menu) — see render.js getOrCreateMount.
    // Because view_44 is outside any scene container, Knack's scene
    // swap doesn't remove our matrix div. Without explicit cleanup the
    // matrix stays in the DOM and renders on top of every subsequent
    // page until the user reloads. Watch every scene render and tear
    // it down whenever the active scene isn't this feature's scene.
    $(document)
      .off('knack-scene-render.any' + CFG.eventNs + 'Cleanup')
      .on('knack-scene-render.any' + CFG.eventNs + 'Cleanup', function (event, scene) {
        if (!scene || scene.key === CFG.sceneKey) return;
        var matrix = document.querySelector(CFG.mountSelector);
        if (matrix && matrix.parentNode) matrix.parentNode.removeChild(matrix);
        document.body.classList.remove('scw-bid-review-active');
      document.documentElement.classList.remove('scw-bid-review-active');
        // Reset readiness flags so the next visit to scene_1155 does
        // a fresh load instead of believing it's still primed.
        _viewsReady = {};
        if (_fallbackTimer) { clearTimeout(_fallbackTimer); _fallbackTimer = null; }
      });
  }

  init();

})();
