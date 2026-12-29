/*** FEATURE: Ops-side stepper (view_3345 rich-text host) ***/
/**
 * Button actions rendered into the role-gated rich-text host view_3345
 * on the Ops proposal page. Each button opens a notes-prompt modal and
 * fires a Make webhook with the SOW context + payload fields so Make
 * can update the CU project task, post to Slack, and (where relevant)
 * create the supporting records / publish a quote.
 *
 * Steps
 *   1. Mark Ready for Survey
 *        showWhen: field_2723 = No AND NOT field_2728 > 0
 *        webhook : MAKE_OPS_MARK_READY_WEBHOOK
 *        server  : flips field_2723 = Yes, updates CU task, Slack
 *
 *   2. Request Alternative Bid from Subcontractor
 *        showWhen: field_2706 = No  AND field_2728 > 0
 *        hideWhen: field_2706 = Yes — once survey is requested we offer
 *                  Update Subcontractor Bid Request instead.
 *        webhook : MAKE_OPS_REQUEST_ALT_BID_WEBHOOK
 *        server  : creates missing Survey Item records + alt-bid package,
 *                  updates CU task, posts to Slack
 *
 *   3. Update Subcontractor Bid Request
 *        showWhen: field_2706 = Yes
 *        webhook : MAKE_OPS_UPDATE_MATCHING_BID_WEBHOOK
 *        server  : updates the matching bid record(s) for the chosen
 *                  survey(s); same payload shape as Request Alt Bid.
 *
 *   4. Publish as SOW only (TBD Labor)
 *        showWhen: always (no gate)
 *        webhook : MAKE_OPS_PUBLISH_SOW_TBD_WEBHOOK
 *
 *   5. Publish Quote as GFE
 *        showWhen: always (no gate)
 *        webhook : MAKE_OPS_PUBLISH_GFE_WEBHOOK
 *
 *   6. Publish Quote as Final
 *        showWhen: always (no gate)  [previously: any of field_2728 > 0 / field_2723 = Yes]
 *        webhook : MAKE_OPS_PUBLISH_FINAL_WEBHOOK
 *
 * Payload for every step includes every field from SOURCE_VIEW
 * (view_3861) plus field_2126, line-item record ids from view_3341,
 * and license record ids from LICENSE_VIEW. The publish steps and the
 * mark-ready / request-alt-bid / update-matching-bid steps additionally
 * merge in the standalone publish payload from proposal-pdf-export
 * (html / json / totals / etc.) so every code path that publishes (or
 * snapshots) a quote looks identical on Make's side. The step.id field
 * on the body is what tells Make which scenario branch to run.
 */
