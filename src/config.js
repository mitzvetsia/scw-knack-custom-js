// src/config.js
window.SCW = window.SCW || {};
// Knack's loader (main.js) logs a warning if window.SCW.init is missing.
// We don't actually use it — each feature initializes itself via IIFE —
// so expose a no-op stub purely to silence the console noise.
if (typeof window.SCW.init !== 'function') {
  window.SCW.init = function () { /* no-op */ };
}
window.SCW.CONFIG = window.SCW.CONFIG || {
  VERSION: "dev",
  // Client sign-off on photos (DOC_photos field_2860 QA_client sign off) is a
  // future-state idea: clients QA-ing photos as well as SCW. OFF (2026-11-19,
  // Lee: "What is this from the Deployment page?"): the stored value is ignored
  // everywhere in the bundle — no "Client signoff" chips in the photo QA window,
  // no "Client pending" chit, a photo is complete on SCW's Pass alone, and the
  // field is never written. true = the pre-11-19 behaviour.
  PHOTO_CLIENT_SIGNOFF: false,
  MAKE_PHOTO_MOVE_WEBHOOK: "https://hook.us1.make.com/7oetygbj2g2hu5fspgtt5kcydjojid81",
  // Fires when a user clicks an empty *required* photo card and picks a
  // file. The browser reads the file as base64 and POSTs to this hook.
  // Make's scenario should:
  //   1. Decode payload.dataBase64 into a binary file
  //   2. Upload it to Knack via REST API on the photo record
  //      (PUT /v1/objects/<photoObject>/records/<photoRecordId> with
  //       field_771 as a base64-encoded file upload)
  //   3. Return { success: true } when done (the browser doesn't wait —
  //      it polls the view until field_771 is populated, then re-renders)
  //   Request body (application/json):
  //   {
  //     photoRecordId: <24-char hex of the photo record being filled>,
  //     lineItemId:    <24-char hex of the line item the photo belongs to>,
  //     viewId:        <Knack view id where the upload was triggered>,
  //     filename:      <original file name from the browser>,
  //     mimeType:      <e.g. "image/jpeg">,
  //     sizeBytes:     <pre-base64 byte count, sanity check>,
  //     dataBase64:    <pure base64 string, no "data:..." prefix>,
  //     triggeredBy:   { id, name, email }
  //   }
  //   Response body — fire the "Webhook response" module AT THE END of
  //   the Make scenario (after the Knack upload module), so the browser
  //   waits for completion rather than polling:
  //     { "success": true }                           → stops polling,
  //                                                     one fetch to refresh
  //     { "success": false, "error": "human msg" }    → shows the error
  //                                                     verbatim on the card
  //   If Make 408s out (40s timeout) or no JSON body is returned, the
  //   client falls back to polling so a slow background upload still
  //   surfaces eventually.
  MAKE_PHOTO_UPLOAD_WEBHOOK: "https://hook.us1.make.com/6n07ovcxexg4ygckwh8scydh22n71s3o",
  // Closeout-deliverables doc upload (view_3940 .scw-cd-doc cards).
  // Fires when the user drags a file onto, or clicks, a missing doc
  // square.  Browser reads the file as base64 and posts:
  //   {
  //     kind:         'document',
  //     docRecordId:  <DOC record id, 24-char hex>,
  //     closeoutId:   <parent closeout record id>,
  //     viewId:       'view_3940',
  //     filename, mimeType, sizeBytes, dataBase64,
  //     triggeredBy:  { id, name, email }
  //   }
  // Make decodes base64 and uploads to Knack on field_68 of the DOC
  // record.  Response shape mirrors photo upload.  Same TODO note —
  // empty URL falls back to Knack's edit-form click navigation.
  MAKE_DOC_UPLOAD_WEBHOOK: "https://hook.us1.make.com/6n07ovcxexg4ygckwh8scydh22n71s3o",
  // Note: QA updates on doc cards go direct via the view-based PUT
  // endpoint (Knack's view_3941 — DOC_files inline-editable grid).
  // No webhook needed — see closeout-deliverables.js / saveQA().
  MAKE_DELETE_RECORD_WEBHOOK: "https://hook.us1.make.com/uyxdq04zudssvoatvnwywxcjxxil15q7",
  // Fires on "Clone SOW / Create Alternative SOW" button click. Expects:
  //   Request body:  {
  //     sourceRecordId:      <current SOW id from view_3827>,
  //     sowLineItemIds:      [ <record ids from view_3586> ],
  //     licenseRecurringIds: [ <record ids from view_3471> ],
  //     triggeredBy:         { id, name, email }
  //   }
  //   Response body: { success: true,  newSowId: "<hex>", newSowUrl: "<full URL>" }
  //             or:  { success: false, error: "<message>" }
  MAKE_DUPLICATE_SOW_WEBHOOK: "https://hook.us1.make.com/ysbsl1qw19vdhc6f3hpk8barcfk79puu",
  // Fires from the alternative-SOWs grid (view_3869) on the SOW page —
  // per-row "Add (N) unique items" / "Delete SW-x", or the bar's "Add unique
  // items from other SOWs" / "Consolidate K SOWs into this one"
  // (import-unique-items-btn.js). Two intents:
  //   share        — link uniqueItemIds onto the receiving SOW (append its id
  //                  to each item's field_2154, a multi-connection). The
  //                  source SOWs KEEP the items: one record on both SOWs.
  //                  deleteSourceIds is [].
  //   consolidate  — link EVERY unique item, then DELETE deleteSourceIds (==
  //                  sourceRecordIds). Knack drops a deleted record's
  //                  connections, so the items end up on the receiving SOW
  //                  only. The client offers this ONLY when no source SOW
  //                  has field_2706 (Survey Requested?) = Yes, and never
  //                  includes a change-order SOW (field_2952). In bulk mode
  //                  sourceRecordIds is every other SOW on the project, even
  //                  one with nothing unique to add.
  //   Request body:  {
  //     mode:                    'share' | 'consolidate',
  //     receivingRecordId:       <current SOW id>,
  //     sourceRecordId:          <row SOW id> | null  (null in bulk mode),
  //     sourceRecordIds:         [ <source SOW ids> ],
  //     uniqueItemIds:           [ <line item record ids being linked —
  //                                 already deduped, all NOT on receiving> ],
  //     deleteSourceIds:         [ <SOW ids to delete after linking — [] for
  //                                 share, == sourceRecordIds for consolidate;
  //                                 never a SOW with field_2706 = Yes> ],
  //     deleteSourceAfterImport: <bool — true iff deleteSourceIds non-empty>,
  //     bulk:                    <bool — true for the bar buttons>,
  //     triggeredBy:             { id, name, email }
  //   }
  //   Response body: { success: true,  imported: <count>, message?: "..." }
  //             or:  { success: false, error: "<message>" }
  MAKE_IMPORT_UNIQUE_ITEMS_WEBHOOK: "https://hook.us1.make.com/zqqc0kg10fsxmrwmr78hb9g4qqs9dutw",
  // Change-order adoption (worksheet-v2/co-adopt.js) — RETIRED 2026-07-23.
  // Adoption no longer goes through Make: it's a plain field_2154 union
  // (add the CO's SOW id to the line item's multi-SOW connection), done
  // client-side via view-scoped PUTs — the exact inverse of the CO
  // worksheet's unlink. The old MAKE_CO_ADOPT_ITEMS_WEBHOOK pointed at the
  // import-unique-items scenario, which never matched the adopt payload
  // and ACKed 200 without writing anything ("adds but doesn't add").
  // Change-order removal (worksheet-v2/co-remove.js): flag active project
  // install line items for removal on a CO. Unlike adoption, removal CREATES
  // records — one Remove line per install item (a SOW Line Item with
  // CO Action = Remove, Target install item → the install record, connected
  // to the CO via field_2154). The install record's own `Removed by CO` flip
  // defers to signature. Expected:
  //   Request body:  {
  //     changeOrderId:           <CO SOW id>,
  //     installItemIds:          [<DEVICE install rec ids — acted-on rows ONLY>],
  //     accessoryInstallItemIds: [<accessory install rec ids approved to ride>],
  //     items: [ { id: <device id>, accessoryIds: [<its approved accessories>] } ],
  //     removal: true, swap?: true, triggeredBy: {...}
  //   }
  //   Response body: { success: true, created?: <count>, message?: "..." }
  //             or:  { success: false, error: "<message>" }
  // ⚠ Shape change 2026-09-01: accessories are NO LONGER mixed into
  // installItemIds — the flat array lost which parent each accessory
  // belonged to, so their Remove lines couldn't carry the parent
  // connection. The scenario should now use ONE of:
  //   A (recommended, no searches): iterate `items[]` → create the device's
  //     Remove line → iterate that bundle's `accessoryIds` → create each
  //     accessory Remove line parented to the device's (field_2464 on the
  //     created line → the device Remove line, same as the old per-camera
  //     loop produced).
  //   B (matches the old loop): iterate `installItemIds` (devices) → search
  //     each device's accessories from Knack (install field_2853 = device)
  //     → FILTER to ids present in `accessoryInstallItemIds` → create their
  //     Remove lines inside the device's loop pass (parent preserved).
  // Either way accessories NOT in the approved set are left alone (the
  // remove confirm's checkbox unchecked = empty arrays). Single, bulk and
  // swap removes all fire this SAME shape (swap: true is informational —
  // the swap pairing lives on the created lines' field_2966 targets).
  // ⚠ The scenario must NOT also create Remove lines from the ADD webhook's
  // swap branch — the client always follows a swap's Add call with this
  // remove call; an add-scenario remove doubles every credit line.
  MAKE_CO_REMOVE_ITEMS_WEBHOOK: "https://hook.us1.make.com/yw3x0othv8k4guke6qx91iyo3q5hgnyy",
  // Change-order PRODUCT SWAP (worksheet-v2/co-remove.js fireSwapBatch) — NO
  // dedicated webhook: the gesture (single row or bulk) opens the bucket-
  // filtered product picker for the REPLACEMENT first, then drafts a linked
  // Remove + Add pair PER ITEM through the two EXISTING hooks, in this order:
  //   1. MAKE_CO_ADD_ITEMS_WEBHOOK — one call per item (sequential): the
  //      normal add payload with the install item's config cloned in and
  //      productIds = the REPLACEMENT product the user picked (the Add line
  //      is created with it directly — no post-edit step). The credited
  //      current product rides along as swapFromProductId /
  //      swapFromProductName (informational — the credit itself is the
  //      Remove line). PLUS the swap extras. The ADD scenario must, when
  //      swap=true:
  //        (a) map targetInstallItemId → field_2966 on the created device
  //            line — an Add carrying a target IS the pair marker;
  //        (b) iterate `swapAccessories` [{productId, productName,
  //            targetInstallItemId, qty}] creating one child Add line per
  //            entry — same creation steps as the normal accessory path
  //            (parented via field_2464 to the device Add) plus field_2966 =
  //            that entry's targetInstallItemId — so the CO shows the
  //            mounting being credited/re-added and the sub can price it;
  //        (c) skip any default-accessory auto-adds (accessoryIds arrives []
  //            — swap accessories come ONLY through swapAccessories; an
  //            untargeted accessory Add would double the mount at apply).
  //   2. MAKE_CO_REMOVE_ITEMS_WEBHOOK — ONE call for the whole batch,
  //      identical STRUCTURED payload to a plain removal (see the removal
  //      contract above): installItemIds = the successfully-added devices,
  //      each device's accessories under it in `items[]` /
  //      accessoryInstallItemIds, plus an informational swap:true. Add
  //      fires first because a lone target-linked Add is apply-safe, while
  //      a lone Remove would actually remove the item; an item whose Add
  //      failed is left OUT of the remove call so it stays live and
  //      untouched.
  // At SIGNATURE the apply scenario routes on "CO Action = Add AND
  // field_2966 populated" → IN-PLACE UPDATE of the targeted install
  // record's PRODUCT (nothing else — product-only at this stage; never
  // remove + create), and SKIPS any Remove whose target matches a swap-Add
  // (no field_2967 flip). That identity preservation is what keeps
  // photos/QA/history attached. See docs/change-orders.md.
  // Change-order ADD item (worksheet-v2/co-add-item-form.js): the custom
  // "Add line item(s)" modal fires this INSTEAD of the native DTO form. Make
  // creates SOW Line Item records DIRECTLY from the payload (no DTO staging
  // object) and connects them to the CO's SOW (field_2154 = coSowId). One
  // item per (product × MDF/IDF); qty/prefix/startNumber drive label
  // numbering the same way the old DTO scenario did. Expected:
  //   Request body: {
  //     coSowId, bucketId, bucketName,
  //     productIds: [...], accessoryIds: [...],
  //     mdfIds: [...],                 // [] when the bucket has no MDF field
  //     qty, prefix, startNumber,      // startNumber/prefix: cameras only
  //     existingCabling, exterior, plenum,   // cameras only (bool)
  //     serviceCost, description, notes,
  //     // Mounting Hardware bucket (594a94536877675816984cb9) only — the device
  //     // the hardware mounts, '' elsewhere:
  //     parentLineItemId,              // SOW line item → write it to the created
  //                                    // line's field_2464 (accessory parent) so
  //                                    // the bracket folds under its device
  //     parentInstallItemId,           // the install record when the device is
  //                                    // already installed (field_2819 of it is
  //                                    // parentLineItemId when view_4086 serves it)
  //     parentProductId, parentLabel, parentSource: 'co'|'install'|'',
  //     // Skip default-accessory auto-adds for this bucket (a bracket has none).
  //     triggeredBy: { id, name, email },
  //     origin: 'sub'|'ops',           // STRUCTURAL initiator: which page fired
  //                                    // the add — 'sub' = sub portal Manage CO
  //                                    // page (scene_1374/view_4112), 'ops' =
  //                                    // internal build-CO (scene_1362/view_4079).
  //                                    // Derived from the hosting deployment,
  //                                    // never from the user's email. Make
  //                                    // stamps authorship (Added-by-sub flag)
  //                                    // from this.
  //     originPage, originView, originScene   // human/debug context for origin
  //   }
  //   Response: 2xx = accepted (body optional; only {success:false}|{error} fails)
  MAKE_CO_ADD_ITEMS_WEBHOOK: "https://hook.us1.make.com/ae51ped3yu5m671mx3yvxqyk5r14wp9o",
  // Base-SOW ADD item (worksheet-v2/sow-add-item-form.js): the custom "Add to
  // Scope of Work" modal — gated to CONFIG.ALLOWED_EMAILS while it proves out
  // — fires this INSTEAD of the native DTO add forms (view_3329 / view_3748 /
  // view_3451). Make scenario 02.01 "SOW Line Item DTO (DUPE USING CUSTOM
  // MODAL)" is the DTO scenario remapped from the DTO record to this payload,
  // which therefore carries the DTO record's shape alongside readable keys:
  //   Request body: {
  //     sowId, sowIds: [...], projectId,          // page SOW first; projectId '' when
  //                                               // the route has no project segment
  //     bucketId, bucketName, productIds: [...], accessoryIds: [...], mdfIds: [...],
  //     qty, prefixId, prefix, startNumber, existingCabling, exterior, plenum,
  //     serviceCost, description, notes, triggeredBy: { id, name, email },
  //     origin: 'ops'|'sales', originPage, originView, originScene,
  //     // DTO mirror — connections as [{id, identifier}] under the DTO field key
  //     // the bucket used (products: field_2193 cam / 2194 networking / 2195 other
  //     // / 2224 license / 2248 assumptions / 2913 materials; MDF: field_2211
  //     // single / 2180 multi / 2250 optional), unused keys = []; plain inputs as
  //     // field_X + field_X_raw (field_2183 qty, 2184 start #, 2233 sub bid,
  //     // 2210 description, 2466 notes, 2462/2739/2740 flags as booleans).
  //     field_2223_raw, field_2182_raw, field_2206_raw, field_2241_raw, field_2181_raw, …
  //   }
  //   Response: 2xx = accepted (body optional; only {success:false}|{error} fails)
  MAKE_SOW_ADD_ITEMS_WEBHOOK: "https://hook.us1.make.com/rrypzupolck7mbov3gmiv8hbvnw5lns4",
  // SURVEY ADD item (worksheet-v2/sow-add-item-form.js in SURVEY mode — the
  // sub survey / bid worksheet view_3505, scene_1140): the same modal running
  // the survey DTO form's (view_3627) per-bucket rules, firing this INSTEAD of
  // the native "Add Survey/Bid Item" DTO form. Make scenario 05.01 "SURVEY
  // ITEM | Create from DTO (DUPE USING CUSTOM MODAL)" is the DTO scenario
  // re-triggered by this webhook (module 2 = the webhook, so every
  // `2.field_XXXX_raw` read resolves against this payload unchanged):
  //   Request body: {
  //     surveyRequestId, surveyRequest,            // the page's request (route
  //                                                // …/site-survey-request-details/<id>)
  //                                                // + its identifier when a loaded
  //                                                // view names it ('' otherwise)
  //     bidIds: [...], projectId,                  // bids picked (view_3507); the
  //                                                // request's project when a view on
  //                                                // the scene loads field_2346, else ''
  //     bucketId, bucketName, productIds, accessoryIds, mdfIds, qty, prefixId, prefix,
  //     startNumber, existingCabling, exterior, plenum,
  //     laborBid (= serviceCost), surveyNotes (= notes), description,
  //     sowId: '', sowIds: [], triggeredBy, origin: 'sub', originPage, originView, originScene,
  //     // survey DTO mirror (field_2426 request, field_2427 bids, field_2432 notes,
  //     // field_2233 labor bid, field_2185 pre-fix text, field_2246 unified product,
  //     // field_2181 project, field_2182 = []) + the shared DTO keys above
  //     field_2426, field_2426_raw, field_2427_raw, field_2223_raw, field_2432, field_2432_raw, …
  //   }
  //   Response: 2xx = accepted (body optional; only {success:false}|{error} fails)
  //   Live hook set 2026-10-09. Rollout: worksheet-v2/config.js view_3505
  //   sowAddModal.previewEmails — while set, only the listed users see the
  //   "(new)" button (the native Knack add link stays for everyone); delete the
  //   list to make the modal THE add button (requireWebhook still applies).
  MAKE_SURVEY_ADD_ITEMS_WEBHOOK: "https://hook.us1.make.com/3uiy5gytfxz8u12ffpenyt9824psxtlq",
  // Change-order sub-pricing loop (co-stage-strip.js). One scenario, the
  // payload's `mode` branches it:
  //   mode:'send'     → store payload.snapshot verbatim in the CO header's
  //                     `CO Sub Pricing Snapshot` field, set CO Status =
  //                     "Pending Sub Pricing", notify the sub (resolve off
  //                     the CO's bid-basis connection).
  //   mode:'nudge'    → re-send the notification only. No writes.
  //   mode:'sendback' → same writes as 'send' (fresh snapshot = the new
  //                     baseline ops just reviewed) + payload.note in the
  //                     notification.
  //   mode:'sub-submit' → the SUB hands their priced CO back: set CO Status
  //                     = "Ops Review", notify SCW ops (not the sub),
  //                     update both ClickUp task statuses, and post
  //                     payload.requestText (or requestHtml) as the "what
  //                     the sub submitted" comment on each task — that CU
  //                     comment IS the submittal record / tamper defense.
  //                     ⚠️ Do NOT write payload.snapshot to field_2972
  //                     (decided 2026-07-15): the field stays the SCW→sub
  //                     SEND baseline so the Ops-Review "what changed" diff
  //                     has something to compare the live lines against.
  //                     (The payload still carries snapshot = the submitted
  //                     values, in case a dedicated submittal field is
  //                     added later.)
  //   mode:'recall'   → NOTIFY-ONLY: tell the sub their pricing window
  //                     closed + update both ClickUp task statuses. The
  //                     status write (CO Status = "Draft") happens
  //                     CLIENT-SIDE before this fires — co-stage-strip.js
  //                     PUTs field_2953 through view_4092 (the field is on
  //                     that form, hidden). ⚠️ The Make recall branch must
  //                     NOT touch CO Status — a branch that wrote it back
  //                     overwrote the client PUT and made recall look
  //                     broken (2026-07-15). No snapshot write — any
  //                     pricing the sub already entered stays on the lines.
  //   ClickUp (send + sendback): update BOTH tasks' statuses — the
  //   subcontractor's task and our internal one — and post
  //   payload.requestText (or requestHtml where the surface renders HTML)
  //   as a comment on each, so the fixed record of exactly what was
  //   requested rides the tasks, not just Knack.
  //   Request body:  { changeOrderId, mode, snapshot?, note?, triggeredBy,
  //                    coNumber, coName,         // CU task lookup / naming
  //                    requestHtml, requestText  // fixed what-was-sent record:
  //                  }                           // self-contained HTML card
  //                                              // (inline styles — store as the
  //                                              // durable artifact) + plaintext
  //                                              // twin (for CU comments)
  //     snapshot = { sentAt, sentBy, lines: { <lineId>: { label, prefixId,
  //                  prefix, number, action, subBid, hrs, mat, fee, equip } } }
  //     (prefixId = Drop Prefix connection record id (field_2240);
  //      prefix/number = display text + drop # (field_1951);
  //      label = the computed drop label, e.g. "E-010")
  //   Response body: { success: true } or { success: false, error: "..." }
  MAKE_CO_SEND_TO_SUB_WEBHOOK: "https://hook.us1.make.com/vj5dai5w3k84m9xrd9f296wlqnr8oo4q",
  // Issue Change Order — fired by ops-stepper.js's CO-mode step
  // ('issue-change-order') on the proposal PREVIEW page (scene_1096), which
  // renders instead of the base publish steps when SOW Type (field_2952) =
  // "change order". ONE gesture, three Make-side writes (docs/change-orders.md
  // "Issue" verb): create the published proposal (type=CO), create the
  // esignatures contract + acceptance record (type=CO), set CO Status =
  // Issued. Payload = the SAME full publish shape as publish-final
  // (sourceRecordId, stepId:'issue-change-order', notes, sowFields,
  // sowLineItemIds, html/htmlPdf/json/totals/proposalAccessToken/Url, …)
  // plus changeOrderId (alias of sourceRecordId, matching the other CO
  // webhooks), recipient { id, name, label, email, phone }, and poNumber —
  // the OPTIONAL client PO # typed in the Issue modal ('' when left blank;
  // key present only on issue-change-order, whose modal has the input).
  // Make maps it onto the CO / invoice reference wherever needed.
  // ⚠️ Requires field_2952 on view_3861 for CO mode to activate.
  //   Response body: { success: true } or { success: false, error: "..." }
  // ⚠️ SHARED by TWO stepper actions — the scenario must route on
  // payload.stepId as its first step:
  //   'issue-change-order'  → full Issue: published record + esignatures
  //                           contract + acceptance + CO Status = Issued,
  //                           and flip any prior preview record to
  //                           Superseded (field_2658).
  //   'publish-co-preview'  → create the SOW_published proposals record
  //                           only (field_2680 html, field_2904 token,
  //                           field_2908 tokenized URL, field_2659
  //                           expiration, Type = change order, field_2658
  //                           = Published) and STOP — no contract, no
  //                           acceptance, no CO Status change.
  // Both ship the identical full publish payload (changeOrderId alias
  // included), so the record-creation modules are common and the branch
  // point is after them.
  MAKE_CO_ISSUE_WEBHOOK: "https://hook.us1.make.com/fwpbnldo3fkrywggxwu18qsh6ghgrg7w",
  // ── Quote expiration extensions: AE / Ops → SVS direct (2026-11-05, ClickUp 86ba5wg3f)
  // ONE scenario, router on payload.stepId. Posted by src/features/quote-extension.js
  // from the sales SOW page (scene_1116), the reconcile page (scene_1155) and the
  // Preview Proposal page (scene_1096). Make is the ONLY writer; the pages only
  // post and read the Builder fields below.
  //   SHARED STATE (Builder, created 2026-11-05): SOW header `STATUS_expiration extension`
  //   field_3314 (blank / Requested / Re-Pricing / Re-Price Requested) + `INPUT_requested quote expiration date`
  //   field_3315; bid package `FLAG_expiration extension requested` field_3316 (Yes/No) +
  //   `INPUT_requested expiration date` field_3317. Make writes all four at every turn.
  //   'request-extension'  (the AE's or Ops's ask):
  //       { stepId, sowId, proposalRecordId, requestedDate: 'M/D/YYYY', reason,
  //         currentQuoteExpiration: 'M/D/YYYY' | '', triggeredBy: { name, email },
  //         requestedBy: 'sales' | 'ops',
  //         requestText, requestHtml,            // the fixed record for the CU comments
  //         discontinuedProducts?: [{ id, name, count }], riskAcknowledged?: true }
  //         // the last two only when Ops requested over discontinued products
  //         // (sales is blocked client-side in that case — no Make-side check)
  //       Make: resolve the SOW's basis bid (field_2942) → its tech group
  //       (field_2954) → bid expiration (field_2635) and the deal's CU tasks
  //       (project field_1199 = the Install Work task; its SVS twin).
  //         no basis bid            → comment on the internal task, notify Ops,
  //                                   respond routedTo: 'ops' (nothing written)
  //         requested ≤ bid expiry  → extend at once: proposal field_2659 + SOW
  //                                   field_2135 = requestedDate; CU comment;
  //                                   notify the requester; respond routedTo: 'auto'
  //         requested > bid expiry  → SOW status = Requested + requested date; bid
  //         (or bid expiry blank)     flag = Yes + requested quote date; BOTH CU tasks
  //                                   Final Bid Submitted → Waiting on Bid (ONLY when the
  //                                   internal task is in Final Bid Submitted — any other
  //                                   status: comment, move nothing); request comment on
  //                                   both tasks (requestText / requestHtml verbatim, the
  //                                   discontinued warning included); custom notification
  //                                   to the sub with ONE link to their bid page; respond
  //                                   routedTo: 'svs'
  //   'confirm-extension'  (sub bid page, scene_1149 — the sub's answer):
  //       { stepId, bidPackageId, sowId, outcome: 'extend' | 'reprice' | 'decline',
  //         bidExpiration: 'M/D/YYYY' (extend only), note, triggeredBy }
  //       extend  → bid field_2635 = bidExpiration; quote = min(requested, bid date)
  //                 → proposal field_2659 AND SOW field_2135 in the same run; SOW status
  //                 blank, bid flag No; both CU tasks → Final Bid Submitted; comment both
  //       reprice → GATED on the quote's expiration (SOW field_2135, the proposal's
  //                 mirror; decided 2026-11-05 — "a sub saying they need to re-price
  //                 shouldn't automatically unlock it IF the associated proposal hasn't
  //                 actually expired yet"):
  //                 · quote already expired → bid status → Draft + unlock lines; SOW
  //                   status = Re-Pricing; bid flag No; both CU tasks (stay / go) → Waiting on
  //                   Bid — re-pricing is the sub's work (2026-11-05); one SVS-task comment
  //                   + Slack to the AE.
  //                 · quote still runs (or no date) → the bid stays LOCKED; bid flag No;
  //                   SOW status = Re-Price Requested; one SVS-task comment ("SCW decides")
  //                   + Slack to the AE: "Reopen bid for re-pricing" or "Keep quote as is".
  //   EVERY CU comment goes on the SVS task only (2026-11-05): an existing mirror automation
  //   copies SVS comments to the deal task ("New Coms with SVS, … says:"), so a comment on
  //   both doubled every line. One comment per click, worded for both readers.
  //                 The PUBLISH of the re-priced proposal (the publish scenario) sets the
  //                 SOW status back to blank.
  //   'reopen-reprice' (Ops, the held request goes ahead; also fired by the reconcile page's
  //                     native Reopen Bid when the SOW reads Re-Price Requested): the
  //                     expired-quote re-price sequence on the SOW's basis bid.
  //   'keep-quote'     (Ops, no re-price): SOW status blank, bid flag No, both CU tasks →
  //                     Final Bid Submitted; the sub is told the bid stays as submitted.
  //                     Both: { stepId, sowId, triggeredBy }.
  //       decline → quote unchanged; SOW status blank, bid flag No; both CU tasks →
  //                 Final Bid Submitted; comment both; notify the requester + Ops
  //   'nudge-extension'  → re-send the sub's notification; comment.
  //   'cancel-extension' → SOW status blank, bid flag No, both CU tasks → Final Bid
  //                        Submitted; comment both.  Both: { stepId, sowId, triggeredBy }.
  //   No CU status is stashed: an extension is only ever requested from Final Bid
  //   Submitted, so every close returns there; a re-price keeps the tasks in Waiting on Bid
  //   (the sub's resubmission moves them on as any bid submission does).
  //   Response: { success: true, routedTo: 'svs' | 'ops' | 'auto', message }
  //          or { success: false, error }. A bare 200 / CORS-opaque reply counts
  //          as delivered (routedTo unknown → the card says "awaiting a reply").
  // Notification content (Make): project number FIRST, client, SOW number, bid
  // BD-n + friendly name, current bid expiration, requested quote date, the
  // requester's reason (and the discontinued warning when present), the one link
  // to the bid page.
  // PLACEHOLDER = the request buttons are hidden (localStorage.scwQuoteExtPreview =
  // '1' shows them for QA) and the sub card still renders but reports an
  // unconfigured hook on send.
  MAKE_QUOTE_EXTENSION_WEBHOOK: "https://hook.us1.make.com/axjcf4kfmwvsqc8wjqfpuf6lg6gjzp0m",
  // 07.07 | SOW | Sales confirms Scope of Work -> Prepare Bid (not a revision) — POST
  //   { action: 'confirm-scope', sowId, sowLabel, fingerprint, lineItemCount,
  //     confirmedBy: { id, name, email }, confirmedAt (ISO), note, pageUrl }
  // Make: writes field_3327 (DATE_scope confirmed) / field_3328 (by) / field_3329
  // (version = fingerprint) on the SOW and answers { ok: true, … }; then moves the
  // deal task Sales Bid Review -> Prepare Bid (only from Sales Bid Review), posts a
  // ClickUp comment and a #installation-deals thread message tagging the PM. No
  // revision record, nothing to the sub. Button: sales-change-request/confirm-scope.js.
  MAKE_CONFIRM_SCOPE_WEBHOOK: "https://hook.us1.make.com/rbpfu616orjob37srvbof58hobigzn7j",
  // ── MDF/IDFs at the SITE (docs/locations.md, 2026-11-10) ─────────────────
  // Used only on the site route (mdf-site-route.js / mdf-site-tools.js), which is in preview.
  // 22.02 | MDF-IDF | MDF/IDF create, ensure default, list (webhook) — POST
  //   { action: 'create' | 'ensure-default' | 'list', projectId, surveyRequestId?, type: 'HEADEND' |
  //     'IDF', number? (IDF; blank = next free at the site), name?, notes?, lifecycle? ('approved'
  //     default; 'proposed' for a sub), triggeredBy?, source? }
  //   Make reads the project's Site (field_1259) and answers JSON: create → { ok, created, id,
  //   number, type } | 409 { ok:false, error:'number-taken', message } | 422 { ok:false,
  //   error:'no-site' }; ensure-default → { ok, created, id, ids: 'a,b' } (the site's live HEADENDs,
  //   one created only when there is none); list → { ok, siteId, closets: [{ id, type, number, name,
  //   label, display, lifecycle, projectId, projectName, photos, surveyRequests, seq, notes }] }.
  //   The sub's survey page (mdf-site-tools survey mode, 2026-11-12) sends surveyRequestId (Make reads
  //   the project off the request — projectId may be blank there; 422 no-project when it has none),
  //   surveyRequest (label), numberScope: 'project' (## numbered / checked on the project, not the
  //   site), surveyNotes (a stamped "[MM/DD/YYYY · SR1145] text" entry → field_2457) and lifecycle
  //   'proposed'; the patched 22.02 answers surveyNotesSaved: true (absent = the page appends it).
  //   v4 "no-site create" (2026-11-19): a create on a project with NO Site is no longer refused —
  //   the MDF/IDF is made on the project alone (no field_2848), numbered and checked on the project,
  //   and the reply adds siteMissing: true. Every call for a project that HAS a Site first gives
  //   that Site to the project's MDF/IDFs that have none. list / ensure-default still answer 422
  //   no-site; a 22.02 older than v4 answers it for a create too (the window then follows the
  //   page's native add form when one is there).
  MAKE_MDF_IDF_WEBHOOK: "https://hook.us1.make.com/16im79b6xkk64bf4tmzu3orj6vkv9udk",
  // 22.03 | MDF-IDF | MDF/IDF merge -> move connected records to keeper — POST
  //   { runId, keeperId, loserIds: [ids], keeperLabel?, loserLabels?, projectId?, triggeredBy?, source? }
  //   v2 (2026-11-11): merges at different sites run in parallel; one per site (CORE_site
  //   "SYS_merge lock"). Answers at once: 200 { ok, started, runId, losers, siteId } |
  //   409 { ok:false, error:'busy', runId, since (epoch s), by, keeperId } (another merge holds the
  //   site) | 409 { error:'keeper-merged' } | 422 { error:'no-site' }. Progress on the keeper's
  //   "SYS_merge progress" (step 8 = done). v1 (sequential, no reply) is still understood.
  MAKE_MDF_MERGE_WEBHOOK: "https://hook.us1.make.com/nun7zdr15ewlmmxryd74h6ujy3aeb1qe",
  // ── The two NO-E-SIGNATURE accepted paths (2026-10-01) ─────────────────
  // Both are stepId routes on the Issue scenario (13.03). Where the truth
  // lives: the SOW's CO Status is the STAGE only — every accepted path
  // writes the single value "Accepted". Billability / signature / reason
  // live on the ACCEPTANCE (object_62) as flags Make stamps at creation:
  //   field_2766 FLAG_agreement signed            e-sign only (13.06b [15]
  //                                               must map it from payload
  //                                               `signed`, default true)
  //   field_3309 FLAG_approved without signature  Yes on both paths below
  //   field_3310 FLAG_not billable                Yes on the not-billable path
  //   field_3311 INPUT_approved not billable reason  payload.reason
  // 13.06b's invoice gate should read the Acceptance's field_3310 (not the
  // SOW status); 13.06b [169] (SOW status write) is retired — each route
  // in 13.03 / the signed scenario writes "Accepted" itself.
  //
  // "Authorize as not billable" (co-stage-strip.js, fired from the CO
  // drafting page, NOT the preview page) — stepId 'authorize-not-billable',
  // reduced payload built on the CO page:
  //   { stepId, recordId, changeOrderId, sourceRecordId, isChangeOrder: true,
  //     notBillable: true, signed: false, reason, notes, status: "Accepted",
  //     coNumber, coName, html, htmlPdf, plaintext,
  //     installationTotal: 0, equipmentTotal: 0, grandTotal: 0, totals,
  //     jsonString, triggeredBy }
  //   (recordId / sourceRecordId / htmlPdf / jsonString / plaintext / the
  //   three totals are the keys 13.03's trunk reads for every stepId —
  //   modules 11, 23, 100, 104.)
  //   html/htmlPdf = INTERNAL authorization card (sub labor + equipment +
  //                  the reason) — store as the Proposal's document, never
  //                  mint a customer token/link for it
  //   jsonString   = raw-only `{ sowRecordId, view_3896: [...] }` from
  //                  view_4079's records — same shape/key as the preview page
  //   totals       = { lines:{adds,removals}, subLabor:{adds,removals,net},
  //                    equipment:{adds,removals,net} }
  // Route: Proposal (Type CO, no token) → Acceptance (Type CO, field_3309 =
  // Yes, field_3310 = Yes, reason) → CO Status "Accepted" → notify sub
  // ("approved, pricing stands") + ClickUp → call 13.06b exactly as the
  // signed scenario does (its invoice gate skips on field_3310).
  // ⚠ READY FLAG: until the route exists, the Issue scenario would run the
  // FULL Issue flow (contract sent) on this payload — so the button refuses
  // to fire while this is false. Flip to true once the route is live.
  CO_AUTHORIZE_NOT_BILLABLE_READY: true,    // flipped 2026-10-01 — 13.03 route 2 exists
  // "Close change order…" (co-stage-strip.js, ops CO page; 2026-12-29) →
  // Make 13.07 "CHANGE ORDER | Close (withdrawn / rejected by SCW /
  // declined by client)" (scenario 5137157). Payload:
  //   { stepId: 'close-change-order', changeOrderId, coNumber, coName,
  //     previousStatus, closeAs: 'withdrawn'|'rejected'|'declined',
  //     closeLabel: 'Withdrawn'|'Rejected by SCW'|'Declined by client',
  //     status: 'Void'|'Declined', note, withdrawAgreement (was Issued),
  //     sendToSub (the Sub has seen it), projectId, closedBy {name,email},
  //     source, sentAt }
  // Make: refuses an Accepted CO (409 { ok:false, error:'accepted' });
  // else writes field_2953 + field_3331 reason / field_3332 by / field_3333
  // date, answers 200 { ok:true, status }, withdraws every unsigned
  // eSignatures agreement on the CO's proposals, comments on the SVS task
  // ("CLOSED … do not do this work", only when sendToSub) and the SCW task,
  // and posts in the project's Slack thread tagging the PM.
  MAKE_CO_CLOSE_WEBHOOK: "https://hook.us1.make.com/b5ismce7nu55h5h9k8wce5dgma9t96pn",
  // Logins that see the Close button while 13.07 is being tried. Empty =
  // every ops login on the CO page.
  CO_CLOSE_PREVIEW_EMAILS: ['micah.shearer@getscw.com', 'jon.carter@getscw.com'],
  // "Withdraw acceptance…" (acceptance-withdraw.js, the acceptances card on
  // DEPLOY, view_3914; 2026-12-30). One POST per click; Make re-checks the
  // record, withdraws the eSignatures request, voids the UNPAID Xero
  // invoices, writes field_3334 FLAG_withdrawn / field_3335 reason /
  // field_3336 date / field_3337 by, moves a CO back to SCW Review only when
  // it was the CO's current issue, and posts in the project's Slack thread.
  // Make 13.08 (scenario 5139664).
  // Never emails the client or tells the Sub. Payload + reply: see the
  // module header. PLACEHOLDER = no button anywhere.
  MAKE_ACCEPTANCE_WITHDRAW_WEBHOOK: "https://hook.us1.make.com/ejb2hknoowo6u7z9secpso2gtzx8wyss",
  // Logins that see the button while it is tried. Empty = every ops login.
  ACCEPTANCE_WITHDRAW_PREVIEW_EMAILS: ['micah.shearer@getscw.com'],
  // "Approve without client signature" (ops-stepper.js, preview page) —
  // stepId 'approve-without-signature', the normal FULL Issue publish
  // payload (html, htmlPdf, jsonString, invoiceItems, totals …) plus
  //   { noSignature: true, signed: false, billable: true, notBillable: false,
  //     reason, notes, status: "Accepted" }
  //   — no recipient, no scopeOfWorkDocumentElements consumer. Always
  //   billable: the not-billable path has its own button on the CO page.
  // Route: Proposal (Type CO, published + customer token) → Acceptance
  // (Type CO, field_3309 = Yes, field_3310 = No, reason) → CO Status
  // "Accepted" (skips Issued) → the SIGNED scenario's downstream: Xero
  // invoice, 13.06b true-up, sub + ClickUp.
  // ⚠ READY FLAG: same reason as above.
  CO_APPROVE_WITHOUT_SIGNATURE_READY: true,    // flipped 2026-10-01 — 13.03 route exists
  // EQUIPMENT ORDER + CONTACT on every CO approval (2026-12-09, SW2188CO — 11.06 reordered
  // nothing only because the not-billable acceptance had no contact):
  //   approvalPath          'signed' (Issue) | 'no-signature' | 'not-billable'
  //   createEquipmentOrder  true | false (Issue always true). 13.03 passes it on to 13.06b, whose
  //                         [330] calls 11.06 unless it reads false (the signed path sends none =
  //                         order); on false 13.03 appends " · No equipment order" to the reason.
  //   equipmentOrderLines   the lines 11.06 would order, counted on the page (co-equipment-order.js)
  //   contactId / contactName  the approving client contact (no-signature, required) or the
  //                         ship-to contact (not-billable, only when ordering) → acceptance
  //                         field_1089 (13.03 [234] / [251]; patched live 2026-12-09).
  // Fires from the published CO page (scene_1279 AND the public token
  // page snippet) when a client clicks "Request the signature copy" on
  // a PRE-ISSUE CO preview. Minimal notify payload:
  //   { source, publishedProposalId, proposalName, coStatus, pageUrl }
  // The scenario just pings ops (Slack/email) to run Issue from the
  // preview page. The CTA hides while this is blank, so the preview
  // banner ships safely before the scenario exists.
  MAKE_CO_SIGNATURE_REQUEST_WEBHOOK: "",
  // SCW logo for generated documents (SOW PDF, Location Approval Form,
  // questionnaire printable). The old /pub/media/... path 404s; this is the
  // storefront's image endpoint over the S3 asset. Make's 11.05 templates
  // carry the same URL — change both together.
  SCW_LOGO_URL: "https://www.getscw.com/_next/image?url=https%3A%2F%2Fscw-commerce-media.s3.amazonaws.com%2Fpub%2Fmedia%2Flogo%2Fstores%2F1%2Flogo-scw.jpeg&w=256&q=75",
  // Fires on the "Request Validation & Add as Alternative Bid to Survey"
  // stepper action (state 3 of the gating model — sibling SOW has the
  // survey; docs/project-stage-workflow.md). Payload now carries stepId
  // ('request-alternative-proposal') + actionLabel so the scenario can also
  // treat it as a validation request for this SOW. Expects:
  //   Request body:  { sourceRecordId, stepId, actionLabel, notes, account,
  //                    project, projectName, triggeredBy }
  //   Response body: { success: true, message?: "..." }
  //             or:  { success: false, error: "<message>" }
  MAKE_REQUEST_ALT_PROPOSAL_WEBHOOK: "https://hook.us1.make.com/r84mgo96cdsq3kox3y6lj0im6b7ovme2",
  // Fires on the "Request Survey Bid Updated to Match SOW" stepper action
  // (state 4 — survey on THIS SOW, changes queued since; the sales-side
  // mirror of Ops's Update Subcontractor Bid Request). Same payload shape
  // as the alt-proposal action (stepId = 'request-bid-update-to-match').
  // ⚠️ PLACEHOLDER — point at the real Make scenario before enabling in
  // production; the button alerts "not configured" until then.
  MAKE_REQUEST_BID_UPDATE_WEBHOOK: "PLACEHOLDER",
  // Fires from the Agreements & Invoices panel (acceptance-card.js) to ask
  // Make whether the deal is ready to greenlight for install. Two entry
  // points, both OPTIONAL — nothing fires unless the user asks for it:
  //   1. a checkbox in the signed-agreement uploader — ticked by default,
  //      shown BEFORE anything runs, fires as part of the same Upload
  //      click (source: 'agreement-upload'), and
  //   2. the row's standalone "Check greenlight" button
  //      (source: 'manual'), shown once an agreement is on file.
  // Payload:
  //   Request body:  { acceptanceRecordId, proposalId, proposalLabel,
  //                    agreementSigned, paymentReceived, approvedForTerms,
  //                    source, pageUrl, triggeredBy }
  //   Response body: { success: true, greenlit?: bool, message?: "..." }
  //             or:  { success: false, error: "<message>" }
  // A bare HTTP 200 (Make's "Accepted" ack when the scenario runs past the
  // 40s webhook-response window) counts as "check started" — the panel
  // refetches so any flags the scenario flips show up on their own.
  // Blank/PLACEHOLDER hides the row button and drops the uploader's
  // checkbox, so the panel degrades to a plain file upload.
  // ── Shipments re-check (deploy page → OMS reconcile) ────────────────
  // Fired by the "Re-check shipments" button in the Installation tile's
  // shipments drawer (shipments-tray.js). The scenario pulls the OMS and
  // reconciles it against what Knack already holds, creating records for
  // orders it doesn't recognize and flagging ones that no longer resolve
  // ("Missing in OMS"). The payload carries everything the page knows so
  // the scenario needn't re-query Knack first:
  //   { project_recordID, source: 'deploy-page', requestedAt,
  //     projectNo:   '62489857827',                     // the shared token
  //     references:  [ { reference, sowRef, projectNo, sow, quote,
  //                      acceptanceId?, signed?, sowRecordId? } ],
  //     referencesMissingQuote: bool,   // no reference has a proposal no
  //     sows:        [ { id, sowId } ],                 // All Associated SOWs
  //     acceptances: [ { id, proposal, signed } ],      // accepted proposals
  //     shipments:   [ { id, orderNo, omsOrderId, syncState, lastSynced } ] }
  // An order ties to a project directly OR through an accepted proposal,
  // so both sides of the match ship. `shipments` is what we already hold —
  // the list to diff against.
  //
  // ⚠️ `references` is the key to matching ShipEdge. Its Orders API has NO
  // contains / LIKE / keyword filter on reference_number — only an exact
  // lookup (GET /apirest/v4/oms/orders/{ref}?identify_by=order_reference)
  // or a date-windowed list you filter client-side. ShipEdge carries our
  // linkage in the order reference, shaped
  //   <project no>-SW<sow no> | <quote no>   e.g.
  //   62489857827-SW1454 | 20260910-11567
  // which is exactly the published proposal's identifier. So the page
  // builds every reference an order for this project could carry and
  // ships them: hit the exact endpoint once per `reference` (and per
  // `sowRef` for an order raised with no quote behind it) instead of
  // paging the order history. `projectNo` is the one token they all
  // share — the needle for a contains pass over a list windowed by the
  // newest `lastSynced`, which is the only way to catch an order somebody
  // typed into ShipEdge by hand.
  //
  // The reference is the PUBLISHED PROPOSAL's identifier, "<SOW id> |
  // <proposal no>", and it should sit on every accepted acceptance. Which
  // connection projects it onto a given grid is a Builder decision, so the
  // page finds it BY SHAPE across both acceptance grids and the SOWs
  // rather than trusting one field key (on a live project the acceptance's
  // own field_2755 rendered empty and the quote went missing).
  // `referencesMissingQuote: true` means not one reference carries a
  // proposal number — the proposal isn't linked on this project, so only
  // the date-windowed contains pass can match, and the run should say so
  // rather than reporting clean. Response: 2xx (body optional; only
  // {success:false} fails). A blank / PLACEHOLDER url makes the button
  // report "Re-check not configured" and fire nothing.
  MAKE_SHIPMENTS_RESYNC_WEBHOOK: "https://hook.us1.make.com/dbrdngn246t4m6nebqyhrhlua1w7ew1q",

  MAKE_GREENLIGHT_CHECK_WEBHOOK: "https://hook.us1.make.com/zlxkei9ro9iaxjri5e5yf2f4fqzi89xl",
  // QA-fail notification: qa-popover POSTs here whenever a save WRITES a
  // photo's QA status to Fail (the fields diff carries the status only on
  // change, so this fires exactly on the transition). Payload:
  //   { photoId, status: "Fail", notes, failedBy: {id,name}, failedAt,
  //     pageHash }
  // Make resolves photoId → photo record → line item → project → sub and
  // sends the actual notification. Fire-and-forget: a webhook failure
  // console.warns and never blocks the QA save itself.
  MAKE_QA_FAIL_WEBHOOK: "https://hook.us1.make.com/ti9u45iyxdc9j4qfro68m2lwo6noktmt",
  // ⚠️ RETIRED FROM CODE 2026-08-02 (docs/project-stage-workflow.md): the
  // standalone "Request SOW validated as ready for Survey" stepper button
  // was removed — both remaining sales actions (the renamed initiate form
  // and the survey request form) ARE validation requests, and the Ops ping
  // moves into their Make scenarios. Key kept only so the Make scenario
  // behind it can be re-used/merged during the transition; delete both once
  // the initiate + survey scenarios carry the ping (cleanup step 8 in the
  // design doc).
  MAKE_REQUEST_SOW_VALIDATION_WEBHOOK: "https://hook.us1.make.com/os586ruwyb1p2o3j31xoju3v7togumfy",
  // Custom survey-request form (survey-request-form.js, DORMANT until wired
  // in). Replaces the view_3853 Knack form: the record is created by MAKE,
  // not a Knack form insert — the copied form's page connection never
  // executed on create, so the scenario receives everything and writes the
  // SOW_OPS_site survey request itself: connect REL_scope of work
  // (field_2329) + project, set the correct status (Pending Validation vs
  // fire-now per the validated flag — docs/project-stage-workflow.md branch
  // table), resolve/create the contacts, notify per the existing flow.
  //   Request body: { action: 'survey-request-create', sowId, sowName,
  //     projectId, companyId, validated, surveyRequested,
  //     installContact:  { mode: 'existing', id, name, email, phone } |
  //                      { mode: 'new', first, last, email, phone },
  //     billingContact:  same shape or null,
  //     pocAuthorized, badging, badgingDetails, ppe, notes,
  //     requestedBy: { id, name, email }, submittedAt }
  //   Response: { success: true } (or bare Make "Accepted")
  MAKE_SURVEY_REQUEST_FORM_WEBHOOK: "https://hook.us1.make.com/PLACEHOLDER_SURVEY_REQUEST_FORM",
  // Ops-side stepper actions (view_3345 on the proposal page). Each fires on
  // button click with a notes modal. Payload shape:
  //   Request body:  { sourceRecordId, notes, sowFields, sowLineItemIds,
  //                    licenseIds, triggeredBy }
  //   Response body: { success: true } or { success: false, error: "..." }
  //
  // Mark Ready repointed (was …0olufw2i…) to the SAME shared publish
  // scenario as the three publish variants + the sales publish-proposal
  // step below. mark-ready is already in buildPayload's full-publish merge
  // list (ops-stepper.js), so its body carries the identical publish shape
  // (html / json / totals / proposalAccessToken+Url / publishAsTbd) plus the
  // common sowFields / sowLineItemIds / licenseIds. The scenario branches on
  // payload.stepId === 'mark-ready'. submission / clickupStatus are absent
  // (mark-ready surfaces no such radio) — same as a publish step where the
  // user picks "just publish", so the shape stays compatible.
  MAKE_OPS_MARK_READY_WEBHOOK:           "https://hook.us1.make.com/mezrtqmf6gh7yxlkx5fkit6fqrma213l",
  // Second fire on Mark Ready when a survey request is PENDING: after the
  // mark-ready webhook is accepted, ops-stepper POSTs the survey
  // activation scenario a minimal payload — { surveyRequestId, branchIds:
  // [id,…], sowId } — so the send can be built/retried independently of
  // the validate/publish scenario. branchIds is ALWAYS an array.
  MAKE_SEND_PENDING_SURVEY_WEBHOOK:      "https://hook.us1.make.com/yao4qdea7hupuhjimwgi1nvpugbc6lfc",
  MAKE_OPS_REQUEST_ALT_BID_WEBHOOK:      "https://hook.us1.make.com/r08nmy4ellspsjo9f2s0kdkhxucvf78u",
  // Update Subcontractor Bid Request: same payload shape as Request Alt
  // Bid (incl. selectedSurveyIds[]) AND the same Make webhook URL.
  // Make branches on payload.stepId — 'request-alt-bid' creates a new
  // alt-bid package, 'update-matching-bid' updates the existing bid
  // record(s) for the chosen survey(s). Kept as a separate key so it
  // can be split off to its own scenario later without touching code.
  // Shown only when field_2706 = "Yes" (survey already requested).
  MAKE_OPS_UPDATE_MATCHING_BID_WEBHOOK:  "https://hook.us1.make.com/r08nmy4ellspsjo9f2s0kdkhxucvf78u",
  // Three publish variants — all hit the same Make scenario, which
  // branches on payload.stepId. The client pre-formats the html field
  // per variant before sending:
  //   publish-sow-tbd → labor surfaces stamped "TBD"
  //   publish-gfe     → big "Good Faith Estimate" callout prepended;
  //                     labor figures shown
  //   publish-final   → unchanged html; labor figures shown
  // Kept as three distinct keys so any one can be split off to its
  // own scenario later without touching the JS.
  MAKE_OPS_PUBLISH_SOW_TBD_WEBHOOK:      "https://hook.us1.make.com/mezrtqmf6gh7yxlkx5fkit6fqrma213l",
  MAKE_OPS_PUBLISH_GFE_WEBHOOK:          "https://hook.us1.make.com/mezrtqmf6gh7yxlkx5fkit6fqrma213l",
  MAKE_OPS_PUBLISH_FINAL_WEBHOOK:        "https://hook.us1.make.com/mezrtqmf6gh7yxlkx5fkit6fqrma213l",
  // Sales stepper "Publish Proposal" (sales-stepper.js, stepId
  // 'publish-proposal'). Points at the SAME shared publish scenario as
  // the three ops publish variants above — Make branches on
  // payload.stepId, and the payload shape matches those steps. Repointed
  // here from the legacy single-publish hook (…c9ha12…) so every publish
  // path lands in one scenario; that legacy URL is no longer referenced
  // in code (external integrations hitting it directly are unaffected).
  MAKE_OPS_PUBLISH_PROPOSAL_WEBHOOK:     "https://hook.us1.make.com/mezrtqmf6gh7yxlkx5fkit6fqrma213l",
  // Fires after a successful submit on the SOW Header update form when
  // field_2753 (target Project to clone into) is non-empty. Make handles
  // the deep clone (SOW + MDFs + photos) into the target Project. Payload:
  //   Request body:  {
  //     sourceRecordId: <SOW Header record id>,
  //     targetProjectId: <field_2753 value — Project record id>,
  //     triggeredBy:    { id, name, email }
  //   }
  //   Response body: ignored (fire-and-forget).
  MAKE_CLONE_SOW_TO_PROJECT_WEBHOOK: "https://hook.us1.make.com/1lvnsaugc5eqpxpsngbpatit35ki1s0u",
  // Fires on stepper actions on scene_833 (the SOW detail page).
  // The same webhook URL is reused across step variants — Make
  // branches on `payload.stepId` to decide which downstream PDF
  // template to render and where to deposit the file.
  //
  // Current stepIds:
  //   • 'generate-sow-pdf'                — the dense landscape SOW PDF.
  //                                         payload.html is the live
  //                                         scene wrapped in a complete
  //                                         standalone document plus
  //                                         the print stylesheet.
  //   • 'generate-location-approval-pdf'  — the customer-facing
  //                                         camera-mounting approval
  //                                         form. payload.html is a
  //                                         purpose-built portrait
  //                                         document with sign-off
  //                                         gutter per camera, equipment
  //                                         table, and project
  //                                         assumptions panel. Same
  //                                         source data as the SOW.
  //
  // Sent as application/json — identical wire format to the
  // publish-proposals webhook in ops-stepper.js. Make's webhook
  // auto-parses the JSON body and exposes each top-level key
  // (`html`, `sourceRecordId`, etc.) as a first-class field
  // ({{1.html}}, {{1.sourceRecordId}}, …) with real quotes and real
  // newlines. Pipe `{{1.html}}` directly into your HTML→PDF module
  // — no JSON Parse / Unescape step needed.
  //
  // ⚠️  After changing the payload shape, click "Redetermine data
  // structure" on the webhook module in Make so {{1.html}} reappears
  // as a parsed field instead of an opaque body blob.
  //
  // The `html` field is a COMPLETE STANDALONE HTML DOCUMENT —
  // <!DOCTYPE html><html><head>…</head><body>…</body></html> — with
  // every `<link rel="stylesheet">` from the live page re-emitted
  // (Knack core CSS, Font Awesome, Google Fonts) plus every inline
  // `<style>` block (where every SCW feature injects its rules), plus
  // a `<base href>` so relative asset URLs resolve back to Knack.
  //
  //   Request body (application/json):
  //   {
  //     stepId:         'generate-sow-pdf',
  //     sourceRecordId: <SOW record id from URL hash>,
  //     html:           <full standalone HTML document, see above>,
  //     htmlBytes:      <length of html string, sanity check>,
  //     bodyBytes:      <length of just the scraped scene>,
  //     viewCount:      <# of .kn-view elements in the scrape>,
  //     tableCount:     <# of <table> elements>,
  //     rowCount:       <# of <tr> elements>,
  //     imgCount:       <# of <img> elements>,
  //     styleTagCount:  <# of <style> tags in the html>,
  //     linkTagCount:   <# of <link> tags in the html>,
  //     pageTitle:      <document.title>,
  //     pageUrl:        <window.location.href>,
  //     triggeredBy:    { id, name, email }
  //   }
  //
  //   Response body: { success: true, message?: "..." }
  //             or:  { success: false, error: "<message>" }
  //
  // ⚠️  Image auth caveat: <img src> tags point at Knack's S3 with
  // presigned URLs that require the browser's Knack session. A
  // headless renderer in Make WILL get 403s on those images. Either
  // strip images, swap to a public mirror, or proxy through a module
  // that re-uploads them server-side before rendering.
  MAKE_GENERATE_SOW_PDF_WEBHOOK: "https://hook.us1.make.com/tyrrisxjgai5hufsl722lcdsewiw9ryz",
  // Bulk file uploader (src/features/bulk-upload.js) — one POST per file.
  // Replaces the JotForm "Bulk Add Photos" flow for views configured in
  // bulk-upload.js → CONFIG.VIEWS. Payload shape per file:
  //   {
  //     recordId:    <24-hex of the linked SOW / survey / etc.>,
  //     linkField:   <e.g. 'sowID' / 'surveyID' — configured per view>,
  //     filename:    <original filename>,
  //     mimeType:    <e.g. 'image/jpeg', 'application/pdf'>,
  //     extension:   <e.g. 'jpg', 'pdf'>,
  //     sizeBytes:   <pre-base64 size>,
  //     dataBase64:  <base64 string, no data:... prefix>,
  //     uploadId:    <UUID — stable across retries for Make idempotency>,
  //     batchId:     <UUID — shared by all files in a batch>,
  //     triggeredBy: { id, name, email }
  //   }
  //
  // Expected Make response:
  //   { success: true }                   → file marked done, blob deleted from IDB
  //   { success: false, error: "..." }    → file marked failed, retry available
  //   HTTP 4xx/5xx OR no JSON body        → treated as failure
  //
  // Hard caps enforced client-side:
  //   - 50 files per batch
  //   - 5 MB raw per file (Make webhook body limit)
  MAKE_BULK_UPLOAD_WEBHOOK: "https://hook.us1.make.com/vspokcrqp41hqqoi9ywxh5sc6qo26xnb",

  // ─────────────────────────────────────────────────────────────
  // Photo-strip "Add photo" → identity-aware bulk-upload modal
  // ─────────────────────────────────────────────────────────────
  // When true, clicking the "Add photo" button on an inline photo strip
  // (inline-photo-row.js) opens the bulk-upload modal (bulk-upload.js)
  // seeded with THAT line item's record id + a line-item-scoped linkField,
  // instead of deep-linking to Knack's add-photo edit page. Every uploaded
  // photo then POSTs { recordId: <lineItemId>, linkField: <type> } to
  // MAKE_BULK_UPLOAD_WEBHOOK.
  //
  // ⚠️ Make dependency: the bulk-upload scenario MUST branch on the NEW
  // line-item linkField values and connect the photo to the correct object:
  //     surveyLineItemID   → Survey Line Item  (field_771 photo connection)
  //     sowLineItemID      → SOW Line Item     (field_771 photo connection)
  //     installLineItemID  → Install Line Item (field_771 photo connection)
  // Until those branches exist, photos upload but don't connect. Flip this
  // OFF to fall back to the Knack edit-page navigation in the meantime.
  // (MDF/IDF photo views are intentionally NOT routed here — they keep the
  // edit-page nav until an mdfIdf linkField is added.)
  PHOTO_ADD_BULK_MODAL: true,

  // ─────────────────────────────────────────────────────────────
  // v2 bulk photo ASSIGN modal (worksheet-v2/photo-assign.js) — preview
  // ─────────────────────────────────────────────────────────────
  // The browser uploads each photo STRAIGHT to Knack's asset store with the
  // user's session token (no API key) and then, per target device, either
  // FILLS an open slot itself (view-based PUT of the asset id onto the
  // existing DOC_photos record — no Make involved) or posts ONE small
  // manifest here so Make CREATES a new DOC_photos record. No file bytes
  // ever ride this hook. Request body (application/json), one per target:
  //   {
  //     uploadKind:  'photo_assign',            // branch on this
  //     batchId:     <uuid>,  uploadId: <uuid:targetId>,   // idempotency key
  //     asset:       { id: <knack asset id>, filename, mimeType, sizeBytes },
  //     target:      { kind: 'installLineItemID' | 'sowLineItemID' | 'surveyLineItemID'
  //                          | 'none'           // 'none' = the rail's "not tied to a
  //                                             //   device" row: connect the photo to
  //                                             //   the page's scope (links) only
  //                          | 'mdfIdfID',      // 2026-10-30: the rail's MDF / IDF
  //                                             //   location rows — recordId is the
  //                                             //   LOCATION record (object_96); Make
  //                                             //   appends the photo to the location's
  //                                             //   REL_photos field_1652 + the page links
  //                    recordId: <24-hex line item | location> | '', label: 'E-004 · Vista Dome' },
  //     slot:        null,                       // fills never reach Make
  //     photoType:   { id: <CONFIG_photo type id>, label } | null,
  //     required:    false,
  //     scope:       { linkField: 'deploymentID' | 'projectID' | 'sowID' | 'surveyID',
  //                    recordId: <24-hex> } | null,   // the parent the v1 upload ships
  //     links:       {                           // EVERYTHING else the page knows —
  //       page:          'deploy' | 'project' | 'sow' | 'survey',   // connect what fits:
  //       projectId:     <24-hex> | '',   // deploy + project pages: the route; survey:
  //                                       //   the request's project (field_2346); the
  //                                       //   sales SOW page: '' — read it off the SOW
  //       deploymentId:  <24-hex> | '',   // deploy pages (the route)
  //       sowId:         <24-hex> | '',   // sales SOW page: the page's SOW; project
  //                                       //   page: the item's SOW when it has one;
  //                                       //   a 'none' target from a "<page> photo ·
  //                                       //   SOW n" rail row (2026-10-30): the SOW the
  //                                       //   user CHOSE — connect it on the project /
  //                                       //   deploy / reconcile pages too (sowIds =
  //                                       //   [that SOW])
  //       sowIds:        [<24-hex>…],     // every SOW header the line item is on
  //                                       //   (field_2154) — project + sales pages
  //       surveyId:      <24-hex> | '',   // survey page (the route)
  //       sowLineItemId: <24-hex> | '',   // the MATCHING SOW line item: a survey
  //       sowLineItemIds:[<24-hex>…]      //   item's field_2404 (multi), an install
  //                                       //   item's source line field_2819
  //     },
  //     sourceViewId: 'view_4093',
  //     triggeredBy: { id, name, email }
  //   }
  // Make (scenario "20.04 … (v2 Modal)", reworked 2026-10-15 from the v1
  // 20.04 blueprint — the v1 bulk / filename-matching branches are gone from
  // that copy; the original 20.04 still serves the v1 uploader's hook):
  //   [301] search DOC_photos where field_2865 (QA_history) contains
  //         uploadId → [302] aggregate {id, field_2865} → the router [303]
  //         runs only when NO aggregated history text contains the uploadId
  //         (`contains(join(map(302.array; "field_2865"); ""); 1.uploadId)`
  //         — never the bundle COUNT: Knack's search can emit an empty
  //         bundle, and an ignored filter returns an arbitrary record; both
  //         read as "found" by count and blocked every create on 2026-10-15).
  //         The create stamps "… UPLOADED PHOTO: bulk assign (<file>) ·
  //         upload <uploadId>" into field_2865 — that line IS the resend
  //         guard; keep writing it.
  //   [303] router on target.kind (case-insensitive; the short aliases
  //         install / sow / survey are accepted too):
  //     installLineItemID → get object_128 → create: project field_2815,
  //                         install item field_2849 (SOW line NOT linked).
  //     sowLineItemID     → get object_105 → survey items whose field_2404
  //                         names it → create: project field_1948, SOW(s)
  //                         field_2154, SOW line, matching survey items.
  //     surveyLineItemID  → get object_114 → its request object_113 → create:
  //                         project field_2346, SOWs field_2348, the matching
  //                         SOW line(s) field_2404, survey item, bids
  //                         field_2415, request field_2360.
  //     none              → by links.page: sow → get object_106 (project
  //                         field_2119) + the page's SOW; survey → get the
  //                         request (project + SOWs) + request; project /
  //                         deploy → links.projectId (no deployment field
  //                         exists on DOC_photos) + links.sowId when the
  //                         photo was aimed at ONE SOW (the rail's "<page>
  //                         photo · SOW n" rows, 2026-10-30).
  //     mdfIdfID          → get the OPS_MDF-IDF location (object_96,
  //                         target.recordId); create the photo on
  //                         links.projectId (else the location's project
  //                         field_1648) + links.sowId / links.surveyId when
  //                         the page names one; then UPDATE the location's
  //                         REL_photos field_1652 = its photos + the new id.
  //                         DOC_photos has no field pointing at a location
  //                         (field_1801 "Installed Location" is the
  //                         historical drops object) — the link lives on the
  //                         location, and that read-modify-write is why the
  //                         scenario runs with Sequential processing ON
  //                         (blueprint "(locations + SOW)", 2026-10-30).
  //   Every create: field_771 = asset.id, field_2445 = photoType.id (empty
  //   array when null), field_2446 No, field_2447 Yes. Copy mode sends the
  //   SAME asset.id in every manifest of the batch. Response is ignored
  //   (optimistic send). Blank / PLACEHOLDER = the modal refuses batches
  //   that need a create and says so; slot fills work without it.
  MAKE_PHOTO_ASSIGN_WEBHOOK: "https://hook.us1.make.com/hwu1gj1d7u1obbq5fo6bx98y2nxghiqd",

  // ─────────────────────────────────────────────────────────────
  // Bulk Add Mounting Box (device-worksheet → Add Mount Box button)
  // ─────────────────────────────────────────────────────────────
  // Fires when the user checks N rows on a device worksheet, clicks
  // "+ Add Mounting Box to Selected", picks a mounting-box product,
  // and submits. Make creates one SOW line item per selected parent
  // camera/reader (field_1958 = product, field_2464 = parent record
  // id, field_1946 = parent's MDF/IDF, field_2154 = sowId).
  // Payload shape: { sowId, productId, productName, parentRecordIds, parentLabels, sourceViewId, triggeredBy }
  MAKE_BULK_ADD_MOUNTING_BOX_WEBHOOK: "https://hook.us1.make.com/g43gvnp10lyo4xrcjkrdsv7fvmwmdb2b",

  // ─────────────────────────────────────────────────────────────
  // Bid lines whose SOW line is gone (bid-orphan-cleanup.js)
  // ─────────────────────────────────────────────────────────────
  // Make 06.09 "BID RECONCILIATION | Clean up bid lines whose SOW line is
  // gone" (scenario 5083566). Payload: { reason: 'sow-line-deleted' |
  // 'reconcile-take-off-bid', packageId ('' = every bid), bidName?,
  // surveyItemIds, sowLineIds?, sowId?, viewKey?, triggeredBy }. Per survey
  // item (object_114) with NO SOW line (field_2404 empty), Make:
  //   nothing on it (no sub bid $ field_2400, no survey note field_2412, no
  //   SCW note field_2418, no photo with an image) → DELETES the item;
  //   a note or a photo → field_2415 minus packageId (or empty), field_2416
  //   REL_parent cleared, a dated SCW note prepended to field_2418;
  //   a sub bid $ → the SCW note only.
  // An item that still has a SOW line is left alone. Response ignored.
  MAKE_BID_ORPHAN_CLEANUP_WEBHOOK: "https://hook.us1.make.com/wosom1u6tv3vstj8rljlza8en49s1tiq"
};

// ─────────────────────────────────────────────────────────────
// Build stamp + boot log
// ─────────────────────────────────────────────────────────────
// Printed once per page load so the LOADED bundle self-identifies —
// including the exact CDN URL (with the pinned git SHA) it was loaded
// from. When "is the page running the build I just pushed?" comes up,
// open the console and read this line instead of fingerprinting the
// DOM. Bump the stamp when shipping something you need to verify live.
(function () {
  'use strict';
  window.SCW.BUILD = '2026-10-08 sow-add modal LIVE for everyone; DTO forms retired';
  try {
    var src = (document.currentScript && document.currentScript.src) || '';
    if (!src) {
      var scripts = document.getElementsByTagName('script');
      for (var i = scripts.length - 1; i >= 0; i--) {
        if (scripts[i].src && scripts[i].src.indexOf('knack-bundle') !== -1) {
          src = scripts[i].src; break;
        }
      }
    }
    console.info('[SCW] bundle build:', window.SCW.BUILD, src ? '· ' + src : '');
  } catch (e) { /* logging is a nicety — never block boot */ }
})();
