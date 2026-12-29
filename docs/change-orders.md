# Change Orders — Design & Implementation Reference

Design locked 2026-07-03 (planning session). First implementation phase shipped
2026-07-07 (branch `claude/change-order-line-items-mt7w8f`, PR #98). This doc is
the durable record of every decision, the current build state, and what's next.
The compact version lives in CLAUDE.md ("Change Orders" section) — this is the
full reference.

## What this is

Install-phase change orders: SCW ops (or the subcontractor) proposes **adds and
removes** against the install scope ("What we're installing", view_4056). The CO
is priced by the sub, sent to the client through **esignatures.com**, and on
signature Make creates the **Xero invoice** and applies the changes to the
install line items.

## Locked decisions

1. **Adds + removes only. No field-level MODIFY.** Modifications decompose:
   - qty change → add/remove records (install items are ~one record per device;
     each carries its own photos/QA/connections)
   - config change (e.g. existing → with cabling) → a **swap**: linked remove +
     add pair. On acceptance, Make copies carry-over state (photos connection,
     MDF/IDF, connected-to, QA) from the removed record to its replacement via a
     `replaces` link on the add line.
   - price-only change → a money-only **adjustment** line (also needed for
     invoice credits), not a record mutation.
   Rationale: invoice math becomes trivial (adds = charges, removes = credits —
   how Xero represents changes anyway); no client-side mutation of live install
   records (avoids adding writers near the field_1957/field_2197 cascade,
   Known Issue #12); adds reuse the entire existing line-item machinery; clean
   audit trail. If true MODIFY is ever needed, the bid-revision pattern
   (`action` + `current`/`requested` JSON + Make-applies-on-accept) bolts on
   later without redesign.

2. **A Change Order is a SOW subtype, not a new object.**
   - CO header = a SOW record with `field_2952` Type (`base scope` /
     `change order` — the first option was created as "proposal" and renamed
     2026-07-03 because it collided with the Proposal snapshot object) plus CO
     fields (CO Status, sub connection; Origin deferred — commercial fields
     live on the Proposal/Acceptance chain, see decision 5).
   - CO line items = the existing **SOW Line Item object**, connected via the
     existing multi-SOW connection `field_2154`. ADDs are plain line items with
     everything that implies (bucket rules, cabling, pickers, pricing,
     accessories, the mirror cascade).
   - Drafting a CO **is the build-SOW worksheet-v2 experience** on the CO's own
     child page — NOT change-request badges/strips on view_4056. A new view of
     the same object is nearly free in worksheet-v2; a new object would be
     another Hybrid card fork (Known Issue #15).
   - Cost accepted: every SOW-consuming surface (steppers, totals, SOW grids,
     publish flows) needs a `Type ≠ Change Order` filter. Builder audit, one
     time, mechanical. Write filters as **"is not change order"** so blank
     Type fails safe; default `base scope`, backfill blanks.

3. **The sub interacts directly with the CO's SOW line items.** No shadow
   bid-item object for COs. The separate bid-item object existed for
   competitive multi-sub bidding; a CO has one counterparty (the sub already on
   the job) and merging their numbers back IS the job. Guardrails replacing the
   shadow object:
   - **Status machine gates edit windows** (see lifecycle) instead of separate
     records handling concurrency.
   - **Field exposure = write permission.** The sub-facing CO worksheet view
     exposes only sub-editable fields (`subBid` field_2150, labor/notes).
     Knack view-based PUTs only accept fields present on the view, so this is
     enforcement, not cosmetics. Client money columns hidden via the existing
     per-view `moneyMode`/`hideMoneyColumns` config.
   - Accepted tradeoff: no immutable snapshot of the sub's quote. The signed CO
     PDF is the durable artifact. If it matters later: lock `subBid` after a
     "sub submitted" status flip.

4. **One sub per CO.** A change spanning two subs = two COs. Per-line sub
   assignment is rejected (infects visibility, pricing windows, the signed doc).

5. **A CO rides the FULL existing acceptance chain: SOW → Proposal snapshot →
   Acceptance record → apply.** (The real model: SOW → Proposal record
   preserving scope + commercial terms → Acceptance record (accepted by/date,
   agreement signed?, invoice paid?) → criteria met → install line items
   created; all connected up to a Project.)
   - Each CO send creates a **Proposal record** (the freeze — the client signs
     a specific version; also buys the decline→revise→re-send loop, since the
     working CO lines stay editable while sent snapshots are immutable).
   - Each CO send creates an **Acceptance record** — the CO apply rides the
     same criteria-met trigger as the original conversion. The apply is a
     BRANCH of that scenario, not a clone: convert Add lines (+ swap
     carry-over), stamp Removed-by-CO on Remove targets, invoice with credits.
   - **The verb is "Issue", the record is still an Acceptance.** Sales Ops
     "Issue Change Order" (from Ops Review, or Draft when no sub pricing is
     needed) creates the Proposal snapshot (type=CO) + the Acceptance
     (type=CO) in one gesture (the client deliberates AFTER send, so
     publish/accept collapse), then the acceptance-created automation branches
     on Type to send the CO agreement via esignatures.
   - **Amendment (2026-08-20): an optional pre-issue "Publish CO Preview"
     verb exists alongside Issue.** The original design collapsed
     publish/accept into Issue; in practice clients want to REVIEW the CO
     as a web quote before anything goes out for signature. The preview
     ships the same full publish payload to the SAME `MAKE_CO_ISSUE_WEBHOOK`
     as Issue — the scenario routes on `stepId` ('publish-co-preview' vs
     'issue-change-order'), sharing the record-creation modules. The
     preview branch only creates the published-proposal record (Type =
     change order, field_2658 Published) — no esignatures contract, no
     acceptance, no CO Status change. While CO Status is pre-issue, the published page (both
     scene_1279 and the public token page) swaps the e-sign banner for
     preview copy plus a "request the signature copy" nudge CTA
     (`MAKE_CO_SIGNATURE_REQUEST_WEBHOOK` — a notify-ops ping, NOT a
     client-initiated Issue, preserving the one-writer rule on Issued).
     Issue afterwards creates its own frozen snapshot and should mark the
     preview record Superseded (field_2658).
   - **Invoice timing: the CO branch defers Xero invoice creation to the
     SIGNED webhook.** (Proposal flow invoices at acceptance-creation because
     the client already committed; a CO at issue time is not yet agreed —
     Declined is a live path.)
   - **Apply gate: signature ALONE.** Original conversion keeps signed + paid;
     the CO apply fires at signature so field work never stalls on payment
     terms. The Acceptance **Type field is the SWITCH** the criteria automation
     branches on (base scope → signed+paid → convert all; change order →
     signed → apply branch + invoice). For a CO, "applied" and "complete" are
     two milestones: signature → Applied + invoice created; payment-received
     then closes the record as pure AR bookkeeping, gating nothing.
   - **Type-stamp all three objects** (SOW field_2952 + a Type field on
     Proposal and on Acceptance, stamped at creation): Knack view filters
     can't see connected-record fields, so the "is not change order" audit
     extends to Proposal- and Acceptance-listing surfaces.
   - **No new commercial fields on the SOW.** Contract id / signed agreement /
     Xero link already live on the acceptance surface (field_2766 agreement
     signed, field_2765 payment received, field_2767 signed file, field_1847
     Xero link).
   - **CO Status on the SOW = operational rollup only.** Authoritative through
     Ops Review (no Proposal exists yet); from Issued onward the
     Proposal/Acceptance records are truth and Make advances the rollup.
   - Install items created by a CO connect to the CO's Acceptance; with
     Removed-by-CO on the flip side, every install-scope mutation traces to a
     signed acceptance. The Project's Acceptance list thereby becomes the
     complete commercial history: original + every CO.

6. **Nothing mutates install scope until signature.** The CO lives entirely as
   draft records on the side. The esignatures "contract signed" webhook → Make
   does all state changes: convert adds → install line items (existing
   proposal→install path, scoped to the CO; carry-over copy for swaps), flip
   removed install records to `Removed by CO-###` (never delete), create the
   Xero invoice from CO lines, mark CO Accepted, attach signed PDF.

7. **A removal is a Remove CO-line that TARGETS THE INSTALL RECORD; install
   items never connect to a SOW.** (Decided 2026-07-07.) The concern "install
   line items don't connect to a SOW, so how does a CO say it removes one?" is
   answered by the join record, not a new install→SOW link:
   - The removal is a **new SOW Line Item** (an ordinary CO line, `CO Action =
     Remove`) carrying THREE links that together answer everything: → CO header
     via `field_2154` ("which CO"); → the install record via `Target install
     item` ("what gets un-installed"); and its own carried-over money ("the
     credit"). The install object stays deployment-connected; the SOW↔install
     relationship lives entirely on this CO-line + one back-stamp.
   - **`Target install item` points at the INSTALL record, never the original
     SOW line.** Removal is physically about un-installing a real thing, and the
     install record is the on-site source of truth (it can have drifted from
     what was quoted). Lineage to the original quote is **free**: the install
     record already stores its originating SOW-line id in **`field_2819`** (used
     by `install-as-quoted-panel.js`), so Make walks `Target install item →
     field_2819 → original SOW line` for the quoted price. No second connection.
   - **Model the install's SOW-side relationships as SEPARATE single-purpose
     one-to-one fields — NEVER one multi-connection field.** From the install's
     side: (a) `field_2819` → original SOW line (provenance, already exists);
     (b) `Removed by Change Order` → CO header (scope flag, NEW). The
     install→remove-LINE link needs **no new field** — it's the automatic
     reciprocal of the CO-line's `Target install item`. Reasons not to merge:
     the roles differ (provenance vs removal), the "blank = active" scope filter
     REQUIRES the removal link to be its own field (a shared multi-field is
     never blank), and removal is terminal/single (one CO removes an item — the
     single-connection also guards against two COs claiming the same item).
   - **Credit is flexible; default = original price, editable per line.**
     (Resolves open question 1.) Because a Remove line IS a SOW Line Item on the
     CO worksheet (view_4079), it already has editable money + inline editing.
     Make seeds the default credit from `field_2819`'s original price (negated);
     **sales ops adjusts the amount right on the CO worksheet** and records why
     in `CO adjustment reason`. No special adjustment surface — it's just
     editing the line.
   - **Timing subtlety.** `Removed by Change Order` (header) flips at signature,
     so it does NOT drive the draft panel's "already flagged" state — that reads
     the reciprocal of `Target install item` from the CO side (a Remove line
     already exists targeting this install on this CO). Post-signature, the
     header flag drives the active-scope filter. (co-remove.js's
     `remove.targetField` config hook is the seam for the draft-side read once
     the field exists.)

10. **Invoice anchor: the PROJECT carries its accepted base proposal — stamped
    at acceptance, never searched (decided 2026-07-17).** Xero invoices tie to
    a proposal number; a CO's invoice must reference the BASE SOW's accepted
    proposal so the project tells one story. Do NOT resolve this at CO-signed
    time with a filtered search (accepted ∧ same project ∧ type = base scope) —
    that re-runs on every CO and silently mis-links the day a project has two
    accepted base proposals (phase 2, re-accepted revision). Instead:
    - **Builder**: on the Installation Project object, add `REL_accepted base
      proposal` (connection → SOW_published proposals, single) and optionally a
      text copy of the proposal number for zero-hop reads.
    - **Make (base acceptance scenario)**: when the base proposal's SIGNED
      webhook fires, it already holds the exact accepted proposal record —
      add one Update Record stamping it onto the project. One-time backfill
      for in-flight projects.
    - **Make (CO signed scenario)**: read the anchor off the already-fetched
      project record → Xero reference. No search modules.
    - Same stamp-at-the-source pattern as the sub chain (bid basis
      `field_2942` → Proposal → Acceptance → CO auto-assign), applied to the
      customer-side chain. Optional follow-up: copy the anchor onto each CO at
      creation ("Invoice anchor" text) so the signed webhook payload is fully
      self-contained and a wrong link is visible during ops review instead of
      at invoicing.

## Lifecycle

```
[ops]  Draft ─ Send to Sub → Pending Sub Pricing ─ sub submits pricing ─┐
[ops]  Draft ─ (no sub pricing needed, e.g. pure removals) ─ Issue ─────┼─┐
[sub]  Draft (origin: sub, priced while drafting) ─ sub submits CO ─────┘ │
                                                                          ▼
        Ops Review ─ Issue ─→ Issued ─ e-signed ──────────────┬─→ Accepted
        (or send back to   │    │                               │
         Pending Sub       │    └─→ Declined (revise → re-issue) / Void
         Pricing)          ├─ Approve without client signature ─┤  (preview page)
                           └─ Authorize as not billable ────────┘  (CO page)
```

- **2026-10-01 status revision**: `Applied` was dropped — accepted IS applied on
  every path (the old Accepted/Applied split only existed to spot a half-run
  Make apply; that signal now lives in Make's own error notifications). The
  SOW's CO Status stays the **stage rollup only**: one terminal `Accepted` for
  all three accepted paths. **Billability / signature / the reason live on the
  Acceptance record as flags** (see "Where the truth lives" below) — never on
  the SOW, so there is no second copy to drift.

- Ops-originated COs that need no sub pricing (e.g. pure removals) are Issued
  straight from Draft.
- Both paths converge at **Ops Review — the UNIVERSAL pre-issue stage**
  (replacing the dropped "Ready to Issue" hold state): ops vets the
  fully-priced CO, may set client pricing / strike lines (safe — the client
  freeze is the Proposal snapshot at Issue), exit = Issue or send back to
  Pending Sub Pricing.
- Edit windows: `Draft` = originator edits; `Pending Sub Pricing` = sub edits
  sub fields only; `Ops Review` = ops edits, sub locked; `Issued` onward =
  locked for both.
- The two sub-facing buttons stay distinct: "Submit Pricing" (path A) vs
  "Submit Change Order" (path B) — both write Ops Review.

### Status discipline

- **CO Status is a NEW, SEPARATE field — do NOT add options to the existing
  SOW status field.** The two lifecycles are disjoint; merging creates options
  whose validity depends on Type (unenforceable). A blank extra field on
  base-scope SOWs costs nothing.
- **`Sub Proposed` was dropped from the enum**: a sub-originated CO in
  drafting is just `Draft` + `Origin = Subcontractor` — status = stage,
  Origin = who started it.
- **Renamed 2026-12-29** ("we just need very clear definitions of what these
  statuses mean throughout"). The names, definitions and the Sub's wording live
  in ONE place, `src/features/co-status.js` (`SCW.coStatus`); every CO surface
  reads through it, and it still reads the old stored names. **Rule for the
  Sub: only Approved means the work may be done.**

| Status (old stored name) | Means | Who has it | Writer |
|---|---|---|---|
| Draft | SCW is writing it. Nobody outside SCW has seen it. | SCW | record creation (form rule, view_4082) |
| With Sub for Pricing (Pending Sub Pricing) | Sent to the Sub; waiting on the Sub's prices. | Sub | 13.04 [4] "Send to Sub"; sub-created COs (form rule, view_4111) |
| SCW Review (Ops Review) | Priced (or pricing skipped); SCW checks it and prepares the client agreement. | SCW | 13.04 [22]/[30] (sub submits); the page (Skip, Recall, Reopen) |
| Sent to Client (Issued) | The agreement is out for the client's signature. | Client | 13.03 [182] Issue |
| Approved (Accepted) | The client signed, or SCW approved it without a signature. Install scope updated. Sub: go ahead. | — | 13.06b [331] (signed); 13.03 [240] not billable, [254] no signature |
| Withdrawn (Void) | SCW pulled it: not needed any more, or replaced. Never done. | — | 13.07 (Close change order…) |
| Rejected by SCW (Void) | SCW won't do it as proposed. Never done. | — | 13.07 |
| Declined by Client (Declined) | The client said no; the agreement is withdrawn. Never done. | — | 13.07 |

Migration order (2026-12-29): the new options were added to `field_2953`
BESIDE the old ones; the bundle reads both and writes the new names; then the
loader is re-pinned, Make's writes are switched, the records are re-stamped,
the view_4111 form rule and the public proposal snippet are updated, and only
then are the old options removed.

Who is told (13.07, 2026-12-29). **Close**: the page (closed card); the PM on
the SCW ClickUp task and in the project's Slack thread; the Sub on their task
only if they had seen the CO; when an unsigned agreement was out, it is
withdrawn and, for Withdrawn / Rejected by SCW, the signer is emailed from
installservices@getscw.com ("no signature needed", the PM copied, the closer's
note never included; Declined by Client sends nothing). **Reopen for Changes on
a closed CO**: the page posts `stepId: 'reopen-change-order'` after its status
write; 13.07 tells the PM (task + Slack) and, when it finds its own CLOSED
comment on the Sub's task, tells the Sub it is back under review and still not
approved. **A closed CO signed anyway**: the 13.06b guard stops it silently.

- **Flags vs enum**: milestone-event facts stay FLAGS (agreement signed /
  payment received — already on the Acceptance, already what automations
  trigger on). The enum exists because drafting stages are mutually exclusive
  AND the decline loop moves state backward, which flag combinations handle
  badly. The enum is the display / stage rollup; the flags remain the triggers.

## Where it lives (navigation / IA)

- **No new main page.** The main-page trio (Build SOW → Reconcile Bids →
  Manage Deployment) is phase-shaped; a CO is a side-loop hanging off Manage
  Deployment, not a phase.
- **The CO build surface is a drill-in child page** under Manage Deployment
  (and later under the sub portal's deployment page for the sub-facing
  variant).
- **Manage Deployment gets a lightweight footprint only:** compact CO list
  (number, status pill, origin, net amount, click-through), "New Change Order"
  button, and later "Pending CO-###" chips on view_4056 cards.
- **Cross-project CO queue**: NOT in v1. Day-one substitute is a Make
  notification on sub-proposed submission.

## Sub assignment chain

**Rule: the sub travels with the money, not the project.** The project's sub
connection is a routing default (survey requests); the commercial sub is
decided when the team selects the BID BASIS at final quote, and flows forward:

```
Bid (a sub's priced offer)
  └─ selected as bid basis at final quote      ← the award moment
     └─ Proposal carries the sub
        └─ Acceptance carries the sub          ← replaces today's project lookup
           └─ apply stamps the awarded sub for the deployment
              └─ COs auto-assign from the awarded sub (overridable in Draft)
                 └─ CO's Proposal + Acceptance inherit the CO's sub
```

- SOW.sub = operative sub, **blank until known**: COs fill it at Draft;
  base-scope SOWs stay blank during bidding (multiple bidders).
- CO sub stays **editable in Draft** (specialty-work override); one sub per CO.
- Auto-assign mechanic still to DECIDE: an **Awarded Subcontractor** connection
  on the Project stamped by the original apply scenario, vs. v1 fallback of
  filtering the add-CO form's sub dropdown to the project's subs.

### Supporting bid-basis machinery (built during this work, 2026-07)

The chain above is fed by the bid pipeline, which was hardened alongside the CO
design:

- **`field_2942`** (SOW → bid package) = the bid-basis connection, written by
  `sub-bid-diff` on the Bid Review page (scene_1155) via view_3918.
  **`field_2941`** = the SOW's review-snapshot JSON blob (basisBidId, diff data,
  note, savedAt). Both are written in ONE PUT (atomicity — they previously
  drifted via independent PUTs) and the publish gate blocks on blob-vs-field
  mismatch.
- **"Submitted is a ceremony" invariant**: bid-record artifact fields
  (html/PDF/version counter) are only written by the sub's Finalize & Submit —
  so anything stamped FROM the bid record was officially submitted, never a
  draft-state comparison-grid read.
- **`field_2954`** (tech group) lives on the BID record, stamped at bid
  create; the publish payload reads it through the field_2942 basis connection
  (view_3861). **`field_2955`** = DATE first bid submitted.
- **"K1 Bid" sentinel**: every basis dropdown offers "K1 Bid" for SOWs with
  genuinely no sub bid; selecting it ungates Publish Final and rides the
  webhook so Make can branch on it.
- Publish payload carries `subBidBasisId` (read from the saved field_2942
  connection), sub identity, tech group, and the diff artifacts
  (`subBidDiffDocHtml` etc. — internal-only; never spliced into client-facing
  html/htmlPdf because it exposes subcontractor cost data).

## Knack Builder state

**Done (2026-07-03 → 07):**
- SOW `field_2952` Type (`base scope` / `change order`) — created, option
  renamed from "proposal", defaults/backfill/filter guidance issued.
- The CO child page exists with: **view_4079** (CO line items), **view_4084**
  (MDF/IDF locations), **view_4086** (project install line items), **view_4088**
  (other project SOW/proposal line items). See "Implementation state".

**Remaining Builder work:**
- SOW: `CO Status` field (8 options per the table), connection → subcontractor.
- SOW `Origin` (SCW / Subcontractor) — **DEFERRED to the sub-portal phase**
  (no consumer in ops-only v1; blank never matches "Origin is Subcontractor",
  so no backfill trap).
- **No new Project connection** (SOW already connects to Project) and **no
  "Original SOW" self-connection** (lineage is derivable per-line; a single
  original is ill-defined on multi-SOW projects — field_2154 is multi).
- Proposal object: `Type` (base scope / change order), stamped at creation.
- Acceptance object: `Type` (same treatment); verify existing agreement /
  payment / invoice fields cover the CO (expected: yes).
- SOW Line Item object: `CO Action` (Add / Remove / Adjustment; **default
  Add** — existing records are Adds with no backfill) + `Target install item`
  connection (single) → install line item object (**created: `field_2966`**).
  One field, action-dependent meaning: on Remove = **the install RECORD** that
  gets removed (NOT the original SOW line — see decision 7); on Add = what this
  replaces (swap link driving Make's carry-over copy). Blank on ordinary adds.
- SOW Line Item object: `CO adjustment reason` (text) — why the removal credit
  (or adjustment amount) was overridden away from the default. Blank on
  unadjusted lines; filled by ops when they change the seeded credit. Rides
  into the client doc + invoice. (See decision 7 / resolved open question 1.)
- Install line item object: `Removed by Change Order` connection (single) →
  **SOW object (the CO header)** (**created: `field_2967`**); blank = active.
  Flips at **signature**, not at draft. Filter view_4056/view_4093 (+ install
  reports) AND the removal source view_4086 to "Removed by CO is blank". (The
  draft-time "already flagged" state is read from the CO side — the reciprocal
  of `Target install item` — NOT this field; see decision 7.) co-remove.js
  reads `field_2967` as its `remove.removedByField` for the flagged/exclusion
  signal.
- App-wide `Type ≠ Change Order` filter audit on every SOW-consuming surface.
- Confirm how Proposal + Acceptance records get created today (Make vs record
  rules) — that's where the type stamp and the CO apply branch live.

## Make scenarios (not started)

1. **Send to sub** — notify sub, flip status. The webhook payload
   (co-stage-strip.js, 2026-07-14) now carries everything this scenario
   needs: `snapshot` (pricing baseline JSON → store verbatim in
   `field_2972`), `coNumber`/`coName` (ClickUp task lookup), and
   `requestHtml`/`requestText` — the fixed record of exactly what was
   requested (self-contained HTML card + plaintext twin). Scenario
   responsibilities: store snapshot, flip status, notify sub, AND update
   both ClickUp tasks (subcontractor's + internal) — status change plus
   the request record posted as a comment on each.
2. **Send to client (Issue)** — build the CO agreement (adds table +
   removes/credits table + net change) via the existing esignatures
   `document_elements` builder in `proposal-pdf-export.js` (~line 3645);
   create the contract; flip status; store contract id.
3. **Contract signed webhook** — the apply step (decision 6). Also handles
   Declined.
4. Confirm the existing proposal→install conversion can take "only items
   connected to CO-###" as input — it's the acceptance hook.
5. **Publish CO Preview** (bundle shipped 2026-08-20) — a BRANCH of the
   Issue scenario, not its own webhook: both stepper actions fire
   `MAKE_CO_ISSUE_WEBHOOK` with identical full publish payloads, and the
   scenario's FIRST router splits on `stepId`. ⚠️ Add that router before
   using the preview button — without it a preview click runs the full
   Issue flow (contract sent). Preview branch: create the
   published-proposal record from the payload (html → field_2680, token →
   field_2904, tokenized URL → field_2908, expiration → field_2659, Type
   = change order, field_2658 = Published) and STOP — no contract, no
   acceptance, no status flip. Respond `{ success: true }`. Issue branch:
   also flip any prior preview record to Superseded (field_2658).
6. **CO signature-request nudge** (optional) —
   `MAKE_CO_SIGNATURE_REQUEST_WEBHOOK`: ping ops when a client clicks
   "Request the signature copy" on a preview. Payload
   `{ source, publishedProposalId, proposalName, coStatus, pageUrl }`.
   The CTA on both published pages hides until this is configured.

   Builder prerequisites for the preview banner state: **field_2953 (CO
   Status) added to view_3874** (scene_1279) and **exposed through the
   SOW connection on view_3952** (public lookup view — arrives as a
   dotted key). Until then every CO shows the issued-style e-sign banner
   (fails safe, nothing regresses).

## Implementation state (bundle, as of 2026-07-07)

Shipped in commit `2150b90a` (branch `claude/change-order-line-items-mt7w8f`,
PR #98) — **the CO drafting worksheet renders; CO-specific flows are not
built yet:**

- **`worksheet-v2/config.js`** — deployment entry for `view_4079` (SAME SOW
  Line Items object as view_3962/view_3586 → inherits `DEFAULT_FIELDS`
  verbatim, build-SOW money model). `mdfSourceViewKey: 'view_4084'`
  (label field_1642), `hideSow: true` (CO items group by MDF/IDF; SOW pills
  are noise), `hideSourceAccordion: true` (full cutover), `noAddItem: true`
  (add CTA suppressed until the CO add flow exists).
- **`mirror-connection-sync.js`** — MODEL_ONLY `createMirror` instance for
  view_4079 so Connected Devices edits through the CO worksheet fire the
  mandatory field_1957 ↔ field_2197 cascade. No ACCESSORIES_* wired — the CO
  scene has no hidden accessories grid yet (add a view_3888 analogue + config
  if accessory regroups are needed there).
- **`change-record-limit.js`** — view_4079/4084/4086/4088 forced to 1000
  rows/page + pagination hidden (all read whole via the Backbone model).
- **`worksheet-v2/styles.js`** — hides the native view_4079 grid/accordion and
  the three data grids; all keep loading for their models.

### The CO scene's view contract

| View | Object | Role |
|---|---|---|
| view_4079 | SOW Line Items (same as view_3962/3586) | the CO worksheet — the ONLY write surface; needs every card column + inline editing, mirroring view_3962's column setup |
| view_4084 | MDF/IDF locations | L1 group seeding (label field_1642) |
| view_4086 | Install line items (project-connected) | read-only; **removal source** + "already installed" exclusion set |
| view_4088 | Other SOW/proposal line items (project-connected) | read-only; **adopt-from-proposed-scope picker source** — items previously created/surveyed but never part of a greenlit SOW |

The **adoption** concept (view_4088) was added 2026-07-07: besides brand-new
adds, ops can pull in proposal line items that already exist on the project
but never got installed (not part of a greenlit SOW).

## Next build phases (in order)

1. **CO add flows** — "add new line item" (native Knack add link the v2
   toolbar clicks — see worksheet-v2/toolbar.js `handleAction 'add-sow'`) +
   **adopt-from-proposal picker** sourcing view_4088 (canonical
   `ns.picker.open`, default MDF/IDF grouping applies) + **remove picker**
   sourcing view_4086 (creates Remove lines pointing at their Target install
   item). Remove/adjustment lines need a small render branch: red-tinted
   read-only card sourcing display data from the target install record.
2. Make: send-to-client (Issue) + signed-webhook apply. First signable CO,
   ops-only, skipping sub pricing.
3. **Restore-via-CO (re-add a removed install item)** — once a removal CO is
   signed, the install record's `Removed by Change Order` (`field_2967`) is
   permanent; you must NEVER un-set it (that silently reverses a signed,
   invoiced CO). Bringing the item back is a NEW **ADD** change order, not an
   undo. Mechanics reuse existing wiring, no new concept:
   - **Entry point**: on the CO worksheet, list ALREADY-REMOVED install items
     (`field_2967` **is not** blank — the inverse of view_4086's active filter)
     with a **"Restore via CO"** action. Guard against double-restore: don't
     offer it for an install item some add-line's `Target install item`
     (`field_2966`) already targets.
   - **What it creates**: a normal `CO Action = Add` SOW Line Item on the CO,
     with **`field_2966` (Target install item) → the removed install item** —
     i.e. the existing `replaces` link (decision 1's swap carry-over). At
     signature Make creates a FRESH install item; the old one stays
     `Removed by CO-1`. Audit trail: removed by CO-1, restored by CO-2.
   - **Seed from the removed INSTALL item, not the original proposal item** (it
     reflects actual on-site config/QA/photo state; the original base SOW line
     is already consumed and adopting it in place would multi-parent it). If the
     install object doesn't physically carry every SOW-line spec field, fall
     back to seeding from `field_2819` → original SOW line and just attach
     `field_2966` for the removed-item link. **Open: audit which spec fields
     live on the install object vs. the SOW-line object to confirm which seed
     source is sufficient.**
   - **Money self-balances**: CO-1 credited (default original price via
     `field_2966 → field_2819 → original SOW line`); CO-2 re-charges the same
     way → net zero unless adjusted with notes (flexible credit policy).
4. **Known Issue #17 migration on sub-reachable scenes** — ⚠️ PREREQUISITE
   before any worksheet-v2 surface is served to subcontractor logins: the
   `window.SCW.productBucketMap` Builder snippet ships the full-access REST
   key to the browser. Same check for `dropPrefixOptions` (also carries the
   role-filter TODO #11).
5. Sub-originated entry point (deferred). **The sub-facing CO page +
   status-window locking shipped 2026-07-14**: scene_1374 ("Manage Change
   Order" under the sub portal's deployment dashboard) — view_4121 CO
   header form, view_4112 CO line items grid, view_4114 MDF/IDF cards,
   view_4116 install grid, view_4118 v2 source grid, view_4122 status
   details. `worksheet-v2/co-sub-lock.js` locks the ENTIRE scene (cell
   edits, delete/edit/add link columns, header form, MDF cards, photo
   affordances, capture-phase click/submit belt) with a lock banner
   whenever CO Status (field_2953, read off view_4122) doesn't match
   /sub pricing/i — blank/unknown fails safe to locked. Applies to
   everyone on the scene; ops manage from the internal drafting scene.
   **Full drafting deployment shipped 2026-07-14 (same day)**: scene_1374's
   views are 1:1 analogues of the internal CO scene and now run the SAME
   code — worksheet-v2 CO worksheet on view_4112 (config clone of the
   view_4079 entry, incl. its own `createMirror` field_1957↔2197 cascade
   instance), adopt panel on view_4118, remove panel on view_4116
   (`coViewKey: 'view_4112'` steers their post-webhook refetch), MDF L1
   seeding from view_4114, co-header-card + co-value strip on view_4121,
   and the co-scene-header add/adopt/remove strips block. co-sub-lock now
   also flips the v2 worksheet to `.scw-ws-v2--readonly` and hides the
   strips block + adopt/remove panels while locked. Deliberately NOT
   deployed to the sub scene: co-stage-strip (its verbs — Send to Sub /
   Send back / Preview & Issue — are ops actions). Still missing: the
   sub's own hand-back verb ("Submit pricing to SCW" → flips status to
   Ops Review) — the sub currently has no button to end their window.
6. view_4056 chips ("Pending CO-###") + toolbar/card entry points ("New
   Change Order" in the suppressed toolbar slot — worksheet-v2/toolbar.js:151
   `noAddItem` comment anticipates this; "Remove via CO" on the card menu).
7. Invoice wiring + adjustment lines + credit policy.

## Open questions

1. ~~**Removal credit policy** — credit at original price, other amount, or $0 +
   demob fee?~~ **RESOLVED 2026-07-07 (decision 7): flexible, default = original
   price.** Make seeds the Remove line's credit from `field_2819`'s original
   price (negated); ops can override the amount right on the CO worksheet
   (view_4079) and records the why in `CO adjustment reason`. No fixed policy —
   the Remove line is an editable SOW Line Item, so any of original / override /
   $0-plus-demob is just what ops types.
2. **One open Draft CO per deployment?** Needed as the target for the
   "Remove via CO" gesture from view_4056. Recommended: yes.
3. **Remove-flow accessory cascade (flagged 2026-07-14).** Removing a parent
   install item (camera/NVR with mounting hardware) creates ONLY that item's
   Remove line — its accessory/child install items are silently left active,
   so the CO under-credits and the install scope keeps orphaned mounts.
   Direction:
   - **UI**: the Remove gesture (single + bulk — both funnel through
     `co-remove.js fireRemove`) detects the target's accessory children and
     prompts "Also remove N child/accessory items?" Accepted ids join the SAME
     `installItemIds` array in the webhook payload — no payload shape change;
     Make already loops it, creating one Remove line per id with its own
     `field_2966` target + seeded credit.
   - **Detection source (audit needed)**: does the install object carry its own
     accessory back-pointer (a `field_2464` analogue)? If not, derive children
     via `field_2819` → original SOW line → its accessory children
     (`field_2464` reciprocals) → THEIR install records' `field_2819` matches.
   - **Sync on the created Remove lines — recommend NOT mirroring.** Do NOT
     recreate parent/child (`field_2464`) or connected-device
     (`field_1957`/`field_2197`) links between the new Remove lines. They're
     credit lines, not buildable scope — mirroring re-imports the cascade
     fragility of CLAUDE.md Known Issue #12 for zero benefit. Group them
     visually via `field_2966` → install lineage instead. (If a later surface
     genuinely needs the structure, add it then.)
   - Same gap applies to **connected devices**: removing an NVR leaves its
     cameras' install items active but headless — the prompt should probably
     ALSO offer connected children, or at minimum warn.
4. **Proposal→install conversion trigger** — confirm what invokes it today and
   that it can scope to a CO's items.
5. **CO numbering** (CO-001 per deployment vs global) — display label on
   documents, statuses, and chips.
6. **Awarded-sub auto-assign mechanic** (Project connection stamped at apply
   vs filtered dropdown) — see Sub assignment chain.

## Swap pairs — product changes apply IN PLACE (locked 2026-09-01)

The adds+removes ledger stays, but a **product change on an existing install
item is a linked PAIR, not two independent lines** — a swap's physical
install (drop, photos, QA, the install record itself) continues, and a
naive remove+create severed that history (the problem that triggered this
decision).

**Scope (locked same day): a swap is a PRODUCT swap only at this stage.**
Every other field carries over verbatim from the original install item, the
gesture is offered only on rows that carry a product (services/assumptions
have nothing to swap), and the apply writes the product and nothing else. A
broader field-level swap is a future decision, not an extension of this one.

- **Drafting**: ONE gesture — "⇄ Swap Product" on the removal panel
  (`co-remove.js fireSwap`) — through the two EXISTING scenarios, no
  dedicated swap hook (contract documented in `src/config.js`):
  `MAKE_CO_ADD_ITEMS_WEBHOOK` first with the install item's config cloned
  into the normal add payload + `swap: true` + `targetInstallItemId` (the
  add scenario maps it → `field_2966`; an Add carrying a target IS the pair
  marker — no new CO Action values), then `MAKE_CO_REMOVE_ITEMS_WEBHOOK`
  exactly as a plain removal. Add fires first: a lone target-linked Add is
  apply-safe (pricing gap only), a lone Remove would remove the item. The
  user then changes the Add line's product to the replacement on the CO
  worksheet — the one field a swap may change.
- **Accessories ride as their own pairs** — the CO must show what mounting
  is being credited and re-added (the sub prices it off the CO). The add
  payload's `swapAccessories` array carries `{productId, productName,
  targetInstallItemId, qty}` per accessory child (install back-pointer
  `field_2853`, the `field_2464` analogue — answers the detection-source
  audit in the open questions above); the add scenario creates each as a
  `field_2464` child of the device Add with `field_2966` → its own install
  record, and their install ids join the remove call's `installItemIds`.
  `accessoryIds` still ships `[]` — swap accessories come ONLY through
  `swapAccessories`, and the scenario must skip default-accessory
  auto-adds on swap (an untargeted accessory Add would double the mount at
  apply). At accept each accessory Add applies in place exactly like the
  device: product PUT on its own install record; unchanged mount = no-op
  PUT, changed mount = the real price lines the CO already showed.
- **Apply (signature)**: an Add with a `field_2966` target is an IN-PLACE
  UPDATE of that install record's PRODUCT — and nothing else (product-only
  at this stage) — never remove + create. `Removed by CO` (`field_2967`) is
  NOT flipped for paired removes. Photos / QA / acceptance / topology keep
  their identity because the record persists. Unpaired adds and removes keep
  today's behavior exactly.
- **Document**: the signed CO still prices the pair as credit + charge lines
  (pricing transparency unchanged); rendering a pair as one "Changed: X → Y"
  block is a later cosmetic option, not a data-model change.
- **Why not a MODIFY action type**: it reopens the adds+removes ledger and
  drags delta-pricing + e-sign presentation questions with it. The pair
  keeps every locked property — nothing mutates until signature, Make is the
  single writer, the CO lines stay an immutable audit trail.

## Bulk edit: Equipment $ on the CO worksheet (2026-09-18)

The Build Change Order page's worksheet (view_4079) offers the unit
Equipment $ (`field_1960`, the same field the card's Equipment $ stack
edits) in the bulk-edit panel for the cam / reader and equipment buckets,
so a PM can price a batch of CO adds at once. Services and assumptions
don't get it. Mechanism: `bulkExtraFields` on the view's config
(worksheet-v2/config.js), merged onto the shared SOW registry by
`fieldSetFor` (bulk.js); the shared registry itself is unchanged for every
other worksheet. Builder dependency, same as the single edit: `field_1960`
must be an inline-editable column on view_4079. After a successful bulk
save the view refetches, so the CALC cells (net unit, line total) follow.
Test: `tests/worksheet-v2/test-co-bulk-fields.js`.


## Recurring licenses on the CO worksheet (2026-09-21)

License-bucket lines (bucket `645554dce6f3a60028362a6a`, or any bucket whose
label starts "License") are set apart on every worksheet-v2 view, the CO
worksheet included: `groups.js` routes them into their own synthetic L1
"Recurring licenses" (whatever MDF/IDF the record carries — a license is not
installed anywhere), always the last group, flagged `isLicense`; `render.js`
gives that header an indigo accent and the sub line "billed separately ·
recurring · not in the project total" (its money reads "… recurring");
`card.js` flags the card `scw-ws-v2-card--license` and exports
`isLicenseBucket`; `summary.js` lists them in their own section AFTER the
Total ("Recurring licenses — billed separately", subtotal "not in Total") and
never counts them in the totals — the worksheet reads the way the proposal
does, where licenses sit under Recurring Services below the project totals.
`tests/worksheet-v2/test-license-group.js`. The CO value strip
(`co-value.js`) keeps licenses out of Adds / Credits / Net change and shows
them on a fourth tile, "Recurring licenses · billed separately · not in net
change" (their extended net; the sub strip never counts them);
`tests/worksheet-v2/test-co-value.js`. co-stage-strip leaves license lines
out of the sub-pricing snapshot, the request document and the unpriced
count — a license is not the sub's to price; the CO proposal bills it
under Recurring Services on its own.

**⚠️ Builder dependency (2026-09-21):** all of the above only sees license
lines the CO worksheet view LOADS. On the SOW pages licenses live in their
own Licenses accordion (view_3369 / view_3471 / view_3371) and the
worksheet grids leave them out; if view_4079 (and the sub's view_4112)
carry the same bucket filter, a license added to a CO through the add-item
form exists on the CO but never reaches the page — the worksheet, the value
strip ("0 lines") and the tray all read the view's model. Either drop the
License-bucket exclusion from view_4079 / view_4112 (the bundle then sets
them apart as above), or add a Licenses grid to the CO scene.

## Recurring services on the proposal / e-sign document (2026-09-21)

The e-signatures agreement is built by Make from `payload.html` — the same
document HTML `proposal-pdf-export.js` renders for the PDF and the published
page. Recurring services / licenses come from the proposal scene's licenses
grid (view_3371, `recurringGrids`) and render in a `.recurring-section`
BELOW the Project Totals (skipped when that grid is empty,
`hideEmptyGrids`). Since 2026-09-21 the section carries a note under its
title — "Recurring — billed separately on its own cycle. Not included in the
Project Totals above." — and the e-sign element manifest
(`buildSowDocumentElements`) emits it as a text element right after the
section header, so the signer reads it in the agreement, not just the PDF.
`tests/proposal/test-recurring-note.js` (the builders are exported as test
seams on `SCW.pdfExport`). Whether a given CO's licenses appear depends on
view_3371 listing them on that proposal's scene at publish time.

## Make 13.06b: swapped items came out "Removed by CO" (2026-09-21)

Scenario *13.06b | CHANGE ORDER | True Deployment Records based on signed CO*
iterates the CO's lines (`73.view_3896`) through a router with three routes
— ADD (Add, no target) creates an install record; REMOVE (Remove) flags the
target install record's field_2967; SWAP (Add with a target) updates the
target in place and clears field_2967. A Make router runs EVERY matching
route per bundle, and a swap is two lines targeting one install record: the
Add line took the SWAP route, then the pair's Remove line (drafted after
the Add, so later in the array) took the REMOVE route and flagged the same
record — every swapped device and its ride-along mount ended in the
worksheet's "Removed by CO" fold (1818CO: RA-I-068 / RA-I-069). Fix
(blueprint patched, handed back as "… (swap fix).blueprint.json"): the
REMOVE route's filter gains `array:notcontain` — the target ids of every
Add line in the CO (`map(flatten(map(73.view_3896; "field_2966_raw";
"field_2965_raw"; "Add")); "id")`) must NOT contain this line's target
(`first(map(87.field_2966_raw; "id"))`); SWAP's record_id uses the same
`first(map(...))` form as REMOVE. Records already mis-flagged need
field_2967 cleared by hand (the scenario cannot be re-run for a signed
CO).

## Accepted without an e-signature — two paths (2026-10-01 — PREPPED, not yet live)

Ops sometimes approves a CO without an e-signature round trip: either the
client already approved it another way (email / verbal / PO / contract allows)
and SCW **bills** it, or SCW eats it (e.g. "Mount Credit: techs returned an
unused mount") and it is **not billable**. Both still need the locked Proposal
+ Acceptance records (the audit trail and what 13.06b iterates); neither has an
esignatures contract.

### Equipment order and contact on the no-signature paths (2026-12-09 — bundle built, Make patched live, no Builder field)

Polyguard SW2188CO was authorized as not billable (63 lines, 33 cameras + 30 mounts, all $0 to the
client). 13.03 → 13.06b created the install records, then 13.06b [330] called 11.06 (equipment order),
which stopped at [118] (get the acceptance's contact `field_1089`): nobody signs on that path, so there
is no contact. No order was placed only by accident: 11.06 checks neither price nor billability, and
with a contact it would have reordered equipment already on site. "Approve without client signature"
has the same missing contact, so a billable CO approved that way that DOES need equipment got none.

Bundle (`co-equipment-order.js`, `co-stage-strip.js`, `ops-stepper.js`):
- Both windows ask **"Are we shipping equipment for this change order? Create an equipment order."**,
  default Yes, with the count of lines 11.06 would order (a product, qty > 0, not Other Services /
  Assumptions, CO action not Remove; view_4079 on the CO page, view_4140 on the preview page). No such
  line → "No equipment lines — no order will be created" and both choices disabled.
- **Approve without client signature** requires the client contact who approved (the Issue step's
  view_4124 contacts, no email needed) and prefills the reason "<name> approved by …".
- **Authorize as not billable** shows a "Ship-to contact" picker only when the order is Yes, and then
  requires it. The CO page has no contacts grid: it reads view_4124 by the preview page's address
  (`/v1/scenes/scene_1096/views/view_4124/records?…&proposal_id=<coSowId>`).
- Payload keys (all three CO approvals): `approvalPath` (`signed` / `no-signature` / `not-billable`),
  `createEquipmentOrder` (Issue always true), `equipmentOrderLines`, `contactId`, `contactName`.
- The accepted card on the CO page reads "Accepted · not billable · equipment ordered / · no equipment
  order" from the " · No equipment order" suffix Make appends to the reason (`field_3311`), else the
  same-browser marker (`ACC.equipOrder` stays blank: no Builder field).
- Test: `tests/change-orders/test-co-equipment-order.js`.

Make, patched live 2026-12-09 through the Make connector (NOT run live yet; no Builder field — the flag
rides the payload):
- **13.03** (4826518): the two calls to 13.06b, [249] (authorize-not-billable) and [263]
  (approve-without-signature), send `createEquipmentOrder` beside `acceptedProposalID` / `acceptanceID`;
  [234] writes `contactId` to the acceptance's `field_1089` and `field_933` ([251] already wrote
  `recipient.id`); [234] and [251] write the reason `field_3311` = `reason` + " · No equipment order" when the
  flag is false ([251] wrote no reason before).
- **13.06b** (4903090): [330] (→ 11.06) has the filter `createEquipmentOrder` is not `false` (case-insensitive).
  The signed path (the e-sign receiver) sends no flag, so it still orders.
- **11.06**: unchanged. [118] reads the contact as its second step, so a missing contact stops the run
  (error + stored incomplete execution) before anything is ordered.
- First live checks: a not-billable approval with "No" → 13.06b's run shows [330] filtered out, and the
  acceptance reason ends " · No equipment order"; one with "Yes" + a contact → 11.06 runs with a contact.

Still to do:
- Messages per `approvalPath` (no "Signed" notice on the two no-signature paths; "Equipment: N lines
  ordered" / "not ordered" instead of a $0.00 client figure).

### Where the truth lives

The SOW's CO Status is the **stage** only — every accepted path writes the one
value `Accepted`. The **Acceptance record** carries the facts, as flags in the
same family as approved-for-terms / payment / signed (it has no status field by
design, and it will be reused as the billing vehicle for service-call SOWs):

| Path | `field_2766` signed | `field_3309` approved w/o signature | `field_3310` not billable |
|---|---|---|---|
| e-signed | Yes | No | No |
| approve without client signature | No | Yes | No |
| authorize as not billable | No | Yes | Yes |

plus the **reason** (`field_3311` INPUT_approved not billable reason, paragraph),
stamped by Make from `payload.reason`. Derivations are pure flag logic:
*accepted* = signed OR approved-w/o-sig; *invoiceable* = accepted AND NOT
not-billable. Nothing about billability or the reason is written to the SOW.

### Authorize as not billable (CO drafting page)

- **UI** (`co-stage-strip.js`): third Ops Review exit, `[Send back to sub]
  [Authorize as not billable] [Preview & Issue →]` (secondary styling). Click →
  modal with the consequences + a **required reason** (seeded from CO Notes).
  On confirm it POSTs `MAKE_CO_ISSUE_WEBHOOK` with `stepId:
  'authorize-not-billable'` and a payload **built on the CO page** (no preview
  page needed): raw line snapshot `jsonString` (`{ sowRecordId, view_3896 }`
  from view_4079's records), an **internal authorization card** as
  `html`/`htmlPdf` (sub labor + **equipment** + **the reason**, grouped by
  MDF/IDF — the send-to-sub card builder with an Equipment column), `totals`,
  `reason`, `signed: false`, client totals = 0, `recordId`/`sourceRecordId`.
  No client-side writes. Make owns the status flip; the page flips
  optimistically and keeps a same-browser marker. Terminal — no undo.
- **13.03 route** (`authorize-not-billable`, exists; see fixes): Proposal (Type
  CO, `htmlPdf` = the card, snapshot from `jsonString`, **no customer token**)
  → Acceptance [234] with `field_3309 = Yes`, `field_3310 = Yes`, reason →
  CO Status `Accepted` [240] → Slack [247] → 13.06b trigger [249]. 13.06b's
  invoice gate skips it (read `10.field_3310`, not the SOW status).

### Approve without client signature (preview page)

- **UI** (`ops-stepper.js`, step `approve-without-signature`): amber CO-mode
  step between Preview and Issue; modal = the same single required reason.
  Fires `MAKE_CO_ISSUE_WEBHOOK` with the normal FULL publish payload plus
  `noSignature: true`, `signed: false`, `reason`, `status: 'Accepted'`.
- **13.03 route** (exists as of 2026-10-01 — route 0 minus the AGREEMENTS branch; `CO_APPROVE_WITHOUT_SIGNATURE_READY` flipped the same day):
  Proposal (Type CO, published + token) → Acceptance with `field_3309 = Yes`,
  `field_3310 = No`, reason, `field_2767` = the PDF → CO Status `Accepted`
  (skips Issued) → Slack → 13.06b trigger (with `"signed": false`). 13.06b
  invoices it (status Accepted, `field_2200 ≠ 0`, `field_3310 = No`).

### Make fixes required before either goes live (found in the 2026-10-01 blueprints)

1. **13.03 router [235] → the filter on [236]** is `stepId = issue-change-order`
   inside the not-billable branch — never true, so [236]–[249] never run.
   Delete the filter.
2. **13.06b [169]** writes `field_2953 = "Accepted"` at the tail of every run —
   retire it; each caller writes the status itself (13.03's routes already do;
   **00.00** needs an `Accepted` write on the SOW in its CO branch before [95]).
3. **13.06b [15]** sets `field_2766` = Yes on every run — map it to
   `{{if(220.signed = false; false; true)}}` (both new payloads send
   `signed: false`; 00.00 [95] sends nothing → true).
4. **13.06b invoice gate** (router [54] route 0): read the Acceptance flag
   `10.field_3310 = No` instead of `field_2953 notcontain "not billable"`.
5. **Column parity**: 13.06b reads these off each snapshot line — `1946 1948 1949
   1951 1953 1956 1957 1958 1960 1962 1963 1964 1965 1983 1984 2020 2035 2150
   2172 2219 2230 2231 2240 2461 2464 2479 2673 2965 2966`. Verify
   `field_1948`, `field_1956`, `field_1962`, `field_1963`, `field_2172`,
   `field_2673`, `field_2966` are columns on **view_4079** (nothing in the
   worksheet config references them); a missing one lands blank on the created
   install record.

### How the pages show it

- **CO page strip**: reads the Acceptance from the hidden Acceptance grid on the
  CO scene (`view_4164` — acceptances on the parent page's **project**, columns
  `field_2755`/`2766`/`3309`/`3310`/`3311`), matched to this CO through its
  published proposals (view_4125).
  Not billable → slate **NOT BILLABLE** tag, stepper drops the Issued node and
  ends on "Accepted · not billable", note "Authorized as not billable — Why: …".
  Approved without signature → amber **NO SIGNATURE** tag + "Accepted —
  approved without client signature. Why: …". Until the grid exists it falls
  open to the same-browser marker written at the click.
- **Status drift (2026-10-29)**: because 13.06b [169] writes `Accepted` LAST and [15]
  sets `field_2766` FIRST, a run that dies in between leaves the acceptance signed and
  the SOW at Issued (seen on SW1855CO). The CO page strip (`acceptanceDrift()`: a signed /
  approved acceptance on `ACC.view` while the status is Draft…Issued) swaps the stage
  verbs for an amber "status not updated" notice naming the fix and tags the header
  pill; the deploy drawers' CO cards (`co-cards.js`, acceptance grid view_3914 /
  view_4066 or the through-connection `field_2766` column) wear the same amber tag. The
  stored status is still what the pill shows — the tag says it is stale. Fix #2 above
  (the caller writes Accepted) plus stored incomplete executions on 13.06b remove the
  window; until then the flagged CO is repaired by hand after reading the 13.06b run.
- **Manage Deployment acceptance cards** (`acceptance-card.js`): the signature
  pill reads the flags — "Approved without client signature" (green) instead
  of "Agreement not signed", plus a slate "Not billable" pill.
  The accordion tally and the Paperwork tile count such a row as settled too
  (2026-10-30: "all accepted", never "awaiting signature"). A populated signed-PDF
  tile is writable again the same day (it had rendered read-only): the pencil opens
  the uploader (replace / "Remove file"), the hover × removes the file after a
  confirm — a clear of `field_2767` through view_3914, nothing else changes.
  Row order (same day): the base-scope acceptances first, then the change orders
  oldest → newest by the proposal's quote number (`orderRows`); waiting rows no
  longer float to the top. The PROJECT footer sums accepted rows only; an
  unsigned CO's money sits in a NOT YET ACCEPTED band under it (same day).
- **Ops lock** treats any `Accepted` as final; the sub strip reads "Approved by
  SCW — your pricing stands" on the not-billable path.

### Builder checklist

- CO Status `field_2953` options: Draft / Pending Sub Pricing / Ops Review /
  Issued / **Accepted** / Declined / Void (no `Applied`, no billable variants).
- Acceptance: `field_3309`, `field_3310`, `field_3311` reason (done);
  `field_3308` on the SOW is unused — remove it.
- Hidden Acceptance grid on the CO scene: `view_4164` (done) — must carry
  `field_2755`, `field_2766`, `field_3309`, `field_3310`, `field_3311`.
- Then flip `CO_AUTHORIZE_NOT_BILLABLE_READY` / `CO_APPROVE_WITHOUT_SIGNATURE_READY`
  in `src/config.js` once each Make route exists (without the route the Issue
  scenario would send a contract on the payload — the buttons refuse to fire
  while false).