(function () {
  'use strict';

  // ── Config ───────────────────────────────────────────────
  var HOST_VIEW      = 'view_3345';   // role-gated rich-text host in Knack
  var SOURCE_VIEW    = 'view_3861';   // SOW details view on the proposal page
  var LINE_ITEM_VIEW = 'view_4140';   // SOW Line Items (proposal-grid-v2 flat data view)
  var LICENSE_VIEW   = 'view_3371';   // License records table on the proposal page
  var EXTRA_FIELD    = 'field_2126';  // SOW Name — always in the payload

  // Survey picker — used by the Request Alt Bid step to ask Ops
  // which survey(s) the alt-bid request should target.
  var SURVEY_PICKER_VIEW    = 'view_3897';   // grid of available surveys for this SOW
  var PICKER_SUB_FIELD      = 'field_2347';  // subcontractor connection / identifier
  var PICKER_LABEL_FIELD    = 'field_2345';  // survey identifier (e.g. SR-1)

  // ── Armed-survey detection + branch picker (Mark Ready) ──
  // "Validate SOW & Straight to Survey" on the sales page creates a
  // Survey Request in Pending Validation status; marking the SOW ready
  // then FIRES it (docs/project-stage-workflow.md). The Mark Ready modal
  // must say WHICH gesture Ops is making — validate-only vs
  // validate-and-send — and, when sending, collect the branch/tech group
  // the survey goes to (payload.surveyBranch → Make's activation branch
  // assigns it before notifying).
  //
  // ⚠️ Builder TBDs (all fail open — until they exist, Mark Ready
  // renders as plain validation with the validate-only info banner):
  //   ARMED_REQ_COUNT_FIELD — SOW rollup counting this SOW's Pending
  //     Validation REQs; must be projected onto view_3861.
  //   Branch picker options — PRIMARY source is the Builder catalog
  //     snippet (knack-snippets/tech-group-options.snippet.js →
  //     window.SCW.techGroupOptions), decided 2026-08-03 after an
  //     all-records grid proved un-addable on scene_1096. The
  //     BRANCH_PICKER_VIEW / BRANCH_LABEL_FIELD view-read seams below
  //     stay as the eventual hidden-view migration path (Known Issue
  //     #17) and win only when the snippet global is absent.
  //     No source while a request is pending → the banner says
  //     assignment falls to the Make default and no picker renders.
  var ARMED_REQ_COUNT_FIELD = '';   // e.g. 'field_XXXX' — TBD in Builder
  var BRANCH_PICKER_VIEW    = '';   // e.g. 'view_XXXX'  — future hidden-view path
  var BRANCH_LABEL_FIELD    = '';   // e.g. 'field_XXXX' — future hidden-view path
  // Pre-checked branch in the picker (case-insensitive label match). Ops
  // can uncheck it / pick others — it's a default, not a lock. '' = none.
  var DEFAULT_BRANCH_LABEL  = 'Secure Vision Solutions';

  // ── Pending-request editor (Mark Ready) ──
  // When a survey request is pending, the Mark Ready modal surfaces the
  // request's details prefilled + EDITABLE so Ops can correct them before
  // the send. Source + write path: a hidden grid of SOW_OPS_site survey
  // requests on scene_1096, with the fields below as columns and inline
  // editing ON (view-based PUT rides the user's session — same mechanic
  // as the CO recipient picker's write-back). Same view shape as
  // view_3876 on the sales scene.
  // Unconfigured → fail open: no editor renders, modal behaves as today.
  //
  // The view stays CONNECTED to this page's SOW (via the request's
  // field_2329) — deliberately. A wider (project-wide) source would let
  // a request captured for a SIBLING SOW arm THIS SOW's Mark Ready and
  // release the survey against a SOW that was never validated. The
  // matching requirement is that capture records actually CARRY the SOW
  // connection: survey-request-sow-link.js prefills field_2329 on the
  // view_3853 form (once the input is added to the form in Builder).
  // Legacy/unattributed records (blank field_2329) never appear in this
  // view and never arm — backfill field_2329 by hand to surface one.
  var PENDING_REQ_VIEW = 'view_4141';  // hidden SOW-connected requests grid on scene_1096 (added 2026-08-03)
  // Field map = the SOW_OPS_site survey request capture record. NOTE the
  // POC lives in the INPUT fields (what the view_3853 form writes) — the
  // REL_poc contact connection (field_1197) is typically BLANK on these
  // records, so read/edit the inputs, not the connection.
  var PENDING_REQ_FIELDS = {
    requested:      'field_1195',  // SYS_request date (read-only display)
    pocName:        'field_1191',  // INPUT_poc name (person field, editable)
    pocEmail:       'field_1192',  // INPUT_poc email (editable)
    pocPhone:       'field_1193',  // INPUT_phone (editable)
    pocAuthorized:  'field_1198',  // FLAG_poc authorized (Yes/No, editable)
    badgingFlag:    'field_1358',  // FLAG_badging/site access (Yes/No, editable)
    badgingDetails: 'field_1360',  // badging details text (editable)
    ppe:            'field_1361',  // FLAG_ppe (Yes/No, editable)
    notes:          'field_1194',  // "anything else" text (editable)
    status:         'field_2992'   // FLAG_status (PENDING/…, read-only; row pick)
  };
  // Request → SOW connection (usually BLANK — the capture form doesn't set
  // it). Read separately from the editor fields purely to scope rows when
  // it IS populated: an explicit sibling-SOW row must not arm THIS SOW.
  var PENDING_REQ_SOW_FIELD = 'field_2329';

  var NS         = '.scwOpsStepper';
  var BLOCK_CLS  = 'scw-ops-stepper';
  var STYLE_ID   = 'scw-ops-stepper-css';

  // Per-step ClickUp status radio configs. Each publish button only
  // surfaces the status that semantically matches its purpose, so Ops
  // can't accidentally flip "Final Bid Submitted" from the GFE button.
  // Make's scenario reads payload.clickupStatus and updates the matching
  // CU task field.
  var CLICKUP_STATUS_RADIO_GFE = {
    question:  'Update ClickUp Status?',
    noneLabel: 'No status change',
    options: [
      { value: 'gfe-submitted', label: 'GFE Submitted' }
    ]
  };
  var CLICKUP_STATUS_RADIO_FINAL = {
    question:  'Update ClickUp Status?',
    noneLabel: 'No status change',
    options: [
      { value: 'final-bid-submitted', label: 'Final Bid Submitted' }
    ]
  };
  // SOW-only / TBD Labor still surfaces both options — Ops may publish a
  // SOW skeleton mid-flow toward either end-state, so keep both reachable.
  var CLICKUP_STATUS_RADIO_BOTH = {
    question:  'Update ClickUp Status?',
    noneLabel: 'No status change',
    options: [
      { value: 'gfe-submitted',       label: 'GFE Submitted' },
      { value: 'final-bid-submitted', label: 'Final Bid Submitted' }
    ]
  };

  var STEPS = [
    {
      id: 'request-sow-review',
      label: 'Request SOW Review',
      tone: 'primary',
      // Always available — Ops can request a peer review of the SOW at
      // any point. Shares the Mark Ready webhook scenario; step.id is
      // included in the payload so Make routes to the review-request
      // branch instead of the mark-ready / publish-tbd branch.
      webhookKey: 'MAKE_OPS_MARK_READY_WEBHOOK',
      forceSubmission: 'sales',
      modal: {
        title:       'Request SOW Review',
        intro:       'Note for the reviewer — what should they look at?',
        placeholder: 'e.g. Please double-check the cabling assumptions on the MDF',
        submitLabel: 'Request Review'
      },
      includeFullPayload: true
    },
    {
      id: 'mark-ready',
      label: 'Mark Ready for Survey',
      tone: 'primary',
      // Keyed on field_2723 — the flag this step's webhook actually
      // flips server-side.
      //
      // ⚠️ Gate corrected 2026-08-02: field_2728 is NOT a change-request
      // count — it counts the PROJECT's SOWs with survey requested,
      // INCLUDING this one. An ARMED SOW (survey captured pre-validation:
      // field_2706 = Yes while 2723 = No) therefore reads 2728 > 0, and
      // the old hideWhen (2723=No ∧ 2728>0) hid Mark Ready on exactly the
      // SOW whose validation must FIRE the armed survey. Hide only the
      // true alt-bid handoff state: a SIBLING has the survey (2728 > 0
      // while THIS SOW's 2706 = No) — the Request Alternative Bid step
      // takes over there.
      hideWhen: {
        all: [
          { field: 'field_2723', value: 'No' },
          { field: 'field_2706', value: 'No' },
          { field: 'field_2728', gt: 0 }
        ]
      },
      // Once Ops has marked the SOW ready, render as completed (green
      // check, non-clickable) to mirror the sales build stepper.
      completed: { field: 'field_2723', value: 'Yes' },
      // Button label telegraphs the pending-survey consequence BEFORE
      // the modal opens. Falls back to step.label when nothing is pending.
      dynamicLabel: function () {
        return armedSurveyCount() > 0
          ? 'Mark Ready — Send Pending Survey Request'
          : null;
      },
      // Active (clickable) when Ops hasn't marked it ready, EXCEPT the
      // sibling-survey handoff (a SIBLING has the survey while this SOW's
      // 2706 = No — same condition as hideWhen). ⚠️ Must NOT gate on bare
      // field_2728 > 0: it counts the project's survey-requested SOWs
      // INCLUDING this one, so a pending SOW (2706 = Yes, 2723 = No)
      // always reads 2728 > 0 — the old bare gate locked Mark Ready on
      // exactly the SOW whose validation must send the pending survey.
      showWhen: {
        all: [
          { field: 'field_2723', value: 'No' },
          { not: { all: [ { field: 'field_2728', gt: 0 },
                          { field: 'field_2706', value: 'No' } ] } }
        ]
      },
      // Single webhook handles both "mark ready" and the draft publish
      // server-side. Payload includes full SOW context + publishAsTbd
      // (see buildPayload) so Make has everything it needs to also
      // produce the TBD-numbered draft published quote.
      webhookKey: 'MAKE_OPS_MARK_READY_WEBHOOK',
      // Now hits the shared publish scenario. That scenario routes the
      // post-publish notification off payload.submission; mark-ready has no
      // submission radio, so force 'sales' here — marking ready IS the
      // hand-off to Sales, so it always notifies them.
      forceSubmission: 'sales',
      modal: {
        title:       'Mark Ready for Survey',
        intro:       'Note to the sales team — what should they know?',
        placeholder: 'e.g. Proposal is internally consistent, ready to hand off',
        submitLabel: 'Mark Ready'
      },
      includeFullPayload: true
    },
    {
      id: 'request-alt-bid',
      label: 'Request Alternative Bid from Subcontractor',
      tone: 'amber',
      // Hide entirely in either of:
      //   - no change requests yet — nothing to alt-bid against
      //   - survey already requested (field_2706 = Yes) — at that point
      //     the bid record exists and Update Subcontractor Bid Request takes over
      hideWhen: {
        any: [
          { not: { field: 'field_2728', gt: 0 } },
          { field: 'field_2706', value: 'Yes' }
        ]
      },
      showWhen: {
        all: [
          { field: 'field_2706', value: 'No' },
          { field: 'field_2728', gt: 0 }
        ]
      },
      webhookKey: 'MAKE_OPS_REQUEST_ALT_BID_WEBHOOK',
      // Survey picker — Ops chooses which survey(s) the alt bid
      // request goes to before the notes prompt opens. Selected
      // survey ids land in the webhook payload as
      // selectedSurveyIds[].
      pickSurveys: true,
      modal: {
        title:       'Request Alternative Bid',
        intro:       'Note for the subcontractor (and a heads-up will also post back to Sales that an alternative bid was requested).',
        placeholder: 'e.g. Budget-friendly alternative — fewer cameras in the lot, cheaper NVR',
        submitLabel: 'Send Request'
      },
      includeFullPayload: true
    },
    {
      id: 'update-matching-bid',
      label: 'Update Subcontractor Bid Request',
      tone: 'amber',
      // Mirror image of request-alt-bid — only available once the survey
      // has actually been SENT. Under the always-pending capture flow
      // field_2706 flips at submit, so 2706 = Yes alone can mean ARMED
      // (no bid exists yet, field_2737 = 0) — require validation too.
      showWhen: {
        all: [
          { field: 'field_2706', value: 'Yes' },
          { field: 'field_2723', value: 'Yes' }
        ]
      },
      hideWhen: {
        any: [
          { field: 'field_2706', notValue: 'Yes' },
          { field: 'field_2723', notValue: 'Yes' }
        ]
      },
      webhookKey: 'MAKE_OPS_UPDATE_MATCHING_BID_WEBHOOK',
      pickSurveys: true,
      modal: {
        title:       'Update Subcontractor Bid Request',
        intro:       'Note for the subcontractor (Sales will also be notified that the matching bid was updated).',
        placeholder: 'e.g. Updated cabling assumptions per latest survey notes',
        submitLabel: 'Send Update'
      },
      includeFullPayload: true
    },
    {
      id: 'publish-final',
      label: 'Post and/or Publish Final',
      tone: 'success',
      // Gate disabled — always show Publish as Final. Was previously
      // gated on (field_2728 > 0) OR (field_2723 = 'Yes') so the button
      // only unlocked once a sub-bid had returned or Ops had marked the
      // SOW ready. Restore the showWhen block to re-enable the gate.
      webhookKey: 'MAKE_OPS_PUBLISH_FINAL_WEBHOOK',
      submission: {
        question:   'After publishing, do you want to also submit?',
        noneLabel:  'No — just publish',
        options: [
          { value: 'second-set', label: 'Submit to Second Set of Eyes (instead of Sales)' },
          { value: 'sales',      label: 'Also submit to Sales' }
        ]
      },
      clickupStatus: CLICKUP_STATUS_RADIO_FINAL,
      modal: {
        title:       'Post and/or Publish Final',
        intro:       'Publishing the final, fully-priced quote.',
        notePrompt:  'Do you want to include a message with your submission?',
        placeholder: 'e.g. Final bid validated, SCW-1041 total $12,325.99',
        submitLabel: 'Publish',
        primaryMode: 'publish-and-notify'
      },
      includeFullPayload: true
    },
    // ── De-prioritized publishes ──────────────────────────────
    // SOW-only and GFE publishes are kept at the bottom of the stepper
    // with a muted "secondary" tone — they're less frequent than the
    // Final publish and shouldn't compete with it for attention.
    {
      id: 'publish-sow-tbd',
      label: 'Publish as SOW only (TBD Labor)',
      tone: 'secondary',
      // Always available — SOW-only / TBD-labor publishing should be
      // reachable at any point in the workflow, including before Ops
      // has marked the SOW ready or any CRs have queued.
      webhookKey: 'MAKE_OPS_PUBLISH_SOW_TBD_WEBHOOK',
      // Submission options — surfaced as a radio group inside the notes
      // modal. Selected value rides on payload.submission so Make can
      // branch on it. SOW-TBD only offers the Sales submission; the
      // second-set-of-eyes path is GFE / Final only.
      submission: {
        question:   'After publishing, do you want to also submit?',
        noneLabel:  'No — just publish',
        options: [
          { value: 'sales', label: 'Also submit to Sales' }
        ]
      },
      // Optional ClickUp status update — second radio group rendered below
      // submission. Selected value rides on payload.clickupStatus so Make
      // can flip the project task without us caring which CU list/field.
      clickupStatus: CLICKUP_STATUS_RADIO_BOTH,
      modal: {
        title:       'Publish as SOW only (TBD Labor)',
        intro:       'Publishing the SOW with placeholder labor figures.',
        placeholder: 'e.g. SOW finalized, labor pending sub bids',
        submitLabel: 'Publish',
        primaryMode: 'publish-and-notify'
      },
      includeFullPayload: true
    },
    {
      id: 'publish-gfe',
      label: 'Publish Quote as GFE',
      tone: 'secondary',
      // Always available — GFEs are intentionally generatable at any
      // workflow stage so Sales can stamp something to send out before
      // SOW-ready / CR signals exist.
      webhookKey: 'MAKE_OPS_PUBLISH_GFE_WEBHOOK',
      submission: {
        question:   'After publishing, do you want to also submit?',
        noneLabel:  'No — just publish',
        options: [
          { value: 'sales',      label: 'Also submit to Sales' },
          { value: 'second-set', label: 'Submit to Second Set of Eyes (instead of Sales)' }
        ]
      },
      clickupStatus: CLICKUP_STATUS_RADIO_GFE,
      modal: {
        title:       'Publish Quote as GFE',
        intro:       'Publishing as a Good-Faith Estimate (labor included).',
        placeholder: 'e.g. GFE bundle for client review — final on bid validation',
        submitLabel: 'Publish',
        primaryMode: 'publish-and-notify'
      },
      includeFullPayload: true
    },
    // ── Change-order mode ─────────────────────────────────────
    // When the SOW on this preview page is a CHANGE ORDER (field_2952 =
    // "change order"), the base-scope actions above are all inapplicable —
    // the render loop swaps the whole step set for this single step (see
    // the coOnly filter in renderInto). "Issue" is the CO's publish verb
    // (docs/change-orders.md): ONE gesture creates the published proposal
    // (type=CO, with everything a publish carries — html/json/totals/
    // token), the esignatures contract + acceptance record, and flips CO
    // Status to Issued. Make owns all three writes; the payload is the
    // same full publish shape as publish-final so the scenario reuses the
    // existing publish plumbing.
    {
      // Publish a client-viewable CO PREVIEW without issuing: same full
      // publish payload as Issue (html/json/totals/token — Make creates
      // the published record, Type=CO, field_2658 Published) but NO
      // esignatures contract, NO acceptance record, NO status flip. Lets
      // the client review the web quote and deliberate BEFORE ops runs
      // Issue; the Issue scenario supersedes the preview record. The
      // published page branches on CO Status (field_2953) to show
      // preview copy + a "request the signature copy" CTA instead of the
      // issued e-sign banner (published-proposal-render.js + the public
      // token snippet).
      //
      // SAME WEBHOOK as Issue — the Make scenario branches on
      // payload.stepId ('publish-co-preview' stops after creating the
      // published record; 'issue-change-order' continues into contract +
      // acceptance + status flip). Same pattern as request-alt-bid /
      // update-matching-bid sharing MAKE_OPS_REQUEST_ALT_BID_WEBHOOK.
      // ⚠️ The scenario MUST have that stepId router before this button
      // is used — without it a preview click runs the full Issue flow.
      id: 'publish-co-preview',
      label: 'Publish CO Preview — client-viewable, no signature request',
      tone: 'secondary',
      coOnly: true,
      webhookKey: 'MAKE_CO_ISSUE_WEBHOOK',
      modal: {
        title:       'Publish CO Preview',
        intro:       'Publishes a client-viewable preview of this change ' +
                     'order (web quote + tokenized link). Nothing goes out ' +
                     'for signature and the CO status does not change — ' +
                     'run Issue when the client is ready to sign.',
        placeholder: 'e.g. preview for client review ahead of formal issue',
        submitLabel: 'Publish Preview'
      },
      includeFullPayload: true
    },
    {
      // APPROVE WITHOUT CLIENT SIGNATURE (2026-10-01) — the billable twin of
      // the CO page's "Authorize as not billable": the client has already
      // approved the change (email / verbal / PO / contract allows), so the
      // CO is published, INVOICED and applied WITHOUT an e-signature round
      // trip. Same webhook + full publish payload as Issue; the scenario
      // branches on stepId. Make: Proposal (Type CO, published + token) →
      // Acceptance (Type CO, accepted, agreement signed = NO, method =
      // client approval, FLAG_approved without signature field_3309 = Yes,
      // reason stamped on the Acceptance) → CO Status "Accepted" (skips
      // Issued) → the signed scenario's downstream (Xero invoice, 13.06b
      // true-up, sub + ClickUp). The reason is the ONLY
      // input — it is the audit record of who approved and how, so the
      // modal requires it. Amber tone: SCW bills on its own paper here.
      // ⚠ Gated by CO_APPROVE_WITHOUT_SIGNATURE_READY — without the route,
      // the Issue scenario would send a contract on this payload.
      id: 'approve-without-signature',
      label: 'Approve without client signature',
      tone: 'warning',
      coOnly: true,
      webhookKey: 'MAKE_CO_ISSUE_WEBHOOK',
      readyKey: 'CO_APPROVE_WITHOUT_SIGNATURE_READY',
      // The client contact who approved (2026-12-09, SW2188CO): it becomes the
      // acceptance's contact (field_1089), which 11.06 needs to build an equipment
      // order. Same contacts grid as Issue; no email needed (nothing is e-signed).
      recipient: {
        view:     'view_4124',
        question: 'Client contact who approved',
        required: true,
        requireEmail: false,
        prefillReason: true,
        fields:   { name: 'field_198', phone: 'field_195', email: 'field_196' }
      },
      // "Create an equipment order?" — lines counted off the CO's scope grid.
      equipmentOrder: { linesView: 'view_4140' },
      modal: {
        title:       'Approve without client signature',
        intro:       'Publishes the change order, invoices the client and ' +
                     'applies the changes — with NO e-signature request. ' +
                     'Use only when the client has already approved the change.',
        notesLabel:  'Reason — who approved, and how',
        notesRequired: true,
        placeholder: 'e.g. Jane Doe approved by email 9/30 — PO-48211 attached',
        submitLabel: 'Approve & Bill'
      },
      includeFullPayload: true
    },
    {
      id: 'issue-change-order',
      label: 'Issue Change Order — send to client for signature',
      tone: 'success',
      coOnly: true,
      webhookKey: 'MAKE_CO_ISSUE_WEBHOOK',
      // Recipient picker — WHO the CO goes to for signature. Options come
      // from view_4124 (contacts grid added to the preview page). Choosing
      // a contact reveals editable Name / Email / Phone inputs; the final
      // values ride on payload.recipient = { id, name, label, email, phone }
      // and any edits are PUT back to the contact record via view_4124
      // (inline edit must stay enabled on that view). Required: Issue is
      // blocked until a contact with an email is picked.
      recipient: {
        view:     'view_4124',
        question: 'Who should this change order go to for signature?',
        required: true,
        fields:   { name: 'field_198', phone: 'field_195', email: 'field_196' }
      },
      modal: {
        title:       'Issue Change Order',
        intro:       'Publishes the change-order document, creates the ' +
                     'e-signature contract, and sends it to the chosen ' +
                     'contact. Line items lock once issued.',
        // Optional client PO # — rides on payload.poNumber for Make to
        // stamp on the CO / invoice reference. Never blocks Issue.
        po: {
          label:       'Client PO # (optional)',
          placeholder: 'e.g. PO-48211 — referenced on the CO and invoice'
        },
        placeholder: 'e.g. CO-1410: 2 cameras added at dock, 1 removed at cash register',
        submitLabel: 'Issue Change Order'
      },
      includeFullPayload: true
    }
  ];

  // SOW Type (field_2952): "change order" flips the stepper into CO mode —
  // only coOnly steps render. Fails open: when the field isn't projected
  // onto view_3861 (readField → ''), the page behaves as base scope, so
  // nothing changes for existing SOWs. ⚠️ field_2952 must be ADDED to
  // view_3861 in Builder for CO mode to activate.
  function isChangeOrder() {
    return conditionMet({ field: 'field_2952', value: 'change order' });
  }

  // ── Icons ────────────────────────────────────────────────
  // Ops stepper icons. These intentionally diverge from
  // workflow-stepper.js's CIRCLE / CHECK shapes — workflow-stepper
  // represents a sequential build checklist where each step gets ticked
  // off in order. The Ops stepper is six discrete actions Ops can fire
  // independently and sometimes repeatedly (re-publish a quote in a
  // different format, update a matching bid, etc.), so a "step you
  // haven't finished yet" affordance reads wrong here.
  //
  //   ZAP_SVG    — available action (lightning-bolt: "fire this")
  //   CHECK_CIRCLE_SVG — only used by mark-ready, which IS a one-time
  //                      gate (field_2723 flips Yes once and stays)
  //   LOCK_SVG   — locked / unavailable
  //   SPINNER_SVG — webhook in flight
  var ZAP_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" ' +
    'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
  var CHECK_CIRCLE_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" ' +
    'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>' +
    '<polyline points="22 4 12 14.01 9 11.01"/></svg>';
  var LOCK_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" ' +
    'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>' +
    '<path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
  var SPINNER_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" ' +
    'fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" ' +
    'stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';

  // ── Styles (injected once) ───────────────────────────────
  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css =
      /* Hide the pending survey-request source grid — data source for the
         Mark Ready modal's request editor only (model + inline-edit PUT
         both work with the view display:none'd). */
      (PENDING_REQ_VIEW ? '#' + PENDING_REQ_VIEW + ' { display: none !important; }' : '') +

      /* Container — sits flush inside the rich-text host (view_3345). */
      '.' + BLOCK_CLS + ' {' +
      '  display: flex; flex-direction: column; gap: 0;' +
      '  margin: 8px 0;' +
      '}' +
      '.' + BLOCK_CLS + '__title {' +
      '  font-size: 12px; font-weight: 700; letter-spacing: 0.04em;' +
      '  text-transform: uppercase; color: #6b7280;' +
      '  margin-bottom: 6px;' +
      '}' +

      /* ── Action step row (mirrors workflow-stepper.js) ──
         These rules also live in workflow-stepper.js, but that file only
         injects them on the sales build page (view_3827 scope). The Ops
         proposal page doesn't have view_3827, so we re-declare the same
         rules here so the buttons render identically. */
      '.scw-step-action {' +
      '  position: relative; display: flex; align-items: center;' +
      '  width: 100%; min-height: 44px;' +
      '  padding: 14px 16px 14px 22px;' +
      '  background: #fff; cursor: pointer; user-select: none;' +
      '  box-sizing: border-box; transition: background 180ms ease;' +
      '  border: 1px solid #e5e7eb; border-radius: 14px;' +
      '  margin-bottom: 8px; text-decoration: none !important; color: inherit;' +
      '}' +
      '.scw-step-action::before {' +
      '  content: ""; position: absolute; left: 0; top: 0; bottom: 0;' +
      '  width: 6px; background: var(--scw-step-accent, #295f91);' +
      '  border-radius: 14px 0 0 14px;' +
      '}' +
      '.scw-step-action:hover { background: rgba(41,95,145,0.06); }' +
      '.scw-step-action .scw-step-icon {' +
      '  flex: 0 0 auto; display: inline-flex; align-items: center;' +
      '  justify-content: center; width: 28px; margin-right: 6px;' +
      '  color: var(--scw-step-accent, #295f91); opacity: .75;' +
      '}' +
      '.scw-step-action .scw-step-title {' +
      '  flex: 1 1 auto; font-size: 14px; font-weight: 600;' +
      '  color: #1e293b; white-space: nowrap; overflow: hidden;' +
      '  text-overflow: ellipsis; text-decoration: none !important;' +
      '}' +
      '.scw-step-action.is-disabled {' +
      '  opacity: 0.45; pointer-events: none; cursor: default;' +
      '}' +
      '.scw-step-action.is-disabled .scw-step-icon { color: #94a3b8; opacity: 1; }' +
      /* Completed: green accent + check icon. When locked-by-completion
         (is-completed + is-disabled) keep full opacity — the step should
         read as "done", not as faded-out. */
      '.scw-step-action.is-completed {' +
      '  --scw-step-accent: #16a34a;' +
      '}' +
      '.scw-step-action.is-completed .scw-step-icon { color: #16a34a; opacity: 1; }' +
      '.scw-step-action.is-completed.is-disabled {' +
      '  opacity: 1; cursor: default; pointer-events: none;' +
      '}' +
      /* Secondary tone — used for less-frequent publishes (SOW-only,
         GFE). Muted slate accent + smaller title so they read as
         secondary actions next to the primary Final publish above. */
      '.scw-step-tone-secondary {' +
      '  --scw-step-accent: #94a3b8;' +
      '  background: #f8fafc;' +
      '  border-color: #e2e8f0;' +
      '}' +
      '.scw-step-tone-secondary:hover {' +
      '  background: rgba(148,163,184,0.10);' +
      '}' +
      '.scw-step-tone-secondary .scw-step-title {' +
      '  font-size: 13px; font-weight: 500; color: #475569;' +
      '}' +
      '.scw-step-tone-secondary .scw-step-icon { color: #94a3b8; opacity: 1; }' +
      /* Warning tone — actions where SCW takes on risk on its own paper
         (approve + bill without a client signature). Amber accent. */
      '.scw-step-tone-warning {' +
      '  --scw-step-accent: #d97706;' +
      '  background: #fffbeb;' +
      '  border-color: #fde68a;' +
      '}' +
      '.scw-step-tone-warning:hover { background: #fef3c7; }' +
      '.scw-step-tone-warning .scw-step-title { color: #92400e; }' +
      '.scw-step-tone-warning .scw-step-icon { color: #d97706; opacity: 1; }' +
      '.scw-step-action.is-completed.is-disabled .scw-step-icon {' +
      '  color: #16a34a; opacity: 1;' +
      '}' +
      '.scw-step-action.is-loading {' +
      '  pointer-events: none; opacity: 0.75; cursor: wait;' +
      '}' +
      '.scw-step-action.is-loading .scw-step-icon svg {' +
      '  animation: scw-step-spin 0.8s linear infinite;' +
      '}' +
      '@keyframes scw-step-spin { to { transform: rotate(360deg); } }' +

      /* Modal — mirrors workflow-stepper's notes-prompt modal. */
      '.scw-ops-modal-overlay {' +
      '  position: fixed; inset: 0; z-index: 10000;' +
      '  display: flex; align-items: center; justify-content: center;' +
      '  background: rgba(15,23,42,0.55);' +
      '}' +
      '.scw-ops-modal {' +
      '  width: 480px; max-width: 92vw; background: #fff;' +
      '  border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,0.3);' +
      '  padding: 20px 22px 16px;' +
      '  font-family: inherit; color: #111827;' +
      /* Short screens: cap to the viewport and scroll INSIDE the card.
         Without this the flex-centered card clips off both ends (the
         Mark Ready + pending-survey editor variant especially) with no
         way to reach the top fields or the action buttons. */
      '  max-height: 90vh; overflow-y: auto; -webkit-overflow-scrolling: touch;' +
      '}' +
      '.scw-ops-modal-hdr {' +
      '  font-size: 16px; font-weight: 700; margin-bottom: 4px;' +
      '}' +
      '.scw-ops-modal-intro {' +
      '  font-size: 13px; color: #4b5563; margin-bottom: 12px;' +
      '}' +
      /* Optional prompt above the note textarea — used on submission-
         gated modals (e.g. "Do you want to include a message with your
         submission?"). Smaller than the intro and tucked tight against
         the textarea. */
      '.scw-ops-modal-note-prompt {' +
      '  font-size: 12.5px; font-weight: 600; color: #1f2937;' +
      '  margin-top: 12px; margin-bottom: 4px;' +
      '}' +
      '.scw-ops-modal-textarea {' +
      '  width: 100%; box-sizing: border-box; min-height: 110px;' +
      '  padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 6px;' +
      '  font-family: inherit; font-size: 13px; resize: vertical;' +
      '}' +
      '.scw-ops-modal-error {' +
      '  margin-top: 8px; color: #b91c1c; font-size: 12px;' +
      '}' +
      /* Context banner (Mark Ready): validate-only vs validate-and-send.
         Amber = warning convention (never red — red is for errors). */
      '.scw-ops-modal-banner {' +
      '  font-size: 12.5px; font-weight: 600; line-height: 1.45;' +
      '  padding: 9px 11px; border-radius: 8px; margin-bottom: 12px;' +
      '}' +
      '.scw-ops-modal-banner--info {' +
      '  background: #eef2f6; color: #334155; border: 1px solid #dbe3ea;' +
      '}' +
      '.scw-ops-modal-banner--warn {' +
      '  background: rgba(245,158,11,0.10); color: #b45309;' +
      '  border: 1px solid rgba(245,158,11,0.35);' +
      '}' +
      /* Optional single-line extra input (client PO # on Issue) */
      '.scw-ops-modal-po { margin-top: 12px; }' +
      '.scw-ops-modal-po__lbl {' +
      '  display: block; font-size: 12.5px; font-weight: 600; color: #1f2937;' +
      '}' +
      '.scw-ops-modal-po__input {' +
      '  width: 100%; box-sizing: border-box; display: block; margin-top: 4px;' +
      '  padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 6px;' +
      '  font-family: inherit; font-size: 13px; background: #fff; color: #1f2937;' +
      '}' +
      /* Recipient single-select (issue-change-order) */
      '.scw-ops-modal-recipient {' +
      '  width: 100%; box-sizing: border-box; margin-top: 6px;' +
      '  padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 6px;' +
      '  font-family: inherit; font-size: 13px; background: #fff; color: #1f2937;' +
      '}' +
      /* Editable Name / Email / Phone for the chosen recipient */
      '.scw-ops-modal-rcp-fields { display: none; margin-top: 8px; }' +
      '.scw-ops-modal-rcp-row {' +
      '  display: flex; align-items: center; gap: 8px; margin-top: 6px;' +
      '}' +
      '.scw-ops-modal-rcp-row label {' +
      '  flex: 0 0 46px; font-size: 11px; font-weight: 700; color: #6b7280;' +
      '  text-transform: uppercase; letter-spacing: .03em;' +
      '}' +
      '.scw-ops-modal-rcp-row input {' +
      '  flex: 1; min-width: 0; box-sizing: border-box; padding: 7px 9px;' +
      '  border: 1px solid #d1d5db; border-radius: 6px;' +
      '  font-family: inherit; font-size: 13px; background: #fff; color: #1f2937;' +
      '}' +
      /* Recipient phone that can't go on a signature request (amber = warning) */
      '.scw-ops-modal-rcp-row input.is-invalid {' +
      '  border-color: #f59e0b; box-shadow: 0 0 0 2px rgba(245,158,11,0.18);' +
      '}' +
      '.scw-ops-modal-rcp-warn {' +
      '  margin: 6px 0 0 54px; padding: 7px 9px; border-radius: 6px;' +
      '  font-size: 12px; line-height: 1.45; color: #b45309;' +
      '  background: rgba(245,158,11,0.10); border: 1px solid rgba(245,158,11,0.35);' +
      '}' +
      '.scw-ops-modal-rcp-fix {' +
      '  display: inline-block; margin: 6px 0 0; padding: 4px 10px; cursor: pointer;' +
      '  font-family: inherit; font-size: 12px; font-weight: 600; line-height: 1.3;' +
      '  color: #92400e; background: #fff;' +
      '  border: 1px solid rgba(180,83,9,0.45); border-radius: 6px;' +
      '}' +
      '.scw-ops-modal-rcp-fix:hover { background: #fffbeb; }' +
      /* Pending survey-request editor (Mark Ready) */
      '.scw-ops-modal-req-ro { font-size: 12px; color: #475569; margin-top: 6px; }' +
      '.scw-ops-modal-req-row {' +
      '  display: flex; align-items: flex-start; gap: 8px; margin-top: 6px;' +
      '}' +
      '.scw-ops-modal-req-row label {' +
      '  flex: 0 0 128px; font-size: 11px; font-weight: 700; color: #6b7280;' +
      '  text-transform: uppercase; letter-spacing: .03em; padding-top: 8px;' +
      '}' +
      '.scw-ops-modal-req-row select, .scw-ops-modal-req-row textarea,' +
      ' .scw-ops-modal-req-row input {' +
      '  flex: 1; min-width: 0; box-sizing: border-box; padding: 7px 9px;' +
      '  border: 1px solid #d1d5db; border-radius: 6px;' +
      '  font-family: inherit; font-size: 13px; background: #fff; color: #1f2937;' +
      '}' +
      '.scw-ops-modal-req-row textarea { min-height: 44px; resize: vertical; }' +
      '.scw-ops-modal-rcp-hint {' +
      '  font-size: 11px; color: #6b7280; margin-top: 6px;' +
      '}' +

      // Submission options (radio group rendered between the textarea
      // and the action buttons for Publish steps).
      '.scw-ops-modal-submission {' +
      '  margin-top: 12px;' +
      '  padding: 10px 12px;' +
      '  background: #f9fafb;' +
      '  border: 1px solid #e5e7eb;' +
      '  border-radius: 6px;' +
      '}' +
      '.scw-ops-modal-submission__q {' +
      '  font-size: 12px; font-weight: 700; color: #374151;' +
      '  letter-spacing: 0.02em;' +
      '  margin-bottom: 8px;' +
      '}' +
      '.scw-ops-modal-submission__opt {' +
      '  display: flex; align-items: center; gap: 8px;' +
      '  padding: 5px 6px; border-radius: 4px;' +
      '  cursor: pointer; font-size: 13px; color: #1f2937;' +
      '}' +
      '.scw-ops-modal-submission__opt:hover { background: #eef2f6; }' +
      '.scw-ops-modal-submission__opt input[type="radio"] {' +
      '  flex-shrink: 0; cursor: pointer; margin: 0;' +
      '}' +

      '.scw-ops-modal-actions {' +
      '  display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px;' +
      '}' +
      '.scw-ops-modal-cancel, .scw-ops-modal-secondary, .scw-ops-modal-submit {' +
      '  padding: 7px 14px; border-radius: 5px; font-size: 13px;' +
      '  font-weight: 600; cursor: pointer; border: 1px solid transparent;' +
      '}' +
      '.scw-ops-modal-cancel {' +
      '  background: #fff; color: #374151; border-color: #d1d5db;' +
      '}' +
      '.scw-ops-modal-cancel:hover { background: #f3f4f6; }' +
      '.scw-ops-modal-secondary {' +
      '  background: #fff; color: #1f2937; border-color: #cbd5e1;' +
      '}' +
      '.scw-ops-modal-secondary:hover { background: #f3f4f6; }' +
      '.scw-ops-modal-secondary[disabled] { opacity: 0.6; cursor: wait; }' +
      '.scw-ops-modal-submit {' +
      '  background: #2563eb; color: #fff; border-color: #1d4ed8;' +
      '}' +
      '.scw-ops-modal-submit:hover { background: #1d4ed8; }' +
      '.scw-ops-modal-submit[disabled] {' +
      '  opacity: 0.6; cursor: wait;' +
      '}' +
      // Survey-picker list (Request Alt Bid step).
      '.scw-ops-modal-list {' +
      '  list-style: none; margin: 0 0 6px; padding: 6px 0;' +
      '  max-height: 340px; overflow-y: auto;' +
      '  border-top: 1px solid #e5e7eb; border-bottom: 1px solid #e5e7eb;' +
      '}' +
      '.scw-ops-modal-list li { padding: 0; }' +
      '.scw-ops-modal-list label {' +
      '  display: flex; align-items: center; gap: 8px;' +
      '  padding: 7px 4px; cursor: pointer;' +
      '  font-size: 13px; color: #1f2937;' +
      '  border-radius: 4px;' +
      '}' +
      '.scw-ops-modal-list label:hover { background: #f3f4f6; }' +
      '.scw-ops-modal-list input[type="checkbox"] { flex-shrink: 0; cursor: pointer; }' +
      '.scw-ops-modal-list .scw-ops-modal-list-all {' +
      '  font-weight: 700; color: #111827; border-bottom: 1px solid #e5e7eb;' +
      '  margin-bottom: 4px; padding-bottom: 8px;' +
      '}' +
      '.scw-ops-modal-list-empty {' +
      '  padding: 16px; text-align: center; color: #6b7280; font-size: 13px;' +
      '}' +

      /* ── Sub-bid review panel (internal — sits in the role-gated host) ── */
      '.scw-ops-subbid {' +
      '  margin: 4px 0 12px; border: 1px solid #e2e8f0; border-radius: 12px;' +
      '  background: #fff; overflow: hidden; font-size: 13px; color: #1e293b;' +
      '}' +
      '.scw-ops-subbid__bar {' +
      '  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;' +
      '  padding: 9px 12px; background: #0f172a; color: #fff;' +
      '}' +
      '.scw-ops-subbid__t { font-weight: 700; font-size: 12px; letter-spacing: .03em; }' +
      '.scw-ops-subbid__basis { color: #93c5fd; font-size: 12px; }' +
      '.scw-ops-subbid__spacer { flex: 1 1 auto; }' +
      '.scw-ops-subbid__ready {' +
      '  font-size: 11px; font-weight: 700; padding: 2px 9px; border-radius: 999px;' +
      '}' +
      '.scw-ops-subbid__ready--ok { background: #052e1b; color: #6ee7b7; }' +
      '.scw-ops-subbid__ready--warn { background: #3b1d05; color: #fbbf24; }' +
      '.scw-ops-subbid__block {' +
      '  display: flex; gap: 8px; align-items: flex-start; margin: 0;' +
      '  padding: 10px 12px; background: #fff1f2; color: #be123c;' +
      '  border-bottom: 1px solid #fecdd3; font-weight: 600; font-size: 12.5px;' +
      '}' +
      '.scw-ops-subbid__ok {' +
      '  padding: 10px 12px; background: #f0fdf4; color: #047857;' +
      '  border-bottom: 1px solid #bbf7d0; font-weight: 600; font-size: 12.5px;' +
      '}' +
      '.scw-ops-subbid__tally {' +
      '  display: flex; gap: 6px; flex-wrap: wrap; padding: 10px 12px;' +
      '  border-bottom: 1px solid #f1f5f9;' +
      '}' +
      '.scw-ops-subbid__stat {' +
      '  font-size: 11px; padding: 3px 8px; border-radius: 999px;' +
      '  background: #f1f5f9; color: #334155; font-weight: 600;' +
      '}' +
      '.scw-ops-subbid__stat b { font-weight: 800; }' +
      '.scw-ops-subbid__delta { margin-left: auto; font-weight: 800; }' +
      '.scw-ops-subbid__delta.pos { color: #be123c; }' +
      '.scw-ops-subbid__delta.neg { color: #047857; }' +
      '.scw-ops-subbid__ex { list-style: none; margin: 0; padding: 4px 0; }' +
      '.scw-ops-subbid__ex li {' +
      '  display: flex; align-items: baseline; gap: 8px;' +
      '  padding: 5px 12px; border-bottom: 1px solid #f8fafc; font-size: 12.5px;' +
      '}' +
      '.scw-ops-subbid__badge {' +
      '  flex: 0 0 auto; display: inline-block; padding: 1px 7px; border-radius: 999px;' +
      '  font-size: 10px; font-weight: 700; color: #fff;' +
      '}' +
      '.scw-ops-subbid__exlabel { flex: 1 1 auto; color: #0f172a; }' +
      '.scw-ops-subbid__exfields { color: #4f46e5; font-size: 11px; }' +
      '.scw-ops-subbid__exnum { flex: 0 0 auto; font-variant-numeric: tabular-nums; color: #475569; }' +
      '.scw-ops-subbid__note {' +
      '  padding: 9px 12px; background: #fafbfc; border-top: 1px solid #f1f5f9;' +
      '  font-size: 12.5px; color: #334155;' +
      '}' +
      '.scw-ops-subbid__note b { color: #0f172a; }' +
      '.scw-ops-subbid__empty { padding: 12px; color: #94a3b8; font-size: 12.5px; }' +
      '.scw-ops-subbid__recheck { margin-left: 8px; padding: 2px 9px; border-radius: 6px; border: 1px solid #fde68a;' +
      '  background: #fff; color: #92400e; font: 600 11px/1.3 system-ui, sans-serif; cursor: pointer; vertical-align: middle; }' +
      '.scw-ops-subbid__recheck[disabled] { opacity: .6; cursor: default; }';

    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = css;
    document.head.appendChild(s);
  }

  // ── Helpers ──────────────────────────────────────────────
  function getSourceModel() {
    try {
      var v = Knack.views && Knack.views[SOURCE_VIEW];
      return (v && v.model && v.model.attributes) || null;
    } catch (e) { return null; }
  }

  function getSourceRecordId() {
    var attrs = getSourceModel();
    return (attrs && attrs.id) || '';
  }

  // Read from the source-view DOM (matches workflow-stepper.js's pattern).
  // The Details view renders each field as `.kn-detail.field_XXXX` with
  // the value inside `.kn-detail-body`. The Knack model isn't always
  // populated when the view first renders, but the DOM always is.
  function readField(fieldKey) {
    var view = document.getElementById(SOURCE_VIEW);
    if (!view) return '';
    var cell = view.querySelector('.kn-detail.' + fieldKey + ' .kn-detail-body');
    if (cell) return (cell.textContent || '').replace(/ /g, ' ').trim();
    return '';
  }

  /** Is a field actually projected onto the source view? Used to "fail open"
   *  — a gate keyed on a field that isn't on view_3861 stays inactive rather
   *  than locking the action until the field is added to the view. */
  function fieldPresent(fieldKey) {
    var view = document.getElementById(SOURCE_VIEW);
    return !!(view && view.querySelector('.kn-detail.' + fieldKey));
  }

  /** Count of armed survey requests on this SOW.
   *  Source order:
   *    1. The Builder rollup (ARMED_REQ_COUNT_FIELD) once it exists on
   *       view_3861.
   *    2. PENDING capture rows in PENDING_REQ_VIEW — the same signal the
   *       sales page derives its "Pending" cards from (survey-request-
   *       cards.js: "real status field wins"). The rows are the truth
   *       under the always-pending redesign: the field_2706 flip moved
   *       behind Make's promote (docs/project-stage-workflow.md), so a
   *       pre-validation submit no longer flips it at all (observed live
   *       2026-09-01 — capture row FLAG_status = PENDING while 2706
   *       still read No, so the sales page showed the pending request
   *       and this stepper said "validation only"). Only rows EXPLICITLY
   *       attributed to this SOW (field_2329 match) count — sibling and
   *       unattributed rows never arm this SOW's Mark Ready.
   *    3. Flag fallback (view empty / not yet showing rows): under the
   *       pre-redesign record rule field_2706 flipped at submit
   *       (confirmed 2026-08-02), so 2706 = Yes while 2723 = No means
   *       captured but not sent — armed. Kept for records that predate
   *       the redesign. Can't count multiples; reports 1. */
  function armedSurveyCount() {
    if (ARMED_REQ_COUNT_FIELD && fieldPresent(ARMED_REQ_COUNT_FIELD)) {
      var n = parseFloat(readField(ARMED_REQ_COUNT_FIELD));
      return (isFinite(n) && n > 0) ? n : 0;
    }
    var rows = eligibleRequestRows();
    var sowId = getSourceRecordId();
    var pending = 0, unattributed = 0;
    for (var i = 0; i < rows.length; i++) {
      if (!rowIsPending(rows[i])) continue;
      // Arm ONLY on explicit this-SOW attribution. An unattributed row
      // (blank field_2329) must not arm: were the view ever sourced wider
      // than the SOW connection, it could belong to a sibling SOW, and
      // arming here would release that survey against a SOW that was
      // never validated. (In the SOW-connected view such rows can't
      // appear at all — this guard is defense in depth.)
      if (sowId && rows[i].sowId === sowId) pending++;
      else if (!rows[i].sowId) unattributed++;
    }
    if (pending > 0) return pending;
    if (unattributed > 0) {
      console.warn('[scw-ops-stepper] ' + unattributed + ' PENDING survey ' +
        'request(s) visible in ' + PENDING_REQ_VIEW + ' with NO SOW ' +
        'connection (field_2329 blank) — not arming Mark Ready. Backfill ' +
        'the request’s REL_scope of work to attribute it.');
    }
    // The flag fallback arms ONLY when the requests grid is not on the
    // page at all. With the grid there and no PENDING row linked to this
    // SOW there is nothing to send: field_2706 = Yes is written by the
    // send itself (04.04 module 347), so 2706 = Yes / 2723 = No with an
    // empty grid means the survey already went out (SW2083, 2026-11-04:
    // SR438 on the project, the grid empty, the send posted with
    // surveyRequestId '' and 04.04 stopped at its first module).
    if (requestGridOnPage()) return 0;
    if (conditionMet({ field: 'field_2706', value: 'Yes' }) &&
        conditionMet({ field: 'field_2723', value: 'No' })) {
      return 1;
    }
    return 0;
  }

  function requestGridOnPage() {
    return !!(PENDING_REQ_VIEW && document.getElementById(PENDING_REQ_VIEW));
  }

  // Surveys already on the project (view_3897, SITE SURVEY_requests): the
  // REQ_ID cell of each row, "SR438". [] when the grid is not on the page.
  var PROJECT_SURVEYS_VIEW = 'view_3897';
  function projectSurveyIds() {
    var el = document.getElementById(PROJECT_SURVEYS_VIEW);
    if (!el) return [];
    var out = [];
    var rows = el.querySelectorAll('tbody tr[id]');
    for (var i = 0; i < rows.length; i++) {
      if (!/^[a-f0-9]{24}$/i.test(rows[i].id || '')) continue;
      var td = rows[i].querySelector('td.field_2345');
      var t = td ? (td.textContent || '').replace(/\s+/g, ' ').trim() : '';
      var m = t.match(/SR\s*-?\s*\d+/i);
      out.push(m ? m[0].replace(/[\s-]/g, '').toUpperCase() : (t.replace(/^[-\s]+/, '') || rows[i].id));
    }
    return out;
  }

  /** { id, label } options for the branch / tech-group picker.
   *  Primary source: window.SCW.techGroupOptions — populated by the
   *  Builder catalog snippet (knack-snippets/tech-group-options.snippet.js,
   *  same pattern as dropPrefixOptions; a standalone all-records grid
   *  wasn't addable on scene_1096). Secondary: BRANCH_PICKER_VIEW's model
   *  with a DOM-scrape fallback, kept for a future hidden-view migration
   *  (Known Issue #17). Empty when neither source exists — fail open. */
  function readBranchOptions() {
    var out = [];
    // Snippet-provided catalog global.
    try {
      var cat = window.SCW && SCW.techGroupOptions;
      if (cat && cat.length) {
        for (var c = 0; c < cat.length; c++) {
          if (!cat[c] || !cat[c].id) continue;
          out.push({ id: String(cat[c].id),
                     label: String(cat[c].label || cat[c].identifier || cat[c].id) });
        }
        if (out.length) return out;
      }
    } catch (e) { /* fall through to view source */ }
    if (!BRANCH_PICKER_VIEW) return out;
    try {
      var v = Knack.views && Knack.views[BRANCH_PICKER_VIEW];
      var models = (v && v.model && v.model.data && v.model.data.models) || [];
      for (var i = 0; i < models.length; i++) {
        var attrs = models[i].attributes || models[i];
        if (!attrs || !attrs.id) continue;
        var label = BRANCH_LABEL_FIELD ? readDisplayValue(attrs, BRANCH_LABEL_FIELD) : '';
        out.push({ id: attrs.id, label: label || attrs.id });
      }
    } catch (e) { /* fall through to DOM */ }
    if (!out.length) {
      var viewEl = document.getElementById(BRANCH_PICKER_VIEW);
      var rows = viewEl ? viewEl.querySelectorAll('tbody tr[id]') : [];
      for (var r = 0; r < rows.length; r++) {
        if (!/^[a-f0-9]{24}$/i.test(rows[r].id || '')) continue;
        var td = BRANCH_LABEL_FIELD ? rows[r].querySelector('td.' + BRANCH_LABEL_FIELD) : null;
        var txt = td ? (td.textContent || '').replace(/\s+/g, ' ').trim() : '';
        out.push({ id: rows[r].id, label: txt || rows[r].id });
      }
    }
    return out;
  }

  /** All survey-request capture rows from PENDING_REQ_VIEW (model first,
   *  DOM-scrape fallback) — each { id, values, nameRaw, sowId } with
   *  plain-text display values per PENDING_REQ_FIELDS logical name and
   *  sowId = the request's field_2329 connection id ('' when blank, the
   *  usual case). [] when the view is unconfigured / has no rows. */
  function readPendingRequestRows() {
    if (!PENDING_REQ_VIEW) return [];
    var F = PENDING_REQ_FIELDS;
    function fromModel() {
      var v = Knack.views && Knack.views[PENDING_REQ_VIEW];
      var models = (v && v.model && v.model.data && v.model.data.models) || [];
      var out = [];
      for (var i = 0; i < models.length; i++) {
        var a = models[i].attributes || models[i];
        if (!a || !a.id) continue;
        var values = {};
        for (var k in F) values[k] = readDisplayValue(a, F[k]);
        // Raw person-name shape ({first,last,…}) — the write-back must
        // match it (same contract as the recipient picker).
        var nameRaw = a[F.pocName + '_raw'];
        var sowRaw = a[PENDING_REQ_SOW_FIELD + '_raw'];
        var sowId = '';
        if (Array.isArray(sowRaw) && sowRaw[0] && sowRaw[0].id) sowId = sowRaw[0].id;
        else if (sowRaw && typeof sowRaw === 'object' && sowRaw.id) sowId = sowRaw.id;
        out.push({
          id: a.id, values: values, sowId: String(sowId || ''),
          nameRaw: (nameRaw && typeof nameRaw === 'object') ? nameRaw : null
        });
      }
      return out;
    }
    function fromDom() {
      var out = [];
      var viewEl = document.getElementById(PENDING_REQ_VIEW);
      var rows = viewEl ? viewEl.querySelectorAll('tbody tr[id]') : [];
      for (var r = 0; r < rows.length; r++) {
        if (!/^[a-f0-9]{24}$/i.test(rows[r].id || '')) continue;
        var values = {};
        for (var k in F) {
          var td = rows[r].querySelector('td.' + F[k]);
          values[k] = td
            ? (td.textContent || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim()
            : '';
        }
        var sowSpan = rows[r].querySelector(
          'td.' + PENDING_REQ_SOW_FIELD + ' span[data-kn="connection-value"]');
        var sowCls = sowSpan ? String(sowSpan.className || '').trim() : '';
        out.push({
          id: rows[r].id, values: values, nameRaw: null,
          sowId: /^[0-9a-f]{24}$/i.test(sowCls) ? sowCls : ''
        });
      }
      return out;
    }
    var list;
    try { list = fromModel(); } catch (e) { list = []; }
    if (!list.length) { try { list = fromDom(); } catch (e2) { list = []; } }
    return list;
  }

  // Rows that can belong to THIS SOW: unattributed (blank field_2329 —
  // the capture form doesn't set it) or explicitly connected to the page
  // SOW. A row explicitly connected to a SIBLING SOW is excluded — its
  // validation/send belongs to that SOW's Mark Ready, not this one's.
  function eligibleRequestRows() {
    var rows = readPendingRequestRows();
    var sowId = getSourceRecordId();
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      if (!rows[i].sowId || !sowId || rows[i].sowId === sowId) out.push(rows[i]);
    }
    return out;
  }

  function rowIsPending(row) {
    return /pending/i.test((row.values && row.values.status) || '');
  }

  /** The pending survey-request capture record to review/send —
   *  { id, values, nameRaw, sowId } or null (fail open). Preference:
   *  pending row explicitly on this SOW → any pending row → first
   *  eligible row (rows predating the status column read '' — fail
   *  open on the first, matching the pre-status behavior). */
  function readPendingRequest() {
    var rows = eligibleRequestRows();
    var sowId = getSourceRecordId();
    var i;
    for (i = 0; i < rows.length; i++) {
      if (rowIsPending(rows[i]) && sowId && rows[i].sowId === sowId) return rows[i];
    }
    for (i = 0; i < rows.length; i++) {
      if (rowIsPending(rows[i])) return rows[i];
    }
    return rows[0] || null;
  }

  // ── Fresh re-read of the SOW record (view-scoped GET) ─────────────
  // The gate reads view_3861's DOM once per render. A basis picked on the
  // Bid Review page seconds earlier (its PUT still landing, or retried)
  // reads as "no basis" here until something re-renders the view — and the
  // banner said "select the basis bid" over a choice that WAS made
  // (2026-10-22). One automatic re-read a few seconds after a blocked
  // render, plus a Re-check link on the banner; the fresh record outranks
  // the DOM wherever the gate reads the basis / the snapshot.
  var RECHECK_DELAY_MS = 2500;
  var _fresh = null;           // record from the last re-read
  var _freshFor = '';          // …and the record id it belongs to
  var _autoRechecked = '';     // record id already auto re-read this load
  var _rechecking = false;
  function freshRecord() {
    var id = getSourceRecordId();
    return (_fresh && id && _freshFor === id) ? _fresh : null;
  }
  function freshHas(key) {
    var rec = freshRecord();
    return !!(rec && ((key in rec) || ((key + '_raw') in rec)));
  }
  /** { id, label } of the basis connection on the fresh record, or null. */
  function freshBasis() {
    var rec = freshRecord();
    var raw = rec && rec.field_2942_raw;
    if (Array.isArray(raw) && raw[0] && raw[0].id) {
      return { id: String(raw[0].id), label: String(raw[0].identifier || '') };
    }
    return null;
  }
  /** Is a basis connection (field_2942) on the record? The fresh re-read
   *  outranks the DOM; else the rendered detail text. */
  function basisPresent() {
    if (freshHas('field_2942')) return !!freshBasis();
    return fieldPresent('field_2942') && String(readField('field_2942') || '').trim() !== '';
  }
  function basisLabel() {
    var fb = freshBasis();
    return (fb && fb.label) || String(readField('field_2942') || '').trim() || 'selected bid';
  }
  function recheckSource(done) {
    var id = getSourceRecordId();
    var can = !!(id && window.SCW && typeof SCW.knackAjax === 'function' &&
                 typeof SCW.knackRecordUrl === 'function');
    if (!can || _rechecking) { if (done) done(false); return; }
    _rechecking = true;
    SCW.knackAjax({
      url: SCW.knackRecordUrl(SOURCE_VIEW, id),
      type: 'GET',
      success: function (res) {
        var rec = (res && res.record) || res;
        if (rec && typeof rec === 'object') { _fresh = rec; _freshFor = id; }
        _rechecking = false;
        render();
        if (done) done(true);
      },
      error: function () {
        _rechecking = false;
        render();
        if (done) done(false);
      }
    });
  }
  /** One automatic re-read per SOW per page load, only while the gate is
   *  blocked: the record on this page can trail a basis saved on the Bid
   *  Review page by a few seconds. */
  function scheduleAutoRecheck() {
    var id = getSourceRecordId();
    if (!id || _autoRechecked === id) return;
    if (!publishFinalBlockReason()) return;
    _autoRechecked = id;
    setTimeout(function () { recheckSource(); }, RECHECK_DELAY_MS);
  }

  /** Record id of the SOW's basis-bid connection (field_2942) as rendered on
   *  view_3861 — the 24-hex class on the connection-value span. '' when the
   *  field isn't on the view or is blank. Used to cross-check the field_2941
   *  snapshot: the blob embeds the basis it was built for, and if the SOW's
   *  actual basis connection has since moved to a different bid the snapshot
   *  is stale and must not be trusted (or published from). */
  function basisConnectionId() {
    if (freshHas('field_2942')) { var fb = freshBasis(); return fb ? fb.id : ''; }
    var view = document.getElementById(SOURCE_VIEW);
    if (!view) return '';
    var els = view.querySelectorAll('.kn-detail.field_2942 span[data-kn="connection-value"]');
    for (var i = 0; i < els.length; i++) {
      var cls = String(els[i].className || '').trim();
      if (/^[0-9a-f]{24}$/.test(cls)) return cls;
    }
    return '';
  }

  /** Raw field_2941 string, read from the Knack MODEL (verbatim stored value)
   *  rather than the DOM. The snapshot embeds bidHtml/diffHtml fragments, and
   *  Knack renders those as elements in the detail body — so DOM textContent
   *  strips the tags and corrupts the JSON. The model holds the value exactly
   *  as it was PUT, so it parses cleanly. DOM is the last-resort fallback. */
  function rawSubBidJson() {
    if (freshHas('field_2941')) {
      var fr = freshRecord();
      var fv = fr.field_2941_raw != null ? fr.field_2941_raw : fr.field_2941;
      return fv == null ? '' : String(fv);
    }
    try {
      var v = window.Knack && Knack.views && Knack.views[SOURCE_VIEW];
      var a = v && v.model && v.model.attributes;
      if (a) {
        if (a.field_2941 != null && String(a.field_2941).trim() !== '') return String(a.field_2941);
        if (a.field_2941_raw != null && String(a.field_2941_raw).trim() !== '') return String(a.field_2941_raw);
      }
    } catch (e) { /* fall through to DOM */ }
    return readField('field_2941');
  }

  /** Tolerant JSON parse: direct, then HTML-entity-decoded, then tag-stripped
   *  (covers a value that came back DOM-mangled). Returns null on total failure. */
  function parseLooseJson(s) {
    if (s == null) return null;
    var t = String(s).trim();
    if (!t) return null;
    try { return JSON.parse(t); } catch (e) {}
    try { var ta = document.createElement('textarea'); ta.innerHTML = t; return JSON.parse(ta.value.trim()); } catch (e) {}
    try { return JSON.parse(t.replace(/<[^>]*>/g, '').trim()); } catch (e) {}
    return null;
  }

  /** Parse the SOW's field_2941 sub-bid snapshot off view_3861. Returns null
   *  when the field isn't projected (fail-open), { _empty:true } when present
   *  but blank, { _bad:true } when unparseable, else the parsed snapshot. */
  function readSubBidSnapshot() {
    if (!fieldPresent('field_2941')) return null;
    var raw = rawSubBidJson();
    if (!raw || !String(raw).trim()) return { _empty: true };
    return parseLooseJson(raw) || { _bad: true };
  }

  /** Sub-bid review gate for "Publish as Final". Returns '' when publishing is
   *  allowed, or a human-readable reason string when it's blocked. Drives the
   *  visible locked state, the panel banner, AND the click-time guard.
   *  Rule: a basis bid must be chosen, and — only when the basis differs from
   *  the SOW — a reviewer note must be present. Basis + note ⇒ unblocked.
   *  Fails open when field_2941 isn't projected onto view_3861. */
  function publishFinalBlockReason() {
    var snap = readSubBidSnapshot();
    // "K1 Bid OR no subcontractor bid" was chosen as the basis: the reviewer
    // asserted the SOW is priced from a bid document, so that PDF must be on
    // file (snapshot k1Pdf — uploaded on the Bid Review page) before Publish
    // Final. Checked before the no-bids shortcut: a K1 choice is explicit
    // regardless of how many bid requests the SOW has.
    if (snap && snap.basisBidId === 'K1' && !(snap.k1Pdf && snap.k1Pdf.assetId)) {
      return '“K1 Bid OR no subcontractor bid” is the basis, but the sub bid PDF ' +
             'hasn’t been uploaded. Upload it on the Bid Review page, then publish.';
    }
    // No subcontractor bids for this SOW → there's nothing to diff against, so
    // the sub-bid review doesn't apply and Publish Final is free. field_2728 is
    // the subcontractor survey/bid-request count — the same signal that gates
    // the Request/Update Subcontractor Bid steps, and that the publish-final
    // visibility gate used before it was disabled. Zero/absent ⇒ no bids.
    if (!conditionMet({ field: 'field_2728', gt: 0 })) return '';

    // The basis-bid CHOICE is the actual review decision, and it persists as a
    // connection on the SOW (field_2942) independently of the diff snapshot
    // (field_2941). The snapshot can read empty here when it isn't exposed on
    // the Bid Review write view (view_3918) — Knack silently drops it on the
    // PUT — but the basis still saved, so the review DID happen. Honor a
    // persisted basis so a reviewed bid (especially a zero-difference one)
    // isn't falsely blocked. When the snapshot IS present we still use it to
    // require a reviewer note on a differing bid.
    var hasBasis = !!(snap && snap.basisBidId) || basisPresent();

    if (!hasBasis) {
      if (snap === null) return '';                     // field not on the view → fail open
      return 'Select the basis bid on the Bid Review page so the sub-bid diff ' +
             'review is captured, then publish.';
    }
    // Snapshot ↔ basis consistency. The blob records which bid it was built
    // for; if the SOW's basis connection (field_2942) now points at a
    // DIFFERENT bid, the saved review (diff, note, HTML) describes the wrong
    // bid — block until the Bid Review page re-saves it (automatic on load).
    var basisId = basisConnectionId();
    if (snap && snap.basisBidId && basisId && snap.basisBidId !== basisId) {
      return 'The saved sub-bid review describes a different bid than the current ' +
             'basis selection. Open the Bid Review page — the review re-saves ' +
             'automatically — then publish.';
    }
    if (snap && snap.basisBidId && Number(snap.total) > 0 &&
        !(snap.note && String(snap.note).trim())) {
      return 'The basis bid differs from this SOW (' + snap.total + ' difference' +
             (Number(snap.total) === 1 ? '' : 's') + '). Add a reviewer note on ' +
             'the Bid Review page explaining why, then publish.';
    }
    return '';
  }

  // ── Project address zip (2026-11-04) ─────────────────────
  // A FINAL proposal is the one the client can accept, and acceptance now
  // refuses a project address with no zip (accept-proposal-guard.js). So
  // Publish Final refuses it first: the client never receives a proposal they
  // cannot accept. The address is CORE_project field_22 on view_3349 "Project
  // Address" (SCW.projectZip reads any view on the page that shows it). No such
  // view → '' (fail open), like the sub-bid gate.
  var PROJECT_ADDRESS_VIEW = 'view_3349';

  function projectZip() {
    var z = window.SCW && SCW.projectZip;
    return z && typeof z.read === 'function' ? z.read() : { state: 'unknown' };
  }

  function projectZipBlockReason() {
    var r = projectZip();
    if (r.state !== 'missing') return '';
    return r.blank
      ? 'The project has no address. Add the project address with its zip code, then publish — ' +
        'the client can’t accept a proposal without it.'
      : 'The project address has no zip code (' + r.address + '). Add the zip code to the ' +
        'project’s address, then publish — the client can’t accept a proposal without it.';
  }

  /** Everything that locks "Post and/or Publish Final": the zip first, then
   *  the sub-bid review. */
  function finalGateReason() {
    return projectZipBlockReason() || publishFinalBlockReason();
  }

  // ── Survey creation still running (2026-12-18) ──────────────────────
  // Mark Ready with a pending request sends the survey to Make 04.04, which
  // builds the survey request and its line items over 1–3+ minutes. Request
  // Alt Bid and Update Subcontractor Bid Request both run Make 06.04, which
  // looks for an existing survey item per SOW line and creates one when it
  // finds none — started while 04.04 is still writing, it duplicates them
  // (SR513, 2026-12-16: 06.04 started 50 s into a 187 s 04.04 run, from a
  // DIFFERENT SOW on the same project). So the send stamps the PROJECT, and
  // both 06.04 steps lock on any SOW of that project for SURVEY_BUILD_MS.
  // Same browser only: localStorage, shared across this browser's tabs.
  var SURVEY_BUILD_KEY_PREFIX = 'scw-ops-survey-building:';
  var SURVEY_BUILD_MS = 5 * 60 * 1000;
  var SURVEY_BUILD_STEPS = { 'request-alt-bid': true, 'update-matching-bid': true };
  var _surveyBuildTimer = null;

  /** The project this proposal page belongs to (schema, 2026-12-18): the
   *  project's own detail views on scene_1096 (view_3349 "Project Address",
   *  view_3346, both object_3 through the SOW's REL_project), else the SOW
   *  header's REL_project field_2119 (a column of view_3861), else the id
   *  after build-sow/ in the address (a page opened from BUILD SOW). '' =
   *  unknown: the lock never applies (fail open). */
  var SURVEY_BUILD_PROJECT_VIEWS = ['view_3349', 'view_3346'];
  function surveyBuildProjectKey() {
    for (var i = 0; i < SURVEY_BUILD_PROJECT_VIEWS.length; i++) {
      try {
        var v = Knack.views && Knack.views[SURVEY_BUILD_PROJECT_VIEWS[i]];
        var pid = v && v.model && v.model.attributes && v.model.attributes.id;
        if (pid && /^[a-f0-9]{24}$/i.test(pid)) return pid;
      } catch (e) { /* next */ }
    }
    var attrs = getSourceModel();
    var raw = attrs && attrs.field_2119_raw;
    if (Array.isArray(raw) && raw[0] && raw[0].id) return raw[0].id;
    if (raw && raw.id) return raw.id;
    var hash = String(window.location.hash || '');
    var re = /build-sow\/([a-f0-9]{24})/ig, m, last = '';
    while ((m = re.exec(hash))) last = m[1];
    return last;
  }

  function markSurveyBuilding() {
    var key = surveyBuildProjectKey();
    if (!key) return;
    try {
      localStorage.setItem(SURVEY_BUILD_KEY_PREFIX + key,
        JSON.stringify({ at: Date.now(), sowId: getSourceRecordId() }));
    } catch (e) { /* localStorage may be disabled; non-fatal */ }
  }

  /** { at, sowId, until } while a survey send on this project is inside the
   *  window, else null (a stale entry is removed). */
  function surveyBuilding() {
    var key = surveyBuildProjectKey();
    if (!key) return null;
    var rec = null;
    try { rec = JSON.parse(localStorage.getItem(SURVEY_BUILD_KEY_PREFIX + key) || 'null'); }
    catch (e) { rec = null; }
    if (!rec || !rec.at) return null;
    var until = Number(rec.at) + SURVEY_BUILD_MS;
    if (Date.now() >= until) {
      try { localStorage.removeItem(SURVEY_BUILD_KEY_PREFIX + key); } catch (e2) { /* ignore */ }
      return null;
    }
    return { at: Number(rec.at), sowId: rec.sowId || '', until: until };
  }

  function clockTime(ms) {
    var d = new Date(ms);
    var h = d.getHours(), mm = d.getMinutes();
    var ap = h >= 12 ? 'pm' : 'am';
    h = h % 12 || 12;
    return h + ':' + (mm < 10 ? '0' : '') + mm + ap;
  }

  function surveyBuildBlockReason() {
    var b = surveyBuilding();
    if (!b) return '';
    var mins = Math.max(1, Math.round((Date.now() - b.at) / 60000));
    return 'A survey was sent on this project ' + (mins === 1 ? 'a minute' : mins + ' minutes') +
      ' ago and Make may still be creating its line items (it takes 1–3 minutes). ' +
      'Sending this now can create duplicate survey items. Available again at ' +
      clockTime(b.until) + '.';
  }

  /** Re-render once the window ends, so the steps unlock on their own. */
  function scheduleSurveyBuildRelease() {
    var b = surveyBuilding();
    if (_surveyBuildTimer) { clearTimeout(_surveyBuildTimer); _surveyBuildTimer = null; }
    if (!b) return;
    _surveyBuildTimer = setTimeout(function () { _surveyBuildTimer = null; render(); },
      Math.max(500, b.until - Date.now() + 250));
  }

  /** The amber line under the stepper title while a survey send is
   *  inside its window and a 06.04 step would otherwise be offered. */
  function buildSurveyBuildNotice() {
    var reason = surveyBuildBlockReason();
    if (!reason) return null;
    var offered = STEPS.some(function (st) {
      return SURVEY_BUILD_STEPS[st.id] && !(st.hideWhen && conditionMet(st.hideWhen)) &&
        (st.showWhen ? conditionMet(st.showWhen) : true);
    });
    if (!offered) return null;
    var el = document.createElement('div');
    el.className = 'scw-ops-zip-warn';
    el.setAttribute('data-scw-ops-survey-building', '');
    el.setAttribute('style', 'display:flex;gap:8px;align-items:flex-start;margin:6px 0 10px;' +
      'padding:8px 10px;border:1px solid #fcd34d;border-radius:8px;background:#fffbeb;' +
      'color:#78350f;font-size:12.5px;line-height:1.4;');
    el.innerHTML =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#b45309" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" style="flex:0 0 auto;margin-top:2px" aria-hidden="true">' +
      '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>' +
      '<line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>' +
      '<span><b style="color:#92400e">Survey still being created.</b> ' + escHtml(reason) + '</span>';
    return el;
  }

  // ── Change orders need a deployment (2026-11-29) ─────────────────────
  // A CO changes the project's deployment records; a project accepted on
  // Knack 1 and not converted yet has none (co-deployment-guard.js reads the
  // CO page's install-items grid through that page's address — this page has
  // no such grid). ONLY a definite "none" locks Issue / Approve without
  // signature; an unread or unknown answer leaves them as they were.
  var CO_DEPLOY_STEPS = { 'issue-change-order': true, 'approve-without-signature': true };
  var _coDeployChecking = '';
  function coDeploymentBlockReason() {
    var g = window.SCW && SCW.coDeployment;
    if (!g || typeof g.cached !== 'function') return '';
    var id = getSourceRecordId();
    var r = id ? g.cached(id) : null;
    return (r && r.state === 'none') ? g.reason() : '';
  }
  function scheduleCoDeploymentCheck() {
    var g = window.SCW && SCW.coDeployment;
    if (!g || typeof g.check !== 'function') return;
    var id = getSourceRecordId();
    if (!id || g.cached(id) || _coDeployChecking === id) return;
    _coDeployChecking = id;
    g.check(id, function (res) {
      _coDeployChecking = '';
      if (res && res.state === 'none') render();
    });
  }
  function buildCoDeployNotice() {
    var reason = coDeploymentBlockReason();
    if (!reason) return null;
    var el = document.createElement('div');
    el.className = 'scw-ops-zip-warn';
    el.setAttribute('data-scw-ops-co-nodeploy', '');
    el.setAttribute('style', 'display:flex;gap:8px;align-items:flex-start;margin:6px 0 10px;' +
      'padding:8px 10px;border:1px solid #fcd34d;border-radius:8px;background:#fffbeb;' +
      'color:#78350f;font-size:12.5px;line-height:1.4;');
    el.innerHTML =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#b45309" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" style="flex:0 0 auto;margin-top:2px" aria-hidden="true">' +
      '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>' +
      '<line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>' +
      '<span><b style="color:#92400e">Issue is locked.</b> ' + escHtml(reason) + '</span>';
    return el;
  }

  /** The amber line under the stepper title while the zip is missing. */
  function buildZipNotice() {
    var reason = projectZipBlockReason();
    if (!reason) return null;
    var el = document.createElement('div');
    el.className = 'scw-ops-zip-warn';
    el.setAttribute('data-scw-ops-zip', '');
    el.setAttribute('style', 'display:flex;gap:8px;align-items:flex-start;margin:6px 0 10px;' +
      'padding:8px 10px;border:1px solid #fcd34d;border-radius:8px;background:#fffbeb;' +
      'color:#78350f;font-size:12.5px;line-height:1.4;');
    el.innerHTML =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#b45309" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" style="flex:0 0 auto;margin-top:2px" aria-hidden="true">' +
      '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>' +
      '<line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>' +
      '<span><b style="color:#92400e">Publish Final is locked.</b> ' + escHtml(reason) + '</span>';
    return el;
  }

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c];
    });
  }
  function moneyFmt(n) {
    var neg = (n || 0) < 0;
    return (neg ? '-$' : '$') + Math.abs(n || 0)
      .toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function signedMoneyFmt(n) {
    if (Math.abs(n || 0) <= 0.005) return '$0.00';
    return (n > 0 ? '+$' : '-$') + Math.abs(n)
      .toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // Tier → label/color, mirroring sub-bid-diff/config.js TIERS.
  var SUBBID_TIERS = {
    material: { label: 'Labor',   color: '#b45309' },
    spec:     { label: 'Spec',    color: '#4f46e5' },
    added:    { label: 'Not bid', color: '#be123c' },
    orphan:   { label: 'Bid only',color: '#be123c' }
  };

  /** Build the internal sub-bid review panel from the SOW's field_2941
   *  snapshot. Lives inside the role-gated ops host (view_3345), so it's
   *  hidden from non-ops viewers. Surfaces the diff AND — when Publish-Final
   *  is gated — a plain-language banner explaining why. Returns an element,
   *  or null when there's nothing to show (field not projected). */
  function buildSubBidPanel() {
    var snap = readSubBidSnapshot();
    if (snap === null) return null;             // field not on the view → show nothing
    var reason = publishFinalBlockReason();

    // No subcontractor bids → nothing to review. Show a concise N/A state
    // instead of a "Review needed" / "choose a basis bid" prompt the user can
    // never satisfy (there are no bids to pick).
    var noBids = !conditionMet({ field: 'field_2728', gt: 0 });
    // Basis chosen even when the snapshot didn't persist onto this view (see
    // publishFinalBlockReason) — read the basis connection (field_2942) too.
    var hasBasis = !!(snap && snap.basisBidId) || basisPresent();

    var wrap = document.createElement('div');
    wrap.className = 'scw-ops-subbid';
    var html = '';

    // Stale snapshot: the blob was built for a different bid than the SOW's
    // current basis connection. field_2942 is authoritative — label with it,
    // and don't render the wrong bid's numbers below.
    var basisId = basisConnectionId();
    var snapStale = !!(snap && snap.basisBidId && basisId && snap.basisBidId !== basisId);

    var basis = snapStale
      ? basisLabel()
      : ((snap && snap.basisBidId)
          ? (snap.basisBidName || 'selected bid')
          : (hasBasis ? basisLabel() : ''));
    var readyCls = reason ? 'warn' : 'ok';
    var readyTxt = reason ? 'Review needed' : (noBids ? 'Not required' : '✓ Reviewed');
    html += '<div class="scw-ops-subbid__bar">' +
            '<span class="scw-ops-subbid__t">SUB-BID REVIEW</span>' +
            (basis ? '<span class="scw-ops-subbid__basis">' + escHtml(basis) + '</span>' : '') +
            '<span class="scw-ops-subbid__spacer"></span>' +
            '<span class="scw-ops-subbid__ready scw-ops-subbid__ready--' + readyCls + '">' +
            readyTxt + '</span></div>';

    // Why-blocked banner (the missing "communication about why").
    if (reason) {
      html += '<div class="scw-ops-subbid__block">⚠ Publish as Final is blocked — ' +
              escHtml(reason) +
              ' <button type="button" class="scw-ops-subbid__recheck" data-scw-ops-recheck' +
              (_rechecking ? ' disabled' : '') +
              ' title="Re-read this SOW from Knack — a basis saved on the Bid Review page moments ago may not have reached this page yet">' +
              (_rechecking ? 'Re-checking…' : 'Re-check') + '</button></div>';
    } else if (snap && snap.basisBidId) {
      html += '<div class="scw-ops-subbid__ok">✓ Ready to publish as final.</div>';
    }

    if (snapStale) {
      html += '<div class="scw-ops-subbid__empty">The saved diff was captured for “' +
              escHtml((snap && snap.basisBidName) || 'another bid') +
              '” — open the Bid Review page to refresh it.</div>';
      wrap.innerHTML = html;
      return wrap;
    }

    // No saved diff yet → nothing more to show.
    if (!snap || snap._empty || snap._bad || !snap.basisBidId) {
      var emptyMsg = noBids
        ? 'No subcontractor bids for this SOW — sub-bid review isn’t required.'
        : (hasBasis
            ? 'Basis bid selected on the Bid Review page. The full diff isn’t projected onto ' +
              'this view — open the Bid Review page for line detail.'
            : 'No sub-bid diff saved for this SOW yet. Choose the basis bid on the Bid Review page.');
      html += '<div class="scw-ops-subbid__empty">' + emptyMsg + '</div>';
      wrap.innerHTML = html;
      return wrap;
    }

    // "K1 Bid" sentinel — reviewer designated that NO subcontractor bid
    // exists for this SOW. Zero-count tally rows would just look broken;
    // state it plainly instead.
    if (snap.basisBidId === 'K1') {
      var k1 = snap.k1Pdf && snap.k1Pdf.assetId ? snap.k1Pdf : null;
      html += '<div class="scw-ops-subbid__empty">K1 Bid OR no subcontractor bid — ' +
              'priced from the attached bid PDF' +
              (k1
                ? ': ' + (k1.url
                    ? '<a href="' + escHtml(k1.url) + '" target="_blank" rel="noopener">' + escHtml(k1.name || 'bid.pdf') + '</a>'
                    : escHtml(k1.name || 'bid.pdf')) + '.'
                : ' — <b>not uploaded yet</b>. Upload it on the Bid Review page.') +
              '</div>';
      if (snap.note && String(snap.note).trim()) {
        html += '<div class="scw-ops-subbid__note"><b>Reviewer note:</b> ' +
                escHtml(String(snap.note).trim()) + '</div>';
      }
      wrap.innerHTML = html;
      return wrap;
    }

    // Tally
    var c = snap.counts || {};
    var d = Number(snap.laborDelta) || 0;
    var dCls = Math.abs(d) <= 0.005 ? '' : (d > 0 ? 'pos' : 'neg');
    html += '<div class="scw-ops-subbid__tally">' +
            '<span class="scw-ops-subbid__stat"><b>' + (c.material || 0) + '</b> labor</span>' +
            '<span class="scw-ops-subbid__stat"><b>' + (c.spec || 0) + '</b> spec</span>' +
            '<span class="scw-ops-subbid__stat"><b>' + (c.added || 0) + '</b> not bid</span>' +
            '<span class="scw-ops-subbid__stat"><b>' + (c.orphan || 0) + '</b> bid only</span>' +
            '<span class="scw-ops-subbid__delta ' + dCls + '">labor Δ ' + signedMoneyFmt(d) + '</span>' +
            '</div>';

    // Exceptions (cap to keep the panel compact)
    var ex = (snap.exceptions || []);
    if (ex.length) {
      html += '<ul class="scw-ops-subbid__ex">';
      var cap = Math.min(ex.length, 12);
      for (var i = 0; i < cap; i++) {
        var e = ex[i];
        var t = SUBBID_TIERS[e.tier] || { label: e.tier, color: '#475569' };
        var fields = (e.fields && e.fields.length)
          ? ' <span class="scw-ops-subbid__exfields">(' + escHtml(e.fields.join(', ')) + ')</span>' : '';
        html += '<li><span class="scw-ops-subbid__badge" style="background:' + t.color + '">' +
                escHtml(t.label) + '</span>' +
                '<span class="scw-ops-subbid__exlabel">' + escHtml(e.label) + fields + '</span>' +
                '<span class="scw-ops-subbid__exnum">' + signedMoneyFmt(e.delta) + '</span></li>';
      }
      if (ex.length > cap) {
        html += '<li><span class="scw-ops-subbid__exlabel" style="color:#94a3b8">' +
                '+ ' + (ex.length - cap) + ' more…</span></li>';
      }
      html += '</ul>';
    }

    // Reviewer note
    if (snap.note && String(snap.note).trim()) {
      html += '<div class="scw-ops-subbid__note"><b>Reviewer note:</b> ' +
              escHtml(snap.note) + '</div>';
    }

    wrap.innerHTML = html;
    return wrap;
  }

  // Numeric comparison for `gt` / `gte` etc.
  function toNum(v) {
    if (v == null) return NaN;
    var n = Number(String(v).replace(/[^0-9.\-]/g, ''));
    return isNaN(n) ? NaN : n;
  }

  function conditionMet(cond) {
    if (!cond) return true;
    if (cond.all) return cond.all.every(conditionMet);
    if (cond.any) return cond.any.some(conditionMet);
    if (cond.not) return !conditionMet(cond.not);
    if (cond.field) {
      var v = String(readField(cond.field) || '').trim();
      if (cond.value    != null) return v.toLowerCase() === String(cond.value).toLowerCase();
      if (cond.notValue != null) return v.toLowerCase() !== String(cond.notValue).toLowerCase();
      if (cond.hasValue === true)  return v !== '';
      if (cond.hasValue === false) return v === '';
      if (cond.gt  != null) return toNum(v) >  Number(cond.gt);
      if (cond.gte != null) return toNum(v) >= Number(cond.gte);
      if (cond.lt  != null) return toNum(v) <  Number(cond.lt);
      if (cond.lte != null) return toNum(v) <= Number(cond.lte);
    }
    return true;
  }

  function getTriggeredBy() {
    try {
      var u = Knack.getUserAttributes && Knack.getUserAttributes();
      if (u && typeof u === 'object') {
        return { id: u.id || '', name: u.name || '', email: u.email || '' };
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  // Pull every attribute off the source view's model. Skips internal Knack
  // keys (id, account_id, object, etc) and keeps both raw and display values
  // — Make can pick whichever it needs per field.
  function readAllFields() {
    var attrs = getSourceModel();
    if (!attrs) return {};
    var out = {};
    var keys = Object.keys(attrs);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (/^field_\d+(_raw)?$/.test(k)) out[k] = attrs[k];
    }
    return out;
  }

  function collectRecordIdsFromView(viewId) {
    var out = [];
    if (!viewId) return out;
    try {
      var v = Knack && Knack.views && Knack.views[viewId];
      var data = v && v.model && v.model.data;
      var models = data && data.models;
      if (!models || !models.length) return out;
      for (var i = 0; i < models.length; i++) {
        var a = models[i].attributes;
        if (a && typeof a.id === 'string' && /^[a-f0-9]{24}$/.test(a.id)) {
          out.push(a.id);
        }
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  // ── Payload ──────────────────────────────────────────────
  // True when the SOW hasn't been released to Sales yet — Make's
  // Publish scenario publishes with TBD placeholder numbers rather
  // than finalized figures. Ops can SEE the real numbers internally
  // (including via Submit-to-Second-Set), but until field_2725
  // (FLAG_released to sales) flips to Yes, the published quote
  // keeps TBDs so Sales / customers aren't shown numbers Ops hasn't
  // signed off on for external delivery.
  function shouldPublishAsTbd() {
    return (readField('field_2725') || '').trim().toLowerCase() !== 'yes';
  }

  function buildPayload(step, notes, mode) {
    // stepId is the canonical machine-readable discriminator (Make
    // scenarios should branch on this). actionLabel mirrors the
    // visible button text so scenarios don't have to maintain their
    // own id→label map for Slack messages, CU-task descriptions, etc.
    // Both matter when two buttons share a webhook URL — e.g.
    // 'request-alt-bid' and 'update-matching-bid' both fire to
    // MAKE_OPS_REQUEST_ALT_BID_WEBHOOK and the scenario splits on
    // payload.stepId.
    var payload = {
      sourceRecordId: getSourceRecordId(),
      stepId:         step.id,
      actionLabel:    step.label || '',
      notes:          notes || '',
      mode:           mode || null,
      triggeredBy:    getTriggeredBy()
    };
    if (step.includeFullPayload) {
      payload.sowFields = readAllFields();
      // EXTRA_FIELD (field_2126 — SOW Name) is usually in sowFields already,
      // but surface it at the top level so Make can reference it without
      // digging through the map.
      payload.sowName        = readField(EXTRA_FIELD);
      payload.sowLineItemIds = collectRecordIdsFromView(LINE_ITEM_VIEW);
      payload.licenseIds     = collectRecordIdsFromView(LICENSE_VIEW);
    }
    // Any payload that will trigger publishing server-side carries the
    // TBD flag so Make knows whether to stamp real numbers or
    // placeholders. Mark Ready (which also publishes a draft), the
    // standalone Publish step, and Request Alt Bid (which packages
    // the current SOW into an alt-bid request — Make needs the same
    // html/json snapshot for that) all qualify.
    //
    // Also merges in the exact shape the standalone "Publish Quote"
    // button (proposal-pdf-export.js) sends to its save webhook —
    // html / json / sowId / totals / expirationDate / etc. — so every
    // code path that publishes (or snapshots) a quote looks identical
    // on Make's side.
    // Steps that need the standalone publish payload merged in
    // (html / json / totals / etc.). The three publish-* variants all
    // need it (Make formats labor differently per step.id but the rest
    // of the body is identical), and so do mark-ready / request-alt-bid /
    // update-matching-bid because their Make scenarios also produce
    // snapshot quotes alongside the primary action.
    if (step.id === 'mark-ready' ||
        step.id === 'request-alt-bid' ||
        step.id === 'update-matching-bid' ||
        step.id === 'publish-sow-tbd' ||
        step.id === 'publish-gfe' ||
        step.id === 'publish-final' ||
        step.id === 'publish-proposal' ||
        step.id === 'publish-co-preview' ||
        step.id === 'approve-without-signature' ||
        step.id === 'issue-change-order') {

      // Per-step TBD treatment for the publish html. The three publish
      // variants force their own behavior; everyone else falls back to
      // the field_2725-based default that lives inside proposal-pdf-export.
      //   publish-sow-tbd → ALWAYS TBD (SOW-only quote, labor pending)
      //   publish-gfe     → NEVER TBD  (Good-Faith Estimate, labor shown)
      //   publish-final   → NEVER TBD  (Final, labor shown)
      //   issue-change-order / publish-co-preview → NEVER TBD (CO is
      //                        fully priced by the sub; the client sees
      //                        real numbers)
      var tbdMode;
      if (step.id === 'publish-sow-tbd') tbdMode = true;
      else if (step.id === 'publish-gfe' || step.id === 'publish-final' ||
               step.id === 'publish-co-preview' ||
               step.id === 'approve-without-signature' ||
               step.id === 'issue-change-order') tbdMode = false;
      else tbdMode = undefined;   // default — read field_2725

      // The CO webhooks all key on changeOrderId — alias the SOW record id
      // so the Issue/Preview scenarios read the same name as send-to-sub /
      // remove.
      if (step.id === 'issue-change-order' || step.id === 'publish-co-preview' ||
          step.id === 'approve-without-signature') {
        payload.changeOrderId = payload.sourceRecordId;
      }
      // Approve without signature: the notes ARE the approval record.
      // Surface them as `reason` (what Make writes to CO header field_3308
      // and stamps on the Acceptance) + the status Make writes.
      if (step.id === 'approve-without-signature') {
        payload.reason      = notes || '';
        payload.noSignature = true;
        payload.signed      = false;   // 13.06b: don't stamp the Acceptance as e-signed
        payload.billable    = true;    // this step is ALWAYS billable — not-billable
        payload.notBillable = false;   // has its own button on the CO page
        payload.status      = 'Approved';   // SCW.coStatus name (was 'Accepted')
      }

      payload.publishAsTbd = (tbdMode === true)
        || (tbdMode === undefined && shouldPublishAsTbd());

      try {
        // Pass the proposal scene explicitly — more reliable than
        // auto-detect, and the Ops stepper is only active on scene_1096.
        var pub = window.SCW && SCW.pdfExport && SCW.pdfExport.buildPublishPayload
          ? SCW.pdfExport.buildPublishPayload('scene_1096', { tbdMode: tbdMode })
          : null;
        if (pub) {
          // Flatten publish fields onto the top-level payload. Don't
          // clobber the ops-stepper-native keys (sourceRecordId, etc.).
          var PUBLISH_KEYS = [
            'recordId', 'hash', 'sceneId', 'type',
            'sowId', 'equipmentTotal', 'installationTotal',
            'grandTotal', 'expirationDate',
            // html = snapshot-safe (raw Site Map URLs, for field_2680);
            // htmlPdf = small weserv-resized variant for the PDF render.
            'html', 'htmlPdf', 'plaintext', 'plaintextJsonEscaped',
            'scopeOfWorkDocumentElements', 'scopeOfWorkDocumentElementsString',
            // Change Order publish — isChangeOrder flags the branch,
            // coNetChange is the headline money string for the CO
            // agreement (use INSTEAD of grandTotal on COs), and
            // coChangeSummary is the structured adds/removes manifest.
            'isChangeOrder', 'coNetChange', 'coChangeSummary',
            // Sub-facing CO pricing document (qty × field_2150 per line)
            // — present on CO publishes only. Same silent-drop trap as
            // the subBid* keys below: any NEW buildPublishPayload key
            // must be added HERE or the ops-stepper webhooks never
            // carry it.
            'coSubBidHtml',
            'json', 'jsonString',
            'invoiceItems', 'invoiceItemsString',
            // Tokenized public link, minted at publish time by
            // proposal-pdf-export → SCW.secureProposalLink. Every ops
            // step that publishes (or snapshots) a quote needs Make to
            // see these so the new SOW_published_proposals record is
            // born with field_2904 (token) and field_2908 (URL).
            'proposalAccessToken', 'proposalAccessUrl',
            // Project number (HubSpot deal id) — printed by the Make-side
            // templates (COC, approval forms, agreement emails).
            'projectNumber',
            // Sub-bid review + structured basis identity. These were built
            // by buildPublishPayload but silently DROPPED here (only the
            // standalone publish button shipped them), so the publish
            // scenarios never received the internal sub-bid fragments or
            // the basis bid id needed to stamp the proposal record with
            // the bid/subcontractor it was quoted from.
            'subBidBidHtml', 'subBidDiffHtml', 'subBidDiffDocHtml', 'subBidReviewHtml',
            'subBidBasis', 'subBidBasisId', 'subBidBasisSubId',
            'subBidBasisSubName', 'subBidHasDiff', 'subBidNote'
          ];
          for (var pi = 0; pi < PUBLISH_KEYS.length; pi++) {
            var pk = PUBLISH_KEYS[pi];
            if (pub[pk] !== undefined) payload[pk] = pub[pk];
          }
          // GFE callout — big bold panel injected at the top of <body>
          // so it's the first thing the reader sees on the published
          // quote. publishAsGfe is set on the payload so Make can also
          // gate scenario branches on it without parsing the html.
          if (step.id === 'publish-gfe' && typeof payload.html === 'string') {
            payload.publishAsGfe = true;
            payload.html = injectGfeCallout(payload.html);
            // Mirror the callout into the PDF variant so the rendered PDF
            // carries the GFE banner too.
            if (typeof payload.htmlPdf === 'string') {
              payload.htmlPdf = injectGfeCallout(payload.htmlPdf);
            }
          }
        } else {
          console.warn('[scw-ops-stepper] buildPublishPayload returned null — ' +
            'SCW.pdfExport not ready or scene not configured. html/json ' +
            'fields will be missing from this webhook call.');
        }
      } catch (e) {
        console.warn('[scw-ops-stepper] buildPublishPayload threw:', e);
      }
    }
    return payload;
  }

  // ── GFE callout ──────────────────────────────────────────
  // Big bold disclaimer panel injected into the published-quote html
  // in two places: BELOW the SCW logo (first <img> in the body) so it's
  // the first thing the reader sees, and AGAIN below the project-totals
  // block so it stays in view alongside the bottom-line numbers without
  // the reader having to scroll back up. Inline-styled because the
  // published html is consumed by external tools / PDF renderers that
  // may strip or remap classes.
  function injectGfeCallout(html) {
    if (!html || typeof html !== 'string') return html;
    var calloutText = 'This is a Good Faith Estimate based on the ' +
      'information provided. Final pricing may change following a Site ' +
      'Survey, including but not limited to adjustments for site ' +
      'conditions, access requirements, or changes to project scope.';
    var callout =
      '<div style="' +
        'margin: 28px 0;' +
        'padding: 22px 24px;' +
        'background: #fef3c7;' +
        'border: 2px solid #d97706;' +
        'border-radius: 8px;' +
        'color: #78350f;' +
        'font: 700 15px/1.4 "Inter", "Helvetica Neue", Helvetica, Arial, sans-serif;' +
        'text-align: center;' +
      '">' +
        '<div style="' +
          'font-size: 12px; font-weight: 800; letter-spacing: 0.08em;' +
          'text-transform: uppercase; margin-bottom: 6px; opacity: 0.85;' +
        '">Good Faith Estimate</div>' +
        calloutText +
      '</div>';

    // ── Top placement: after the SCW logo ──
    // Anchor to the closing </div> of the block that holds the first
    // <img> (the Knack `.detail-label-none` wrapper that proposal-pdf-
    // export.js renders the logo into). Closing it cleanly puts the
    // callout between the logo row and the project-name heading without
    // ever splitting an element.
    var inserted = false;
    var imgMatch = html.match(/<img\b[^>]*>/i);
    if (imgMatch) {
      var imgEnd = imgMatch.index + imgMatch[0].length;
      var divCloseIdx = html.indexOf('</div>', imgEnd);
      if (divCloseIdx >= 0) {
        var insertAt = divCloseIdx + '</div>'.length;
        html = html.slice(0, insertAt) + callout + html.slice(insertAt);
        inserted = true;
      }
    }
    // Fallback for the top placement: inject immediately after <body…>
    // if no <img> anchor was found (no logo on this proposal — rare).
    if (!inserted) {
      var bodyOpen = html.match(/<body\b[^>]*>/i);
      if (bodyOpen) {
        var bIdx = bodyOpen.index + bodyOpen[0].length;
        html = html.slice(0, bIdx) + callout + html.slice(bIdx);
      } else {
        // Final fallback: fragment with no <body>, just prepend.
        html = callout + html;
      }
    }

    // ── Bottom placement: under the project-totals block ──
    // proposal-pdf-export.js wraps the totals in
    // `<div class="project-totals">…</div>`. Find that opening tag and
    // walk forward to its matching closing tag (the next `</div>` after
    // the opener — the totals body uses `<div class="pt-line">` children
    // but those each close their own div before the wrapper's close).
    // To be safe against nested children, count opens vs. closes.
    var totalsOpen = html.match(/<div\b[^>]*class="[^"]*\bproject-totals\b[^"]*"[^>]*>/i);
    if (totalsOpen) {
      var scanFrom = totalsOpen.index + totalsOpen[0].length;
      var depth = 1;
      var i = scanFrom;
      while (i < html.length && depth > 0) {
        var nextOpen  = html.indexOf('<div', i);
        var nextClose = html.indexOf('</div>', i);
        if (nextClose === -1) break;
        if (nextOpen !== -1 && nextOpen < nextClose) {
          depth++;
          i = nextOpen + 4;
        } else {
          depth--;
          i = nextClose + '</div>'.length;
          if (depth === 0) {
            html = html.slice(0, i) + callout + html.slice(i);
            break;
          }
        }
      }
    }

    return html;
  }

  // ── Notes prompt modal ───────────────────────────────────
  // ── Survey picker modal ─────────────────────────────────
  // Reads the available surveys from view_3897, displays them as a
  // multi-select list (with a Select-All toggle), and calls onPick
  // with the array of selected survey-record ids. onCancel fires
  // when the user dismisses without picking. Used by Request Alt Bid
  // so Ops can target a single sub or fan the request out to all.
  function openSurveyPickerModal(opts, onPick, onCancel) {
    opts = opts || {};
    var surveys = readSurveyOptions();

    var overlay = document.createElement('div');
    overlay.className = 'scw-ops-modal-overlay';

    var card = document.createElement('div');
    card.className = 'scw-ops-modal';

    var hdr = document.createElement('div');
    hdr.className = 'scw-ops-modal-hdr';
    hdr.textContent = opts.title || 'Pick survey(s)';
    card.appendChild(hdr);

    if (opts.intro) {
      var intro = document.createElement('div');
      intro.className = 'scw-ops-modal-intro';
      intro.textContent = opts.intro;
      card.appendChild(intro);
    }

    var list = document.createElement('ul');
    list.className = 'scw-ops-modal-list';

    if (!surveys.length) {
      var empty = document.createElement('li');
      empty.className = 'scw-ops-modal-list-empty';
      empty.textContent = 'No surveys available for this SOW.';
      list.appendChild(empty);
    } else {
      // Select-All toggle row.
      var allLi = document.createElement('li');
      allLi.className = 'scw-ops-modal-list-all';
      var allLbl = document.createElement('label');
      var allCb = document.createElement('input');
      allCb.type = 'checkbox';
      allCb.setAttribute('data-id', '__all__');
      allLbl.appendChild(allCb);
      var allTxt = document.createElement('span');
      allTxt.textContent = 'Select all (' + surveys.length + ')';
      allLbl.appendChild(allTxt);
      allLi.appendChild(allLbl);
      list.appendChild(allLi);

      surveys.forEach(function (s) {
        var li = document.createElement('li');
        var lbl = document.createElement('label');
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.setAttribute('data-id', s.id);
        lbl.appendChild(cb);
        var txt = document.createElement('span');
        txt.textContent = s.label;
        lbl.appendChild(txt);
        li.appendChild(lbl);
        list.appendChild(li);
      });

      allCb.addEventListener('change', function () {
        var on = allCb.checked;
        var rows = list.querySelectorAll('input[type="checkbox"][data-id]:not([data-id="__all__"])');
        for (var i = 0; i < rows.length; i++) rows[i].checked = on;
        refreshSubmitState();
      });
      list.addEventListener('change', function (e) {
        if (e.target === allCb) return;
        if (e.target.tagName !== 'INPUT') return;
        // Sync the all-toggle state based on individual selections.
        var rows = list.querySelectorAll('input[type="checkbox"][data-id]:not([data-id="__all__"])');
        var checkedCount = 0;
        for (var i = 0; i < rows.length; i++) if (rows[i].checked) checkedCount++;
        allCb.checked = (checkedCount === rows.length && rows.length > 0);
        refreshSubmitState();
      });
    }

    card.appendChild(list);

    var actions = document.createElement('div');
    actions.className = 'scw-ops-modal-actions';
    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'scw-ops-modal-cancel';
    cancelBtn.textContent = 'Cancel';
    var submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'scw-ops-modal-submit';
    submitBtn.textContent = opts.submitLabel || 'Continue';
    submitBtn.disabled = true; // until at least one survey is checked
    actions.appendChild(cancelBtn);
    actions.appendChild(submitBtn);
    card.appendChild(actions);

    overlay.appendChild(card);
    document.body.appendChild(overlay);

    function close(viaCancel) {
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      document.removeEventListener('keydown', escListener);
      if (viaCancel && typeof onCancel === 'function') onCancel();
    }
    function escListener(e) {
      if (e.key === 'Escape') close(true);
    }
    function refreshSubmitState() {
      var picked = list.querySelectorAll(
        'input[type="checkbox"][data-id]:checked:not([data-id="__all__"])'
      );
      submitBtn.disabled = picked.length === 0;
    }

    cancelBtn.addEventListener('click', function () { close(true); });
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close(true);
    });
    document.addEventListener('keydown', escListener);
    submitBtn.addEventListener('click', function () {
      var picked = list.querySelectorAll(
        'input[type="checkbox"][data-id]:checked:not([data-id="__all__"])'
      );
      var ids = [];
      for (var i = 0; i < picked.length; i++) ids.push(picked[i].getAttribute('data-id'));
      if (!ids.length) return;
      close(false);
      onPick(ids, surveys);
    });
  }

  /** Read the survey records from view_3897's model and return
   *  { id, label } pairs for the picker. Label is the concatenation
   *  of field_2347 (subcontractor) and field_2345 (survey identifier),
   *  separated by a middle-dot. Falls back to record id if neither
   *  field has data. */
  function readSurveyOptions() {
    var out = [];
    try {
      var v = Knack && Knack.views && Knack.views[SURVEY_PICKER_VIEW];
      var data = v && v.model && v.model.data;
      var models = (data && data.models) || [];
      for (var i = 0; i < models.length; i++) {
        var attrs = models[i].attributes || models[i];
        if (!attrs || !attrs.id) continue;
        var sub   = readDisplayValue(attrs, PICKER_SUB_FIELD);
        var label = readDisplayValue(attrs, PICKER_LABEL_FIELD);
        var combined = [sub, label].filter(Boolean).join(' · ') || attrs.id;
        out.push({ id: attrs.id, label: combined, sub: sub, surveyLabel: label });
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  /** Resolve a Knack field's display string from a model attrs object.
   *  Prefers the connection identifier (_raw[0].identifier) for
   *  connection fields, falls back to stripped HTML from the bare
   *  field. Returns '' when the field is empty. */
  function readDisplayValue(attrs, fieldKey) {
    if (!attrs) return '';
    var raw = attrs[fieldKey + '_raw'];
    if (Array.isArray(raw) && raw[0] && raw[0].identifier) {
      return String(raw[0].identifier).trim();
    }
    if (raw && typeof raw === 'object' && raw.identifier) {
      return String(raw.identifier).trim();
    }
    var v = attrs[fieldKey];
    if (v == null) return '';
    return String(v).replace(/<[^>]*>/g, '').trim();
  }

  // ── Recipient phone check (Issue CO, 2026-11-02) ────────────────
  // The chosen contact's Cell Phone (field_195) becomes the signer
  // "mobile" on the eSignatures contract. A contact whose phone field
  // holds a data fragment instead of a number — seen live:
  //   (845) 406-1685 xt":null,"full":"8454061685","country":null,…
  // (a phone OBJECT's text written into the field; Knack read the "ex" of
  // "ext" as the extension marker and kept the rest as the extension) —
  // made the contract body invalid JSON, and no text message could reach
  // it anyway. phoneProblem() says what is wrong ('' = usable, or blank:
  // whether a contract may go out without a mobile is the Make template's
  // call, not this check's). phoneSuggestion() recovers the clean US
  // number when the stored value still carries one.
  var PHONE_EXT_RE = /^(.*?)\s*(?:x|ext\.?|extension)\s*\d{1,6}\s*$/i;
  function phoneProblem(v) {
    var s = String(v == null ? '' : v).replace(/\u00a0/g, ' ').trim();
    if (!s) return '';
    if (/["{}\[\]\\]|\bnull\b|\bundefined\b/i.test(s)) {
      return 'it holds stray data, not just a number';
    }
    var m = s.match(PHONE_EXT_RE);
    var main = (m ? m[1] : s).trim();
    if (!/^\+?[\d\s().\-]+$/.test(main)) {
      return 'it has text a phone number can’t carry';
    }
    var digits = main.replace(/\D/g, '');
    if (main.charAt(0) === '+') {
      return (digits.length >= 8 && digits.length <= 15) ? ''
        : 'an international number needs 8 to 15 digits after the +';
    }
    if (digits.length === 10 || (digits.length === 11 && digits.charAt(0) === '1')) return '';
    return 'it has ' + digits.length + ' digit' + (digits.length === 1 ? '' : 's') +
      ' — a US number needs 10, with the area code';
  }
  function usPhoneDigits(s) {
    var d = String(s == null ? '' : s).replace(/\D/g, '');
    if (d.length === 11 && d.charAt(0) === '1') d = d.slice(1);
    return d.length === 10 ? d : '';
  }
  function phoneSuggestion(raw, text) {
    var d = '';
    if (raw && typeof raw === 'object') {
      d = usPhoneDigits(raw.full) ||
          usPhoneDigits(String(raw.area || '') + String(raw.number || ''));
    }
    if (!d) {
      var lead = String(text == null ? '' : text).match(/^[\s\d().+\-]+/);
      d = lead ? usPhoneDigits(lead[0]) : '';
    }
    return d ? '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6) : '';
  }

  function openNotesPromptModal(opts, onSubmit) {
    opts = opts || {};
    var overlay = document.createElement('div');
    overlay.className = 'scw-ops-modal-overlay';

    var card = document.createElement('div');
    card.className = 'scw-ops-modal';

    var hdr = document.createElement('div');
    hdr.className = 'scw-ops-modal-hdr';
    hdr.textContent = opts.title || 'Add a note';
    card.appendChild(hdr);

    if (opts.intro) {
      var intro = document.createElement('div');
      intro.className = 'scw-ops-modal-intro';
      intro.textContent = opts.intro;
      card.appendChild(intro);
    }

    // Context banner — e.g. Mark Ready's "validate only" vs "this also
    // sends the armed survey request" callout. { tone: 'info'|'warn', text }.
    if (opts.banner && opts.banner.text) {
      var banner = document.createElement('div');
      banner.className = 'scw-ops-modal-banner scw-ops-modal-banner--' +
        (opts.banner.tone === 'warn' ? 'warn' : 'info');
      banner.textContent = opts.banner.text;
      card.appendChild(banner);
    }

    // Optional label above the textarea (e.g. "Reason — who approved, and
    // how") — the notes become the audit record on some steps.
    if (opts.notesLabel) {
      var notesLbl = document.createElement('div');
      notesLbl.className = 'scw-ops-modal-intro';
      notesLbl.style.fontWeight = '600';
      notesLbl.textContent = opts.notesLabel;
      card.appendChild(notesLbl);
    }
    var ta = document.createElement('textarea');
    ta.className = 'scw-ops-modal-textarea';
    ta.placeholder = opts.placeholder || '';

    var err = document.createElement('div');
    err.className = 'scw-ops-modal-error';
    err.style.display = 'none';

    // Build a single radio-group section (question + "no" default +
    // one entry per option). Returns { element, getValue } or null when
    // the config is missing/empty so we can no-op cheaply.
    function buildRadioGroup(config) {
      if (!config || !Array.isArray(config.options) || !config.options.length) return null;
      var groupName = 'scw-ops-radio-' + Math.random().toString(36).slice(2, 9);

      var wrap = document.createElement('div');
      wrap.className = 'scw-ops-modal-submission';

      var q = document.createElement('div');
      q.className = 'scw-ops-modal-submission__q';
      q.textContent = config.question || '';
      wrap.appendChild(q);

      function addOption(value, label, isDefault) {
        var optLbl = document.createElement('label');
        optLbl.className = 'scw-ops-modal-submission__opt';
        var radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = groupName;
        radio.value = value;
        if (isDefault) radio.checked = true;
        var span = document.createElement('span');
        span.textContent = label;
        optLbl.appendChild(radio);
        optLbl.appendChild(span);
        wrap.appendChild(optLbl);
      }
      addOption('', config.noneLabel || 'No', true);
      config.options.forEach(function (o) { addOption(o.value, o.label, false); });

      var radios = wrap.querySelectorAll('input[type="radio"]');
      return {
        element: wrap,
        radios:  radios,
        getValue: function () {
          for (var i = 0; i < radios.length; i++) {
            if (radios[i].checked) return radios[i].value || null;
          }
          return null;
        }
      };
    }

    // Recipient picker — single-select contact sourced from a grid view on
    // this scene (opts.recipient = { view, question, required, fields }).
    // `fields` maps the contact columns ({ name, phone, email } → field
    // keys). Choosing a contact reveals EDITABLE Name / Email / Phone
    // inputs prefilled from the record; the (possibly edited) values ride
    // on payload.recipient AND, when changed, are written back to the
    // contact record through the same grid view on submit (view-based PUT
    // with the user's session token — the view must have inline editing
    // enabled). Works even when the grid is hidden (model + DOM persist).
    function buildRecipientPicker(config) {
      if (!config || !config.view) return null;
      var F = config.fields || { name: 'field_198', phone: 'field_195', email: 'field_196' };
      var options = [];

      function stripHtml(v) {
        if (v == null) return '';
        var d = document.createElement('div');
        d.innerHTML = String(v);
        return (d.textContent || '').replace(/\s+/g, ' ').trim();
      }

      // Prefer the view MODEL — raw values are clean and reveal the real
      // field shape (a Knack person-name raw is {first,last}; plain text
      // raw is a string), which the write-back has to match.
      try {
        var models = (Knack.views[config.view] &&
                      Knack.views[config.view].model &&
                      Knack.views[config.view].model.data &&
                      Knack.views[config.view].model.data.models) || [];
        for (var mi = 0; mi < models.length; mi++) {
          var a = models[mi].attributes || {};
          if (!a.id) continue;
          var nameRaw   = a[F.name + '_raw'];
          var nameIsObj = !!(nameRaw && typeof nameRaw === 'object');
          var first = nameIsObj ? String(nameRaw.first || '').trim() : '';
          var last  = nameIsObj ? String(nameRaw.last  || '').trim() : '';
          var name = nameIsObj
            ? [nameRaw.title, first, nameRaw.middle, last]
                .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
            : stripHtml(nameRaw != null ? nameRaw : a[F.name]);
          var phoneRaw = a[F.phone + '_raw'];
          var phone = (phoneRaw && typeof phoneRaw === 'object')
            ? String(phoneRaw.formatted || phoneRaw.full || '').trim()
            : stripHtml(phoneRaw != null ? phoneRaw : a[F.phone]);
          var emailRaw = a[F.email + '_raw'];
          var email = (emailRaw && typeof emailRaw === 'object')
            ? String(emailRaw.email || '').trim()
            : stripHtml(emailRaw != null ? emailRaw : a[F.email]);
          options.push({
            id: a.id, name: name, phone: phone, email: email,
            nameIsObj: nameIsObj, first: first, last: last,
            nameRawObj: nameIsObj ? nameRaw : null,
            phoneRawObj: (phoneRaw && typeof phoneRaw === 'object') ? phoneRaw : null,
            label: [name, phone, email].filter(Boolean).join(' — ').slice(0, 140) || a.id
          });
        }
      } catch (eModel) { /* fall through to DOM scrape */ }

      // DOM fallback — scrape the rendered rows if the model isn't populated.
      if (!options.length) {
        var viewEl = document.getElementById(config.view);
        var rows = viewEl ? viewEl.querySelectorAll('tbody tr[id]') : [];
        for (var ri = 0; ri < rows.length; ri++) {
          var r = rows[ri];
          if (!/^[a-f0-9]{24}$/i.test(r.id || '')) continue;
          var cellText = function (fk) {
            var td = r.querySelector('td.' + fk);
            return td ? (td.textContent || '').replace(/\s+/g, ' ').trim() : '';
          };
          var nm = cellText(F.name), ph2 = cellText(F.phone), em = cellText(F.email);
          if (!nm && !ph2 && !em) continue;
          options.push({
            id: r.id, name: nm, phone: ph2, email: em,
            nameIsObj: false, first: '', last: '', nameRawObj: null, phoneRawObj: null,
            label: [nm, ph2, em].filter(Boolean).join(' — ').slice(0, 140)
          });
        }
      }

      var wrap = document.createElement('div');
      wrap.className = 'scw-ops-modal-submission';
      var q = document.createElement('div');
      q.className = 'scw-ops-modal-submission__q';
      q.textContent = config.question || 'Send to';
      wrap.appendChild(q);

      var sel = document.createElement('select');
      sel.className = 'scw-ops-modal-recipient';
      var ph = document.createElement('option');
      ph.value = '';
      ph.textContent = options.length
        ? '— choose a contact —'
        : 'No contacts found (is ' + config.view + ' on this page?)';
      sel.appendChild(ph);
      options.forEach(function (o) {
        var opt = document.createElement('option');
        opt.value = o.id;
        // A garbled phone is named, not shown: its text is a data fragment.
        opt.textContent = phoneProblem(o.phone)
          ? ([o.name, '⚠ phone needs fixing', o.email].filter(Boolean)
              .join(' — ').slice(0, 140) || o.id)
          : o.label;
        sel.appendChild(opt);
      });
      wrap.appendChild(sel);

      // Editable contact fields — revealed once a contact is chosen. A
      // Knack person-name field gets separate First / Last inputs (its
      // stored shape), a plain-text name field gets a single Name input —
      // no string-splitting heuristics either way.
      var fieldsWrap = document.createElement('div');
      fieldsWrap.className = 'scw-ops-modal-rcp-fields';
      var inputs = {}, rowEls = {};
      [['name', 'Name', 'text'], ['first', 'First', 'text'], ['last', 'Last', 'text'],
       ['email', 'Email', 'email'], ['phone', 'Phone', 'tel']]
        .forEach(function (def) {
          var row = document.createElement('div');
          row.className = 'scw-ops-modal-rcp-row';
          var lab = document.createElement('label');
          lab.textContent = def[1];
          var inp = document.createElement('input');
          inp.type = def[2];
          row.appendChild(lab);
          row.appendChild(inp);
          fieldsWrap.appendChild(row);
          inputs[def[0]] = inp;
          rowEls[def[0]] = row;
        });
      // Amber note under Phone while the number can't go on a signature
      // request; offers the clean number when the stored value carries one.
      var phoneWarn = document.createElement('div');
      phoneWarn.className = 'scw-ops-modal-rcp-warn';
      phoneWarn.style.display = 'none';
      fieldsWrap.appendChild(phoneWarn);
      var hint = document.createElement('div');
      hint.className = 'scw-ops-modal-rcp-hint';
      hint.textContent = 'Edits here update the contact record when you submit.';
      fieldsWrap.appendChild(hint);
      wrap.appendChild(fieldsWrap);

      var current = null; // the chosen option (original values for diffing)
      function paintPhoneWarn() {
        var val = inputs.phone.value || '';
        var why = current ? phoneProblem(val) : '';
        inputs.phone.classList.toggle('is-invalid', !!why);
        phoneWarn.innerHTML = '';
        if (!why) { phoneWarn.style.display = 'none'; return; }
        var msg = document.createElement('span');
        msg.textContent = 'This phone number can’t go on the signature request — ' +
          why + '. Fix it here; the contact record is updated when you submit.';
        phoneWarn.appendChild(msg);
        // The stored number's own digits only while the input still shows
        // the stored value; once edited, only what was typed.
        var sugg = phoneSuggestion(val === current.phone ? current.phoneRawObj : null, val);
        if (sugg) {
          var use = document.createElement('button');
          use.type = 'button';
          use.className = 'scw-ops-modal-rcp-fix';
          use.textContent = 'Use ' + sugg;
          use.addEventListener('click', function () {
            inputs.phone.value = sugg;
            paintPhoneWarn();
            inputs.phone.focus();
          });
          phoneWarn.appendChild(use);
        }
        phoneWarn.style.display = 'block';
      }
      inputs.phone.addEventListener('input', paintPhoneWarn);
      sel.addEventListener('change', function () {
        current = null;
        for (var i = 0; i < options.length; i++) {
          if (options[i].id === sel.value) { current = options[i]; break; }
        }
        if (current) {
          rowEls.name.style.display  = current.nameIsObj ? 'none' : '';
          rowEls.first.style.display = current.nameIsObj ? '' : 'none';
          rowEls.last.style.display  = current.nameIsObj ? '' : 'none';
          inputs.name.value  = current.name  || '';
          inputs.first.value = current.first || '';
          inputs.last.value  = current.last  || '';
          inputs.email.value = current.email || '';
          inputs.phone.value = current.phone || '';
          fieldsWrap.style.display = 'block';
        } else {
          fieldsWrap.style.display = 'none';
        }
        paintPhoneWarn();
      });

      return {
        element:  wrap,
        select:   sel,
        required: !!config.required,
        requireEmail: config.requireEmail !== false,
        prefillReason: !!config.prefillReason,
        getValue: function () {
          if (!current) return null;
          var name = current.nameIsObj
            ? ((inputs.first.value || '').trim() + ' ' + (inputs.last.value || '').trim()).trim()
            : (inputs.name.value || '').trim();
          var email = (inputs.email.value || '').trim();
          var phone = (inputs.phone.value || '').trim();
          return {
            id:    current.id,
            name:  name,
            email: email,
            phone: phone,
            // Built from what is SENT, so a stored value that was fixed in
            // the modal (a garbled phone) never rides the payload's label.
            label: [name, phone, email].filter(Boolean).join(' — ').slice(0, 140) || current.id
          };
        },
        // What is wrong with the phone as it stands in the input ('' = fine).
        phoneProblem: function () { return current ? phoneProblem(inputs.phone.value) : ''; },
        // The contact RECORD's own phone is unusable — the fix typed here
        // must land in Knack before the CO goes out (Make reads the contact).
        storedPhoneBad: function () { return !!(current && phoneProblem(current.phone)); },
        focusPhone: function () { try { inputs.phone.focus(); } catch (e) { /* ignore */ } },
        // Write edited Name/Email/Phone back to the contact record via the
        // grid view (inline edit must be enabled on it). One record → one
        // PUT, no queue. Returns a promise that always resolves — { ok,
        // skipped } / { ok:false, status } — so the caller can wait for the
        // write. A 200 whose record still carries an unusable phone counts
        // as not saved (the column is not editable on the view). Never
        // rejects; capped at 12 s.
        saveEdits: function () {
          if (!current || !window.SCW || !SCW.knackAjax) return Promise.resolve({ ok: true, skipped: true });
          var data = {};
          var em = (inputs.email.value || '').trim();
          var pn = (inputs.phone.value || '').trim();
          if (current.nameIsObj) {
            // Person-name field — separate First/Last inputs write straight
            // into Knack's {first, last} shape; keep any stored title/middle.
            var f1 = (inputs.first.value || '').trim();
            var l1 = (inputs.last.value  || '').trim();
            if ((f1 !== current.first || l1 !== current.last) && (f1 || l1)) {
              var nameObj = { first: f1, last: l1 };
              if (current.nameRawObj && current.nameRawObj.title)  nameObj.title  = current.nameRawObj.title;
              if (current.nameRawObj && current.nameRawObj.middle) nameObj.middle = current.nameRawObj.middle;
              data[F.name] = nameObj;
            }
          } else {
            var nm = (inputs.name.value || '').trim();
            if (nm && nm !== current.name) data[F.name] = nm;
          }
          if (em !== current.email) data[F.email] = em;
          if (pn !== current.phone) data[F.phone] = pn;
          if (!Object.keys(data).length) return Promise.resolve({ ok: true, skipped: true });
          var rid = current.id;
          return new Promise(function (resolve) {
            var settled = false;
            function done(res) { if (!settled) { settled = true; resolve(res); } }
            setTimeout(function () { done({ ok: false, status: 'timeout' }); }, 12000);
            try {
              SCW.knackAjax({
                url: SCW.knackRecordUrl(config.view, rid),
                type: 'PUT',
                data: JSON.stringify(data),
                success: function (resp) {
                  if (F.phone in data && resp && typeof resp === 'object' &&
                      (resp[F.phone + '_raw'] != null || resp[F.phone] != null)) {
                    var back = resp[F.phone + '_raw'];
                    var backText = (back && typeof back === 'object')
                      ? String(back.formatted || back.full || '')
                      : stripHtml(back != null ? back : resp[F.phone]);
                    if (phoneProblem(backText)) {
                      console.warn('[scw-ops-stepper] contact phone PUT returned 200 but ' +
                        'the record still reads "' + backText + '" — is ' + F.phone +
                        ' inline-editable on ' + config.view + '?', rid);
                      done({ ok: false, status: 'not applied' });
                      return;
                    }
                  }
                  SCW.debug('[scw-ops-stepper] contact record updated:', rid, data);
                  done({ ok: true });
                },
                error: function (xhr) {
                  console.warn('[scw-ops-stepper] contact update failed (' +
                    (xhr && xhr.status) + ') — the webhook payload still ' +
                    'carries the edited values.', rid, data);
                  done({ ok: false, status: (xhr && xhr.status) || 0 });
                }
              });
            } catch (eAjax) {
              done({ ok: false, status: 0 });
            }
          });
        }
      };
    }

    var recipientPicker = buildRecipientPicker(opts.recipient);
    if (recipientPicker) card.appendChild(recipientPicker.element);

    // "Create an equipment order?" (2026-12-09) — opts.equipmentOrder = { linesView }.
    var equipToggle = null;
    if (opts.equipmentOrder && window.SCW && SCW.coEquipOrder) {
      equipToggle = SCW.coEquipOrder.buildToggle(
        SCW.coEquipOrder.countOnView(opts.equipmentOrder.linesView));
      card.appendChild(equipToggle.element);
    }

    // Branch / tech-group picker — MULTI-select checkbox list used by
    // Mark Ready when an armed survey will fire. Ops may send the survey
    // request to more than one subcontracting group, so this mirrors the
    // alt-bid survey picker's checkbox-list shape (and reuses its CSS).
    // Options are resolved by the CALLER (fireStep) so this stays dumb:
    //   opts.branchPicker = { question, required, options: [{id,label}] }
    // Chosen values ride on ctx.branches = [{ id, label }, …] — ALWAYS an
    // array (one or many) so Make parses one way.
    function buildBranchPicker(config) {
      if (!config || !Array.isArray(config.options) || !config.options.length) return null;
      var wrap = document.createElement('div');
      wrap.className = 'scw-ops-modal-submission';
      var q = document.createElement('div');
      q.className = 'scw-ops-modal-submission__q';
      q.textContent = config.question || 'Send the survey to';
      wrap.appendChild(q);
      var list = document.createElement('ul');
      list.className = 'scw-ops-modal-list';
      // Default selection — pre-check the option whose label matches
      // config.preselect (case-insensitive). Just a starting value: the
      // user can uncheck it or pick others freely.
      var pre = String(config.preselect || '').trim().toLowerCase();
      config.options.forEach(function (o) {
        var li = document.createElement('li');
        var lbl = document.createElement('label');
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.setAttribute('data-id', o.id);
        if (pre && String(o.label || '').trim().toLowerCase() === pre) {
          cb.checked = true;
        }
        var span = document.createElement('span');
        span.textContent = o.label;
        lbl.appendChild(cb);
        lbl.appendChild(span);
        li.appendChild(lbl);
        list.appendChild(li);
      });
      wrap.appendChild(list);
      return {
        element:  wrap,
        required: !!config.required,
        getValue: function () {
          var picked = list.querySelectorAll('input[type="checkbox"][data-id]:checked');
          var out = [];
          for (var i = 0; i < picked.length; i++) {
            var id = picked[i].getAttribute('data-id');
            for (var j = 0; j < config.options.length; j++) {
              if (config.options[j].id === id) { out.push(config.options[j]); break; }
            }
          }
          return out;
        }
      };
    }
    // Pending survey-request editor — Mark Ready serves the request's
    // details prefilled + editable so Ops can correct them before the
    // send. opts.requestEditor = { view, record: { id, values } }.
    // Same contract as the recipient picker's write-back: edits PUT to
    // the request record through the hidden grid view on submit
    // (fire-and-forget — the webhook payload carries the edited values,
    // so a failed sync never blocks the action).
    function buildRequestEditor(config) {
      if (!config || !config.record || !config.record.id) return null;
      var orig = config.record.values || {};
      // Person-name raw shape (when the model provided it) — drives the
      // First/Last split exactly like the recipient picker.
      var nameRaw   = config.record.nameRaw || null;
      var nameIsObj = !!nameRaw;
      var origFirst = nameIsObj ? String(nameRaw.first || '').trim() : '';
      var origLast  = nameIsObj ? String(nameRaw.last  || '').trim() : '';

      var wrap = document.createElement('div');
      wrap.className = 'scw-ops-modal-submission';
      var q = document.createElement('div');
      q.className = 'scw-ops-modal-submission__q';
      q.textContent = 'Survey request details — review & edit before sending';
      wrap.appendChild(q);

      // Read-only identity line: status + requested date.
      var ro = [];
      if (orig.status)    ro.push(orig.status);
      if (orig.requested) ro.push('Requested ' + orig.requested);
      if (ro.length) {
        var roEl = document.createElement('div');
        roEl.className = 'scw-ops-modal-req-ro';
        roEl.textContent = ro.join(' · ');
        wrap.appendChild(roEl);
      }

      var controls = {};
      function addRow(key, label, kind, initial) {
        var row = document.createElement('div');
        row.className = 'scw-ops-modal-req-row';
        var lab = document.createElement('label');
        lab.textContent = label;
        row.appendChild(lab);
        var ctl;
        if (kind === 'bool') {
          ctl = document.createElement('select');
          ['Yes', 'No'].forEach(function (v) {
            var o = document.createElement('option');
            o.value = v; o.textContent = v;
            ctl.appendChild(o);
          });
          ctl.value = /^yes$/i.test((initial || '').trim()) ? 'Yes' : 'No';
        } else if (kind === 'area') {
          ctl = document.createElement('textarea');
          ctl.value = initial || '';
        } else {
          ctl = document.createElement('input');
          ctl.type = kind;
          ctl.value = initial || '';
        }
        row.appendChild(ctl);
        wrap.appendChild(row);
        controls[key] = ctl;
      }
      // POC lives in the request's INPUT fields (the connection field is
      // typically blank) — a person-name raw gets First/Last inputs.
      if (nameIsObj) {
        addRow('pocFirst', 'POC first name', 'text', origFirst);
        addRow('pocLast',  'POC last name',  'text', origLast);
      } else {
        addRow('pocName',  'POC name',       'text', orig.pocName);
      }
      addRow('pocEmail',       'POC email',             'email', orig.pocEmail);
      addRow('pocPhone',       'POC phone',             'tel',   orig.pocPhone);
      addRow('pocAuthorized',  'POC can change scope',  'bool',  orig.pocAuthorized);
      addRow('badgingFlag',    'Badging / access reqs', 'bool',  orig.badgingFlag);
      addRow('badgingDetails', 'Badging details',       'area',  orig.badgingDetails);
      addRow('ppe',            'PPE required',          'bool',  orig.ppe);
      addRow('notes',          'Anything else',         'area',  orig.notes);

      var hint = document.createElement('div');
      hint.className = 'scw-ops-modal-rcp-hint';
      hint.textContent = 'Edits here update the survey request record when you submit.';
      wrap.appendChild(hint);

      function currentValues() {
        var out = { id: config.record.id };
        for (var k in controls) out[k] = (controls[k].value || '').trim();
        // Payload convenience: one joined name regardless of input shape.
        out.pocName = nameIsObj
          ? ((out.pocFirst || '') + ' ' + (out.pocLast || '')).trim()
          : (out.pocName || '');
        return out;
      }

      return {
        element: wrap,
        getValue: currentValues,
        saveEdits: function () {
          if (!config.view || !window.SCW || !SCW.knackAjax) return;
          var F = PENDING_REQ_FIELDS;
          var cur = currentValues();
          var data = {};
          // POC name — person-field object shape when the raw was one
          // (same contract as the recipient picker's write-back).
          if (nameIsObj) {
            if ((cur.pocFirst !== origFirst || cur.pocLast !== origLast) &&
                (cur.pocFirst || cur.pocLast)) {
              var nObj = { first: cur.pocFirst, last: cur.pocLast };
              if (nameRaw.title)  nObj.title  = nameRaw.title;
              if (nameRaw.middle) nObj.middle = nameRaw.middle;
              data[F.pocName] = nObj;
            }
          } else if (controls.pocName && cur.pocName &&
                     cur.pocName !== (orig.pocName || '').trim()) {
            data[F.pocName] = cur.pocName;
          }
          ['pocEmail', 'pocPhone', 'pocAuthorized', 'badgingFlag',
           'badgingDetails', 'ppe', 'notes'].forEach(function (k) {
            if (cur[k] !== (orig[k] || '').trim()) data[F[k]] = cur[k];
          });
          if (!Object.keys(data).length) return;
          SCW.knackAjax({
            url: SCW.knackRecordUrl(config.view, config.record.id),
            type: 'PUT',
            data: JSON.stringify(data),
            success: function () {
              SCW.debug('[scw-ops-stepper] survey request updated:',
                config.record.id, data);
            },
            error: function (xhr) {
              console.warn('[scw-ops-stepper] survey request update failed (' +
                (xhr && xhr.status) + ') — the webhook payload still ' +
                'carries the edited values.', config.record.id, data);
            }
          });
        }
      };
    }
    var requestEditor = buildRequestEditor(opts.requestEditor);
    if (requestEditor) card.appendChild(requestEditor.element);

    var branchPicker = buildBranchPicker(opts.branchPicker);
    if (branchPicker) card.appendChild(branchPicker.element);

    // Submission options — also-submit-to-Sales / Second Set / no.
    // Rendered ABOVE the note textarea so the operator picks a submit
    // target first; the textarea then surfaces only when a real
    // submission option is chosen (none-of-the-above hides it).
    var submissionGroup = buildRadioGroup(opts.submission);
    if (submissionGroup) card.appendChild(submissionGroup.element);

    // Optional single-line extra input — opts.po = { label, placeholder }
    // (issue-change-order: the client's PO #). Never required, never
    // gates submit; the trimmed value rides on ctx.po ('' when blank,
    // null when the modal has no PO field at all).
    var poInput = null;
    if (opts.po) {
      var poWrap = document.createElement('div');
      poWrap.className = 'scw-ops-modal-po';
      var poLbl = document.createElement('label');
      poLbl.className = 'scw-ops-modal-po__lbl';
      poLbl.textContent = opts.po.label || 'Client PO # (optional)';
      poInput = document.createElement('input');
      poInput.type = 'text';
      poInput.className = 'scw-ops-modal-po__input';
      poInput.placeholder = opts.po.placeholder || '';
      poInput.setAttribute('maxlength', '80');
      poInput.setAttribute('autocomplete', 'off');
      poLbl.appendChild(poInput);
      poWrap.appendChild(poLbl);
      card.appendChild(poWrap);
    }

    // Note input — placed AFTER submission. When a submission group
    // exists, hide by default ("No" is the default selection) and
    // toggle visibility as the operator picks a real submit option.
    // Optional `notePrompt` renders a small label above the textarea
    // (e.g. "Do you want to include a message with your submission?")
    // and shows/hides alongside the textarea.
    var notePromptEl = null;
    if (opts.notePrompt) {
      notePromptEl = document.createElement('div');
      notePromptEl.className = 'scw-ops-modal-note-prompt';
      notePromptEl.textContent = opts.notePrompt;
      card.appendChild(notePromptEl);
    }
    card.appendChild(ta);
    card.appendChild(err);

    // "<contact> approved by …": the audit line names the person (Approve without signature).
    if (recipientPicker && recipientPicker.prefillReason && recipientPicker.select) {
      var lastPrefill = '';
      recipientPicker.select.addEventListener('change', function () {
        var rec = recipientPicker.getValue();
        var cur = (ta.value || '').trim();
        if (!rec || !rec.name || (cur && cur !== lastPrefill)) return;
        lastPrefill = rec.name + ' approved by ';
        ta.value = lastPrefill;
      });
    }

    if (submissionGroup) {
      if (notePromptEl) notePromptEl.style.display = 'none';
      ta.style.display = 'none';
      err.style.display = 'none';
      var toggleNoteVisibility = function () {
        var v = submissionGroup.getValue();
        if (v) {
          if (notePromptEl) notePromptEl.style.display = '';
          ta.style.display = '';
          // focus only when transitioning from hidden→shown
          setTimeout(function () { try { ta.focus(); } catch (e) {} }, 0);
        } else {
          if (notePromptEl) notePromptEl.style.display = 'none';
          ta.style.display = 'none';
          err.style.display = 'none';
        }
      };
      for (var rIdx = 0; rIdx < submissionGroup.radios.length; rIdx++) {
        submissionGroup.radios[rIdx].addEventListener('change', toggleNoteVisibility);
      }
    }

    // ClickUp status — independent radio group, rendered beneath
    // submission. Selected value rides on ctx.clickupStatus.
    var clickupGroup = buildRadioGroup(opts.clickupStatus);
    if (clickupGroup) card.appendChild(clickupGroup.element);

    var actions = document.createElement('div');
    actions.className = 'scw-ops-modal-actions';

    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'scw-ops-modal-cancel';
    cancelBtn.textContent = 'Cancel';

    // Optional secondary action (used by the Publish step to offer
    // "Just Publish" alongside "Publish & Notify Sales").
    var secondaryBtn = null;
    if (opts.secondaryLabel) {
      secondaryBtn = document.createElement('button');
      secondaryBtn.type = 'button';
      secondaryBtn.className = 'scw-ops-modal-secondary';
      secondaryBtn.textContent = opts.secondaryLabel;
    }

    var submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'scw-ops-modal-submit';
    submitBtn.textContent = opts.submitLabel || 'Submit';

    actions.appendChild(cancelBtn);
    if (secondaryBtn) actions.appendChild(secondaryBtn);
    actions.appendChild(submitBtn);
    card.appendChild(actions);

    overlay.appendChild(card);
    document.body.appendChild(overlay);
    setTimeout(function () { ta.focus(); }, 30);

    function close() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }
    function setSubmitting(on, label) {
      submitBtn.disabled = !!on;
      submitBtn.textContent = on ? (label || 'Submitting…') : (opts.submitLabel || 'Submit');
      cancelBtn.disabled = !!on;
      if (secondaryBtn) secondaryBtn.disabled = !!on;
    }
    function showError(msg) {
      err.textContent = msg || 'Something went wrong.';
      err.style.display = 'block';
    }

    cancelBtn.addEventListener('click', close);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    document.addEventListener('keydown', function esc(e) {
      if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); }
    });
    // Required-recipient gate shared by both action buttons.
    function recipientOrBlock() {
      var rec = recipientPicker ? recipientPicker.getValue() : null;
      if (recipientPicker && recipientPicker.required && !rec) {
        showError('Pick who this should go to first.');
        return { blocked: true };
      }
      if (recipientPicker && recipientPicker.required && recipientPicker.requireEmail && rec && !rec.email) {
        showError("Add an email for this contact — the CO can't go out for signature without one.");
        return { blocked: true };
      }
      // A phone that is not a phone number (a data fragment in the
      // contact's Cell Phone) breaks the e-signature contract: never send it.
      var phoneWhy = (recipientPicker && rec && recipientPicker.phoneProblem)
        ? recipientPicker.phoneProblem() : '';
      if (phoneWhy) {
        showError('Fix the phone number before you submit — ' + phoneWhy + '.');
        if (recipientPicker.focusPhone) recipientPicker.focusPhone();
        return { blocked: true };
      }
      return { blocked: false, recipient: rec };
    }

    // Sync any Name/Email/Phone edits back to the contact record, THEN
    // submit: the write is awaited so the contact reads right by the time
    // the CO goes out. When the record's own phone was unusable, the
    // corrected number must land, or nothing is sent.
    function afterContactSave(rec, go) {
      if (!recipientPicker || !rec || !recipientPicker.saveEdits) { go(); return; }
      var mustLand = !!(recipientPicker.storedPhoneBad && recipientPicker.storedPhoneBad());
      var p = recipientPicker.saveEdits();
      if (!p || typeof p.then !== 'function') { go(); return; }
      setSubmitting(true, 'Saving contact…');
      p.then(function (res) {
        setSubmitting(false);
        if (mustLand && !(res && res.ok)) {
          var st = res && res.status;
          showError('Couldn’t save the corrected phone number to the contact' +
            (st ? ' (' + (typeof st === 'number' ? 'HTTP ' + st : st) + ')' : '') +
            '. Fix the Cell Phone on the contact record in Knack, then submit again.');
          return;
        }
        go();
      });
    }

    // Required-branch gate (Mark Ready with an armed survey). At least
    // one branch / tech group must be checked when the picker is required.
    function branchOrBlock() {
      var b = branchPicker ? branchPicker.getValue() : [];
      if (branchPicker && branchPicker.required && !b.length) {
        showError('Pick at least one branch / tech group for the survey first.');
        return { blocked: true };
      }
      return { blocked: false, branches: b };
    }

    submitBtn.addEventListener('click', function () {
      err.style.display = 'none';
      var gate = recipientOrBlock();
      if (gate.blocked) return;
      var bGate = branchOrBlock();
      if (bGate.blocked) return;
      // Sync any survey-request detail edits back to the request record.
      if (requestEditor) requestEditor.saveEdits();
      var notes = (ta.value || '').trim();
      if (opts.notesRequired && !notes) {
        showError((opts.notesLabel || 'A note') + ' is required.');
        return;
      }
      afterContactSave(gate.recipient, function () {
        onSubmit(notes, {
          setSubmitting: setSubmitting, showError: showError, close: close,
          mode: opts.primaryMode || null,
          submission:    submissionGroup ? submissionGroup.getValue() : null,
          clickupStatus: clickupGroup    ? clickupGroup.getValue()    : null,
          recipient:     gate.recipient || null,
          branches:      bGate.branches || [],
          surveyRequest: requestEditor ? requestEditor.getValue() : null,
          po:            poInput ? (poInput.value || '').trim() : null,
          equipmentOrder: equipToggle ? { create: equipToggle.value(), lines: equipToggle.count } : null
        });
      });
    });
    if (secondaryBtn) {
      secondaryBtn.addEventListener('click', function () {
        err.style.display = 'none';
        var gate = recipientOrBlock();
        if (gate.blocked) return;
        var bGate = branchOrBlock();
        if (bGate.blocked) return;
        if (requestEditor) requestEditor.saveEdits();
        var notes = (ta.value || '').trim();
        afterContactSave(gate.recipient, function () {
          onSubmit(notes, {
            setSubmitting: setSubmitting, showError: showError, close: close,
            mode: opts.secondaryMode || null,
            submission:    submissionGroup ? submissionGroup.getValue() : null,
            clickupStatus: clickupGroup    ? clickupGroup.getValue()    : null,
            recipient:     gate.recipient || null,
            branches:      bGate.branches || [],
            surveyRequest: requestEditor ? requestEditor.getValue() : null,
            po:            poInput ? (poInput.value || '').trim() : null
          });
        });
      });
    }
  }

  // Navigate up one level in Knack's hash-based route — strips the
  // last two hash segments (child-slug + child-id) so e.g.
  //   #…/build-sow/<sowId>/proposal/<sowId>
  // becomes
  //   #…/build-sow/<sowId>
  //
  // No reload and no banner: the pending flag we just wrote causes
  // ops-review-pill on the parent scene to render a grey "Processing…"
  // pill for this SOW. That's the visual cue. Polling over there
  // refreshes the underlying data (view_3325 + view_3885) as soon as
  // Make commits its writes, without ever replacing the whole page.
  function redirectToParent() {
    var hash = (window.location.hash || '').split('?')[0].replace(/\/+$/, '');
    var parts = hash.replace(/^#\/?/, '').split('/');
    if (parts.length >= 2) {
      parts.splice(-2, 2);
      window.location.hash = '#' + parts.join('/');
    } else {
      window.location.hash = '#';
    }
  }

  // localStorage key name used to signal same-origin tabs that an Ops
  // stepper action finished. workflow-stepper.js listens on the build
  // page and reloads when its own SOW id matches, so the user never
  // lingers on stale data after clicking Mark Ready from a new tab.
  var COMPLETION_SIGNAL_KEY_PREFIX = 'scw-ops-stepper-completed:';
  var PENDING_KEY_PREFIX           = 'scw-ops-stepper-pending:';

  function signalOpsStepperCompletion(sowId) {
    if (!sowId) return;
    try {
      // Value is just the timestamp — every write triggers a storage
      // event in other tabs even if the key already existed.
      localStorage.setItem(COMPLETION_SIGNAL_KEY_PREFIX + sowId, String(Date.now()));
      SCW.debug('[scw-ops-stepper] completion signal written:', sowId);
    } catch (e) { /* localStorage might be disabled; non-fatal */ }
  }

  // Mark the SOW's current step as "in flight" — Make has accepted the
  // webhook but hasn't finished yet. ops-review-pill reads this flag
  // and renders the pill in a grayed "Processing" state until field
  // values on the record catch up (polled via Knack.views.model.fetch)
  // or the 90s timeout lapses.
  function markStepPending(sowId, stepId) {
    if (!sowId || !stepId) return;
    try {
      localStorage.setItem(
        PENDING_KEY_PREFIX + sowId,
        JSON.stringify({ stepId: stepId, timestamp: Date.now() })
      );
      SCW.debug('[scw-ops-stepper] pending flag written:', sowId, stepId);
    } catch (e) { /* localStorage might be disabled; non-fatal */ }
  }

  // Close the current tab on success. The Ops list opens the proposal
  // page in a new tab (target="_blank"), so window.close() should work;
  // if the browser blocks it, fall back to redirectToParent after a
  // short delay so the user still ends up somewhere sensible.
  //
  // The setTimeout before window.close() is intentional: some browsers
  // Diagnostic hold — set localStorage.scwOpsStepperHold = '1' in the
  // console (then reload) to keep the tab AND the notes modal open after a
  // webhook fires. The normal flow closes the tab on success, which nukes
  // the DevTools Network capture with it — impossible to see whether the
  // POST actually reached Make. Delete the key to restore normal behavior.
  function diagnosticHold() {
    try { return localStorage.getItem('scwOpsStepperHold') === '1'; } catch (e) { return false; }
  }

  // miss the cross-tab storage-event IPC if the origin tab closes too
  // quickly after setItem. 150ms is plenty for the event to propagate.
  function dismissAfterSuccess() {
    setTimeout(function () {
      window.close();
      setTimeout(function () {
        // Still here? window.close() was blocked. Navigate up instead.
        redirectToParent();
      }, 300);
    }, 150);
  }

  // ── Webhook ──────────────────────────────────────────────
  // POST the payload as JSON. Resolves with {ok, status, data} where
  // `data` is the parsed JSON body (or null if the body isn't JSON).
  //
  // Uses $.ajax, not fetch() — every other Make-webhook caller in this
  // codebase does the same (bid-review/change-requests.js,
  // sales-change-request/submit.js, worksheet-v2/toolbar.js,
  // revision-accept-reject.js, etc.) because Make webhooks routinely
  // respond without CORS headers even though the request landed and the
  // scenario is running. XHR surfaces that as status 0, which every one
  // of those callers treats as success. fetch() has no equivalent
  // tolerance: the same CORS-blocked response makes it reject outright
  // with an opaque "TypeError: Failed to fetch" and no status — which is
  // exactly the unhelpful "Failed to fetch" alert Ops was hitting here.
  // Make's webhook gateway rejects request bodies over 5 MB with a 400
  // that carries no CORS headers — so from the browser it's status 0 /
  // "Failed to fetch", NO scenario run appears in Make's history, and
  // (worst) the status-0 tolerance below would report it as SUCCESS.
  // Confirmed live 2026-07-22: a 5,832,684-byte publish payload → 400
  // Bad Request at the gateway. Block over-limit sends up front with a
  // real error instead of letting them fail unreadably.
  var MAKE_BODY_LIMIT = 5 * 1024 * 1024;

  // Per-field byte breakdown of a payload, largest first. Logged on every
  // send (and embedded in the over-limit error) so when a payload is at or
  // over the cap we can see exactly which fields carry the weight.
  function payloadFieldSizes(payload) {
    var sizes = [];
    try {
      var keys = Object.keys(payload);
      for (var i = 0; i < keys.length; i++) {
        var v = '';
        try { v = JSON.stringify(payload[keys[i]]) || ''; } catch (e) { /* unserializable */ }
        sizes.push({ field: keys[i], bytes: v.length });
      }
      sizes.sort(function (a, b) { return b.bytes - a.bytes; });
    } catch (e) { /* diagnostic only — never block the send */ }
    return sizes;
  }

  function postWebhook(url, payload) {
    var body = JSON.stringify(payload);
    // Always log the outbound size + result — a publish payload carries the
    // full proposal HTML/JSON snapshot several times over, and an oversized
    // body dying mid-upload at the gateway looks identical to a CORS block
    // from the browser's side (no status, no Make run). The byte count in
    // the console is what tells those two failure modes apart.
    console.info('[SCW ops-stepper] POST ' + url + ' payloadBytes=' + body.length);
    var sizes = payloadFieldSizes(payload);
    if (console.table) console.table(sizes.slice(0, 15));

    if (body.length > MAKE_BODY_LIMIT) {
      var top = sizes.slice(0, 3).map(function (s) {
        return s.field + ' (' + (s.bytes / 1048576).toFixed(2) + ' MB)';
      }).join(', ');
      console.error('[SCW ops-stepper] BLOCKED: payload ' + body.length +
        ' bytes exceeds Make’s 5 MB webhook limit. Field breakdown logged above.');
      return Promise.resolve({
        ok: false,
        status: 413,
        body: '',
        data: {
          error: 'Publish payload is ' + (body.length / 1048576).toFixed(2) +
            ' MB — over Make’s 5 MB webhook limit, so the gateway would reject it ' +
            'and nothing would reach the scenario. Largest fields: ' + top +
            '. Screenshot the console table and report it so we can trim the payload.'
        }
      });
    }
    return new Promise(function (resolve) {
      $.ajax({
        url: url,
        type: 'POST',
        contentType: 'application/json',
        data: body,
        success: function (respBody, textStatus, xhr) {
          console.info('[SCW ops-stepper] webhook OK status=' + xhr.status);
          var data = null;
          try { data = respBody ? (typeof respBody === 'string' ? JSON.parse(respBody) : respBody) : null; } catch (e) {}
          resolve({ ok: true, status: xhr.status, body: respBody, data: data });
        },
        error: function (xhr) {
          console.warn('[SCW ops-stepper] webhook ERROR status=' + (xhr ? xhr.status : '?') +
            ' — status 0 means the browser never got a response (CORS-opaque reply, ' +
            'blocked request, or connection killed mid-upload)');
          if (xhr && xhr.status === 0) {
            resolve({ ok: true, status: 0, body: '', data: { success: true } });
            return;
          }
          var respBody = '';
          try { respBody = xhr.responseText || ''; } catch (e) { /* ignore */ }
          var data = null;
          try { data = respBody ? JSON.parse(respBody) : null; } catch (e) { /* not JSON */ }
          resolve({ ok: false, status: xhr ? xhr.status : 0, body: respBody, data: data });
        }
      });
    });
  }

  // Extract a user-facing error message from a webhook response. Used
  // when resp.data.success isn't truthy — prefers the server's error
  // string, falls back to a generic HTTP-status message.
  function webhookErrorMsg(resp, genericLabel) {
    if (resp.data && (resp.data.error || resp.data.message)) {
      return resp.data.error || resp.data.message;
    }
    if (resp.ok) return (genericLabel || 'Webhook') + ' returned a non-JSON or unexpected response.';
    return (genericLabel || 'Webhook') + ' returned HTTP ' + resp.status + '.';
  }

  function fireStep(step, btn) {
    var url = (window.SCW && SCW.CONFIG && SCW.CONFIG[step.webhookKey]) || '';
    if (!url || /PLACEHOLDER/.test(url)) {
      alert(step.label + ' webhook URL is not configured (' + step.webhookKey + ').');
      return;
    }
    // Steps that share a webhook with an existing flow and need their own
    // Make route before they are safe to fire (the scenario would run the
    // OTHER flow on the payload otherwise). Flip the flag in src/config.js
    // once the route exists.
    if (step.readyKey && !(window.SCW && SCW.CONFIG && SCW.CONFIG[step.readyKey])) {
      alert('"' + step.label + '" is not live yet — the Make route for it is not ' +
        'configured (' + step.readyKey + '). Nothing was changed.');
      return;
    }
    if (!getSourceRecordId()) {
      alert('Could not determine the SOW record ID from ' + SOURCE_VIEW + '.');
      return;
    }
    // Publish steps scrape the full proposal scene to build their
    // payload — block the click if the scene isn't done rendering yet.
    // Otherwise SCW.pdfExport.buildPublishPayload returns a half-loaded
    // payload (missing grids / extraFields) and Make chokes on it.
    var isPublishStep = step.id === 'publish-sow-tbd' ||
                        step.id === 'publish-gfe' ||
                        step.id === 'publish-final' ||
                        step.id === 'publish-proposal' ||
                        step.id === 'publish-co-preview' ||
                        step.id === 'approve-without-signature' ||
                        step.id === 'issue-change-order';
    if (isPublishStep &&
        window.SCW && SCW.pdfExport && typeof SCW.pdfExport.isPageReady === 'function' &&
        !SCW.pdfExport.isPageReady('scene_1096')) {
      alert('Page is still loading — please wait a moment, then try again.');
      return;
    }

    // ── Final-publish gate: sub-bid review must be completed first ──────────
    // The diff is only computable on the Bid Review page (orphans/bids aren't
    // reachable from here), but it's stamped onto the SOW's field_2941 — a
    // self-contained snapshot carrying the chosen basis bid + savedAt — which
    // DOES travel to this page. So we gate "Publish as Final" on that snapshot
    // being present + saved. Fail open: if field_2941 isn't projected onto
    // view_3861 yet, the gate stays inactive (add the field to activate).
    if (step.id === 'publish-final') {
      var gateReason = finalGateReason();
      if (gateReason) { alert('Can’t publish as final yet.\n\n' + gateReason); return; }
    }
    // A change order needs a deployment to change (never a client-side
    // guess: only a read that found zero deployment records refuses).
    if (CO_DEPLOY_STEPS[step.id]) {
      var coReason = coDeploymentBlockReason();
      if (coReason) { alert('Can’t issue this change order yet.\n\n' + coReason); return; }
    }
    // A survey send on this project may still be running in Make.
    if (SURVEY_BUILD_STEPS[step.id]) {
      var sbReason = surveyBuildBlockReason();
      if (sbReason) { alert('Please wait a few minutes.\n\n' + sbReason); return; }
    }

    // Mark Ready: say WHICH gesture this is. When a survey request is
    // armed (Pending Validation REQ on this SOW), validating ALSO sends
    // it — the modal gets an amber callout + a required branch picker.
    // When nothing is armed, a quiet info line says validation-only.
    if (step.id === 'mark-ready') {
      var armedN = armedSurveyCount();
      var overrides = {};
      if (armedN > 0) {
        var branchOpts = readBranchOptions();
        // Serve the pending request's details for review/edit before the
        // send (null when PENDING_REQ_VIEW isn't configured — fail open).
        var pendingReq = readPendingRequest();
        if (pendingReq) {
          overrides.requestEditor = { view: PENDING_REQ_VIEW, record: pendingReq };
        }
        overrides.title = 'Mark Ready — Send Pending Survey Request';
        overrides.banner = {
          tone: 'warn',
          text: 'A survey request is PENDING on this SOW — marking ready ' +
                'validates the SOW and immediately sends the survey request' +
                (branchOpts.length
                  ? ' to the branch(es) / tech group(s) you pick below.'
                  : '. (Branch picker view not configured — assignment ' +
                    'falls to the Make default.)')
        };
        if (branchOpts.length) {
          overrides.branchPicker = {
            question: 'Which branch / tech group should this survey go to?',
            required: true,
            preselect: DEFAULT_BRANCH_LABEL,
            options: branchOpts
          };
        }
      } else if (conditionMet({ field: 'field_2706', value: 'Yes' })) {
        // Survey requested on this SOW, but no PENDING request linked to
        // it: the send already happened (or the request is not linked to
        // this SOW). Say so — never offer a send with no request to send.
        var srs = projectSurveyIds();
        overrides.banner = {
          tone: 'info',
          text: 'Validation only. A survey is already requested on this SOW' +
                (srs.length ? ' (' + srs.join(', ') + ' on this project)' : '') +
                ' and no PENDING survey request is linked to it, so nothing ' +
                'will be sent. If a request still needs to go out, set its ' +
                'FLAG_status to PENDING and its REL_scope of work to this SOW first.'
        };
      } else {
        overrides.banner = {
          tone: 'info',
          text: 'Validation only — no survey request is pending. Sales will ' +
                'request the survey separately.'
        };
      }
      runNotesPromptAndFire(step, btn, url, null, null,
        { modal: overrides, armedCount: armedN });
      return;
    }

    // Steps that target a subset of surveys (Request Alt Bid) ask
    // the user to pick first, then fall through to the standard
    // notes prompt with the picked ids in scope.
    if (step.pickSurveys) {
      openSurveyPickerModal({
        title: 'Choose survey(s) for the alt bid',
        intro: 'Pick one or more subcontractors. The alt bid request will be sent to each selected survey separately.',
        submitLabel: 'Continue'
      }, function (selectedSurveyIds, surveyOptions) {
        runNotesPromptAndFire(step, btn, url, selectedSurveyIds, surveyOptions);
      });
      return;
    }

    runNotesPromptAndFire(step, btn, url, null, null);
  }

  function runNotesPromptAndFire(step, btn, url, selectedSurveyIds, surveyOptions, extra) {
    // Merge step-level submission options onto the modal opts so the
    // notes-prompt modal can render the radio group when present. Keeps
    // the data on the step (where the rest of the step config lives)
    // instead of cluttering step.modal. `extra.modal` (per-fire
    // overrides — e.g. Mark Ready's armed-survey banner/picker/title)
    // merges LAST so it wins over the static step.modal config.
    var modalOpts = $.extend({}, step.modal, {
      submission:    step.submission    || null,
      clickupStatus: step.clickupStatus || null,
      recipient:     step.recipient     || null,
      equipmentOrder: step.equipmentOrder || null
    }, (extra && extra.modal) || {});
    openNotesPromptModal(modalOpts, function (notes, ctx) {
      ctx.setSubmitting(true);
      setBtnLoading(btn, true);
      // mode is meaningful only when the user actually opted into a
      // submission. The publish-* steps set primaryMode='publish-and-notify'
      // on their modal so the Submit button has a default action, but if
      // the user picks "No — just publish" on the radio, ctx.submission
      // is null and 'publish-and-notify' would be misleading on the
      // payload. Null it out in that case so Make's scenario can read
      // payload.mode as the source of truth alongside payload.submission.
      var effectiveMode = (step.submission && !ctx.submission) ? null : ctx.mode;
      var payload = buildPayload(step, notes, effectiveMode);
      // Selected submission option ('sales' / 'second-set' / null).
      // Make's scenario branches on this — it's orthogonal to step.id
      // (which webhook to fire) and to mode (publish-and-notify, etc.).
      // A step with no submission radio can still force a default
      // (step.forceSubmission) — e.g. mark-ready always submits to Sales.
      // Chosen CO recipient (issue-change-order) — { id, name, label, email, phone }.
      // Make resolves the full contact record from the id; label/email are
      // convenience copies of what the picker showed.
      if (ctx.recipient)              payload.recipient = ctx.recipient;
      // Approval path + equipment order (2026-12-09): Make picks the notice wording on
      // approvalPath and calls 11.06 only when createEquipmentOrder is true.
      if (step.id === 'approve-without-signature') {
        payload.approvalPath = 'no-signature';
        payload.contactId   = ctx.recipient ? ctx.recipient.id : '';
        payload.contactName = ctx.recipient ? ctx.recipient.name : '';
        payload.createEquipmentOrder = !!(ctx.equipmentOrder && ctx.equipmentOrder.create);
        payload.equipmentOrderLines  = ctx.equipmentOrder ? ctx.equipmentOrder.lines : 0;
      } else if (step.id === 'issue-change-order') {
        payload.approvalPath = 'signed';
        payload.createEquipmentOrder = true;
      }
      // Client PO # (issue-change-order's optional input). Included even
      // when blank IF the modal had the field — a stable key ('' vs
      // missing) keeps the Make mapping unconditional.
      if (ctx.po != null)             payload.poNumber = ctx.po;
      if (ctx.submission)             payload.submission = ctx.submission;
      else if (step.forceSubmission)  payload.submission = step.forceSubmission;
      // Pending-survey context (mark-ready): how many Pending Validation
      // REQs this validation fires + the chosen branch / tech-group
      // targets. surveyBranches is ALWAYS an array (one or many) so
      // Make's activation branch parses one way. (Key renamed from
      // armedSurveyCount 2026-08-03, before any Make scenario consumed it
      // — "pending" is the locked vocabulary.)
      if (extra && extra.armedCount !== undefined) {
        payload.pendingSurveyCount = extra.armedCount;
        payload.surveyBranches     = ctx.branches || [];
        // The (possibly edited) request details as reviewed in the modal
        // — { id, pocAuthorized, badgingFlag, badgingDetails, ppe, notes }.
        // The record itself is also PUT-updated on submit; this copy means
        // Make never has to re-read mid-flight.
        if (ctx.surveyRequest) payload.surveyRequest = ctx.surveyRequest;
      }
      // ClickUp status update ('gfe-submitted' / 'final-bid-submitted' /
      // null). Independent of submission — the user can pick any combo.
      if (ctx.clickupStatus) payload.clickupStatus = ctx.clickupStatus;
      if (selectedSurveyIds && selectedSurveyIds.length) {
        payload.selectedSurveyIds = selectedSurveyIds;
        // Echo the labels Ops actually saw in the picker so Make
        // doesn't have to re-derive them when, e.g., posting a
        // confirmation Slack message.
        if (surveyOptions && surveyOptions.length) {
          var byId = {};
          for (var i = 0; i < surveyOptions.length; i++) byId[surveyOptions[i].id] = surveyOptions[i];
          payload.selectedSurveys = selectedSurveyIds
            .map(function (id) { return byId[id]; })
            .filter(Boolean);
        }
      }

      postWebhook(url, payload).then(function (resp) {
        // Accept either `success: true` or `status: 'accepted'` —
        // Make scenarios respond with one or the other depending on
        // how the acknowledgement was configured.
        var accepted = resp.data && (
          resp.data.success === true ||
          (typeof resp.data.status === 'string' &&
           resp.data.status.toLowerCase() === 'accepted')
        );
        if (!accepted) {
          throw new Error(webhookErrorMsg(resp, step.label + ' webhook'));
        }
        // Issue CO: stash WHO it went to, keyed by the CO record id —
        // co-stage-strip's Issued note reads this to render "issued to
        // X — have them check their email". Best-effort (same-browser
        // only); a Make-written Knack field would make it durable.
        if (step.id === 'issue-change-order' && ctx.recipient) {
          try {
            localStorage.setItem('scw-co-issued-recipient:' + getSourceRecordId(),
              JSON.stringify({
                name:  ctx.recipient.name  || '',
                email: ctx.recipient.email || '',
                at:    Date.now()
              }));
          } catch (eLs) { /* localStorage may be disabled; non-fatal */ }
        }
        // Mark Ready with a PENDING request: SECOND fire to the survey
        // activation scenario — minimal payload (request id + chosen
        // branch ids + sowId) so the send is independently retryable.
        // Awaited before the success flow so a failure is surfaced, but
        // it never rolls back the (already accepted) validation: on
        // failure we alert and continue. A bare Make webhook replies
        // 200 "Accepted" (non-JSON), so plain HTTP success counts.
        var secondFire = Promise.resolve();
        if (step.id === 'mark-ready' && extra && extra.armedCount > 0) {
          var actUrl = (window.SCW && SCW.CONFIG &&
                        SCW.CONFIG.MAKE_SEND_PENDING_SURVEY_WEBHOOK) || '';
          var reqId = (ctx.surveyRequest && ctx.surveyRequest.id) || '';
          if (!reqId) {
            var pr = readPendingRequest();
            reqId = (pr && pr.id) || '';
          }
          if (!reqId) {
            // 04.04 reads the request by this id (module 326) and stops
            // without it — a send with no id does nothing but look sent.
            console.warn('[scw-ops-stepper] no pending survey request id for SOW ' +
              getSourceRecordId() + ' — survey send skipped.');
            secondFire = Promise.resolve().then(function () {
              alert('The SOW was marked ready, but no survey was sent: no ' +
                    'PENDING survey request is linked to this SOW.\n\nIf one ' +
                    'should go out, set the request’s FLAG_status to PENDING ' +
                    'and its REL_scope of work to this SOW, then send it from Make.');
            });
          } else if (actUrl && !/PLACEHOLDER/.test(actUrl)) {
            markSurveyBuilding();
            secondFire = postWebhook(actUrl, {
              surveyRequestId: reqId,
              branchIds: (ctx.branches || []).map(function (b) { return b.id; }),
              sowId: getSourceRecordId()
            }).then(function (r2) {
              var ok2 = r2.ok || r2.status === 0 || (r2.data && (
                r2.data.success === true ||
                (typeof r2.data.status === 'string' &&
                 r2.data.status.toLowerCase() === 'accepted')));
              if (!ok2) {
                alert('The SOW was marked ready, but sending the pending ' +
                      'survey request failed: ' +
                      webhookErrorMsg(r2, 'Survey send webhook') +
                      '\n\nThe request was NOT dispatched — retry it from ' +
                      'Make or flag it to the team.');
              }
            });
          } else {
            console.warn('[scw-ops-stepper] MAKE_SEND_PENDING_SURVEY_WEBHOOK ' +
              'not configured — pending survey request ' + (reqId || '(unknown)') +
              ' was not dispatched.');
          }
        }
        return secondFire.then(function () {
          // Diagnostic hold: leave everything open and surface the raw
          // result so the Network tab / console stay inspectable.
          if (diagnosticHold()) {
            setBtnLoading(btn, false);
            ctx.setSubmitting(false);
            ctx.showError('[debug hold] webhook resolved status=' + resp.status +
              (resp.status === 0 ? ' (status 0 = no readable response — check the Network tab: did the POST row complete, CORS-error, or fail?)' : '') +
              ' — tab left open because scwOpsStepperHold is set.');
            return;
          }
          // Close the notes modal before navigating — the redirect is
          // just a hash change, it doesn't tear down body-level overlays.
          ctx.close();
          // Fire a cross-tab signal so the build page (if open in
          // another tab) reloads and doesn't show stale data.
          signalOpsStepperCompletion(getSourceRecordId());
          // Mark the step as pending so the parent page's next-step
          // pill renders grayed out until Make finishes flipping the
          // underlying field values.
          markStepPending(getSourceRecordId(), step.id);
          // Close this tab — the Ops list opened us in a new window,
          // so there's no reason to keep it around once the action
          // is done. Falls back to a parent-page redirect if the
          // browser blocks window.close().
          dismissAfterSuccess();
        });
      }).catch(function (e) {
        setBtnLoading(btn, false);
        ctx.setSubmitting(false);
        ctx.showError(
          (e && e.message) ? e.message : ('Network error: ' + e)
        );
      });
    });
  }

  function setBtnLoading(btn, on) {
    if (!btn) return;
    var icon = btn.querySelector('.scw-step-icon');
    if (on) {
      btn.classList.add('is-loading');
      if (icon) icon.innerHTML = SPINNER_SVG;
    } else {
      btn.classList.remove('is-loading');
      if (icon) icon.innerHTML = ZAP_SVG;
    }
  }

  // ── Render ───────────────────────────────────────────────
  function renderInto(host) {
    // Clear any previous render — the source view may re-render many times.
    var prev = host.querySelector('.' + BLOCK_CLS);
    if (prev) prev.remove();

    var block = document.createElement('div');
    block.className = BLOCK_CLS;

    var title = document.createElement('div');
    title.className = BLOCK_CLS + '__title';
    title.textContent = 'Ops Actions';
    block.appendChild(title);

    // CO mode: a change order renders ONLY the coOnly step(s); a base SOW
    // renders only the base steps. One filter instead of per-step
    // hideWhen edits, so the existing gate conditions stay untouched.
    var coMode = isChangeOrder();

    // Internal sub-bid review panel (diff + why Publish-Final is gated).
    // Not applicable to a CO — its sub pricing is reconciled on the CO
    // drafting page (co-stage-strip), not via the base-scope bid review.
    if (!coMode) {
      var zipNotice = buildZipNotice();
      if (zipNotice) block.appendChild(zipNotice);
      var sbNotice = buildSurveyBuildNotice();
      if (sbNotice) block.appendChild(sbNotice);
      scheduleSurveyBuildRelease();
      var subBidPanel = buildSubBidPanel();
      if (subBidPanel) block.appendChild(subBidPanel);
      scheduleAutoRecheck();
    } else {
      // A CO on a project with no deployment records cannot be issued.
      var coNotice = buildCoDeployNotice();
      if (coNotice) block.appendChild(coNotice);
      scheduleCoDeploymentCheck();
    }

    // Render every step in fixed order. Three possible states per step:
    //   hideWhen  matches → skip rendering entirely (step is inapplicable)
    //   completed matches → render with green-check + is-completed (done, not clickable)
    //   showWhen  matches → render clickable with circle icon
    //   otherwise         → render disabled with gray lock icon
    // Completed takes priority over showWhen so a finished step always
    // reads as "done" rather than as locked.
    STEPS.forEach(function (step) {
      if (coMode !== !!step.coOnly) return;   // CO ↔ base step sets are disjoint
      if (step.hideWhen && conditionMet(step.hideWhen)) return;

      var completed = step.completed ? conditionMet(step.completed) : false;
      var available = step.showWhen ? conditionMet(step.showWhen) : true;
      // Final-publish is additionally gated on the sub-bid review snapshot.
      var gateReason = '';
      if (!completed && available && step.id === 'publish-final') {
        gateReason = finalGateReason();
        if (gateReason) available = false;
      }
      if (!completed && available && coMode && CO_DEPLOY_STEPS[step.id]) {
        gateReason = coDeploymentBlockReason();
        if (gateReason) available = false;
      }
      if (!completed && available && SURVEY_BUILD_STEPS[step.id]) {
        gateReason = surveyBuildBlockReason();
        if (gateReason) available = false;
      }
      var locked    = !completed && !available;

      var el = document.createElement('a');
      el.href = 'javascript:void(0)';
      var cls = 'scw-step-action';
      if (step.tone) cls += ' scw-step-tone-' + step.tone;
      if (completed) cls += ' is-completed is-disabled';
      else if (locked) cls += ' is-disabled';
      el.className = cls;
      if (locked) el.setAttribute('title', gateReason || 'Not available for this SOW right now.');

      var icon = document.createElement('span');
      icon.className = 'scw-step-icon';
      icon.innerHTML = completed ? CHECK_CIRCLE_SVG
                     : available ? ZAP_SVG
                                 : LOCK_SVG;
      el.appendChild(icon);

      var titleEl = document.createElement('span');
      titleEl.className = 'scw-step-title';
      // Optional dynamic label (fn returning a string or null) — used by
      // mark-ready to telegraph "…Send Armed Survey Request".
      titleEl.textContent =
        (typeof step.dynamicLabel === 'function' && step.dynamicLabel()) || step.label;
      el.appendChild(titleEl);

      if (available && !completed) {
        el.addEventListener('click', function (e) {
          e.preventDefault();
          if (el.classList.contains('is-loading')) return;
          fireStep(step, el);
        });
      }
      block.appendChild(el);
    });

    host.appendChild(block);
  }

  function render() {
    var host = document.getElementById(HOST_VIEW);
    if (!host) return;           // view is hidden by role rule — nothing to do
    var sourceEl = document.getElementById(SOURCE_VIEW);
    if (!sourceEl) return;       // source not in DOM yet — wait for its render event
    renderInto(host);
  }

  // ── Bindings ─────────────────────────────────────────────
  function bind() {
    // The banner's Re-check — delegated once; the panel is rebuilt per render.
    if (document.documentElement && !document.documentElement.hasAttribute('data-scw-ops-recheck-bound')) {
      document.documentElement.setAttribute('data-scw-ops-recheck-bound', '1');
      document.addEventListener('click', function (e) {
        var b = e.target && e.target.closest && e.target.closest('[data-scw-ops-recheck]');
        if (!b) return;
        e.preventDefault();
        b.disabled = true; b.textContent = 'Re-checking…';
        recheckSource(function (ok) {
          var nb = document.querySelector('[data-scw-ops-recheck]');
          if (nb && !ok) { nb.disabled = false; nb.textContent = 'Re-check failed — try again'; }
        });
      });
    }
    $(document)
      .off('knack-view-render.' + HOST_VIEW + NS)
      .on('knack-view-render.' + HOST_VIEW + NS, function () { setTimeout(render, 200); });

    $(document)
      .off('knack-view-render.' + SOURCE_VIEW + NS)
      .on('knack-view-render.' + SOURCE_VIEW + NS, function () { setTimeout(render, 200); });

    $(document)
      .off('knack-view-render.' + PROJECT_ADDRESS_VIEW + NS)
      .on('knack-view-render.' + PROJECT_ADDRESS_VIEW + NS, function () { setTimeout(render, 200); });

    // A survey sent from another tab of this browser locks / unlocks here too.
    if (!window.__scwOpsSurveyBuildStorage) {
      window.__scwOpsSurveyBuildStorage = true;
      window.addEventListener('storage', function (e) {
        if (e && e.key && e.key.indexOf(SURVEY_BUILD_KEY_PREFIX) === 0) render();
      });
    }
    $(document)
      .off('knack-scene-render.any' + NS)
      .on('knack-scene-render.any' + NS, function () { setTimeout(render, 600); });
  }

  window.SCW = window.SCW || {};
  window.SCW.opsStepper = {
    // Re-read the SOW record this page's publish gate reads (tooling, tests).
    recheck: recheckSource,
    // The project-address zip lock on Publish Final ('' = not locked).
    zipBlockReason: projectZipBlockReason,
    // The no-deployment lock on Issue CO / Approve without signature
    // ('' = not locked; reads the last SCW.coDeployment.check result).
    coDeploymentBlockReason: coDeploymentBlockReason,
    // The survey-still-being-created lock on Request Alt Bid / Update
    // Subcontractor Bid Request ('' = not locked).
    surveyBuildBlockReason: surveyBuildBlockReason,
    markSurveyBuilding: markSurveyBuilding,
    // Pending survey requests Mark Ready would send (tooling, tests).
    armedSurveyCount: armedSurveyCount,
    setRecheckDelay: function (ms) { RECHECK_DELAY_MS = Number(ms) || RECHECK_DELAY_MS; },
    // The Issue CO recipient-phone check (tooling, tests).
    phoneProblem: phoneProblem,
    phoneSuggestion: phoneSuggestion,
    // Open the notes modal directly (tests drive the recipient picker).
    _openModal: openNotesPromptModal
  };

  injectStyles();
  bind();
  if (document.getElementById(HOST_VIEW)) setTimeout(render, 200);
})();
