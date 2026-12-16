/*** SALES CHANGE REQUEST — RENDER ***/
/**
 * Injects per-row action menus (in the delete-button slot), pending-CR
 * cards into detail panels, and a sticky action bar pinned to the bottom
 * of the view_3586 accordion.
 *
 * The action bar lives INSIDE the accordion body so it:
 *   - Matches the view width (no wider)
 *   - Sticks to viewport bottom while scrolling through the view
 *   - Stops at the bottom of the accordion when you scroll past
 *
 * Clicking the pending count expands a change summary panel.
 *
 * Reads : SCW.salesCR.CONFIG, ._state, ._h, .pendingCount,
 *         .openNote, .openRowNote, .openAddNote, .openRemove, .submitToWebhook
 * Writes: SCW.salesCR.renderUI, .renderActionBar
 */
(function () {
  'use strict';

  var ns  = window.SCW.salesCR;
  var CFG = ns.CONFIG;
  var S   = ns._state;
  var H   = ns._h;
  var P   = CFG.prefix;
  var TF  = CFG.trackedFields;

  // view_3586 display: the sales-side SOW editing page
  var DISPLAY_ORDER = [
    'field_1949', 'field_1964', 'field_1953',
    'field_2461', 'field_1984',
    'field_1957', 'field_2197', 'field_1946',
  ];
  var DISPLAY_SET = {};
  for (var ds = 0; ds < DISPLAY_ORDER.length; ds++) DISPLAY_SET[DISPLAY_ORDER[ds]] = true;

  // Build a TF-like def lookup by key for ordered iteration
  var TF_BY_KEY = {};
  for (var ti = 0; ti < TF.length; ti++) TF_BY_KEY[TF[ti].key] = TF[ti];

  var _openPopover = null;
  var _popoverAnchor = null;
  var _panelOpen = false;

  $(document).on('click' + CFG.eventNs + 'Pop', function (e) {
    if (!_openPopover) return;
    if (_openPopover.contains(e.target)) return;
    if (_popoverAnchor && _popoverAnchor.contains(e.target)) return;
    closePopover();
  });
  $(window).on('scroll' + CFG.eventNs + 'Pop', function () {
    if (_openPopover) closePopover();
  });

  // ═══════════════════════════════════════════════════════════
  //  PENDING-CR CARD (detail panel + changes panel)
  // ═══════════════════════════════════════════════════════════

  function buildCard(pendingKey, item, opts) {
    opts = opts || {};
    var action = item.action || 'revise';
    var card = H.el('div', P + '-card ' + P + '-card--' + action);
    card.style.cursor = 'pointer';
    card.title = 'Click to edit';

    // Click card → open appropriate edit modal
    card.addEventListener('click', function (e) {
      if (e.target.closest('.' + P + '-card-dismiss')) return;
      if (item.action === 'add' && item.rowId) {
        ns.openAddNote(item.rowId);
      } else if (item.action === 'remove' && item.rowId) {
        ns.openRemove(item.rowId);
      } else if (item.action === 'note' && item.rowId) {
        ns.openRowNote(item.rowId);
      } else if (item.action === 'note' && !item.rowId) {
        ns.openEditGlobalNote(pendingKey);
      } else if (item.action === 'revise' && item.rowId) {
        ns.openEditReviseNote(item.rowId);
      }
    });

    var headerText = action === 'add'    ? 'ADD'
                   : action === 'remove' ? 'REMOVAL'
                   : action === 'note'   ? 'NOTE'
                   :                       'CHANGE';
    var headerEl = H.el('div', P + '-card-header');
    headerEl.textContent = headerText;
    var itemName = H.readableVal(item.displayLabel) || H.readableVal(item.productName) || '';
    if (itemName && itemName.indexOf('[object') === -1) {
      headerEl.textContent += ' \u2014 ' + itemName;
      // Designator-less rows (Other Services etc.): the product name
      // alone identifies nothing \u2014 append the item's custom text.
      var descTxt = H.readableVal(item.descText);
      if (descTxt && !H.readableVal(item.displayLabel)) {
        headerEl.textContent += ' \u2014 \u201c' +
          (descTxt.length > 70 ? descTxt.slice(0, 67) + '\u2026' : descTxt) + '\u201d';
      }
    }
    card.appendChild(headerEl);

    // Dismiss X
    var dismiss = H.el('button', P + '-card-dismiss', '\u00d7');
    dismiss.title = 'Remove this change';
    dismiss.addEventListener('click', function (e) {
      e.stopPropagation();
      var pending = S.pending();
      delete pending[pendingKey];
      ns.persist();
      if (ns.refresh) ns.refresh();
    });
    card.appendChild(dismiss);

    if (action === 'remove') {
      card.appendChild(H.el('div', P + '-card-notes', item.changeNotes || 'Requesting removal'));
      return card;
    }
    if (action === 'note' || action === 'add') {
      if (item.changeNotes) {
        card.appendChild(H.el('div', P + '-card-notes', '\u201c' + item.changeNotes + '\u201d'));
      }
      var r = item.requested || {};
      for (var f = 0; f < DISPLAY_ORDER.length; f++) {
        var fk = DISPLAY_ORDER[f];
        var def = TF_BY_KEY[fk];
        if (!def) continue;
        if (r[fk] == null) continue;
        var val = String(r[fk]);
        if (!val || val === '\u00a0') continue;
        if (fk === 'field_1964' && (parseFloat(val) <= 1 || isNaN(parseFloat(val)))) continue;
        var row = H.el('div', P + '-card-field');
        row.appendChild(H.el('span', P + '-card-label', def.label + ':'));
        row.appendChild(H.el('span', P + '-card-to', H.formatFieldValue(def, r[fk])));
        card.appendChild(row);
      }
      return card;
    }

    // Revise — field diffs (ordered, filtered)
    var r = item.requested || {};
    var c = item.current || {};
    for (var f = 0; f < DISPLAY_ORDER.length; f++) {
      var fk = DISPLAY_ORDER[f];
      var def = TF_BY_KEY[fk];
      if (!def) continue;
      if (r[fk] == null) continue;
      var val = String(r[fk]);
      if (!val || val === '\u00a0') continue;
      if (fk === 'field_1964' && (parseFloat(val) <= 1 || isNaN(parseFloat(val)))) continue;
      var row = H.el('div', P + '-card-field');
      row.appendChild(H.el('span', P + '-card-label', def.label + ':'));
      if (c[def.key] != null) {
        row.appendChild(H.el('span', P + '-card-from', H.formatFieldValue(def, c[def.key])));
        row.appendChild(H.el('span', P + '-card-arrow', '\u2192'));
      }
      row.appendChild(H.el('span', P + '-card-to', H.formatFieldValue(def, r[def.key])));
      card.appendChild(row);
    }

    if (item.changeNotes) {
      card.appendChild(H.el('div', P + '-card-notes', '\u201c' + item.changeNotes + '\u201d'));
    }
    return card;
  }

  // ═══════════════════════════════════════════════════════════
  //  POPOVER (portal on document.body)
  // ═══════════════════════════════════════════════════════════

  function buildPopover(recordId, addOnly) {
    var pop = H.el('div', P + '-popover');
    var pending = S.pending();
    var hasCR    = !!pending[recordId];
    var hasNote  = !!pending['note_' + recordId];

    if (addOnly) {
      var addItem = H.el('div', P + '-popover-item');
      addItem.appendChild(H.el('span', P + '-popover-icon', '+'));
      addItem.appendChild(document.createTextNode(hasNote ? 'Edit Add Request' : 'Add'));
      addItem.addEventListener('click', function (e) {
        e.stopPropagation();
        closePopover();
        ns.openAddNote(recordId);
      });
      pop.appendChild(addItem);
    } else {
      var noteItem = H.el('div', P + '-popover-item');
      noteItem.appendChild(H.el('span', P + '-popover-icon', '\u270D'));
      noteItem.appendChild(document.createTextNode(hasNote ? 'Edit Note' : 'Add Note'));
      noteItem.addEventListener('click', function (e) {
        e.stopPropagation();
        closePopover();
        ns.openRowNote(recordId);
      });
      pop.appendChild(noteItem);

      if (!hasCR || pending[recordId].action !== 'remove') {
        var removeItem = H.el('div', P + '-popover-item ' + P + '-popover-item--remove');
        removeItem.appendChild(H.el('span', P + '-popover-icon', '\u2212'));
        removeItem.appendChild(document.createTextNode('Request Removal'));
        removeItem.addEventListener('click', function (e) {
          e.stopPropagation();
          closePopover();
          ns.openRemove(recordId);
        });
        pop.appendChild(removeItem);
      }
    }

    if (hasCR || hasNote) {
      pop.appendChild(H.el('div', P + '-popover-sep'));
      var clearItem = H.el('div', P + '-popover-item ' + P + '-popover-item--clear');
      clearItem.appendChild(H.el('span', P + '-popover-icon', '\u00d7'));
      clearItem.appendChild(document.createTextNode('Clear'));
      clearItem.addEventListener('click', function (e) {
        e.stopPropagation();
        closePopover();
        if (hasCR)   delete pending[recordId];
        if (hasNote) delete pending['note_' + recordId];
        ns.persist();
        if (ns.refresh) ns.refresh();
      });
      pop.appendChild(clearItem);
    }

    return pop;
  }

  function positionPopover(pop, anchorEl) {
    var rect = anchorEl.getBoundingClientRect();
    pop.style.position = 'fixed';
    pop.style.top  = (rect.bottom + 4) + 'px';
    pop.style.right = (window.innerWidth - rect.right) + 'px';
    pop.style.left = 'auto';
  }

  function closePopover() {
    if (_openPopover) {
      _openPopover.remove();
      _openPopover = null;
      _popoverAnchor = null;
    }
  }

  function rowActionState(recordId) {
    var pending = S.pending();
    var cr   = pending[recordId];
    var note = pending['note_' + recordId];
    if (cr) return { action: cr.action, hasNote: !!note };
    if (note) return { action: note.action || 'note', hasNote: true };
    return null;
  }

  // ═══════════════════════════════════════════════════════════
  //  INJECT ACTION MENUS + CARDS
  // ═══════════════════════════════════════════════════════════

  function injectActionMenusAndCards() {
    var $view = $('#' + CFG.worksheetView);
    if (!$view.length) return;

    $view.find('.' + P + '-action-wrap').remove();
    $view.find('.' + P + '-card').remove();

    var pending = S.pending();

    $view.find('tr[id]').each(function () {
      var $tr = $(this);
      var recordId = $tr.attr('id');
      if (!recordId || recordId.indexOf('kn-') === 0) return;

      var $card = $tr.find('.scw-ws-card');
      if (!$card.length) return;

      var $deleteWrap = $card.find('.scw-ws-sum-delete');
      if (!$deleteWrap.length) return;

      var deleteVisible = $deleteWrap[0].style.visibility !== 'hidden';
      var addOnly = deleteVisible;

      var state = rowActionState(recordId);
      var wrap = H.el('span', P + '-action-wrap');
      var btn  = H.el('button', P + '-action-btn');

      if (state) {
        var iconCls = state.action === 'add'    ? 'fa-plus'
                    : state.action === 'remove' ? 'fa-minus-circle'
                    : state.action === 'note'   ? 'fa-comment'
                    :                             'fa-pencil';
        btn.innerHTML = '<i class="fa ' + iconCls + '" style="font-size:14px;"></i>';
        btn.classList.add(P + '-action-btn--' + state.action);
        if (state.hasNote && state.action !== 'note') {
          btn.classList.add(P + '-action-btn--has-note');
        }
      } else if (addOnly) {
        btn.innerHTML = '<i class="fa fa-plus" style="font-size:14px;"></i>';
      } else {
        btn.innerHTML = '<i class="fa fa-ellipsis-v" style="font-size:14px;"></i>';
      }

      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        e.preventDefault();
        closePopover();

        // If there's already a pending revise CR, go straight to edit note
        if (state && state.action === 'revise') {
          ns.openEditReviseNote(recordId);
          return;
        }

        var pop = buildPopover(recordId, addOnly);
        positionPopover(pop, btn);
        document.body.appendChild(pop);
        _openPopover = pop;
        _popoverAnchor = btn;
      });

      wrap.appendChild(btn);
      $deleteWrap.after(wrap);

      // Cards in detail panel
      var $detail = $card.find('.scw-ws-detail');
      if (!$detail.length) return;

      if (pending[recordId]) {
        $detail[0].appendChild(buildCard(recordId, pending[recordId]));
      }
      var noteKey = 'note_' + recordId;
      if (pending[noteKey]) {
        $detail[0].appendChild(buildCard(noteKey, pending[noteKey]));
      }
    });
  }

  // ═══════════════════════════════════════════════════════════
  //  STICKY ACTION BAR (inside view_3586 accordion)
  // ═══════════════════════════════════════════════════════════

  function renderActionBar() {
    var bar = document.getElementById(CFG.barId);

    if (!S.onPage()) {
      if (bar) bar.remove();
      return;
    }

    // Find the accordion body that contains view_3586
    var $view = $('#' + CFG.worksheetView);
    if (!$view.length) {
      if (bar) bar.remove();
      return;
    }
    var $accBody = $view.closest('.scw-ktl-accordion__body');
    var container = $accBody.length ? $accBody[0] : $view[0].parentNode;
    // worksheet-v2 cutover: when the v2 mount exists the bar lives at
    // the bottom of the v2 container — v1's table area is hidden, so
    // mounting there makes the bar (and its expanded changes panel)
    // vanish. This must live HERE, not just in the render-v2 adapter:
    // the count-click handler calls the LOCAL renderActionBar, which
    // re-parents the bar on every toggle.
    var v2c = document.getElementById('scw-ws-v2-' + CFG.worksheetView);
    if (v2c) container = v2c;

    if (!bar) {
      bar = H.el('div');
      bar.id = CFG.barId;
    }

    // Mount at the TOP of the worksheet builder (was pinned to the bottom):
    // in the v2 container the bar sits above the grid body — before
    // .scw-ws-v2-body when present (so the v2 toolbar stays first), else as
    // the container's first child. The v1 accordion fallback keeps the old
    // bottom placement.
    if (v2c) {
      var v2body = container.querySelector('.scw-ws-v2-body');
      var anchor = (v2body && v2body.parentNode === container)
        ? v2body : container.firstChild;
      if (bar.parentNode !== container || bar.nextSibling !== anchor) {
        container.insertBefore(bar, anchor);
      }
    } else if (bar.parentNode !== container) {
      container.appendChild(bar);
    }

    var count = ns.pendingCount();
    bar.innerHTML = '';

    // ── Top row: count + buttons ──
    var topRow = H.el('div', P + '-bar-top');

    // Clickable count (toggles panel)
    var countEl = H.el('div', P + '-bar-count');
    countEl.style.cursor = count > 0 ? 'pointer' : 'default';
    var chevron = H.el('span', P + '-bar-chevron' + (_panelOpen ? ' is-open' : ''));
    chevron.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 2 8 6 4 10"></polyline></svg>';
    if (count > 0) countEl.appendChild(chevron);
    countEl.appendChild(H.el('span', P + '-bar-num', String(count)));
    countEl.appendChild(document.createTextNode(' pending change' + (count === 1 ? '' : 's')));
    // Name the SOW this bar files against — the page the rep is on. A
    // project with an alternate SOW shows the same line items on two
    // pages; the request goes to the one named here (2026-10-21).
    var sowLbl = (typeof ns.sowDisplayLabel === 'function') ? ns.sowDisplayLabel() : '';
    if (sowLbl) {
      var sowTag = H.el('span', P + '-bar-sow', 'for SOW ' + sowLbl);
      sowTag.title = 'Changes submitted from this bar are filed against SOW ' + sowLbl +
        ' \u2014 the scope of work this page shows';
      countEl.appendChild(sowTag);
    }
    if (count > 0) {
      countEl.addEventListener('click', function () {
        _panelOpen = !_panelOpen;
        renderActionBar();
      });
    }
    topRow.appendChild(countEl);

    topRow.appendChild(H.el('div', P + '-bar-spacer'));

    var noteBtn = H.el('button', P + '-bar-btn ' + P + '-bar-btn--note', 'Add Note');
    noteBtn.addEventListener('click', function () { ns.openNote(); });
    topRow.appendChild(noteBtn);

    if (count > 0) {
      var clearBtn = H.el('button', P + '-bar-btn--clear', 'Clear all');
      clearBtn.addEventListener('click', function () {
        if (window.confirm('Clear all ' + count + ' pending change(s)?')) {
          ns.clear();
          _panelOpen = false;
          ns.showToast('All changes cleared', 'info');
        }
      });
      topRow.appendChild(clearBtn);
    }

    // Confirm Scope of Work (confirm-scope.js): a confirmation, not a
    // revision. Its own rules decide whether it is enabled.
    if (ns.confirmScope && typeof ns.confirmScope.decorateBar === 'function') {
      try { ns.confirmScope.decorateBar(topRow, null); } catch (eCs) { console.warn('[SalesCR] confirm scope:', eCs); }
    }

    var submitBtn = H.el('button', P + '-bar-btn ' + P + '-bar-btn--submit', 'Submit Changes');
    submitBtn.disabled = count === 0;
    submitBtn.addEventListener('click', function () { ns.submitToWebhook(); });
    topRow.appendChild(submitBtn);

    bar.appendChild(topRow);

    // ── Expandable changes panel ──
    if (_panelOpen && count > 0) {
      var panel = H.el('div', P + '-bar-panel');
      var pending = S.pending();
      var keys = Object.keys(pending);
      for (var i = 0; i < keys.length; i++) {
        panel.appendChild(buildCard(keys[i], pending[keys[i]]));
      }
      bar.appendChild(panel);
    }
  }

  // ═══════════════════════════════════════════════════════════
  //  LOCK FIELDS ON field_2586 = 0 ROWS
  // ═══════════════════════════════════════════════════════════
  // New items (field_2586 = 0) should be read-only on everything
  // EXCEPT field_1949 (product). Uses device-worksheet's existing
  // lock classes so the visual treatment is consistent.

  var WS_P = 'scw-ws'; // device-worksheet CSS prefix
  var LOCK_ATTR = 'data-scw-cr-locked';

  function lockNewItemFields() {
    var $view = $('#' + CFG.worksheetView);
    if (!$view.length) return;

    var locked = 0;

    $view.find('tr.scw-ws-row').each(function () {
      var $tr = $(this);
      var recordId = $tr.attr('id');
      if (!recordId) return;

      var $card = $tr.find('.scw-ws-card');
      if (!$card.length) return;

      // Delete wrapper visibility maps to field_2586:
      // visible (no inline style) = field_2586 = 0 (new item, fully editable)
      // visibility:hidden = field_2586 > 0 (existing item, lock all except product)
      var $deleteWrap = $card.find('.' + WS_P + '-sum-delete');
      if (!$deleteWrap.length) return;
      var isExisting = $deleteWrap[0].style.visibility === 'hidden';
      if (!isExisting) return;

      // Already locked this render cycle
      if ($card[0].hasAttribute(LOCK_ATTR)) return;
      $card[0].setAttribute(LOCK_ATTR, '1');

      locked++;

      // Lock ALL directEdit inputs/textareas (except product + discount %)
      var editableFields = {};
      editableFields[CFG.productField] = true;  // field_1949
      editableFields['field_2261'] = true;       // Custom Discount %
      editableFields['field_1953'] = true;       // SCW Notes
      $card.find('input[data-field], textarea[data-field]').each(function () {
        var field = this.getAttribute('data-field') || '';
        if (editableFields[field]) return;
        this.readOnly = true;
        this.tabIndex = -1;
        this.style.cursor = 'default';
        this.style.pointerEvents = 'none';
        this.style.background = '#fff';
      });

      // Lock toggleChit (Existing Cabling, Exterior)
      $card.find('.' + WS_P + '-cabling-chit').each(function () {
        this.style.pointerEvents = 'none';
        this.style.cursor = 'default';
      });

      // Lock nativeEdit tds (except whitelisted fields) — white bg for connection fields
      $card.find('td.cell-edit').each(function () {
        var field = this.getAttribute('data-field-key') || '';
        if (editableFields[field]) return;
        this.style.pointerEvents = 'none';
        this.style.background = '#fff';
      });
    });

    if (CFG.debug && locked) SCW.debug('[SalesCR] Locked fields on', locked, 'new-item rows');
  }

  // ═══════════════════════════════════════════════════════════
  //  COMBINED REFRESH
  // ═══════════════════════════════════════════════════════════

  function renderUI() {
    injectActionMenusAndCards();
    lockNewItemFields();
    renderActionBar();
  }

  ns.renderUI        = renderUI;
  ns.renderActionBar = renderActionBar;
  // Shared with render-v2.js (the worksheet-v2 adapter) so pending-CR
  // cards look identical on both surfaces.
  ns._buildPendingCard = buildCard;

})();
