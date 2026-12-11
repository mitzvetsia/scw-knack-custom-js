/*** WORKSHEET V2 — CONFIG ****************************************************
 *
 * Per-view configuration for the v2 worksheet pipeline. Designed so the
 * same render pipeline can be deployed across different pages/views that
 * look at SIMILAR-BUT-NOT-IDENTICAL fields.
 *
 * Two layers:
 *   1. DEFAULT_FIELDS / BUCKETS — the canonical map for the SOW Line Item
 *      object (view_3962 / view_3921 on the build-SOW + bid-review scenes).
 *      Every field the pipeline reads is here under a stable LOGICAL name.
 *   2. Per-view overrides — each entry in `views` may carry a `fields` and
 *      `buckets` object that MERGES over the defaults. A new deployment only
 *      lists the keys that differ; everything else falls through to default.
 *
 * Modules never hardcode `field_XXXX` — they resolve through:
 *   SCW.worksheetV2.cfg.fields(sourceViewKey)   → { logicalName: 'field_NN' }
 *   SCW.worksheetV2.cfg.bucket(name, viewKey)   → '<24-hex bucket id>'
 *   SCW.worksheetV2.cfg.viewCfg(sourceViewKey)  → the raw view entry
 *
 * Adding a deployment (e.g. the sales build-SOW page on view_3450) is then
 * just a new `views` entry with its sourceViewKey, mount anchor, and the
 * handful of `fields`/`buckets` that differ — no module edits.
 ****************************************************************************/
(function () {
  'use strict';

  window.SCW = window.SCW || {};
  window.SCW.worksheetV2 = window.SCW.worksheetV2 || {};

  // ── Canonical SOW-line-item field map (logical name → Knack key) ──
  // Per-view `fields` overrides merge over this.
  var DEFAULT_FIELDS = {
    // identity / grouping
    product:        'field_1949',   // Product (connection, display label)
    displayLabel:   'field_1950',   // drop label (E-001, etc.)
    labelAlt:       'field_2365',    // LABEL_set line item label (tiebreaker)
    dropPrefix:     'field_2240',
    dropNumber:     'field_1951',
    dropLength:     'field_1965',
    conduit:        'field_2035',
    bucket:         'field_2219',   // proposal bucket (L2)
    sortOrder:      'field_2218',
    mdfIdf:         'field_1946',   // MDF/IDF location (L1)
    sow:            'field_2154',   // REL_SOW (columns / SOW filter)
    // money / qty
    qty:            'field_1964',
    subBid:         'field_2150',   // INPUT sub bid
    fee:            'field_2151',   // CALC sub-bid / install fee extended
    addHrs:         'field_1973',
    addMat:         'field_1974',
    hrsTotal:       'field_1997',   // CALC extended hours
    matTotal:       'field_2146',   // CALC extended materials
    installFee:     'field_2028',   // CALC install fee extended
    // text
    laborDesc:      'field_2020',
    scwNotes:       'field_1953',
    surveyNotes:    'field_2412',
    // booleans / flags
    existCabling:   'field_2461',
    exterior:       'field_1984',
    plenum:         'field_1983',
    mapConn:        'field_2231',   // FLAG_map camera/reader connections
    requireSubBid:  'field_2479',   // No/false → child-only accessory
    qtyCarryFlag:   'field_2634',   // row carries a quantity?
    discontinued:   'field_2912',   // product discontinued
    accAllowMultiQty:'field_2230',  // accessory allows multiple qty
    accessoryMatch: 'field_2244',   // accessory match check (No/false = wrong)
    surveyItemCount:'field_2586',   // # associated survey line items; >0 → delete blocked (v1 parity)
    // connections
    connectedDevice:  'field_2197', // cam/reader Connected Device
    connectedDevices: 'field_1957', // Connected Devices (multi)
    accessories:    'field_1958',   // Mounting Hardware (parent → children)
    children:       'field_2207',   // mirror "my children" array
    parent:         'field_2464',   // accessory → parent line item
    // photo sub-records (DOC_photos object, connected to the line item)
    warningCount:   'field_2949',   // SYS_incomplete photos count (SOW equiv of
                                    // survey's field_2454) — lets warnings.js read
                                    // the precomputed count instead of DOM-scraping
                                    // every row each render (the 476ms hot spot)
    photoImage:     'field_771',
    photoType:      'field_2445',
    photoRequired:  'field_2446',
    photoCompleted: 'field_2447',
    photoNotes:     'field_114',
    // SOW object (parent record, used for header name / id label)
    sowName:        'field_2126',
    sowIdLabel:     'field_2122',
    // Product object (accessory compatibility lists + bucket)
    productCompat:    'field_2236',
    productCompatAlt: 'field_2205',
    productBucket:    'field_133'
  };

  // ── Proposal-bucket ids (logical name → 24-hex). Per-view `buckets`
  //    overrides merge over this. ──
  var DEFAULT_BUCKETS = {
    camReader:        '6481e5ba38f283002898113c',
    mountingHardware: '594a94536877675816984cb9',
    networking:       '647953bb54b4e1002931ed97',
    services:         '6977caa7f246edf67b52cbcd',
    assumptions:      '697b7a023a31502ec68b3303'
  };

  SCW.worksheetV2.CONFIG = {
    enabled: true,

    // Exposed so per-view overrides can be reasoned about / extended.
    defaultFields:  DEFAULT_FIELDS,
    defaultBuckets: DEFAULT_BUCKETS,

    views: [
      {
        // Build-SOW page (internal). The canonical deployment.
        sourceViewKey:    'view_3962',
        // SOW context (worksheet-v2/sow-context.js): the project's SOWs share
        // this worksheet, so a sticky bar names the scope being worked on and a
        // project with 2+ SOWs gates the body behind a chooser until one is
        // picked (RCA 2026-10-06: mixed-SOW counts, invisible alternate).
        // hideChangeOrders (2026-10-13): change-order SOWs are not served on
        // this page at all — no scope tab / chooser entry / pill, and a line
        // item connected only to change orders is dropped (sow-filter.js
        // visibleRecords). COs live on their own scene (view_4079).
        sowContext:       { requireChoice: true, hideChangeOrders: true },
        // A line item on a base SOW AND a change order still renders (it is
        // base scope) but is VIEW-ONLY here (card.js isCoLocked): an edit
        // from the project worksheet would change a document the sub priced
        // or the client signed.
        coItemsReadOnly:  true,
        // Service lines may be attached to a parent line item (field_2464)
        // — same opt-in as the CO worksheet (see the view_4079 entry).
        serviceParent:    true,
        // Require Sub Bid on an ORDINARY row: a collapsed "Sub bid" disclosure
        // at the foot of the expanded card (card.js detailSubBidSection).
        // The accessory edit modal covers accessories; this is the only way
        // to flip a plain line item. Deliberately three clicks deep — expand
        // the row, open the disclosure, flip — and nothing on the row at
        // rest: the flag changes what subs must price. Saves through
        // SCW.requireSubBid.setFlag (confirm on No → Yes, dropped-write
        // check, worksheet refetch). ⚠️ Builder: field_2479 must be an
        // inline-editable column on view_3962 or the PUT is dropped.
        requireSubBidControl: true,
        // Mount as the last child of layout group 7, where end users expect
        // the worksheet: after the (retired, 2026-10-13) Licenses grid
        // view_3369 while Builder still has it, else after the Site Maps &
        // Other Files accordion (its KTL wrapper first, the bare view if the
        // accordion hasn't wrapped yet) — the group's last surviving member.
        // Ordered candidates: the first selector that matches wins (init.js).
        // (view_3610, the retired v1 grid, has been removed from the scene.)
        mountAfterSelector: ['#view_3369', '.scw-acc-for-view_3949', '#view_3949'],
        // Fallback so a missing/renamed anchor can't orphan the panel — it then
        // mounts after the (hidden) v2 source view. ⚠️ That view sits in the
        // region scene-tweaks.js hides after view_3898, so this is a last
        // resort, not a home: keep a candidate above it alive in Builder.
        mountAfterFallback: '#view_3962',
        label:            'SOW Line Items',
        mdfSourceViewKey: 'view_3577',
        mdfLabelField:    'field_1642',
        // Location management folded INTO the worksheet (mdf-notes.js) —
        // same integration as the deploy page: every real-location L1 gets
        // the edit pencil (designator/##/name panel) + the always-visible
        // detail band (survey-notes callout, photos strip + add-tile,
        // inline SCW notes). Reads/PUTs go through the Manage MDFs/IDFs
        // grid (view_3577), whose standalone accordion section is hidden
        // by mdf-notes.js static CSS.
        mdfManage:        { viewKey: 'view_3577', notesField: 'field_1643' },
        // "+ Add MDF/IDF" toolbar CTA next to "+ Add to SOW" — clicks the
        // (hidden) view_3436 menu link (#add-mdfidf7), replacing the button
        // that lived in the now-hidden standalone section.
        addMdfMenuView:   'view_3436',
        // "+ Add to SOW (new)" — the custom add-item modal (sow-add-item-form.js,
        // Make creates the line items directly). Rendered only for the users in
        // that module's ALLOWED_EMAILS; the native "+ Add to SOW" stays.
        // page:'project' — this page's record is the PROJECT (its route repeats
        // the project id), so the user picks the SOW(s) from the Scopes of Work
        // grid (view_3325), exactly as the DTO form's "Which SOWs?" did.
        sowAddModal:      { page: 'project', sowViews: ['view_3325', 'view_3918'] },
        // No field/bucket overrides — uses the defaults above verbatim.
        fields:  {},
        buckets: {}
      }

      // ── Deploy / Install Line Items (view_4093) ─────────────────────
      // DIFFERENT object from the SOW line item — install + QA records on
      // the deploy scene. independentFields:true means this `fields` map is
      // used AS-IS (no SOW fallback), so any omitted logical name resolves
      // undefined and its feature no-ops here (intended for the money
      // columns this object doesn't have). CUTOVER: v2 is now the primary
      // surface on the deploy scene — v1 device-worksheet bails via its
      // V2_TAKEOVER entry, and styles.js hides the native #view_4093 table +
      // accordion. The install card path lives in card.js (moneyMode:'install');
      // Camera Config + QA fold in via install-config-subpanel/config-qa-popover
      // (dual-host). Reverse by flipping enabled:false here.
      ,{
        enabled:          true,
        sourceViewKey:    'view_4093',
        mountAfterSelector: '#view_4093',
        label:            'Install Line Items',
        independentFields: true,            // different object — no DEFAULT_FIELDS fallback
        moneyMode:        'install',        // no money columns at all — card.js install path
        // Bulk photo upload context: the "+ Add Photos" toolbar button opens
        // SCW.bulkUpload against the DEPLOYMENT (linkField 'deploymentID' +
        // project/deployment id from the URL), NOT a SOW. See the
        // 'view_4093_deploy' entry in bulk-upload.js CONFIG.VIEWS. The
        // view_4056 clone below inherits this via the JSON deep-clone.
        photoUploadView:  'view_4093_deploy',
        hideSow:          true,             // install groups by MDF/IDF, not SOW
        noAddItem:        true,             // can't add to a deployment scope without a
                                            // change order — suppress the "+ Add to SOW"
                                            // toolbar CTA (view_4056 clone inherits this)
        noDelete:         true,             // NOTHING deletable on the install worksheet —
                                            // install scope changes ONLY via the CO process.
                                            // card.js renders an inert trash; bulk.js hides
                                            // the bulk Delete (view_4056 clone inherits)
        mdfSourceViewKey: 'view_3932',      // deploy "Manage MDFs/IDFs" grid — seeds
                                            // empty-location L1 groups (parity with the
                                            // standalone section this replaces)
        mdfLabelField:    'field_1642',
        // Location management folded INTO the worksheet (mdf-notes.js): each
        // real-location L1 header gets a pencil that edits the location's
        // notes through view_3932, and the standalone "Manage MDFs / IDFs"
        // accordion section is hidden once the pencils are live. The
        // view_4056 sub-portal clone inherits this config but view_3932
        // isn't on that scene — every consumer guards on the view existing.
        mdfManage:        { viewKey: 'view_3932', notesField: 'field_1643' },
        // "+ Add MDF/IDF" toolbar CTA — clicks the (hidden) view_4136 menu
        // link on the deploy scene. The view_4056 sub-portal clone inherits
        // this but view_4136 isn't on that scene — toolbar.js guards on the
        // menu view actually being in the DOM before rendering the button.
        addMdfMenuView:   'view_4136',
        hideMoneyColumns: true,             // no subBid/fee/hrs/mat/installFee on this object
        // Accessories (field_2853 child→parent) with a loaded parent always
        // attach under it (hidden row + read-only chip on the parent card) —
        // no Require-Sub-Bid promote rule on the install side.
        accessoriesAlwaysAttach: true,
        // Designator (prefix + number) editing on cam/reader rows — the ONE
        // identity edit ops can make on a deployed item (worksheet-v2/
        // designator-edit.js). Deliberately high-friction: a pencil on the
        // label, a "are you SURE this matches the map" confirm, then an
        // inline prefix picker (dropPrefix) + number input (dropNumber) that
        // save through this view. Ops deploy page ONLY — the sub-portal
        // (view_4056) and CO-removal (view_4086) clones strip it below.
        // ⚠️ Builder: field_2823 + field_2798 must be inline-editable
        // columns on view_4093 or the view-based PUT is dropped (edit.js
        // surfaces that as a "Knack didn't keep your change" toast).
        designatorEdit:   true,
        fields: {
          // identity / grouping
          product:        'field_2846',     // CORE_product (connection — for picker/edit)
          productName:    'field_2790',     // PRODUCT STORED_name (display text)
          displayLabel:   'field_2802',     // LABEL_DISPLAY (E-003)
          labelAlt:       'field_2801',     // LABEL_set label by bucket (tiebreaker)
          dropPrefix:     'field_2823',     // REL_CONFIG_pre-fix
          dropNumber:     'field_2798',     // LABEL_drop number
          dropLength:     'field_2804',
          conduit:        'field_2803',
          bucket:         'field_2822',     // REL_CONFIG_proposal bucket (L2)
          sortOrder:      'field_2218',     // same key as SOW
          mdfIdf:         'field_2818',     // L1 grouping (MDF/IDF location)
          // qty
          qty:            'field_2789',
          // text
          laborDesc:      'field_2809',
          scwNotes:       'field_2808',     // INPUT_scw external notes (direct-edit textarea)
          // flags
          existCabling:   'field_2807',
          exterior:       'field_2805',
          plenum:         'field_2806',
          mapConn:        'field_2795',
          requireSubBid:  'field_2796',
          // connections
          connectedDevices: 'field_2820',   // multi — on the switch/NVR
          connectedDevice:  'field_2821',   // single — on the cam ("Connected To")
          accessories:      'field_2852',   // accessories array on the parent
          children:         'field_2852',   // same forward array (no separate mirror here)
          parent:           'field_2853',   // accessory → parent line item
          // CO removal marker — populated (at signature, by Make) = this item
          // is removed from install scope. card.js renders the red "Removed by
          // CO" chip + card ghost; warnings.js skips removed rows.
          removedByCo:      'field_2967',   // CO_REL_removed by co (→ CO header)
          // photos (shared DOC_photos object — identical keys to SOW)
          photoImage:     'field_771',
          photoType:      'field_2445',
          photoRequired:  'field_2446',
          photoCompleted: 'field_2447',
          photoNotes:     'field_114',
          // product catalog (shared object — identical keys)
          productCompat:    'field_2236',
          productCompatAlt: 'field_2205',
          productBucket:    'field_133',
          // install / QA group (new — no SOW analogue; port v1 QA surface)
          installStatus:    'field_2825',
          qaStatus:         'field_2859',
          qaClientSignoff:  'field_2860',
          qaNotes:          'field_2861',
          qaPassed:         'field_2830',
          qaHistory:        'field_2865',
          qaCompletedBy:    'field_2862',
          qaCompletedDate:  'field_2863'
        },
        buckets: {
          // shared proposal-bucket object; only the extra one this view shows
          otherEquip: '5df12ce036f91b0015404d78'   // "Other Equipment"
        },
        // Bulk-edit field spec — ONLY what's actually editable on the install
        // card (everything else is read-only there), so the bulk modal stops
        // offering inherited SOW fields. MDF/IDF resolves via candSource 'mdf'
        // → this entry's mdfSourceViewKey (view_3932; the view_4056 clone
        // swaps in view_4060). ⚠️ field_2818 must be inline-editable on the
        // source grid in Builder or the view-based PUT won't persist it.
        bulkFields: {
          cam:         [ { f: 'scwNotes', kind: 'text', label: 'SCW Notes' },
                         { f: 'mdfIdf',   kind: 'conn-single', candSource: 'mdf', label: 'MDF / IDF' } ],
          'default':   [ { f: 'scwNotes', kind: 'text', label: 'SCW Notes' },
                         { f: 'mdfIdf',   kind: 'conn-single', candSource: 'mdf', label: 'MDF / IDF' } ],
          services:    [ { f: 'scwNotes', kind: 'text', label: 'SCW Notes' },
                         { f: 'mdfIdf',   kind: 'conn-single', candSource: 'mdf', label: 'MDF / IDF' } ],
          assumptions: [ { f: 'scwNotes', kind: 'text', label: 'SCW Notes' },
                         { f: 'mdfIdf',   kind: 'conn-single', candSource: 'mdf', label: 'MDF / IDF' } ]
        },
        // Questionnaire (deliverables) answers live in a JSON blob on the line
        // item. bulk.js folds a "System Questionnaire" section into the modal
        // (schema resolved per record from schemaField; answers merged into
        // valueField). Uses the internal field set (all active fields) via
        // window.SCW.deliverables.
        questionnaire: { schemaField: 'field_2930', valueField: 'field_2932' },
        // Per-record edit-history blob (worksheet-v2/audit-log.js). Every save
        // through the worksheet (edit.js / picker.js / bulk.js / deliverables
        // panel) appends a {t,u,f,l,from,to} entry; the card detail panel
        // renders it as a collapsed "Edit history (N)" section. The view_4056
        // sub-portal clone inherits this via the JSON deep-clone. ⚠️ Builder:
        // field_2995 must be an inline-editable column on view_4093 AND
        // view_4056 or the view-based audit PUT 403s (warned in console).
        auditField: 'field_2995'
      }

      // ── Sales scope-of-work-details page (view_3586) ────────────────
      // SAME object as view_3962 (SOW line items), so it inherits
      // DEFAULT_FIELDS — only the sales pricing fields are added. The
      // sales card swaps the build-SOW money columns (Sub Bid / +Hrs /
      // +Mat / Fee) for a single read-only Total (field_2269), with
      // Retail Price / Discount % / Applied Discount in the detail panel
      // (moneyMode:'sales', handled in card.js + render.js). v1 is
      // hidden on this view (styles.js cutover CSS + device-worksheet
      // V2_TAKEOVER bail) — v2 is the primary surface.
      ,{
        enabled:          true,
        sourceViewKey:    'view_3586',
        mountAfterSelector: '#view_3586',
        label:            'Scope of Work Line Items',
        mdfSourceViewKey: 'view_3602',   // MDF/IDF locations on the sales SOW page
        mdfLabelField:    'field_1642',
        // Location management folded INTO the worksheet (mdf-notes.js) —
        // same integration as build-SOW/deploy/survey: every real-location
        // L1 gets the edit pencil (designator/##/name + delete-when-empty)
        // and the always-visible detail band (survey-notes callout, photos
        // strip + add-tile, inline SCW notes). Reads/PUTs go through the
        // Manage MDFs/IDFs grid (view_3602), whose standalone accordion
        // section is hidden by mdf-notes.js static CSS. deleteGate ports
        // the rule mdf-idf-cards.js enforced on the standalone section:
        // once the SOW's ClickUp task exists (link renders in view_3491),
        // location deletes lock — ops is working off these locations.
        mdfManage:        { viewKey: 'view_3602', notesField: 'field_1643',
                            deleteGate: {
                              cuLinkView: 'view_3491',
                              title: 'This SOW already has a ClickUp task — ' +
                                'locations can’t be deleted once work is initiated.'
                            } },
        // "+ Add MDF/IDF" toolbar CTA — the custom closet modal in PROJECT mode
        // (mdf-site-tools.js, 2026-11-17): Make 22.02 creates the closet on the
        // SOW's project (read off view_3491's REL_project) and its site. The
        // native form it replaces (view_3656 on new-add-mdfidf2) set no site.
        // view_3654's menu link (accordion-menu-inject hoisted it into the
        // now-hidden standalone section) is only the fallback when the modal
        // cannot run (no hook); the menu + page can be deleted in Builder.
        mdfAddModal:      'project',
        addMdfMenuView:   'view_3654',
        moneyMode:        'sales',
        hideSow:          true,          // no SOW column / pills / sort on this page
        // SOW context bar (sow-context.js): THIS SOW (view_3827 detail) and its
        // siblings on the project (view_3869) with Original / Alternate badges.
        sowContext:       { page: 'sow', detailView: 'view_3827', siblingsView: 'view_3869' },
        // "+ Add to SOW" toolbar button clicks the add link inside this
        // Knack menu view (same link v1 used). Without it the button
        // falls back to a page-wide link-text scan.
        addSowMenuView:   'view_3450',
        // Gated "+ Add to SOW (new)" modal button — see the view_3962 entry.
        // Sales may add only the buckets whose "allow sales to add" is Yes —
        // the view_3748 dropdown's four, in its order. (The flag isn't readable
        // client-side yet, so the list is spelled out here.)
        // sowPicker:false — sales adds to the SOW they are on; only ops (view_3962)
        // gets the "Which SOW(s)?" choice.
        sowAddModal:      { page: 'sow', buckets: ['networking', 'otherEquipment', 'camera', 'license'], sowPicker: false },
        fields: {
          retailPrice:     'field_1960', // PRODUCT STORED_price (read-only)
          lineDiscPct:     'field_2261', // INPUT line discount % (editable)
          lineDiscAmt:     'field_2262', // INPUT line discount $
          lineDiscReason:  'field_2263', // discount reason notes
          appliedDiscount: 'field_2303', // CALC extended discount (read-only)
          total:           'field_2269'  // CALC line total (read-only summary)
        },
        buckets: {
          otherEquip: '5df12ce036f91b0015404d78'   // "Other Equipment"
        }
      }

      // ── Subcontractor SURVEY device worksheet (view_3505) ───────────
      // DIFFERENT object from the SOW line item (Survey Line Item), so
      // independentFields:true — this `fields` map is used AS-IS, no
      // DEFAULT_FIELDS fallback. Mirrors the v1 device-worksheet config
      // (device-worksheet.js view_3505 block) field-for-field.
      //
      // ⚠️ internalOnly:true — gated to @getscw.com staff via
      //    SCW.isInternalUser() in init.js. This is a PREVIEW running
      //    beneath the live v1 worksheet; subcontractors never see it.
      //
      // ⚠️ moneyMode:'survey' — the survey object has no Sub Bid/+Hrs/+Mat
      //    stacks. Money model is Labor (field_2400) · Ext (field_2401) ·
      //    Qty (field_2399), and the line's bid membership is a connection
      //    (field_2415). card.js branches on this (see isSurveyMoney).
      //
      // ⚠️ PARENT/CHILD (2026-10-28): field_2416 is REL_parent — each
      //    Survey Line Item names ONE parent, the survey twin of the SOW's
      //    field_2464. Make writes it (04.04 / K2 / 04.01a at create, 06.04
      //    on Request Alt Bid / Update) from the SOW line's parent; the
      //    card's Parent picker re-links it (2026-10-28 — orphans had no
      //    way back; the picker also carries the parent's Bid + MDF/IDF onto
      //    the accessory per accessoryFollow), and there is no forward
      //    children list to keep in sync (`children` stays unmapped — the
      //    generic parent branch in init.js then writes nothing on the
      //    parents). Mapped as `parent`, so
      //    groups.js folds a Require Sub Bid = No accessory under its parent
      //    card (the parent's read-only "Mounting Hardware" line, field_2463,
      //    already names it), a priced one sits next to its parent, and one
      //    whose parent is not loaded lands in "Orphaned Accessories". The
      //    survey card still renders no accessory chips or add/remove UI
      //    (noAccessories below). ⚠️ Builder: field_2416 must be a COLUMN on
      //    view_3505 — without it every bracket reads as an orphan.
      //    connectedDevices (field_2380) / connectedDevice (field_2381) are
      //    the network pair, kept aligned by mirror-connection-sync.
      ,{
        // Survey card path lives in card.js (moneyMode:'survey' branch +
        // buildRow_survey/buildDetail_survey + bucket resolution via
        // field_2366; groups.js resolves L1/L2/sort per-view). Gated to
        // @getscw.com (internalOnly) so it previews beneath the live v1
        // worksheet. Editable: labor/qty/desc/drop/conduit/notes + cabling
        // chips (generic edit/chip handlers) + Connected Devices/To pickers.
        // CUTOVER: v2 is now the PRIMARY survey/bid worksheet — v1 device-
        // worksheet bails via its V2_TAKEOVER entry and styles.js hides the
        // native #view_3505 table. Reverse by re-adding internalOnly + removing
        // the view_3505 cutover rule + V2_TAKEOVER entry.
        enabled:           true,
        sourceViewKey:     'view_3505',
        mountAfterSelector: '#view_3505',
        label:             'Survey Line Items',
        // Toolbar CTA wiring for the survey scene (the shared toolbar defaults
        // to the SOW context). addItemLabel = the "+ Add" button label AND the
        // Knack link text the add handler clicks. photoUploadView = the
        // bulk-upload VIEWS[] menuViewId for this scene (survey → view_3532,
        // linkField surveyID, hash /site-survey-request-details/).
        addItemLabel:      'Add Survey/Bid Item',
        // "+ Add Survey/Bid Item" → the custom add-item modal in SURVEY mode
        // (sow-add-item-form.js SURVEY_BUCKETS = view_3627's per-bucket rules;
        // bids from view_3507; MDF/IDFs from mdfSourceViewKey; the page's
        // survey request as the target). POSTs to
        // SCW.CONFIG.MAKE_SURVEY_ADD_ITEMS_WEBHOOK (Make 05.01 "SURVEY ITEM |
        // Create from DTO (DUPE USING CUSTOM MODAL)"). requireWebhook: while
        // that URL is a PLACEHOLDER the toolbar keeps the native Knack add
        // link (view_3627), so the sub is never left with a modal that can't
        // submit — fill the URL in src/config.js and the button flips.
        // LIVE for everyone since 2026-10-09 (the native Knack add form
        // view_3627 is retired from this page). To stage a future change,
        // set previewEmails: ['…'] — the native button then returns for
        // everyone and only the listed users get the modal as a second
        // amber "(new)" button.
        // subCanAddView (Builder TBD): a hidden all-records Products grid on
        // scene_1140 carrying field_2433 "FLAG_subcontractor can add" — the
        // modal offers ONLY flagged products and hides buckets with none
        // (product-less Services stays). Until it exists the flag is read
        // from SCW.productMap[id].subCanAdd (add field_2433_raw to the
        // productMap Builder snippet); with neither source the modal shows
        // every product and says so in an amber note.
        sowAddModal:       { mode: 'survey', bidViews: ['view_3507'], requireWebhook: true, subCanAddView: '' },
        photoUploadView:   'view_3532',
        independentFields: true,            // Survey object — no SOW fallback
        moneyMode:         'survey',
        hideSow:           true,            // survey groups by Bid, not SOW
        bulkDuplicate:     true,            // bulk panel "Duplicate" → Make webhook
        // Survey drafting flow: after a successful bulk EDIT, auto-clear the
        // row selection. The SOW build + bid comparison pages deliberately
        // KEEP the selection for chained bulk actions — this page prefers a
        // clean slate after each pass.
        bulkClearSelection: true,
        // Duplicate flow: prompt for the MDF/IDF the duplicated items should
        // land in (options read from mdfSourceViewKey; "Same as original"
        // opt-out). Ships targetMdfIdf on the webhook payload AND re-homes
        // the new records client-side, so it works before Make maps it.
        duplicatePickMdf:   true,
        // Full cutover: hide the native source view AND its KTL accordion
        // shell entirely (no collapsible header) — JUST the v2 grid. init.js
        // relocates the v2 panel out of the accordion; styles.js hides the
        // accordion wrapper + the source table.
        hideSourceAccordion: true,
        // Quick-filter pill strip above the grid — survey filters by BID
        // (field_2415) instead of SOW. Generalizes sow-filter.js: when
        // filterPills is set the strip mounts even with hideSow:true, reads
        // this connection field, and labels itself accordingly. `field` may
        // be a field key or a logical name (resolved via cfg.fields).
        filterPills:       { field: 'field_2415', label: 'Bid',
                             // Append the friendly bid name (field_2636) to each
                             // pill, resolved from the BIDs grid (view_3507).
                             nameViews: ['view_3507'], nameField: 'field_2636',
                             appendName: true,
                             // Every bid on the BIDs grid is listed (pill / context
                             // tab / chooser option) even before it has an item — a
                             // freshly created variant bid is otherwise invisible.
                             // labelField = the grid's bid identifier column.
                             labelField: 'field_2414', listAll: true },
        // Bid context (sow-context.js kind:'bid', 2026-10-16): the build-SOW
        // page's "which scope am I on?" bar, for this request's BIDS. A sticky
        // bar names the bid being worked on (BD-n · friendly name · Base /
        // Variant by BD number · the BIDs grid's status text, or "Submitted"
        // when the grid shows a bid PDF), carries the bid tabs with counts,
        // "(no bid)" for items taken off every bid, "All · mixed" (amber), and
        // gates the body behind "Which bid are you working on?" when the
        // request has 2+ bids and nothing is stored. The choice IS the Bid
        // filter's selection (per survey request). listView = the BIDs grid
        // the names / status / PDF come from; statusField is read only when
        // view_3507 serves that column.
        // cards (2026-12-11): the bid tabs are cards carrying the BIDs grid's
        // columns (status, matching SOW, total, expiration, notes, PDF,
        // Preview / Create variant / Delete, the extension ask) and the
        // "Add Alternative Bid" menu (view_3571) as the last tab; the grid
        // and the menu stay on the page hidden as sources.
        sowContext:        { kind: 'bid', requireChoice: true, listView: 'view_3507',
                             idField: 'field_2414', nameField: 'field_2636',
                             statusField: 'field_2550', pdfField: 'field_2626',
                             cards: true, sowField: 'field_2387', totalField: 'field_2407',
                             expField: 'field_2635', notesField: 'field_2417',
                             extFlagField: 'field_3316', extDateField: 'field_3317',
                             pageSlug: 'edit-bid-package', addMenuView: 'view_3571' },
        noAccessories:     true,            // the sub never adds / removes accessories
        // …but can RE-PARENT one (2026-10-28): the card's Parent picker
        // (buildDetail_survey) re-links an orphan, and the parent's read-only
        // Mounting Hardware chips carry an unlink (detailMountingHardwareRO)
        // that clears the accessory's field_2416 — it becomes an orphan card
        // again, nothing deleted, nothing written on the parent.
        accessoryRelink:   true,
                                            // (Make copies them from the SOW): hide the
                                            // bulk Add/Remove accessories buttons and
                                            // the catalog's wrong-accessory warning
        accessoryFollow:   ['bid', 'mdfIdf'], // a Bid or MDF/IDF edit on a parent (bulk or
                                            // the card's pickers) carries its accessories
                                            // along (bulk.js followParent), so a bracket
                                            // never stays on a bid or in an IDF its
                                            // camera left
        // When a bulk edit CLEARS this connection, require a note ONCE and
        // write it into every clearing row's PUT (so the rows carry the note
        // and survey-bid-validate's bid-gate doesn't re-prompt). Logical names.
        clearNote:         { conn: 'bid', note: 'surveyNotes' },
        // Confirm before saving a $0 OR blank value on this field (the sub-bid
        // Labor). Translates v1 survey-bid-validate's $0-confirm to v2 — fired
        // in BOTH the single edit (edit.js) and bulk edit (bulk.js) paths.
        confirmZero: {
          field: 'labor',
          title: 'Confirm $0 / blank bid',
          body: '<p>You’re setting this bid to <strong>$0</strong> (or leaving ' +
            'it blank).</p><p>That commits you to <strong>doing this item for ' +
            'free</strong> — it does <strong>not</strong> remove it from the ' +
            'bid. If the item shouldn’t be done, <strong>take it off the bid' +
            '</strong> instead.</p><p>Continue?</p>'
        },
        mdfSourceViewKey:  'view_3617',     // MDF/IDF locations grid on the survey scene
        mdfLabelField:     'field_1642',    // MDF/IDF full label
        // Location management folded INTO the worksheet (mdf-notes.js), same
        // as the build-SOW/deploy pages: every L1 header gets the pencil
        // panel (HEADEND/IDF designator + ## + name + delete-when-empty) and
        // each expanded group opens with the location band (photos strip +
        // add-photos tile + notes). Reads/PUTs go through the OPS_MDF-IDFs
        // grid (view_3617) with the user's session; the standalone section
        // (view_3508 heading + view_3617 accordion) is hidden by mdf-notes.js
        // static CSS. ⚠️ Notes editability is INVERTED vs the internal pages:
        // this scene's audience writes SURVEY notes, so field_2457 is the
        // editable band field and ops' Notes (field_1643) shows read-only in
        // the callout — matching which columns view_3617 inline-edits
        // (field_1643 has no cell-edit there, so a PUT would be dropped).
        // Survey notes are a stamped LOG (mdf-edit-core.js, 2026-11-02): the
        // band's box adds an entry "[11/02/2026 · SR1145] …" on top — never
        // overwrites another survey's — and surveyLog 'own' shows this sub
        // only this survey's entries (plus unstamped text written before the
        // log existed). The stamp names the survey record, never the person.
        // noDelete: subs cannot delete MDF/IDFs (no Delete in the closet panel).
        mdfManage: { viewKey: 'view_3617',
                     notesField: 'field_2457',  notesLabel: 'Survey Notes',
                     calloutField: 'field_1643', calloutLabel: 'SCW Notes',
                     surveyLog: 'own', noDelete: true },
        // "+ Add MDF/IDF" toolbar CTA — opens the closet modal in survey mode
        // (mdf-site-tools.js, Make 22.02: the request's project + site, linked to
        // the survey request, lifecycle proposed). view_3509's link
        // (#new-add-mdfidf/<requestId>, the native form) is the fallback when the
        // modal cannot run (no hook, no survey id in the route).
        mdfAddModal:       'survey',
        addMdfMenuView:    'view_3509',
        fields: {
          // identity / grouping
          product:        'field_2627',     // REL_product (editable)
          productName:    'field_2379',     // STORED product name (display)
          displayLabel:   'field_2365',     // label (E-001 …)
          labelAlt:       'field_2365',     // same — survey line item label
          dropPrefix:     'field_2361',     // REL_drop prefix (Drop Prefix catalog — same as SOW's 2240)
          dropNumber:     'field_2362',     // drop number (label recomputes from prefix + number)
          bucket:         'field_2366',     // proposal bucket (L2) — NOT SOW's 2219
          sortOrder:      'field_2218',     // CONFIG_sort order (shared key)
          mdfIdf:         'field_2375',     // MDF/IDF location (L1 grouping + move)
          bid:            'field_2415',     // REL_bid — survey grouping connection
          // money / qty (moneyMode:'survey')
          qty:            'field_2399',
          labor:          'field_2400',     // Labor rate
          extended:       'field_2401',     // CALC sub-bid extended (Ext)
          // text
          laborDesc:      'field_2409',
          scwNotes:       'field_2418',
          surveyNotes:    'field_2412',
          // booleans / flags
          existCabling:   'field_2370',
          exterior:       'field_2372',
          plenum:         'field_2371',
          mapConn:        'field_2374',     // FLAG_map camera/reader connections
          requireSubBid:  'field_2478',     // FLAG_require sub bid
          qtyOne:         'field_2373',     // FLAG_limit to quantity one
          locked:         'field_2551',     // FLAG_locked
          warningCount:   'field_2454',     // SYS_incomplete photos
          // connections (network pair — mirror-connection-sync view_3505 instance)
          connectedDevices: 'field_2380',   // on NVR/switch (multi)
          connectedDevice:  'field_2381',   // "Connected To" on cam/reader (single)
          parent:           'field_2416',   // REL_parent (child → parent, single; Make-owned)
          // detail
          dropLength:     'field_2367',
          conduit:        'field_2368',
          mountingHeight: 'field_2455',     // survey single-chip (Under 16' / 16'-24' / Over 24')
          mounting:       'field_2463',     // INPUT_mounting hardware list (read-only display)
          sowLineItem:    'field_2404',     // REL_sow line item (source of truth) — gates lock/delete
          // photos (shared DOC_photos object — identical keys to SOW)
          photoImage:     'field_771',
          photoType:      'field_2445',
          photoRequired:  'field_2446',
          photoCompleted: 'field_2447',
          photoNotes:     'field_114'
        },
        buckets: {
          // survey shows the same buckets; only the extra ones beyond
          // DEFAULT_BUCKETS need listing.
          otherEquip: '5df12ce036f91b0015404d78'   // "Other Equipment"
        },

        // ── Bulk-edit field spec (config-driven; bulk.js resolves these
        //    LOGICAL names → field keys via cfg.fields and intersects with
        //    what's actually editable on the selected rows). ONLY fields that
        //    are editable in the survey card UI + on the Survey Line Item
        //    object. Excluded: product/ext/mounting hardware (read-only on the
        //    card); Connected Devices/To (edit per-row so the field_2380↔2381
        //    cascade fires). Mounting Height is a 3-option chip → bulk 'select'.
        bulkFields: {
          cam: [
            { f: 'product',        kind: 'conn-single', label: 'Product',     candSource: 'products' },
            { f: 'dropPrefix',     kind: 'conn-single', label: 'Prefix',      candSource: 'dropPrefix' },
            { f: 'dropNumber',     kind: 'number',      label: 'Cam/Reader #' },
            { f: 'laborDesc',      kind: 'text',        label: 'Labor description' },
            { f: 'labor',          kind: 'number',      label: 'Labor' },
            { f: 'existCabling',   kind: 'bool',        label: 'Existing cabling' },
            { f: 'exterior',       kind: 'bool',        label: 'Exterior' },
            { f: 'plenum',         kind: 'bool',        label: 'Plenum' },
            { f: 'mountingHeight', kind: 'select',      label: 'Mounting Height',
              options: ["Under 16'", "16' - 24'", "Over 24'"] },
            { f: 'dropLength',     kind: 'number',      label: 'Drop length' },
            { f: 'conduit',        kind: 'number',      label: 'Conduit' },
            { f: 'surveyNotes',  kind: 'text',        label: 'Survey notes' },
            // SCW Notes (field_2418) is READ-ONLY on the bid worksheet — omitted.
            { f: 'mdfIdf',       kind: 'conn-single', label: 'MDF / IDF', candSource: 'mdf' },
            { f: 'bid',          kind: 'conn-multi',  label: 'Bid',       candSource: 'survey-bids' }
          ],
          'default': [
            { f: 'product',     kind: 'conn-single', label: 'Product', candSource: 'products' },
            { f: 'laborDesc',   kind: 'text',        label: 'Labor description' },
            { f: 'labor',       kind: 'number',      label: 'Labor' },
            { f: 'qty',         kind: 'number',      label: 'Qty', gateNo: 'qtyOne' },
            { f: 'surveyNotes', kind: 'text',        label: 'Survey notes' },
            // SCW Notes (field_2418) is READ-ONLY on the bid worksheet — omitted.
            { f: 'mdfIdf',      kind: 'conn-single', label: 'MDF / IDF', candSource: 'mdf' },
            { f: 'bid',         kind: 'conn-multi',  label: 'Bid',       candSource: 'survey-bids' }
          ],
          services: [
            { f: 'laborDesc',   kind: 'text',        label: 'Service description' },
            { f: 'labor',       kind: 'number',      label: 'Labor' },
            { f: 'qty',         kind: 'number',      label: 'Qty', gateNo: 'qtyOne' },
            { f: 'surveyNotes', kind: 'text',        label: 'Survey notes' },
            // SCW Notes (field_2418) is READ-ONLY on the bid worksheet — omitted.
            { f: 'mdfIdf',      kind: 'conn-single', label: 'MDF / IDF', candSource: 'mdf' },
            { f: 'bid',         kind: 'conn-multi',  label: 'Bid',       candSource: 'survey-bids' }
          ],
          assumptions: [
            { f: 'laborDesc',   kind: 'text',        label: 'Assumption text' },
            { f: 'surveyNotes', kind: 'text',        label: 'Survey notes' },
            // SCW Notes (field_2418) is READ-ONLY on the bid worksheet — omitted.
            { f: 'mdfIdf',      kind: 'conn-single', label: 'MDF / IDF', candSource: 'mdf' },
            { f: 'bid',         kind: 'conn-multi',  label: 'Bid',       candSource: 'survey-bids' }
          ]
        }
      }

      // ── Change Order line items (view_4079) ─────────────────────────
      // SAME object as view_3962 / view_3586 (SOW Line Items) — inherits
      // DEFAULT_FIELDS verbatim, build-SOW money model. The CO scene hosts:
      //   view_4079 — line items connected to the CO (this worksheet — the
      //               ONLY write surface; needs every card column + inline
      //               editing, mirror view_3962's column setup)
      //   view_4086 — install line items on the project (read-only; removal
      //               source + "already installed" exclusion set)
      //   view_4084 — MDF/IDF locations (L1 seeding, field_1642 label)
      //   view_4088 — other SOW/proposal line items on the project
      //               (read-only; adopt-from-proposed-scope picker source)
      // view_4086/4088 are model-only (hidden by styles.js). The CO-specific
      // flows (removals against view_4086, adoption from view_4088) are the
      // next build phase — this entry lights up the worksheet itself.
      ,{
        enabled:            true,
        sourceViewKey:      'view_4079',
        mountAfterSelector: '#view_4079',
        label:              'Change Order Line Items',
        mdfSourceViewKey:   'view_4084',
        mdfLabelField:      'field_1642',
        hideSow:            true,   // CO items group by MDF/IDF; SOW pills are noise here
        hideSourceAccordion: true,  // full cutover — hide the native grid + accordion
        // Adding items happens through the "+ Add New Items" STRIP on the CO
        // scene (co-scene-header.js hosts co-add-item-form.js inline): one
        // bucket-filtered product picker, the DTO view's per-bucket field
        // rules in JS, and a direct Make webhook creating the SOW line items
        // connected to THIS CO's SOW. The worksheet toolbar's own add button
        // is suppressed (redundant with the strip); view_4099/view_4100 are
        // retired for the CO once this is live.
        noAddItem:          true,
        // Per-row delete guard (card.js kebabCell + init.js unlink handler):
        // an item whose field_2154 lists a SOW OTHER than this CO's SOW was
        // ADOPTED from survey/bid (a shared record) → offer UNLINK (disconnect
        // field_2154 from the CO), never delete. An item on the CO's SOW ONLY
        // was created for this CO → real delete (clean up drafting extras).
        coDeleteGuard:      true,
        // Ops price CO adds in FULL here: equipment + labor. Renders an
        // editable Equipment $ stack (unit price; extended field_2201 shown
        // beneath) ahead of the Sub Bid stack, with a matching --equip grid
        // variant. Ops CO worksheet ONLY — the sub portal analogue
        // (view_4112, laborOnly) never renders SCW-side money, and the
        // laborOnly gate keeps this flag inert if the entry is ever cloned.
        // ⚠ Builder dependency: field_1960 must be an inline-editable column
        // on view_4079 or the view-based PUT silently drops the edit (edit.js
        // now detects the 200-but-unchanged response and toasts the cause).
        equipmentField:     'field_1960',
        // Bulk edit: the shared SOW registry plus the unit Equipment $ on the
        // equipment buckets (cam / default) — the same field_1960 the card's
        // Equipment $ stack edits, so a PM can price a batch of CO adds at
        // once. Services / assumptions carry no equipment price. (bulk.js
        // fieldSetFor merges these onto the legacy registry.)
        bulkExtraFields: {
          cam:       [ { f: 'retailPrice', kind: 'number', label: 'Equipment $ (unit)' } ],
          'default': [ { f: 'retailPrice', kind: 'number', label: 'Equipment $ (unit)' } ]
        },
        // Custom discount on the CO card's detail panel (card.js
        // pricingDetail zone): Custom Disc % (field_2261) + Custom Disc $ each
        // (field_2262) + reason (field_2263) editable, Applied Discount
        // (field_2303) / Net unit (field_2268) / Total (field_2269) read-only.
        // Pricing a CO line through the discount fields is the supported path
        // when a rule re-stamps the unit price from the product — and it's
        // how a REMOVE line credits at the price the item was bought for:
        // the removal's discount fields stack ON TOP of the unit price the
        // line was created with, so an extra line-level credit/fee is just
        // a value in Custom Disc $ each. ⚠ Builder dependency: field_2261 /
        // field_2262 / field_2263 inline-editable columns on view_4079.
        // The same logical keys feed edit.js RECALC_DEPS (a discount edit
        // refetches the record so the CALC cells refresh).
        pricingDetail:      true,
        // Accessory edit modal (worksheet-v2/accessory-edit.js, 2026-10-30):
        // a mounting-hardware chip opens a modal for the accessory's Custom
        // Disc % / Disc $ each / reason (+ qty) instead of the Knack edit page,
        // and the bulk bar's "Edit accessories (N)" edits every accessory under
        // the selected cards at once. Same Builder dependency as the card's
        // own discount inputs (field_2261 / field_2262 / field_2263
        // inline-editable on view_4079) — the modal reports a 200 that kept
        // the old value as "not applied".
        accessoryEdit:      true,
        // Service lines can be attached to a parent line item (field_2464)
        // — e.g. a restocking fee attached to the Remove line it applies
        // to. The service keeps its own card (never folds into the
        // parent's mounting-hardware chips) and lists under the parent as
        // a "Related services" chip. ⚠ Builder: the parent cascade PUTs
        // field_2207 on the parent through this view (already required
        // for accessory parenting).
        serviceParent:      true,
        fields:  {
          retailPrice:     'field_1960', // PRODUCT STORED_price (unit list price)
          lineDiscPct:     'field_2261', // INPUT line discount % (editable)
          lineDiscAmt:     'field_2262', // INPUT line discount $ each (editable)
          lineDiscReason:  'field_2263', // discount reason notes (editable)
          appliedDiscount: 'field_2303', // CALC extended discount (read-only)
          netUnit:         'field_2268', // CALC unit price after discounts (read-only)
          total:           'field_2269'  // CALC line total (read-only)
        },
        buckets: {}
      }

      // ── CO adoption panel: previously quoted line items (view_4088) ──
      // Second v2 panel on the CO scene (decision 2026-07-07: show adoptable
      // items in the full device-worksheet style, NOT a modal picker). Renders
      // the project's other SOW/proposal line items — quoted but never part of
      // a greenlit SOW — as READ-ONLY cards with a per-card "+ Add to Change
      // Order" button (worksheet-v2/co-adopt.js). Clicking connects the item
      // to the CO by unioning field_2154 (Make webhook — same scenario as
      // import-unique-items). Cards already connected to this CO hide
      // automatically.
      //
      // readOnly:true (new flag): buildPanel stamps .scw-ws-v2--readonly
      // (styles.js kills every edit affordance), init.js skips the toolbar /
      // sort / native-filter / bulk mounts, and co-adopt.js hard-disables
      // inputs after each render (keyboard belt). SOW pills + search stay —
      // they're how ops finds items in a long quoted list.
      ,{
        enabled:            true,
        sourceViewKey:      'view_4088',
        mountAfterSelector: '#view_4088',
        // If the hidden native grid is ever removed from the scene, mount
        // after the CO worksheet instead of orphaning the panel.
        mountAfterFallback: '#view_4079',
        label:              'Previously Quoted Items — available to add',
        mdfSourceViewKey:   'view_4084',
        mdfLabelField:      'field_1642',
        hideSourceAccordion: true,
        noAddItem:          true,
        readOnly:           true,
        adopt:              { label: 'Add to Change Order' },
        fields:  {},
        buckets: {}
      }

      // ── TEMPLATE (not yet enabled) — sales build-SOW page ───────────
      // Deploy target derived from view_3450. Fill in only the fields that
      // DIFFER from DEFAULT_FIELDS, the mount anchor, and the mdf source.
      // NOTE: view_3450 has its own change-request management code we must
      // integrate with — wire that through a per-view hook before enabling
      // (see init.js). Keep enabled:false until both are ready.
      // ,{
      //   enabled:          false,
      //   sourceViewKey:    'view_3450',
      //   mountAfterSelector: '#view_3450',
      //   label:            'Sales SOW Line Items',
      //   mdfSourceViewKey: '',            // TODO
      //   mdfLabelField:    '',            // TODO
      //   changeRequestMode:'sales',       // TODO: hook for view_3450's CR code
      //   fields:  { /* only the keys that differ from DEFAULT_FIELDS */ },
      //   buckets: { /* only bucket ids that differ */ }
      // }
    ]
  };

  // ── view_4056 ("WHAT WE'RE INSTALLING") — SAME object + field map as the
  //    view_4093 install worksheet. Rather than duplicate the ~80-line install
  //    config (and let the two drift), clone the view_4093 entry verbatim and
  //    swap only the source view key + mount anchor. Any future change to the
  //    install card config then applies to BOTH surfaces automatically. The
  //    install entry is pure data (no functions), so a JSON deep-clone is safe.
  (function cloneInstallEntryForView4056() {
    var views = SCW.worksheetV2.CONFIG.views || [];
    var src = null;
    for (var i = 0; i < views.length; i++) {
      if (views[i] && views[i].sourceViewKey === 'view_4093') { src = views[i]; break; }
    }
    if (!src) return;
    var clone = JSON.parse(JSON.stringify(src));
    clone.sourceViewKey      = 'view_4056';
    clone.mountAfterSelector = '#view_4056';
    // The sub-portal deployment-dashboard scene has its own "Manage
    // MDFs / IDFs" grid (view_4060) — the inherited view_3932 doesn't
    // exist there, which left the field_2818 MDF/IDF picker with no
    // candidate source (it warned + bailed on click). Also seeds
    // empty-location L1 groups, same as view_3932 does on deploy.
    clone.mdfSourceViewKey   = 'view_4060';
    // Full deploy-style MDF/IDF integration (mdf-notes.js): L1 header
    // pencils (designator/##/name edit + delete), the location detail
    // band (survey-notes callout + photo strip + inline SCW notes), and
    // the standalone "Manage MDFs / IDFs" accordion hidden — its grid
    // stays rendered (display:none) as the manage/photo data source.
    // NOTE: view_4060 must have inline editing enabled in Builder on
    // field_1641/field_2458/field_1943/field_1643 (saves PUT through
    // it) and a Delete link for location delete to authorize.
    // surveyLog 'own': the survey-notes callout shows the sub no stamped
    // entry (this page is about no survey) — only unstamped earlier text.
    // One group never reads another group's survey notes; SCW Notes is the
    // shared channel.
    // noDelete: subs cannot delete MDF/IDFs — view_4060 carries a Delete link
    // in Builder, but the sub's closet panel offers no Delete.
    clone.mdfManage          = { viewKey: 'view_4060', notesField: 'field_1643',
                                 surveyLog: 'own', noDelete: true };
    // "+ Add MDF/IDF" = the custom closet modal in PROJECT mode (mdf-site-tools.js,
    // 2026-11-17): the page record is the project; Make 22.02 creates the closet on
    // it and its site, lifecycle approved (view_4060 hides `proposed`, so a proposed
    // closet would vanish from the page that just added it). The native form it
    // replaces (view_4137 on add-mdfidf3) set no site; the inherited menu view_4136
    // is only the fallback when the modal cannot run (no hook) and can be deleted.
    clone.mdfAddModal        = 'project';
    // Designator editing is an SCW-ops gesture (deploy page only) — the sub
    // never re-labels installed items.
    delete clone.designatorEdit;
    views.push(clone);
  })();

  // ── CO REMOVAL panel: project install line items (view_4086) ──────────
  //    The removal source on the CO drafting scene — SAME install object +
  //    field map as view_4093, so clone that entry (keeps the two in sync)
  //    and layer the read-only / removal overrides on top. Renders the
  //    project's active install line items as READ-ONLY cards with a per-
  //    card "− Remove" button + multi-select bulk (worksheet-v2/co-remove.js,
  //    mirror of co-adopt.js). Removing an item does NOT delete the install
  //    record — it creates a Remove line on the CO (a SOW Line Item with
  //    CO Action = Remove, Target install item → the install record). The
  //    install record's own `Removed by CO` flip happens at signature (Make),
  //    per docs/change-orders.md ("nothing mutates install scope until sig").
  //
  //    ⚠️ Write path is Make-side + gated on Builder fields not created yet
  //    (CO Action, Target install item, Removed by CO). The panel ships with
  //    the UI + a placeholder MAKE_CO_REMOVE_ITEMS_WEBHOOK; wire the URL +
  //    fields to go live. Until then the "− Remove" click reports the missing
  //    webhook (same graceful stub adoption shipped with).
  (function cloneInstallEntryForView4086() {
    var views = SCW.worksheetV2.CONFIG.views || [];
    var src = null;
    for (var i = 0; i < views.length; i++) {
      if (views[i] && views[i].sourceViewKey === 'view_4093') { src = views[i]; break; }
    }
    if (!src) return;
    var clone = JSON.parse(JSON.stringify(src));
    clone.sourceViewKey       = 'view_4086';
    clone.mountAfterSelector  = '#view_4086';
    // If the hidden native grid is ever removed, mount after the CO worksheet.
    clone.mountAfterFallback  = '#view_4079';
    clone.label               = 'Install Line Items — available to remove';
    clone.readOnly            = true;   // buildPanel stamps .scw-ws-v2--readonly
    clone.hideSourceAccordion = true;   // full cutover — hide the native grid
    clone.noAddItem           = true;
    // MDF/IDF L1 seeding from the CO scene's locations grid (label field_1642).
    clone.mdfSourceViewKey    = 'view_4084';
    clone.mdfLabelField       = 'field_1642';
    // A read-only removal panel has no photo upload / questionnaire / bulk-edit
    // surface — drop them so nothing tries to mount an editor here.
    delete clone.photoUploadView;
    delete clone.questionnaire;
    delete clone.bulkFields;
    delete clone.designatorEdit;   // read-only removal source — no identity edits
    // Removal marker (co-remove.js selects views by this flag, mirroring the
    // `adopt` flag on view_4088).
    //   targetField    = field_2966 "Target install item" — on the SOW Line
    //                    Item (the Remove CO-line), single → install record.
    //                    Make WRITES this when it creates the Remove line; it
    //                    lives on the SOW-line object, NOT on the install
    //                    record, so co-remove never reads it (kept here as the
    //                    Make-contract reference).
    //   removedByField = field_2967 "Removed by Change Order" — on the INSTALL
    //                    record, single → SOW (CO header). Flips at signature.
    //                    co-remove reads THIS to show the "✓ Flagged" pill /
    //                    treat an item as already removed. (Draft-time "flagged
    //                    on this unsigned CO" still relies on the optimistic
    //                    post-fire flip until the field_2966 reciprocal is
    //                    exposed on view_4086 — see docs/change-orders.md #7.)
    clone.remove = {
      // Copy lives in co-remove.js (the click ADDS a Remove line to the CO;
      // it removes nothing from it). Kept here as the gesture's name only.
      label:          'Add Removal to CO',
      targetField:    'field_2966',
      removedByField: 'field_2967'
    };
    views.push(clone);
  })();

  // ── SUB PORTAL "Manage Change Order" page (scene_1374) ────────────────
  //    The sub prices the CO on their own page with the SAME drafting
  //    experience as the internal CO scene (scene_1362). Every view there is
  //    a 1:1 analogue of an internal one — same objects, same columns:
  //      view_4112 ← view_4079  CO worksheet (line items on this CO)
  //      view_4114 ← view_4084  MDF/IDF locations (L1 seeding)
  //      view_4116 ← view_4086  project install items (removal source)
  //      view_4118 ← view_4088  project SOW/proposal items (adoption source)
  //      view_4121 ← view_4092  CO header form (co-header-card / co-value)
  //      view_4122 ← view_4109  hidden CO status details (co-sub-lock reads)
  //    Clone the three v2 entries and swap only the keys. `coViewKey` tells
  //    co-adopt/co-remove which CO worksheet to refetch after their webhook
  //    fires (they default to view_4079). Edit-window enforcement is
  //    co-sub-lock.js — everything on scene_1374 locks unless CO Status is
  //    Pending Sub Pricing; these panels get the same lock treatment there.
  (function cloneCoEntriesForSubScene() {
    var views = SCW.worksheetV2.CONFIG.views || [];
    function entry(key) {
      for (var i = 0; i < views.length; i++) {
        if (views[i] && views[i].sourceViewKey === key) return views[i];
      }
      return null;
    }
    var MAP = [
      { from: 'view_4079', to: 'view_4112' },
      { from: 'view_4088', to: 'view_4118' },
      { from: 'view_4086', to: 'view_4116' }
    ];
    for (var i = 0; i < MAP.length; i++) {
      var src = entry(MAP[i].from);
      if (!src) continue;
      var clone = JSON.parse(JSON.stringify(src));
      clone.sourceViewKey      = MAP[i].to;
      clone.mountAfterSelector = '#' + MAP[i].to;
      clone.mdfSourceViewKey   = 'view_4114';
      if (clone.mountAfterFallback) clone.mountAfterFallback = '#view_4112';
      if (clone.adopt || clone.remove) clone.coViewKey = 'view_4112';
      // LABOR ONLY on the sub's page: Fee (field_2028), +Hrs (field_1973)
      // and +Mat (field_1974) are SCW-side / client-facing money — the sub
      // sees and edits Sub Bid alone. Blanks the cells (grid stays aligned),
      // the column headers, and the bulk-edit field list.
      clone.laborOnly = true;
      // Sub authorship gate (the sub's CO worksheet only): SYS_origin
      // (field_2978, stamped by Make from the add-item payload's `origin`)
      // decides delete rights — the sub deletes THEIR items; SCW-created
      // items are remove-from-CO only. Blank/missing (pre-stamp records, or
      // the column not yet on the grid) fails safe to NOT-deletable.
      if (MAP[i].to === 'view_4112') {
        clone.subOrigin = { field: 'field_2978', own: 'sub' };
      }
      views.push(clone);
    }
  })();

  // ── Resolver API ──────────────────────────────────────────────────
  // Modules read field keys + bucket ids through these so a deployment is
  // pure config. Cheap; safe to call per render.
  var _fieldCache  = Object.create(null);
  var _bucketCache = Object.create(null);

  function viewCfg(sourceViewKey) {
    var views = SCW.worksheetV2.CONFIG.views || [];
    for (var i = 0; i < views.length; i++) {
      if (views[i] && views[i].sourceViewKey === sourceViewKey) return views[i];
    }
    return null;
  }

  function merge(base, over) {
    var out = {};
    for (var k in base) out[k] = base[k];
    if (over) for (var j in over) out[j] = over[j];
    return out;
  }

  // Resolved field map for a view.
  //   - default: merge the view's `fields` OVER DEFAULT_FIELDS (same-object
  //     deployments override only what differs).
  //   - `independentFields: true`: use the view's `fields` map AS-IS with NO
  //     default fallback. Use this for a DIFFERENT object whose keys all
  //     differ — it prevents the silent-fallback bug where a forgotten key
  //     inherits the SOW object's (wrong/absent) field.
  // Falls back to defaults when the view isn't registered, so callers that
  // don't know their view still work.
  function fields(sourceViewKey) {
    var key = sourceViewKey || '__default';
    if (_fieldCache[key]) return _fieldCache[key];
    var cfg = viewCfg(sourceViewKey);
    var map;
    if (cfg && cfg.independentFields) {
      map = merge(cfg.fields, null);   // copy; no default inheritance
    } else {
      map = merge(DEFAULT_FIELDS, cfg && cfg.fields);
    }
    _fieldCache[key] = map;
    return map;
  }

  // Debug aid — list logical names the pipeline expects that are missing
  // from a view's resolved map (catches forgotten keys on a new object).
  function missingFields(sourceViewKey) {
    var resolved = fields(sourceViewKey);
    var out = [];
    for (var name in DEFAULT_FIELDS) if (!resolved[name]) out.push(name);
    return out;
  }

  function buckets(sourceViewKey) {
    var key = sourceViewKey || '__default';
    if (_bucketCache[key]) return _bucketCache[key];
    var cfg = viewCfg(sourceViewKey);
    var map = merge(DEFAULT_BUCKETS, cfg && cfg.buckets);
    _bucketCache[key] = map;
    return map;
  }

  function bucket(name, sourceViewKey) {
    return buckets(sourceViewKey)[name] || '';
  }

  SCW.worksheetV2.cfg = {
    viewCfg:       viewCfg,
    fields:        fields,
    buckets:       buckets,
    bucket:        bucket,
    missingFields: missingFields
  };
})();
/*** END WORKSHEET V2 — CONFIG ************************************************/
