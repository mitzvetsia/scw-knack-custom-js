# CLAUDE.md — SCW Knack Custom JS

## Project Overview

Custom JavaScript bundle for a **Knack** (no-code platform) application used by **SCW** (a field services / construction company). The code enhances Knack's default UI with custom worksheets, collapsible groups, boolean toggle chips, dynamic cell coloring, inline photo rows, and many other UX improvements.

The bundle is concatenated (not transpiled) and served via **jsDelivr CDN** from tagged GitHub releases.

## Repository Structure

```
src/
  config.js              # Global SCW namespace + version + webhook URLs
  util.js                # Binding helpers: SCW.onViewRender(), SCW.onSceneRender()
  knack-bundle.js        # Empty — the entry point is build.sh, not this file
  features/
    device-worksheet.js        # Largest module — summary row + expandable detail panel
    group-collapse.js          # Collapsible L1/L2 table groups with localStorage persistence
    dynamic-cell-colors.js     # Conditional cell highlighting (empty/zero → color)
    boolean-chips.js           # Yes/No toggle chips replacing inline-edit booleans
    global-styles.js           # Global CSS overrides (headings, KTL accordion styling)
    preserve-scroll-on-refresh.js  # Scroll preservation + post-edit restoration coordinator
    extract-hsv-color.js       # Per-view color theming via _hsvcolor= keyword
    inline-photo-row.js        # Photo strip rows beneath device worksheets
    sub-bid-document.js        # Sub preview-bid page: the bid document (page + PDF, one build)
    proposal-grid.js           # Proposal grid enhancements
    ...                        # ~40+ feature modules total
    ratking/                   # Legacy "ratking" modules split into focused files
      default-field-values.js
      discount-copy-tweaks.js
      hash-bump-record-update.js
      modal-backdrop-click-disable.js
      post-inline-edit-behavior.js
      scene-776-stub.js
      timepicker-init.js
    legacy/                    # Deprecated feature modules kept for compatibility
dist/
  knack-bundle.js              # Built artifact — concatenation of all src files
build.sh                       # Concatenates src files → dist/knack-bundle.js
release.sh                     # Build + commit + tag + push to main + CDN URL
save.sh                        # Commit source changes only (excludes dist/)
```

## Build System

**No npm, no bundler, no transpiler.** The build is a simple `cat` concatenation defined in `build.sh`.

### Key Commands

| Command | Description |
|---------|-------------|
| `bash build.sh` | Concatenates all `src/` files into `dist/knack-bundle.js` |
| `bash save.sh "commit message"` | Stages source only (excludes dist/), commits, and pushes |
| `bash release.sh v1.1.XXX` | Requires clean tree → builds → commits → tags → pushes to main |

### Build order matters

`build.sh` explicitly lists every source file in dependency order. When adding a new feature file:
1. Add the file to `src/features/`
2. Add it to `build.sh` in the correct position (after its dependencies)
3. Run `bash build.sh` to rebuild the dist bundle

### Testing branch builds (NO release needed)

**Do NOT assume the user must run `release.sh` (or that a tagged release) is
required before changes are testable.** jsDelivr serves the bundle from ANY
git ref — including a raw commit SHA — so the moment you `git push` a branch
commit that includes a rebuilt `dist/knack-bundle.js`, that exact build is
live on the CDN:

```
https://cdn.jsdelivr.net/gh/mitzvetsia/scw-knack-custom-js@<commit-sha>/dist/knack-bundle.js
```

The user pins the Knack loader directly to the pushed commit hash, so every
branch push is immediately testable in the live app. **Never** tell the user
that "this won't take effect until a release" or ask "did you release?" — and
never block a debugging loop on a release. Just rebuild (`bash build.sh`),
commit the `dist/` change, push the branch, and the new build is live at that
SHA. (jsDelivr caches per-ref; a commit SHA is immutable so there's no cache
staleness to worry about — each new commit is a new URL.)

### Release workflow (production tags only)

Tagged releases are for cutting a stable production version, not for testing.

1. Commit all source changes first (use `save.sh` or manual git)
2. Ensure working tree is clean
3. Run `bash release.sh v1.1.XXX` (increments the patch number from latest)
4. The release commit contains only the rebuilt `dist/knack-bundle.js`
5. CDN URL: `https://cdn.jsdelivr.net/gh/mitzvetsia/scw-knack-custom-js@vX.X.X/dist/knack-bundle.js`

## Investigating a report — FIRST confirm which bundle is live and that it loads

Do this before reading any source or data, on every "something is broken" investigation
(added 2026-12-18 after a diagnosis was done against a checkout 283 commits behind the live
bundle, on a day the bundle was not loading correctly):

1. **Read the live loader.** `curl https://appcdn.cloud-database.co/594319f83817c2580c853138/custom/main.js`
   is the app's Builder JavaScript. Its first lines pin the bundle URL and commit, e.g.
   `https://rawcdn.githack.com/mitzvetsia/scw-knack-custom-js/<sha>/dist/knack-bundle.js`
   (the loader has used **githack**, not only jsDelivr — read the host, don't assume it).
2. **Fetch the pinned bundle** and check it: HTTP 200, a JavaScript content type, a plausible
   size (several MB), and `node --check` passes. A 404 / 5xx / HTML error page / parse error
   means the bundle is NOT loading and every custom feature is off — report that first; the
   symptoms are then raw Knack behavior, not a feature bug.
3. **Read source at the pinned commit**, not at `main` and not at the session's branch:
   `git fetch origin <sha>` then `git show <sha>:<path>` (or check it out). `main` can be
   months behind the live pin.
4. **Say what this does not prove.** It shows what is served NOW. It cannot show that the
   bundle loaded in the reporter's browser at the time (CDN blip, stale tab, a pin changed
   mid-session). When timing matters, ask for the browser console errors or a hard refresh.

## Architecture & Conventions

### Global Namespace

All custom code lives under `window.SCW`. Core utilities:
- `SCW.onViewRender(viewId, handler, ns)` — bind to Knack view render, auto-deduped
- `SCW.onSceneRender(sceneId, handler, ns)` — bind to Knack scene render, auto-deduped
- `SCW.CONFIG` — version, webhook URLs
- `SCW.groupCollapse` — public API for group-collapse coordination
- `SCW.scrollPreserve` — public API for scroll save/restore

### IIFE Module Pattern

Every feature file is wrapped in an IIFE:
```js
(function () {
  'use strict';
  // ... feature code ...
})();
```

### Knack Event System

Features bind to Knack's jQuery-based event system:
- `knack-view-render.{viewId}` — fires when a specific view renders
- `knack-scene-render.{sceneId}` — fires when a scene renders
- `knack-scene-render.any` — fires on any scene render
- `knack-cell-update.{viewId}` — fires after inline edit save

Always use **namespaced events** (e.g., `.scwGroupCollapse`, `.scwBoolChips`) and `off().on()` to prevent duplicate bindings.

### CSS Injection Pattern

Features inject `<style>` elements with unique IDs to prevent duplicates:
```js
const STYLE_ID = 'scw-feature-name-css';
if (document.getElementById(STYLE_ID)) return;
var style = document.createElement('style');
style.id = STYLE_ID;
style.textContent = css;
document.head.appendChild(style);
```

### Knack Field/View References

**When telling Micah about a view, always say where it is** (2026-11-17: "whenever you tell me about specific grids or
views, I need some more information to find them like what page they're on"): the page name, its menu path and the view's
title — e.g. "view_4166, the 'Edit / Rename MDFs & IDFs' grid on BUILD SOW (Projects → Project Dashboard → BUILD SOW)".
Look it up in the public schema (`https://us-api.knack.com/v1/applications/594319f83817c2580c853138`, no key needed):
`scenes[].views[]` for the view, `scene.parent` (a slug) for the page chain.

- Views: `view_XXXX` (e.g., `view_3512`, `view_3505`)
- Fields: `field_XXXX` (e.g., `field_2400`, `field_2415`)
- Scenes: `scene_XXXX` (e.g., `scene_1085`)

Configuration is always at the top of each feature file in a `CONFIG` or `VIEWS` constant. When modifying behavior for a specific view/field, edit the config — not the core logic.

### Reading Connection Fields from Table DOM

Connection fields in Knack table cells have a specific DOM structure that differs from plain text fields. Every table cell is wrapped in a `<span class="col-N">` container. Understanding this structure is critical when scraping data from hidden views.

**Connection field cell (populated):**
```html
<td class="field_2644 cell-edit" data-field-key="field_2644">
  <span class="col-2">
    <span class="64a1b2c3d4e5f6a7b8c9d0e1" data-kn="connection-value">
      Display Label Text
    </span>
  </span>
</td>
```

Key details:
- The **record ID** of the connected record is the `class` attribute on the inner `<span>` (a 24-character hex string like `64a1b2c3d4e5f6a7b8c9d0e1`)
- The inner span has `data-kn="connection-value"` — use this as the selector
- The span's `textContent` is the display label (identifier)
- Multi-connection fields repeat the inner span for each connected record

**Connection field cell (empty / blank):**
```html
<td class="field_2644 cell-edit" data-field-key="field_2644">
  <span class="col-2">
    &nbsp;
  </span>
</td>
```

There is no inner `<span data-kn="connection-value">` — only `&nbsp;` inside the wrapper.

**Rich-text / HTML field cell:**
```html
<td class="field_2695 cell-edit" data-field-key="field_2695">
  <span class="col-3">
    <div style="...">actual HTML content</div>
  </span>
</td>
```

Use `innerHTML` (not `textContent`) to preserve the rendered HTML. Remember the outer `<span class="col-N">` wrapper will be included — account for it when processing.

**Extracting connection record IDs from a table cell:**
```js
var cell = tr.querySelector('td.field_XXXX');
if (cell) {
  var span = cell.querySelector('span[data-kn="connection-value"]');
  if (span) {
    var recordId = span.className.trim();   // 24-char hex ID
    var label    = span.textContent.trim();  // display text
  }
  // If no span found, the connection is blank
}
```

**Reading from Knack model vs DOM scraping:**
- **Knack model** (`Knack.models`): use `record[fieldKey + '_raw']` for connection fields — returns `[{id, identifier}]`. Plain fields are at `record[fieldKey]` and may contain HTML.
- **DOM scraping**: more reliable for rich-text fields (`field.innerHTML`) and JSON fields (`field.textContent`). Always try DOM first when the view is on the same scene (even `display:none` views have their elements in the DOM).
- When scraping, `td.field_XXXX` selects the cell (field key is a CSS class on the `<td>`), then navigate into the `<span class="col-N">` wrapper to reach the actual content.

### ⚠️ `field_1957` ↔ `field_2197` are SEPARATE fields kept aligned by the cascade

On the SOW Line Item object, **Connected Devices** (`field_1957`, the
multi-connection on an NVR/switch pointing at its cameras/readers) and
**Connected To** (`field_2197`, the single-connection on a camera/reader
pointing back at its NVR/switch) are **two independent Knack fields, NOT
the two halves of one reciprocal Knack connection.** Knack does **not**
auto-sync them. They are kept consistent **only** by the cascade code in
`src/features/mirror-connection-sync.js` (the forward cascade: edit
`field_1957` on the parent → it writes `field_2197` on each added child and
clears it on each removed child; plus the inverse `-recip` handler for
direct `field_2197` edits).

Consequences you must respect:
- **Never assume writing one side updates the other.** If you write
  `field_1957` you must let (or make) the cascade write `field_2197`, and
  vice-versa — otherwise the two fields drift out of alignment.
- **The cascade's read of "what is currently selected" must be
  authoritative.** It diffs the parent's chosen children against the set of
  children currently pointing back, then adds/removes `field_2197`
  accordingly. If that read is stale (e.g. a `model.fetch()` racing ahead of
  a not-yet-committed PUT repopulates the old value), the diff over-removes
  and **clears connections that are still selected.** This is why the v2
  picker passes the exact chosen ids through the `knack-cell-update`
  dispatch as a 5th arg (`triggerIds`) — the cascade uses them verbatim
  instead of re-deriving from the Backbone model. Preserve that contract;
  don't "simplify" the cascade back to reading the model snapshot.
- The same field pair + cascade applies on every view that renders this
  object: `view_3505`/`view_3586`/`view_3610`/`view_3921`/`view_3962`
  (each has its own `createMirror()` instance).

### Data Saving Patterns

Features use Knack's internal APIs for saving data, in order of preference:
1. `Knack.views[viewId].model.updateRecord(recordId, data)` — preferred
2. `Knack.models[key].save(data)` — fallback
3. Direct `$.ajax` PUT to Knack REST API — last resort

### ⚠️ Pushing many PUTs at once — ALWAYS cap concurrency + retry with backoff

**Any time a feature fires more than a handful of PUTs/POSTs in one user
action (bulk field writes, unlocking/finalizing N rows, mirroring a
connection cascade, etc.), you MUST run them through a concurrency-capped
queue with retry-and-backoff.** Knack's REST API rate-limits at **~10
req/s** and silently returns **429** for the overflow — so a naive
`Promise.all` over 20–30 records reliably loses several writes, and any
`Promise.all` that rejects on the first error also produces a *false*
"failed" toast while most writes actually landed.

The canonical implementation is in
`src/features/mirror-connection-sync.js` (the `knackPutKeepalive` queue
+ `knackPutKeepaliveWithRetry`). The Reopen Bid handler in
`src/features/bid-review/init.js` (`handleReopenBid`) is a second,
self-contained copy of the same pattern. Copy one of these — do **not**
hand-roll a bare `Promise.all` of PUTs. Required pieces:

1. **Concurrency cap** — never more than ~4 requests in flight
   (`MAX_CONCURRENT`). Excess requests queue and start as slots free.
2. **Retry with exponential backoff + jitter** on *transient* failures
   only — HTTP `429`, `5xx`, `408`, and network/`status 0`. Use
   `BASE_BACKOFF * 2^(attempt-1) + random jitter`, up to ~4 attempts.
   **Do not retry permanent `4xx`** (403/404/400) — they won't recover.
3. **Settle, don't reject** — each write resolves to a
   `{ ok, recordId, status }` result so one failure never rejects the
   batch. Tally results afterward and report full / partial / total
   failure precisely (and `console.warn` per-record failures when
   `CONFIG.debug`).

### Setting Form Fields Programmatically

Knack maintains an internal model for form data that is separate from the DOM. Changing DOM values alone (e.g., `$.val()`) will **not** persist on submit — you must also fire a `change` event so Knack's model syncs.

**Connection fields** (Chosen.js dropdowns):
```js
var $select = $('#view_XXXX-field_YYYY');
var $hidden = $('#kn-input-field_YYYY input.connection[name="field_YYYY"]');

$select.val(recordId);
$select.trigger('chosen:updated');   // refresh Chosen UI
$select.trigger('liszt:updated');    // legacy Chosen event
$hidden.val(recordId);               // sync the hidden input
$select.trigger('change');           // ← CRITICAL: syncs Knack's internal model
```

**Standard fields** (text, number, etc.):
```js
$('#view_XXXX-field_YYYY').val(newValue).trigger('change');
```

The `change` event is the key — without it, Knack reads stale/empty data from its internal model on form submit, even though the UI looks correct.

### Picker conventions — record pickers ALWAYS group by MDF/IDF + canonical sort

**Any custom picker that serves SOW line-item RECORDS MUST group its options by
MDF/IDF and sort them in the SAME order as the worksheet devices.** This is a
hard UI/UX consistency rule — wherever a user picks a record (parent, connected
devices, connected to, …) they should see the same grouping and order as the
grid. Don't hand-roll a per-picker `groupBy`/sort.

This is already the **default** in `worksheet-v2/picker.js` (`ns.picker.open`):
- **Grouping**: with no `groupBy`, the picker groups by `field_1946` (MDF/IDF)
  via the canonical `groupByMdfIdf`. No-MDF records sink to a "No MDF / IDF"
  group at the bottom.
- **Sort**: every group's items use the canonical comparator — `field_2218`
  (proposal-bucket sortOrder) asc → display label (natural/numeric) → record id.
  Identical to the worksheet's default device order (`worksheet-v2/groups.js`).

So **a new record picker needs to do nothing** — call `ns.picker.open` *without*
a `groupBy` and it gets the canonical grouping + sort for free. If you need the
grouping fn explicitly, it's exported as `ns.picker.groupByMdfIdf`.

**Non-record pickers** (products, MDF/IDF locations, prefixes, SOWs — candidates
with no `field_1946`) collapse to a single flat list automatically, or opt out
explicitly with `groupBy: false`. The canonical sort still applies (it falls
back to label when `field_2218` is absent), so those lists stay alphabetical.

### MDF/IDF location numbering rule

On the MDF/IDF location object (type `field_1641`, ## `field_2458`, name
`field_1943`, notes `field_1643`, survey notes `field_2457`, computed display
name `field_1642`): **HEADENDs never carry a ## — only IDFs are numbered.**
Any UI that edits locations must hide the number input for HEADENDs and clear
`field_2458` when a location is converted to HEADEND. Reference
implementations: `mdf-idf-cards.js` (number box omitted for HEADEND) and
`bid-review-v2/mdf-manage.js` (## hidden + cleared on designator flip).

### Warning Icons in Card Headers

All warnings in device-worksheet card headers use the same pattern:
- **Class**: `scw-cr-hdr-warning` — placed inside `.scw-ws-warn-slot`
- **Color**: `#b45309` (amber) — defined in `connected-records.js`
- **Icon**: Triangle SVG with exclamation mark:
```html
<span class="scw-cr-hdr-warning" title="Warning description">
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
       stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
    <line x1="12" y1="9" x2="12" y2="13"/>
    <line x1="12" y1="17" x2="12.01" y2="17"/>
  </svg>
</span>
```
- Use the same amber color for inline warning messages below fields
- Never use red/pink for warnings — reserve red for errors and destructive actions

### MutationObserver Pattern

Many features install MutationObservers to re-apply enhancements after Knack re-renders the DOM. Always:
- Guard against duplicate observers (e.g., `$view.data('scwObsKey')`)
- Debounce observer callbacks (typically 100-250ms)
- Support suppression flags for coordinated restoration sequences

### Coordination Between Features

The `preserve-scroll-on-refresh.js` module acts as a post-edit coordinator:
- Suppresses auto-enhancement during intermediate DOM states
- Orchestrates restoration order: group-collapse → KTL accordions → scroll
- Features expose APIs on `window.SCW` for the coordinator to call

### Out-of-bundle Knack Builder snippets

A handful of features depend on globals populated by inline JS code
pasted into Knack Builder's app-level "JavaScript" settings — NOT
shipped in `dist/knack-bundle.js`. They run before the bundle and
expose data via `window.SCW.<thing>` for in-bundle features to read.

If a feature relies on `window.SCW.<foo>` but no in-bundle setter
exists, it's almost certainly a Builder snippet. Lose the snippet,
you lose the global, you lose the feature — but a `grep` won't tell
you any of that.

#### `window.SCW.productBucketMap` (used by filter-products-by-bucket.js, bulk-add-mounting-box.js, and v2 product picker)

**Source of truth (2026-10-09): `knack-snippets/product-catalog-loader.snippet.js`** — the live
Builder snippet, key blanked. It builds `productMap` (`{ name, buckets, subAllowed (field_2433),
salesAllowed (field_2434) }`), `productBucketMap`, `mountingBoxProducts` and `productMapReady` in one
paginated fetch; re-paste it into Builder on any change. The older minimal snippet below is kept
for the shape of the bucket map only.

Map of product id → array of proposal-bucket connection ids:

```js
{ '<productId>': ['<bucketId1>', '<bucketId2>'], ... }
```

Populated by this Builder snippet (one-time fetch on app boot):

```js
(function () {
  var APP_ID  = Knack.application_id;
  var API_KEY = '###';   // TBD — fill from Builder → Settings → API & Code; never commit the value
  var PRODUCT_OBJECT = 'object_8';
  var BUCKET_FIELD   = 'field_133';   // proposal bucket on the Products object
  var STATUS_FIELD   = 'field_956';   // Status (filter to "Enabled")

  var filters = encodeURIComponent(JSON.stringify([
    { field: STATUS_FIELD, operator: 'is', value: 'Enabled' }
  ]));

  window.SCW = window.SCW || {};
  var map = {};

  function fetchPage(page) {
    $.ajax({
      url: 'https://api.knack.com/v1/objects/' + PRODUCT_OBJECT +
           '/records?rows_per_page=1000&filters=' + filters + '&page=' + page,
      type: 'GET',
      headers: {
        'X-Knack-Application-Id': APP_ID,
        'X-Knack-REST-API-Key': API_KEY
      },
      success: function (res) {
        var records = res.records || [];
        for (var i = 0; i < records.length; i++) {
          var rec = records[i];
          var raw = rec[BUCKET_FIELD + '_raw'];
          var buckets = [];
          if (Array.isArray(raw)) {
            for (var j = 0; j < raw.length; j++) {
              if (raw[j] && raw[j].id) buckets.push(raw[j].id);
            }
          } else if (raw && raw.id) {
            buckets.push(raw.id);
          }
          if (buckets.length) map[rec.id] = buckets;
        }
        if (res.total_pages && page < res.total_pages) fetchPage(page + 1);
        else window.SCW.productBucketMap = map;
      }
    });
  }
  fetchPage(1);
})();
```

Notes:
- Pulls EVERY Enabled product across paginated 1000-row batches. On
  catalogs with thousands of products this can be slow on cold load.
- Exposes ONLY the id → bucket map. No product names. Features that
  need names (e.g. a v2 product picker) must source those separately
  — typically from a hidden Knack view that exposes name + id, with
  the bucket map used purely to FILTER candidates.
- **API keys are NEVER committed to this repo** — snippet copies here
  (and in knack-snippets/) carry a `###`/TBD placeholder. Fill the real
  key in from Builder → Settings → API & Code at paste time only, and
  keep it out of PRs/issues/chat.

## Derived product flags (live 2026-10-13) — `src/features/product-catalog.js`

**Nothing about a product is stamped on a line item any more.** Two facts used to ride stored
line-item flags — the "accessory match check" (`field_2244`, Yes/No per attached accessory,
scraped off the parent row) and the product-status mirror (`field_2912`, Yes = still active) —
and both went stale whenever the catalog or the line changed. They are now QUESTIONS asked of
the product catalog the Builder snippet already loads (`knack-snippets/product-catalog-loader.
snippet.js`): `SCW.catalog.fits(accessoryProductId, parentProductId)` applies the exact rule
the add-accessory pickers use (either compatibility list, `field_2236` / `field_2205`, names
the parent's product) and `SCW.catalog.isDisabled(productId)` reads the product's status.
- **Three-state contract**: `true` / `false` when the catalog knows, `null` when it cannot say
  (not loaded, load failed, accessory product unknown, no compatibility list). On
  `null` every consumer falls back to the stored signal it had before; a `null` is never a
  warning. `SCW.catalog.ready(fn)` runs once the maps land (`scw-mounting-box-products-ready`);
  worksheets painted before that repaint themselves then.
- **Consumers**: `worksheet-v2/warnings.js` `buildBracketMaps` audits the view's records first
  (`auditAccessories`) — an accessory the catalog says fits is never flagged by a stale stamp,
  one it says does not fit is flagged with no stamp at all, undecided ones fall to the stamped
  spans; attached service lines stay exempt. `worksheet-v2/card.js` `isDiscontinued(rec,
  viewKey)` asks the catalog before `field_2912`. `bid-review-v2/warnings.js` runs the same
  audit over view_3921's own records — the accessory line items are rows of that grid like
  their parents (transform.js weaves them under their parent by `field_2464`), so no extra view
  is needed there either.
- **No extra load**: the snippet is unchanged and still fetches ENABLED products only — a
  line item whose product is not in that catalog has a product the pickers can no longer
  offer, so "absent from the enabled catalog" IS the disabled verdict (disabled, retired or
  deleted alike). The map is published only after its last page and an empty map counts as
  not loaded, so a missing or failed load can never badge a live product. Never narrow the
  snippet's filter: that would badge live products.
- **Discontinued-products bar** (same day): wherever a rendered line item carries a product
  the catalog no longer offers, a full-width amber bar names every such product with its count
  — under the worksheet banner on the build page (`worksheet-v2/discontinued-bar.js`, mounted
  by init.js after each render over the filtered records) and under each SOW section's status
  line on the reconcile page (`bid-review-v2/warnings.js` `mountDiscontinuedBar`, called by
  render.js). A click on a product highlights its cards / rows and scrolls to the first (the
  scope-tile gesture); a second click clears. The bar removes itself when the scope is clean.
  **Discontinued ACCESSORIES (2026-11-12 — "clicking on the pill … is not doing anything … the discontinued
  items are CHILD items"; "the child items that are discontinued are not showing an icon")**: an accessory
  folded under its parent has no card, only a chip on the parent's Mounting Hardware line, so the bar's
  click (which looked only for `.scw-ws-v2-card[data-scw-ws-v2-record]`) lit and scrolled to nothing, and
  the chip carried no ⊘. `discontinued-bar.js` `collect` now returns `parents` beside `ids` (the view's
  `parent` key, `field_2464` on SOW), the bar chip carries `data-scw-ws-v2-disc-parents`, and a click on a
  line with no card lights the PARENT card + the accessory's chip (`data-scw-ws-v2-acc-chip`, now stamped
  by `card.js detailMountingHardware` as well as the read-only renderer; `.scw-ws-v2-mh-chip-wrap--hl`),
  opens the parent's detail and scrolls to the chip; every hit (top-level cards too) opens a closed
  MDF/IDF group first through `summary.revealCard`. Both chip renderers put the ⊘ on a discontinued
  accessory (`discontinuedChipMark`, dashed amber edge `--discontinued`), and `accessoriesSig` carries a
  `!` per discontinued accessory so the parent card repaints once it is swapped. (co-remove.js reads
  `data-scw-ws-v2-acc-chip` only on the install-items views, so the new stamp adds no Remove buttons on
  SOW cards.) Test: the accessory block in `tests/worksheet-v2/test-discontinued-bar.js`. **The bulk
  "Remove accessories" modal says so too (same day — "can the bulk remove modal also reflect which items are
  discontinued?")**: `bulk.js` `collectAccessoriesGrouped` counts `disc` per accessory type with the same
  `card.isDiscontinued` verdict; discontinued types sort first, the row carries an amber ⊘ "Discontinued" tag
  ("N discontinued" when only some lines of that name are), and a note above the list counts them. No catalog
  = no tags, alphabetical as before. Test seams `ns.bulk._openRemoveAccessories` / `_accessoriesGrouped`;
  test: `tests/worksheet-v2/test-bulk-remove-acc-disc.js`.
- **Retired with it**: `worksheet-v2/product-enabled-flag.js` (it wrote `field_2912` Yes after
  a product change — nothing writes a product flag now) and the v1 worksheet's
  `device-worksheet.js isDiscontinuedRow` asks the catalog first. The `field_2244` /
  `field_2912` columns on the views, and the Make step that stamps them, can go: every reader
  treats a missing column as "no stored signal", and the catalog answers first. Known Issue #14
  (default accessory missing) becomes derivable the day the product object carries a
  default-accessory field.
- Tests: `tests/catalog/test-product-catalog.js`, `tests/worksheet-v2/test-derived-flags.js`,
  `tests/worksheet-v2/test-discontinued-bar.js`, `tests/bid-review-v2/test-derived-brackets.js`.

## Licenses on the worksheets (live 2026-10-13)

License-bucket line items (proposal bucket `645554dce6f3a60028362a6a`, or a bucket named
"License…") are ordinary SOW line items that used to be filtered OUT of the worksheet grids and
shown in standalone Knack grids (view_3369 on the build-SOW page, view_3471 on the sales SOW page).
The Builder filters are gone (ops first; widen view_3586 / view_3921 the same way) and the standalone
grid + its "Add License or Recurring Service" form (view_3877) are retired on scene_1085 — licenses
are added through "+ Add to SOW" (the modal offers the License bucket on both pages).
- **Worksheet-v2** (`groups.js`): every license lands in the **"Licenses"** synthetic L1 — LAST,
  under Project Wide Services, whatever MDF/IDF the record carries (a license is not installed
  anywhere) — indigo header (`styles.js` `--license`), sub-line "recurring · billed separately · not
  in the project total". The license CARD (`card.js` `buildRow_license` / `buildDetail_license`) is
  product · description · qty · the view's own price: the LABOR money tracks (Sub Bid / +Hrs / +Mat /
  Install fee) stay blank (`.scw-ws-v2-cell--license-blank`), the sales line total and the ops CO
  worksheet's Equipment $ stack + net total render as on any row, and the detail is pricing (where
  the view has it) + notes — no MDF/IDF, Parent, Mounting Hardware, Connected Devices or Require Sub
  Bid. The scope strip / summary already kept licenses out of the Total.
- **Reconcile page** (`bid-review-v2/transform.js` `isLicenseRow`, `LICENSE_L1`): a "Licenses" L1
  after Unassigned (`l1Rank` 4), `licenseItems: true`, `mdfIdfId: ''` (no manage gear, survey
  notes or photos band — `card.js`). Bid cells read a muted "—" ("Licenses are not priced by subs"):
  never the "Not surveyed" cut-out / "+ Add to bid"; the SOW cell shows Qty but no Sub Bid; the row
  total label reads "Recurring". Licenses are left out of the SOW Sub Bid / Install head totals and
  `deltaVsSow`, out of the diff bar's coverage gaps (`sub-bid-diff/render.js` `distill`) and out
  of "Update SOW to match Bid"'s disconnect list (`bid-review/actions.js`). The SOW item index now
  carries `proposalBucketId` and matched rows take it from the line item.
- **Mount anchor**: `worksheet-v2/config.js` view_3962 `mountAfterSelector` is now an ORDERED list
  (`init.js` `firstMatch`): `#view_3369` while Builder still has it, then the Site Maps & Other
  Files accordion (`.scw-acc-for-view_3949`, then `#view_3949`). The fallback `#view_3962` sits in
  the region scene-tweaks.js hides after view_3898 — keep a listed anchor alive on the scene.
  `accordion-menu-inject.js` and `scene-tweaks.js` no longer reference view_3369.
- **Create Alternate SOW** (`create-sow-option-btn.js`): `licenseRecurringIds` (view_3471) drops any
  id the checklist already sends in `linkIds` / `cloneItems`, so a license never rides the payload
  twice once it also flows through view_3586.
- **Deploy worksheets (view_4093 ops / view_4056 sub) — same treatment (2026-10-16)**: licenses were
  landing in "Unassigned" there because `groups.js` `isLicenseRecord` asked the card helper with a view
  key render.js never passed, so the bucket fell back to the SOW's `field_2219` (the install object's
  is `field_2822`). It now reads the bucket off the per-view field map FIRST (`FIELD_BUCKET`: id =
  the License bucket or a label starting "Licen[cs]e"), and render.js hands `viewKey` through. The
  install license CARD (`card.js` `buildRow_installLicense` / `buildDetail_installLicense`) keeps the
  install grid — blank label, read-only product, an indigo "Recurring (×qty)" chit in Flags (plus the
  Removed-by-CO chip when a signed CO dropped it), editable SCW Notes — and a read-only detail of qty +
  description + a note; no MDF/IDF picker, Parent, Connected Devices or Mounting Hardware. The BOM tray
  (`bom-tray.js` `isLicense`) leaves licenses out of the box; the deploy page's own "Recurring
  licenses" card (`licenses-strip.js`) is where they are priced.
- Tests: `tests/worksheet-v2/test-license-group.js`, `tests/bid-review-v2/test-license-group.js`,
  `tests/deploy-page/test-bom-tray.js` (license exclusion).

## Manage Deployment page (scene_1311) redesign — full reference: docs/deploy-page-redesign.md

Phase I top section shipped 2026-09-18 on branch `claude/sow-sync-bid-compare-auk1dh`
(every push is live at `https://cdn.jsdelivr.net/gh/mitzvetsia/scw-knack-custom-js@<sha>/dist/knack-bundle.js`).
**Read the doc's "State of the build" section before touching the page**, then:

- **Modules**: `deploy-page-nav.js` (four stage tiles, parked sections + right
  drawer, section action bars, "Also on this project" list),
  `pinned-notes.js` (pinned strip, notes cards, inline composer submitting the
  hidden `view_4162` add form), `site-maps-strip.js` (maps card, pop-out
  viewer, density + "+N more"). Sub scene `scene_1353` shares the config.
- **Invariants**: tiles and the "Also" list are never rebuilt while a drawer is
  open or closing (a drawer-hosted section counts via its `.scw-deploy-home`
  placeholder); sections move into the drawer as ELEMENTS and back; UI copy says
  "Sub", never a subcontractor name; the current tile is white with a navy frame
  (the navy fill was rejected as "yelly"); no descriptions in the "Also" rows.
- **Tests**: `tests/deploy-page/` (jsdom). Run all four before every push.
- **Repaint diagnostics** (2026-10-14, "the worksheet flashes every few seconds"): set
  `localStorage.scwScrollSpy = '1'` in the console. The data layer logs every poll tick it SKIPS
  (model unchanged) and init.js now logs every worksheet REBUILD with its dirty state and caller
  (`[scw-ws-v2] view_4093 REBUILD — dirty: all=true records=0 — from: …`) — a repeating line names
  the trigger (a poll burst whose fetched model differs every time, a module refetching — never
  KTL, which is gone from the app). **Found 2026-10-15**: `moveChangeOrders` re-applied the pre-wrap hide
  (`scw-deploy-prewrap`: visibility hidden + max-height 0) to the moved Change Orders grid on EVERY
  3 s heartbeat while it sat outside a KTL wrapper, and its 2.5 s timer revealed it again — the strip
  blinked at a 3 s beat and the worksheet under it jumped with it. Now once per grid element
  (`data-scw-prewrap`). Periodic work on the page by design: deploy-page-nav's 3 s heartbeat
  (sig-checked, no DOM churn when nothing changed), bom-tray's 5 s takedown (leaves a saved "Summary
  only" mode ONCE per mount — the click rebuilds the worksheet, so it is guarded against looping),
  poll.js (2 min; 15 s for 5 min after any knack-record-create/update, repainting only on a changed
  model). photo-assign.js runs nothing periodic.
- **Ad-hoc photo delete (2026-10-15)**: on view_4093 a photo that is NOT required and has NO photo
  type may be deleted outright — `photos.js` `canDeleteAdhoc` (`PHOTO_DELETE_ADHOC_VIEWS`) puts the
  red trash on that card next to the amber disconnect, and the photo modal's viewer bar gets a
  filled-red "Delete photo" (`qa-popover.js`, `snapshot.canDelete`). Both go through the shared
  `ns.photos.confirmPhotoDelete` ("Are you SURE? This deletes the photo." · Keep it | Yes, delete
  it — every photo delete now uses this prompt) and `ns.photos.deletePhotoRecord` (native
  kn-link-delete on the photo's row, else a REST DELETE through `PHOTO_GRID_FALLBACK_VIEWS`, now
  `view_4093 → view_3937`; resolves false when neither lands, and the modal says so). Required or
  typed photos keep Remove photo (image cleared, slot kept) + disconnect. **Builder**: view_3937
  needs its Delete link enabled or the REST fallback 403s and the card comes back after the refetch.
  Test: `tests/worksheet-v2/test-photo-delete-adhoc.js`. **A typed placeholder can be made deletable from
  the modal (2026-11-06 — "change those 'camera view' placeholders to not having a photo type so that I can
  delete them")**: the modal's Type select (`qa-popover.js` `buildClassifyBar`) leads with **"No type (loose
  photo)"** on a typed photo, which PUTs `field_2445 = []` through the save view ("— no type —" on an untyped
  one, a no-op; the display default "Photo" is never a type — `storedType`). After a Type or Required edit
  `refreshCanDelete` re-asks `photos.js canDeleteAdhoc` and rebuilds the modal, so **Delete photo** appears the
  moment a slot is untyped AND not required — on the filled viewer bar as before and now on an EMPTY slot too
  (`buildDeleteButton`, shared). On an empty slot the Type / Required bar and Delete sit in the SAME top action bar
  as the filled viewer (`.scw-qa-modal__viewer-bar--empty`), the upload pane centred below it
  (`.scw-qa-modal__viewer-fill`) — they used to float mid-column. Closing the modal shows the same red trash on
  the card. The worksheet's yes/no confirm and note prompt (`edit.js` `confirmModal` / the note prompt) carry
  `scw-ws-v2-bulk-overlay--confirm` (z-index 100010): the bulk overlay's 9999 put "Are you SURE?" BEHIND the
  photo modal (10000). Test: `tests/worksheet-v2/test-photo-type-clear.js`.
- **"N waiting" on the Installation tile names its photos (2026-11-06 — "we're still showing 1 item to QA but
  there is no item to QA")**: the SCW bar's count (`deploy-page-nav.js` `photoStats` → `.scw-ws-v2-photo-qa-chit
  .is-pending`, a REQUIRED photo WITH an image and no Pass / Fail) is taken over the whole worksheet DOM, so a
  photo on a card inside a closed MDF/IDF group or the collapsed "Removed by change order" section counted while
  nothing showed. `waitingItems` names each card (label, group, hidden or not); the count renders as a button
  (`data-scw-tile-qa-waiting`, "1 waiting (hidden)" when a card is folded away) whose title lists them, and a
  click (`revealWaitingPhotos`) opens the holding group through `summary.revealCard`, highlights the cards
  (`scw-ws-v2-card--scope-hl`) and scrolls to the first — the tile's own scroll is suppressed for that click.
  Test: `tests/deploy-page/test-qa-waiting-reveal.js`.
- **The scope strip's QA bar names and links the items still open (2026-11-06 — "it's still yelling me about something
  that's failing QA but ... the other status tile says all are reviewed. Can you allow me to click to the 1 that is open?")**:
  two measures were on screen — the Installation tile counts PHOTOS waiting on review (image, no verdict), the camera /
  reader tile's bar counts ITEMS whose QA passed flag (`qaPassed` = install `field_2830`, or `qaStatus` ≠ Pass) is not Yes —
  so "21 of 21 reviewed · 0 waiting" and "1 open" were both true (a required photo never uploaded, or every photo passed
  with no verdict on the item). `summary.js` `aggregateScope` now carries `cam.qaOpenIds` / `cam.qaOpenItems` (`{ id,
  label, reason }`: the card label, else the product; the reason read off the item's REQUIRED photo slots through
  `photos.extractPhotoRecords` — "1 photo failed QA", "N photos waiting on SCW review", "N required photos not uploaded
  yet", else "photos passed · item not marked QA passed yet" / "no QA verdict on the item yet"; '' where the page has no
  photo reader). `qaBar` renders the open side as an amber `role=button` segment ("1 QA open ›", `data-scw-ws-v2-scope-qa-open
  ="all"` + the ids, the items and reasons on its title) and `qaOpenLine` adds a line under the bars — "NOT YET QA PASSED"
  + one chip per open item (label, reason small, two then "+ N more"). `init.js` routes a click on either
  (`[data-scw-ws-v2-scope-qa-open]`, checked before the tile it sits in) through `highlightScopeFamily`: only those cards
  are lit, the holding group opened (`revealCard`), the first scrolled to; one pressed target at a time, tile or chip.
  The Installation tile's SCW line appends "· N items not yet QA passed" (`deploy-page-nav.js` `qaOpenItems`, read off
  the strip's own segment so the two can never disagree; the click hands off to that segment). Amber, never red: nothing
  has failed. Tests: `tests/worksheet-v2/test-scope-qa-open-click.js` (real init.js), the QA-open block in
  `tests/worksheet-v2/test-scope-strip.js`, the tile line in `tests/deploy-page/test-qa-waiting-reveal.js`.
  **The REQUIRED PHOTOS decide an item's QA, not the flag (2026-11-09 — "it says 1 QA open but there's nothing here
  with QA required?" / "contradictory information?")**: AC-010's two required photos were signed off and its
  `field_2830` still read No. That flag is a plain Yes/No (default No) meant to be written by the per-item QA checklist,
  which is NOT built, and nothing in the bundle or the Make exports writes it, so the open count named an item nobody
  could clear. The doc's rule until the checklist exists: an item with no checklist is complete once its required
  photos are. `qaPhotoState` reads the required slots (`{ required, passed, failed, waiting, missing }`, null with no
  photo reader); an item WITH required photos is QA passed when every one passed, whatever the flag says (a Yes with a
  failed photo is open too, so the strip and the Installation tile agree); the flag decides only for an item with no
  required photos ("no required photos · no QA verdict on the item") or where the page has no photo reader. When the
  checklist lands it writes the flag, and the flag can take back its say.
- **Client sign-off on photos is OFF (2026-11-19)** — Lee, 2026-10-15: "What is this from the Deployment page? …
  It doesn't ask on every camera line item. Looks like only this one." It was the photo QA window's "Client
  signoff" chips (Pending / Approved / Bypassed), shown only for a photo whose DOC_photos `field_2860` QA_client
  sign off is not N/A — a future-state idea (clients QA-ing photos as well as SCW). One switch,
  `SCW.CONFIG.PHOTO_CLIENT_SIGNOFF` (src/config.js, `false`): the stored value is ignored everywhere in the
  bundle — `qa-popover.js` (`clientSignoffOn`: no chips, no read-only "Client signoff" line, `isFullyComplete`
  = SCW's Pass alone, `field_2860` never written), `worksheet-v2/photos.js` (the strip never reads `qaClient`,
  no "Client pending" / `is-half-pass` chit) and the v1 `device-worksheet.js` chit state. `true` restores the old
  behaviour. The field's Knack default is N/A and nothing in the bundle ever set PENDING, so the photos that
  carry it got it from a Make scenario or a hand edit — not found, and not needed for the switch. A photo that
  was already Pass + client Pending now reads done but has no sign-off stamp (`field_2862` / `field_2863`)
  until someone re-saves it. Test: `tests/worksheet-v2/test-client-signoff-off.js`.
- **Shipments drawer (2026-10-16 → 2026-10-23)**: the Installation tile's "Shipments ›" line
  opens the OMS order mirrors (counts, per-order cards, tracking links, contents). The "Re-check
  shipments" re-pull button, its reference box and every resync hint went OFF on 2026-10-16
  (records only); since 2026-10-23 ("my re-check for shipments is MISSING from the SCW deployment
  dashboard") they are BACK on the SCW (ops) dashboard scene_1311 for **@getscw.com logins only**
  (`shipments-tray.js` `resyncEnabled(cfg)`: `RESYNC_DOMAINS = ['getscw.com']` + `RESYNC_EMAILS`,
  both empty = nobody; `RESYNC_FOR_EVERYONE = true` is the pre-10-16 behaviour) and never on a
  `sub: true` scene — the sub dashboard stays records only whatever the login. Tests:
  `SCW.shipments.setResyncEnabled(true | false)` overrides the login gate (never the sub-scene rule),
  `setResyncEnabled(null)` computes again. The mirrors otherwise refresh on the OMS sync's own
  schedule. The line renders where a Shipments grid is
  on the scene: view_4163 on scene_1311 (ops) and, since 2026-10-16, view_4165 on the sub
  deployment dashboard scene_1353 (`SCENES` entry `sub: true` — same records, but no "Open in
  ShipEdge" link and no unlinked-queue attribution hint, neither of which a sub can use; both grids
  are hidden by `hide-data-source-views.js`).
- **Carrier from the tracking number, divided orders folded (2026-12-04)** — `shipments-tray.js`. ShipEdge's
  `shipping.carrier` is the carrier the ORDER asked for (its ship method), not the label it shipped on: two FedEx
  numbers (880040583378, 384450642054, 12 digits) on UPS-method orders were stored as "UPS" with UPS links by 00.00
  SHIPMENTS [6] / [8] (`switch(upper(carrier))`). `trackingOf(sh)`: one button per tracking number (comma / space
  separated); `carrierByNumber` reads only unambiguous shapes (UPS `1Z`+16, USPS `9[1-5]`+18–20 digits or
  `XX#########US`, FedEx 12 / 15 digits, `96`+20, `00`+18, DHL `JD`+16–18 — a bare 10-digit number is NOT read) and
  wins over the stored carrier, with a tooltip naming what ShipEdge had (`data-scw-ships-carrier-fixed`);
  `carrierByName` normalises the stored text ("EUPSGRND", "FEDEX GROUND"); the stored link is kept only when it is for
  that number and the carriers agree. A pickup (tracking "PICK UP" / carrier "PICK") has no button and reads "Picked
  up <date>". **Divided** (`isDivided`: ShipEdge split the order into `_1`, `_2` … children; the parent never ships)
  counts nowhere (tile line, drawer counts) and folds into a closed "N divided orders — not counted above" disclosure
  under the list; only-divided reads "Order divided in ShipEdge · no shipments yet". A 24-hex "ship to name" (the
  order-creation scenario puts a Knack record id in ShipEdge's company field) is not shown. The STORED carrier / link
  are unchanged (Make still writes ShipEdge's). Test: the carrier + divided blocks in `tests/deploy-page/test-shipments.js`.
- **Contents name from the product when the order line has none (Make 4931921 patched live 2026-12-08)** — Micah: "why do these
  polyguard shipment records show me the sku's instead of the … names?" 00.00 SHIPMENTS [12] wrote each line's `name` from
  the ShipEdge ORDER LINE's `description`, which is blank on lines the order was built with (autobot_1096_1: the Deputy,
  Detective, Commander, Scout and the box mounts), so the page printed the SKU (`0235UTNU`). It now writes
  `trim(first(split(ifempty(description; product.description); newline)))` — the catalog name, first line only (one product
  description carries `\r\n\r\nTEMP`). Stored records change on their next sync (Re-check shipments, or the next ShipEdge
  notice). The serial list is ShipEdge's own: one Detective serial there is the model `26DV8-V5`, scanned as a serial.
- **Shipment records are created when a project order ships (Make 1034291 repurposed live 2026-12-04)**: until then
  they were not. ShipEdge's own `orders/shipped` webhook (hook `fm4k38…`, id 609976) posts to the legacy scenario
  "Shipedge Shipment Webhook: Notification Email + Invoice if PO" (1034291), switched OFF since 2026-08-14 — 351 notices
  were queued there, project orders (`autobot_…`, reference `<deal>-SW####[CO] | <quote>`) included. 02.01 "ORDER
  SHIPPED … sync Shipment" (4758666) only hears from the web store (`source: nextjs`), which relays its own orders, not
  project ones, and its hand-off could not run anyway (router [96] reads `92.order.order_reference`; [92] parses
  `{ data: { order_reference } }`; left as is — fixing the path revives its K1 / service-call ClickUp routes). So records
  existed only where someone pressed "Re-check shipments". **1034291 is now "02.03 | SHIPMENTS | ShipEdge order shipped →
  project Shipment record (base + change orders)"** (Micah: "we don't need the old … scenario anymore so let's just
  re-purpose that … need to make sure we get CO shipments too"): [1] the ShipEdge hook (maxResults 1) → [249] Parse JSON
  of `{{1.value}}` (the hook hands the body over as ONE text field `value`; mapping `1.order…` reads nothing) → [247]
  project by deal id (`field_1622` or `field_680` = the reference's first segment), filter: reference matches
  `\d{6,}-SW\d+` (a CO's `…-SW2200CO` matches) and has no `XCHG` → [248] POST the 00.00 hook `{ project_recordID (blank
  when no project matched: 00.00 creates the record Unlinked and its SOW step links it), source: 'shipedge-shipped',
  orderNumber, references: [{ reference }] }`. 00.00 needs nothing new for change orders: [20] finds the SOW by the left
  side (`field_2122`), [21] / [22] / [26] the acceptance through the quote. **00.00 is SEQUENTIAL now** (no Webhook
  Response, so callers still get "Accepted" at once): every part of a split order sends its own notice with the same
  reference, and parallel runs could each create the same Shipment record; a deploy-page Re-check can queue behind
  them. The legacy flow (Magento ship / close, Xero PO invoice, HubSpot deal, Slack, ClickUp, the customer shipping
  email) is gone from the scenario; Make's version history has the old blueprint. First live run 16:48 UTC
  (autobot_10055_cp, SW1375): two Shipment records created and linked to the acceptance. Activating released the queued
  notices (oldest first, from 11/02) as a backfill: all 349 ran by 16:51 UTC, 00.00 worked through its queue by 16:56,
  no errors. Change order confirmed: autobot_10195 (`65027260691-SW2200CO | 20261203-12664`, a pickup) → a Shipment
  record linked to the project and to the CO acceptance #1602, contents captured. The first two notices processed
  (16:43, before the Parse JSON step) were retail orders, so nothing project-related was lost.
- **Project notes → ClickUp + Slack is a MANUAL push, and it needs the note's author (2026-11-30 — Michael B: "I don't
  think my project notes are getting pushed to slack/Clickup")**: nothing pushes a note when it is saved. Each notes grid
  carries an action link "Push Note to Clickup and Slack" (the paper plane; the card's "Push Note to Clickup and Slack ›"
  proxies it) whose rule EMAILS the record id to a Make mail hook — view_4135, the "Project Notes" grid on DEPLOY
  (Projects → Project Dashboard → DEPLOY), view_4150 on the sub's DEPLOYMENT DASHBOARD, and the older view_3237 /
  view_3388 / view_3389 / view_3154. The scenario is "New Project Note -> Update Slack & Clickup" (4135335): [3] get the
  note → [16] get the AUTHOR's account (`record_id = 3.field_678_raw[].id`) → [15] project → ClickUp task (`field_1199`)
  → Slack message in the project's thread (#installation-deals) + ClickUp comment (+ the sub task's). **A note with no
  author (`field_678` Account) stops the run at [16]** ("Validation failed for 1 parameter(s)", status warning, three
  operations, nothing posted, no alert): 12 of the 16 runs Make still shows (11-04 → 11-30) ended that way (the four of
  11-30 were opened and are three notes with no author; the eight earlier ones have the same shape). The notes had
  no author because of the deploy page's add form: Builder added Note Date + Account inputs to view_4162 ("Add
  DOC_note", same page) after 10-05, a Knack connection input carries a hidden `<input class="connection">` whose value
  is URL-encoded JSON (`%5B%5D` with nothing picked), and `pinned-notes.js saveViaApi` sent that text as the author and
  therefore skipped its own stamp. (Derived from the code and the records, not seen in the live DOM.) Now: `fieldValue`
  decodes a connection carrier to its id(s) and sends nothing for an empty one; the author and the date are ALWAYS the
  logged-in user and now, whatever the form's inputs hold (`hideStampInputs` keeps those two inputs out of sight); the
  created record is checked and a missing author / date is written through the notes grid; a note that still has no
  author says so in the form's status line. view_4162's own record rule sets Owned By (`field_3185`, a Knack system
  field), not Account — the child-page forms view_4147 / view_4149 set Account. **Scenario patched live 2026-11-30 18:33 UTC
  (Micah: "go for a patch. Though i don't like blank authors")** through the Make connector: [16] reads
  `ifempty(3.field_678_raw[].id; 3.field_3183_raw[].id)` (Account, else Knack's Created By), the two ClickUp comments
  [19] / [21] name `ifempty(…identifier; …identifier)` the same way, and a new second route on router [5] — [24], filter
  "Account blank AND Created By present" — WRITES the author onto the note (`field_678` = Created By), so a pushed note
  stops being blank instead of only being worked around. Not run yet: the first push of a blank-author note is the
  test (no failed run was replayed — replays post to Slack / ClickUp and were not asked for). Still blank: notes nobody
  pushes (a one-off backfill, Account = Created By, proposed, NOT built) and any form with no author rule — the legacy
  add-note forms view_1140 / view_1169 have neither an Account input nor a rule, view_947 / view_1179 / view_1309 /
  view_3269 only a pickable input. Test: `tests/deploy-page/test-notes-author-stamp.js`.
- **Pending**: QA checklist per line item (Builder keys still needed — see the
  doc), contacts + pinned contacts, pinned files in the maps strip.

## Change Orders (design locked 2026-07-03 — full reference: docs/change-orders.md)

Install-phase change orders: ops (or the sub) proposes **adds and removes**
against the install scope (view_4056); the CO is priced by the sub, e-signed by
the client (esignatures.com), and on signature Make invoices (Xero) and applies
the changes. **Read `docs/change-orders.md` before touching anything CO-related**
— every decision below is locked there with rationale:

- **Adds + removes only, no field-level MODIFY** (qty change = add/remove;
  config change = swap pair with a `replaces` link; price-only = adjustment
  line). Never mutate live install records client-side.
- **A CO is a SOW subtype** — SOW `field_2952` Type (`base scope` /
  `change order`), NOT a new object. CO line items are ordinary SOW Line Item
  records (connected via `field_2154`). All SOW-consuming surfaces need a
  "Type **is not** change order" filter (blank fails safe).
- **CO Status is a NEW separate field** (`field_2953`; RENAMED 2026-12-29 to 8 options with one
  definition each — Draft, With Sub for Pricing, SCW Review, Sent to Client, Approved, Withdrawn,
  Rejected by SCW, Declined by Client; old names Pending Sub Pricing / Ops Review / Issued /
  Accepted / Declined / Void are still READ. Names, definitions and the Sub's wording live ONLY in
  `src/features/co-status.js` (`SCW.coStatus.key/label/def/title/legendHtml`): never compare the
  status text by hand, always go through it. Only Approved = the Sub may do the work. The
  STAGE only; there is NO `Applied` — approved IS applied). **Billability /
  signature / the ops reason live on the ACCEPTANCE as flags** (`field_2766`
  signed, `field_3309` approved without signature, `field_3310` not billable +
  a reason field), never on the SOW. Do NOT add options to the existing SOW
  status field.
- **A CO rides the full chain** SOW → Proposal snapshot → Acceptance → apply.
  The verb is "Issue" (creates snapshot + acceptance in one gesture); invoice
  defers to the SIGNED webhook; the apply gate is **signature alone**; the
  Acceptance Type field is the switch the criteria automation branches on.
- **Nothing mutates install scope until signature.** Removes flip a
  `Removed by CO` connection on the install record — never delete.
- **One sub per CO; the sub travels with the money** (bid basis `field_2942` →
  Proposal → Acceptance → CO auto-assign), not with the project.
- **The CO scene (shipped 2026-07-07, PR #98)**: `view_4079` = the worksheet-v2
  CO drafting surface (same object as view_3962 — config-only deployment);
  `view_4084` = MDF/IDFs; `view_4086` = project install items (removal
  source); `view_4088` = other project SOW/proposal items (adoption source).
  view_4079 has its own `createMirror` instance (the field_1957 ↔ field_2197
  cascade is mandatory on every view that edits this object).
- **Two no-e-signature accepted paths (prepped 2026-10-01, NOT live)** — see the doc's
  "Accepted without an e-signature" section. **Authorize as not billable**: third Ops Review
  exit in `co-stage-strip.js` — reason modal → `MAKE_CO_ISSUE_WEBHOOK` `stepId:
  'authorize-not-billable'` with a CO-page-built payload (raw snapshot, internal
  sub-labor+equipment+reason card, totals, `signed:false`); no client-side writes. **Approve
  without client signature**: amber CO-mode step on the preview page (`ops-stepper.js`
  `approve-without-signature`), full Issue payload + `noSignature:true` + `reason`. Make 13.03
  creates Proposal/Acceptance (flags + reason on the Acceptance), writes `Accepted`, calls
  13.06b. The CO strip reads the Acceptance from a hidden grid (`ACC.view`, TBD). Gated by
  `CO_AUTHORIZE_NOT_BILLABLE_READY` / `CO_APPROVE_WITHOUT_SIGNATURE_READY` (false).
- **Equipment order + contact on the no-signature approvals (2026-12-09, bundle + Make 13.03 / 13.06b patched
  live, NOT run live yet) — `co-equipment-order.js`**: SW2188CO (Polyguard) was authorized as not billable; 13.06b
  called 11.06, which stopped only because the acceptance had no contact (`field_1089`) and would otherwise
  have reordered 63 lines already on site. Both windows now ask "Are we shipping equipment for this change
  order? Create an equipment order." (default Yes; off with a note when no line would be ordered: product,
  qty > 0, not Services / Assumptions, not Remove), Approve without signature requires the approving contact
  (view_4124, no email needed; the reason is prefilled "<name> approved by …"), Authorize as not billable
  requires a ship-to contact only when ordering (view_4124 read by the preview page's address). Payload:
  `approvalPath`, `createEquipmentOrder`, `equipmentOrderLines`, `contactId`, `contactName` (Issue sends
  `signed` + `true`). **No Builder field** (Micah: "can't you just send create equipment y/n in the payload?"):
  13.03's calls to 13.06b ([249] not billable, [263] no signature) pass `createEquipmentOrder`; 13.06b [330]
  (→ 11.06) runs unless it reads `false` (the signed path sends nothing = orders, as before); 13.03 [234] writes
  `contactId` → `field_1089` / `field_933` ([251] already wrote `recipient.id`), and both write the reason
  `field_3311` with " · No equipment order" appended on a No — `co-stage-strip.js acceptanceInfo` reads that
  suffix (stripped from the shown reason) for the accepted card. 11.06 is unchanged: its [118] reads the contact
  second, so a missing one stops it before any order. `ACC.equipOrder` stays blank. Details: docs/change-orders.md.
  Test: `tests/change-orders/test-co-equipment-order.js`.
- **CO add form — Mounting Hardware item type (2026-10-15)**: `co-add-item-form.js` offers the
  mounting-hardware bucket (`594a94536877675816984cb9`) as its own chip: a **"Mounts on"** picker
  (`parentCandidates`: this CO's own lines from view_4079 + the project's installed items from
  view_4086, minus services / assumptions / licenses / materials / mounting hardware, accessories
  and removed-by-CO rows), the hardware list narrowed to what the catalog says fits that device
  (`accessoryCandidates`, either compatibility list; the whole bucket with a note when nothing
  fits), the parent's MDF/IDF prefilled, qty. The payload adds `parentLineItemId` (the SOW line for
  `field_2464` — an installed device's via `field_2819`, so view_4086 must serve that column),
  `parentInstallItemId`, `parentProductId`, `parentLabel`, `parentSource`. **Make (02.xx CO add):
  write `field_2464` = parentLineItemId when present and skip default-accessory auto-adds for this
  bucket** — the client does not write the parent itself. Test: `tests/worksheet-v2/test-co-add-mounting.js`.
- **Remove gesture copy (2026-10-20)**: on the CO scene's install-items panel (`co-remove.js`,
  view_4086 / sub view_4116) the verb is **ADD** — card button `Add Removal`, bulk toolbar
  `Add Removal to CO` / `Add N Removals to CO`, confirm "Add a removal to the change order?" with the
  same OK label, busy text `Adding removal…`, accessory controls "Add removal for accessory …". The
  click drafts a Remove LINE on the CO (a credit against a greenlit install item); it removes nothing
  from the CO. "Remove from change order" is reserved for the UNLINK of an adopted row (init.js). The
  result pill still reads "− Slated for removal".
- **CO status drift flag (2026-10-29)**: Make 13.06b writes `field_2953 = Accepted` in its LAST module
  and the acceptance's signed flag `field_2766` in one of its first, so a run that dies in between leaves
  the acceptance signed and the CO at Issued (SW1855CO) — and the install records / invoice may be missing
  too: read the 13.06b run, finish what it skipped, set the status by hand; never blindly re-run 13.06b on a
  signed CO (no idempotency guard — a second run doubles the install records). The surfaces say so instead
  of presenting Issued as fact: `co-cards.js` (deploy drawers) matches each pre-accepted card to its
  acceptance — the CO grid's through-connection `field_2766` column, else the acceptance grid on the page
  (`ACC_VIEWS` view_3914 / view_4066, by the SW####CO token in `field_2755`'s identifier) — and wears an
  amber "Signed · status not updated" / "Approved · status not updated" tag (the pill keeps the stored
  status, the accent turns amber, the sub dashboard's title never names Make, an acceptance grid rendering
  after the CO grid re-scans every CO list); `co-stage-strip.js` (ops CO page) `acceptanceDrift()` reads the
  same off `ACC.view` (view_4164) for the Draft…Issued stages, replaces the stage verbs with an amber notice
  that names the fix (no Reopen on a signed CO) and tags the header pill; `SCW.coStage.getAcceptanceDrift()`.
  Accepted / Declined / Void / blank statuses are never flagged. The durable fix is Make-side
  (docs/change-orders.md fix #2: 00.00 writes Accepted before calling 13.06b; stored incomplete executions +
  a failure notification on 13.06b; the Known Issue #24 repair on 13.06b module 73). Tests:
  `tests/deploy-page/test-co-status-drift.js`, `tests/change-orders/test-co-status-drift-strip.js`.
- **A signed CO on a project with no closeout record did nothing (2026-11-29 — Lee: "SW1890CO was signed on the
  20th and we got no notification, and no equipment order was generated")**: 13.06b ran 2 s after the signature and
  stopped after 7 operations with status success. Its main line was [13] → [167] search INSTALL_closeout (object_132,
  `field_2893` = the project) → [168] update closeout (filter `167.__IMTINDEX__ <= 1`) → [15] → [331] → … → router
  [54]. Knack's search emits ONE bundle `{ __IMTLENGTH__: 0 }` on no match; it has no `__IMTINDEX__`, so the filter
  stopped the only bundle and everything behind it: [15] acceptance, [331] CO Accepted, invoicing, install records,
  the Slack / ClickUp notice and [330] → 11.06 equipment order. No error, no incomplete execution, no alert. The
  closeout record is made by 11.04 [75] at greenlight; project `69cd29073966ea2b260ca262` (Polyguard, created
  2026-04-01) has none. The e-sign receiver had already set `field_2766` + the signed PDF, so the CO read "Signed ·
  status not updated" (the drift flag above). **Patched live 2026-11-29 through the Make connector** (`scenario_patch`,
  two `module_move`s): [167] → [168] are now route 4 of router [54] ([168] filter `167.id` exists) and [15] follows
  [13]. The DISABLED route's [135] (trigger 11.05) mapped `{{167.id}}`, which no longer resolved from there (the editor flagged
  the module, 2026-11-30); its `CloseoutID` is now sent BLANK. Before ever enabling that route, move [135] behind [168]
  on the closeout route so it has a closeout id again. Make keeps about a month of runs: 10-27 → 11-29 shows this as the only run
  that stopped there. Recovery = replay execution `8b6d3a4ce6a94571aa35f0b568de7134` (it wrote nothing, so nothing
  doubles; no Xero invoice or 11.06 run exists for it) — it creates a Xero invoice, the install records and the equipment
  order, so it needs Micah's go-ahead. The SIGNED change order (eSignatures PDF) is all Adds, $32,628.00 = installation
  $28,393 + equipment $4,235 (11 NanoBeam kits, 11 surge kits; the labor is 36 camera swaps onto existing cabling, 6
  switch installs, 4 uplinks, a drop pendant and the NanoBeam installs); the CO SOW record read $32,643 / $4,250 the day
  it was signed ($15 more, not explained) — the invoice should match the signed $32,628 before tax. **Replayed by Micah 2026-11-30
  17:35 UTC (run `7c6baa9c5de448139de0b3d668a04cc3`, 248 operations, status warning)**: everything ran ONCE — acceptance
  signed, CO Accepted, 19 install items (one per CO line), 4 photo slots, the ClickUp / Slack notice, 11.06 (equipment
  order, its own run succeeded), the closeout link — EXCEPT the invoice: [63] searches Xero for an invoice whose Reference
  contains the deal id, a project greenlit on Knack 1 has none (`{ __IMTLENGTH__: 0 }`), so [50] failed "Missing value of
  required parameter 'Contact'" and that branch ([50] → [51] → [52] → [65]) sits in Incomplete executions. Fix = Resolve
  that incomplete execution with the customer's Xero contact set on [50] (lines already built: 11 × $370, 11 × $15,
  installation $28,393 = $32,628, tax $2,691.81). NEVER replay the whole run again: it would double the 19 install items,
  the equipment order and the notices. The company record (object_1) stores no Xero contact id (`field_1544` is the
  eSignatures template id), so every change order on a Knack 1 project stopped here. **Fallback built live 2026-12-09**:
  [332] (Xero Make an API Call, after [63], Resume handler [333] with an empty list) asks `GET /2.0/Contacts` for
  `Name == <company field_1>` OR `EmailAddress ==` the CO acceptance's billing email `field_1784` / signer email
  `field_1222` / the email in its contact link `field_1089` (blank ones replaced by an impossible address so they never
  match blank-email contacts); [50] and [67] take `ifempty(63.Contact.ContactID; <exact-name match from 332>; <first
  match from 332>)` and the credit note's Date `ifempty(63.Date; now)`. Name alone is not enough (Knack "City of Glenn
  Heights" vs Xero "Glenn Heights, Texas"); the email catches those. Polyguard's Xero contact is "Polyguard Products"
  `f5b0e814-948b-4e68-b9ae-4c2b5c0b9dcd`. Not run live yet; the SW1890CO incomplete execution still needs resolving by
  hand with that contact. Rule: never hang a scenario's main line on a
  search for an optional record; put it on a side route with a "found one" filter.
- **Why that project had no closeout record, and what the K1 → K2 conversion does to a project with several
  acceptances (2026-11-29, read off Make + ClickUp)**: a closeout record (object_132, project link `field_2893`) is
  made at only two moments — 11.04 [75] at a Knack 2 greenlight, and "CONVERT | SOW -> Install" (scenario 4837766)
  [75] at a Knack 1 → 2 conversion. Polyguard was greenlit on Knack 1 (quote 20260401-8111, acceptance #1313, June
  2026) and was still unconverted while SW1890CO was drafted, issued (10/06, re-issued 11/03) and signed (11/20):
  **nothing stopped a change order on an unconverted project** (the page now refuses it: the next note), and nothing Knack 2 existed under it. It was converted
  on 11/23 (ClickUp: "Converted to Knack 2.0 on 11/23/2026"). **The conversion runs once PER ACCEPTANCE RECORD**:
  [125] "find Acceptance record" matches ANY of `field_932` is the project / `field_934` contains the K1 quote and
  nothing limits it to one, so each bundle drives [75] closeout, [8] install items (the same new SOW's lines each
  time), [42] questionnaire, [91] 11.05 and [133] (`field_2766` = true). Polyguard had 3 acceptances (#1313 base,
  #1496 and #1556 = the two issues of SW1890CO) → closeouts #200–#202, 168 install items (56 × 3), 3 questionnaires,
  11.05 three times, and the superseded 10/06 CO acceptance marked signed. Two of the other three conversions Make
  still shows did the same: 11/19 project 39349107809 (acceptances #1179 / #1187 → 68 = 34 × 2) and 11/20 Glenn
  Heights 38741616945 (#1180 / #1188, two K1 acceptances of one quote → 112 = 56 × 2); 10/30 had one acceptance and
  ran once. NOT fixed and NOT cleaned up: which acceptance is "the" one when a project has two is Micah's call.
  13.06b's closeout lookup now finds 3 on Polyguard and links the CO acceptance to each (its side route).
- **A change order needs a deployment (2026-11-29) — `co-deployment-guard.js`**: Micah: "Agreed on blocking issuing a change
  order if the project hasn't been converted, but how can we definitely see that?" Nothing on the project record says
  converted: neither conversion scenario writes a flag, and `field_2982` / `field_2983` (greenlit SOW / proposal) are set
  only by 11.04 at a Knack 2 greenlight. The definite signal is the records a change order acts on: **the project has no
  INSTALL_line items** (both 11.04 and the conversion create them). `SCW.coDeployment.onPage()` reads view_4086, the
  "WHAT WE'RE INSTALLING" grid on Edit-Change-Order (Projects → Project Dashboard → DEPLOY → Create Change Order →
  Edit-Change-Order): every install item on the CO's project, no filter — `none` only when the grid has rendered and is
  empty. `check(coSowId, cb)` answers from any page by reading that grid through the CO page's address
  (`…/scenes/scene_1362/views/view_4086/records?…&edit-change-order_id=<coSowId>`), with a CONTROL read of the CO's own
  lines (view_4079) on the same address: a wrong page crumb returns an empty list, so zero install items counts only when
  the control found lines. Only `none` blocks; `unknown` never does. `co-stage-strip.js`: Draft and Ops Review lose their
  verbs to an amber notice, Sub Pricing keeps Recall, Issued keeps Reopen, and Send to Sub / Skip / Preview & Issue /
  Authorize are refused on a click (`SCW.coStage.hasNoDeployment()`). `ops-stepper.js` (preview page): "Issue Change
  Order" and "Approve without client signature" lock with the reason and an amber line (`coDeploymentBlockReason`);
  "Publish CO Preview" stays free. NOT verified live (the cross-page read is the proven view_4166 pattern, not this grid).
  A browser-side block: Make 13.03 does not check. Tests: `tests/change-orders/test-co-deployment-guard.js`,
  `tests/misc/test-ops-stepper-co-deployment.js`.
- **Which acceptance the conversion should use (2026-11-29; the one-acceptance gate built 2026-12-09)**: Micah: "we actually need to use the one that has
  whatever invoice connection or agreement connection was paid." A Knack 1 acceptance stores neither: `field_2765` /
  `field_2766` / `field_2767` are blank on them (the K1 flow never wrote them), `field_2758` (Xero invoice id) is blank,
  and its project link `field_932` is junk (#1313 named "Pour Taproom Asheville", the Glenn Heights four name a deleted
  record) — the conversion finds them through the quote, `field_934`. What they do carry: `field_1843` the eSignatures
  contract id and `field_1847` the Xero online-invoice link. **The agreement's status in eSignatures settled all three
  projects**: Heritage Park #1180 withdrawn / #1188 signed 11/24/2025; All Abilities Park #1179 withdrawn / #1187 signed
  11/24/2025 (the city accepted both quotes on 11/14 and again on 11/21); Polyguard #1313 signed 6/25/2026, and its
  other two (#1496 never signed, #1556 signed 11/20) are CHANGE ORDER acceptances (`field_2755` set), matched only
  through the project. Proposed rule for [125]: only acceptances whose `field_934` is the quote being converted and
  whose `field_2755` is empty; of those, the one whose agreement is signed; a paid Xero invoice as the tie-break;
  not exactly one → stop and tell Ops, create nothing. Paid status was NOT checked (the Xero connector was signed out).
  **Patched live 2026-12-09 (Micah: "fix the scenario")** through the Make connector: [125] now matches ALL of
  `field_934` contains the webhook's `ogproposal` AND `field_2755` is blank (the project-link OR is gone); a new router
  [138] sends only the FIRST bundle on (route 0 → the old router [10], everything else unchanged; [125] sorts by the
  acceptance number `field_1069` desc, so that is the NEWEST base acceptance for the quote); route 1 [139] posts "conversion
  stopped, nothing created" when no acceptance (or no `ogproposal`) is found; route 2 [141] posts "converted using the
  newest #N, skipped the older one(s) — check the skipped one was withdrawn" when there were 2+ (both True Up Bot, the
  #installation-deals channel C01FU6A2W4S). Newest-wins (Micah: "correct the conversion scenario") stands in for the
  "signed agreement" rule because Make has no eSignatures "get contract" module and Knack stores no K1 signed flag; on
  every known case the newest was the signed one (Heritage Park #1188 over withdrawn #1180). Checked by reading Knack
  directly with the new filter: Polyguard → #1313 only, 39349107809 → #1187 only, Glenn Heights → #1188 (#1180 skipped,
  notice posted). Not run live yet.
- **Reading Knack directly (2026-12-09)**: this environment carries a Knack REST key as a network secret for
  api.knack.com (the proxy injects `X-Knack-REST-API-Key`; send any dummy value plus `X-Knack-Application-Id:
  594319f83817c2580c853138`). Use `GET https://api.knack.com/v1/objects/<object>/records?filters=<json>&rows_per_page=…`
  for record reads instead of building a temporary Make read scenario. Never print or commit the key.
- **Cleaning up the three converted projects (2026-11-29, approved, NOT run)**: every record each pass made was read off
  the Make runs (348 duplicates: 202 install items, 130 empty photo slots, 8 file requirements, 4 closeouts, 4
  questionnaires). Each pass re-pointed the project's existing photos (`field_2849`) and files (`field_2850`) at ITS OWN
  records, so the LAST pass is the complete set — keep it, delete the earlier passes. On the two Glenn Heights projects
  the last pass is the signed acceptance. On Polyguard it is the CO acceptance #1556, so the kept install items (56) and
  questionnaire must be re-linked to #1313. **Closeouts are the exception (2026-11-30 — "we've got three on Polyguard
  and I think we should only have one")**: a closeout connects only to the project, its acceptances, and files / photos
  that name it — never to install items — so each project keeps the closeout made for its real acceptance (Polyguard
  #200 for #1313, with its two file requirements; #201 and #202 go). Every file record on Polyguard carries #1556
  (each pass re-pointed them) and goes back to #1313: 64 re-links in all. Closeouts are created by 11.04 [75] (one per
  greenlit acceptance, from the webhook's acceptance) and the conversion's [75] (one per acceptance found); the inactive
  copy 4809973 has the step and has never run; 13.06b only adds a CO's acceptance to the closeouts it finds. Delete by record id, never by an
  acceptance filter (later passes re-pointed earlier passes' file requirements). Also: #1496 was marked signed by the
  conversion ([133]) and is not; 11.05 ran once per pass. Do it BEFORE replaying SW1890CO. The lists were handed to
  Micah as files (not in the repo: this repository is public).
- **No-signature approvals are settled paperwork (2026-10-30)**: the acceptance card's accordion tally
  (`acceptance-card.js` `rollup`, both the ops view_3914 and the sub view_4066 loops) counted every row whose
  `field_2766` was No as "awaiting signature", so two COs authorized as not billable kept the deploy page's
  Paperwork tile on "Waiting · 2 change orders awaiting signature" (`deploy-page-nav.js` reads the pill's
  class and text). `isAcceptedRow` = signed OR `field_3309` OR `field_3310` is now the settled test for the
  tally and the row's attention tier; the pill reads "all accepted" when any settled row carries no signature
  ("all signed" otherwise), and only a genuinely unsigned row waits. A thin sub grid without the flag columns
  falls back to the signature alone. Test: `tests/deploy-page/test-acceptance-rollup.js` (the first test to
  drive the real acceptance-card.js: a `setTimeout` that runs at once + `SCW.onViewRender` captured per view).
- **Withdraw an acceptance (2026-12-30, bundle + Make 13.08 built and switched ON the same day; first live run = Toyota 801 #1641) — `acceptance-withdraw.js`**: "we need a
  withdraw function and status for these acceptances" (65428215720 accepted twice; a re-issued CO leaving its first agreement
  unsigned). Fields on INSTALL_acceptance (object_62), created 2026-12-30: `field_3334` FLAG_withdrawn, `field_3335` INPUT_withdrawn
  reason, `field_3336` DATE_withdrawn, `field_3337` SYS_withdrawn by ("Name (email)": Knack strips "<email>" as a tag), `field_3338` SYS_xero install invoice ID (the
  INSTALLATION invoice 10.01 [163] makes on the two-invoice route; `field_2758` holds only the equipment / combined one).
  Card (`acceptance-card.js`, view_3914 on DEPLOY): a red-outlined **Withdraw acceptance…** on a row that is not signed, not paid,
  not approved without a signature, not not-billable and not withdrawn, for `ACCEPTANCE_WITHDRAW_PREVIEW_EMAILS` (Micah) once
  `MAKE_ACCEPTANCE_WITHDRAW_WEBHOOK` is set (PLACEHOLDER = no button). Window: required reason, what happens, `Keep it | Withdraw
  acceptance`; one POST `{ stepId: 'withdraw-acceptance', acceptanceId, proposalId, proposalLabel, changeOrder, contractId, reason,
  withdrawnBy }`; the row flips only on Make's `{ ok: true }` (refusals `signed` / `paid` / `approved` / `withdrawn` /
  `ambiguous-invoice` are worded). A withdrawn row (both ops and the Sub's view_4066) sinks to the bottom, greyed and struck
  through, one "Withdrawn · date" pill, folded into a closed "N withdrawn agreements" disclosure at the bottom of the card, and
  left out of the accordion count the DEPLOY Paperwork tile reads (`data-scw-acc-count`); the control is a small red "Withdraw…"
  link beside the status pills; ops also sees the reason and who; no editors, greenlight, questionnaire or withdraw; it is
  in no total, no "awaiting signature" count and never a duplicate. Other acceptance readers (co-cards, co-stage-strip,
  install-as-quoted, shipments) key on SIGNED, which a withdrawn acceptance never is, so they need nothing. The accept tripwire
  (`published-proposal-render.js acceptedHereAt`) now expires after 10 minutes so a withdrawn proposal's Accept button can come
  back. **Builder, still to do**: the count filter on SYS_acceptances count `field_2990` (object_125) "FLAG_withdrawn is not Yes"
  (the Knack MCP cannot set count filters; until then a withdrawn acceptance still counts as accepted and the Accept button stays
  hidden — the safe direction); `field_3334`–`field_3337` as columns on view_3914, `field_3334` on view_4066 and view_4164.
  **Make (built 2026-12-30)**: 10.01 [239] after [163] writes `{{163.InvoiceID}}` into `field_3338` (live). **13.08 "ACCEPTANCE |
  Withdraw" (scenario 5139664, folder of 13.07, INACTIVE; its hook is `MAKE_ACCEPTANCE_WITHDRAW_WEBHOOK`)**: [2] re-read the
  acceptance → 409 `withdrawn` / `signed` / `paid` / `approved` when any flag reads Yes → [5] the stored ids (`field_2758`,
  `field_3338`) → [6] Xero GET by those ids, or with none by Reference containing the quote number off `proposalLabel` → 409
  `paid` on any AmountPaid / AmountCredited, 409 `ambiguous-invoice` when no id is stored but Xero has an invoice for the quote
  (it does not guess: a double-accepted quote's invoices share the reference) → [32] read the agreement's status → [11] eSignatures withdraw (only with a contract id, and skipped when the agreement is already withdrawn — eSignatures answers 400 `contract-status-error` to a second withdraw, which used to roll the whole run back;
  a refusal answers 502 `esign-failed` and Rollback, so nothing is voided or written) → [15]/[16] void each AUTHORISED invoice
  (DELETE a DRAFT / SUBMITTED one; a failed void posts a Slack warning and carries on) → [19] the four fields → [20] `{ ok: true }`
  → [24] CO `field_2953` = SCW Review only when `changeOrder`, the proposal reads Published (the current issue; older issues are
  Superseded) and the CO reads Sent to Client / Issued → [30] post in the project's Slack thread tagging the PM. Never emails the
  client or notifies the Sub. A two-invoice acceptance made before 12/30 has no `field_3338`: the Slack post says to void its
  installation invoice by hand. First live run fixes (2026-12-30): the Xero `where` needs `Reference!=null&&` before `Reference.Contains` (Xero refuses the query otherwise); [19] writes the date as `formatDate(now; "MM/DD/YYYY h:mm A"; "America/New_York")` (a bare `{{now}}` left it blank) and the author as "Name (email)". Change order invoices in Xero name the BASE quote in their Reference ("CO SW2292CO modifying SW2109 20261120-12591"), so the no-stored-id search by the CO's own quote cannot find them. While 13.08 is OFF a click is QUEUED by Make (the page reads the bare "Accepted" as not
  confirmed) and runs when it is switched on: check its queue before activating. Still to do: 11.01 / 13.06b skip withdrawn acceptances; 13.03 auto-withdraw on re-issue LATER (SW2204CO in flight). Decisions (Micah, all
  defaults): CO → SCW Review, ops only, stops counting, no client / Sub notice, Sub sees it greyed, base-scope withdraw changes
  nothing else, test on a test project. Test: `tests/deploy-page/test-acceptance-withdraw.js`.
- **Remove (or replace) a signed PDF on an acceptance (2026-10-30)**: "I need the ability to remove a signed
  PDF document from an acceptance record." The acceptance card's uploader modal had carried a "Remove file"
  button since 2026-10-02, but `fileSlot`'s proposal-sourced guard read `fk !== F.bidPdf`, which sent a
  POPULATED signed-agreement tile (`field_2767`) down the read-only branch — a plain link, no pencil, no modal —
  so neither replace nor remove (nor the "Run check" greenlight re-check) was reachable once the PDF was on the
  record; only the EMPTY slot ever opened the uploader. Now the acceptance's OWN file fields (`field_2767`
  signed agreement, `field_2947` bid PDF stamp) render writable when populated: the open link and the pencil
  open the uploader (current file shown, footer `Remove file | Cancel | Upload`), and a hover **×** before the
  pencil removes the file right there — `confirmRemoveFile` names the file, `removeAcptFile` clears the field
  (`clearAcptFile`: photo-edit-panel's verified `clearFileField` when loaded — null, then `''` when Knack
  ignores null — else a plain null PUT through `putAcceptance`), refetches the grid and toasts; a failed PUT
  restores the tile and toasts the HTTP status. The proposal-sourced bid PDF (`field_2945`) stays a read-only
  link; the sub dashboard renders no remove. Removal touches nothing else: the asset is not destroyed, the
  signed / approved flags stay, no webhook fires (the greenlight / CO fire is tied to an upload). **Builder**:
  the write is a view-based PUT through view_3914, so `field_2767` / `field_2947` must be inline-editable
  columns there — the same requirement the upload always had; a 400 / 403 toast means they are not. Test:
  `tests/deploy-page/test-acceptance-file-remove.js`.
- **Acceptance rows: base scope first, then COs oldest → newest (2026-10-30)**: "for the Agreements &
  Invoices panel we need to always show the non-CO acceptances FIRST, followed by the COs in chronological
  oldest to newest order." `acceptance-card.js` `orderRows` (both the ops view_3914 and the sub view_4066
  variants): the non-CO rows, then the change orders, each group oldest → newest by `chronoKey` — the
  proposal's quote number off the `field_2755` identifier ("59277492086-SW1838CO | 20261007-11977": publish
  date + running sequence), the SOW number when a row has no quote (SW numbers only grow), then grid order.
  The ops card's triage sort (unsigned / unpaid rows floated to the top) is gone — the rollup pill and the
  deploy nav's amber dot still say what waits; the list itself never reshuffles. Test:
  `tests/deploy-page/test-acceptance-order.js` (+ the order check in `test-acceptance-rollup.js`).
- **Project totals count accepted agreements only (2026-10-30)**: "if an agreement is not signed or accepted
  in some fashion it shouldn't be lumped into the totals — maybe a section below that's 'not yet accepted'
  numbers." The card's PROJECT footer (`acceptance-card.js` `buildProjectMoney`) summed every row, so an
  unsigned CO's $3,231 rode "billed to client" and its $2,600 "billed by sub". Now each row carries
  `accepted` (`isAcceptedRow`: signed, or approved on a no-signature path) and the footer splits:
  PROJECT = the accepted rows (`sumEntries` / `footBand`, with the note "accepted agreements only" and the
  base + CO split over the accepted COs), then a **NOT YET ACCEPTED** band (`.scw-acpt-foot--pending`:
  dashed rule, amber caption, muted figures, the rate keeps its on / under colour) with the same columns
  over the unsigned rows and the rollup's wording ("1 change order awaiting signature", "2 awaiting
  signature · 1 is a change order"); the two ride in a `.scw-acpt-foots` wrapper. With a pending band the
  project band renders even for a lone accepted row (the two read against each other); nothing pending →
  the footer is exactly what it was (one band, no wrapper, no note); nothing accepted → the pending band
  alone; an unsigned row with no figures adds no band. The sub card's footer splits the same way ("your
  total"). The per-row figures and the rollup are unchanged. Test:
  `tests/deploy-page/test-acceptance-pending-totals.js` (the live rows from the screenshot).
  **The sub figure reads the line-item bid document too (2026-12-30 — Toyota 801 SW2109, bid 498, read "no sub bid on
  file")**: since 2026-10-28 the frozen bid document (`field_2944`, built by sub-bid-document.js) prints its total as
  `.bid-grand-total` → "Bid total" | "$12,450.00"; `totalFromBidDoc` knew only the old `.pt-value` total, so every
  proposal published on a line-item bid showed no sub bid. It now reads both, and the "Bid total" label off the text.
  A change order that skipped the Sub round-trip still reads "no sub bid on file" — SW2204CO: the Sub priced it by email
  (SVS estimate 2611177, $27,200 at 96 + 96 hours), Lee used **Skip Sub Pricing** with that PDF (`field_2981`), then
  re-issued at 72 + 72 hours ($24,320 sub cost; SVS's estimate was not revised). Make 13.03 [230]–[232] turns the page's
  `coSubBidHtml` into the proposal's "CO Sub Pricing" PDF (`field_2945`) but stores no HTML in `field_2944`, so the card
  has no total to read. **Patched live the same day**: [232] also writes `field_2944 = {{1.coSubBidHtml}}` (the doc's
  `.pt-value` "CO Sub Total" is what `totalFromBidDoc` reads; Knack strips the stylesheet, the rows and totals stay), for
  every CO issue / preview from now on; not run live yet. SW2204CO's proposal 20261230-12937 was backfilled by hand (the
  doc built from its own `field_2671` snapshot with the fixed labels, PUT to `field_2944`; it now reads $24,320). Earlier
  CO proposals still have no `field_2944`. The Skip modal also leaves its "$0 labor change" note seeded after the
  box is unticked (SW2204CO's audit note says $0 labor with a real estimate attached). Test:
  `tests/deploy-page/test-acceptance-bid-doc-total.js`.
  **The CO sub-pricing PDF names every row (same day)**: `buildCoSubBidDoc` labelled a row off `field_1958` /
  `field_1963` only, so every service / fee / assumption line printed as "Line item". `coSubLineLabel`: label, else
  product (+ the labor description `field_2020`, tags stripped, 110 chars), else the description, else the bucket. Applies
  to CO proposals published from now on. Test: `tests/proposal/test-co-sub-pricing-labels.js`.
- **Accessory edit modal on the CO worksheet (2026-10-30) — `worksheet-v2/accessory-edit.js`**: "need to be
  able to edit the custom discount % and custom discount $ on child / accessory records — right now it's
  opening a knack native form. Can we just do a custom modal that pushes inline edits?" + "I also need to be
  able to bulk edit those accessories". The accessories folded under a card (the Mounting Hardware chips) have
  no card, so their pricing was only reachable through the chip's link to Knack's edit page. On a view with
  `accessoryEdit: true` (view_4079) the chip carries `data-scw-ws-v2-mh-edit` / `-eparent` (card.js
  `detailMountingHardware`; the Knack page stays the href fallback, `#` when none resolves and then never
  navigates) and init.js intercepts the click (capture phase; a modifier-click keeps the native page; a locked
  card / read-only panel is left alone) → `ns.accessoryEdit.open(viewKey, [id])`: facts (unit price, applied
  discount, net unit, line total — what the view serves), Qty (only when the product allows multi-qty, the
  stepper's rule), Custom discount %, Custom discount $ each, Discount reason; Save = ONE view-based PUT with
  only the changed fields (an emptied number clears the field), the model patched from the response (CALCs
  included), `refetchRecordAndNotify`. **Bulk**: the bulk bar's **"Edit accessories (N)"** (bulk.js, shown on
  opted-in views, N = the accessories under the selected cards) → `openForParents`: the same form over a
  ticked list (accessory · on parent · current qty / discounts; Tick all / Untick all), no qty, a blank field
  is left as it is on every accessory and 0 clears; Apply = one PUT per ticked accessory through a capped
  retry queue (2 in flight, 150 ms apart, 429 / 408 / 5xx / network backed off ×4, a permanent 4xx reported),
  then `refetchAndNotify`; the ones that failed stay ticked (re-Apply re-sends only those). A 200 whose record
  still carries the old value reads "Knack did not apply <field> … the column is not inline-editable on
  view_4079 (Builder)" — the same dependency as the card's own discount inputs (`field_2261` / `field_2262` /
  `field_2263` inline-editable on view_4079). One accessory under the selection opens the single form. Test:
  **Sign convention (read off the object's formulas, same day — "the discount should be entered as a positive
  value, right?")**: yes. `field_2267` CALC_LI_unit_discount_amt_effective = `field_2467 == 1 ? field_2262 :
  field_2468 == 1 ? field_2261 × field_1960 : product default % × field_1960`, `field_2268` net unit =
  `field_1960 − field_2267`, `field_2269` line total = net × qty, `field_2303` applied = `field_2267 × qty`.
  A positive $ / % comes off the price; a negative one adds to it (a line-level fee). The "custom discount
  entered" flags `field_2467` ($) / `field_2468` (%) are set by Knack conditional rules on the object ("when
  the input is not blank → Yes") — nothing in the bundle writes them — and the $ amount wins over the % when
  both are set. ⚠ The rules never switch a flag back OFF: a $ box cleared to blank leaves `field_2467` = Yes,
  so a % on the same line stays ignored (the $ branch wins with a blank = $0) until Builder adds the
  "blank → No" rules; the card's own inputs have the same quirk. The modal says so under the inputs
  (`discountHintHtml`). Test:
  `tests/worksheet-v2/test-accessory-edit.js` (drives card.js + init.js + bulk.js + the module under jsdom;
  its harness keeps Node's own timer for the global — handing jsdom's unbound `window.setTimeout` to
  `global.setTimeout` recurses, the "Maximum call stack" noise some older tests print).
- **Remove lines take nothing new under them (2026-10-30)**: "on a 'remove' item like this for a swap you
  shouldn't be able to 'add' an accessory — the only thing you should be able to do is identify that you want to
  remove one of the accessories that is attached to the deployment item you're removing." On the CO worksheet
  (view_4079 / view_4112, config `coDeleteGuard`; card.js `isCoRemoveOnCo`) a Remove line's Mounting Hardware
  block has no "+ Add", and the credit lines already under it lose the qty stepper and the unlink (delete stays —
  it takes that accessory's removal back off the CO — and so does the edit modal). The block names the line and
  its target install item (`data-scw-co-rm-line` / `data-scw-co-rm-target` = `field_2966`); co-remove.js
  `decorateCoView` lists that install item's accessories (install `field_2853` back-pointers on the removal view,
  view_4086 / view_4116 via `removalViewForCo`) under "Installed with this item", skipping any a credit line
  already takes out (`data-scw-co-line-target`): live → **Add Removal** (the single-accessory path — one
  `MAKE_CO_REMOVE_ITEMS_WEBHOOK` call with the accessory as its own Remove line, top-level, not parented to the
  device's line; `confirmRemoveAccessory`, whose copy now names the device the accessory came with instead of
  "its device stays installed" whenever the device itself is going on this CO), "Adding…" while the webhook runs
  (`_pendingAcc`), "on this CO" (a line here targets it, the session flag, or `field_2967` names this CO or one
  of its lines), "removed" (`field_2967` names another CO). Repainted on every render of the CO worksheet and
  of the removal panel, and right after a removal ACKs; the button is hidden on a locked CO (co-ops-lock /
  co-sub-lock stamp `.scw-ws-v2--readonly`). The other add paths skip Remove lines too: the add-accessory modal
  (toolbar.js drops them; a selection of only Remove lines gets an alert pointing at "Add Removal"), the bulk
  bar's "Add accessories" (off, with a title), the Parent picker (init.js) and the CO add form's "Mounts on"
  (co-add-item-form.js `parentCandidates`). Make: nothing new. Test:
  `tests/worksheet-v2/test-co-remove-line-accessories.js`.
- **Issue CO refuses a garbled recipient phone (2026-11-02)**: "put a check on the issue CO modal that doesn't
  allow a submit if the phone number is garbled like that." An eSignatures contract body came back invalid JSON
  because the chosen contact's Cell Phone (`field_195`) held a data fragment, not a number — formatted
  `(845) 406-1685 xt":null,"full":"8454061685",…` (a phone object's TEXT written into the field; Knack took the
  "ex" of "ext" as the extension marker and kept the rest as the extension). The fix of the record is in Knack;
  the modal now stops the next one. `ops-stepper.js` `phoneProblem(v)` ('' = usable): refuses quotes / braces /
  brackets / backslashes / "null" (stray data), any text but digits, spaces, `( ) . -`, a leading `+` and a
  numeric `x` / `ext` extension, a US number that is not 10 digits (11 with a leading 1), an international one
  outside 8–15 digits; BLANK passes (whether a contract may go out without a mobile is the Make template's call).
  In the recipient picker (Issue step, view_4124): a garbled contact reads "⚠ phone needs fixing" in the dropdown
  instead of the fragment; choosing it shows an amber note under Phone with **"Use (845) 406-1685"**
  (`phoneSuggestion`: the stored `full` digits, else area + number, else the clean run the text starts with); submit
  is refused ("Fix the phone number before you submit — …") while the input is unusable. The contact write-back is
  now AWAITED before the webhook ("Saving contact…") and, when the record's OWN phone was bad, must land — a
  refused PUT or a 200 whose record still reads the fragment ("not applied": `field_195` not inline-editable on
  view_4124) stops the CO with "Couldn't save the corrected phone number to the contact (HTTP n). Fix the Cell
  Phone on the contact record in Knack…". Other edits stay non-fatal as before. `recipient.label` is built from the
  values SENT (it used to carry the stored phone, fragment and all). The lasting Make fix stands: build the
  contract body with Create JSON (a `"` in any name, title or note breaks a typed template the same way) and map
  the mobile from `field_195_raw.full`. Test: `tests/change-orders/test-co-issue-phone-check.js`.
- **Adding back an item an earlier change order removed (2026-11-30)** — "a line item that was removed via CO and now
  we're adding it back… the quantity got flipped to -1. I need the quantity flipped back to a positive number." A removal
  is a LINE of its own: Make 13.02 [6] creates it with `field_1964` = the install quantity × −1, CO Action Remove and
  `field_2966` = the install item, and [8] pointed the install record's `field_2967` at that line at DRAFT time (removed
  2026-12-03, see the next note; records drafted before then still carry it). It has
  no install item of its own, so view_4088 ("Previously Quoted Items", filter `field_2964` < 1 = no install item made
  from it) lists it, and "+ Add Item" wrote only the SOW link and CO Action = Add: the add-back read as a credit, and at
  signature 13.06b [219] (Add with a target = update the install record in place, `field_2789` = the line's quantity,
  clear `field_2967`) would have copied the −1 onto the install record. `co-adopt.js` now: `isRemovalLine(rec, coView)`
  (an install record on the removal panel names the line in `field_2967`; else a target + a negative quantity — a
  hand-typed negative has no target); `fireAdopt` writes `field_1964` positive in the same PUT; `healReAdded` corrects a
  line added back before this build (Action Add, negative, a removal line), once per page load, 400 ms after the CO
  worksheet renders, ONLY on a positive read of Draft / Ops Review off `SCW.coStage` and never on a read-only panel (a
  camera card has no quantity input to fix it by hand). `init.js` unlink: such a line goes back as the removal it was
  (`field_2965` Remove, quantity negative) instead of a cleared action. `co-remove.js`: the install row reads "↺ Being
  added back" (`coAddBackTargets`: an Add line on this CO targets it, no Remove line does, and the item is flagged
  removed), not "Slated for removal". ⚠ It is ONE record shared by both change orders: while it is on the new one, the
  earlier one's live worksheet and rollups read it as Add / positive too (its signed proposal and invoice are snapshots).
  The clean alternative, NOT built: a fresh Add line with the same target (13.01's swap branch, no Remove leg). Same
  day: "Remove from this change order" on adopted rows wears a minus in a circle (`card.js MINUS_SVG`) — it had the
  broken-link glyph, identical to the "not connected" warning beside it. Test:
  `tests/worksheet-v2/test-co-readd-removal.js` (its harness keeps Node's timer for the global).
  **Taking a row off the change order refreshes the other panels (same day — "it's making me refresh before it updates on
  the list of previously quoted items available to add")**: the unlink re-read only view_4079. `co-adopt.js afterUnlink`
  (called from init.js when the unlink settles) drops the CO from the panel's loaded record, puts the row back to
  "+ Add Item" at once and re-reads view_4088 (now and 1.5 s later); `co-remove.js` repaints the install panel's row
  states on every render of the CO worksheet (they are read off its lines, so they were stale after an adopt / unlink).
- **"Previously Quoted Items" filters by change order (2026-12-07)** — "I need to be able to quickly filter down to the
  items previously quoted that are NOT currently on a CO". On view_4088, the "Previously Quoted Items" panel on
  Edit-Change-Order (Projects → Project Dashboard → DEPLOY → Create Change Order → Edit-Change-Order), and on any other
  `adopt` panel, `co-adopt.js` puts a strip under the banner: **All · Not on a change order · On this change order · On
  another change order** (the last only when some item is on one), each with its count. A card's state is read off its
  SOW set (`field_2154`): this CO = the page's CO id; another CO = any other SOW the `sowContext.isChangeOrderRef` test
  calls a change order (CO suffix, else the SOW grid's Type), CO suffix alone when sowContext is not loaded; else not on
  a CO. Non-matching cards hide, then L2 headings and MDF/IDF groups left empty. Per view in localStorage
  (`scwCoAdoptFilter:<view>`), re-applied on every decorate pass. Test: `tests/worksheet-v2/test-co-adopt-filter.js`.
- **A drafted removal no longer flags the install item (Make 13.02 patched live 2026-12-03)** — Lee (Hof Haus 60644254049):
  "one camera that was on a CO to the client, but he rejected it, and I withdrew the CO. Knack … still thinks it has been
  removed"; Micah: "the CO is only issued so I don't understand why the deployment page / record is reading that item as
  removed". 13.02 "CHANGE ORDER | remove install line item" (4816503, behind `MAKE_CO_REMOVE_ITEMS_WEBHOOK`) [8] wrote
  `field_2967` = the new Remove line onto the install record the moment the line was DRAFTED (and overwrote the record's
  `field_2787` SYS_create date with now). 13.06b [161] writes the same value at signature, so nothing on the install record
  told a drafted removal from a signed one, and the deploy page (view_4093, the "WHAT WE'RE INSTALLING" grid on DEPLOY,
  Projects → Project Dashboard → DEPLOY) put the item under "Removed by CO" from the draft on, against the locked rule
  "nothing mutates install scope until signature". Declined / Void / withdrawn COs never undid it. [8] is gone (the
  disabled child route's [21] lost its `field_2967` / `field_2787` writes too); the CO pages still show a drafted removal
  from the CO's own lines (`co-remove.js coTargetCounts`: `field_2966` is a column on view_4079 / view_4112, read off the
  schema). Cost: an item drafted for removal on one open CO is no longer shown as removed on ANOTHER open CO's panel.
  Hof Haus SW2202CO "CO #2 Removal of E-11" (Issued) had flagged E-011 and its round box mount; both cleared by hand
  (`field_2967` empty, verified), their create dates stay overwritten. The box mount's Remove line targets E-011's install
  record (`field_2966`), not its own: the accessory-target anomaly of Known Issue #23, still upstream in 13.02.
  Sweep the same day (every install item with `field_2967`, read through a temporary Make scenario): 110 flagged, 101 on
  Accepted change orders, 9 on change orders still in Ops Review (SW2009CO on 61278594645: 8 NanoBeams / surge
  protectors; SW1957CO on 57994561106: RA-I-019) — early stamps from the old [8]; cleared 2026-12-04 ("patch those 9",
  guarded per record id + CO still Ops Review + Remove line), re-count = 101 flagged, every one on an Accepted change
  order. Those two COs still show the removals on their CO pages (read off their lines); 13.06b sets the flag at
  signature. On Transdev
  SW2162CO (Accepted) the camera RA-E-011 is flagged by the box mount's Remove line: the same accessory-target anomaly.
- **Close change order… (phase 1 of the "limbo COs" plan, 2026-12-29, Haverstraw SW2160CO)** — nothing ever
  wrote Declined / Void, so 42 COs sat in Ops Review and 15 in Issued (35 / 10 of them over 30 days), and an
  unapproved CO read as permission to do the work. `co-stage-strip.js`: a red **Close change order…** (first,
  destructive) on Draft / Sub Pricing / Ops Review / Issued, never Accepted or a CO whose acceptance already says
  signed (`canClose`). The window: Withdrawn | Rejected by SCW | Declined by client (Issued defaults to Declined
  and warns the agreement is withdrawn), a required note, "What happens", `Keep it open | Close change order`. ONE
  POST to `MAKE_CO_CLOSE_WEBHOOK` → **Make 13.07** (scenario 5137157): refuses an Accepted CO (409), writes
  `field_2953` = the page's status (Withdrawn / Rejected by SCW / Declined by Client since the same-day rename;
  Void / Declined in the first build) + `field_3331` INPUT_co close reason ("<label>: <note>") / `field_3332` SYS_co closed by /
  `field_3333` DATE_co closed (created 2026-12-29), answers `{ ok:true }`, withdraws every unsigned eSignatures
  agreement on the CO's proposals (HTTP + the "Esignatures API key" keychain, verified against a fake id; a failed
  withdraw posts a Slack warning), comments on the SVS task ("CLOSED … do not do this work", only when
  `sendToSub` = the Sub has seen it) and the SCW task, and posts in the project's Slack thread tagging the PM. The
  page flips only on Make's own `{ ok:true }`; a bare "Accepted" (scenario off) leaves it open with a message.
  Void / Declined: a closed card (reason, who, when) + **Reopen for Changes** (status → Ops Review; the Sub is
  NOT told); `co-ops-lock.js` now locks a closed CO too. Sub wording: "Not approved — don't start this work"
  before Accepted, "Approved — go ahead", "Closed — don't do this work" (stage strip and `co-cards.js` on the
  Sub dashboard). Gated by `CO_CLOSE_PREVIEW_EMAILS` (Micah, Jon Carter). **Builder**: add field_3331–3333 as columns of
  view_4109 / view_4122 (status views) and the CO grids for the reason to show to others; until then the closer's
  browser keeps a marker. **13.06b guard** (filter on [15]: CO status not Void / Declined) proposed, not applied.
  Test: `tests/change-orders/test-co-close.js`.
- **Open change orders banner on the ops deploy page (2026-12-29, phase 2 of the limbo plan)** — `co-cards.js`
  `renderLimbo`: on scene_1311 every CO that is neither Approved nor closed (old names read too) is listed above the stage
  tiles, once each across view_4076 / view_4161, oldest first: status pill (definition on hover), whose move it is
  (draft / SCW Review = SCW, With Sub for Pricing = the Sub, Sent to Client = the client; a signed one whose status never
  moved reads "Signed · status not updated"), "open N days" (age off the Knack record id: the first 8 hex digits of an
  ObjectId are its creation time; the grids do not serve `field_2120`), Open in a new tab. Slate while every one is
  fresh, amber once one is past `LIMBO_DAYS` (7). Gone when nothing is open. **On the Sub dashboard too (2026-12-30 — "this should
  be on the sub dashboard now")**: `renderSubLimbo` lists only SCW Review / Sent to Client COs (pricing has its own bar, drafts are
  not theirs), amber, "N change orders are not approved yet — don't start this work", each row with the Sub's `coStatus.subLine`
  and View; no age, no whose-move; it sits under the pricing bar. **13.06b guard (same day)**: [331] (CO → Approved) filters out a CO whose status is Withdrawn / Rejected /
  Declined / Void, so a signature on a closed CO is recorded on the acceptance ([15]) but nothing is approved, invoiced
  or installed. 13.07 switched ON the same day. Test: `tests/deploy-page/test-co-limbo-banner.js`. **Reopen notice (same day, 13.07 patched live, NOT run live yet)**: the client is NEVER emailed
  by us when a CO is closed (Micah: "we do not want to email the client if we withdraw or reject"; a client-email
  step was added and removed within minutes, before any run). Reopen for Changes on a CLOSED CO posts `stepId: 'reopen-change-order'`
  to the same hook after its status PUT (`co-stage-strip.js sendReopenNotice`), which 13.07 route 2 answers only when
  the record reads SCW Review: SCW task comment tagging the PM [31], Slack thread post [38], and the SVS task [33]
  only when its recent comments carry this CO's own "CLOSED: change order SW…" line. Still silent: a closed CO signed anyway (the 13.06b guard).
- **Not built yet**: CO add/adopt/remove flows (add CTA is suppressed via
  `noAddItem`), the remaining Builder fields (CO Status, CO Action, Target
  install item, Removed-by-CO, Proposal/Acceptance Type), all Make scenarios,
  and the sub-facing view (⚠️ gated on Known Issue #17 — no worksheet-v2
  surface to sub logins while the REST-key Builder snippet ships).

## Locations: MDF/IDFs to the Site, then Positions (design 2026-11-02, NOT built) — full reference: docs/locations.md

**Read `docs/locations.md` before touching MDF/IDFs, sites or designators.** Decided with Micah: MDF/IDF
records (`object_96`) move to the Site (`field_2848` required; every project at a site sees every closet;
the project link `field_1648` stays single = "created on"; duplicates are merged ONLY on a person's decision, by a
Make scenario, into a survivor and kept as `merged` records; no per-survey closet records); then **Positions** — one device's spot per record, owning the
designator (prefix = kind of spot: E- / I- / AC- / ANT- / ENC- / SW- / NVR- / HUB-, frozen at creation,
unique per site), products carry their allowed prefixes, a line with a parent shares the parent's Position,
services / assumptions get a separate many "covers" link. The doc carries the schema facts, the views and
scenarios to change, the data findings, the field cleanup list and the open questions.

**The site route — PREVIEW for micah.shearer@getscw.com (2026-11-10)** — `mdf-site-route.js`, `mdf-site-tools.js`.
Builder carries SITE-sourced copies of the three ops closet grids (OPS_MDF-IDFs connected to the Site connected to the
page's project): view_4166 (Build SOW, twin of view_3577), view_4167 (Reconcile Bids, of view_3822), view_4168 (Manage
Deployment, of view_3932). "I need to be more gradual in this cut over": for a login on `previewEmails` (per browser
`localStorage.scwMdfSiteRoute` '1' / '0' forces it) the config properties consumers read at use time become getters that
answer the site grid — worksheet-v2 view_3962 / view_4093 `mdfSourceViewKey` + `mdfManage.viewKey`, bid-review
`CONFIG.mdfIdfViewKey`, bid-review-v2 `CONFIG.sourceViewKeys`, `sowAddForm.CONFIG.HOSTS.view_3921.mdfView` — so pickers,
L1 groups, location edits and the reconcile MDF list read and write site closets with no consumer change; everyone else
is untouched. All six grids are hidden data sources (the site three hidden for everyone by static CSS); a site grid missing
from the schema falls back to its project twin. Knack cannot hop page record → project → site, so a SOW / survey / CO
page has no site grid (the sales SOW page stays project-only; 22.02's `list` action is their source when they need one).
On the route, "+ Add MDF/IDF" (worksheet + reconcile toolbars) opens a modal that lists the site's closets first and posts
`MAKE_MDF_IDF_WEBHOOK` (22.02 `create`: next free ## prefilled, a taken ## refused, Make re-checks and answers JSON), and
the closet panels (worksheet pencil, reconcile gear) carry **Merge…**: the open closet is the keeper, tick duplicates
(amber note on a type / ## mismatch), two-step confirm, one POST to `MAKE_MDF_MERGE_WEBHOOK` (22.03, sequential, no reply).
**The merge bar reads progress off the grid LIST, with the page crumb (2026-11-17 — "just sits at 0% right up until
the end")**: the window's one-record read of the keeper through the site grid (`knackRecordUrl`) carried no
parent-record crumb, and the site grids are filtered through the page's record (project → site), so every read found
nothing and the bar only finished off the grid fallback. `readKeeper` now GETs the grid's own records address plus the
page's crumbs (`util.js` `SCW.viewRecordsUrl` / `SCW.sceneCrumbs` — the rule change-record-limit.js proved live; it
keeps its own copy), `cache: false`, finds the keeper in the list and counts merged losers from the same reply
(`lostIn` — no grid re-render while it works); the one-record read is the fallback; one console line per change says
which read worked and what it found (`[scw-mdf-merge] run … read 12 MDF/IDFs off view_4166, keeper found, progress
step 2 …`). NOT verified live yet: if the bar still sits, that line names the failing read. Tests:
`tests/misc/test-view-records-url.js`, the list / fallback blocks in `tests/misc/test-mdf-site-tools.js`.
**"+ Add MDF/IDF" is the custom window for EVERY login and needs no native menu (2026-11-17 — "the add mdf/idf custom
modal should no longer be gated to my login")**: `mdf-site-tools.js addGridFor(<the page's closet grid>)` answers the
site twin (`mdf-site-route.js twin`: view_3577 → view_4166, view_3822 → view_4167, view_3932 → view_4168) whenever the
22.02 hook is set and the twin is on the page — whatever the login (the site grids render for everyone, hidden); `canAdd`
= `!!addGridFor`. Merge stays on the route (`canMerge`). Both toolbars (`worksheet-v2/toolbar.js addMdfAvailable`,
`bid-review-v2/toolbar.js addMdfAvailable`) render the button whenever the window can run and open it with `gridKey` =
the twin and `pageGridKey` = the page's own grid, which `openAdd` re-reads after a create too (off the route the
worksheet's groups and pickers still read the project grid). So the deploy page (scene_1311 — it has NO native add menu;
the `addMdfMenuView: 'view_4136'` it inherits is on the sub's dashboard) shows it, and the native "Add MDF/IDF" page +
menu on Build SOW (view_3441 / view_3436) can be deleted.
**PROJECT mode — the sales SOW page and the sub's deployment dashboard (2026-11-17 — "let's get the custom modal on
these two pages")**: neither has a site twin (a SOW page is two hops from the site), so worksheet-v2 view_3586 and the
view_4056 clone carry `mdfAddModal: 'project'` and the toolbar opens the same window through
`mdfSiteTools.addModeFor(viewKey)` ('survey' | 'project' | '') / `pageGridOf`: it lists the PROJECT's closets off the
page's own grid (view_3602 / view_4060), numbers on the project (`numberScope: 'project'`, the survey page's rule — the
page cannot see another project's closets) and posts 22.02's existing project route (`projectId`, no survey request →
project + site), `lifecycle: 'approved'` (the deploy grids filter out `proposed`, so anything else would vanish from the
page that just added it; the native forms wrote a blank lifecycle, which showed too), `source: 'project-modal'`,
`sowId` on the SOW page. No Make change. `pageProject()`: the id after a project page slug (`pageSlugs` now includes
`deployment-dashboard`, scene_1353's record IS the project), else the SOW's single-record view that shows REL_project
`field_2119` (view_3491; the page's own SOW = the LAST id in the route wins on a nested route), else a single-record
view bound to the project (the SOW page's project forms view_3492 / view_2924); asked again at the click. A
`number-taken` refusal in this mode adds "Clear the ## to take the next free number." (view_4060 hides proposed closets
the page cannot see are numbered). The native pages + menus (sales view_3656 / view_3654, sub view_4137 / view_4136) can
be deleted; with no hook the button still follows the native link. Test: `tests/misc/test-mdf-project-add.js`. On the deploy page Merge lists the site grid view_4168, which filters out `proposed` closets — merge a sub's
not-yet-reviewed duplicate from Build SOW. Tests: the deploy block in `tests/misc/test-mdf-survey-add.js`,
`tests/bid-review-v2/test-add-mdf-button.js`.
**The merge waits with a real progress bar** ("we'll get too much 'is it working?'"): the window stays open, no close /
Esc, a leave-page warning, until it is done. 22.03 writes `<runId>|<loser>|<losers>|<step>|<i>|<of>|<text>` onto the
KEEPER's `SYS_merge progress` field (steps 1–5 re-point SOW lines / survey items / install items / bid revision lines /
survey requests, i of the records found; 6 keeper takes photos + notes; 7 loser marked merged); the window GETs the keeper
through the site grid every 2 s (`SCW.knackRecordUrl` + `knackAjax`; it finds the value by the run id, so no key config —
the field must be a COLUMN of the site grid) and re-reads the grid every 3rd poll (losers merged / gone = done, the
fallback while the field is not there). 90 s without a change: an amber note + Close, then a background check.
**Merged closets never reach a reader**: `mdf-site-route.js` `pruneMerged` takes merged rows (`field_2845` reads `merged`,
OR "Merged into" `field_3318` is set) out of the Backbone model of every closet grid (project + site twins), on EVERY view
render (`pruneAll`, not just the grid's own) and on reset / sync, then `repaint()`s the worksheet / reconcile grid that
reads it — their "closet grid rendered" listeners bind at bundle load, before the route exists, so on the route they sit on
the project twin and never fired for view_4166 / view_4167 (the "merged closets still on my worksheet" bug, 2026-11-10).
`render.js` `readMdfSeedGroups` and `bulk.js` `mdfOptionsForView` also skip merged rows at read time. A grid serving
neither column can't be judged: the console names it once (`[scw-mdf-site] view_XXXX has no FLAG_lifecycle…`) — it needs
the Builder filter. Console check: `SCW.mdfSiteRoute.diagnose()` (rows / columns served / merged hidden per closet grid) —
ask for its output instead of a page-HTML paste (a 2 MB worksheet paste killed a session). Lesson from the first live run: Knack's Make search passes ONE EMPTY bundle on no match,
so every update after a search needs a "found one" filter (22.01 had `__IMTLENGTH__ > 0`; 22.03 v1 died with
"Missing value of required parameter 'record_id'" on the first empty step). **Builder before widening**: "FLAG_lifecycle
is not merged" on the site grids (and the project grids); `SYS_merge progress` + `FLAG_lifecycle` columns on view_4166 /
view_4167 / view_4168. Blueprints: scratchpad `bp2202/gen.py` (schema-driven Knack
metadata, so field_3318 and the `merged` option are listed). Tests: `tests/misc/test-mdf-site-route.js`,
`tests/misc/test-mdf-site-tools.js`.
**Merge feedback + parallel sites (2026-11-11 — "takes forever to register that it's started … never really resolves even
though it IS running"; "people working on DIFFERENT sites need to be able to run simultaneous merges")**: the live schema
had NO `SYS_merge progress` field, so 22.03 ran without progress writes and the window waited on "waiting for Make" until
a loser read merged on the grid (every 3rd poll) — and view_4167 / view_4168 serve no `field_2845` and filter nothing, so
there it never resolved. **22.03 v2** (`docs/locations.md`): Sequential processing OFF; a per-SITE lock on CORE_site
`SYS_merge lock` (`<runId>|<epoch>|<by>|<keeperId>|running|done`, stale after 30 min) so one merge per site, any number
across sites; a Webhook Response right after the lock (200 `{ ok, started }` / 409 `busy` with the other run's keeper,
who, since / 409 `keeper-merged` / 422 `no-site`); progress on the 1st / every 10th / last record; a closing step 8 `Done`
once every loser is finished. The window (`mdf-site-tools.js`): a `started` reply shows "Make has started" at once (first
read 800 ms later); a busy refusal keeps the pick and says "Another merge is running at this site into IDF 03 (started by …
3 minutes ago). Nothing was sent."; step 8 finishes ("Merged 1 into … in 1:42"); an elapsed clock; the grid is re-fetched
only while no progress is readable (plus once at the end); a stall with no progress and no lifecycle column says the page
cannot tell instead of spinning, and logs which column is missing. An older 22.03 ("Accepted", no reply) still works the
old way. **Builder**: the two fields, then `SYS_merge progress` (+ `field_2845` on view_4167 / view_4168) as columns of the
three site grids; the generator builds a DRY RUN until both fields exist. **Done 2026-11-17**: `SYS_merge progress` =
`field_3326` (object_96), `SYS_merge lock` = `field_3325` (object_74), both short text; view_4166 / view_4167 / view_4168
serve `field_3326` and `field_2845`. The import-ready "22.03 MDF-IDF merge (v2 parallel sites)" blueprint was built from
that schema (`SCHEMA=schema-1117b/app.json python3 -I bp2203v2/gen.py`; deliver ONLY its 22.03 — the generator's 22.02 is
the pre-survey version, superseded by the user's live export + patch2 / patch3).

**The sub's "+ Add MDF/IDF" on the survey page is the custom modal (2026-11-12)** — "we're serving the knack native
create record module which is not enforcing the install project connection (or making connections to the site)". The
native form view_3773 (`new-add-mdfidf`, reached through view_3509) let the sub PICK the project (`field_1648` was an
input) and set no site. worksheet-v2 view_3505 now carries `mdfAddModal: 'survey'`, and the toolbar's add-mdf action opens
`mdf-site-tools.js` `openAdd({ mode: 'survey' })` for EVERY login — not behind the site route (`canAddSurvey`: the config
key + the hook + a survey id in the route; `CONFIG.surveyPreviewEmails` non-empty = only those logins). It lists the
project's closets (view_3617, "Already on this project", "added on a survey · SCW has not reviewed it yet" on proposed
ones), prefills and checks the ## on the PROJECT, and posts 22.02 `create` with `surveyRequestId` + label,
`numberScope: 'project'`, `lifecycle: 'proposed'`, and the sub's note as a stamped survey-note entry (`surveyNotes`,
`mdfEdit.composeSurveyEntry`). **The survey page cannot tell its project** (first live try: "Could not tell which project
this survey is on") — Make reads it off the survey request; `projectId` rides along only when the page knows it.
**22.02 v2 ("… (sub survey add v2)", `scratchpad/bp2202sub/patch2.py` over the user's live export; import INTO the
scenario)**: a top router [30] — route 1 (surveyRequestId given): [31] get the survey request → [32] projectId = its
REL_project `field_2346` → [33] none → [34] 422 `no-project` | a CLONE of the whole project flow (ids +100) reading
`32.projectId`, numbering and checking on the project, lifecycle default proposed; route 2 (no surveyRequestId): the
existing flow ([2]'s filter now also requires no surveyRequestId). Cloning lesson: an Array aggregator names its
source module OUTSIDE the mapper (`parameters.feeder` + the restore label) — a clone that remaps only `N.` references
leaves it on the original search and Make refuses the save with "Source node is not set"; patch2.py remaps it and
asserts every feeder is upstream. **v3 (2026-11-16, `patch3.py`)**: the closet aggregators [5] / [105] died on the first record with "formatNumber … '{array}' is not a valid number" — Make evaluates both branches of `if()`, so the HEADEND's blank ## (an array, which `ifempty` does not count as empty) reached `formatNumber`; `idfNo` now strips the raw value to its digits as text first. Both flows: [15]/[115] write `field_2457` = surveyNotes
and `field_2435` as an array, link the request's `field_2438`, reply `surveyNotesSaved`. A 2xx with no JSON on the survey
page (an older 22.02 stops on the missing project) reads "did not create the MDF/IDF" and keeps the window open; a reply
without `surveyNotesSaved` makes the page append the note itself through view_3617. No hook / no survey id in the route =
the native link as before. A 422 no-site tells the sub SCW has to set the project up. Test:
`tests/misc/test-mdf-survey-add.js`. **Subs cannot delete MDF/IDFs (same day)**: the closet panel (`mdf-notes.js`, the L1
pencil) renders "Delete…" only when `canDeleteLocation(cfg)` — not with `mdfManage.noDelete` (view_3505 → view_3617 and
the sub deployment dashboard's view_4056 → view_4060, which DOES carry a Delete link in Builder) and not when the manage
grid has no Delete link (`SCW.viewHasDeleteLink`, util.js, off `Knack.scenes`; null = the schema cannot say = left on).
Test: `tests/worksheet-v2/test-mdf-panel-no-delete.js`. **The old native pages can go (2026-11-17)**: the survey page's
"+ Add MDF/IDF" button no longer needs view_3509 on the page (`toolbar.js addMdfAvailable(vc, viewKey)` renders it
whenever `mdfSiteTools.canAddSurvey` says the modal can run; the menu is still hidden when present), and "+ Add
Survey/Bid Item" opens the add-item modal without view_3543. So in Builder, under Subcontractor Portal → SURVEYS
DASHBOARD, the pages "Add Survey/Bid Item" (`/add-surveybid-item`: view_3627 + the three insert forms view_3628 /
view_3630 / view_3781) and "New Add MDF/IDF" (`/new-add-mdfidf`: view_3773) and their one-link menus view_3543 /
view_3509 can be deleted. Cost: the native fallbacks (a blank webhook, a preview list) then have nothing to open.

**State of the data (2026-11-17 exports) + the leak**: 3,326 closets, 9 merged, 187 with no site — and 90 of the 96
created since 11-10 have none (Make's default / cloned closets 46, the native add forms 44). The page-side fix is the
22.02 window on every adding page (above); the Make-side catch-all is **22.01 "(sets the Site)"** (`scratchpad/bp2201/
patch.py`: closet has a project and no site → the project's `field_1259` → closet `field_2848`; the SOW search guarded
by "has a project") — delivered 2026-11-17. 22.01 runs only for records added IN KNACK (a backstop for the form path);
Make's own creates (01.01 [269], 01.02 [162] / [167], 01.03 [67], 01.04 [12]) still set no site — see the doc.
`tools/mdf_site_worklist.py` rebuilds the worklists from fresh exports (site backfill import, projects needing a site,
closets on no project, the per-site merge worklist with a suggested keeper, sites ranked). Numbers and the run:
docs/locations.md "Status from the 2026-11-17 exports".

**22.02 v4 "no-site create" (2026-11-19) — a project with no Site no longer blocks an add** ("sales folks are being
blocked from creating MDF/IDFs using the custom modal because they don't have a site assigned yet when they first
create a SOW … Need a quick fix. Should be code plus updating the scenario"). A STOP-GAP, not the rejected
"project-scoped until Ops assigns the site" model and not the pick-a-site design below, which is still the plan.
Blueprint `scratchpad/bp2202ns/tools/patch4.py` over the v3 "(sub survey add v3)" blueprint → "22.02 … (no-site
create v4)"; import INTO the scenario so hook 2870027 stays. Both flows (project page; survey page, ids +100): the
"site?" router [24] / [124] now has four routes, run in order — 0: [3] / [103] 422 `no-site`, now only for `list` /
`ensure-default`; 1 (new): [40] / [140] search the PROJECT's MDF/IDFs → [41] / [141] set the project's Site on each
one that has none (found one, `field_2848` blank, not merged); 2: the existing flow, unchanged; 3 (new, no site AND
`action = create`): a clone of [4] [5] [13] [21] [14]–[20] (ids +200) that searches the project's MDF/IDFs
(`field_1648`), numbers and checks the ## on the project whatever `numberScope` says, creates with NO `field_2848`,
and answers `{ ok, created, id, number, type, surveyNotesSaved, siteMissing: true }`. Route 1 is how those MDF/IDFs
get their Site: the first 22.02 call for the project AFTER Ops sets its Site (any action) stamps them before the
site search runs, so the site's numbering and HEADEND checks see them. Nothing fires when the Site is set — a project
nobody adds to again keeps site-less MDF/IDFs until `tools/mdf_site_worklist.py`'s backfill (the same list Make's
own creates 01.01 / 01.02 / 01.03 / 01.04 feed). NOT run live yet: the new routes use only modules and expressions
already live in this scenario, but the import and a first no-site create have not been seen. Bundle
(`mdf-site-tools.js openAdd`): a `siteMissing` reply is a plain success ("It is on this project now." on the sales /
sub pages; on the site pages "This project has no Site yet, so it is on this project only. It joins the site once the
project has one."); on the site pages (Build SOW, Reconcile Bids, Manage Deployment — `pageGridKey` ≠ `gridKey`) the
window also lists the page's own project MDF/IDFs that the site grid lacks ("on this project · not on a site yet")
and prefills / checks the ## against them too. The 422 `no-site` → native-form fallback stays for a 22.02 older than
v4. **Once v4 is imported the native "Add MDF/IDF" pages + menus named below can be deleted.** For a login ON the
site route (Micah) the worksheet reads the site grid, so a site-less MDF/IDF does not show there until it has its
Site. Tests: the no-Site blocks in `tests/misc/test-mdf-site-tools.js` and `tests/misc/test-mdf-project-add.js`.

**A project often has NO site when its closets are made (2026-11-17 — "a sales person … can create a project
without a site and the ops team assigns a site when the project comes across"; no address exists at SOW creation)**:
22.02 refuses such a project (422 `no-site`), so the add window would have blocked sales. `openAdd` now takes
`nativeFallback` (both toolbars pass it: `worksheet-v2/toolbar.js followNativeAddMdf`, the reconcile toolbar's menu
link): on a `no-site` reply outside survey mode it follows the page's native Knack add form when one is still there
("… the standard add form opened instead") and otherwise says the project has no Site yet. **So the native "Add
MDF/IDF" pages + menus must STAY (view_3436 / view_3441 Build SOW, view_3654 / view_3656 sales, view_4136 /
view_4137 sub deployment) until 22.02 creates on a project with no site.** **REJECTED the same day: "closets are
project-scoped until Ops assigns the site"** — "no... sales needs to see existant MDF/IDFS when they're bilding the
SOW. Honestly they also ned to see deployment and future as built records in that MDF/IDF too". So the site has to
be known WHILE the SOW is built; do not propose late assignment again. Proposed in reply, NOT decided or built: sales
PICKS (never creates) one of the customer's existing sites at the start of the SOW, or says "new location" (Ops
creates that site as today; a new location has nothing to see). Facts behind it (schema + 2026-11-17 exports): the
SOW (`object_106`) links only to the project (`field_2119`), so the sales SOW page cannot host a site grid (SOW →
project → site is two hops) without a site connection on the SOW itself; INSTALL_line items carry the closet
`field_2818` and the site `field_2847`; the legacy As-Built objects (object_75–79) point at the Site and at the LEGACY
closet object_75, never at OPS_MDF-IDF; Sales Portal → Company Details (scene_1115) already lists the company's
sites (view_3416). 85 of the 287 sited projects created since 2026-07-20 (30%) landed at a site that already had a
project, and in 84 of those 85 the earlier project there was for the SAME company; 2,382 of 2,816 companies have one
site, 374 have 2–5, 60 have more (max 96). **Answered the same day**: pick-or-new is APPROVED ("does work —
particularly when paired with the address check"); legacy as-built is LATER; a site link on the SOW is NOT approved
("I'm unsure about attaching SOWs to sites… they do need to be more fluid between projects… all line items should
connect to a site… if one item on the sow is on the project then they all need to be"). Proposed instead, not yet
confirmed: the site is stored on the PROJECT only; a SOW and its lines reach it through the project, so nothing is
re-synced when a SOW moves. Schema behind it: a SOW line (`object_105`) stores its OWN project `field_1948` beside
the SOW's `field_2119` (where a half-moved SOW comes from), its closet `field_1946` and its SOWs `field_2154`, and no
site; the Sales Portal has a project-record page, scene_1127 "View CORE_project Details" (Sales Portal → Company
Details → View CORE_project Details), which can host "connected to the Site connected to this project" grids the SOW
page would read through its project (a cross-page view read, NOT proven live; 22.02 `list` is the proven fallback).
**Requirement added the same day**: "I want to see proposed services sometimes when looking at a site" — a site view
must list PROPOSED lines too, services included (lines with no MDF/IDF reach the site through their project
`field_1948` → `field_1259`; never tell Micah a location-less line is not visible at a site). Site-record pages today:
Site Dashboard (Clients Backend → Clients → Client Dashboard → Site Dashboard) with its As Builts (scene_776), Service
Calls (scene_777) and Projects (scene_778, HISTORICAL quotes only) tabs; a grid there of "SOW line items connected to
projects connected to this site" needs no site field on the line.
**The cross-page read is PROVEN (2026-11-17, Micah's login, build 22e1a68a)**: from the sales Scope of Work Details
page, `GET …/v1/scenes/scene_1085/views/view_4166/records?format=both&rows_per_page=1000&build-sow_id=<projectId>`
(the project from `SCW.mdfSiteTools.pageProject()`, `SCW.knackAjax`) returned the site's 36 MDF/IDFs. So a page
whose record is a SOW can read any "connected to the Site connected to this project" grid that lives on a
project-record page, by passing that page's crumb (`<slug>_id=<projectId>`). NOT yet tried under a SALES login —
scene_1085 sits under the Projects login, so sales will likely need the same grids on a Sales Portal project page
(scene_1127). Model settled in the same thread: MDF/IDF, Position (later) and installed item connect to the site; a
SOW line reaches it through its project and, when it has one, its MDF/IDF (services may have one: "services also
MIGHT connect to a specific location"); no site field on the SOW or on a line.
**Built on that read (same day, PREVIEW = the site route) — `mdf-site-remote.js`**: on the sales Scope of Work
Details page the module reads the site's closets (sources tried in order: a Sales Portal grid on scene_1127 —
Builder TBD, `CONFIG.pages.view_3602.sources[0].view` — then BUILD SOW's view_4166 with `build-sow_id`), and ADDS the
ones the page lacks to the model of the page's own grid view_3602 (`_scwSiteRemote: true`, merged ones skipped,
`data.add` silent + `worksheetV2.data.notify('view_3586')`), so the worksheet's MDF/IDF groups, pickers, add-item
window and "+ Add MDF/IDF" all list the site's closets with no consumer change. Re-added from a 60 s cache on every
render of view_3602; `SCW.mdfSiteRemote.refresh('view_3602')` re-reads; a refused read leaves the page as it was
(one console warning). `mdf-notes.js openPanel` shows a read-only note for a `_scwSiteRemote` closet (this page's
grid cannot write it — no rename / delete); the add window in project mode sends no `numberScope` once the list is
the site's (`loaded()`), so 22.02 numbers on the site. Off the route nothing is read. NOT done: the installed items
per MDF/IDF (needs a Builder grid "INSTALL_line items connected to the Site connected to this project" on a
project page), a marker on the group header for a site closet, the inline notes band on a site closet (its save goes
through view_3602 and may be refused). Test: `tests/misc/test-mdf-site-remote.js`.
Tests: the no-site blocks in
`tests/misc/test-mdf-project-add.js` and `tests/bid-review-v2/test-add-mdf-button.js`.

**Closet survey notes are a stamped, append-only log (built 2026-11-02)** — `mdf-edit-core.js`
`appendSurveyNote` / `renderSurveyLog`: a survey ADDS `[11/02/2026 · SR1145] text` on top of `field_2457` (GET
first, then the shared PUT; the stamp names the survey record, NEVER the person or company; refuses to write
when it cannot read the current notes; old unstamped text is marked `[Earlier notes]` by the first append).
The survey page band (`mdf-notes.js`, view_3505 → view_3617) and the location cards on a survey route
(`mdf-idf-cards.js`) offer an empty "add a survey note" box; everywhere else survey notes render read-only as
entries (also the reconcile callout and survey review). `mdfManage.surveyLog: 'own'` (view_3505, view_4056)
shows only the page's survey's entries + the earlier text. The cards' "Table view" toggle is gone (2026-11-03 —
the raw grid's editable `field_2457` cell was the last overwrite path); card grids must load every closet on one
page (`change-record-limit.js`: view_3803 / view_3892 / view_3894 added). Test:
`tests/worksheet-v2/test-mdf-survey-notes-log.js`.

## SOW add-item modal (live 2026-10-08) — `src/features/worksheet-v2/sow-add-item-form.js`

The Knack DTO "Add to Scope" forms (view_3329 / view_4002 / view_3451 / view_3748) are
retired: Knack's browser-side required check blocked them, and the intercept that posted
them itself never connected the DTO to its SOW header. "+ Add to SOW" on the build-SOW
(view_3962), sales (view_3586) and reconcile-bids (bid-review-v2, host view_3921) surfaces
is now this modal — the CO modal's engine with the DTO forms' per-bucket field suite,
bucket-first or product-first (one bucket per product; click the active chip to clear).
Submit posts ONE payload to `MAKE_SOW_ADD_ITEMS_WEBHOOK` (Make scenario 02.01 "SOW Line
Item DTO (DUPE USING CUSTOM MODAL)", remapped from the DTO record to the payload, which
therefore mirrors the DTO's `field_XXXX_raw` shape — contract in `src/config.js`). Per-view
options: `sowAddModal` in worksheet-v2/config.js (ops = project page, SOW picker from
view_3325; sales = SOW page, four "allow sales to add" buckets, no picker) or the module's
`HOSTS` for non-worksheet surfaces. `ALLOWED_EMAILS` (empty = everyone) re-gates it.
`dto-form-submit-intercept.js` now covers only the survey add forms — likely carrying the
same connection bug; verify before relying on them.

**Survey mode (LIVE for everyone 2026-10-09)**: the sub survey / bid worksheet (view_3505,
scene_1140) runs the SAME modal with `sowAddModal: { mode: 'survey', bidViews: ['view_3507'],
requireWebhook: true }` as its one "+ Add Survey/Bid Item" button; the native Knack DTO form
view_3627 is retired from the page (dropped from `dto-form-submit-intercept.js`; reachable by URL only). `SURVEY_BUCKETS` in `sow-add-item-form.js` mirrors view_3627's
per-bucket rules (`bucket-field-visibility_add-survey-bid-item.js` — change both together): bid(s) row
on every bucket (active filter pills pre-checked, optional), labor bid `field_2233` + survey notes
`field_2432` on every bucket but License, accessories only on Materials, License = product + qty, MDF
single (camera) / multi (networking) / optional (others) / none (License), custom-assumption detail
conditional. Target = the page's survey request (last 24-hex route segment); payload = readable keys +
the survey DTO mirror (`field_2426`/`_raw` request, `field_2427_raw` bids, `field_2432`, `field_2233`,
`field_2185` pre-fix text, `field_2246_raw` unified product, `field_2181_raw` project when a view loads
`field_2346`, `field_2182_raw: []`). Make side: 05.01 "SURVEY ITEM | Create from DTO (DUPE USING CUSTOM
MODAL)" — the DTO scenario with the webhook as module 2 so every `2.field_*` read resolves against the
payload unchanged; config/variables sets from `var.organization.knack_config_set` /
`knack_variable_set`; module 157 keeps the request's own project / SOWs when the payload has none.
`MAKE_SURVEY_ADD_ITEMS_WEBHOOK` carries the live hook; `isAllowed(viewKey)` is false for
`requireWebhook` views while it is blank/PLACEHOLDER, in which case the toolbar falls back to the
native add link. **Preview gate** (for staging future changes): set `sowAddModal.previewEmails` and
the native button returns for everyone while only the listed users get a second amber
"+ Add Survey/Bid Item (new)" button that opens the modal (webhook or not; submit reports an
unconfigured one). Clear the list to make the modal the add button again. **Sub-can-add**: survey mode offers only products with `field_2433`
FLAG_subcontractor can add = Yes and hides buckets with no eligible product (the product-optional
Services chip stays — see "Services productized" below). Flag source: `sowAddModal.subCanAddView` (a Products grid on the scene, Builder TBD) else
`SCW.productMap[id].subCanAdd` (extend the productMap Builder snippet with `field_2433_raw`); with
neither on the page the modal shows every product behind an amber notice + console warning. Behaviors the
modal inherits from 05.01 (pre-existing, not changed): License qty is ignored (one line per license
product), exterior/plenum come from the PRODUCT not the toggles, Materials accessories (`field_2206`)
create SOW Line Items (object_105), not survey items. Test: `tests/worksheet-v2/test-survey-add-item-form.js`.

**No catalog on the page (2026-12-10 — Graham, sales SOW 69400120371: "adding cams or NVRs is only giving me these
default options"; Lee: "the camera field should not populate assumptions")**: the product lists come from
`SCW.productMap` (the Builder snippet `knack-snippets/product-catalog-loader.snippet.js`). When it has not loaded, the modal
fell back to the products already on the page's rows and ignored the item type, so a new SOW whose only rows were its default
assumptions offered "Default: Site Access…" under Camera or Reader and typing a model found nothing. The catalog itself was
fine (296 enabled products read back on 2026-12-10); the snippet fetches ONCE with no retry, so one refused request at page
load leaves it missing for the visit. Now: the fallback lists only rows of the chosen bucket (`rowBucketId`: `field_2219`,
survey `field_2366`); an amber note says the catalog has not loaded ("…reload the page"); the open modal rebuilds itself,
type and picks kept, on `scw-mounting-box-products-ready`. The snippet file retries a failed page (0 / 408 / 429 / 5xx, four
tries, backoff) — **re-paste it into Builder** (fill the key at paste time) for that half. Test:
`tests/worksheet-v2/test-sow-add-no-catalog.js`.

## Services productized in the add-item modals (2026-10-23) — `worksheet-v2/sow-add-item-form.js`

"I need to be able to productize services just like assumptions on the add-to-SOW and add-to-survey
modals, with the same 'select custom service' and get an option to describe the service." The Other
Services bucket was product-less by design (description · cost · qty · MDF). Both suites (`BUCKETS` for
"+ Add to SOW" on view_3962 / view_3586 / the reconcile host, `SURVEY_BUCKETS` for "+ Add Survey/Bid
Item" on view_3505) now lead with a **Service** picker over the catalog's Services bucket
(`productOptional` stays true), the same shape as Assumptions:
- **Three ways to fill the line**: pick a catalog service (the describe row folds away — the product is
  the line); pick **"Custom Service"** (the describe row returns and is required: "Describe the custom
  service."); pick nothing and describe it (the pre-existing product-less path, kept so nothing that
  worked stops: "Pick a service, or describe the service." when both are empty). `syncServiceDesc`
  drives the `data-cond="customService"` row on every product change and at the end of each render.
- **"Custom Service" is a PRODUCT RECORD in the Services bucket** (Builder: create it, like Custom
  Assumption `69ce7098172caa5786d3767d`). It is recognised by id once `CUSTOM_SERVICE_ID` is filled, and
  by NAME until then (`CUSTOM_SERVICE_NAME` = a product in that bucket named "Custom Service…", read
  off the picker label or `SCW.productMap`). In survey mode the sub sees it only when its
  `field_2433` sub-can-add flag is Yes (same gate as every product); the Services chip itself is never
  hidden by `hideEmptySurveyBuckets` (a product-optional bucket is always addable).
- **Payload**: the product rides `productIds` / `productLabels` and the DTO mirror's
  `field_2195_raw` — the DTO form's OPTIONAL service product field (view_4100,
  `set_unified_product_field.js` PARENTS / SINGLE_PRIORITY) — and the unified `field_2246_raw`
  (`UNIFIED_PRODUCT_BUCKETS` now includes Services); `customService: true` when the picked service is
  the Custom Service product; `description` carries the text as before (`field_2210`).
- **Make 02.01 (SOW) — patched blueprint delivered 2026-10-23** ("… v2-services.blueprint.json", built
  from the user's export by `scratchpad/tools/bp_patch_0201_services.py`; import INTO the scenario so
  the hook stays). Before it, a service WITH a product fell into the EQUIPMENT path (router 17 route 1:
  [151] "NOT assumption" → [99] HAS PRODUCT → [5]/[130]), which wrote the product's copy over the typed
  description, the product's default labor over the typed sub bid, repeated the line per qty with label
  numbers and ran the default-accessory search. Now: [151]'s filter also excludes the Services bucket
  (`6977caa7f246edf67b52cbcd`), and a NEW route 3 on router 17 — a clone of the assumption route —
  handles "IS service WITH product" (`field_2223` = Services AND `length(map(field_2195_raw; "id")) > 0`):
  [244] feeder over `field_2195_raw` → [245] get product → [246] variables `service copy` =
  `ifempty(field_2210_raw; product field_2021_raw)` (the typed description wins, else the catalog copy —
  so Custom Service needs no hardcoded id in Make), `service sub bid` = `ifempty(field_2233_raw;
  product field_2166_raw)`, `service require sub bid` = product `field_2477_raw` else true → [247]
  router → [249] (per MDF) / [250] (no MDF) "Create Service Line Item": ONE line, `field_1949` = the
  service product, qty `ifempty(field_2183_raw; 1)`, `field_2020` / `field_2150` / `field_2479` from
  the variables, the product-derived fields (`field_1958/1960/1962/1963/1981`) as every product-backed
  line gets them. The description-only path (router 17 route 4 "no product" → [177]/[178]) is unchanged.
  **05.01 (survey) — patched blueprint delivered 2026-10-23** ("05.01 … v2-services.blueprint.json",
  built from the user's export by `scratchpad/tools/bp_patch_0501_services.py`; import INTO the scenario so
  the hook stays): [151]'s "NOT assumption" filter also excludes the Services bucket, and a NEW route 3 on
  router 17 (a clone of the assumption route [182]→[188], ids 220–226) handles "IS service WITH product":
  [220] feeder over `field_2195_raw` → [221] get product → [222] variables with the 02.01 **v3** rules
  (`service copy` = typed `field_2210_raw` on the Custom Service line by `customServiceId` or by product
  name, else the product's `field_2021_raw`; `service sub bid` = typed-else-default on the Custom Service
  line or a lone pick, else `field_2166_raw`; `service require sub bid` = `field_2477_raw` else true) →
  [223] router → [225] (per MDF) / [226] (no MDF) "Create Service Line Item" on object_114: `field_2627` =
  the product, `field_2379` its name, qty `ifempty(field_2183_raw; 1)`, `field_2409` / `field_2400` /
  `field_2478` from the variables, bids `map(field_2427_raw; "id")`, request, notes. The "no product" route
  ([209]) is unchanged. ClickUp: *Make 05.01 (survey add-item): services-with-product route*.
- **Add Product form (view_466) — `bucket-field-visibility_add-product.js`** (same day): the form shows
  only the fields whitelisted for the chosen bucket (`field_133`), and the Other Services bucket mapped
  to an EMPTY list — every field but the bucket hid, so no service product (Custom Service included)
  could be created there. It now shows bucket · status · type of system · name · description · retail
  price · eligible for discount · default labor description (`field_2021`, the catalog copy the Make
  route reads) · default sub bid (`field_2166`) · default installation hours; SKU, source, default qty
  and the equipment-only flags stay hidden; fields the module does not list (the sub-can-add /
  sales-allowed flags) are never touched. Test: `tests/misc/test-add-product-bucket-rules.js`.
- The product-first list (no chip picked) now offers services, bucket-labelled; picking one selects
  the Services chip. The CO add form (`co-add-item-form.js`) keeps its own product-less Services
  bucket — not in scope.
- **Services are MULTI-select (same day)**: both suites carry `productMulti: true` (label "Services") —
  several services in one add, one line each. The one description / sub-bid pair belongs to the
  **Custom Service** line (or to a lone pick): `syncServiceCost` HIDES the sub-bid box when 2+ catalog
  services are picked with no Custom Service (each line takes its catalog default `field_2166`; the
  payload sends `serviceCost: ''` / `field_2233_raw: null`) and relabels it "Custom service sub bid ($)"
  / "Custom service labor bid ($)" when a Custom Service is among several; the payload adds
  `customServiceId` (the picked id the modal recognises as Custom Service, else ''). **Make 02.01 v3
  ("… v3-multi-services.blueprint.json", `scratchpad/tools/bp_patch_0201_services_v3.py`, built on the
  user's re-export of v2 — import INTO the scenario)**: only [246] changed — `service copy` =
  `if(245.id = 243.customServiceId; typed; if(contains(lower(245.field_35); "custom service"); typed;
  245.field_2021_raw))` (the typed description lands on the Custom Service line by id, or by the product
  NAME when the webhook does not carry the new key; every other service takes its catalog copy) and
  `service sub bid` = typed-else-default on the Custom Service line or on a lone pick
  (`length(243.field_2195_raw) = 1`), the catalog default `field_2166_raw` otherwise. [244] already
  iterates `field_2195_raw`, so N picks = N lines. Nested `if()`s, no `or` operator.
- **MDF/IDF on the Services form is OPTIONAL, and asked (same day, twice)**: "service add modal shouldn't
  require an MDF/IDF" first removed the `{ t: 'mdf', mode: 'opt' }` row from both suites; "it should
  ask" put it back the same afternoon (the user had the SOW picker's requirement in mind). The row was
  never mandatory (`mode: 'opt'` renders "MDF / IDF (optional)"). **A service WITH an MDF/IDF sits in
  that MDF/IDF everywhere; only one with NONE is "Project Wide Services"** — `groups.js` and bid-review-v2
  `transform.js` (`r.mdfIdf || syntheticL1ForBucket`) have always grouped that way, and the proposal
  groups lines by `field_1946` too. (CORRECTED 2026-11-17: this note used to say the worksheets file every
  service as project wide, which was never true; Micah: "worksheets are supposed to show under their
  MDF/IDF if they have one". The Create Alternate SOW window HAD followed the wrong note and was fixed the
  same day; the sub's bid document `sub-bid-document.js` still lists every Other Services line under
  Project Wide Services — a rule of its 2026-10-28 mockup, not changed.) Test:
  `tests/worksheet-v2/test-service-location-group.js`. The payload carries the picks as
  `field_2250_raw` (`DTO_MDF_FIELD.opt`; `[]` when none); Make 02.01 / 05.01's service routes fan out
  per MDF through `154.MDFs` exactly as the assumption route does (blank → one line, no MDF).
- **A service WITH a product shows the product everywhere (same day — "onboarding fee")**: the
  onboarding fee is a Services-bucket PRODUCT whose detail lives in the product's catalog description
  (`field_57` → the line item's STORED copy `field_1962`, written by 02.01 at create) with a separate
  labor description (`field_2021` → `field_2020`: the tech plugs in hardware). Every surface used to
  hide the product for services; each now hides it only on a description-only line:
  `worksheet-v2/card.js` `buildRow_services` renders `productCell` (the editable product picker)
  instead of the "Service" tag when `field_1949` is set and labels the fill cell "Labor description"
  (else "Service description"), `buildDetail_services` adds a read-only "Product description"
  (`field_1962`, only when the view serves it and it is populated — Builder: add the column to the
  worksheet grids to see it), the survey row (`buildRow_survey`, view_3505) renders
  `surveyProductCell` when `field_2379` / `field_2627` carry a product; v1 `device-worksheet.js`
  `applyBucketRules` keeps the product (and its bucket chit) for a `hideProduct` rule when the row's
  product cell has text; `SOW_lineitem_conditional-field-grayout.js` (view_3456 replace mode) and
  `SURVEY_lineitem_conditional-field-grayout.js` skip the "SERVICE — …" / "SERVICE" overlay on a
  product cell that has text; the bid items grid's L3 product-name injection never excluded
  services, so it shows the name as soon as the row has one. **Proposal (`proposal-grid-v2.js`)**:
  `hideL3` is now `kind === 'assumptions'` only — a services L3 shows when the product label is
  non-blank (the blank-label gate hides it for description-only lines, which still ride the
  label-less synthetic L3 with qty/cost, as before); `fields.productDesc = 'field_1962'` turns the
  quiet catalog-description sub-row ON (**Builder: `field_1962` must be a column on view_4140 and
  view_3371** — not a probe field, nothing renders until it is) and `productDescKinds: ['services',
  'license']` limits the sub-row to services and licenses (`null` = every product; widening it puts a
  description under every device on every proposal). **Licenses (same day — "licenses need the product
  description on the proposal as well")**: the "Recurring Services or Licenses (billed separately)"
  section (view_3371) lists each license as product name · qty · cost and nothing else, so the catalog
  description is the line's only detail. The License bucket stays `'default'` to `bucketKind` (no
  rendering rule of its own); the gate reads a description-only kind instead — `descKindOf(bucket,
  kind)` → `'license'` when `isLicenseBucket` (id in `licenseBucketIds` = `645554dce6f3a60028362a6a`,
  or a label starting "Licen[cs]e"), else the bucketKind — carried as `bctx.descKind` and read by both
  `productDescOf` call sites (DOM render + publish payload). proposal-pdf-export / the published
  proposal follow the grid payload (`productDesc` on the L3 entry) — the recurring section's PDF rows
  get the same quiet `l4-proddesc` row. **Line structure (same day — "no line breaks here is
  brutal")**: `field_1962` is Knack rich text (one `<p>` per paragraph, `<br>`s, bold, lists) and the
  flat `readText` read ran a six-paragraph license description into one 90-word run. `descHtmlOf(html)`
  keeps the author's STRUCTURE as limited HTML: paragraphs stay `<p>` blocks (a `<br />` between them
  made a paragraph break look like a line break — "still need a space or half line space between actual
  paragraphs"), a `<br>` inside one stays `<br />`, a list is a block of its own (paragraph tags inside
  an item read as line breaks so an item never splits the list), empty paragraphs dropped, only
  `b` / `br` / `p` / `ul` / `ol` / `li` survive and WITHOUT attributes (the snapshot rule). **The live
  license descriptions are ONE `<p>` whose paragraphs are separated by `<br>`** (the editor never wrote
  a second `<p>`, confirmed from the rendered markup 2026-10-23 — "nope"), so: a description that
  converts to a single paragraph of several lines has every line promoted to its own paragraph; two or
  more `<br>`s in a row are a paragraph break anywhere; with 2+ real paragraphs a lone `<br>` inside one
  stays a line break (`A<br>B<br><br>C` → A/B together, gap, C). `productDescRec`
  finds the record once; `productDescOf` is the flat text (payload `productDesc`, the fallback),
  `productDescHtmlOf` the HTML (the grid's `.scw-pg2-l3-desc` block and payload `productDescHtml`). The
  gap: every block after the first opens half a line down (`margin-top: 0.5em`) — the grid by CSS
  (`.scw-pg2-l3desc .scw-pg2-l3-desc > :not(:first-child)`) AND the same inline style via
  `descBlocksSpaced` (Knack's own `p` rules can never swallow it), the PDF / published page by an INLINE style
  pdf-export stamps on each following block (Knack's `field_2680` keeps inline styles and strips
  `<style>`; the stylesheet rule `.l4-row.l4-proddesc td > :not(:first-child)` is its twin) with `<p>` →
  `<div>` and `<b>` → inline-styled span exactly as the labor lines; the flat text renders escaped when the
  payload has no HTML; the e-sign manifest's `cellText` turns tags into spaces, so the words never glue
  across a break. **Reconcile grid** (`bid-review-v2`, same day — "I need to see the
  product description of this service product"): `bid-review/config.js` `sowItemFieldKeys.productDesc =
  'field_1962'`, carried on the transform's SOW item index (`productDesc`, rich text), and `card.js`
  `buildSowCell` renders it as a quiet `__sow-proddesc` line between the product name and the numbers on
  SERVICE rows (`isServiceRow`: bucket id, else a label naming "service") when populated — the labor
  description keeps its own line below. **Builder: view_3921 must carry `field_1962` as a column.**
  Deploy-client-report still skips services by design.
- Tests: the service flows in `tests/worksheet-v2/test-sow-add-item-form.js` and
  `tests/worksheet-v2/test-survey-add-item-form.js` (picker, the three paths, the fold, both POSTs, no
  MDF row, the multi picks: two catalog services hide the sub-bid box, a Custom Service among them
  relabels it, `customServiceId` on the payload); `tests/worksheet-v2/test-service-product.js` (ops / sales / survey rows with and without a
  product, the detail description); `tests/proposal/test-product-desc.js` (the services + licenses gate: the
  productized service's L3 + description sub-row, the equipment product without one, the
  description-only service unchanged, the view_3371 licenses by bucket id and by label, the PDF rows, `descHtmlOf` + the
  `productDescHtml` payload / PDF / manifest / flat-fallback path); `tests/bid-review-v2/test-service-product-desc.js` (the SOW
  cell line: order, rich text, services only, description-only and label-only rows).

## A "Custom Service" line prints as its description (2026-12-18) — `proposal-grid-v2.js`

Mike McGandy (#install-operations-tools): a service added with the "Custom Service" product picked printed TWO rows on the
proposal — "Custom Service · 48 · $0" (the product row: name, qty, the placeholder product's $0 price) above the real line
(the typed description · 48 · $6,669). Custom Service (catalog product `6adb74e2c9204f4488ef5d11`) is a placeholder; the
typed description is the line. The add-item modal is unchanged (an ops session first proposed taking the choice out; Micah:
the problem is the display, not the adding). `isCustomServiceRec` (Services bucket AND product id in
`customServiceProductIds` via `field_1949` when served, else the name `customServiceName`) blanks the product label when the
tree is built, so the line joins the description-only services: no product row on the page, the publish payload or the PDF;
qty and labor stay. Catalog services (onboarding fee) keep their product row. No data change: the 21 existing Custom Service
lines print cleanly on their next render / publish. Test: `tests/proposal/test-custom-service-line.js`.

## Sub bid document: the preview page IS the bid PDF (2026-10-28) — `src/features/sub-bid-document.js`

"The PDF needs to reflect what the user sees when they select Preview bid." On the sub's preview / submit bid
page (scene_1149) the Bid Items grid view_3550 is no longer transformed in place: `SCW.bidDocument` builds ONE
document from the grid's Backbone model and (a) renders it on the page inside `#view_3550` (the Knack table,
its records nav and the view header are CSS-hidden, the table stays in the DOM; the bid header details view
view_3552 is hidden too — `CONFIG.hideHeaderView` — because the document's header carries every row it
shows, read off that view's DOM), and (b) hands proposal-pdf-export the same build on "Finalize & Submit to
SCW": `scrapeAllViews` takes `publishView(viewId)` for a view `owns()` (sections / projectTotals in the
scrape's shape, so `grandTotal` still reads "Grand Total" off `projectTotals`), and `buildPublishPayload`
takes `html` from `documentHtml()` and `bidLineItems` from `lineItems()`; both fall back to the old table
scrape only when the model is not loaded. **Why**: K-Bin 2026-10-28, "the PC and the TV are missing from the
bid" — `bid-items-grid.js` parked no-sub-bid items in an on-page "Other Associated Equipment" block the DOM
scrape never captured, and the page and the PDF were two renders. `bid-items-grid.js` moved to
`src/features/legacy/` and is out of the build (it served only view_3550). Rules, decided the same day on
the Claude Design mockup "Sub Bid PDF — Line-Item Mockup" built from survey SR20's real bids:
- every item is its own line, grouped by MDF/IDF (HEADEND first, IDFs by number, "No MDF / IDF", then
  "Project Wide Services" last) and, inside a location, by category — the proposal bucket, titled as the old
  grid renamed it per type of system (`field_2228`: Video → "NVRs, Switches, and Networking", Access Control →
  "Entries" / "AC Controllers…"; default "Cameras" / "Networking and Headend"); Other Services lines sit under
  Project Wide Services whatever their MDF/IDF; Assumptions are the "General Project Assumptions" section
  (product name + catalog text, no money). Canonical order inside a category: `field_2218` → label (natural)
  → record id.
- **an item that names a REL_parent (`field_2416`) on this bid sits UNDER that parent** (its top-level
  ancestor; a cycle = both stand alone), priced or not: a sub bid amount (`field_2400` > 0) or Require Sub Bid
  = Yes / blank makes it a priced "Accessory" child (rate + total in the money columns, counted in the totals
  and in `bidLineItems` with `parent` = the host's label and its OWN category); Require Sub Bid = No with no
  amount is an "SCW-provided · Not priced" child. A parent in the closing list carries its children there.
- **a dollar amount in the sub bid field prices the line whatever Require Sub Bid says** (the cabinets on
  B24: RSB = No, $1,000 each — a normal priced line, no flag). Require Sub Bid = No AND no amount, no parent
  on the bid → the location's closing "Other SCW-provided equipment · no install labor" list (label, product,
  category, qty, Not priced). A REL_parent that is not on this bid: the item stands alone and names it
  ("Goes with E-001" on a priced line, "· for E-001" in the closing list).
- The page and the PDF are the same `bodyHtml` (inline styles throughout; `documentHtml` wraps it with the
  `@page` / Inter css in `<head>` AND at the top of `<body>` — the HTML→PDF module may wrap the input).
  `SCW.projectId.banner` / `.footer` print the project number first; the header reads field_2638 (title,
  trailing "|" trimmed), field_2635 (expires) and every other `.kn-detail` row of view_3552 as facts.
- `bidLineItems` keeps the Make keys (`mdfIdf`, `bucket`, `description` = product + labor as before,
  `productName`, `laborDescription`, `qty` number, `rate` / `cost` money strings) and adds `label`,
  `recordId`, `parent`, `amount`; it is one entry per PRICED line (the old scrape grouped by labor
  description + rate). Unpriced SCW-provided rows are not in it, as before.
- **Builder: every `CONFIG.fields` key must be a column on view_3550** — `field_2416` parent, `field_2412`
  survey notes, `field_2367` / `field_2368` / `field_2370` / `field_2371` / `field_2372` / `field_2455`
  install details, `field_2380` / `field_2381` connections, `field_2379` product, plus the ones the grid
  already had. Hidden columns are fine. A missing one is one console warning naming it and, for @getscw.com
  logins only, an amber note above the document; the detail is simply left off until the column exists. No
  "bucket is not Mounting Hardware" filter on view_3550 (the one that hid brackets on view_3505).
- Make (bid submit, `SUBCONTRACTOR_BID_WEBHOOK`): `html` renders the PDF as before; check anything that
  reads `bidLineItems` for one-entry-per-item. `json` / `jsonString` / `bidLabel` / `bidExpirationDate` /
  extraFields are untouched.
- **QuickBooks Online invoice-import CSV (same day)**: `qboCsv(model)` builds the sub's invoice to SCW in
  the layout of QuickBooks' own example file (Settings → Import data → Invoices → Download an example;
  Intuit's guide PDF shows the header row): `*InvoiceNo,*Customer,*InvoiceDate,*DueDate,Terms,Location,
  Memo,Item(Product/Service),ItemDescription,ItemQuantity,ItemRate,*ItemAmount,Shipping address,Ship via,
  Shipping date,Tracking no.,Shipping Charge,Service Date` — one row per PRICED line (priced accessories
  included, "(accessory for E-011)"), the invoice number (the bid id `60524852230-SR20-B465`, ≤ 21 chars
  = QuickBooks' custom transaction number limit) repeated on every row so the import groups them into one
  invoice, Customer / Terms / Item from `CONFIG.qbo` (`customer: 'SCW'` — the display name the sub has SCW
  under in THEIR QuickBooks; `item: 'Installation Labor'` — the one Product/Service every line posts to,
  created at import when the sub ticks "add new products/services"), InvoiceDate = the day, DueDate =
  +`dueDays` (30), MM/DD/YYYY (the import asks for the date format), Memo = project # · survey · bid ·
  client, description = `[label] — product — labor title — location`, numbers plain (`625.00`). No tax
  columns (sub labor to SCW); QuickBooks limits: 1,000 rows / 100 invoices per file, no negative lines.
  Three outlets: a **"Download QuickBooks invoice CSV"** button above the document on the page (never in
  the PDF; Blob download); the submit payload's `qboInvoiceCsv` / `qboInvoiceCsvName` / `qboInvoiceRows`
  (Make can store the text as a file on the bid: `toBinary` → Knack upload); and `beforeSubmit(bidId)`,
  which proposal-pdf-export awaits before the webhook: with `CONFIG.qbo.fileField` (a File field on the
  bid package, Builder TBD) + `CONFIG.qbo.saveView` (an edit form view on scene_1149 bound to the bid
  that carries the field — NOT the submit form view_3679, whose native submit could clear a file input)
  it uploads the CSV to the asset store with the session token and PUTs the asset onto the bid
  (`qboInvoiceCsvAssetId` then rides the payload); unset, it resolves at once. Bounded by
  `attachTimeoutMs`; never blocks the submit.
- **A bid document built from part of the bid (found 2026-12-30)**: view_3550 loads Knack's Builder page size (100)
  and change-record-limit.js pages the rest in. Nothing checked the document was complete before submit, so two bids went
  out built from their first 100 rows: **B498** (Toyota 801 SW2109, 227 items, submitted 11/20: every camera and switch
  missing, document $12,450 vs Knack's Total Bid `field_2407` $113,215) and **B487** (WestRock SW2059, 271 items, 11/05:
  $56,545 vs $89,665). The PDF (`field_2626`), the stored document (`field_2703`) and the proposal's copy (`field_2944`)
  carry the short version; the bid records and the SOW are complete. Why the page-through did not finish for them is not
  known. Now `SCW.bidDocument.completeness()` (`{ loaded, total, complete }`, the total off the model or "of N"),
  `ensureFullPage` asks `SCW.recordLimit.forceFullLoad` (exported by change-record-limit.js) instead of re-fetching (a
  fetch brings back page 1 only), the page shows a red "Still loading this bid: N of M items" note, and the submit
  (`proposal-pdf-export.js` captureHandler) refuses while it is short. Scan of all 577 bids: 141 carry the new document;
  those two are short, four more differ by $270–$1,300 (edits after submit). **Backfilled 2026-12-30**: both SW2109 proposals (20261120-12591 published / accepted, and the superseded one) got `field_2944` rebuilt from all 227 bid items by the module's own `build` ($113,215, a fact line saying it was rebuilt); SW2059's eight proposals never stored a bid document, so nothing to fix there. The Sub's PDFs (`field_2626`) and the bids' `field_2703` stay short until the Sub resubmits. Test:
  `tests/bid-document/test-bid-document-partial.js`.
- Test: `tests/bid-document/test-bid-document.js` over `fixtures/sr20-bid-items.json` (the SR20 dump's rows
  in model shape: B465 with four brackets under their cameras, B24 with the closing list, the priced
  no-sub-bid items, project-wide services; the submit payload end to end; the edge cases; the CSV header
  verbatim, rows, escaping, dates, the page button, the payload keys, the attach path with and without the
  Builder keys). Totals reconcile to the Bid Total Knack recorded ($3,750 / $15,275).

## Change request "Remove from bid" can also remove the item from the SOW (2026-10-22) — `bid-review/change-requests.js`

ClickUp 86bcdrp7m ("Can a bid revision request to SVS to remove items from a bid also remove those items
from the SoW?"). Yes, as an OPT-IN per removal, and the SOW half is done by the page on SUBMISSION — not by
Make, not on the sub's acceptance (decided 2026-10-22):
- **Where**: the Remove modal (`openRemoveModal`) carries an **"Also remove this item from SOW <n>"** box,
  offered only when the bid line maps to a SOW line item (`params.sowItemId`; a bid-only line has nothing to
  unlink), with a hint that reads the item's SOW set off the view_3921 model: "It stays on SOW 1628." /
  "It is on no other SOW, so it will be left unassigned — it is not deleted." Re-opening a pending removal
  prefills its note and its choice. The bulk modal (`bid-review-v2/bulk-cr.js`) has the same box under
  "Remove from bid" (`data-remove-sow`, enabled only in removal mode) → `addBulkRemoveFromBid(pkgId, ids,
  note, { removeFromSow })`.
- **The flag** `removeFromSow` (+ `removeFromSowName`) rides the pending item through the draft
  (sessionStorage + `field_2684`), the pending card ("Also leaves SOW 1589 when submitted"), the webhook
  payload (`entry.removeFromSow`, informational — Make does not act on it), the submit HTML and the plain
  text ("Also removed from SOW 1589 when this request was submitted").
- **On submit** (`submitChangeRequest` → `onSent`, on a 200 AND on the CORS-opaque status 0 the module
  already treats as sent): `removeItemsFromSow(items, sowId)` — per item an authoritative GET of the SOW
  line item through view_3921 (`CFG.sowItemsViewKey`), then a PUT of `field_2154` minus this SOW (a no-op
  when it is already off); the tray's "+ Add to this SOW" write in reverse. 2 in flight, 150 ms apart,
  0 / 408 / 429 / 5xx retried ×4 with backoff, a permanent 4xx reported (`UNLINK`, exported as
  `_unlink` for tests). Each landed PUT fires Knack's own `knack-cell-update.view_3921` (`[{key}, record,
  'field_2154']`) so `mirror-connection-sync`'s SOW cascade runs exactly as for an inline edit: accessories
  follow the parent off the SOW, connected devices that no longer share a SOW with it are disconnected.
  Toast: "Removed N items from SOW 1589" or the failures by label with "take them off on the worksheet";
  then the existing refresh schedule re-reads both grids. Nothing is deleted.
- **Hardened 2026-10-29 ("might not be firing after rebid request submit")**: a pending package is keyed by
  the BID alone and took its SOW from whichever tab first queued an item, so a removal ticked on the Alternate's
  tab of a bid shown on two SOW tabs was unlinked from the ORIGINAL (a no-op there, toast and all). Now every
  flagged removal carries `removeFromSowId` (the Remove modal's `params.sowId` = the grid acted in; the bulk
  path stamps `grid.sowId`, prefers the section the rows were selected in — `bulk-cr.open({ sowId })` from the
  button's `data-sow-id` — and queues a SOW item once), `planSowUnlinks(pkg)` groups the flagged items per SOW
  (the package's `sowId` only as the fallback; a removal with no SOW at all is reported, never silently
  skipped), `startSowUnlinks` runs the groups one after another and shows ONE toast ("Removed 1 item from SOW
  1589 and 1 item from SOW 1628", already-off items, failures by label + HTTP status), and `onSent` starts
  the unlink BEFORE the draft / rerender / toast housekeeping, each in its own try. Every step logs
  `[BidReview CR] remove from SOW …` (batch, already-off, PUT ok, FAILED) — read the console first next
  time. **Accessories**: an accessory whose parent stays on the SOW IS unlinked, but `followsParentOn` (the
  authoritative GET's `field_2464` + the loaded parent) makes the modal hint and the toast say it comes back
  the next time the parent's SOW changes (mirror-connection-sync re-aligns accessories to the parent's exact
  set; the reconcile page's own sweep is inert there because view_3927 does not serve `field_2154`) and to
  remove it under the parent on the worksheet instead. Cross-session draft persistence (`readSowField` /
  `writeSowField`: `field_2684` on the SOW HEADER through the line-items grid view_3921) cannot work — the
  header is not a record of that view's object — so drafts live in sessionStorage only; not fixed here.
- **A "Not on this SOW" row aims the box at the SOW(s) the item IS on (2026-11-05 — "remove from bid is
  still not working here")**: on SOW 1580's tab the switch and its cameras read "Not on this SOW. On 1145.",
  and the Remove modal offered "Also remove this item from SOW 1580" — the grid's SOW, which the item was not
  on — so the submit's GET found 1580 absent, wrote nothing ("already off") and the item stayed on 1145. The
  write path was never the problem (view_3921 has `field_2154` inline-editable). `unlinkTarget(itemId, sowId,
  sowName)` → `{ ids, names, onThis }`: the grid's SOW when the loaded item is on it; otherwise every SOW the
  item is on (the box reads "Also remove this item from SOW 1145" / "SOWs 1145, 1152", the hint "This item is
  not on SOW 1580; it is on SOW 1145. It leaves that SOW and will be left unassigned…"); `null` when the item
  is on no SOW (no box — nothing to unlink); the grid's SOW when the item is not loaded (fail-open as before).
  The pending item carries `removeFromSowIds` / `removeFromSowNames` beside the single-id keys (the card /
  payload / HTML / text still read `removeFromSowName`, now the joined names); `planSowUnlinks` groups per id
  (an item on two other SOWs is read and written once per SOW). The bulk path (`init.js addBulkRemoveFromBid`)
  stamps the same target per selected row; its hint says so.
- **The read-back was read off Knack's `{ record: {…} }` wrapper (same day — "this also fails to update the
  SOW", SOW 1273, an item ON the tab's SOW)**: the view-scoped GET `removeItemsFromSow` makes before its PUT
  can come back wrapped (ops-stepper `recheckSource` and sub-bid-diff `readRemoteSnapshot` unwrap theirs), so
  `rec['field_2154_raw']` read undefined, the SOW list was empty, and every unlink ended "already off — nothing
  to write" with the item still on the SOW (the toast read "… was already off SOW 1273"). `unwrapRecord(resp)`
  now feeds both the GET and the PUT reply, and a reply that carries NEITHER `field_2154` nor its `_raw` is
  never a no-op: it is reported ("its SOW list could not be read") with a console warning naming the field and
  the view, and nothing is written. The tray's "+ Add to this SOW" (`sow-item-tray.js addToSow`) reads the set
  off the loaded model and only PUTs, which is why adding always worked while removing did not. Rule: every
  view-scoped GET / PUT reply goes through an `.record` unwrap before a field is read off it.
- **A failed SOW unlink now stays on screen and says why (2026-11-29 — Michael, Slack: "the items remain on the
  SoW. I saw a fleeting error message — too quick to screen capture")**. Read off Make: on 2026-11-25 Lee sent
  two requests on bid 467 / SOW 2027 with the box ticked (8 switches 14:42:20 UTC, 5 more 14:43:23), 07.04 ran
  clean both times, 06.02 / 06.04 did not run afterwards, so nothing put the items back — the page's own writes
  did not land, and its only report was the 4 s toast (`CFG.toastDuration`). **The cause is NOT known** (no
  record of those writes exists): ruled out — the SOW column is editable on view_3921, the 8 switches were on
  the project and on SOW 2027 only (06.02 [89] created them 11-18, so the write was "clear the SOW"); the same
  morning's 02.02 notification was product changes on another project (K-Bin Plant B). Unproven suspects: Knack
  refusing requests for arriving too fast (each post-submit refresh re-reads every grid at once while the
  unlinks run), or Knack refusing that one write. `change-requests.js` now: `showUnlinkFailures` — a notice that
  stays until closed (each item · its SOW · the step that failed · HTTP status · Knack's own words via
  `knackErrText`; `Close | Copy details | Try again`, the retry re-sends only the failed items);
  `sowIdsIn(rec)` reads `_raw`, else the ids off the formatted cell's connection spans (a reply with no `_raw`
  used to end "already off"); the read falls back to the SOW list the page has loaded when the read-back is
  refused or carries no SOW field (what the tray's add has always written from); "removed" is said only when the
  write's reply no longer lists the SOW (`notApplied` otherwise — a 200 that changed nothing); a busy / dropped
  request gets one more pass `UNLINK.secondPassMs` (6 s) later (`runUnlinkGroup`); the five scheduled post-submit
  refreshes skip while unlinks are in flight (`_unlinkBusy`). `changeRequests.lastUnlinkReport()` = the last run,
  for the console. **Next report: ask for the notice's "Copy details" text** — it names the cause.
- Test: `tests/bid-review-v2/test-cr-remove-from-sow.js` (drives the real module: the box + hints incl. the
  accessory sentence, the card / payload / HTML / text, the per-SOW plan, the 2-wide GET → PUT queue per
  group, the cell-update dispatch, the status-0 webhook, a 500 retry, a 403 report, two SOW tabs on one
  package, the package fallback, the no-SOW report, rerender throwing, the accessory flag, the already-off
  no-op, the "Not on this SOW" targets: one other SOW, two, none, the two-group submit).

## "Revise bid to match" sends the bid's value as the "from" side (2026-12-16) — `bid-review/change-requests.js`

KO Storage SW1924, SVS bid B481: camera E-002 sat at IDF 4 on the bid and B Building on the SOW. The change request
told SVS "MDF/IDF: HEADEND: : B Building → HEADEND: : B Building"; SVS read it as no change and four cameras stayed on
buildings whose switch, rack and P2P had been removed (B481 was corrected by hand in Knack). In the sourceFromSow flow
(`cell_request_change_from_sow`, init.js) the modal prefills from a SOW-shaped `cell` and diffs against `bidCell`, but the
save read `current` (the "from" side) off `cell`, so from == to on every field; only the product had a special case. Now
`current` is read off `bidCell` with the connection ids (`fromCell`), the reciprocal Connected Devices / To diff and the
add-to-bid MDF fallback use it too, and `isNoopField` drops any field whose from equals its to (ids when both sides carry
them, else the text; numbers numerically) from the card, `summarizeChanges`, `buildItemFields` and so the payload
`fields`, HTML and plain text, drafts saved before the fix included. The `changes` object is untouched (writing an equal
value is harmless). Test: `tests/bid-review-v2/test-cr-revise-from-sow.js`.

## A change-request answer is never posted twice (2026-12-10) — `src/features/revision-send-guard.js`

Cobblestone 63532389446 (SR375, bids 422 / 546): Make 07.06 "Subcontractor Revision Response: INDIVIDUAL accept / reject"
(4676986) ran twice 10 s apart on 2026-12-07 for one revision request (16 ADD items, then 6 of the same), and six cameras
were created twice on the survey (RA-E-002's two copies are the +$725 on bid 546). Read off the code: worksheet-v2
`fireBulkAction` fired one status PUT per line at once, counted a refused (429) PUT as done, and posted the webhook; the
lines whose PUT failed still read Pending after the refetch, "Accept all" was offered again, and the second click posted
them again. `SCW.revSendGuard` (loaded before bid-revision-inject.js): `putAll` = the status PUTs through a capped queue
(2 in flight, 150 ms apart, 429 / 408 / 5xx / network retried ×4 with backoff, settles to `{ ok, id, status }`); a SENT
set (module + sessionStorage `scwRevSent`, 10 min TTL) marked just BEFORE the webhook POST. Every answer path checks it:
worksheet-v2/change-requests.js (card Approve / Reject, the bar's Accept / Reject All and per-type buttons),
bid-revision-inject.js (`submitRevisionAction`, `fireRevisionAction`) and revision-accept-reject.js (whole-request,
keyed `req:<id>`). A sent line renders "⏳ Processing…" instead of its buttons and is filtered out of any later payload;
a refused webhook (4xx other than 408 / 429) un-marks so it can be retried; a status PUT that finally fails is said
("N sent; M status not updated yet") instead of leaving the line actionable. **Make 07.06 patched live the same day**:
on the ADD route [142] searches SITE SURVEY_line items for `field_2404` = the SOW line AND `field_2415` = the request's
bid (limit 1), and the create [33] runs only when it found nothing (`142.id` not exist), so a resend from another tab or
user cannot duplicate either (status can't be the guard: the page sets Accepted before the webhook). Not run live yet.
The Cobblestone duplicates are being cleaned up in the FMM session. Test: `tests/worksheet-v2/test-rev-double-accept.js`.

## Bid / SOW filter choice: per tab, never erased by a rebuild (2026-10-22) — `worksheet-v2/sow-filter.js`

Slack (SVS, survey / bid page view_3505): "as I am reviewing the different variants … Knack is resetting
and switching off the variant I'm on to the other one … just scrolling". Two causes, both in how the
Bid / SOW filter stored its choice:
- **The choice lived in ONE shared localStorage key and was re-read on every rebuild.** The worksheet
  rebuilds with no click (poll.js: every 2 min, every 15 s for 5 min after any record save), and each
  rebuild re-ran `sow-filter.mount` → `loadActive`. Two tabs on the same request (one per variant) share
  the key, so the last tab to click won in BOTH — the other tab flipped on its next tick. Now the live
  choice is PER TAB in `sessionStorage` (survives a reload of that tab); `localStorage` only SEEDS a tab
  that has no choice yet (the last pick made anywhere). An explicit "nothing selected" is stored as `''`
  so another tab's later pick never re-seeds it.
- **`mount` filtered the stored ids against the list visible at that instant and WROTE the result back.**
  The list is only what the models show right then: a variant with no items is listed only through the
  BIDs grid view_3507, so a rebuild while that grid was not rendered (first paint, Knack re-creating it
  after a child page) erased the choice for good — with one bid left the bar went to `only` mode on the
  other bid; later, the chooser. Now a stored id the list lacks is KEPT (display applies the valid
  subset) and the only purge left is an id the page positively knows as a change order on a view that
  hides them. Clicks never carry a stale id along: the pills strip and the context bar's tab / chooser
  build the next choice from the ids listed right now (`sow-context.js` `bind`). `data.js` also
  re-notifies the worksheet when a filter's NAME grid renders (`filterSpec(key).nameViews`, the context
  bar's `listView`), so a choice the list could not show yet applies the moment the grid is there.
- Tests: `tests/worksheet-v2/test-bid-filter-tab-storage.js` (two tabs, fresh-tab seed, grid absent on a
  rebuild, stale id on a click, explicit empty, CO purge); `test-bid-context.js` clears both stores for a
  fresh state.

## Add accessories — multi-select (2026-10-22) — `src/features/worksheet-v2/toolbar.js`

ClickUp 86bb8bhu2 ("need ability to add more than one accessory to products at a time"). The add-accessory
modal (`openMountingBoxModal`, reached from the bulk panel's "Add accessories" and every card's "+ Add" on
the Mounting Hardware line, and reused by the reconcile grid) used to be ONE `<select>`: one product per
round for the selected rows, so a device that needs a bracket, a box and a conduit adapter took three
rounds. It is now a CHECKBOX list — the same compatibility filter (either compatibility list names every
selected row's product), the same bucket grouping and order, a filter box above lists longer than 8 — and
**Add posts ONE call per ticked product** to `MAKE_BULK_ADD_MOUNTING_BOX_WEBHOOK` with the unchanged
single-product payload (`productId`, `parentRecordIds`, …; the Make scenario fans out over the parents
itself and did not change). The calls run through the module's capped queue (`runQueue`: 2 in flight,
150 ms apart) with `postWithRetry` (408 / 429 / 5xx back off ×4; a CORS-opaque status 0 counts as delivered
as it always did; a TIMEOUT is not retried — the run may have happened — and is reported as "no response").
Results settle, never reject: when every product lands the dialog closes and the worksheet refetches (twice
for a batch — the later Make runs land after the first read); on a partial failure the dialog stays, the
products that landed are un-ticked and the status names the failures, so "Add" again re-sends only those.
The dialog is inert while sending. Test seams: `ns.toolbar._accQueue` / `_accRetry` / `_accRefresh`.
Test: `tests/worksheet-v2/test-add-accessories-multi.js`.

**Make 02.03 (scenario 4740937, the hook behind this modal) stopped on a deleted accessory — patched live 2026-12-01.**
Its last step wrote the parent's forward list `field_2207` = the list it had just read + the new accessory. On SOW 2174 a
camera's list still named an accessory that had been deleted (Knack returned the dead id, identifier and all, on the read
and refused it on the write: "400: <id> is invalid for field_2207"). A webhook scenario stops on its first error, and
**the hook keeps answering "Accepted" while it is stopped**, so the modal reported success, nothing appeared, and three
users re-clicked for an hour: 18 requests queued, 10 of them the same bracket on one camera. Patched through the Make
connector (flow now [1] → [8] product → [6] parents → [5] parent → [12] search the parent's accessories by `field_2464` →
[13] aggregate → [9] create → [11] iterate (the parent's list + the new id) → [14] get each, error handler [15] Ignore →
[16] aggregate → [10] write the list):
- **[10] writes only accessories that still exist** — every id is read first; one that does not come back is left out.
- **[9] skips a parent that already has this accessory product** (filter over [13]: any child whose `field_1949` names
  the product). It is what made the queue safe to drain (18 requests → 5 accessories) and makes re-sends harmless; the
  cost is that a second identical accessory line on the same device can no longer be added through this modal (raise the
  chip's quantity instead). Remove [9]'s filter to undo.
- **Sequential processing ON**: [10] is a read-modify-write, and the modal sends one call per ticked product, two in
  flight, for the same parents; the duplicate check also needs one run at a time.
- In a skipped (duplicate) run the list is not rewritten: the camera the failure happened on keeps its bracket (back-pointer
  set, shows on the worksheet) but its `field_2207` still lacks it until the next add under that camera.
- **It stopped again an hour later (15:03 UTC) on "500: Internal Server Error" from Knack at [10]**, with a valid list
  (both ids had just been read). Not the dead-id case: Knack's own error, on the list write right after the create. The
  same error stopped this scenario at [10] on 2026-11-20, so it recurs. Five more requests queued (the user re-clicked one
  camera four times). **[10] now retries by itself**: error handler [17] wait 5 s → [18] the same write → error handler
  [19] wait 20 s → [20] the same write → [21] Ignore. A list write that fails three times is given up (the accessory
  exists and points at its parent, so it shows on the worksheet; only the parent's `field_2207` lacks it) and the scenario
  keeps running. The retries re-send the list built before the failure, so an accessory deleted during the run fails all
  three. Drained clean after the patch (5 runs, queue 0); the retry path itself has NOT run live.
- Read off the runs (an inference): users on SOW 2174 appear to be swapping one mount for another on each camera (E-003's
  Electrical Box Mount pointed at it at 15:03 and no longer did at 15:14, after the Outdoor Wall Mount Bracket was added),
  which would explain the deleted ids in the forward lists.
- NOT done: the other Knack steps ([8] product, [5] parent, [12] search, [9] create) still stop the scenario for everybody
  on any Knack error (a read cannot be retried in an error route: later steps map the first module's output; the proper
  tool is a Break handler with automatic retries, which needs "store incomplete executions" switched on); and telling the
  user when Make accepted an add and nothing arrived (the modal cannot tell a stopped scenario from a working one).

## A Sales re-publish keeps the bid basis (Make 4701020 patched live 2026-12-02)

Micah: "if sales re-publishes the quote after ops — like when they make a discount adjustment — the Bid basis field is
getting overwritten." The shared publish scenario "*00 PUBLISH PROPOSAL …" (4701020, every Publish button's hook) creates
a NEW SOW_proposal (object_125) on every publish ([23]) and marks the earlier ones Superseded ([42]); only the
publish-final route fills the basis set ([168] bid package → [169]/[170] bid PDF → [176] → [57]: SYS_bid basis
`field_2960`, basis json `field_2959`, bid snapshot HTML `field_2944`, bid basis PDF `field_2945`). [23] took the sub
`field_2958` and the diff `field_2943` from the payload, which the Sales button (`sales-stepper.js`, stepId
`publish-proposal`) never carries (its PUBLISH_KEYS has no subBid* keys). So the Sales copy — the one the client accepts —
had no basis, and neither did its Acceptance (11.04 / the CO chain read the sub off it). Now: [41] also aggregates each
earlier proposal's basis set (`basisId`, `subId`, `basisJson`, `bidHtml`, `diffHtml`, `pdfId`), and on
`stepId = publish-proposal` [23] copies the set from the NEWEST earlier proposal whose `field_2960` is the SOW's current
basis (`104.field_2942_raw`); the payload's `subBidBasisSubId` / `subBidDiffHtml` still win when present. No match (no
final yet, a K1 basis, the basis changed since the last final) = blank, as before. Every other step is unchanged
(publish-final still refills the set at [57]). A proposal already blanked heals on the next Sales publish (the match skips
the blank copies and finds the final). Acceptances already made from a blank copy do not heal. Not run live yet: first
check = the next Sales publish's [23] input shows `field_2960`.
- **Audit of past publishes (2026-12-03, Aug 1 → Dec 3, read through a temporary on-demand Make scenario, since
  deleted)**: 43 SOWs whose LIVE (Published) proposal has a blank `field_2960` while an earlier version of the same SOW
  had a basis; 12 of those live proposals are accepted. The audit cannot tell a Sales re-publish from an Ops publish
  that carried no sub, so the count is "lost the basis after it was set", not "Sales did it". The list was handed to
  Micah (not in the repo). A blanked live proposal heals on its next Sales publish; nothing heals the accepted ones or
  their acceptances.

## Service call branched to SVS: ClickUp address written as JSON (Make 2176784 patched live 2026-12-03)

Lee: "when we take a service call and branch it in Clickup the address clears out, and then is replaced with something
that looks like this … {"street":"6115 Old Seward Highway",…,"full":"…"}". "Branch Changes in CU -> Update Knack (if
Service Call, created Subcontractor Task)" (2176784): on an SVS service call, [24] writes the SCW task's Project Address
location field (`75d60171-…`) from the CORE_site address (`31.field_1257_raw`); the pin used `.latitude` / `.longitude`
but the text was `{{31.field_1257_raw}}`, the whole object, which Make sends as JSON. Now `{{31.field_1257_raw.full}}`.
Tasks branched before the patch keep the JSON text (the pin is right) until their address is re-saved. The scenario had
43 stored incomplete executions on 2026-12-03, unread.

## Every new project got TWO "small project fee" service lines, one blank (01.01, diagnosed 2026-12-03, fixed live 2026-12-15)

Michael McGandy's screenshot: under "Project Wide Services", one Other Services line "Project management, quality
assurance, & small project mobilization costs" and one with no description, both qty 1, +Mat $356, Fee $405, no SOW.
Both come from "01.01 SOW CREATE | Floorplan Submission -> Knack" (4670142), on the route that CREATES the project (the
project search found none): [194] Create Project → [341] "create Orphan small project fee" → [210] → [340]. [340] is a
near-copy of [341] that maps the description to `field_2019` (DISPLAY_labor description, a formula of `field_2020`,
so Knack ignores the write) and skips Require Sub Bid / the date, so it lands blank. Seen in run
`7889326a…` (2026-12-02, project 68943249774 / SW2199). The scenario was last edited 2026-10-08, so every project made
by a floorplan submission since then (at least) has the pair. Both lines carry no SOW (`field_2154`) by design of the
"orphan" fee; on the project page they show under Project Wide Services, and a SOW that takes both bills the fee twice.
**[340] deleted live 2026-12-15** (ClickUp 1k5my1qmbqf; the fix sat "proposed" until Jon Carter found 12 City of Hickory
projects made 12/14 with the pair). Existing blank copies (Other Services, +Mat 356, `field_2020` blank, no SOW) still
need deleting — not counted.

## Standalone "Not on any SOW" accessory lines on a bid (Darke Metals, diagnosed + fixed 2026-12-03)

ClickUp 1k5my1qmby9 (Jon Carter, urgent; Steffon: 15 "duplicate" electrical box mounts removed by change request,
still on the bid after SVS resubmitted). Darke Metals 66730870365, SOW 2174, survey SR465, bid 521. Read off Make runs
and a temporary read scenario (5083406, inactive). **The link that breaks is the bid line's `field_2404`** (survey item →
SOW line): a bid's accessory line follows its SOW accessory line only through it, and Knack empties it when that SOW line
is deleted. Nothing then moves the bid line: it stays on the bid, $0, Require Sub Bid No, with its own REL_parent
`field_2416`, and the reconcile page shows it as a top-level "Not on any SOW" row (transform.js hides a child-only
accessory only by reading the SOW line, which is gone). Two ways it broke here:
- **Mount swap on the SOW (12/01)**: ops replaced the Detective box mounts (EBM26DFT) with Outdoor Wall Mount Brackets on
  10 cameras and the Observer's box mount with a pendant mount: new accessory lines were added, the old SOW lines deleted →
  11 survey items made with the survey (04.04, 11/23) lost their link. On 3 more cameras (E-012, I-002, I-003) the SOW
  line's PRODUCT was changed in place, so those stay matched with the bid still saying "box mount".
- **Camera model change on the SOW (12/02 20:14 UTC)**: the 4 cameras SVS added on 11/30 (RA-I-007…010, Detective, with
  default box mounts from 05.01; SOW lines made by 06.02 [89] / [93] at first submit) were switched to Informant / Scout.
  02.02 "Product Changes -> Align Accessory Products" (4535181, a mail hook) only flags the old accessory as mismatched
  ([43]) and adds the new default ([57]); it never removes the old one or touches the bid. The old box-mount SOW lines
  were then deleted → 4 more orphans.
- **Why 4 survived the change request**: 07.04 (4674782) [112] creates one BID_revision line per item and has no error
  handler. The 4 RA lines carried `field_2708` = their (by then deleted) SOW line ids and Knack answered "500: Internal
  Server Error"; the run ended "warning", the request reached SVS with 11 of 15 lines, SVS accepted those 11 (07.06 [61]
  took them off the bid), and the 4 stayed. That a dead id causes the 500 is inferred (the 11 lines without
  `field_2708` all landed; the 4 with it all failed).
- **The designed clean-up never ran**: 06.04 "Update matching bid" unlinks every bid line with no `field_2404` (its unlink
  pass) and pushes the new mounts / models to the bid; it did not run for this SOW after 11/23.
- **Fixed the same day ("proceed with all these fixes")** — three parts, NOT run live yet:
  1. **Reconcile page fold** (`bid-review-v2/transform.js foldOrphanAccessories`, `card.js orphanCellHtml` /
     `orphanBarRow`): a `bid-only` row (its line item is on no SOW) whose bid record names a REL_parent (`field_2416`)
     that is a row of this grid, with no labor / rate on any shown bid and Require Sub Bid (`field_2478`) = No, is no
     longer a grid row. It is listed in the parent's bid cell ("Accessory on the bid, not on any SOW · no labor",
     amber, with **Remove from the bid**) and counted in a bar above the grid per bid ("Bid 521 still lists 15
     SCW-provided accessories … **Remove these 15 from Bid 521**"). A priced line, a Require-Sub-Bid-Yes line, a line
     whose parent is not on the grid, an `other-sow` line and a column the basis filter hides stay as before. Folded
     rows are left out of `grid.rows` (they are $0, so no total moves). The button (`bid-review-v2/init.js`) opens
     `SCW.bidOrphans.confirmTakeOff` (amber window: every line named with its device, a line with a sub survey note
     tagged "has a sub note · kept", what happens to each kind, `Keep them | Remove N from Bid 521`), then posts to
     Make 06.09 with the bid (id + name) and the survey item ids and re-reads the grid twice.
     **What "remove" does — the rule (Micah, same day: "the problem with deleting it is 'where did it go?'; the
     problem with detaching it is we'll never figure out where it went; the problem with keeping it is confusion …
     if it has NO sub bid number on it OR the sub bid required is set to NO … we can safely delete it; if it has a
     sub bid number, a note, or anything that tells us it matters? then it should be detached but kept and ideally
     we have a note somewhere explaining what happened")**. A first cut only took the bid link off and left the item
     under its camera on the survey; "this is going to confuse the person looking at the survey — who has a camera,
     with a child accessory, but the accessory isn't on the bid". Now, per survey item with NO SOW line: nothing on it
     (no sub bid $, no survey note `field_2412`, no SCW note `field_2418`, no photo with an image) → the survey item
     is DELETED (it leaves every bid with it); a note or a photo → KEPT: off this bid, REL_parent `field_2416`
     cleared (it no longer reads as the camera's accessory), and a dated SCW note on top of `field_2418` ("[12/03/2026]
     Taken off Bid 521 and detached from I-001 by SCW. The SOW line this <product> matched was deleted or swapped on
     the SOW. It was kept, not deleted, because it carries a note or a photo."); a sub bid $ → the SCW note only (bid
     and parent untouched: taking a priced line off changes the sub's total, which is a change request). Require Sub
     Bid is not part of the test (the two halves of the rule overlap on it; an amount or a note decides). The page
     sees the survey note only, so its "kept" tags can under-count (Make also counts the SCW note and photos).
  2. **Dead SOW links on change requests**: `change-requests.js liveSowItemId` — the submit payload sends `sowItemId`
     only when the fully loaded SOW items grid (view_3921, loaded = Knack's server total) has that line; a dead one is
     sent blank and named on the entry (`sowItemGone`) with a console warning; a partial / missing grid sends it
     unchanged. **Make 07.04 patched live**: each revision-line create ([47] ADD, [111] REVISE, [112] REMOVE) has an
     error handler — retry the same create ([125] / [126] / [127]) → retry WITHOUT `field_2708` ([128] / [129] / [130])
     → Ignore ([131] / [132] / [133]). A line is now lost only when Knack refuses it three times, and still silently
     (the webhook answered at [69] long before; nothing reports it back).
  3. **Deleting a SOW line cleans up its bid lines**: `src/features/bid-orphan-cleanup.js`
     (`SCW.bidOrphans`). The worksheet's card trash (init.js kebab, with the accessory cascade), the accessory chip ×
     and the bulk delete call `afterSowLinesDeleted(viewKey, ids)` BEFORE deleting: it reads each record's Bid Source
     (`field_2630`, served on view_3962 / view_3921 / view_4079 — not on the sales view_3586, so sales deletes send
     nothing) and, 4 s later, posts one batch to `MAKE_BID_ORPHAN_CLEANUP_WEBHOOK`. **Make 06.09** "BID RECONCILIATION
     | Clean up bid lines whose SOW line is gone" (scenario 5083566, built 2026-12-03, folder of 07.04): webhook →
     [2] iterate `surveyItemIds` → [3] get the survey item (error → Ignore) → [7] search DOC_photos (`field_2419` is
     the item, `field_771` not blank, limit 1) → router [8]: route 0 [9] DELETE (no SOW line, no $, no notes, no
     photo), route 1 [10] keep (no SOW line, no $, a note or a photo: `field_2415` minus `packageId` or empty on a
     worksheet delete, `field_2416` empty, SCW note), route 2 [11] note only (no SOW line, a $); each with an Ignore
     handler. Every route requires an empty `field_2404`, so a delete that failed is left alone. The same rule as
     the reconcile button, applied on the worksheet path to EVERY bid line of a deleted SOW line (a device too: an
     unpriced, note-less camera bid line goes with its SOW line). **NOT run live yet** (the first live delete is the
     test). Not covered: 02.02's product change (it never deletes the old accessory — the cleanup runs when someone
     deletes it) and the three in-place product edits (still matched).
  The Darke lines already orphaned are NOT cleaned up: the page shows them under their cameras with the button; the 11
  SVS took off the bid through the change request are off every bid, still under their cameras, and nothing reaches them.
  Tests: `tests/bid-review-v2/test-orphan-accessory-fold.js`, `tests/bid-review-v2/test-cr-dead-sow-link.js`.

## SOW Type "proposal" stopped greenlights (11.01 patched live 2026-12-03)

Micah: "65838996140 didn't greenlight even though the agreement was signed and the payment was received." 11.01 (4709457,
the hourly Xero payment watcher) marks the acceptance paid at [109], reads the proposal [110] and SOW [111], and only
then gates on the SOW's Type: [104] "Base Scope only" (`{{111.field_2952}}`; the not-signed path [118] reads `117.`). SOW
2145's Type read **`proposal`**, which is not one of the field's options (base scope / change order), so the run stopped
there with status success. [109] had already set paid, so every later run skipped the acceptance: the project sat signed,
paid and not greenlit with no error anywhere. SOW 1567 (62939526149) hit the same wall on 2026-11-13 and was pushed
through by three manual replays. The CO runs that stop at [104] (SW1965CO, SW1876CO) are stopped on purpose.
- **Where "proposal" comes from: Knack itself.** The field's stored default in the live schema is `"default": "proposal"`
  (`format.default` of `field_2952`), a value that is not an option any more (the option was most likely renamed to
  "base scope" and the default kept the old text; Builder's default picker lists only the current options, so it does
  not show it). Knack applies it to every SOW created without the field: Make's create request for SW2187 (Create
  Alternative SOW, run 2706…29f3, 2026-11-25) carries no `field_2952`, and Knack's reply for that same request already
  reads `proposal`. No scenario writes it: 01.01 [250], 01.03, Create Alternative SOW [4], the K1 signed scenario
  1034324, 11.03 and 11.04 were read; none maps `field_2952`, and only 11.01 filters on it. The bundle never writes it
  and treats anything but "change order" as base scope.
- **Patch**: [104] and [118] pass `base scope`, `proposal` (both case-insensitive) or a blank Type; "change order" still
  stops. Romo was replayed right after (13:37 UTC, run 346c…e751, not started from the Claude session) and greenlit; 11.04 and 11.06 ran clean.
- **Builder fix (NOT done)**: open SOW_sow header → FLAG_SOW type, choose "base scope" as the default and save, so
  the stored default is a real option again. Existing SOWs reading "proposal" are harmless to 11.01 now; any other
  reader that compares against "base scope" would need the same allowance.

## SVS ↔ SCW ClickUp status sync (rule decided + patched live 2026-12-01)

Lee: "the Install and SVS CU boards are getting out of sync again". The SCW "Install Work" list (48524051) and the SVS
list (901400816107) are kept in step ONLY by two one-way Make scenarios, which did not agree with each other:
**13.01** (1757354, "Status Update in Subcontractor Folder -> Mirror on Master SCW List") copied every SVS status onto
the SCW task named by the SVS task's `SCW Task ID` field; **00.00** (1034321, "Project Status changes in Clickup =
update a shit ton of things") copied only SOME SCW statuses to the task named by `Subcontractor Task ID` (not sales bid
review, site visit requested / scheduled, coc sent, closed-lost). 13.01 also swallowed ClickUp errors (an Ignore
handler on its task read: a ClickUp 500 on 11/19 dropped Candlewood's prepare bid with a "success" run).
- **The rule (Micah)**: SVS is a coarser view of SCW. SCW sales bid review + prepare bid = SVS prepare bid. SCW final
  bid submitted, getting agreement/payment, all the logistics = SVS final bid submitted ("there is an argument for an
  additional 'greenlit - preparing to schedule' SVS status", not built). Every other SVS status = the same name on SCW.
  SCW-only statuses (sow prep, sow sign off, ready for site visit, revise bid, radio silent, equipment only) leave SVS
  alone. An SVS move to prepare bid carries to SCW as prepare bid; only the FIRST bid submission sends SCW to sales bid
  review, through 05.08 (it sets SVS sales bid review, 13.01 copies it, 00.00 then moves SVS on to prepare bid — no
  05.08 change).
- **13.01 now**: [4] read the SVS task (Break, 3 retries / 1 min) → router [13] route 2: [18] read the SCW task (Break)
  → [20] copy the SVS status onto SCW (Break), filtered OUT when the SCW status already corresponds
  (`switch(trim(lower(18.status.status)); "sales bid review"; "prepare bid"; "getting agreement/payment"; "final bid
  submitted"; "all the logistics"; "final bid submitted"; …)` ≠ the SVS status). The old straight copy [5] (route 0) is
  gone; the Knack survey-request update and the "a person moved SVS into sales bid review" comment routes are unchanged.
  The skip is what stops a ping-pong: SCW → sales bid review makes 00.00 set SVS prepare bid, and the copy back must not
  push SCW to prepare bid.
- **00.00 now**: a new route 2 on router [182] — [241] sets the SVS task to the SCW status translated by the rule
  (filter: `Subcontractor Task ID` exists and the status has an SVS equivalent), Break handler [242]. It runs beside the
  old per-status steps ([209], [124], [239], [125], [123], [126], [162], [127]), which write the same values (some also
  dates); route 0 still filters out closed-lost, so the new route is the only one that carries it.
- **Not live-tested** (both patched 2026-12-01 ~20:45 UTC). First moves to watch: an SCW task into sales bid review
  (SVS should go to prepare bid and SCW stay put) and into closed-lost (SVS should follow).
- **"all the logistics" → Greenlit, and SVS gets "greenlit" (2026-12-09)** — Micah: "We need a 'Greenlit' stage on the
  SVS side". The SCW status was RENAMED in ClickUp's UI (ID `sc48524051_TYnaHbAL` kept, so 11.01 [85] / 21.03 [22] /
  21.04 [22], which set it by ID, needed nothing); SVS got `greenlit` between final bid submitted and schedule work
  — on the "Subcontractor Lists" FOLDER's shared statuses (folder 90140392436), so every list in the folder has it.
  Adding it in the list's own settings had briefly moved SVS onto list-only statuses; `list.update`
  `{ override_statuses: false }` put SVS back on the folder set (ClickUp answers 500 to that call but applies it —
  re-read the list's `status_group`: `cat_<folderId>` = folder statuses, `subcat_<listId>` = the list's own). Status
  ids are now `c90140392436_…`; Make writes SVS statuses by NAME, so nothing broke. Rule now: SCW Greenlit = SVS greenlit; getting agreement/payment still = final bid submitted.
  Patched live: 00.00 [241] (the "all the logistics" → final bid submitted entry removed; greenlit falls through),
  13.01 [20] (also skips SCW greenlit + SVS final bid submitted, so a lagging SVS task never pulls a won SCW task
  back), 11.01 [122] (accepts both names), and the Knack 1 writers that typed the name — "CoC, Agreement … is Signed"
  (1034324) [45] / [69] and "PDF Install Agreement Added … (Dec 2024)" (3410085) [194] / [203] — now write GREENLIT.
  The 9 SVS tasks of projects already in the stage were moved to greenlit (all 18 verified). The scan for the old
  name reached 35 ClickUp-using scenarios; a rarely-run one could still type "all the logistics". Never use the API
  to rename a ClickUp status: list.update replaces the set by name (remove + add = a new ID and a history reset), and
  folder statuses cannot be edited through it at all. Cards: SCW Process Improvements 1k5my1qn1e0 (QA, Jon), SVS
  "K2 Requests / Development" 1k5my1qn1e1 (Preston, Aaron).
- **Also seen, not changed**: "Work Order Status Changed" (1614205) writes "REVIEW BID" and *00 PUBLISH PROPOSAL [98]
  writes "gfe submitted" — neither status exists on the SCW list any more; several HTTP steps carry a ClickUp personal
  token in plain text (13.04 [36]/[37], 1968429 [5], 3333329 [92], 3283881 [32]). 00.00 had 74 stored incomplete runs
  and 13.01 14 on 2026-12-01 — unread.

## Bulk photo ASSIGN modal — v2 "+ Add Photos" (LIVE for @getscw.com 2026-10-16, rev 3) — `src/features/worksheet-v2/photo-assign.js`

Gate: `CONFIG.ALLOWED_DOMAINS` (`['getscw.com']` since 2026-10-16) + `ALLOWED_EMAILS` for one-offs (both
empty = everyone). For allowed users v2 REPLACES the v1 uploader (`REPLACE_V1: true`): the worksheet
toolbar's own "+ Add Photos" opens it (`toolbar.js` asks `ns.photoAssign.replacesV1()`), and each card's
"+ Add Photos" opens it with that DEVICE PRESET (`photos.js` → `open(viewKey, { deviceId })`: every photo
added goes to that device — first open required slot, else new — file names are not consulted, the chips
stay editable, the header says where they go); no second button is injected. Subs and every other domain
keep the v1 button + modal (`bulk-upload.js`), untouched — except the **alongside** lists (2026-10-19):
`ALONGSIDE_DOMAINS` (`['securevisionsolutions.com']`) + `ALONGSIDE_EMAILS` get v2 BESIDE v1 — the second amber
"+ Add Photos (v2)" toolbar button, with the v1 button + modal and the card-level "+ Add Photos" untouched
(`isAlongside()`, which wins over the ALLOWED lists for a user on both; `replacesV1()` is false for them and
the modal header reads "(v2)" without "preview"). `REPLACE_V1: false` restores the 2026-10-14
preview (a second amber "+ Add Photos (v2)" button beside v1). Design: Claude Design canvas
"Bulk Photo Assign v2" (rev 2, 2026-10-14 — the first cut's three modes were replaced by ONE screen;
rev 3 the same day from live feedback: slot rows, no batch rule, zoom, nothing clipped).
- **One screen, no modes**: photo tiles on the left (176px CONTAIN-fit thumbnails — the whole photo,
  never a crop — each with a zoom button that opens a LIGHTBOX inside the dialog: ← → walk the queue,
  Esc back), the worksheet's devices in a rail on the right, always on screen. Every photo is AIMED at
  one or more devices; each destination is a CHIP on the tile (device on line 1, what happens there on
  line 2, full slot names, text wraps) that FILLS an open slot (a DOC_photos record with a type and no
  image, from `ns.photos.extractPhotoRecords`, in the strip's own order) or adds a NEW photo (typed from
  the photo-type catalog, or untyped). A tile with two chips is the old "copy" case: one upload, N writes.
- **The rail says what is open**: each device row (label wraps; the product on its own muted line ONLY
  when the label does not already carry it — `labelCarriesProduct`: the install label of a non-camera
  row is "<product, often truncated> <location>", so the whole name or a 12+ character opening run of
  it counts; groups in MDF/IDF name order; "N open slots · M required · K queued") can unfold one row
  per OPEN slot ("Proposed Mounting Location · required"; "← IMG_1.jpg" when another queued photo
  takes it) and a "+ new photo" row. The slot rows are COLLAPSED by default (2026-10-15): the status
  text is the toggle (sticky for the session once a device's slots were worked), a device a selected
  photo is aimed at opens by itself, and "Show open slots under every device" in the rail header
  persists (`scw:pa:show-slots`). Three gestures, same result: the unaimed tile's FINDER (filters the rail — the
  search box mirrors it, a filtered list says "Showing 3 of 30 · show all", and both clear with it —
  Enter = top hit, Tab walks the unaimed), tick tiles + click a DEVICE row (the first open required
  slot nobody else in the batch fills, else new) or a SLOT row (exactly that slot; a slot takes ONE
  photo) or "+ new photo", or drag a tile / the selection onto any of those rows. The chip menu is the
  per-photo override. The batch-rule select and "Assign in order…" are gone (both read as puzzles).
- **Targets** = the worksheet's hardware (`ns.data.readRecords` minus services / assumptions /
  licenses, minus accessories = the rows the worksheet folds under a parent card — `attachedAccessoryIds`
  is a copy of groups.js `collectAttachedAccessoryIds`, INCLUDING its mutual-parent tie-break: live
  install data has cameras and their mounts naming each other as parent, and a plain "has a parent"
  test dropped every camera with a bracket (2026-10-15) — plus anything in the mounting-hardware
  bucket), label = the one the card shows: `displayLabel` else
  `labelAlt` (install rows often carry only `field_2801` — reading only the display label is why the
  first build matched nothing on a deploy page) else prefix + number. `open()` logs one console line
  ("view_4093: 42 records → 30 photo targets (skipped: services 3, accessories 9)") — read it when a
  device is missing from the rail. Candidates carry `prefix` (letters) + `number`.
- **File-name matching** (`matchFile(name, candidates, ctx)` → `{cand, confidence, via}` | null; canvas
  board 2): tokens = letters + zero-stripped digit runs (i10 / I-10 / I_010 / 0010 all read I,10). A
  whole label in the name = `matched` (longest label wins; two devices at the same length = null); a
  bare number that is UNIQUE among the worksheet's labels = `matched` via `number`; a leading "1"
  read as I (1.10 → I-010) or an unknown sibling prefix (E-003 on an I- page) = `guessed` (applied,
  blue chip, counted as confirmed on Send); a shared number, a known prefix with a missing number, or
  two devices named = null (the tile asks); the number after a camera-roll stem
  (`CONFIG.CAMERA_ROLL_STEMS`: IMG, DSC, PXL, DJI…) is never used. "Re-match" re-reads only rows that
  were aimed by name; hand-aimed rows are never touched.
- **Writes — no API key in the browser**: the binary goes to Knack's asset store with the session
  token (`SCW.photoEditPanel.util.uploadImage`, one asset per photo); a FILL is a view-based PUT of
  the asset id onto the slot record through the scene's save view (`photo-edit-panel.js
  SAVE_VIEWS`) plus a best-effort second PUT (`field_2447` Yes + a `field_2865` history line) that
  never fails the fill; a CREATE posts a byte-less manifest to `MAKE_PHOTO_ASSIGN_WEBHOOK` (LIVE
  2026-10-15; contract in `src/config.js`: `uploadKind: 'photo_assign'`, asset, target kind/record,
  photoType, scope = the v1 upload's parent linkField/recordId, uploadId `<row>:<device>` for
  idempotency, and **`links`** — everything else the page knows, `linksFor(viewKey, rec)`: deploy
  pages → deploymentId + projectId from the route + the install item's source SOW line
  (`field_2819`); the ops project page → projectId + the item's SOW headers (`field_2154` → sowIds,
  sowId when it has one); the sales SOW page → sowId from the route (the page IS one SOW; projectId
  '' — Make reads it off the SOW) + the item's SOW headers; the survey page → surveyId + the
  request's project (`field_2346` on any loaded record) + the survey item's MATCHING SOW line(s)
  (`field_2404`)). The rail also carries a pinned **"… photo — not tied to a device"** row
  (`SCOPE_ID`, labelled Deployment / Project / SOW / Survey photo by page): aimable like a device,
  never matched or grouped, its manifest has `target.kind: 'none'` and the links only. Were the hook
  blank the Send would refuse batches needing a create; fills work without Make. Writes run through
  a 3-wide queue. **Send takes the aimed photos only** — unaimed
  ones stay queued (still carrying their finder) and can be aimed and sent afterwards; the worksheet
  refetches after the batch (again 9s later when Make was sent anything).
  `SCW.bulkUpload.prepareFile` (HEIC → JPEG, downscale) is exported for it.
- **Make side (reworked 2026-10-15)**: the user's duplicate of 20.04 ("… (v2 Modal)", the live hook)
  was rebuilt for the manifests — no base64 / filename matching; the v1 branches are gone from that
  copy (the original 20.04 still serves the v1 uploader). Flow: resend guard (search DOC_photos
  `field_2865` contains uploadId → aggregate → the router runs only when no found history TEXT
  contains the uploadId — never the bundle count, which blocked every create on the first import) →
  router on `target.kind` (case-insensitive)
  (install / SOW line / survey item, each fetching its record for the connections; `none` branches on
  `links.page`: SOW page reads the project off the SOW, survey page off the request, project / deploy
  pages take `links.projectId`). Every create: `field_771` = asset.id, `field_2445` = photoType.id,
  required No, complete Yes, a history line carrying the uploadId. The full mapping lives in the
  `MAKE_PHOTO_ASSIGN_WEBHOOK` comment in `src/config.js`; the blueprint itself is not in the repo.
- **Batch controls + rate limiting (2026-10-16, from the first live batch)**: the grid has **Select
  all N** / **Clear selection** (⌘/Ctrl+A outside a text box = select all) and **shift-click** selects
  the range from the last plain-clicked tile (`anchorRow`; nothing already ticked is dropped). The
  rail has **family pills** — All · Cameras / Readers / Cameras & readers (by product name) · Headend &
  networking · Other equipment, with counts, only when the worksheet carries 2+ families — that
  combine with the search (`railHits`, `candidate.family` from `summary.familyOf`, card fallback;
  "show all" clears both). **Sending locks the dialog** (`.scw-pa.is-sending`: toolbar / grid / rail
  grayed and inert, close box off, `beforeunload` warning) and the footer carries a **progress bar**
  (uploads first, then writes, retry notes). **Writes follow the CLAUDE.md rate-limit rule now**: 2 in
  flight, starts 150 ms apart (`runQueue(tasks, limit, gapMs)`), and every upload / fill PUT / stamp
  PUT / manifest POST goes through `withRetry` — 429 / 408 / 5xx / network backed off
  `RETRY_BASE_MS × 2^(n−1)` + jitter up to `RETRY_ATTEMPTS`, permanent 4xx failing at once (a Make
  webhook 429 counts; a CORS-rejected fetch still counts as delivered). The first batch had lost
  writes after the first few fills: 3 concurrent fills × 2 PUTs each with no retry. A row whose writes
  failed keeps its asset, so Send again re-writes it without a second upload; an unexpected throw
  unlocks the dialog and says so instead of leaving it stuck.
- **Reconcile Bids page (2026-10-28)**: its toolbar's "+ Add Photos" (`bid-review-v2/toolbar.js`
  `handleAddPhotos`) opens v2 for the users v2 replaces v1 for (`replacesV1()`), over the page's SOW line
  items (`open('view_3921', { label })` — the last ops surface still opening the v1 bulk-upload modal). No
  worksheet config entry is needed: view_3921 is the Build SOW page's object, so the field map and buckets
  are the worksheet-v2 defaults, the slot reader finds the photo columns on view_3921's own rows, the Make
  route is `sowLineItemID` with the project-page `links` (projectId from the route, the item's SOW
  headers), `resolveScope` lands on the same `view_3482` bulk-upload entry + project route the v1 button
  sent, the save view is the edit-photo form (`SAVE_VIEWS.view_3921 = 'view_3585'` — scene_1155's only
  DOC_photos grid, view_4098, is a delete-only link grid), and the post-send `refetchAndNotify('view_3921')`
  re-renders the hidden grid, which the reconcile data layer already rebuilds from. `open()` takes
  `opts.label` for a host that has no config entry to name it. Every other login keeps v1 (project photo
  context). The MDF/IDF band's "+ Add" tile stays v1 (MDF photos are not a v2 target). Test:
  `tests/bid-review-v2/test-add-photos-v2.js` (real toolbar + modal; the rail, the console line, the links /
  scope / target kind / save view, the v1 fallback for a sub login).
- **Copy an uploaded photo to other slots / line items (2026-10-29)**: on the deploy page (and every
  surface whose single-photo modal is the qa-popover and whose login has v2), a photo that HAS an image
  carries **"Copy to other slots…"** in the modal's viewer bar (`qa-popover.js` `buildPhotoViewerBar`,
  accent-blue `is-copy`, ahead of Replace / Remove; offered only when `photoAssign.copyFromAllowed(viewKey,
  imgUrl)` is '' — the v2 gate + a Knack image URL). The click closes the modal and opens the assign modal
  as `open(viewKey, { existingPhoto: { photoId, imgUrl, type, deviceId: lineItemId, deviceLabel } })`:
  **"Copy Photo"** mode, ONE tile already uploaded — `addExisting` reads the asset id + file name off the
  URL (`assetFromUrl`: both forms, `api.knack.com/…/download/asset/<asset>/<file>` and
  `s3…/assets.knackhq.com/assets/<app>/<asset>/<style>/<file>`), sets `row.assetId` so `uploadRow` reuses
  it (no bytes move, the source photo is untouched), shows the asset's own URL as the thumb (`close()` only
  revokes blob: URLs), is selected on open and never aimed by its file name (that would point it at the
  device it is already on). The user aims it exactly as any tile (device / slot / "+ new photo" rows,
  drag, the chip menu); Send fills slots with the SAME asset id (the fill's history line reads
  "COPIED PHOTO: from <device> (<file>)") and the create manifest carries `copyOf: { photoId, deviceId,
  deviceLabel }` beside the usual `asset` (Make writes `field_771 = asset.id` as for any create). Shared
  assets are the modal's existing idiom (a tile with two chips = one upload, N records). A URL with no
  asset id (a blob: preview right after a Replace) gets no button. Tests:
  `tests/worksheet-v2/test-photo-copy-entry.js` (the bar, the hand-off, the gates) and the copy block in
  `test-photo-assign-v2.js` (URL forms, the preloaded tile, aims, Send without an upload, the manifest).
- **MDF / IDF locations and SOW-scoped page photos as targets (2026-10-30)**: "I want to be able to
  ALSO add photos to one or many MDF/IDFs" and "upload a photo to a project AND connect it to a specific
  SOW (but no specific line items)". Two new rail row families, aimed like any device (click, drag, chip
  menu, a preset via `open(viewKey, { deviceId })`), never matched by a file name, never in the device
  groups or the family filter, filtered by the rail search on their name: **`loc:<mdfId>`** rows under an
  "MDF / IDF locations" group (`locationsFor(viewKey)`: the worksheet records' own locations via `mdfOf`
  plus the rows of the view's `mdfManage.viewKey` / `mdfSourceViewKey` grids — `field_1642` display name,
  else `field_1943` — so a location with no device yet is offered; name order) whose manifest is
  `target.kind: 'mdfIdfID'`, `recordId` = the location record, links as for a page photo; and
  **`sow:<sowId>`** rows under the pinned "not tied to a device" row ("Deployment photo · SOW 1589",
  the SOW name on the sub line; `sowScopesFor(viewKey)`: the worksheet's `sowFilter.collectSowList`
  on the project page, else the page's SOW grid per `SOW_GRIDS` — view_4161 on the deploy pages,
  view_3918 on the reconcile host — `field_2122` / `field_2126`; none on the sales SOW page, which is
  one SOW) whose manifest is the `none` target with `links.sowId` / `sowIds` = the chosen SOW. The
  header counts "N devices · M locations"; `photoList` returns no slots for a virtual id. **Rail layout
  (same day — "it looks like I can now ONLY add things to the MDF/IDFs")**: listed open above the devices,
  a deploy page's first screen of rail was nothing but locations. The location rows are FOLDED under one
  "MDF / IDF locations · N" header line (`renderRail` → `foldHdr` / `foldOpen` / `toggleFold`; Show / Hide
  is sticky for the modal in `_state.folds`, and the fold opens on its own while a selected photo is aimed
  inside it or the rail search matches a location — "1 of 7 match" / "none match"); the SOW rows stay
  plain rows up to three and fold the same way past that ("Deployment photo on one SOW · 4"); the devices
  follow as before. The rail's family pills carry an **"MDF / IDF locations · N" pill** ("make MDF/IDF
  locations a clickable option next to All / Headend & networking"): `familyPillsHtml(cands, locCount)`,
  family `loc` — the rail lists the locations alone, open, no devices, no fold ("Showing 13 MDF / IDF
  locations, no devices · show all"); the search narrows them; "show all" / the pill again returns to the
  folded layout. **Non-image files are refused at the door** (same day — the first live batch queued an IDF
  elevation PDF, Knack's image store answered 400 "Error saving image", and with no upload no manifest ever
  reached Make: "the webhook is not firing"): `isImageFile` (an `image/*` type or an image / HEIC extension),
  else `refusedRow` — a `too-big`-status tile reading "PDF file is not a photo — photos are images (JPG, PNG,
  HEIC…). Drawings and documents go under Site Maps & Other Files.", never selectable, aimable or sent; the
  footer reads "N files can't be sent (see the tile)". DOC_photos holds an IMAGE field, so a PDF can never be
  a photo — a drawing belongs under the page's files. **Make (delivered 2026-10-30 — blueprint "20.04 … (v2 Modal) (locations + SOW)",
  `scratchpad/tools/bp_patch_2004_targets.py` over the user's export + the app schema; import INTO the
  scenario so the hook stays)**: `DOC_photos` has NO field pointing at an MDF/IDF (its `field_1801`
  "Installed Location" is the historical drops object) — the link is the LOCATION's `field_1652` REL_photos
  (object_96 OPS_MDF-IDF). New route 4 on router [303] for `target.kind` mdfIdfID: [351] get the location →
  [352] create the photo on `links.projectId` (else the location's `field_1648` project) + `links.sowId` /
  `links.surveyId` when the page names one → [353] update the location's `field_1652` = `distinct(add(its
  photos; the new id))`. [346] (`none` on the project / deploy / reconcile pages) also connects `field_2341`
  = `links.sowId` when present. The blueprint turns **Sequential processing ON**: [353] is a
  read-modify-write and the modal sends a batch's manifests 150 ms apart, so two parallel runs for the same
  location would drop a link; the cost is that a batch's creates land one after another (the worksheet's
  second refetch 9 s after Send may not show the last ones yet — the poll does). Verify the checkbox after
  the import (Scenario settings → Sequential processing). Test: `tests/worksheet-v2/test-photo-assign-targets.js`
  (the row sources, the folded rail: Show / Hide, the auto-open on an aim and on a search hit, the
  four-SOW fold, aiming at several locations, the manifests, the preset, the per-page
  SOW lists); the device counts in `test-photo-assign-v2.js` / `bid-review-v2/test-add-photos-v2.js`
  exclude the location rows.
- **Not carried over (yet)**: the IndexedDB queue / resume banner; the phone layout (canvas board 5)
  is a future state; per-destination resume after a partial failure (today the whole row re-sends).
  Test: `tests/worksheet-v2/test-photo-assign-v2.js`.

## Photo writes on the Build SOW page go through the edit-photo FORM (2026-10-28) — `photo-edit-panel.js`, `util.js`

Slack #install-operations-tools (Heather Glen Townhomes): every photo upload from the ops Build SOW page
(scene_1085, worksheet view_3962) failed right after the asset upload — `PUT …/pages/scene_1085/views/
view_3584/records/<photo>` → 400 "Invalid request" (bulk fill) / 403 "Unauthorized view access" (the
single-photo modal). Read off the public app schema (`https://us-api.knack.com/v1/applications/<app id>`,
5.8 MB — the JSON Knack holds client-side as `Knack.scenes`): **view_3584 has no field columns (Edit +
Delete links only) and inline editing off** — its Builder description says it exists "ONLY to house the
edit photo link". Knack validates a view-based PUT against the view's editable fields, so it could never
succeed; it was simply never exercised until v2 "+ Add Photos" replaced the v1 (Make webhook) uploader for
@getscw.com on 2026-10-16. The same day's role read-only work (reverted, 83d0e7e) was unrelated. view_3917
("Additional / Unassigned Photos", the page's editable DOC_photos grid) serves only photos with no SOW line
item, so the slots being filled are outside it.
- **Save view now = `view_3585`**, the edit-photo UPDATE FORM on child scene_1159 (image `field_771`, type
  `field_2445`, required `field_2446`, notes `field_114`, the SOW / line-item connections; no record
  rules) — `SAVE_VIEWS.view_3962` in photo-edit-panel.js.
- **`SCW.knackRecordUrl(viewId, recordId)` addresses a view under the scene that OWNS it**
  (`SCW.sceneOfView`, memoized from `Knack.scenes`), the scene on screen only when the schema does not
  list the view. "View-based PUTs are same-scene only" (older comments) was wrong: Knack's page-based API
  resolves the view under its own scene whatever page is showing — a view keyed under the wrong scene
  404s, nothing more. So a form on a child scene is a save view, and qa-popover's hardcoded view_3937
  reaches the deploy scene from any page.
- **`putRecord` drops the fields a FORM save view has no input for** (`SCW.viewWritableFields`: the form's
  inputs minus read-only ones; null for a grid = sent as-is, the deploy page unchanged) — one console line
  per view + field set names them — and REJECTS (status 400, no request) when nothing is left, so a
  200-without-write never reads as saved. On this page the fill's completion stamp (`field_2447` +
  `field_2865`) and Remove photo's flag are dropped until Builder adds them; the QA sidebar's saves fail
  the same honest way (QA is a deploy-page concern).
- **Builder (optional, a minute)**: add FLAG_complete `field_2447` and QA_history `field_2865` as inputs on
  view_3585 ("Edit DOC_photo", scene_1159) — nothing in the bundle changes, the stamp lands from then on.
  The other shape works too: a hidden no-filter DOC_photos grid on scene_1085 with those columns
  inline-editable (the view_3937 pattern), then point `SAVE_VIEWS.view_3962` at it.
- Delete paths are unchanged: `PHOTO_GRID_FALLBACK_VIEWS` / `mdf-notes.js` still DELETE through view_3584
  (it has the Delete link). The schema read is the quickest way to answer "what does Builder say about
  view X": `python3 -I` over the downloaded JSON, `application.scenes[].views[]` (`source.criteria`,
  `options.cell_editor`, `columns[].ignore_edit`, a form's `groups[].columns[].inputs[]`).
- **The single-photo modal on these pages (same day, "make sure the modal can update photos on the
  reconcile page")**: `qa-popover.js` used to assume the deploy grid twice — the Type / Required bar
  rendered only when the save view WAS view_3937 (`buildClassifyBar`), and the QA sidebar's Save always
  wrote to view_3937 (`saveFields`), which cannot hold a SOW-phase photo (403). Both now ask `canWrite(saveView,
  field)`: a FORM answers from the schema (`SCW.viewWritableFields`), a grid keeps the old rule (only
  view_3937 is trusted). So on the Build SOW and reconcile pages (save view = the edit-photo form) the modal
  is the viewer + Type / Required + upload / replace / remove, and QA is never editable: `openForAnchor` makes
  the sidebar read-only where the save view has no input for `field_2859`, and absent when the host served no
  QA columns for the photo (`snapshot.qaServed`, from the `data-qa-served` marker photos.js now stamps on
  cards and chits: `p.qaColumns`; undefined = served). `saveFields` PUTs through the page's mapped save view and
  refuses plainly when it cannot take the QA fields. The reconcile page's row panel embeds the worksheet card
  with view_3921 (`bid-review-v2/init.js`), so every write resolves through `SAVE_VIEWS.view_3921`. Test:
  `tests/worksheet-v2/test-photo-modal-save-view.js` (real util + photo-edit-panel + qa-popover under jsdom).
- Test: `tests/misc/test-photo-save-view.js`.

## Worksheet warning icons explain themselves on hover (2026-11-12) — `worksheet-v2/warnings.js`

"wth is this icon? we need explanations on hover on all these icons" (a purple clipboard in the card's warning
column = "missing model selection"; the hover said only that). Every warning chip now reads its title from
`ns.warnings.explain(type, rec, viewKey)` — what it means and what clears it (`TIPS` per type: title / what / fix;
`EXPLAIN` = the joined sentence; notes show the note text itself, missing model selection names the placeholder
product) — on the card's warning column (`card.js warnCell`, also its `aria-label`), the detail label's red link
icon beside Connected Device, and the reconcile grid's per-cell chips; the MDF/IDF header, grand and reconcile
summary chips use `explainCount(type, n, scope)` ("3 items — Missing photos: a required photo has not been
uploaded yet. Click to highlight them in this group."). **"Missing model selection" moved into the product box
("make it a simple warning icon but put it next to the product name")**: `card.js surveyAddedMark` puts the
standard amber warning triangle at the right end of the product cell (`productCell` / `surveyProductCell` /
`installProductCell`, `.scw-ws-v2-cell--product-warn`), `warnCell` no longer shows that type, and its icon
(`ICONS.surveyAdded`) and chip colours are the plain amber warning everywhere it still appears (group / grand /
reconcile chips). Test: `tests/worksheet-v2/test-warning-tips.js`.

## Worksheet scope strip (live 2026-10-09) — `src/features/worksheet-v2/summary.js`

The worksheet-v2 grand "Summary" panel is now the **scope strip** (`buildScopeStrip`): one tile
per family filling the width, always open, answering "what is on this proposal?". Families are the
**proposal bucket every line already carries** — there is no product family field and no name
rules: cameras / readers (tile titled Cameras, Readers, or Cameras & readers by product name —
proposals never mix them) with full-width split bars (new drops vs existing cable from
`existCabling`, interior vs exterior, plenum, and QA passed on install), headend & networking and
other equipment listing their **products by name with counts** (how NVRs / switches / antennas
read apart), muted services + licenses (licenses never in the total), and a rose "Removed by
change order" tile on install (same `removedByCo` marker as the cards). **Mounts fold into the
camera tile** as a "N mounts" line. Counts are qty-weighted; assumptions are skipped; money is the
view's own (`buildMoneyOpts`: sub bid / Total / Sub Bid, none on install). Each **MDF/IDF header**
carries its COUNTS ONLY, inline after the group name (`l1ScopeLine`: "6 cameras · 6 mounts · 3
headend · 8 other", muted, ellipsizes first; splits + product names on the hover title; a
removed-by-CO count is the one rose chip) — a chip-per-family line with splits and product lists
was "busy as fuck" on install pages (2026-10-09). The per-group summary panel is no longer
rendered. The old product table lives behind the strip's "Products (N)" disclosure (persisted under
the same `grand` open-state key).
- **Attached accessories**: groups.js hides mounts under their parent card, so the tree never
  carries them. render.js stashes the render's filtered record list (`_scopeRecords`) and passes it
  as `opts.records`; the tiles and header lines count from it (`attachedTo`), while the Products
  table keeps the tree's rows as before. A strip built without `records` falls back to the tree.
- **Tile click** highlights that family's cards (`scw-ws-v2-card--scope-hl`, ids ride on the tile)
  and scrolls to the first — the warning-chip gesture; click again to clear.
- **Bar labels never clip**: each segment is at least its own label's width (`min-width:
  max-content`); the fill's width is the share of the pair and shrinks first when both labels need
  the room. A zero side folds into the other segment's text. Product names wrap (hover = full name).
- **Deploy pages** (view_4093 ops / view_4056 sub) get the strip too: `bom-tray.js` hides only the
  old `.scw-ws-v2-summary` / `.scw-ws-v2-grand-summary` panels, the strip is its own element.
- Design: Claude Design canvas "Worksheet Scope Summary". Test: `tests/worksheet-v2/test-scope-strip.js`.

## SOW context bar (live 2026-10-09) — `src/features/worksheet-v2/sow-context.js`

"Which scope of work am I looking at?" is now unavoidable on the worksheets (RCA, 2026-10-06
revision: the ops project page mixed two SOWs' items, so "22 cameras at the MDF" and "none" were both
true, and nothing said "you are on SW1589 — Alternate"). A **sticky bar above the worksheet banner**:
- **Project page (view_3962, `sowContext: { requireChoice: true }`)**: the bar names the SOW the
  worksheet is filtered to — number, name, badge, line-item count, how many items are shared with
  another scope — and carries the **scope tabs** (one per SOW with its count, "(no SOW)", "All ·
  mixed"); click = only that scope, shift/cmd-click = add. Mixed views (several SOWs or All) turn the
  bar AMBER ("counts and totals combine these scopes"). A project with **2+ SOWs and no stored choice
  waits behind a chooser** ("Which scope of work are you working on?") — everything but the bar is
  hidden until a scope is picked; "Show all … (mixed counts)" is the explicit alternative. The choice
  IS the SOW filter's selection (`sow-filter.js` storage, now per scene + view + **page record id**
  from the route, so one project's choice never carries to the next project); "all" is stored as
  the `__all` sentinel so the chooser doesn't return (`[]` = never chose). The old pills strip is hidden
  on these views (`.scw-ws-v2--sowctx`); its code still drives the filtering (`setActive`,
  `collectSowList` exported).
- **SOW page (view_3586, `sowContext: { page: 'sow', detailView: 'view_3827', siblingsView:
  'view_3869' }`)**: the bar names THIS SOW and the project's other scopes with their badges
  ("1 of 2 scopes on this project · also on this project: SW1334 (Original)").
- **Badges** (no Builder field marks an alternate): among the project's non-CO SOWs the LOWEST SW
  number is **Original**, every other one **Alternate**; an identifier ending in CO (or
  `field_2952` = change order where the grid loads it) is **Change order**, never an alternate.
  Numbers are parsed from the connection identifier (`SW-1589`), the SOW name (`field_2126`) or the
  ID (`field_2122`, `60486704913-SW1589`).
- **Identifiers are bare numbers** as Knack shows them ("1628", "1926CO") — `parseSow` reads those,
  `SW-1589` and the deal-prefixed `60486704913-SW1589`; `token()` keeps the bare label users see.
  "(no SOW)" alone is its own mode (`blank`: "No SOW designated · Unassigned"), never "mixed".
- **Change-order items are VIEW-ONLY on the ops project worksheet** (view_3962 `coItemsReadOnly`,
  2026-10-09): `card.js isCoLocked` — a line item whose `field_2154` lists a CO SOW (identifier CO
  suffix, or the SOW grid's Type `field_2952` via `sowContext.isChangeOrderRef`) gets the full lock
  (`lockCardFields` `lockAll`: no whitelist), no bulk-select box, the lock in the trash slot, a
  "CHANGE ORDER · VIEW ONLY" flag and a detail note; the context bar's CO tabs / chooser options
  say "view only" and a single CO scope reads "Viewing … View only". COs are edited on their own
  scene (view_4079 + co-ops-lock). Test: `tests/worksheet-v2/test-co-items-readonly.js`.
- **Change orders are NOT SERVED on the ops project worksheet** (2026-10-13, `sowContext:
  { hideChangeOrders: true }` on view_3962): `sow-filter.js` `collectSowList` drops CO SOWs (CO
  suffix on the identifier / name, or the SOW grid's Type `field_2952`) from the pills / tabs /
  chooser, and `visibleRecords` drops every line item whose SOW connections are ALL change orders
  before the selection filter runs (`filterRecords`, the context bar's counts). An item on a base
  SOW AND a CO stays (base scope) and is still view-only (`coItemsReadOnly`); `collectSowList(vk,
  { includeCo: true })` is the unfiltered list `sowContext.isChangeOrderRef` recognises CO ids
  from. A stored selection naming only a CO is discarded on mount (the chooser returns). The add
  modal's "Which SOW(s)?" list skips COs on such views (`sow-add-item-form.js` `isCoSow`;
  the reconcile host carries `hideChangeOrders: true` in `HOSTS`). COs are drafted / priced /
  signed on their own scene (view_4079). Builder can also filter view_3325 / view_3918 to
  "Type is not change order"; the bundle does not depend on it.
- The scope strip's meta line leads with `describe(viewKey)` ("on 1589 (alternate)" / "across 2
  scopes, mixed"). Sticky offset follows the project header's pinned bar (`#scw-phn-bar`).
- **Bid context on the survey / bid worksheet (view_3505, scene_1140 — 2026-10-16)**: the same bar
  for a survey request's BIDS, via a per-view VOCABULARY in sow-context.js (`VOCAB.sow` / `VOCAB.bid`,
  picked by `sowContext.kind`) — not a second module. view_3505 carries `sowContext: { kind: 'bid',
  requireChoice: true, listView: 'view_3507', idField: 'field_2414', nameField: 'field_2636',
  statusField: 'field_2550', pdfField: 'field_2626' }`. The bar names the bid being worked on (BD-n ·
  friendly name · **Base / Variant** — the SOW rule on the BD number: lowest = Base, the rest Variant,
  what "Create Variant Bid" makes · the BIDs grid's status text as a chip, else **Submitted** when the
  grid shows a bid PDF), bid TABS with the friendly name + count, "(no bid)" (items taken off every
  bid: "Not on any bid · Unassigned"), "All · mixed" (amber), and the chooser "Which bid are you working
  on?" when the request has 2+ bids and nothing is stored. The choice IS the Bid filter's selection
  (`sow-filter.js` filterPills on `field_2415`, stored per scene + view + request id); the pills strip
  hides under the bar as on the SOW pages; `describe()` feeds the scope strip ("on BD-1 (base)"). The
  bar's connection field comes from `sowFilter.filterSpec(viewKey).fieldKey` (SOW `field_2154` by
  default), never from `cfg.fields().sow`. **`filterPills.listAll` + `labelField`** (view_3505): the Bid
  list also takes every row of the name grids (view_3507) that no item connects to yet, so a freshly
  created variant bid has a pill / tab / chooser option with 0 items and a stored choice of it is not
  dropped as stale. New mode `only` (one scope / bid on the page): the bar states it calmly — white, no
  tabs, no chooser — where it used to carry the amber "all" styling. `statusField` reads only when
  view_3507 serves that column (Builder: add Bid status `field_2550` to view_3507 for the chip).
- **A choice that matches no line item is not applied (2026-11-17 — Toyota, "why am I seeing only the
  option for 'no sow' and no option to see items that are on 2136?")**: "(no SOW)" had been picked while a
  cloned SOW still had unassigned lines; once all 383 lines were on SOW 2136 the stored `__blank` emptied the
  worksheet, the bar read "No SOW designated · 0 line items · click a scope tab", and with ONE scope on the
  project it draws no tabs (and the pills strip is hidden under the bar) — no way out. `sow-filter.js`
  `effectiveActive(viewKey, records)` is the stored choice as the page can apply it: `__blank` counts only
  while some record is unassigned, and a SOW no record is on any more is skipped (on a `listAll` view — the
  survey page's bids — an id with no records is kept: it may be a variant with no items yet). `filterRecords`,
  the pill states and `sow-context.js projectInfo` all read it, so the bar and the body cannot disagree (the
  same hole existed for a deleted SOW on a one-scope project: "N line items" over an empty worksheet). It
  erases nothing; `mount()` retires a dead pick from storage only when `recordsComplete(viewKey)` (loaded ≥
  Knack's server total, no native `view_XXXX_filters` / `_search` in the address), so a retired pick cannot
  take the page over the day a line loses its SOW, and a partial load never clears a live one.
- Tests: `tests/worksheet-v2/test-sow-context.js`, `tests/worksheet-v2/test-bid-context.js`.
- **Bid tab CARDS on the survey page (2026-12-11 — "I like this way of presenting the bid choices that's on the
  reconcile page … get rid of / integrate the bids view")**: view_3505's `sowContext` carries `cards: true` (+ the
  BIDs grid's field keys, `pageSlug: 'edit-bid-package'`, `addMenuView: 'view_3571'`), and the bid bar renders as
  the reconcile page's tab strip instead: one card per bid in B-number order (B148 · Base / Variant — `parseRef`
  now reads the deal-prefixed id "61625280134-SR136-B148" — · status chip toned Submitted / Revisions / Draft ·
  friendly name · "For SOW 1388", or amber "No SOW from SCW" when `field_2387` is empty · items + family counts ·
  total · expiration · "SCW asked to extend to …" off `field_3316` / `field_3317`), then "Not on any bid", "All ·
  mixed" (kept on the sub page — Micah) and a dashed last tab **"+ New bid"** that ALWAYS asks how to start (same day — "let's always walk through 'pick a
  bid to copy' or 'start blank'"): a small menu (`openVariantMenu`, fixed-position, Esc / outside click closes) lists
  "Copy a bid" — one sub-variant-bid.js `.scw-svb-bid-btn` per bid, the open one tagged "· open" — then "Start blank",
  the native add-bid link read off view_3571 (`addBidHref`; omitted when the menu is not on the page). Under the open tab: a no-SOW notice ("This bid has no scope of
  work from SCW … ask SCW to send the scope"), status, notes, the PDF link, and `Delete bid` — only where the grid row
  has a delete link, and it asks first (delete-intercept answers Knack's own prompt, so the native trash was one
  click), then clicks that link. **"Preview bid ›" sits ON each
  card** (same day — "preview should probably go ON the tab"): the row's edit-bid-package link; the card is a
  `div role="tab" tabindex="0"` (a link inside a `<button>` is invalid), Enter / Space pick it, and a click on the
  link navigates without switching the tab. "Add Alternative Bid" (view_3571 → scene_1154 form view_3572) made an
  EMPTY bid (friendly name + notes only, connected to the survey and the request's tech group, no items, no SOW) and
  stays hidden as the source of the "Start blank" link — keep it in Builder; copying a bid makes the variant with the
  items ticked (Make webhook). Unchosen = the cards plus "Which bid are you working on?" (the body stays hidden). The bid
  SCW chose as the basis is NEVER shown on this page (Micah). The grid (`.scw-acc-for-view_3507`) and the menu
  (view_3571) are hidden by `html.scw-bidtabs-on` while the cards show — the bar sets it, a scene render with no
  cards clears it; both stay in the DOM as sources (quote-extension, sub-variant-bid, the add-item modal read them).
  `cards: false` restores the compact bar. Why it matters: FMM Towers' B223 was reopened with no SOW (SOW 2076's
  lines never reached the survey) and SVS read it as "the locksets are missing"; the card says so. Test:
  `tests/worksheet-v2/test-bid-tab-cards.js` (test-bid-context.js turns `cards` off to keep testing the bar).

## Reconcile Bids header rework (live 2026-10-09) — `src/features/bid-review-v2/header.js`

The top of the reconcile-bids page (scene_1155, bid-review-v2) reworked per the canvas boards 7–9
("Worksheet Scope Summary"): **one band, one party**. Kill switch `CONFIG.headerRework`
(bid-review-v2/config.js) — off = the old stacked layout, untouched.
- **SOW tabs** (`.scw-bid-review-v2__sowtabs`, container level above the toolbar): ONE SOW at a time —
  the number as Knack shows it + **Original / Alternate / Change order** badge (same rule as the
  worksheet context bar: lowest non-CO SW number = Original; CO suffix or view_3918's `field_2952`
  = Change order; `SCW.worksheetV2.sowContext.classify` when loaded, local fallback otherwise), the
  full SOW name on its own line (✎ on the active tab = inline rename, committed through v1's hidden
  SOW Name input + its `change`), the scope counts ("2 cameras · 1 mount · 1 headend", from
  `SCW.worksheetV2.summary.aggregateScope` over `ns.lastSowItems`, stashed by render.js), the state
  line (✓ reviewed / ● basis chosen / ○ pick a basis bid · N gaps · N change requests queued · N bids
  in) and "N of M scopes reviewed". The synthetic no-SOW grid is the **"Unmatched bid items"** tab.
  Choice persists in `scw:br-v2:sow-tab:<scene>:<project id from the route>`; default = the
  Original. Inactive sections are `display:none`; section fold (the navy header click) is OFF
  under the tabs (init.js reads `data-scw-br-v2-tabs`) and a persisted fold is cleared.
- **Status line** = the old navy SOW header restyled (same element, so the warning chips keep
  their row-scoped click): "Scope summary ▸" (the worksheet scope strip for this SOW, built on
  first open from the grid's groups + SOW items, no money; a tile click highlights that family's
  ROWS, `tr.scw-bid-review-v2__row--scope-hl`) + the aggregate warning chips. Name / meta /
  Collapse all hidden (the tab is the identity; the toolbar has Expand/Collapse).
- **Column cards**: the four head bands (title / totals / details / actions) stay four `<tr>`s —
  CSS reads them as one card per column. Existing elements are MOVED, never rebuilt (same classes +
  `data-action`, so init.js's delegated click still routes to v1's handlers). SCW's card: the diff
  bar's basis `<select>` (`.scw-sbd-baseline`) moves into `.scw-bid-review-v2__basis-slot` (the
  complete picker incl. K1 / Request a K2 bid / Save as basis), then survey costs / margin /
  proposal, then **Next step**: a MIRROR of the diff bar's readiness (`.scw-sbd-ready` → `__ready`,
  "— auto-saved" trimmed) ahead of Preview Proposal. Each sub card: a **radio** that sets the basis
  (bridged: sets the select + dispatches ONE `change`, so sub-bid-diff persists `field_2942` and
  basis-filter repaints exactly as for a dropdown pick), BASIS badge + navy top rule, basis-filter's
  "Show all bids (+N)" pill (untouched), `−$X under the SOW` / `+$X over the SOW` (amber either way;
  signed + worded since 2026-10-22, ClickUp 86bchp573 — it read `$X off the SOW` before) or
  `✓ matches the SOW` (card.js `pkgTotalsCell`), status · PDF · Reopen Bid on one line, the gap count
  (mirror of `.scw-sbd-bargap`, basis card only; click unfolds the diff panel), then "N change
  requests queued for <sub>, not sent yet" over ONE primary — `cr_preview` relabelled **"Review &
  send to <sub>"** (the Preview Change Request modal's Submit is the send; `cr_submit` is hidden)
  or, with nothing queued, `cr_bulk_selected` as "Request changes on selected…" — and a **⋮ menu**
  (Set as basis bid · Open bid PDF · Request changes on selected rows… · Discard the N queued
  requests · Update SOW to match this bid… · Create a new SOW from this bid…). Mirrors re-sync from
  a MutationObserver on the body (the diff bar re-renders its own innerHTML on its own schedule;
  `syncAll` is idempotent and `takeRecords()` swallows its own moves).
- **No basis = every bid column shows** (the radios are the picker; basis-filter `modeFor` returns
  `none` under the rework). K1 still folds the sub-bid side away. Once a basis is chosen only that
  column shows, as before.
- **Documents** stay their own row under the cards (card.js already mounts `bar.docs` there);
  the **Line item / Photos labels** are a thin `tr.scw-bid-review-v2__collabels` row directly above
  the line items (after the docs row) that also names each column; its bid cells carry
  `__pkg-col` + `data-pkg-id` so basis-filter / column-collapse fold them with the column. The two
  rowspan corner cells stay (table-layout: fixed needs them for widths) and read blank.
- The diff bar keeps only its fold handle; the exceptions list + reviewer note are as they were.
- **Change orders are NOT SERVED on the reconcile page** (2026-10-13, `bid-review-v2/config.js`
  `hideChangeOrders: true`): `transform.js` `dropChangeOrders` runs first in `buildState` —
  CO SOW ids come from the CO suffix on any SOW ref and from view_3918's Type column
  (`coIdsFromGrid`) — and removes every SOW line item and bid record whose SOW membership
  (own `field_2154` ∪ the related line item's) is non-empty and all change orders, so they never
  become "Unmatched bid items" or removed rows; `extractSows` / `unionSowsFromItems` skip CO refs
  a kept (mixed) record still names. `ns.transform.isChangeOrderSow(ref)` is the shared test —
  `sow-item-tray.js` ignores CO memberships and leaves CO-only items out of the tray. COs are
  reconciled on their own scene. Test: `tests/bid-review-v2/test-hide-change-orders.js`.
- Test: `tests/bid-review-v2/test-header-rework.js`.

## Reconcile grid: the bid line's designator, and "Update SOW to match bid" waits for Make (2026-10-28)

"On the reconcile bid grid we need to be displaying the label / designator (I-002 etc) on the BID line item
AND flagging any discrepancies between the two. Also — this scenario [06.02] does not appear to be syncing the
label / designators."
- **A designator is prefix + number, computed server-side**: SOW `field_1950` from `field_2240` + `field_1951`,
  survey `field_2365` from `field_2361` + `field_2362` (the worksheets refetch after a prefix / number edit for
  exactly this reason). Nothing writes either label field; 06.02 writes the INPUTS on all eight SOW writers (route 0
  [54] / [3] / [19] / [56] from the page payload, route 1 [78] / [83] / [89] / [103] from the survey item), so the
  SOW label follows the bid's once the run lands. Non-device rows carry a product-based label there ("NVR (MDF)",
  "<recordId> (<mdf>)"), never a designator.
- **Bid cell** (`bid-review-v2/card.js` `buildBidCell`): every bid cell now opens with a **Label** line = the bid
  line's own designator (`transform.js` `designatorOf`: `field_2365` when it is drop-shaped — `DROP_LABEL_RE`,
  "E-001" / "I-038" / "RA-E-200" — else composed from the bid's prefix identifier + 3-digit padded number;
  `cell.designator`, `cell.dropPrefix` / `cell.dropNumber`). `getMismatches.designator` compares `designatorKey`
  (case-, whitespace- and zero-padding-insensitive: "i-1" == "I-001") of the bid vs the SOW item's designator
  (`field_1950`, else `field_2240` + `field_1951` — `sowItemFieldKeys.dropPrefix` / `dropNumber`, columns view_3921
  already serves). **ANY discrepancy flags, a one-sided designator included** (a matched bid line was seeded with
  the SOW's prefix + number, so "none on bid" is a real difference); only with the SOW item loaded. The flagged
  line wears the diff pill, reads "SOW: I-003" beside the value, and hover-links to the row-label cell
  (`data-scw-sow-field="label"`; `init.js hoverField` looks in `__row-label-cell` too). A row with no designator
  on either side has no Label line. Builder: view_3680 must serve `field_2361` + `field_2362` (it does — the
  copy-to-SOW payload has always read them).
- **Why the SOW "did not sync" — the page reloaded before Make finished.** 06.02's Webhook Response module [151]
  is the SECOND module (right after the trigger), so the hook's 200 arrives before a single SOW write, and
  `handleCopyToSow` (`bid-review/init.js`) reloaded the page on that 200 — the pre-sync grid came back on screen
  (and a 06.02 run on a real bid takes tens of seconds). Now: no reload. `startCopyPoll(opts)` keeps the toast
  and re-reads the grid in place every 5 s (`copyPollTick` = v2 `data.refetchAll()`, every source view from the
  server + one rebuild; v1's silent refresh without v2) and watches `copySyncRemaining(sowId, pkgId)` — the rows
  of that SOW's grid whose cell for that bid still has `getMismatches().any`, read off `SCW.bidReviewV2.lastState`
  (render.js stashes every state it renders). After a 15 s grace: two zero reads → "<SOW> now matches <bid>";
  four equal reads → "Sync applied — N lines still differ (see the flagged cells)" (Make is done; what is left is
  not something the sync writes); else the 120 s timeout toast as before. Moving [151] to the end of 06.02 would
  not replace this: Make answers "Accepted" on its own after 40 s anyway.
- **06.02 "(designators)" blueprint** (scratchpad `tools/bp_patch_0602_labels.py`; import INTO the scenario so
  the hook stays): route 0 reads the prefix / number off the bid RECORD (`bidRecord.field_2361_raw` /
  `field_2362_raw`; [168]'s fresh GET for the creates) with the payload keys as the fallback and never writes
  the page's `0` for a blank number (v1 `num()` turns a blank into 0 — [54] / [3] / [19] / [56] used to WRITE it);
  [89] / [103] take `field_2362_raw` (the raw number) instead of the formatted display. An empty mapped value is
  not sent, so a bid line with no designator leaves the SOW's alone.
- Test: `tests/bid-review-v2/test-bid-designator.js` (helpers, the derived designators both sides, every drift
  case, the Label line unflagged / flagged / "none on bid" / "SOW: none", the hover target).

## A basis bid also names its SOW (2026-12-29) — `src/features/bid-review/basis-link.js`

Micah: "When a bid is selected as the basis for a scope of work, we should also create the link between the scope of
work and the bid." Make 05.08 (bid submit) passes the bid's REL_scopes of work (`field_2387`, many-to-many) to 06.02 as
the SOW to sync; a bid with no link skipped the SOW sync and the AE's scope message (J&P bids 582 / 583 — neither is a
basis anywhere, so this alone does not fix them). `SCW.bidBasisLink.link(sowId, pkgId)` runs after the basis PUT lands
in `sub-bid-diff/render.js writeBasis` (picker, Save as basis, auto-pick) and in `bid-review/init.js
stampBasisBidOnAdopt` ("Update SOW to match Bid"): GET the bid fresh through view_3573, APPEND the SOW at the end (05.08
maps the first SOW, so the existing first link stays first), PUT the list; already linked = no write; a refused or
field-less read writes nothing; 429 / 408 / 5xx / network retried ×4; a reply without the SOW counts as not applied;
links run one at a time; K1, request-K2, a cleared basis and non-record ids are skipped; any failure is a toast ("The
basis is saved, but the bid is not linked to this SOW …"). ADD only: switching or clearing a basis leaves old links
(not decided by Micah). The local view_3573 model is patched, so the soft default bid and the sibling-SOW gate read
the new link at once — a bid with no link before now stops showing on the project's other SOWs where it has no line
items. Not done: a backfill (24 SOWs whose basis bid does not link back, 2026-12-29 count). Test:
`tests/bid-review-v2/test-basis-bid-link.js`.

## Reconcile grid: "+ Add to SOW" on unmatched bid items adds to the SOW tab in focus (2026-12-29)

Anaheim bid 583: "+ Add to SOW" on a row of the synthetic "Bid items (no matching SOW)" grid (the "Unmatched bid
items" tab) sent that grid's id `__no_sow__` as the SOW, and Make 06.01 failed "Malformed Record ID" (nothing written).
Micah: "if I'm in reconcile bid and focused on a SOW, add to SOW should just default to that SOW". So no picker:
`bid-review-v2/header.js` remembers the last REAL SOW tab opened (this visit, else localStorage `…:real`; else the
Original = lowest SOW number) as `defaultAddSow()`, and `relabelUnmatchedAdds()` (run with every tab switch / render)
labels each such button "+ Add to SOW 2240" (disabled when the page has no real SOW). `bid-review/init.js`
`handleRowAction` sends that SOW; when the SOW already carries a line with the same product name (a hand-added copy,
as Anaheim's SOW 2235 has), it asks first ("Add another line" | Cancel). Backstops: `actions.js submitAction` refuses
any payload whose `sowId` / `sourceSowId` is the placeholder (toast, no POST), the change-request envelope sends a
blank SOW instead of it, and the "Update SOW to match Bid" basis stamp skips it. Test:
`tests/bid-review-v2/test-unmatched-add-to-sow.js` (the first test to load `bid-review/init.js`: stub
`injectStyles` and `loadRawData` before loading it).

## Reconcile grid: a 2nd bid line on the same SOW item counts in the bid total (2026-11-12)

"Is the sum for the bid on the reconcile bid page skipping the second item? It should not." Bid 413 read
$40,025.00 "✓ matches the SOW" while its bid document totals $40,160.00: two SCW 24 Port PoE Switch bid lines
($135 each) point at the same SOW line item, and `transform.js buildRow` keeps the second as `cell.dupes` (the
stacked "2nd bid item → same SOW item" block) — shown, never summed. Now `ns.transform.cellLaborTotal(cell)`
= the primary's labor + every stacked extra, and it feeds the column total (`subBidTotal`, `deltaVsSow`,
`matchesSow`), the diff panel (`sub-bid-diff/render.js distill`: orphan / matched labor, the headline
reconciliation and the no-sub-bid residual — a doubled line reads as a labor change with the note
"2 bid items on this SOW item") and the basis-bid PDF fragment (`pdf-html.js groupForBid` lists the extra as
"<label> (2nd bid item)"). A stacked record that is ALSO on another bid counts too: it is connected to this
bid, so it is on this bid's document. The cell still shows the primary's numbers with the extras beneath it;
the dupe tags' hovers say they count. The v1 header refresh (`bid-review/render.js refreshHeaderTotals`)
targets the v1 grid DOM, which v2 replaces, and was left as is. Test:
`tests/bid-review-v2/test-stacked-bid-total.js`.

## Reconcile grid: every bid line not on this SOW is a row (live 2026-10-16)

With a basis bid chosen, **every** basis-bid line whose line item (`field_2404`) is not on the SOW
being reviewed renders as a grid row — whether that line item lives on ANOTHER SOW or on none
(`bid-review-v2/transform.js`: both `otherKind` values, `other-sow` and `bid-only`, carry
`needsSow: true` and flow through the same basis-filter husk routing into `groupRows`; before, the
other-sow rows only fed the column totals and the tray, so 13 of Bid 8's priced lines had no row on
SOW 1105 — they were on 1684). Nothing is gated on the bid package's `field_2387`; no "wrong SOW" /
"errant" copy anywhere — the row is the sub's priced line, and the two actions are the remedies.
- **SOW cell** (`card.js` `buildSowCell`, any `needsSow` row): the EMPTY shape (`--empty` +
  `--off-sow` + `--not-on-sow`), the dash, one context line — `Not on this SOW. On 1684.`
  (`otherSowNames` joined) / `Not on any SOW.` — then `Remove from bid | + Add to this SOW`
  (destructive first). Never the other SOW's line details in the blue cut-out. Remove is
  `cell_remove_from_bid` on the SOW's basis column when the row has a cell there (else its first
  bid), carrying that cell's bid record id for v1's `resolveBidTarget`. A husk parked in the
  Removed subgroup (cells only on basis-hidden columns) shows the line, no actions. **Bid cell**: a
  rose `Not on this SOW` badge (`__no-bid-badge--not-on-sow`) on both kinds; its own Revise /
  Re-link / Remove stay. The old `__sow-elsewhere` "on 1684" line is gone.
- **Two add writes** by `row.addMode`: `create` (bid-only) = the existing `row_add_to_sow` CR
  (Make creates the line item and re-points the bid record); `union` (other-sow, button reads
  `+ Add to this SOW (also)`) = `row_add_item_to_sow`, routed by `bid-review-v2/init.js` to
  `SCW.sowItemTray.addToSow(itemId, sowId, btn)` — the tray's union PUT of `field_2154` through
  view_3921 (never replace: the item keeps 1684 and gains 1105), then `data.refetchAll()` and the
  row rebuilds as a matched row. One PUT per click, no queue needed.
- **Diff panel** (`sub-bid-diff`): the orphan tier / tally / PDF stat read `Not on this SOW`; the
  row note says where (`on 1684` / `on no SOW`, now stored on the `field_2941` snapshot so a PDF
  rebuilt from it keeps it; older blobs fall back to `on no SOW`); the `$0 → covered` suppression
  no longer applies to a line scoped on another SOW. Panel rows jump to the new grid rows
  (`jumpAttr 'bid'`, the row's `data-row-id` is the bid record id).
- **Tray** (`sow-item-tray.js`): items on one of the section's bids are grid rows now, so
  `buildGroups` leaves them out (a group emptied by that is dropped); the "on this bid" badges and
  the open-by-default-when-on-bid rule are gone. The tray is only the lines NO bid here prices.
- Accepted consequence: a bid assigned to two SOWs shows each line on both grids — matched on the
  owner, "Not on this SOW" on the other. Test: `tests/bid-review-v2/test-not-on-sow-rows.js`.

## A sales revision on a SOW not ready for survey goes to SOW Prep (Make 07.01 patched live 2026-12-15)

Gil (#install-operations-tools, 12/15): 12 City of Hickory projects sat in SOW Prep, Andrew sent revisions on all of them,
and every deal task jumped to Prepare Bid before anyone had checked them. "**07.01 | REVISIONS | Revision Items from Sales ->
Ops" (4682034, the `jlbup3qu…` hook `sales-change-request/submit.js` posts) set the Install Work task (`field_1199`) to
Prepare Bid on every request. Now [20] reads the SOW's FLAG_ready for survey `field_2723` (off [13], the payload's `sowId`):
Yes → Prepare Bid as before, No → **SOW Prep**. [37] (new, last, Ignore handler [38]) adds the existing `revision` tag in both
cases. The ClickUp comment [19] and the #installation-deals thread post [26] now open "New Revision Request (SOW n)" and say
where the task went and why. The page's auto-revert after a submit clears `field_2725` (released to sales), never `field_2723`,
so the read is not disturbed. Not changed: 07.03 (the Ops response on the reconcile page) still sets Prepare Bid on Reject and
Forward to sub. Not run live yet.

## Confirm Scope of Work: a confirmation is not a revision (2026-12-16) — `sales-change-request/confirm-scope.js`

ClickUp 86bbu9qnu ("we're handling Scope Confirmed projects as revisions"). A **Confirm Scope of Work** button in the sales
change-request bar on Scope of Work Details (Sales Portal → Company Details → Scope of Work Details), just before Submit
Changes. Rules (Micah, same day): the bar only shows once a survey was requested; the button needs a SUBMITTED bid (a bid
package names this SOW, `field_2996` > 0 on view_3827, and a survey request on view_4155 has `field_2955` DATE_first bid
submitted); greyed while the bar holds unsent change requests (confirm OR revise, never both); greyed once the current
version is confirmed ("✓ Scope confirmed <when> by <who>"); amber "Confirm Scope again" when the line items changed since.
**The version** is a fingerprint of the worksheet's line items (`CFG.confirmScope.fpFields`: product, qty, MDF/IDF, labor
description, existing cabling, exterior, drop length, connected to, bucket; never pricing), `v1-<count>-<fnv hash>`.
**Stored on the SOW** (fields created 2026-12-16): `field_3327` DATE_scope confirmed, `field_3328` SYS_scope confirmed by
("Name <email>"), `field_3329` SYS_scope confirmed version. **Builder: add the three as columns of view_3827** (the hidden
SOW details view on that page) so the state survives a reload; until then a per-tab marker written on a successful send
stands in. The click opens a short window (optional note) and POSTs once to `MAKE_CONFIRM_SCOPE_WEBHOOK` → **Make 07.07**
"SOW | Sales confirms Scope of Work -> Prepare Bid (not a revision)" (scenario 5111780, folder of 07.01): get SOW → write
the three fields → answer the page `{ ok, confirmedAt, fingerprint }` → project → deal task → router: route 0 moves the
task to Prepare Bid ONLY when it is in Sales Bid Review; route 1 posts a ClickUp comment (who, when, moved or "status left
as …", "not a revision: nothing goes back to the sub", line-item count, version, note) and a #installation-deals thread
message tagging the deal task's Project Manager (fallback: Micah). No revision record, no revision count, nothing to the sub.
**Live for everyone 2026-12-17** (`confirmScope.previewEmails: []`; staged to Micah + Jon Carter the day before); 07.07 was switched ON
2026-12-16. Re-fill the list to stage a later change. Test: `tests/sow-page/test-confirm-scope.js`.

## Sales change request: the SOW rides with the request (2026-10-21) — `src/features/sales-change-request/`

"When sales puts in a revision request it does not allow us to choose which scope of work the
revision goes on, and even if we enter the revision on the alternate, it comes through as the original
scope of work." The first half is the design: the request is scoped to the SOW PAGE the rep is on
(`state.js` `sowIdFromHash`, `…/scope-of-work-details/<sowId>/` on the sales build page), there is no
picker. The second half is a shared-line-item effect: "Create Alternate SOW" / Share puts ONE line item
on two SOWs (`field_2154` lists both), so a revision record that only points at the line item
(`field_2708` / `field_2644`) renders on BOTH SOW pages and under BOTH SOW tabs of the reconcile
grid — the Original opens first, and that read as "it came through on the original". The envelope has
carried `sowId` + `sowLabel` since 2026-09-15 (7a2b836f), but the per-item JSON a revision line stores
(`field_2696`) did not, so nothing downstream could tell. Now:
- `payload.js` stamps `sowId` + `sowLabel` on EVERY item (so each stored revision line's JSON carries
  the SOW it was raised on) and the combined HTML header reads "For SOW 1980" (plain text already did);
  `ns.sowDisplayLabel` is exported. `render.js`'s bar reads "N pending changes · for SOW 1980" and
  `submit.js`'s confirm names the SOW.
- `state.js` `revisionOnThisSow(rev)`: a submitted revision whose JSON names a DIFFERENT SOW is not
  this page's — `revision-inject.js` (v1 strips) and `render-v2.js` (card strips) skip it; rows with no
  SOW on record (older revisions) show wherever their item renders, as before.
- `sales-revision-column.js` (reconcile page): pending cards, the per-item cell history and the
  per-SOW history strip place a revision by `json.sowId` when it has one (`forSection` /
  `raisedOnSow`), else by its row; the card reads "Raised on SOW 1980" and the history head carries a
  "SOW 1980" chip. Test seams: `SCW.salesRevHistory._setRevisionData` / `injectIntoV2` / `forSection`.
- **Make (jlbup3qu…, the sales CR scenario) is the half the bundle cannot fix**: whatever it writes
  as the SOW of the BID_revision request / line items must come from the payload's `sowId` (envelope,
  and now every `items[].sowId`), never be derived from the line item's `field_2154` — on a shared
  item that connection lists the original first. Verify there if the record itself still says the
  original.
- Tests: `tests/sow-page/test-sales-cr-sow-scope.js`, `tests/bid-review-v2/test-revision-sow-scope.js`.

**The actual leak, found the same day ("the payload came across as 1642" from a rep who was on 1980):
the hash is not the page.** Knack NESTS a page under the page it was opened from, so hopping from SOW A
to SOW B inside the app (the context bar's "also on this project" link, the other-SOWs grid) leaves
`…/scope-of-work-details/<A>/scope-of-work-details/<B>` (seen in the 2026-10 page dumps), and every
first-match read of the hash returned A — the page the rep LEFT. The sales CR filed against A, kept its
draft on A's `field_2707`, and `autoRevertValidation` revoked A's release. Fixed in three ways:
- `state.js` `resolveSowRecordId`: the page's SOW comes from a SOW-bound SINGLE-RECORD view on the scene
  first (`CFG.sowRecordViews` view_3827 / view_3841 / view_3418, then any details / form view whose
  `model.view.source.object` is the SOW object `CFG.sowObject` = object_106 — Knack renders the scene for
  the record at the END of the chain, so those models hold the SOW on screen), and only then the hash,
  taking the DEEPEST `scope-of-work-details/<id>`.
- The same first-match bug in every other reader on these pages: `bulk-upload.js` `getRecordId` and
  `worksheet-v2/toolbar.js`'s upload contexts (photos uploaded on B linked to A), `jotform-embed-sow-
  photos.js`, the three `buildSowBasePath` sales patterns (toolbar / photos / card: greedy through nested
  SOW segments, else every child page — edit photo, add accessory — opened under A and dropped the user
  back on A), and the "second 24-hex token" reads in `survey-request-sow-link.js`,
  `survey-request-cards.js`, `survey-request-form.js`. `photo-assign.js` `routeIdsOf` and
  `sow-add-item-form.js` `currentSowId` already took the last segment.
- Rule going forward: **never take the FIRST match of a page slug in the hash.** Prefer the page's own
  record view; when the hash is all there is, take the deepest occurrence of the slug.

## SOW cascade: a parent's SOW edit never moves its connected devices (2026-10-22)

ClickUp 86bcjbxwp ("URGENT: Removing a switch/NVR from a SOW removes its linked cameras too"). The
SOW cascade in `mirror-connection-sync.js` (`knack-cell-update … -sow` handler; instances view_3610 /
view_3962 / view_3921 / view_4079 / view_4112, `SOW_FIELD` = `field_2154`) used to RE-ALIGN every
connected device (a child whose `field_2197` names the parent) that sat on a SOW the parent no longer
included to the parent's exact new set (7a2b836f, 2026-09-15: "keep its children on the parent's
SOW"). So taking a switch off ONE of two SOWs ([A,B] → [B]) rewrote every camera on A to [B] — the
cameras vanished from SOW A. (A parent cleared to [] already left devices alone.) Now:
- **Connected devices' SOW membership is never written by the cascade.** For each child (found by
  back-pointer AND by the parent's `field_1957` list) with an authoritative SOW read: shares a SOW
  with the parent's new set → untouched; shares none → **disconnected** — its `field_2197` cleared
  and it is dropped from the parent's `field_1957` (two mirrored fields, both written through the
  capped queue, local models patched), so it stays in its SOW's scope wearing the "disconnected"
  warning. An unverifiable child SOW read is left alone. A cleared parent disconnects every
  judgeable child. **Behaviour change on a MOVE** ([A] → [B]): the cameras used to be dragged
  along; now they stay on A, disconnected — the user re-connects them on B's worksheet if that was
  the intent.
- **Accessories are unchanged**: they still mirror the parent's exact set (empty included); the
  accessory-SOW reconcile sweep is unchanged.
- **Recovery** — `bid-review-v2/sow-drop-audit.js`, console only, on a project's Reconcile Bids
  page: `SCW.sowAudit.scan()` lists every "Not on this SOW" row whose line item is a connected
  device (back-pointer or a parent's list), with the parent and whether it is on that SOW;
  `scan({ all: true })` lists every off-SOW line; `SCW.sowAudit.restore()` / `restore(sowId)`
  union-adds them through `SCW.sowItemTray.addToSow` (the item keeps its other SOWs), one write
  every 400 ms. The grid's own "+ Add to this SOW (also)" button is the same write per row. Bid lines
  are the signal: a camera dropped from A still has its bid line on A.
- Tests: `tests/misc/test-sow-cascade-connected-devices.js` (the real module's view_3962 instance:
  removal, clear, add, move), `tests/bid-review-v2/test-sow-drop-audit.js`.

## Accessories follow their parent whatever their bucket (2026-11-18) — `mirror-connection-sync.js`

Lee: "we are still finding orphaned accessories that were not removed with the parent … an orphaned surge
protection kit at IDF-4 … on a Ubiquity antenna parent removed from the SoW" (Cavco). The cascade that carries
a parent's SOW (and MDF/IDF) onto its accessories looked them up ONLY in the scene's accessory grid, and wrote
through it. Read off the schema, all three of those grids are the wrong tool:
- view_3888, the "Mounting Hardware" grid on BUILD SOW (Projects → Project Dashboard → BUILD SOW); view_3927,
  the "Mounting Hardware" grid on RECONCILE BIDS (same menu); view_3887, the "Mounting Brackets" grid on Scope
  of Work Details (Sales Portal → Company Details → Scope of Work Details). Each is **filtered to the Mounting
  Hardware bucket** (a surge kit, a hard drive, a WattBox under a parent are other buckets: never found),
  **loads 25 rows** (`rows_per_page: 25` in the schema, not in change-record-limit.js), and **has no SOW
  column** (`field_2154`) — Knack does not apply a field a grid lacks, so even a found bracket's SOW write
  through it did not land (not confirmed live; the same rule is proven on other grids), and the accessory-SOW
  reconcile sweep, which reads the accessory's SOW off that grid, skips every row.
- When the lookup found nothing, the fallback scraped `td.field_1958` of the row ABOVE the record in the hidden
  native grid (a v1 worksheet-row idiom; on a MODEL_ONLY view the previous sibling is another record) and wrote
  the edited record's SOW / MDF onto THAT record's accessories.
- Now: `findAccessoryIdsFromAccessoryModel` also scans the instance's OWN model (every accessory is a row of
  view_3962 / view_3921 / view_3586, parent pointer `field_2464` included — any bucket, every row);
  `findAccessoryIdsForParent` never falls back to the DOM on a MODEL_ONLY view; `accessoryPutView(id)` writes
  an accessory through the worksheet view when it is a row of it (SOW and MDF/IDF are editable columns there),
  else through the accessory grid; a landed SOW write is mirrored onto the local models
  (`patchLocalAccessorySow`). The bulk SOW edit (`bulk.js propagateToAccessories`) and the card / bulk DELETE
  (init.js kebab, bulk.js) already read the worksheet's own records and were not affected.
- **Not changed**: the sweep still reads the accessory grids, so it stays inert on BUILD SOW / RECONCILE BIDS —
  accessories stranded before this build, or by a server-side removal (Make 06.02's REMOVE skips mounting
  hardware and Require Sub Bid = No lines), are not healed on load. Turning it on (pointing it at the
  worksheet's own rows) writes to every drifted accessory on page load, incl. change-order membership on
  parents that are on a CO — a decision, not made. The chip's **unlink** keeps the line item and its SOW by
  design, so an unlinked accessory still prints on the proposal (view_4140, "Scope Line Items" on proposal
  preview: every line connected to the SOW; a line whose parent is not on the SOW prints as its own row);
  only the trash / the stepper's minus-at-1 deletes it.
- **Make 01.04 (clone between projects) is NOT a cause — it was fixed 2026-11-16** ("01.04 … (full copy)",
  `scratchpad/bp0104/tools/patch.py` over the user's export; never written down here, which is why the
  2026-11-18 investigation first blamed it off the PRE-patch export in uploads — check `scratchpad/bp*/` and
  the upload dates before calling a Make scenario unpatched): every search `limit` 100 → 10000 ([4] [21] [28]
  [36] [45] [51] [53]; a SOW past 100 lines lost the rest), a new route [60] → [61] that sets each cloned
  line's `field_2464` from the SOURCE line's own parent (the forward list `field_2207` was the only relink),
  [33]'s aggregator key (Connected Devices were written empty on every clone), [22] exterior flag from
  `field_1984` (was the hours number `field_1980`), MDF photos [15] / [16], and "found one" filters on [49] /
  [52] / [54] / [40] / [30]. **Proof it is live**: Toyota SOW 2136 was created 2026-11-16 15:01 UTC, five
  minutes after the blueprint was built, with 378 lines in one pass (the old cap was 100), and all 77 cloned
  cameras carry their accessories (93 linked mounting lines). Its other 173 mounting lines (46 Observer sets of
  three, 33 Deputy and 2 Informant box mounts) have no parent because NO camera for them is on the SOW: a
  clone copies every line on the source SOW, so they were most likely already stranded on the source — cameras
  taken off it, mounts left behind. Not confirmed, and not to be chased: **Micah, 2026-11-18: "treat Toyota
  as an outlier."** Do not cite SOW 2136's counts as how common stranded accessories are, do not size a
  cleanup or the sweep decision by it, and do not go looking for its source SOW or its Make run.
- **Make 06.02 "Sync SOW to match Bid" IS a source (read off the 2026-11-19 export; NOT patched)**: it decides
  every SOW line on its own and never asks whether the line's parent is still on the SOW. Both removal steps
  write `field_2154` minus this SOW on ONE record and nothing else: route 0 [34] → [36] → [35] (the page's
  `removals` list) and route 1's sweep [109] → [110] (runs on every call — the reconcile button and the
  sub-submit trigger of docs/sow-bid-sync.md; no page, so no bundle cascade). An accessory outlives its parent
  three ways: (1) Mounting Hardware bucket — [110] skips it; (2) Require Sub Bid = No — [110] skips it (a
  surge kit / hard drive SCW provides); (3) its own survey item is still on the bid (accessories ride bids
  since 06.04 v4) — it is in the truth array, the page sends it as an update, and [54] / [78] / [83] ADD this
  SOW back to it on every sync, so taking it off the SOW by hand does not stick while its bid line is on the
  bid. Narrower: the accessory pass ([154] / [155]) only checks that the parent survey item HAS a SOW line,
  not that the line is on this SOW or the parent on this bid, so [159] / [162] can add a sub-added accessory
  under a parent the same run just removed. Not a cause: [46] / [93] / [162] all set `field_2464`. Unverified:
  [54] writes `add(map(2.bidRecord.field_2154_raw; "id"); 15.id)` — the SOW list as view_3680 served it through
  `field_2404`; if that is ever empty the line is left on THIS SOW only (dropped from an alternate, its
  accessories staying there). Proposed fix, not built or decided: a last route that takes off this SOW every
  line whose `field_2464` parent is not on it.
- Test: blocks 5–7 of `tests/misc/test-sow-cascade-connected-devices.js` (the kit in another bucket, the
  bracket in both grids, the row-above fallback, the MDF follow).

## A Connected Devices save clears the cameras off their old device (2026-12-19) — `mirror-connection-sync.js`

Gil (#install-operations-tools, 12/18), project 6af4cac0…, SOW 67365198388-SW2113: cameras moved from the MDF NVR "IMP64"
to five IDF switches all pointed at their switch, but IMP64's Connected Devices (`field_1957`) still listed 16 of them, so
the cards showed them under both (display = forward list ∪ back-pointers). Data fixed by hand the same day (IMP64's list
emptied). Two gaps in `applyDeterministicRegroup` step 3b, both reproduced:
- **Several cameras from one device in one save**: the old device was synced once per camera, and each call re-added the
  earlier ones (their `field_2197` still named it), so it lost only the LAST. Now each old device is rewritten ONCE with
  every camera it loses (`syncParentForward` takes a list).
- **A camera the old device lists but that points nowhere** (blank `field_2197`, already drifted): the picker offers it
  as free, there is no takeover, and nothing wrote the old device. Now any other record of the view whose forward list
  names a camera chosen in this save counts as an old device (`field_2197` is single: the camera belongs to the device
  being saved), so a save also heals that drift. A re-save of an unchanged selection repairs it too.
Not done: the reconcile sweep (Known Issue #12 step 3) that would heal such lists on load without a save. The
"Connected (2) I-004, I-013" on that page's sub-bid column was not looked at. Test:
`tests/misc/test-cascade-takeover-old-parent.js`.

## Three "it doesn't go anywhere" fixes from #install-operations-tools (2026-10-22)

Thread https://securitycw.slack.com/archives/C02TSSJKKU2/p1792615081468539 (Lee, Gil). Three separate
bugs, one symptom family: a click that should open / scroll to something did nothing or jumped.
- **Deploy page "Change Orders" row jumped onto the worksheet's scope strip** (`deploy-page-nav.js`).
  `moveChangeOrders` moved the bare CO grid into the strip above the worksheet and waited for the
  accordion engine's NEXT render pass to wrap it; meanwhile `collectTargets` listed the strip itself
  (`kind: 'co'`) and the row's click fell through `openDrawer` to `scrollIntoView` on a container
  that is `visibility: hidden; max-height: 0` for 2.5 s (`scw-deploy-prewrap`) — so the viewport landed
  on the next element, the scope strip. The engine wraps only on Knack render events, never on the nav's
  heartbeat: when the CO grid was the last view to render the row stayed broken for the whole visit
  (hence "intermittent", gone after a reload). A second variant: the engine had wrapped the grid first
  and the move ripped the bare grid out, leaving an empty "Change orders" shell (a second row, an empty
  drawer). Now the grid moves WITH its wrapper when it has one, a bare grid is wrapped on the spot
  (`wrapNow` → `SCW.ktlAccordion.refresh()`, whose `enhance()` ends in `enhanceStandalone()`), the
  fallback row only exists while no CO section does, `openDrawer` re-resolves a `kind: 'co'` target at
  click time (`liveTarget` → `findCoAcc`, the strip's wrapper first), and nothing scrolls to an element
  with no box (`hasBox`). Test: `tests/deploy-page/test-co-row-live-target.js`.
- **Scope-strip tiles whose cards sit in a closed group did nothing** (Gil 2026-10-16, "the box for
  Licenses doesn't go anywhere"; Lee's "tab to the right in Build SOW" is the same rightmost tile).
  `highlightScopeFamily` (`worksheet-v2/init.js`) highlighted the cards and `scrollIntoView`'d the
  first — which has no box inside a collapsed L1 (groups default closed above 30 records, `state.js`
  `DEFAULT_OPEN_THRESHOLD`; the synthetic Licenses group is last and never opened) or inside the
  collapsed Removed-by-CO subgroup. It now runs `applyScopeHighlight`, which opens the holding group
  through `ns.summary.revealCard(card)` (the REAL head click, so the state persists, like the
  warning-chip handler always did) and re-queries after the toggle before scrolling. Test: the
  revealCard block in `tests/worksheet-v2/test-scope-strip.js`.
- **Proposal preview said "select the basis bid" over a basis the reconcile page showed** (Lee
  2026-10-22). The stepper (`ops-stepper.js`) gates Publish Final on the SOW RECORD (view_3861:
  `field_2942` / the `field_2941` snapshot); the reconcile page can show a basis the record lacks:
  (1) the **Builder-assigned soft default** (REL_SOW `field_2387` on the bid package) — shown, compared,
  deliberately unsaved (`isDefaulted`) — used to wear the plain BASIS badge and read "✓ Reviewed";
  (2) a basis picked seconds before Preview Proposal whose lone PUT was still landing or got a silent
  429; (3) the stepper read the DOM once and never re-checked. Now: `sub-bid-diff/render.js`
  readiness reads `needs-basis` "Default bid shown — save it as the basis" for a default (never ready),
  `writeBasis` runs through `putWithRetry` (429 / 408 / 5xx / network backed off ×4, `_basisRetry` for
  tests) and a final failure shows "⚠ basis NOT saved (HTTP n)" with a Retry (`basisWriteErr`,
  `basisWriteError()` / `isSavingBasis()` / `isDefaulted()` exported on `ns.render`);
  `bid-review-v2/header.js` renders the default as an amber "Default · not saved" badge, keeps the
  radio label as "Save as basis" (the ⋮ item "Save as basis bid"), says "○ default bid shown · not
  saved as basis" on the tab, and a click on the already-checked radio (no change event) saves it via
  the picker's own Save-as-basis button (`setBasis` default path); `ops-stepper.js` re-reads the SOW
  record once (view-scoped GET, 2.5 s after a BLOCKED render, `scheduleAutoRecheck`) and offers a
  **Re-check** button on the blocked banner — the fresh record outranks the DOM for the basis and the
  snapshot (`freshRecord` / `basisPresent` / `basisLabel`). Tests:
  `tests/bid-review-v2/test-basis-write-retry.js`, the defaulted block in
  `tests/bid-review-v2/test-header-rework.js`, `tests/misc/test-ops-stepper-recheck.js`.

## Reconcile page scroll guard + render diary (2026-10-20)

"The Reconcile Bid page repeatedly jumps to the top" (ILJIN, then Sonaca; paired `'message'` /
`'setTimeout'` console violations every few seconds with no user action). Every source view on
scene_1155 is a HIDDEN Knack grid: when one re-renders after a `model.fetch` (ours, a cascade's, a
truncation repair's, anything Knack-side) Knack's own deferred post-render scroll fires, and a hidden
grid's offset is the top of the page. Two changes and a diagnostic:
- `bid-review-v2/data.js` arms the row-anchored capture-early / restore-late guard
  (`SCW.v2ScrollAnchor.guard`, the one worksheet-v2 arms on its source-view renders) on every
  source-view `knack-view-render` and before every fetch it issues (`refetchAll`, truncation
  repair), anchored on `.scw-bid-review-v2__row[data-row-id]`. A user gesture cancels it, and the
  deliberate jumps (scope tiles, warning chips, diff-panel row jumps) call
  `SCW.v2ScrollAnchor.cancel()` first so the guard never chases them back.
- v1 `bid-review/init.js` `ensureFullPage` is bounded: one push to 1000 rows per view instance, and
  only when the dropdown offers 1000. Unbounded, a dropdown that could not take the value re-triggered
  `change` on every render — a silent fetch → render → scroll loop.
- **Diagnostics**: `localStorage.scwScrollSpy = '1'` + reload. `_scroll-spy.js` is back in the bundle
  (opt-in, zero cost when disarmed: traces every programmatic scroll with a stack and logs no-gesture
  jumps with the active element); data.js logs every source-view render (`view_3680 render — 812
  records, 2.4s since its last render`), render.js every `REBUILD — N section(s) reused, M rebuilt —
  trigger: view_3921 render`, and `[scw-v2-guard]` lines say what the guard saw and did. A view
  re-rendering on its own every few seconds names the loop: a fetch loop in a module bound to its
  render — never KTL, which is gone from the app. `SCW.traceChurn('view_3680')` (util.js) names the
  fetcher directly: it wraps that view's `model.fetch` for 8 s and logs every call WITH its caller
  stack. The 2026-10-20 deep dive below lists every fetcher on the scene.

**Root cause found 2026-10-21 (console capture, build `52c83ad0`, spy armed): the jump is the BROWSER'S
SCROLL CLAMP, not a scroll call.** Twenty "JUMP UP … → 261 (no user gesture)" lines, every one right after a
`[scw-br-v2] REBUILD`, and not one traced `scrollTo` / `scrollBy` / `scrollTop` for them — the spy patches
every scroll API, so nothing scrolled. 261 = (1263 − ~1000): the scene WITHOUT the grid measured 1263px on
first paint, and a 1000px viewport clamps to 261 when the document is that short. `render.js`
`renderSnapshot` made the page that short twice per rebuild: reused sections were moved into a fragment one
by one (`frag.appendChild(ex)` DETACHES them) before the swap, and fresh sections had no
`scw-bid-review-v2__sow--active` class until `header.afterRender` ran last — under the tabs CSS every
section without it is `display:none`. Any layout flush inside either window (the `reopenExpandedRows`
`offsetParent` probe runs right there; the diary's `pageYOffset` read when the spy is on) laid the page out
at ~1260px and Chrome clamped scrollY to it; the grid came back, the scroll did not. The row guard could not
help: the user was reading the header cards, so no grid row was in view ("arm SKIPPED — no visible anchor
row", on every one of them) — and a skipped arm left `_guardUntil` set, so the next renders only logged
"re-arm → window extended" against a guard that never ran. Fixes, all in the same task as the rebuild:
- `render.js`: `SCW.v2ScrollAnchor.floor()` before the DOM is touched (body min-height = the pre-rebuild
  scrollHeight for 1.5 s, released by a gesture — a short intermediate layout can no longer clamp); fresh
  sections get the active class at BUILD time when `header.activeSowId()` knows it; `swapChildren` replaces
  the body's children in one pass with no layout read in between and does nothing when the sections are
  unchanged (a fully reused render leaves the DOM alone); the REBUILD diary moved after the swap and now
  carries `floor NNNNpx` / `off (at top)` and `sections swapped` / `DOM untouched`.
- `_v2-scroll-anchor.js` `guard()`: with no row in view it arms a **pixel hold** ("armed (pixel hold)
  y=6700") — a no-gesture displacement > 120px is put back while the old position is still reachable; the
  same fallback runs when the anchor row is gone or hidden after the rebuild; `mousedown` / `touchstart`
  cancel the guard like wheel / touch / keys (a fold or expand the user clicked is never "corrected"); an arm
  skipped at the top of the page resets the window; `floor()` is exported.
- Test: `tests/bid-review-v2/test-render-scroll-clamp.js` (real render.js + anchor module under jsdom).

## Reconcile page re-render sources — deep dive (2026-10-20, build `1b0019bb`)

**KTL is not on the page.** It was removed from the application entirely; no `_ar` auto-refresh
exists anywhere. A Knack view re-renders only after a `model.fetch()` — Knack's own (per-page / sort /
filter / inline-edit handlers) or a bundle module's — so a repaint "with no user action" always has a
fetch caller in this bundle. The console pair the report showed is one cycle: the long `'message'`
handler in Knack's app file is Knack-side deferred render work for a hidden source grid (plus every
bundle handler bound synchronously to its `knack-view-render`), and the ~70 ms `'setTimeout'` handler
at minified line 1126 is `bid-review-v2/data.js` `notifyDebounced` rebuilding the reconcile grid after
it — the minifier keeps one module per line and the `[scw-br-v2]` strings sit on that line.

Every `model.fetch()`, per-page `change` and synthetic `knack-view-render` reachable on scene_1155
was read. None is unbounded; the sustained "loop" is a long load-time burst on a project whose data has
drifted, and each step re-rendered a hidden grid, which scrolled the page to the top until the
scroll guard above. The sources, and what changed:
- **Knack per-page push** — `change-record-limit.js` (once per view element) and v1 `bid-review/init.js`
  `ensureFullPage` (once per view instance since 688e7d93; every per-page dropdown in this app offers
  1000, so the earlier unbounded version converged too). The first view to render on the scene is the
  one the `.any` prefilter cannot stamp before its fetch — hence the `view_3680_page=1` URL param: one
  extra fetch of view_3680 per scene load.
- **Truncation repair** — `bid-review-v2/data.js` `repairTruncated`: ≤2 refetches per view per page
  lifetime, only while loaded < server total.
- **Calc-field nudge** — `calc-field-nudge.js` on view_3921: up to 2 sweeps per load (40 records, then
  sticky per browser for 30 days). Each sweep used to end in a FULL `model.fetch()` of the hidden grid;
  it now re-reads only the nudged records (view-scoped GETs → `SCW.syncKnackModel`) and notifies the
  consumers (`SCW.worksheetV2.data.notify`, `SCW.bidReviewV2.data.notifyDebounced`) — no native
  re-render. `readbackDelayMs` in its CONFIG.
- **Accessory-SOW reconcile sweep** — `mirror-connection-sync.js` (view_3921 instance, accessories from
  view_3927), 1.5 s after every render of either view: one silent repair PUT per accessory whose
  `field_2154` set differs from its parent's (once per accessory+set per load). Its `cascadeEnd` fired
  `scw-cascade-idle`, and the reconcile data layer answered with `refetchAll()` — SIX hidden grids
  refetched and re-rendered on every load of a drifted project — plus the worksheet data layer's own
  refetch of its views. Now a batch with no loud (user) write dispatches the idle with
  `detail.silent = true`; the sweep patches the accessory's local model copies on success
  (`patchLocalAccessorySow`) and both data layers rebuild from the models instead of refetching.
- **After a save** (user action, unchanged): `scw-ws-v2-record-saved` → `refetchAll()`; a loud cascade →
  `refetchAll()` + the worksheet refetch; `refetchNextStepView` after margin / survey-cost / SOW-name
  saves; the diff panel's snapshot auto-save is a PUT only (signature-guarded, never a fetch).
- **Not on this scene**: worksheet-v2 `poll.js` (view_3921 has no worksheet config entry), the
  ops-review pill, the CO stage strip and the stepper polls — their views are absent here, so their
  ticks fetch nothing.
- **Still open**: view_3927 (the accessories grid) is not in `change-record-limit.js`, so it loads 25
  rows (Builder default); the sweep and `transform.js`'s bracket back-connections see only those.
Tests: `tests/bid-review-v2/test-cascade-idle-silent.js`, `tests/misc/test-calc-nudge-readback.js`.

## Reviewer note on the reconcile page — durable save (2026-10-20) — `src/features/sub-bid-diff/render.js`

"The reviewer note is not reliably saving." The note rides the `field_2941` snapshot blob (written
through view_3918 with the diff + `field_2942`), and it used to persist ONLY on the textarea's blur.
Three ways text was lost, all fixed: (1) a data tick rebuilt the SOW section while the reviewer typed
— `bid-review-v2/render.js` `hasFocusInPanel` did not count the note textarea as mid-edit, the
textarea was replaced with no blur, and everything typed after that went nowhere; it now defers the
rebuild for `data-scw-sbd-note` too. (2) A SOW whose basis is only the Builder-assigned soft default
never wrote a blob (`isDefaulted` — the award must stay a human gesture) while the bar still said
"saves automatically". It now writes a **note-only blob** (`buildBlobWith`: `basisBidId: ''`,
`noteOnly: true`, `defaultBidId`, no fragments, no `field_2942`), so the note lands while the publish
gate and the award gesture stay exactly as they were; it is written only when the note differs from
the persisted one (a load with nothing typed writes nothing, and an older full blob is never downgraded
on its own). Save-as-basis / a pick then builds the full blob and carries the note forward. (3) Another
tab with a stale snapshot wrote its blob, stale note included, over a fresh one. Now:
- every keystroke is kept in `noteByGrid` AND a per-device draft (`localStorage` `scwSbdNoteDraft`,
  14-day TTL; resumed by `currentNote` when nothing is persisted) and persisted after a 1.5 s idle
  (`scheduleNoteSave` → the same guarded `autoSave`); blur still saves at once;
- `writeSnapshotWith` re-reads the record first (view-scoped GET) and, when this tab has no
  in-session note edit, keeps the server's note over the model's stale copy; on success it mirrors the
  blob onto the local model (`patchLocalSnapshot`) and retires the draft / in-session copy, so the
  textarea never reverts to an older note;
- failures back off (2 s … 60 s, six tries; a 400/403/404 stops at once) and show in the status line
  (`noteStatusHtml`, refreshed in place by `refreshNoteStatus` so a focused textarea is never rebuilt)
  instead of the old render → autoSave → 400 ms retry loop;
- `persistedSnapshot` parses the verbatim JSON first and only then entity-decodes or strips tags —
  a `<` typed into a note used to make the old strip-first parser swallow the blob up to the next `>`
  inside `bidHtml`, so a saved note read back as nothing after a reload.
Test: `tests/bid-review-v2/test-reviewer-note-save.js` (drives the real module: idle save, draft,
cross-tab merge, backoff, tolerant parse, defaulted basis).

## Client deployment report (preview, 2026-10-21) — `src/features/deploy-client-report.js`

"Turn the deployment page into a client-facing deliverable, like the survey report: devices, device
info, photos." A **"Deployment Report"** button in the install worksheet's toolbar CTA group on the
ops Manage Deployment page (scene_1311 / view_4093), gated by `CONFIG.ALLOWED_EMAILS`
(micah.shearer, ben.larue and jon.carter @getscw.com while in preview; empty = everyone on the scene; the scene is watched
with a MutationObserver so the button survives every toolbar rebuild). The click opens a new tab
synchronously (pop-up blockers stay quiet), builds the report from the data already on the page,
writes it into the tab and calls `print()` — the user saves as PDF (the document title, which the browser uses as the file name, reads
"Project <number> - <client> - Deployment report"). No Make, no API key, nothing is written to
Knack. Mockup: Claude Design canvas "Client Deployment Report".
- **Data** (`collect`): the worksheet's records (`SCW.worksheetV2.data.readRecords`) grouped with the
  worksheet's OWN `groups.buildGroupTree`, so the pages follow the worksheet — locations alphabetical
  (numeric-aware), within a location proposal-bucket sort order then label; photos from
  `photos.extractPhotoRecords` (every photo with an image, typed or not — decided 2026-10-21; empty
  slots never print); the per-device configuration answers from `SCW.deliverables` (the active
  fields of the item's schema, answers from `field_2932`; a label or key matching
  `CONFIG.CONFIG_EXCLUDE` — password, PIN, credential, token… — never prints); the attached
  accessories from the back-pointer `field_2853`, split by bucket into the card's "Mount" line
  (mounting hardware) and "Accessories" line (anything else attached, e.g. a recorder's hard
  drives; `SHOW_MOUNTS` / `SHOW_ACCESSORIES`) — an attached item is never a card and never counts
  in a tile; the install status `field_2825` is read but NOT printed
  (`STATUS_CHIP: 'none'` — the field is not maintained; the first live run read "NOT STARTED" on
  every installed camera; `'done'` / `'all'` turn the chip back on); a cable line that is ONLY
  "New drop" / "Existing cable" (length,
  interior / exterior, plenum and conduit struck from the client copy, 2026-10-21); the project
  number through `SCW.projectId.resolve` + `banner` / `footer` (house rule: the number prints
  first); the project name off `field_4`; client and address by label off any details view on the
  scene; location names tidied (`cleanLocation`: "HEADEND: : 019 - …" → "HEADEND: 019 - …"); the
  site map images off view_3942 (site-maps-strip rules; a PDF plan is named, not embedded).
- **Pages**: cover (scope tiles counted from the devices that get cards, qty-weighted — the
  aggregate is only asked whether the family reads Cameras or Readers, never both; headend &
  network; other equipment = the Other Equipment bucket, never mounting hardware; MDF / IDF
  locations = the worksheet's location groups with at least one installed device; photos), one page per site map image, one page per location with
  THREE cards to a Letter page (compact head, one-column facts, four contain-fit photos to a row,
  a card never split across pages), the **network map, DRAWN, on ONE page** (`networkLayout`,
  rendered as absolutely placed nodes over one SVG of lines: the recorder is the hub at the top
  left, a trunk runs down from it, one branch per switch in location order with that switch's
  devices in a cluster box of chips beside it, the hub's own cameras as a "Direct connections"
  row, a shaded band per location, cameras with no connection in an amber band at the end; a
  drawing taller than the page is scaled down to fit, to 55 %). The tree comes from `buildNetwork`
  (a child's own Connected To `field_2821` wins, a parent's Connected Devices `field_2820` adopts
  only a child that names no parent — the worksheet's authoritative union). `IMPLY_UPLINKS`: when
  the deployment has exactly ONE recorder (`isRecorder`: the PRODUCT name reads NVR / DVR /
  recorder / network video — never the label, which carries the location: "… 019 - Server Room"
  once made a switch the hub) and a switch records no uplink, the switch hangs off the recorder by a DASHED line and the
  legend says the uplink is not recorded on the device — the first live run (one NVR recording
  nothing, six switches recording no uplink) otherwise drew six unrelated switches and no
  recorder. Then the items removed by change order (`field_2967`, "CO 1781" from the identifier)
  and the device index.
- **Never printed**: SCW notes, labor descriptions, pricing, sub names, QA notes, edit history,
  services, assumptions, licenses, mounts as rows of their own.
- **Photo weight (first live run 2026-10-21: 71 photos, an 18 MB PDF)**: the browser can redraw a
  photo smaller only when the image host allows cross-origin reads, and Knack's asset hosts did
  not. `resolvePhoto` now tries BOTH addresses of an asset (`hostForms`: the api.knack.com
  download endpoint, then the S3 path) with `crossOrigin`; a success is redrawn to
  `PHOTO_MAX_DIM` (800 px JPEG) and embedded as data; when neither loads the photo prints from
  Knack's thumbnail derivative (`PHOTO_FALLBACK_STYLE` `thumb_14`, the app's 300 px style, via
  `SCW.knackImgThumb`, with the full-size file as the `<img>` onerror fallback), and only when
  there is no derivative at full size. Photos are `object-fit: contain` (the whole photo, and no
  re-rasterised crop in the PDF). The report tab's bar and `report.photoStats` say how many went
  each way — read that line when a PDF comes out big. `PHOTO_MAX_DIM: 0` embeds the URLs untouched.
- **Not built (v2 of the 2026-10-21 estimate)**: a Make path — POST the same HTML, render the PDF,
  store it as a DOC_files record so it lists under Files, email it to the client. A larger Knack
  thumbnail style on the DOC_photos image field would lift the no-CORS print quality above 300 px.
- Test: `tests/deploy-page/test-client-report.js` (real worksheet-v2 config / card / groups / summary
  modules under the report; the gate, the re-mount, the order, the facts, the network tree, the
  print tab).

## Margin-low recovery on the reconcile page — `src/features/bid-review/margin.js` (2026-10-16)

The "Margin is low" block under a SOW's Next step (v1 `buildSowStatusBar`, mounted in the v2
header; the same block on the ops SOW list via `ops-review-pill.js`) offers "Add Project
Management & Mobilization line item" and "Increase project margin to X%". Three things changed:
- **The number lives once** — `SCW.bidReview.margin.target(subBidTotal, surveyCosts, opts)`.
  House model (calc-install-fee-adjustment.js): project margin `field_2158` is a GROSS margin,
  install fee = sub bid / (1 − m), and the margin on labor Knack shows (`field_2749`) is what is
  left after survey costs: `m − (C/S)(1 − m)`; the target that lands at `marginRecoveryTarget`
  (12%) is `(t + C/S)/(1 + C/S)`. When view_3918's row also carries the current project margin
  the row's own numbers pick the model (gross vs plain markup `fee = S(1 + m)`) before inverting;
  a row fitting neither logs the four numbers once (read `field_2749`'s formula in Builder). The
  written decimal is the labelled percent; the button tooltip spells out the inputs.
- **The write is a verified view-based PUT** (`margin.save`) through the hidden update form
  `marginWriteView` (view_3923): to the SOW the button names when that form edits SOW records,
  else to the record the form is bound to ("Update Installation Project" → the page's project —
  the toast says so). A 200 whose record does not echo the value reads as "field not editable on
  the view". No form submit, no page reload (the old flow's jQuery value/change never reached the
  form's model, so its watchdog reloaded an unchanged page). The pre-2026-10-16 form-submit flow
  stays as the fallback when the PUT cannot reach the record (4xx / no record).
- **Live refresh**: v2's SOW section signature now includes `nextStepRowSignature(sowId)` (the
  view_3918 row's text), so the refetch every save already fires (survey costs, margin, PM line)
  rebuilds that SOW's header — margin, warning, button targets — instead of reusing the stale one.
- Test: `tests/bid-review-v2/test-margin-recovery.js`.

## Alternative SOWs: Share vs Consolidate (view_3869) — `src/features/import-unique-items-btn.js`

On the SOW page, view_3869 lists the project's OTHER SOWs. Per row: "Add (N) unique items"
(N = that SOW's line items not on the current SOW, from the hidden all-items grid view_3913;
`field_2154` is the multi-connection to SOW headers), or "Delete SW-x" when N = 0. Above the
grid: "Add (N) unique items from other SOWs" and "Consolidate K SOWs into this one". Every modal
makes the user pick an intent and spells out what it leaves behind (this replaced a buried
"also delete" checkbox that users read as a move, 2026-10-08):
- **Share** (default): link the selected items onto this SOW. The source SOW KEEPS them — one line
  item on both SOWs, so edits, margin and pricing changes apply to both (the same idiom as the
  bid-review tray's "+ Add to this SOW" and Create Alternate SOW's link mode).
- **Consolidate**: link EVERY unique item, then DELETE the source SOW(s); Knack drops a deleted
  record's connections, so the items end up on this SOW only. Offered ONLY when NO survey has been
  requested anywhere on the project (`surveyBlockers`: this SOW's `field_2706`, its project-wide
  count `field_2728` on view_3827, any row in the SURVEY_requests grid view_4155, each source SOW's
  `field_2706`) — surveyed scope has bids attached — otherwise the tile / bar button / 0-unique
  "Delete" button read unavailable naming the blocker. The checklist locks to everything (a partial
  consolidate orphans the unticked items). Bulk consolidate takes every other SOW on the project,
  including ones with nothing unique; change-order SOWs (`field_2952`) are never included —
  Builder must expose `field_2952` on view_3869 (or filter COs out of it) for that guard to see them.
- Both fire `MAKE_IMPORT_UNIQUE_ITEMS_WEBHOOK` with `mode: 'share' | 'consolidate'` (contract in
  `src/config.js`); Make links `uniqueItemIds` and deletes `deleteSourceIds`. Whether the scenario
  acts on `deleteSourceIds` has to be verified in Make — the client never deletes anything itself.
- Test: `tests/sow-page/test-share-consolidate.js`.

## Create Alternate SOW window (2026-11-03) — `src/features/create-sow-option-btn.js`

"It is not obvious enough that we're creating an alternate SOW with SHARED options" + "swapping all the readers
to a different type of reader — that's a LOT of clicks". Design: Claude Design canvas "Create Alternate SOW
redesign". The window (button on view_3869's header, rows from view_3586's parent lines) now:
- **Says shared three ways**: a band on open (SOW → the same line items → new alternate, "Everything starts
  shared … change a shared item on either SOW and it changes on both"), folding to a one-line legend once
  anything is copied; three counters (Shared with SOW n / Copies, alternate only / Left off); a chip on EVERY
  row (Shared / Copy / Left off — "silence means shared" was what nobody read); a copy row reads "SOW n
  keeps: <model>"; the button reads "Create alternate · N shared · M copies". Filter pills (All / Shared /
  Copies / Left off) hide the other rows and empty locations.
- **Swaps a model in one move**: "Swap a model on the alternate" lists each model the rows carry, most-used
  first (6, then "Show N more models"), options = the bucket's other products (`productsForBucket`). One pick
  sets every row with that model; "Pick locations…" limits it to ticked MDF/IDFs (same group ids as the list);
  "Keep current model" undoes it. The item rows stay the ONE source of truth (`applyModel` only sets their
  selects; `paintModel` reads them back — rows set by hand show "Set per row below"). An amber note counts the
  copied lines whose attached hardware (`field_2464` back-pointers) the catalog says does not fit the new model
  (`SCW.catalog.fits === false`; `null` says nothing).
- **Some of a model, not all (same day — "change 100 of these 188 readers")**: the swap's Where is "All N
  lines" or "Pick locations or lines…" (`pickerHtml`). Pick opens EMPTY (nothing is a copy until ticked) with a
  tick per MDF/IDF (all its lines; tri-state) that unfolds to a tick per line, Tick all / Untick all,
  shift-click across open locations, and "100 of 188 lines picked". (A typed label range "AC-001 to AC-100" was
  built and REMOVED the same day — "this lines idea is bad. Don't do that." Do not bring it back.) The rows stay the truth: the picker mirrors
  them (a row set by hand to the same model shows ticked, and puts an "All" swap into Pick); only two different
  new models read "Set per row below". **"Which lines" is on screen BEFORE a model is chosen** (same day — "I don't
  know I'm going to get this functionality until I select a different model"; three redesigns were mocked and
  rejected in favour of this first window): every model with 2+ lines shows "Which lines: All N lines / Pick
  locations or lines…" at rest; a pick made with no model yet only ticks lines ("Now choose the new model for these
  N lines") — `applyModel(mrow, force)` touches the rows only once a model is chosen, or on an explicit keep (the
  select back on Keep, the Keep button), so a row set by hand below survives; Keep current model shows only once a
  swap exists.
- **Three steps (same day, the user's own outline)**: 1 **What goes on the alternate** (the item list with its carry
  ticks; the model column hidden), 2 **New models** ("Which of these get a new model?": the swap panel rebuilt from
  the CARRIED lines only — `rebuildSwap`, `rowsOfModel` skips left-off rows — plus the list without left-off rows;
  Shared / Copy is shown on each line as information, never asked), 3 **Review and create** (`reviewHtml`: one
  sentence, then Shared / Copies / Left off by model with line and location counts, the mounting-hardware note;
  read-only). A numbered step strip under the title (click to move); footer `Cancel | Next: new models`, `Back |
  Next: review`, `Back | Create alternate · N shared · M copies`. The band and the three counters stay on every
  step. Nothing is sent before step 3's Create.
- **Rows with no label (same day — eight services read "(unlabelled)" under No MDF / IDF)**: `field_1950` is a
  device designator, so services and licenses have none. `rowName`: the label, else the product, else the service
  description (`field_2020`, tags stripped, cut at 90 characters), else the bucket. A service with NO MDF/IDF goes
  under "Project Wide Services" (one WITH an MDF/IDF stays in it, as on the worksheet — fixed 2026-11-17, it used to
  leave its MDF/IDF) and every license under "Licenses" whatever MDF/IDF it carries (`kindOf`: bucket id, else the
  bucket name), after the MDF/IDFs and "No MDF / IDF"; a SERVICE / LICENSE tag sits before the name (an unlabelled other row shows
  its bucket). A bucket NAMED Assumptions is left out like the assumptions id. A line with no product has no model
  dropdown ("No product" — a select would preselect the bucket's first product) and the review lists it as
  "Services with no product". Test: `tests/sow-page/test-alternate-sow-labels.js`.
- Payload unchanged (`linkIds` / `sowLineItemIds` = shared rows, `cloneItems` = changed rows). ⚠ Whether Make
  handles `cloneItems` (and copies a cloned device's accessories) is unverified — the module's header says a
  model-changed row is otherwise simply absent from the new SOW, which a bulk swap turns from 1 row into
  hundreds. Check the duplicate-SOW scenario before relying on swaps. Test seam `SCW.createAltSow.open(btn)`;
  test: `tests/sow-page/test-alternate-sow-modal.js`.

## Deleting a SOW asks first (2026-11-17) — `src/features/sow-delete-confirm.js`

ClickUp 86bd3yf2p (Jon Carter: "it's too easy to delete a scope of work unintentionally … if the page jumps and someone
clicks on delete erroneously, the SOW is done for"). **Why there was no prompt: `delete-intercept.js` patches
`window.confirm` and answers Knack's own "Are you sure you want to delete this?" for the user on EVERY view** (line-item
deletes are one click by design), so every native Knack delete link in the app is one click — including the SOW list's
Delete on view_3325, the "Scopes of Work" grid on BUILD SOW (Projects → Project Dashboard → BUILD SOW): the card button
`sow-grid-cards.js` builds (it proxies the row's `a.kn-link-delete`) and the trashcan in that grid's Table view.
- The module stops a click on `a.kn-link-delete` inside a configured grid at capture, before Knack's delegated handler,
  and opens a red-topped window: the SOW (number off `field_2122`, name, project total), what the page knows is attached
  (survey requested `field_2706`, bids `field_2737`, published proposals from view_3885 by `field_2666`, released to
  sales, line items from view_3962 by `field_2154` and how many are on no other SOW — "will be left with no SOW": Knack
  drops a deleted record's connections, it does not delete the line items), "cannot be undone", `Keep it | Yes, delete
  SOW n`.
- Against the slip itself: the delete button is disabled for `armMs` (700 ms) after the window opens and a click outside
  is ignored for the same time (the second half of a double-click hits nothing); focus starts on Keep it; Esc and a
  click outside keep. A SOW with a survey, bids or a published proposal also needs "I understand what is attached …"
  ticked.
- Confirm re-finds the row's CURRENT link (the grid may have re-rendered), sets a one-shot pass (`_pass`, 1.5 s) and
  clicks it; Knack deletes as before (delete-intercept still answers Knack's prompt, so there is one question, not two).
  A row gone meanwhile deletes nothing and says so. The module never deletes anything itself.
- `CONFIG.views`: view_3325, and view_3918 (the same grid on RECONCILE BIDS, a hidden data source there). Add a grid by
  adding an entry (`proposalsView` / `itemsView` optional; a view not on the page adds no line).
- **Not covered, same one-click behaviour**: every other native delete link — e.g. the Delete column of "Published
  Proposals" (view_3885, BUILD SOW). The 0-unique "Delete SW-x" on the sales SOW page's other-SOWs grid (view_3869) has
  its own window (`import-unique-items-btn.js`).
- Test: `tests/misc/test-sow-delete-confirm.js`.
- **Pending survey requests (2026-12-08)**: the window also reads the PENDING survey requests whose REL_scope of work
  (`field_2329`) is this SOW, off view_4141, the "SOW_OPS_site survey requests" grid on proposal preview (Projects → Project
  Dashboard → BUILD SOW → Preview Proposal), by that page's address
  (`/v1/scenes/scene_1096/views/view_4141/records?…&proposal_id=<sowId>`, the cross-page read proven on view_4166). A request
  found is named (date, who), and a "Move it to" list offers the project's other SOWs off the grid's own rows (change orders
  left out; "Leave it unlinked" last). The button then reads "Move the request & delete SOW n": each request gets a PUT of
  `field_2329` = [target] through view_4141 (inline-editable there; 0 / 408 / 429 / 5xx retried), counted only when the reply
  names the target, and the SOW is deleted only after every move landed; a failed move deletes nothing and says why. A
  request makes the "I understand" tick required. The delete stays off while the read is out (8 s cap); a failed read
  warns and does not block. NOT verified live (the read and the PUT under a Projects login). A request moved to a SOW
  already marked ready will not be offered by Mark Ready there: send it the way the LATC repair did. Test:
  `tests/misc/test-sow-delete-pending-request.js`.

## Config field form explains itself (2026-12-10) — `src/features/config-field-form-help.js`

"my little form builder for config fields desperately needs instructions". view_4017, the "Add INSTALL_config field" form on
Manage Config Fields (scene_1343): a "How this form works" panel above the form, a hint under every input (what the
deliverables worksheet / customer questionnaire actually do with that column) and live checks — the key a blank SYS_key will
get, a malformed key, the parsed choices as chips (ONE PER LINE; a single line with commas is called out), choices on a
non-select type, a select with none, a default that is not a choice / not Yes-No / not a number. On Single / Multi Select the choices box carries the instructions as grayed placeholder text (gone as soon as anything is typed; none for other types); "Select..." with nothing picked dims nothing. Facts the hints state:
INPUT_required is an asterisk only (nothing enforces it); FLAG_show to subcontractor (`field_2989`) and FLAG_include in qa
checklist (`field_3276`) are read by nothing; the tooltip (`field_2938`) shows only in the customer questionnaire's field
guide. Same day: the INPUT_type option "Checkbox" was silently dropped by both readers (no INPUT_TYPES entry) and now maps to
yes/no. The inline-edit grid view_4018 below the form gets no hints. Test: `tests/misc/test-config-field-form-help.js`.

## Client portal + System Setup Questionnaire fixes (2026-12-11, Romo) — `customer-questionnaire*.js`, `client-questionnaire-list.js`

Tim Lazanich (Romo) on the client portal and the questionnaire page (scene_1347, "INSTALL_system setup questionnairre
Details", now under Client Portal → client-login). Diagnosed by another session from the schema and pasted HTML, not
seen rendered:
- **Photo rail capped** (`customer-questionnaire.js photoStripHtml`): 3 thumbnails + a "+N more" tile; the strip carries
  every URL (`data-all`) and the lightbox pages through all of them (‹ ›, arrow keys, "4 / 18"). Door cards with 13–18
  photos were ~2,000px tall. Seams `SCW.customerQ._photoStripHtml / _openLightbox / _stripUrls`.
- **Lock banner never claims a sign-off that is not there** (`customer-questionnaire-scene.js lockMessage`): "Client
  sign-off received [on <date>] — with SCW for review" only when view_4047 shows a signature (`field_1776`), signer
  (`field_1781`) or date (`field_1782`); else PM / tech support pending → "Submitted — with SCW for review", COMPLETE →
  "Completed", each + "Contact your SCW representative…". Romo's record (object_99 6b1170da…) was advanced to PENDING TECH
  SUPPORT SIGNOFF with none of them.
- **view_4047 hidden when all three are empty** (`hideEmptySignoff`); **keyword-only descriptions hidden** ("_oln" on
  view_4024; any "_xxx" description on the scene).
- **Customer back link** → `#client-login` "Back to Client Portal" (`fixBackLink`, non-@getscw.com only; left alone when it
  already says so).
- **Portal lists view_4145 / view_4146** (`client-questionnaire-list.js`): an empty grid renders "Nothing needs your
  attention right now" (native grid + "_oln=Quote" description hidden). When a `field_1772` STATUS cell is served the rows
  split into "Needs your input" (unchanged cards) and "Submitted" (badge "Submitted · with SCW for review" / "Complete",
  "View your answers" → the details page). **Builder, to turn the split on**: remove the "STATUS is PENDING CUSTOMER
  SIGNOFF" filter on both views and add `field_1772` as a column. Without the column the cards are as before.
- **Open (Builder)**: scene_1347's chain now ends at scene_989's login (view_2928, Customer only), and staff / sub grids
  link into it (view_4015 deploy, view_4053 sub deployment dashboard, view_4170 Project Questionnaire). Staff and subs are
  likely locked out of the page. scene_1347 also has no per-record restriction (a customer with another record's id opens it).
- Test: `tests/client-portal/test-questionnaire-portal.js`.

## Scene veil (load gating) — `src/features/scene-veil.js`

Heavy ops scenes are hidden behind a spinner until Knack's render stream goes quiet (600ms)
AND the page's transform markers exist (scene_1085: worksheet-v2 panel on view_3962 past its
"Waiting…" placeholder, `#scw-pid-hero`, the view_3901 header card, an accordion shell;
scene_1155: bid-review-v2 panel + hero). Caps: 6s from first render, 3s after the scene's own
render event, 10s event-independent watchdog that force-reveals and logs the missing markers.
Add a scene by adding a `SCENES` entry — pick markers that exist on EVERY record of that
scene or the page waits for the cap. scene_1116 keeps its original veil in `scene-tweaks.js`.
`change-record-limit.js` forces its listed grids to the full record set: set the per-page dropdown
to 1000 when the grid has one; otherwise (view_4031, the customer questionnaire grid) PAGE THROUGH —
GET pages 2..N at Knack's own page size on the grid's own request address (`model.url()`, which
carries the parent-record crumb), `data.add` the records, re-fire `knack-view-render` so the model
consumers rebuild. Every bigger-page lever is proven dead on a dropdown-less grid (2026-10-05..07):
`model.view.rows_per_page` + `model.fetch()`, an `$.ajaxPrefilter` (Knack's requests bypass the
page's jQuery), and `view_XXXX_per_page=1000` in the page address all came back 100 of 142 — with
the dropdown disabled in Builder, Knack serves its configured page size. Once per view instance.
Tests: `tests/scene-veil/`.

## Project Number badge (HubSpot deal id) — `src/features/project-id-badge.js`

The "Project Number" is the project's HubSpot deal id (`field_1622`). It is what a tech
quotes to SCW tech support, so it renders FIRST on every sub-facing scene (scene_1353 /
scene_1374 / scene_1140) and the ops scenes, and at the top of every bundle-built document.
`SCW.projectId.resolve(sceneId)` reads `field_1622` off any loaded record or rendered detail,
else derives it from the SOW / survey identifier prefix (`60486704913-SW1163`,
`62610818596-SR168` — flagged `derived`), else renders "not on this record" (never blank, never
a guess). `SCW.projectId.banner(id, {right, phone})` / `.footer(id, right)` are the inline-styled
document fragments — every new document builder must call them (proposal-pdf-export,
co-stage-strip request doc, survey-worksheet-pdf-export, sow-pdf-stepper, questionnaire
printable already do). `buildPublishPayload` ships `projectNumber` (and ops-stepper's
`PUBLISH_KEYS` carries it) for the Make-side templates. Builder: adding `field_1622` to a view a
scene loads makes that scene's read authoritative. Test: `tests/project-id/test-badge.js`.

**Project header navigation** (`src/features/project-header-nav.js`, 2026-10-02): Knack's project menu
(`view_44`) is folded into the hero as a tab strip — the menu's REAL anchors move into
`#scw-pid-hero .scw-pid-foot` (routing + Builder renames intact), `K2:` prefixes stripped, the three
workflow stages numbered in order, Dashboard behind a hairline, everything else under "More"; the
project header card's `.scw-bsh-top` is adopted into the hero's `.scw-pid-adopt` slot (deal-id suffix
stripped from the title) so the name is said once; a 48px bar with the number + cloned tabs pins on
scroll (the badge's pill is switched off via `SCW.projectId.CONFIG.stickyPill`). `view_44` stays in the
DOM hidden as the source of truth; a Knack menu rebuild is re-adopted. The badge re-renders ONLY its
`.scw-pid-own` block so the adopt slot and footer survive data refreshes. Supersedes
`nav-knack2-highlight.js` (deleted). Test: `tests/project-id/test-header-nav.js`.

## A proposal needs a project zip code to be accepted or published final (2026-11-04) — `src/features/project-address-zip.js`

"Are we able to BLOCK the acceptance of a proposal if there is no zip code in the project address?" — "go ahead and do
it". The project address is CORE_project `field_22` (not required in Knack; a required address only means "not blank").
`SCW.projectZip.read()` finds it on whatever view of the page shows `field_22` (field keys are unique, so no view key is
configured): the model's `field_22_raw.zip` first, else the rendered text, where only a zip at the END counts (a
five-digit street number never does); `state` is `ok` / `missing` (blank address or no zip) / `unknown` (no such view —
every consumer fails open).
- **Accept page** (`accept-proposal3`, scene_1324, form view_4043 — both Accept buttons open it, the client's public
  link included): `accept-proposal-guard.js` `zipGate` replaces the form with an amber notice ("This proposal can't be
  accepted yet … contact your SCW representative", the address on file, a staff line for @getscw.com logins, a link
  back) and refuses a submit at capture; the source view is hidden (`scw-accept-zip-src`); "already accepted" wins.
  **Builder: the page shows no project address today** — add a details view of CORE_project to scene_1324 connected
  through the proposal's Scope of Work (`field_2666` → `field_2119`, the path view_3874 uses on scene_1279) with the
  Address field. Until then the gate is off and the console says so once.
- **Publish Final** (`ops-stepper.js`, scene_1096): `finalGateReason()` = `projectZipBlockReason()` (view_3349 "Project
  Address" already shows `field_22`) || the sub-bid gate; the step locks with the reason on its tooltip, an amber line
  under "Ops Actions", and a click-time alert. GFE / SOW-only publishes and the sales "Publish Proposal" are not gated
  (only a final proposal offers Accept). Change orders are not gated.
- A browser-side block: it stops anyone using the pages, not a write made through the API or a Make scenario.
- Tests: `tests/proposal/test-accept-zip-gate.js`, `tests/misc/test-ops-stepper-zip.js`.

## Survey Request card: "Not sent" when nothing went out (2026-11-04) — `src/features/survey-request-cards.js`

"Why is this showing submitted when the survey request is actually pending?" (Denso, SOW 1404). The card on the sales
SOW page (scene_1116) printed the request record's stored `field_2992` FLAG_status. That 12/01/2025 request (object_72,
created before the field existed) reads SUBMITTED, has no REL_scope of work (`field_2329`) and the project has no
SURVEY_request (view_4155 empty): it was never sent, and Ops's Mark Ready never will send it — `ops-stepper.js` arms only
on view_4141 rows (linked to that SOW through `field_2329`, status PENDING). The one-request-per-project guard keeps the
form locked meanwhile. Nothing in Builder or the Make blueprints on hand writes SUBMITTED (the form's record rule writes
PENDING; 04.04 / 04.01a leave `field_2992` alone), so legacy rows carry it from a bulk set. Now: a non-PENDING status with
view_4155 on the page and EMPTY reads **"Not sent"** (amber) with the reasons and the fix ("set FLAG_status to PENDING and
REL_scope of work to this SOW on the request record"); a PENDING request with no SOW link reads "Will not send when Ops
validates" with the same line; a survey on the project, or no view_4155 on the page, keeps the stored status. The label
reads "Survey Request". Data fix for the Denso record (`692decdf2722050a70d47071`): set both fields, then Mark Ready
sends it; or delete it and let sales submit a fresh request. Test: `tests/sow-page/test-survey-request-cards.js`.

## Mark Ready never posts a survey send with no request id (2026-11-04) — `src/features/ops-stepper.js`

SOW 2083 (Old Anson Rd., `6aeb71633f560fad802414fe`): Mark Ready posted `{ surveyRequestId: '', branchIds, sowId }` to
`MAKE_SEND_PENDING_SURVEY_WEBHOOK`, and Make 04.04 stopped at module 326 (it reads the request by that id). The PENDING
request `6aeb6eed0fe785aa1bff9b1a` was created at 12:44 PM ET, ten minutes before the SOW existed, so its REL_scope of
work (`field_2329`) could not name SOW 2083 and view_4141 (PENDING requests linked to THIS SOW) was empty. The stepper still
armed from the legacy flag fallback (`field_2706` = Yes, `field_2723` = No) and labelled the step "Send Pending Survey
Request". Now: `armedSurveyCount` uses the flag fallback ONLY when view_4141 is not on the page; with the grid there and
no linked PENDING row, the step is plain Mark Ready and, when `field_2706` = Yes, its modal says a survey is already
requested (naming the project's surveys from view_3897, `field_2345`) and that nothing will be sent. The send is never
posted without an id: the user is told the SOW was marked ready and no survey went out. **04.04 never moves a sent request
off PENDING** (module 411 writes no status), so a request that produced a survey still reads Pending. Re-linking such a
request and running Mark Ready again creates a SECOND survey; check the 04.04 run history first. Test:
`tests/misc/test-ops-stepper-survey-send.js`.

## Request Alt Bid waits for survey creation (2026-12-18) — `src/features/ops-stepper.js`

Handed over by the Make credit-audit session, approved by Micah ("Build browser gate"). Survey creation (Make 04.04,
4854654; the same block inside 04.01a) builds a survey request's line items over 1–3+ minutes. Request Alternative Bid and
Update Subcontractor Bid Request both run Make 06.04 (4698289), which looks for an existing survey item per SOW line and
creates one when it finds none. SR513 (2026-12-16): 06.04 started 50 s into a 187 s 04.04 run, from a DIFFERENT SOW on the
same project, and duplicated survey items (two SOW items with two survey items each, one photo linked to both; the
duplicates are left alone at Micah's direction). The only case in 45 runs since 11-18. Now: when Mark Ready sends a survey
(`MAKE_SEND_PENDING_SURVEY_WEBHOOK`), `markSurveyBuilding` stamps the PROJECT in localStorage
(`scw-ops-survey-building:<projectId>`, `{ at, sowId }`); for 5 minutes (`SURVEY_BUILD_MS`) both 06.04 steps are locked on
every SOW of that project, with the reason and the time they free up on the title, an amber "Survey still being created"
line under the stepper title, and a click-time refusal. They unlock on their own (a timer re-renders at the end; a stamp in
another tab of the browser re-renders through the storage event). The project comes from the project detail views on the
proposal page (view_3349 "Project Address" / view_3346, object_3), else the SOW header's REL_project `field_2119` (a column
of view_3861), else the id after `build-sow/` in the address; none = never locked. **Same browser only**: a survey sent by
another person, or by Sales (04.01a), is not seen; the airtight fix is a guard in Make 06.04. Exported:
`SCW.opsStepper.surveyBuildBlockReason()` / `markSurveyBuilding()`. Test: `tests/misc/test-ops-stepper-survey-building.js`.

## Deleting the SOW a pending survey request names strands the request (2026-12-08)

Los Angeles Theatre Center 68715772796 (Andrew Langdon, Slack: "I havent seen this 'REL_scope' before"). 01.01 made one
empty SOW per floor plus SW2222 (the equipment); Andrew requested the survey from SW2228 "LATC - 5th Floor" (request #2738,
`field_2329` = SW2228; 04.01a set SW2228's `field_2706` Yes). Ops deleted the empty floor SOWs on 12/08 14:09 UTC, SW2228
among them, so Knack emptied the request's `field_2329`; Mark Ready on SW2222 (17:38 UTC) then found no linked PENDING row and
sent nothing (no 04.04 run). The sales card's "Will not send when Ops validates" was right. Fixed by hand: `field_2329` =
SW2222, then the send hook posted `{ surveyRequestId, branchIds: [SVS 6532a3a5…], sowId }` (SVS = the project's tech group
`field_673`); 04.04 created SR486 / bid 544 (42 survey items). Repair recipe for the next one: link the request, then post the
send yourself (Mark Ready is already completed, so the stepper will not offer it again). The SOW delete window now names such a
request and moves it first (see "Deleting a SOW asks first", the pending survey request note).

## A survey sent twice leaves an empty bid the reconcile page defaults to (2026-11-30, diagnosed, NOT fixed)

ClickUp 86bd40um2 (Town of Summerfield, SOW 2133 — Lee: "several items that don't have a sub bid"; the sub: "pricing is all
there"). Both were right. Read off Make: the survey send (04.04, scenario 4854654) was posted TWICE on 11/16, 17:40:17 and
17:42:27 UTC — identical payloads (same SOW_OPS request, same SOW), the second 9 s after the first run ended — so the project
has SR456 / bid 510 and SR457 / bid 511, both with REL_scopes of work `field_2387` = SOW 2133. The sub worked 511; 510 is a
Draft nobody opened. The sub's first submit (11/25) auto-synced 511 to the SOW (06.02, called by 05.08 [58] with
`{packageId, sowId}`): 33 lines updated, 5 SOW lines created for the items the sub added. With no basis saved (`field_2942`
blank), `sub-bid-diff/render.js assignedDefaultFor` takes the FIRST bid in view_3573 order (the "BID_packages" grid on
RECONCILE BIDS, Projects → Project Dashboard → RECONCILE BIDS: no filter, sorted by bid number) whose REL_SOW names the SOW
= bid 510, whatever its status. The five added lines exist only on 511, so they read "Not bid · not on basis bid" beside the
SOW labor 511 put there. Fix on the page: pick bid 511 as the basis. Inferred, not seen: that Lee's page was on the default
(the SOW had no basis on 11/25, the last read on hand; the five rows match exactly).
- **Why it can be sent twice**: 04.04 [411] writes no status, so the request stays PENDING, stays on view_4141 and the stepper
  keeps offering "Send Pending Survey Request" (the section above). The payload names no user.
- **A resubmitted bid never re-syncs the SOW**: 05.08 (scenario 4659591) router [43] — the route [58] → 06.02 runs only
  while the SURVEY_request's `field_2955` DATE_first bid submitted is blank; afterwards the route [62] only moves the ClickUp
  task. A resubmit (or a second bid on the same request) regenerates the PDF and nothing else; later SOW changes come from
  the reconcile page's "Update SOW to match this bid".
- **04.04 [62] takes the bid's tech group from the PROJECT (`9.field_673`), not from the payload's `branchIds`**: bid 510 got
  "Undefined" (and no terms text), bid 511 the sub — the project's tech group changed between the two runs, and 04.04 does
  not write it. [245] also REPLACES each MDF/IDF's `field_2435` survey request with the new one.
- Proposed, NOT built: [411] sets `field_2992` = SUBMITTED; the default basis skips a Draft bid when a Submitted one names
  the same SOW, and the page says when two bids name one SOW.

## Bid Notes overwritten with a test line on every submit (Make 05.08 fixed live 2026-12-04)

Every BID_package's Notes (`field_2417`, INPUT_notes) read "testing update are you updating at all?": 05.08
"SURVEY | Submit Bid to SCW - Generate PDF & Update CU Status" (4659591) step [27] "update Bid Record with PDF" had
the text TYPED into its `field_2417` mapping, so every bid submission wrote it over whatever the bid's Notes held,
from the first bid on (428 bids, B1 → B538). Since the bid document prints the Notes row of view_3552 (Preview Bid),
every RESUBMIT's PDF carries the line. Notes is editable inline on view_3507 (the "BIDs" grid on SURVEYS DASHBOARD,
Subcontractor Portal) and view_3573 (RECONCILE BIDS), never on the submit form view_3679, so any real note typed
there was overwritten at the next submit and cannot be recovered from Knack. Fixed: the mapping is removed (05.08
leaves Notes alone); the 428 bids were cleared through a temporary read scenario (a Knack "Make an API Call" PUT
`{"field_2417": ""}`; an Update a Record module drops a blank value instead of sending it). PDFs already made keep
the line until the bid is resubmitted.

## 06.02 accessory pass stopped on a default the SOW lacks (patched live 2026-12-08)

Micah: "looks like I got an error on sync bid to SOW" (K-Bin Plant B 60252821025, bid 536 → SOW 2185, run
`2cad738f…`, 2026-12-07). The main sync landed (≈312 updates, 3 creates, 20 removals); the accessory pass (route 2 of
router [69]) then took a sub-added accessory that is one of its parent product's defaults (Electrical Box Mount
EMB26IDV under camera RA-I-065), [157] searched the SOW for a line under the parent with that product, found none (the
camera carried only its Wall Mount, already matched), and with no "found one" check [158] ran blank and [159] died on an
empty record id ("Validation failed for 1 parameter(s)"). Every later accessory on that bid was never reached (a
Ubiquiti surge kit under a NanoBeam at IDF 06). [158] now carries the filter `157.id exists`, so a default the SOW lacks
is skipped and left unlinked, as the pass was designed. Micah: "ra-i-065 should have both", so the box mount was added
under RA-I-065 on SOW 2185 through the add-accessory hook (02.03); a re-run of "Update SOW to match this bid" links it
and the surge kit. **Same day — "for default accessories? during a sync? yeah, add 'em"**: a default the SOW lacks is
now CREATED under its parent like an extra. Router [156] has two routes: route 0 [157] → [158] (filter `157.id exists`)
→ [159] → [160] → [161] links a default already on the SOW; route 1 [169] searches the SOW for a line under the parent
with the accessory's product, then [162] (filter: an extra, OR a default [169] did not find) → [163] → [164] → [165] →
[166] → [167] creates the SOW line under the parent's, links the survey item, adds it to the parent's `field_2207` and
moves the photos. Consequence: a default someone REMOVED from the SOW comes back on the next sync while its bid line is on
the bid (take it off the bid too). Not run live yet.

## Quote expiration extensions: the AE (or Ops) asks the basis bid's sub directly (bundle 2026-11-05) — `src/features/quote-extension.js`

ClickUp 86ba5wg3f (design locked 2026-10-23; CU rules, the discontinued gate and the Ops surfaces decided 2026-11-05).
Three expiration dates, three records, no rule tying them: the bid's `field_2635` (SVS, honoured by nothing), the SOW's
`field_2135` (copied into the proposal at publish), the proposal's `field_2659` (the customer gate). Only Ops could
extend; sales saw "coordinate an extension with Ops" and the ask left the system (Slack: "extend expiration date"
revision requests, ~weekly). The bundle half is built and **fail-open**; Make owns every write (contract: `src/config.js`
`MAKE_QUOTE_EXTENSION_WEBHOOK`, one scenario routed on `stepId`: `request-extension` / `confirm-extension` /
`nudge-extension` / `cancel-extension`; the reply's `routedTo` is `svs` | `ops` | `auto`). The rule the design adds:
**the quote never outruns the bid** — a requested date past the bid's expiration goes to the sub first.
- **The switch** (`canAsk()`, 2026-11-05): (1) `localStorage.scwQuoteExtPreview = '1'` → every surface on in that
  browser whatever the login; else (2) while `CONFIG.previewEmails` is NON-EMPTY (shipped 2026-11-05 as
  `['micah.shearer@getscw.com']` — "I need all of this live for ME to test — show everything only to
  micah.shearer@getscw.com"; widened 2026-11-06 to jon.carter, michael.mcgandy and ben.larue @getscw.com —
  "turn these features on also for …") → only those logins, with or without the hook; else (3) the hook: while
  `MAKE_QUOTE_EXTENSION_WEBHOOK` is PLACEHOLDER NOTHING extension-related renders on any surface — no buttons, no
  pending / re-pricing lines, no sub card, no reconcile chip (`bid-review-v2/header.js` asks
  `SCW.quoteExtension.enabled()`) — whatever the Builder fields say. The hook URL is in config.js since
  2026-11-05 (the 06.08 scenario, hook 2866644), so the preview list is the only thing keeping the feature off
  everyone else; a per-browser override `localStorage.scwQuoteExtHook` (a Make hook URL only) still wins over a
  PLACEHOLDER. Sub-page testing under a sub login = the preview flag in that browser. **LAUNCHED 2026-11-09**
  ("push the expiration date extension live for everyone"): `previewEmails: []`, so every surface renders for
  every login on its scenes (sales, Ops, sub), the hook permitting. Re-fill the list to stage a later change.
- **Shared state = ONE SOW field, three readings** (`CONFIG.sow.status`, Builder TBD: SOW `STATUS_quote extension`,
  blank / Requested / Re-pricing; a Yes/No flag reads Yes = Requested) + `CONFIG.sow.requestedDate` (`INPUT_requested
  expiration`). Make writes it at every turn: request → Requested, extend / decline / cancel → blank, re-price →
  Re-pricing, and the PUBLISH of the re-priced proposal → blank. `extensionState(rec, sowId)` reads it off whatever SOW
  record the page has (view_3827 / view_3918 row / view_3861); until the field exists a per-tab sessionStorage marker
  `scw:qext:<sowId>` written on a successful send stands in (Requested only — a re-price can only come off the record).
  **The box refreshes on its own after a send (2026-11-06 — "can this dialogue refresh automatically when the Make
  response says the request has been sent?")**: it did not, once view_3827 served `field_3314` — the redraw re-read the
  SOW record loaded BEFORE Make wrote, the blank status cleared the marker the send had just written, and the button
  came back until a reload. Now `writeMarker` stamps `ts`, `extensionState` lets a marker younger than
  `CONFIG.markerGraceMs` (2 min) outrank a BLANK served status (`source: 'marker'`; past the window a blank record wins
  and clears it), the sales `redraw` refetches the SOW record view (`CONFIG.sales.sowView` view_3827) as well as the
  proposal view (both sales blocks rebuild from those renders), and `decorateSalesCard` puts the redrawn box back where
  the old one sat (the Totals panel has the Preview Proposal row after it). The Ops rows already refetched their SOW
  grid. Tests: the grace / stale-marker / refetch checks in `tests/sow-page/test-quote-extension.js` (a test that
  hand-writes a STALE marker must give it `ts: 1`).
- **Sales SOW page (scene_1116)**: `published-proposal-sow-card.js` calls `SCW.quoteExtension.decorateSalesCard(body,
  proposal)` after it builds the card. With the hook configured (or `localStorage.scwQuoteExtPreview = '1'` for QA) a
  **"Request extension"** button opens the modal — new date prefilled +30 days past the current expiration (never before
  +30 days from today), a required one-line reason; refuses an invalid / past / not-later date — and POSTs
  `request-extension` with `sowId` (view_3827's record, else the DEEPEST `scope-of-work-details/<id>` in the hash),
  `proposalRecordId`, `requestedDate`, `reason`, `currentQuoteExpiration`, `triggeredBy`, `requestedBy: 'sales'` and the
  fixed `requestText` / `requestHtml` (project number first, SOW number via `SCW.salesCR.sowDisplayLabel()` — view_3827
  serves neither the SOW ID nor its name). `routedTo` `svs` / `ops` / unknown (a CORS-opaque 0) → **pending**:
  "Extension to 11/22 requested 10/23 · awaiting SVS / with Ops / awaiting a reply" with **Cancel request | Nudge**
  (`cancel-extension` / `nudge-extension`); `auto` → extended at once, no pending state; status Re-pricing → an indigo
  "Re-pricing" line ("the quote keeps its current expiration until Ops publishes the re-priced proposal"), no buttons.
  An expired proposal's "coordinate with Ops" note is reworded per state. No hook and no preview flag → the card is
  exactly as before. **The page shows the published proposal TWICE, and both carry the state (2026-11-06 — "pending
  on the reconcile page but not on the sales build page")**: that card sits collapsed at the very bottom of the page
  (view_3827's column), so the box there was never seen; the Totals panel's Published Proposal block
  (`scene-tweaks.js` `injectProposalInfo`, the `.scw-totals-proposal` wrap in view_3418 — where sales looks) now calls
  the same `decorateSalesCard(wrap, proposal)` after it appends the block (the box lands between the block and the
  Preview Proposal row; `.scw-totals-proposal .scw-qext` is left-aligned inside that right-aligned panel). Rebuilt on
  every view_3418 / view_3814 / view_3827 render, so a redraw after Nudge / Cancel settles into place. Test:
  `tests/sow-page/test-totals-card-extension.js` (the first test to drive the real scene-tweaks.js: its veil
  watchdog `setInterval` means the test must `process.exit`). **The state box is STACKED** (same day — "adjust the
  design so it doesn't break weird"): `stateHtml` renders `.scw-qext__head` (the chip alone), then one fact per
  `.scw-qext__line` ("Extension to 01/04/2027" / muted "Requested 10/23 · awaiting SVS"), then the button row — an
  inline chip + sentence wrapped mid-sentence in that ~280px column. The blocked (discontinued) box has the same
  shape. The compact `.scw-qext--ops` rows keep the one-line shape by CSS (head inline-flex, lines inline with a
  "·" between them).
- **The SUB's surfaces use the SAME switch (2026-11-06)**: `canShowSub()` = `canAsk()` — while the preview list is set
  it gates the bid-page card (`renderSubCard`), the dashboard banner and the grid chips too ("this should still gate to
  micah.shearer@getscw.com"; a short-lived hook-only gate was reverted the same hour). Testing under a sub login =
  `localStorage.scwQuoteExtPreview = '1'` in that browser. The SURVEYS DASHBOARD (`renderDashboardBanner`) now says
  what it is and what to do
  ("communicate the existence of the extension request and the guidance to click through"): an "Action needed" chip,
  "SCW has asked you to extend a bid on this survey", one sentence naming the three answers on the Preview Bid page
  and that nothing changes until they answer ("Preview the bid to answer: …" — the page is called Preview Bid, same
  day), one boxed row per flagged bid (bid · hold until · current expiration · **"Preview bid to answer ›"**), AND
  `decorateBidsGrid`: the flagged row of the BIDs grid view_3507 gets the same
  chip + link appended to its flag cell (`td.field_3316` — Builder put the two columns on view_3507 on 2026-11-06),
  cleared and re-stamped on every render so Knack's grid rebuild never doubles it, gone with the banner when the flag
  clears. Tests: the dashboard block + the sub-gate block in `tests/sow-page/test-quote-extension.js`.
- **Discontinued products BLOCK sales** ("the expiration request itself can be blocked on the Knack side for the sales
  user with instructions"): `discontinuedIn(records)` asks `SCW.catalog.isDisabled(productId) === true` over the SOW's
  line items (view_3586 on the sales page) — the worksheet's own discontinued verdict, nothing new. Any hit → the card
  reads **"Extension unavailable"**, names each product with its line-item count, says "update those line items on the
  worksheet below — swap each one to a current product", the button is disabled, and "Show them on the worksheet"
  scrolls to the discontinued bar. Catalog not loaded = no block (the null contract) with a repaint queued through
  `SCW.catalog.ready`; the click re-checks, so a product retired since the paint blocks instead of opening the modal.
- **Ops pages — the same ask, with the warning instead of the block** ("allow Ops to request an extension with retired
  products but ONLY after a big warning about the risks"): `decorateOps()` appends a compact `.scw-qext--ops` row under
  every Published Proposal block (`.scw-pq-info[data-proposal-record-id]`) on the scenes in `CONFIG.ops` — the reconcile
  page scene_1155 (one block per SOW header, the SOW from the block's `data-sow-record-id`, the row off view_3918, this
  SOW's lines off view_3921 by `field_2154`) and the Preview Proposal page scene_1096 (the block in view_3883, the SOW
  from the route, view_3861 + view_4140). Re-decorated after every `knack-view-render.any` (the blocks are rebuilt by
  their hosts); an unchanged row is left in place. States: pending / re-pricing as sales; **no basis bid** (`field_2942`
  served and empty) → "no sub to ask — extend with the pencil", no button (the pencils stay the direct-write path);
  else **"Request extension from sub"**. With discontinued products the row warns and the click opens `openOpsWarning`
  FIRST — a red-topped alertdialog listing the products and three risks (equipment SCW cannot supply at a price nobody
  can hold; the sub's labor priced for products that will be swapped; every such line a change order / re-bid / loss
  after acceptance), a checkbox "I understand the risk and want to request the extension anyway" that enables the solid
  red **Request extension anyway** — then the request modal; the payload adds `requestedBy: 'ops'`,
  `discontinuedProducts: [{ id, name, count }]`, `riskAcknowledged: true`, and `requestText` / `requestHtml` carry a
  WARNING line Make puts on the CU comments and the sub's notification. A clean SOW goes straight to the modal.
- **ClickUp (decided 2026-11-05 — no stash field)**: an extension is only ever requested from **Final Bid Submitted**
  (both lists — Install Work `48524051` = the project's `field_1199` task, SVS `901400816107` — carry Waiting on Bid,
  Prepare Bid and Final Bid Submitted). Make moves BOTH tasks → Waiting on Bid only when the internal task is in Final
  Bid Submitted (any other status: comment, move nothing); extend / decline / cancel → Final Bid Submitted; re-price →
  **Waiting on Bid** (corrected 2026-11-05: "if we're re-pricing, that's still a Sub activity and that's still Waiting on
  Bid" — the sub's resubmission moves the tasks on as any bid submission does; closes move only from Waiting on Bid).
- **Sub bid page (scene_1149)**: `renderSubCard` mounts "SCW asks you to hold this bid until <date>" above the bid
  document (`#view_3550`) when the bid record (view_3552's model) carries the Builder flag `CONFIG.sub.requestedFlag`
  = Yes — the requested quote date beside the bid's own `field_2635`, an editable "Extend my bid to" date (an earlier
  date than requested is fine), an optional note, and **Can't extend | Re-price instead | Extend bid to <date>**; each
  is ONE `confirm-extension` POST (`bidPackageId`, `sowId` from `field_2387`, `outcome`, `bidExpiration` on extend,
  `note`); a failed POST re-enables the buttons with the HTTP status; a sent answer replaces the card. With the flag
  key blank the card never renders (one console warning). **The card shows the sub only the re-price outcome that
  applies (2026-11-06 — "we need to show the sub less if/then … show them the outcome that actually applies")**:
  `repriceOutcome()` reads the QUOTE's expiration (`CONFIG.sub.quoteExpiration` = SOW `field_2135`, off the bid record
  first, else any view on scene_1149 that serves it — **Builder: add the Matching SOW's expiration, `field_2135` through
  `field_2387`, as a column on view_3552**) and the three-line list reads "Re-price instead if your costs have changed —
  the quote expired 1/15/2026, so your bid reopens for re-pricing right away." with the button **Re-price instead**, or —
  quote still running OR not served — "**Request the bid be reopened** if you cannot extend without repricing — SCW
  reviews and reopens." with the button **Request bid be reopened** (the user's wording, same day, after a brief "Request
  re-price": a request SCW answers, not a re-price the sub performs; the dashboard banner's sentence names the same three
  answers); the re-price send's fallback line (when
  Make's `message` is absent) follows the same reading. The payload `outcome` stays `reprice` either way. The card wears
  `data-scw-qext-reprice` = expired / running / unknown. The old copy spelled out both branches. `sub-bid-document.js` `readHeader` skips the two bid fields
  off the same CONFIG keys, so the bid PDF never prints "Extension requested: Yes" as a header fact. **The sub's SURVEYS
  DASHBOARD (scene_1140)** — where the portal and the notification's link land them — gets `renderDashboardBanner`: a
  banner above the worksheet (`#view_3505`) with one row per bid of the request whose flag is Yes on the BID_packages grid
  view_3507 (bid id · friendly name, the requested date, the bid's own expiration) and a **"Review & answer"** link to that
  bid's Preview Bid page (the row's own link column, else composed under the current page); it goes when the flag clears.
  Same switch, same keys (**Builder: field_3316 + field_3317 as columns on view_3507 too**).
- **Reconcile page sub card (scene_1155)**: `bid-review/config.js` `bidExpiration: 'field_2635'` (already a column on
  view_3573) → `transform.js` carries `pkg.bidExpiration` / `extensionPending` / `extensionRequestedDate` → the sub
  card's details cell gets a **"Bid expires 11/2/2026"** line (`bid-review-v2/header.js` `decoratePkgDetails`,
  `__bid-expiry`) with an amber **"Extension pending"** chip once `bidExtensionFlag` / `bidExtensionDate` (Builder TBD)
  are filled and the columns are on view_3573. `bidSub` stays TBD (`field_2954` REL_tech group is not on view_3573,
  and setting it also relabels the column headers).
- **Builder (fields created 2026-11-05, keys filled)**: SOW header `STATUS_expiration extension` **`field_3314`**
  (multiple choice: blank / Requested / Re-Pricing) + `INPUT_requested quote expiration date` **`field_3315`**; bid
  package `FLAG_expiration extension requested` **`field_3316`** (Yes/No) + `INPUT_requested expiration date`
  **`field_3317`**. `CONFIG.sow.*` / `CONFIG.sub.*` here and `bidExtensionFlag` / `bidExtensionDate` in
  bid-review/config.js carry them. **Still to add as COLUMNS** (schema read 2026-11-05 16:38: none of the five views
  served them; view_3507 and view_3827 got theirs on 2026-11-06): the SOW pair on view_3918 and view_3861; the bid pair
  on view_3552 and view_3573; plus the SOW's `field_2135` through `field_2387` on view_3552 (the sub card's applicable
  re-price outcome). Until
  then every reader fails open (marker fallback on the sales / Ops pages, no sub card, no reconcile chip). Make writes
  all four through the API — none needs inline editing. Nothing in ClickUp.
- **A sub's re-price never unlocks a bid while the quote still runs (2026-11-05)** — "a sub saying they need to
  re-price shouldn't automatically unlock it IF the associated proposal hasn't actually expired yet … it should ping
  the Ops team and ask them to re-open the bid, because Sales / Ops might say 'actually we'll push the client to close
  before the proposal expires'". Make gates `confirm-extension / reprice` on the SOW's `field_2135` (the proposal's
  mirror): expired → the re-price sequence (bid Draft + unlock, SOW Re-Pricing, tasks Waiting on Bid); still running (or
  blank) → the bid stays locked, SOW `field_3314` = **`Re-Price Requested`** (Builder: add the option), one SVS
  comment ("SCW decides", mirrored to the deal task) and a Slack mention to the AE naming the choice. `statusKind` reads it as
  `reprice-requested`; the sales card shows the held line read-only (`.scw-qext--held`), the Ops rows offer
  **Keep quote as is** (`keep-quote`: status blank, flag No, tasks → Final Bid Submitted, the sub told) |
  **Reopen bid for re-pricing** (`reopen-reprice`: the expired path on the basis bid); the reconcile page's native
  Reopen Bid calls `SCW.quoteExtension.afterReopenBid(sowId)` after its PUTs so a held SOW is closed the same way.
  The sub's card shows Make's reply message after a re-price (held vs reopened). Tests: the held blocks in
  `tests/misc/test-quote-extension-ops.js` and `tests/sow-page/test-quote-extension.js`.
- **Make scenario 06.08 — blueprint delivered 2026-11-05** (`tools/bp_gen_0608.py` over the user's webhook-only
  06.08 export + modules cloned from the 00.00 / 06.02 / 06.03 / 06.04 exports; import INTO the scenario so hook
  2866644 stays; spec + first-run verify list in `docs/quote-extension-make.md`). Routes on `stepId` (request /
  confirm / nudge / cancel / reopen-reprice / keep-quote); every route's
  Webhook Response sits right after its Knack writes and before the ClickUp / Slack modules (Slack = Ignore
  handlers, deal-owner lookup = the source's Resume fallback); Sequential processing OFF (Make refuses a Webhook
  Response in a sequential scenario). **ClickUp comments go on the SVS task ONLY** (2026-11-05: an existing mirror
  automation — "New Coms with SVS, <author> says: …", outside the blueprints on hand — copies every SVS comment to
  the deal task, so commenting on both doubled every line): one comment per click, worded for both readers (the
  first ask carries the request record, the hold request, the portal link
  `#subcontractor-portal/site-survey-request-details/<sr>/edit-bid-package/<bid>/` and the deal-task outcome; a
  repeat ask is a one-line reminder; the no-basis path is Slack only). Verify live: `{{emptyarray}}`
  clears the multiple-choice `field_3314`; the literal status names in `editATaskAdvanced`.
- **Not built (the other halves)**: the shared
  publish scenario's "status → blank" module (needs that scenario's export), the "quote never outruns the bid"
  check on the Ops pencils / at publish, the lapsed-bid CU mover, the acceptance-date gate, the history-strip
  entries. Tests: `tests/sow-page/test-quote-extension.js` (sales:
  modal, POST, states incl. the status field's three readings, the discontinued block), `tests/misc/test-quote-extension-
  ops.js` (both Ops scenes: ready / nobasis / pending / re-pricing, the warning → modal → payload, the SOW-scoped line
  filter), the header-facts skip in `tests/bid-document/test-bid-document.js`, the bid-expiry check in
  `tests/bid-review-v2/test-header-rework.js`.

## A TBD proposal never prints labor inside its subtotals (2026-11-04) — `proposal-grid-v2.js`, `proposal-pdf-export.js`

SW2059 (WestRock, quote 12348 v3) went out with every labor line, the Installation Total and the Grand Total as TBD
(bid unreleased, `field_2725` = No), but each bucket footer and location Total was equipment + install to the dollar
($102,752 in all) — subtract the equipment and the labor is there. Cause: the publish payload is built for the OPS user,
whose on-page grid is unmasked, and `applyTbdToPublishPayload` masked only the labor lines and the lines named
Installation / Grand Total. Now `scrapeAllViews` decides TBD BEFORE the scrape and passes it down:
`buildPublishData(view, { masked: true })` sums EQUIPMENT ONLY into `pubBucketFooter` and `l1FooterData` (the masked
on-page figures — `renderGrid`'s `laborSum`), a bucket with no equipment (services) reads TBD, and a location whose
equipment is $0 gets no Total. A grid scraped off the page (the v1 fallback, no `gridSource: 'v2'`) gets TBD bucket and
location subtotals, since labor cannot be taken out of a printed figure; discount lines stay. Unmasked publishes
(publish-final / GFE / Issue CO) are unchanged. Test: `tests/proposal/test-tbd-subtotals.js`.

**The Deputy 8.0 $8,888,350 on SW2059** is not a typo on the line: Make 06.02 [78] writes the SOW line's price from the
PRODUCT (`77.field_146_raw`) and its active flag from the product status (`field_2912` = `field_956` is Enabled), and
it wrote $8,888,350 + inactive for I-021 / I-022 — Deputy 8.0 26DF8M-V4 is disabled in the catalog with that price.
The bid lines still name the retired product, so every sync writes it back; swap them to the current product.

## Security & External Services

### ⚠️ Third-party image-resize proxy (proposal PDF Site Maps)

`proposal-pdf-export.js` routes **Site Map floorplan images through a
public third-party CDN, `images.weserv.nl`**, to resize them before they
land in the published PDF. This is a deliberate, user-approved tradeoff —
**do not extend it to other images or remove the warnings without asking.**

- **Where:** `toProxyResizeUrl()` + the `proxyResize` option on the
  `view_3928` entry in `SCENES[...].appendImageViews`. Only assets that are
  DOM-rendered map images (`fromDom`) get proxied; the File-field map and
  the `field_771` photos do **not**.
- **Why it exists:** Site Map floorplans live in Knack **File fields**, which
  (a) can't have server-side thumbnails, and (b) are served from an S3 host
  that sends **no CORS headers**, so they taint a `<canvas>` and cannot be
  downscaled in the browser. Confirmed by byte-identical embedded images
  across builds. The proxy is the only way to shrink them while keeping the
  "just send the HTML" pipeline (no Knack thumbnail config, no Make resize
  steps). A 12 MB / 4364px floorplan becomes a ~2000px JPEG well under 1 MB.
- **The vulnerability / data-exposure to be aware of:** the floorplan image
  URL is handed to `images.weserv.nl`, which fetches and may **cache** it on
  its infrastructure. These are **camera-placement diagrams** of customer
  facilities — more sensitive than a logo. The Knack asset URLs are already
  public-but-unguessable, but routing them through a third party widens the
  exposure surface and adds an **availability dependency** (if weserv is
  down, those images break in newly-generated PDFs). It is **not** an
  authenticated/private channel.
- **If you need to remove the third-party dependency:** the only
  alternatives are resizing inside the Make scenario (server-side, keeps
  data in the Knack→Make pipeline, but extra Make steps) or self-hosting an
  equivalent resize proxy.

## Coding Standards

- **ES5-compatible** syntax for the most part (`var`, `function`, no arrow functions in older modules), though newer modules use `const`/`let` and template literals
- **jQuery** (`$`) is available globally (provided by Knack)
- **No module system** — everything is global via `window.SCW` or IIFE-scoped
- **Tests**: no framework, but `tests/` holds plain-node **jsdom smoke tests** for the deploy-page modules (`cd tests && npm install && npm test`). Add one next to a module you change there and keep them green before a push. Everything else is tested manually against the live Knack app
- **No linter** — no ESLint/Prettier config. Follow existing style in each file
- Use `!important` sparingly in CSS, but it's often necessary to override Knack's inline styles
- Comment headers use banner-style delimiters: `/*** FEATURE NAME ***/`
- Config objects at the top of each file — keep logic generic, keep config specific
- **Button ordering**: destructive/negative action first, positive/primary action last. Examples: Edit | Cancel, Reject | Accept, Cancel | Submit. The primary action is always the rightmost button.
- **Read-only / locked fields** (convention updated 2026-07-15): when programmatically making a field non-editable, keep it fully readable — no reduced opacity, no graying out — but **strip ALL input chrome so it reads as plain text**: `pointer-events: none`, `readOnly = true`, `background: transparent`, `border-color: transparent`, `box-shadow: none` (selects also get `appearance: none` and an explicit text color so UA disabled-graying doesn't apply). A white input box on a locked field makes readers think they should be able to edit it — never leave the box visible. Reference implementations: `worksheet-v2/styles.js` `.scw-ws-v2--readonly` / `.scw-ws-v2-card--locked` blocks, `co-sub-lock.js` / `co-ops-lock.js` header-form + MDF rules.

## Context Hygiene (Read This First)

**Never `Read` `dist/knack-bundle.js` in full.** The built bundle is ~1 MB / ~28 k lines and is nothing more than a `cat`-concatenation of every `src/` file in `build.sh` order. Reading it end-to-end wastes a huge amount of context for zero additional information vs. reading the source.

- **To understand a feature:** open the relevant `src/features/*.js` file directly. Use `Grep` over `src/` to locate a symbol, then `Read` the specific source file it lives in.
- **If you genuinely need to inspect the built artifact** (e.g. verifying a release build): use `Read` with a narrow `offset`/`limit`, or `Grep` with `dist/knack-bundle.js` as the path. Do not `Read` it without a limit.
- **Never** dump `dist/knack-bundle.js` into a subagent prompt or pipe it through `cat`/`Bash`. Treat it as a binary build artifact.
- **To diff built vs. source:** don't. Rebuild with `bash build.sh` and check `git status` / `git diff -- dist/knack-bundle.js`.

The same principle applies to **git history** on this repo — it can dump enormous amounts of text into context if invoked carelessly:

- `git log -p` with no path filter or `-n` limit produces **~20 MB** of output on this repo. Never run it unscoped.
- To find a commit: `git log --all --oneline | grep <term>` (~40 KB total, instant).
- To inspect a specific commit: `git show --stat <sha>` first, then `git show <sha> -- <path>` for a targeted diff.
- To search history for a string: `git log --all -S '<string>' --oneline` — stays small.
- Always exclude `dist/knack-bundle.js` from history-wide diffs: append `-- . ':(exclude)dist/knack-bundle.js'`.

## Avoid Idle Timeouts

**Never spend more than ~30 seconds thinking before producing output.** For large file rewrites, break them into multiple sequential Edit calls instead of one massive Write. If a file needs 10+ changes, do 3-4 Edits per message rather than rewriting the whole file at once. Silence kills the stream — interleave tool calls to keep output flowing.

## Work Fast (Avoid Design Thrash)

This is a **copy-paste-and-modify codebase, not a design space.** Every feature follows the same skeleton: IIFE wrapper + `CONFIG`/`VIEWS` constant at top + `SCW.onViewRender` / `SCW.onSceneRender` binding + idempotent init + unique-ID CSS injection. There is no test framework, no linter, and no type system. Planning phases do not catch bugs here — manual testing against the live Knack app does. **Bias hard toward producing a diff the user can look at.**

1. **Copy the closest sibling feature.** Grid work → start from `proposal-grid-v2.js` (model-driven) or `proposal-grid.js`. Worksheet work → `device-worksheet.js`. Collapsible-table work → `group-collapse.js`. Match file layout, naming, event namespacing, and the CSS injection idiom. Do not redesign the module shape — it's already decided.
2. **Read each file once, in full.** For files under ~1500 lines, call `Read` with no `offset`/`limit` and be done. Reading overlapping chunks of the same file wastes context and usually means you're re-searching instead of building a mental model. (The explicit exception is `dist/knack-bundle.js` — see Context Hygiene.)
3. **Commit to one approach before you write code.** Do not enumerate alternatives in assistant text ("we could do X, or Y, or Z…"). Pick the option with the smallest diff against existing code and write it. If two approaches look equal, the one that matches the nearest sibling feature wins by default.
4. **Refactor with `Write`, not a chain of `Edit`s.** For anything larger than a couple of lines, produce the finished source in one `Write`, then `bash build.sh`, then commit. Don't narrate the design — write the code.
5. **Don't ask questions the codebase already answers.** "Where should X live?" is almost always "a new file under `src/features/`, wired into `build.sh` in dependency order, matching the nearest sibling." "What should the API look like?" is almost always "whatever the sibling feature exposes on `window.SCW`." Check before asking.
6. **When stuck, ship the smaller version.** A real visible diff beats a perfect plan. Land the obvious 80% behind the same `CONFIG` shape and stop. You can expand it in a follow-up once the user has seen it working.
7. **Status updates live inside a turn, not across turns.** There is no background timer and no way to wake yourself between user messages. If you need to give progress signals, interleave them with tool calls in a single turn — don't promise to "check back in five minutes."

## Common Pitfalls

- **dist/knack-bundle.js must be rebuilt** after any source change. Run `bash build.sh`.
- **build.sh file order** is the include order. Dependencies must come first.
- **Knack re-renders the entire view** after inline edits. Features must be idempotent and handle re-initialization gracefully.
- **KTL (Knack Toolkit Library) is GONE.** It was removed from the application entirely (confirmed
  2026-10-20). Nothing on any page is KTL: no `_ar` auto-refresh keywords, no KTL accordions, no KTL
  hide/show buttons. The `ktl-*` module names (`ktl-accordion.js`, `ktl-hide-show-state.js`), the
  `.scw-ktl-accordion` class and the `window.ktlKeywords` reads are historical — the bundle's own
  accordion engine owns every section and the keyword readers fall back to the Knack model.
  **Never attribute a re-render, auto-refresh or repaint to KTL when diagnosing**: every view
  re-render is a `model.fetch()` from Knack's own handlers or from a bundle module (`SCW.traceChurn`
  names the caller). `knack-snippets/ktl-loader-gate.snippet.js` is retired, kept for history only.
- **`save.sh` excludes dist/** — use it for source-only commits during development. Only `release.sh` includes the built bundle.

## Known Issues (TODO)

### 1. Bid comparison grid does not refresh after change request submission
- **Location**: `src/features/bid-review/change-requests.js` → `submitChangeRequest()`
- **Symptom**: After submitting a change request on the bid review page (scene_1155), the comparison grid does not rebuild to reflect the new CR. User must manually refresh.
- **What we tried**: Calling `ns.refresh()` (full data refetch + grid rebuild) on success, on CORS-fallback (status 0), and unconditionally after 3s. None worked.
- **Suspected root cause**: Unknown. The webhook to Make returns 200 + `{success: true}`, but the grid doesn't update. May be a deeper issue with how `runPipeline` / `loadRawData` interacts with the page state after a CR submission, or the Knack views may not have fresh data yet. Needs console logging in `runPipeline` to confirm it's even being called and whether `loadRawData` returns updated records.

### 2. "Generating subcontractor bid PDF…" poll message doesn't stop on webhook completion
- **Location**: `src/features/proposal-pdf-export.js` → `startPollRefresh()`
- **Symptom**: After form submission on view_3679 (which fires a webhook and redirects to parent page scene_1140), the blue "Generating subcontractor bid PDF…" toast and field overlay persist. The 60s timeout DOES eventually stop it, but it should stop sooner when the PDF is actually ready.
- **How it works**: Poll stores flags in sessionStorage before redirect. On parent page scene render, it starts polling view_3507 every 4s via `Knack.views[viewId].model.fetch()`. It watches for `field_2626` (PDF file field) text content to change from its initial value.
- **What we tried**: Added direct field check in setInterval (not just on view re-render). The 60s timeout works, but the field change detection doesn't fire before timeout.
- **Suspected root cause**: Either `model.fetch()` isn't causing the view to re-render (the accordion wrapper may interfere), or Make's PDF generation takes longer than 60s, or the PDF filename doesn't change (same version uploaded). Needs console logging to check: (a) whether `model.fetch()` actually fires, (b) what `readFieldText` returns each poll cycle, (c) whether the field value genuinely changes after Make processes.

### 3. Edit Revision modal needs field/choice rules (TEMPORARILY DISABLED)
- **Location**: `src/features/bid-revision-inject.js` → `openEditModal()`
- **Status**: Edit button is disabled. The modal opens and prefills revised values correctly (from `data.fields`), but it doesn't apply the right field visibility and choice rules based on the product/bucket type. For example, connection options, cabling fields, and chip choices don't match what the worksheet shows for that product.
- **What's needed**: The edit modal should mirror the same field visibility, connection option filtering, and chip/select choices that the device worksheet (view_3505/view_3313) uses for the same record's bucket type. This likely means reading the proposal bucket from the revision data and applying the same `bucketOverride` / `bucketRules` logic that `device-worksheet.js` uses.
- **What works**: Prefill from `data.fields` is correct. Save writes to field_2687/2688/2695/2696 correctly. The HTML card rebuilds on save.

### 4. Stale field references: `field_1968` (MCB) and `field_2462` (Cat) on view_3313
- **Status**: Both references **commented out** in `device-worksheet.js` view_3313 cam/reader config. Confirmed 2026-04-19: these fields do not exist on Site Survey / Survey Line Item objects (the object view_3313 renders).
- **`field_2462`** actually lives on the **DTO_create scope line items** object and is used legitimately by the three DTO-form visibility modules below. It was a stale reference on view_3313 only (the cell never rendered because `findCell` returned null for a field key not in the view's columns).
- **`field_1968`** (MCB) could not be located on any object; only referenced on view_3313. Likely entirely stale.
- **Locations left commented out** (safe to delete outright in a future cleanup):
  - `src/features/device-worksheet.js` — view_3313 cam/reader `fields.mountCableBoth` (field_1968) and `fields.laborCategory` (field_2462), plus both names removed from `summaryLayout`.
- **Locations with field_2462 restored** (confirmed real on DTO_create scope line items):
  - `src/features/bucket-field-visibility_add-survey-bid-item.js`
  - `src/features/SOW-line-item-DTO-bucket-field-visibility.js`
  - `src/features/SOW-line-item-DTO-bucket-field-visibility_view_3451.js`
- **Follow-up**: (a) watch view_3313 for missing MCB / Cat columns — no breakage expected since the fields weren't resolving anyway; (b) after a few days of clean usage, delete the two commented `// mountCableBoth:` and `// laborCategory:` lines in `device-worksheet.js` and the stale `TODO(field_1968/field_2462)` comments above them.

### 5. scene_1116 perf follow-ups (INP 496ms, CLS 0.16)
- **Status**: Current metrics are a big improvement from starting point (INP 3,600ms → 496ms, CLS 0.60 → 0.16) but both are still in Google's "needs improvement" band. Further optimization is deferred, not attempted.
- **INP → green (<200ms)**: remaining main-thread work lives outside `device-worksheet` — `group-collapse`, `inline-photo-row`, `dynamic-cell-colors`, etc., all fire on the same `knack-view-render.view_3586` event. Candidates for deferral via `requestIdleCallback`: `inline-photo-row`, `dynamic-cell-colors`. `group-collapse` must run before first paint (state-dependent visibility).
- **CLS → green (<0.1)**: remaining 0.0079 cluster is the workflow stepper — `div.scw-ktl-accordion.scw-step-disabled` + `a#scw-step-review-final-proposal.scw-step-action.is-disabled` resizing when `is-disabled` resolves late. Fix would be a `min-width` / `min-height` on `.scw-step-action` (or `.scw-ktl-accordion`) so the disabled-state visual doesn't change the layout box.
- **Checkbox-click INP in field_1957 picker (~408ms)**: already down from 1,544ms via `contain: layout style` on the multi-col container and a narrowed observer scope (commit 721058d). The remaining ~400ms is almost certainly Knack's own change-handler on the connection popover — updating internal form state, re-evaluating validation, refreshing whatever live-value indicator the popover shows. Further reduction would require intercepting / monkey-patching Knack's connection picker handler, which is brittle (Knack-internal surface). Not worth pursuing unless this specific interaction becomes a major daily pain. Diagnostic next step if re-attempted: DevTools Performance recording on a single checkbox click — the call tree will show whether time is in Knack's bundle, style/layout, or something else we can actually reach.
- **Warning — do NOT naively re-try chunking `transformView`**: commit 567d975 split Phase 2 into rAF chunks and regressed INP to 4,400ms in live testing because there's no in-flight guard and `knack-view-render` fires repeatedly on this scene (filter changes, cross-view refreshes from `refresh-on-inline-edit.js`). Multiple `transformView` runs end up overlapping, each stacking its own rAF queue and its own `finalize()` pass. If chunking is attempted again, it needs (a) per-view in-flight guard that cancels or skips concurrent runs, (b) a shared `finalize()` that isn't re-run per overlapping call, and (c) testing under real event storms (filter changes, cell edits) not just first load.

### 6. Tighten ops-stepper "Processing…" pill polling cadence
- **Location**: `src/features/ops-review-pill.js` → `POLL_INTERVAL_MS` (currently `5 * 1000`) and `schedulePoll()` / `pollOnce()` flow.
- **Symptom**: after an Ops action fires (Mark Ready / Request Alt Bid / Publish Proposal), Make's webhook returns `{success: true}` immediately because the scenario also generates a PDF and can't hold the connection for 40+s. The build-SOW page reloads, view_3325's pill shows "Processing X…" with the spinner, and then *waits up to 5s* per poll cycle to detect the underlying fields flipping. Users sit on the spinner longer than the actual Make work takes.
- **Why we can't just wait for the webhook**: PDF generation may exceed Make's 40s webhook-response timeout. Webhook Response module has to fire early; client-side polling has to bridge the gap until the SOW's flag fields actually update.
- **Recommended fix (adaptive)**: poll fast (1.5s) for the first ~15s of the pending window — covers the bulk of cases — then back off to 5s baseline. Plus: when `transform()` first sees a row in pending state on a fresh page load, schedule a 500ms first poll instead of waiting a full interval (handles the "Make finished a hair before reload" case).
- **Cheaper variant**: drop `POLL_INTERVAL_MS` from 5000 to 2000 flat. One-line change. Worst-case detection latency 2s instead of 5s. Knack rate limit is ~10 req/s; 2 fetches per cycle (`view_3325` + `view_3885`) every 2s is comfortably under budget.
- **Why deferred**: this is UX polish on a flow that already works. Ship the simple flat-interval change first if/when it bubbles up as a real complaint; only do adaptive if PDF gen times stay long.

### 7. SOW filter pills above view_3610 (Scope of Work Line Items grid)
- **Goal**: a row in this grid can connect to one or more SOWs via `field_2154` (e.g. the same line item is in `SW-1001` AND `SW-1060`). Currently you have to scroll/scan to figure out which SOW a row belongs to. Add a quick-filter strip above the grid: one pill per unique SOW (label = SW-####), plus a "Show All" pill. Clicking a SOW pill hides rows that don't connect to that SOW; "Show All" resets.
- **DOM contract for `field_2154`**: each cell looks like
  ```html
  <td class="field_2154 ..." data-field-key="field_2154">
    <span class="col-1">
      <span class="69dd0f8333dbe73a5cdfc652" data-kn="connection-value">SW-1001</span><br>
      <span class="69ea62103a04f2f006dde85c" data-kn="connection-value">SW-1060</span>
    </span>
  </td>
  ```
  The 24-hex `class` on each inner span is the SOW record id; `textContent` is the display label. Empty cells have `&nbsp;` only.
- **Where to read SOWs**: prefer `Knack.views.view_3610.model.data.models[*].field_2154_raw` — that's an array of `{id, identifier}` per row, fully reliable. DOM scrape is the fallback if the model isn't populated yet.
- **Where to inject the pill strip**: above the table, beneath the existing `.kn-records-nav` / `Add filters` / per-page block. Look at how `bulk-delete-confirm.js` mounts the moved button cluster on `#bulkOpsControlsDiv-view_3610` for the right insertion-point pattern.
- **Filtering implementation**: the safest approach is row-level `display:none` on:
  - the data row (`tr[data-scw-worksheet="1"]`)
  - the paired worksheet card row (`tr.scw-ws-row` with the matching record id)
  - the paired inline-photo row (`tr.scw-inline-photo-row`)
  Each "logical row" in this grid is actually a triplet of `<tr>` elements — they need to hide together. Group-collapse already coordinates `display:none` on these triplets; mirror its `rowsUntilNextRelevantGroup` pattern. Group headers (`tr.kn-table-group`) should auto-hide when none of their children are visible.
- **Coexistence with group-collapse exclusive accordion**: view_3610 is `exclusive: true`, so only one MDF/IDF L1 group is open at a time. The SOW filter is orthogonal to the group accordion — applying both is "row must be visible per accordion AND match SOW filter." Pills should not flip the accordion state; group-collapse should not clobber the filter when re-enhancing.
- **Sibling to copy from**: `bid-items-grid.js` for header-strip injection idiom; `group-collapse.js` for triplet/row-pairing logic.
- **Stretch**: persist last-selected SOW per view in `localStorage` keyed by sceneId (matches group-collapse's `storageKey` convention). Empty-default = Show All.

### 8. Device worksheet renders broken after add-via-modal redirect to parent
- **Symptom**: when a record is added through a Knack modal that redirects back to a parent page hosting a device worksheet view (e.g. view_3610 on the Build SOWs page), the page loads with malformed worksheet rows: empty `<tr class="scw-ws-row">` shells (id + `data-scw-view-id` set but no `<td>` content), and worksheet card text content extruded into Knack-side `tr.kn-table-group` rows. `scw-acc-count` and Knack's "Showing 1-N of N" both report the correct record count, so the data is loaded — only the DOM transform is wrong.
- **Trigger**: post-modal redirect fires a fresh `knack-view-render.view_3610` while the model is mid-populate. `device-worksheet.js`'s `transformView` runs against an incomplete DOM — the source `<tr data-scw-worksheet="1">` rows aren't fully populated yet, so `card` comes back empty, the wsTr is appended without content, and Knack's grouping then buckets the empty wsTr's row identity into surrounding group headers using whatever neighbouring text it finds.
- **Workaround**: hard-reload the parent page after a modal-add redirect. Subsequent renders are correct because the source `<tr>`s are fully present before `transformView` fires.
- **Suspected fix shape**: in `device-worksheet.js`, before building each wsTr, verify the source `<tr>` actually contains the cells the card needs (e.g. `tr.querySelector('td.field_XXXX')` returns a populated cell, not just `&nbsp;`). If not, skip and let the next `knack-view-render` retry. Add an in-flight guard so a second `transformView` doesn't run on top of an in-progress first pass — see Known Issue #5's warning about chunked `transformView` regressing under event storms (filter changes, cell edits, redirects all stack).
- **Related**: same root class as #5 (perf follow-ups). The chunked-transform attempt referenced in #5 also produces incomplete DOM under event storms; the fix here would help both.

### 9. L1 accordion theming system needs a rethink (HIGH PRIORITY)
- **Status**: Multiple attempts to "just change the L1 colour" on the device worksheet have all looked half-painted — a "color + CSS" tweak isn't a one-property change because the L1 styling is wired into a small system with several coupled pieces.
- **What's coupled**:
  - **Per-row accent variable.** `group-collapse.js` sets `--scw-grp-accent` and `--scw-grp-accent-rgb` on each L1 `<tr>` in JS (orange default `#ed8326`, or HSV-extracted colour from `extract-hsv-color.js`, or a per-view override from `VIEW_OVERRIDES` like `view_3374` `#124E85`, `view_3475` `#5F6B7A`). Background, left border, chevron, hover background, bottom border, and the bridge rule on the *content row beneath* the header all read the same variable.
  - **Bridge to content rows.** `tr:not(.kn-table-group) + tr > td:first-child` continues the accent left border so the worksheet card looks like one unit with its header. `.scw-ws-card` border-top is also retinted to match. Drop the accent on the header without retinting these and the card visually detaches.
  - **Accordion + scene-tweaks layering.** `VIEW_OVERRIDES` in `group-collapse.js` sets per-view L1 backgrounds (`view_3374`, `view_3325`, `view_3331`, `view_3475`). These ride on the variable system. A flat-slate rule with `!important` clobbers them and they go undifferentiated.
  - **L1 ↔ L2 contrast.** L2 is hardcoded `#0f4c75` text on `#f8fafc`, designed to sit *under* the orange-tinted L1. Slate L1 + slate-blue L2 reads as one undifferentiated band — visually loses the hierarchy.
- **What we want**: a clean, named theming surface (e.g. `data-scw-l1-theme="comparison-grid"` on the view, or a token map `L1_THEME_TOKENS`) that bundles all the coupled pieces (bg, hover, accent, chevron, bridge, card top-border, L2 contrast adjustment) so swapping themes per view is a single attribute / single config object change instead of nine coordinated CSS edits. Should preserve existing per-view overrides via the same surface.
- **Sibling to copy from**: `bid-items-grid.js` design tokens; `proposal-grid.js` for per-view theming entry points. The bid-review comparison grid (`src/features/bid-review/styles.js` lines 468–550) is the visual target some users prefer.
- **Why high priority**: every time someone wants to tweak L1 visuals on a single view (which is a common request), we either ship something half-painted or punt. The current system is the bottleneck.

### 10. Custom photo-edit modal to replace Knack's default edit page
- **Status**: deferred — bigger scope than the original "just style it" framing. Currently when a user clicks a thumbnail in `.scw-inline-photo-card`, `inline-photo-row.js:1236` (and the empty-card click handlers at lines 1262/1271) calls `editPhotoHash(id, viewId)` then `navigateToHash(h)`, which routes Knack to its own edit page (`#…/edit-doc-photo3/<id>`, `edit-doc-photo2`, `edit-photo`, etc. — slug varies by view). That page is ugly and tears the user out of the worksheet flow.
- **Direction**: build a custom popover/modal in the `qa-popover.js` style rather than restyle Knack's page. Less fighting Knack's machinery — Knack re-renders aggressively and validation/save flow is theirs, so "make their form look like a popover" turns into a months-long cat-and-mouse with their CSS.
- **What the modal needs to surface**:
  - Image preview (large)
  - Photo type chips (`field_2445`)
  - Required toggle (`field_2446`)
  - Photo-level notes (likely `field_114` — confirm before building)
  - QA fields the qa-popover already edits (`field_2859` status, `field_2860` client signoff, `field_2861` notes) so PMs don't bounce between surfaces
  - Footer: `Cancel | Replace Image | Save`
- **Save path**: view-based PUT, same trick qa-popover uses. qa-popover's `PIC_SAVE_VIEW = view_3937` is the natural reuse target — needs `field_771` (img), `field_2445`, `field_2446`, `field_114`, plus the QA fields all present on that view before the module can write to them. Either extend `view_3937` or stand up a dedicated DOC_photos save view on the deploy scene and tell the module which to use.
- **Image replacement**: v1 punt — modal handles type/required/notes/QA inline, `Replace Image` button deep-links to the existing Knack edit page (one click out, but only when the user actually needs to swap the binary). v2: pipe the binary through the existing Make bulk-upload webhook (`CONFIG.MAKE_PHOTO_UPLOAD_WEBHOOK`) so the swap stays in-modal, then PUT the returned file id back.
- **Intercept point**: `inline-photo-row.js:1236` (and the empty-card branches at 1262/1271). Bind the new modal's `open()` before the `navigateToHash(editPhotoHash(...))` call; if the modal can't open (e.g. no save view configured, or fields missing) fall through to the existing navigate so the feature degrades gracefully.
- **Sibling to copy from**: `qa-popover.js` — same modal scaffold, save-view contract, and field-mapping shape. Inject CSS once, build the form in JS, snapshot initial state to detect changes, save through Knack's view-based PUT endpoint.
- **Why deferred**: each piece is small but the dependency chain (save view setup → modal scaffold → upload pipeline) deserves a focused pass instead of being squeezed alongside other worksheet work.

### 11. Drop Prefix snippet — role-based visibility filtering
- **Status (updated 2026-07-14)**: the Builder copy of the snippet was lost/overwritten;
  reconstructed + enhanced as **`knack-snippets/drop-prefix-options.snippet.js`** (now the
  version-controlled source of truth — fill in the two TODO constants, Drop Prefix object
  key + label field key, then paste into Builder). Catalog entries now carry
  `subVisible` (`field_2439`) and `salesVisible` (`field_2440`) booleans.
- **Shipped**: the survey/bid page Prefix picker (`field_2361`, worksheet-v2/init.js)
  hides entries with `subVisible === false`; entries without the flag fail open. The
  internal pickers (`field_2240`) and the ops-side CR-modal prefix list stay unfiltered.
- **Still deferred**: the sales-page filter (`salesVisible`) — needs the sales scene-id
  mapping (below).
- **What's needed**: when we build the sales and subcontractor pages we'll want the picker to honor two existing visibility flags on the Drop Prefix object:
  - `field_2440` — **Sales-visible** (Yes/No). Filter out records where this is No when the loader runs inside a sales scene.
  - `field_2439` — **Subcontractor-visible** (Yes/No). Filter out records where this is No when the loader runs inside a subcontractor scene.
- **How to scope**: cheapest path is to detect the scene class on `document.body` (e.g. `scene_1140` = sales build SOW vs. subcontractor scenes have their own ids) and union the right filter into the snippet's `filters=` query before the fetch. Internal/PM scenes get the unfiltered list.
- **Why deferred**: we don't have the sales / subcontractor scene ids fully sorted yet, and the filter is dead weight on internal pages. Land the scene-id mapping in the same pass.

### 12. De-fragilize the `field_1957` ↔ `field_2197` cascade — canonical side + read-only mirror + reconcile sweep (HIGH PRIORITY)
- **Why this exists**: the Connected Devices (`field_1957`, parent NVR/switch → children) ↔ Connected To (`field_2197`, child → parent) cascade has been a recurring, *intermittent* source of "only SOME downstream devices get the reciprocal write" bugs (see git history: `e3cf88d`, `4b34e4e`, `50acdaa`, `9e89a6f`, `7c36e7c`, `2b9a816`, and the converging-verify fix `82d132d`). Each fix patched a different **symptom** (stale forward list, refetch race, remove-knocks-out-siblings, rate-limit tail) but never the **root**: it's a *denormalized bidirectional* relationship maintained **client-side over a rate-limited API with no transaction and no self-healing**, so dropped writes accumulate drift and the next edit's diff starts from a wrong baseline. The pile of defensive layers (pre-union + authoritative-ids + kept-repair + converging verify + concurrency queue) is the smell — five hopeful mechanisms instead of one correct one.
- **Locked constraints (decided 2026-06-11)**:
  - **The two-field split is a hard Knack limitation** — they MUST stay two separate fields. Collapsing into one auto-synced Knack connection is OFF the table, so the cascade has to exist.
  - **No Make.** Server-side cascade via a Make scenario is rejected (too slow). The cascade stays **client-side**.
- **Chosen direction**: **make `field_1957` (Connected Devices) the single canonical/editable side, and make `field_2197` (Connected To) strictly DERIVED + READ-ONLY.** This kills the bidirectional ambiguity (which copy is truth *this millisecond*) that's the actual root of the fragility — every edit flows one way (parent's `field_1957`), and `field_2197` is only ever computed from it.
- **Plan**:
  1. **Make `field_2197` non-editable in every UI surface.** In worksheet-v2, the cam/reader cards render it editable via `detailConnection(rec, viewKey, 'field_2197', 'Connected Device', …)` (`worksheet-v2/card.js` ~lines 1164/1259) → the generic `[data-scw-ws-v2-conn]` click handler (`worksheet-v2/init.js:809`) opens the picker. Render it as a plain read-only display value instead (drop the `data-scw-ws-v2-conn` hook so the handler skips it). Follow the repo's read-only convention: fully readable, **white background**, `pointer-events:none`, no graying/opacity. Audit v1 surfaces too (`device-worksheet.js`, `connection-picker.js`) for any inline `field_2197` edit and lock them the same way.
  2. **Retire the inverse cascade.** Once `field_2197` is only ever written BY the cascade (guarded by `ownPuts`), the `-recip` handler in `mirror-connection-sync.js` (the "user edited a child's `field_2197` directly → move child + accessories to new parent's MDF" path) is dead — its only trigger was a user edit. Remove it (and re-home the MDF/accessory follow-on it did into the forward `field_1957` add-child path, which already sets the child's `GROUPING_FIELD`). Keep the `field_1946` MDF-move handler (`-mdf` / `maybeClearCrossMdfConnection`) — that's orthogonal.
  3. **Add a client-side reconcile SWEEP (the self-healing piece that's missing today).** On `knack-view-render` of the MODEL_ONLY views, derive the correct `field_2197` for every child from the forward `field_1957_raw` map (truth = `field_1957`), diff against each child's actual `field_2197`, and queue idempotent repair PUTs for any mismatch through the existing `knackPutKeepalive` queue. This makes accumulated drift **self-correct on load** instead of compounding. Guards: skip while `SCW.mirrorConn.isCascadeInFlight()`, debounce, suppress own PUTs via `ownPuts`, and `console.warn` (don't auto-"fix") the genuinely-ambiguous case of one child claimed by two parents' `field_1957` (since `field_2197` is single-connection — that's an inconsistency in the canonical side itself).
  4. **Then collapse the defensive layers into ONE op.** With a single editable side + the sweep, fold pre-union / kept-repair / converging-verify into one `reconcile(parentId, selectedIds)` that the picker calls and the sweep reuses. **Keep the concurrency-capped + retry queue** — that one is legitimately necessary (Knack's ~10 req/s silent-429 limit). Retire the rest.
- **Interim state**: the converging-verify + unconditional kept-repair fix (`82d132d`) is the current safety net and **stays until this lands** — it makes the existing path converge, but it's still symptomatic. Don't remove it before steps 1–3 are in.
- **Sibling to copy from**: `mirror-connection-sync.js` (`knackPutKeepalive` queue, `findRowsPointingTo`, `getModelRecords`) for the sweep; `worksheet-v2/card.js` read-only field rendering + the repo's locked-field convention (white bg / `pointer-events:none`) for step 1.
- **Progress (2026-06-12)**: applied the same "the child's back-pointer is authoritative" principle to the *accessory* denormalized pair (`field_2464` child→parent ↔ `field_1958`/`field_2207` parent→children). worksheet-v2 mounting-hardware chips now read **only** each accessory's own `field_2464` (`worksheet-v2/card.js` `detailMountingHardware`), so a stale parent forward-list can neither hide an accessory (the "two same-product accessories, one shown" bug) nor ghost a re-parented one. The canonical-side steps 1–4 for `field_1957`/`field_2197` are **not** done yet. Backlog #1 finding #3 (clear the `field_1957`↔`field_2197` reciprocal on device delete) folds into this item.
- **Progress (2026-08-03) — STEP 1 SHIPPED**: `field_2197` is now read-only in every UI surface. worksheet-v2: both `detailConnection(..., 'field_2197', ...)` call sites (cam detail + sales detail, `worksheet-v2/card.js`) pass `readOnly=true` (no `data-scw-ws-v2-conn` picker hook), and the `field_2197` conn-single entries were removed from `bulk.js` `FIELDS.cam` / `SALES_FIELDS.cam`. v1: the three `nativeEdit` configs in `device-worksheet.js` flipped to `readOnly`. Knack-native surfaces: new `src/features/connected-to-readonly.js` (global) kills grid inline edit on `td.field_2197.cell-edit` (CSS pointer-events + capture-phase blocker) and locks `#kn-input-field_2197` in Knack edit/create forms per the locked-field convention, with a hint pointing at the parent's Connected Devices picker. Display side already derives from the authoritative union (forward `field_1957` ∪ `field_2197` back-pointers) in worksheet-v2 (`init.js` `detailConnectedDevices` union) and bid-review-v2 (`transform.js` `connDeviceUnion`). The survey pair (`field_2380`↔`field_2381`) was deliberately NOT locked. Same-day follow-up: the INSTALL object's back-pointer `field_2821` (Connected To, derived from parent `field_2820`) got the same treatment — worksheet-v2 install cam detail now read-only, `connected-to-readonly.js` covers both fields on Knack-native surfaces. Steps 2–4 (retire `-recip`, reconcile sweep, collapse defensive layers) still pending — the sweep (step 3) is what self-heals already-drifted records.

### 13. Proposal PDF too large — Make reads `html` (raw Site Maps) instead of `htmlPdf` (resized)
- **Symptom**: published proposal PDFs are ~5× too big (observed 7.5 MB). The large images embed as full-size lossless PNG (`FlateDecode`) instead of resized JPEG (`DCTDecode`).
- **Root cause (NOT a code regression, NOT insufficient downsampling)**: `buildPublishPayload` (`proposal-pdf-export.js:3957`) intentionally ships two HTML variants — `html` (snapshot-safe: **raw full-size** Site Map URLs, because the weserv proxy URL is stripped by Knack's `field_2680` rich-text sanitizer) and `htmlPdf` (the **resized** variant: weserv 2000px JPEG). The code comment states it outright: *"Make's PDF step should read `htmlPdf`. Until the Make scenario is pointed at `htmlPdf`, the PDF uses the raw (larger) images."* The May-25 snapshot/PDF split landed `htmlPdf`, but the Make scenario was never repointed.
- **Fix (Make-side, not code)**: point the HTML→PDF generation module's HTML input at the payload's **`htmlPdf`** field instead of **`html`**. Leave the `field_2680` web-page write reading `html`. Expected drop: ~7.5 MB → ~1.4 MB.
- **Optional code lever**: tighten `proxyResize: { w: 2000, q: 80 }` (`proposal-pdf-export.js:134`) if still too big after repointing.
- **Confirmed 2026-06-12** by image-decoding a May-25 PDF (all DCTDecode/JPEG, 1.6 MB) vs a Jun-11 PDF (FlateDecode/PNG at 2400px wide — the proxy caps at 2000px, so the 2400px proves the proxy was bypassed = raw original embedded).

### 14. Warning: hardware with a DEFAULT accessory but NO accessory child record
- **Goal**: surface a warning (worksheet-v2 cards + bid-review-v2 comparison chips) when a line item's **product is configured with a default accessory** (default mounting hardware) but the line item has **zero accessory child records** (no record whose `field_2464` points back at it). Today the only accessory warning is "wrong accessory" (`bracket`, from the parent's `field_2244` match-check spans) — a device that should have a mount but has NONE attached is silent.
- **Why deferred (2026-06-12)**: the "product → default accessory" config is **not client-side today**. The loaded views carry the line item's actual accessories (`field_2464` back-pointers) but nothing that says what the product *should* have by default — so detection needs a new data source first. Flagged as too complex to troubleshoot alongside the current work; parking it here.
- **Detection shape**: per device row → resolve its product (`field_1949`/`field_2627`) → look up "does this product have default accessory config?" → if yes and no loaded record's `field_2464` points at the row, flag it.
- **Data-source options for the product → default-accessory map**:
  - Extend the Builder snippet pattern (`window.SCW.productBucketMap` in CLAUDE.md "Out-of-bundle Knack Builder snippets") with a `productDefaultAccessoryMap` — same paginated objects-API fetch, exposing product id → default-accessory product id(s). Cheapest, but adds cold-load weight.
  - Or a hidden Knack view exposing the Products grid with the default-accessory connection column, scraped like other MODEL_ONLY views.
  - `worksheet-v2/prefill-accessory-parent.js` and `bulk-add-mounting-box.js` are the closest existing consumers of accessory-default behavior — check what they key off before inventing a new source.
- **Where to wire it**: `worksheet-v2/warnings.js` — add a 4th TYPE (e.g. `noAccessory`) alongside `photos`/`disconnected`/`bracket`; the analyzer already walks the loaded records, and bid-review-v2's chips (`bid-review-v2/warnings.js`) reuse the same TYPES/ICONS, so both surfaces light up from one implementation. Follow the per-type color convention (photos=indigo, disconnected=rose, bracket=amber — pick a distinct 4th).
- **Watch out**: only flag buckets where a default accessory is meaningful (cam/reader primarily); services/assumptions/accessory rows themselves must be exempt. And a product with default accessory config but the user *deliberately* removed the mount may need an opt-out, or the warning becomes noise — consider counting it only when the row has NEVER had an accessory vs. has one deleted (probably not distinguishable client-side; accept the noise or keep it informational-severity).

### 15. worksheet-v2 pipeline is NOT config-driven yet — generalize all field reads through `cfg.fields()` (HIGH PRIORITY)
- **Why this exists**: the v2 worksheet config (`worksheet-v2/config.js`) advertises a clean logical-name → `field_XXXX` resolver (`SCW.worksheetV2.cfg.fields(viewKey)`) and a `DEFAULT_FIELDS` map, implying a new deployment is "just a config entry." **It isn't.** The pipeline modules overwhelmingly read **hardcoded SOW literals** instead of resolving through `cfg.fields()` — ~320 `field_XXXX` references across the module (`card.js` ~87, `init.js` ~71, `bulk.js` ~69, `groups.js` ~13, `warnings.js`/`picker.js`/`summary.js` ~9 each, …). `DEFAULT_FIELDS` is effectively documentation; the code ignores it. This is why `view_4093` (install) is `enabled:false` ("render-side money-column suppression + QA surface not ported") and why the survey worksheet (`view_3505`, added 2026-06-16) had to take the **Hybrid** path (survey-specific card branch + `moneyMode:'survey'`) instead of a pure config entry.
- **The real goal (decided 2026-06-16, deferred)**: route **every** per-record field read in the pipeline through `var F = ns.cfg.fields(viewKey)` so `buildCard` and friends become genuinely object-agnostic. Then a new object (survey, install, future sales/sub pages) is a config entry only — no card fork, no `moneyMode` per-object branch sprawl.
- **Why it's behavior-preserving (low risk if done right)**: `DEFAULT_FIELDS` already maps each logical name to the EXACT literal the code uses today, so swapping `readField(rec, 'field_1949')` → `readField(rec, F.product)` resolves to the same key for the 3 live deployments (build-SOW `view_3962`, sales `view_3586`, bid-review `view_3921`). Verify each swap by `git diff` of the built bundle being inert for those views.
- **Scope / order**: start with `card.js` (the single `buildCard` seam — biggest payoff), then the per-record readers in `warnings.js` / `photos.js` / `edit.js` / `bulk.js` / `groups.js` / `summary.js` / `sort.js`. `bucketIdOf`/`bucketCategoryOf` need an optional `viewKey` param (default `field_2219`) so the bucket field resolves per-object (survey = `field_2366`). Money model: replace the `moneyMode:'sales'`/`'survey'` branches with a config-described money column set once reads are generic.
- **Until then**: every new object needs a Hybrid card branch + careful field map (see the `view_3505` entry in `config.js` for the pattern). Each Hybrid we add is more duplication this generalization will later collapse — so prioritize it before a 4th object lands.

### 16. Survey Line Items need a parent/child (accessory + connection cascade) relationship
- **Status**: noted 2026-06-16 while building the v2 survey device worksheet (`view_3505`). The **Survey Line Item** object currently has **no** accessory parent/child denormalization and **no** mirror-sync cascade — unlike the SOW Line Item object, which has Connected Devices (`field_1957`) ↔ Connected To (`field_2197`) kept aligned by `mirror-connection-sync.js`, plus accessory `field_2464` (child→parent) ↔ `field_1958`/`field_2207` (parent→children).
- **What survey HAS today**: `field_2380` (Connected Devices, multi, on NVR/switch) ↔ `field_2381` ("Connected To", single, on cam/reader). **Correction (2026-06-16):** these ARE backed by a mirror-sync cascade — `mirror-connection-sync.js` registers a `createMirror({ VIEW_ID:'view_3505', TRIGGER_FIELD:'field_2380', CONNECTIONS_FIELD:'field_2381' })` instance (grouped by `field_2375`). The worksheet-v2 survey Connected Devices/To pickers route PUTs through view_3505 so it fires, same as the SOW `field_1957`/`field_2197` pair. What survey still LACKS is the **accessory** parent/child relationship — no accessory→parent field (`field_2464` analogue) and no `field_1958`/`field_2207` forward array — so the v2 survey card renders **no** mounting-hardware/accessory UI and maps no `accessories`/`children`/`parent`/`accessoryMatch` logical slots (see the `view_3505` config entry + card branch).
- **What's needed (future)**: when the survey object gains the accessory relationship (+ a mirror-sync analogue for `field_2380`↔`field_2381`), map it into the same worksheet-v2 logical slots (`connectedDevices`/`connectedDevice`/`accessories`/`parent`/`children`). At that point it becomes config-only IF Known Issue #15 (full generalization) has landed; otherwise it needs the same Hybrid accessory-UI port the SOW card already has.
- **Watch out**: don't assume writing one survey connection side updates the other — there's no cascade today, so they can drift exactly like the SOW pair did before `mirror-connection-sync.js`. Building the cascade should follow the canonical-side direction decided for the SOW pair (Known Issue #12), not re-create the bidirectional-ambiguity fragility.
- **Progress (2026-10-28) — `field_2416` is now REL_parent (child → parent)**: the survey object's old `REL_accessories`
  (`field_2416`, parent → children, multi) was EMPTY on all 14,257 survey items and was reworked in Builder into
  **REL_parent**: each Survey Line Item connects with ONE Survey Line Item (its parent), a parent with many — the survey
  twin of the SOW's `field_2464` ("REL_accessories mirror field"). Read it the way worksheet-v2 reads `field_2464`: the
  child's own link is the truth, children are derived; there is no forward list to keep in sync. Why it was empty: both
  survey-create scenarios — 04.04 "SURVEY CREATE | create survey request on pending survey" and "00.00 Request K2 Bid |
  create Survey …" (identical item block, same module ids) — skipped the Mounting Hardware bucket in the SOW-item search
  [63] (`field_2219` does not contain `594a94536877675816984cb9`), so no bracket ever reached a survey (0 of 14,257), and
  their accessories pass (route 3 of router [66], [107]–[117]: the parent's `field_2416` from the SOW's forward list
  `field_2207`) found nothing to link. **Patched blueprints delivered 2026-10-28** (import INTO each scenario so the hook
  stays): [63] keeps only the License exclusion and its limit goes 100 → 1000 (SOW lines past the cap silently never
  reached the survey); route 3 is a parent pass — [107] aggregates SOW lines that have a `field_2464` parent (feeder 61,
  so it runs after every item for that SOW exists, like the network pass), [110] finds the accessory's survey item, [113]
  its parent's (`field_2404` = the parent SOW line, same request), [116] writes `field_2416` = that parent on the
  accessory; [111]/[112]/[115]/[117] removed ([117] lowercased the accessory's stored product name and cut it at
  "for the"); [210]'s mounting-list text splits on `" for "` (was `"for"`, which cut "Platform"). [65] also SEEDS the SOW's
  estimates now (decided 2026-10-28: "SOW estimates SHOULD seed the survey"): drop length `field_2367` ← SOW `field_1965`,
  conduit `field_2368` ← SOW `field_2035`; mounting height has no SOW source and stays the sub's. Photo slots need no
  change: every create path (04.04 / K2 [162]–[163], 06.04 [35]–[40] / [67]–[72]) seeds survey-phase photo requirements
  for ANY new item whose product has a deliverables schema, so brackets get slots the day their product asks for them.
  **06.04 and 06.02 patched the same day** (see Known Issue #26). **04.01a** "SURVEY CREATE | Survey Requested → Already
  validated | Not Validated → Create Survey Records" carries the SAME item block (identical module ids, only [61]'s SOW
  source differs) and got the same patch; its legacy quote → SOW path also missed the parent on the Other Equipment
  branch's mounting lines ([296] now sets `field_2464` = {{294.id}}, like [277] / [289]). **06.03** "Create NEW SOW to
  match Bid" needed only de-duplication: a bracket now reaches the new SOW both as its own matched bid line ([52]) and
  through its parent's `field_2207` list ([58]) — both writes are `distinct(add(…))`; bid-only accessory lines would
  land without a parent, but none exist until 05.01 creates accessory survey items. Pre-existing, not touched: 06.03's
  default-assumptions route ([64]–[69]) lost its create/update modules 67 / 68, so it adds nothing to the new SOW. **Survey worksheet (bundle, same day)**: view_3505
  maps `parent: 'field_2416'` (worksheet-v2/config.js). A Require Sub Bid = No accessory folds under its parent card, whose
  Mounting Hardware line lists the linked accessory records as read-only chips (card.js `detailMountingHardwareRO`; the
  stored `field_2463` text only when none is linked; `accessoriesSig` in the card signature repaints the parent when one
  is linked), a priced one sits beside it in the parent's MDF/IDF,
  and one whose parent is not loaded lands in "Orphaned Accessories" — where EVERY bracket lands without the mapping or
  without the column (**Builder: `field_2416` must be a column on view_3505**; groups.js warns in the console when it is
  missing). The catalog's wrong-accessory warning is off on `noAccessories` views (warnings.js — the sub cannot act on
  it), and `accessoryFollow: ['bid', 'mdfIdf']` makes a Bid or MDF/IDF edit on a parent carry its accessories (bulk.js
  `propagateToAccessories` in the bulk modal, `followParent` for the card's per-row pickers — capped retry queue; a
  cleared bid carries a survey note so survey-bid-validate's gate passes). Test:
  `tests/worksheet-v2/test-survey-accessory-fold.js`. **Pending**: 05.01 (survey add) still creates Materials accessories
  as SOW line items; the line-item bid PDF will read `field_2416` when it is rebuilt — until then brackets print in
  view_3550's Mounting Hardware section. **Backfill**: not a blanket Update. 06.04's Update also takes off the bid every
  item whose SOW line is not on that SOW (the reconcile grid's "Not on this SOW" rows — 1,148 such items across 367
  requests in the 2026-10-28 export, which carries no bid status, so open and closed alike) and re-copies the SOW's drop length over the sub's;
  existing surveys pick their brackets up on their next real Update. Pre-existing, not touched: 04.04's contact branch merge [174]
  still maps a deleted module 176, so a POC with no matching contact passes no contact id on.
- **Survey card Parent is EDITABLE (2026-10-28 — "these items show up as orphaned on the SVS side and I
  don't have a way to relink")**: `card.js buildDetail_survey` leads the connection column with a Parent
  picker on every default-category row that is not Networking / Headend (never a camera, service,
  assumption or license), and always once a parent exists so it can be re-pointed or cleared. It rides the
  generic parent branch in `init.js` (`fieldKey === fields.parent`): candidates = the survey's primary items
  (not the row itself, not an accessory), grouped by the view's OWN MDF/IDF field (`field_2375` — the picker
  default reads the SOW's `field_1946`, under which every survey item sank to "No MDF / IDF"); the picker
  PUTs `field_2416` through view_3505 (inline-editable there, checked in the schema); a pick copies the
  parent's Bid + MDF/IDF onto the accessory (the view's `accessoryFollow` — the rule `bulk.js followParent`
  applies when the PARENT is edited) and writes NOTHING on the parents: an object that maps neither
  `children` nor `accessories` has no forward list (the branch used to default to the install key
  `field_2852`; the install entries map it explicitly, so they are unchanged). The SOW pair is untouched
  (SOW + MDF/IDF inherit, `field_2207` rewrite). **Un-parent (same day, "need to be able to also
  un-parent")**: a priced accessory's own card clears through the picker's "(no selection)" row; a FOLDED
  (Require Sub Bid = No) accessory has no card, so its chip on the parent's read-only Mounting Hardware line
  carries the SOW chip's unlink (`detailMountingHardwareRO`, gated by the view config's `accessoryRelink:
  true` — survey only; install / CO surfaces keep inert chips). The init.js unlink handler is generalised
  over the view's `parent` / `children` keys: it clears the accessory's pointer through the view and rewrites
  the parent's forward list only where one exists (SOW `field_2207`); the accessory keeps its Bid + MDF/IDF
  and lands in "Orphaned Accessories". Test: `tests/worksheet-v2/test-survey-parent-relink.js` — it drives
  the real `init.js` under jsdom (deferred mount neutralised, picker stubbed), the first test to load it;
  copy its harness for other init.js handlers.
- **Switched-off routes (found 2026-10-28)**: Make's per-route "disabled" flag survives an import, and the patches kept
  the flags they found. In the exports, the routes the accessory work rewrote were OFF: 04.04 / K2 / 04.01a router [66]
  route 3 (the parent-link pass) and router [109] route 0 inside it — so new surveys got brackets with no REL_parent —
  and 05.01 routes 0 / 1 of routers [49] and [131] (picked + default accessories; off because they made stray SOW lines).
  The "(… routes on)" blueprints switch exactly those on and change nothing else. Left as found: 06.02 router [68] route 0
  (route 0's update copies the parent's MDF onto its SOW accessories — harmless, not needed now that brackets ride their own
  bid lines); 06.02 router [73] route 3 (route 1's network pass — **do not switch on**: [133] keeps only the NVR's current
  connections that are on THIS SOW, so a shared NVR loses its other-SOW cameras while they still name it in field_2197; it
  only adds; a camera moved to another NVR stays listed under the old one. It is also redundant: route 0's own network
  pass, router [20] route 3, is on and runs for the page's action); 06.03 router [20] route 5 ([63]: REPLACES the bid
  package's REL_SOW `field_2387` with the new SOW — the bid stops being the old SOW's soft default and 06.04's Update
  from the old SOW can no longer find it; the bid still shows on the old SOW's grid while it prices items there). Scan an
  export for `"disabled": true` on route objects before reasoning about what runs.
- **view_3505 hid every bracket (found 2026-10-28)**: its Builder source filter carried two "match at least one" groups —
  (MDF/IDF not blank OR bucket is not Mounting Hardware) AND (MDF/IDF blank OR bucket is not Mounting Hardware) — which
  together read "never Mounting Hardware". With brackets now on surveys the user removed both groups; the grid's own
  "connected to this page's SURVEY_request" scope is the only filter it needs. A Mounting Hardware filter on any other
  survey-item grid (the bid items grid view_3550, …) hides brackets the same way.
- **05.01 "+ Add Survey/Bid Item" (patched blueprint 2026-10-28, "… (accessories on the survey)")**: its accessory branches
  were the SOW scenario's, never adapted — picked (`field_2206`) and default (`field_2236` "add by default for these
  products") accessories were created as SOW line items (object_105) with SOW-object reads off the survey item (no SOW, no
  MDF), then [47] / [79] / [137] / [143] updated object_105 using the new SURVEY item's id. And the router's inbound filter
  ("create accessory items": `field_2206_raw` exists) gated the default accessories AND the parent's photo slots on the sub
  having picked an accessory. Now, on both parent paths ([5] qty-1 under router [49]; [130] qty>1 under [131]): the gate
  moves to the picked iterator; picked extras ([35] / [134], skipping any that are also the parent product's defaults) and
  defaults ([76] / [140]) are created as object_114 items — request, the parent's MDF/IDF and bids, product, bucket, default
  labor + description, Require Sub Bid from the product, `field_2416` = the parent; qty = parent qty (picked) / parent qty x
  the product's default quantity `field_74` (defaults, as 06.02 sizes them); the object_105 aggregators / variables /
  updates are gone; a new route 3 searches the parent's accessories once, then writes the parent's mounting list
  (`field_2463`, the 04.04 / 06.04 format) and seeds survey-phase photo slots for accessory products with a deliverables
  schema (the rule route 2 applies to the parent). **Photo schema field**: the product's Deliverables Schema connection is
  `field_2321` (CONFIG_deliverables schema) — what 04.04 / K2 / 04.01a / 06.04 read. `field_2220` (FLAG_deliverables
  schema) no longer exists on the product object (confirmed 2026-10-28), yet 05.01's photo-slot routes read it, so items
  added through "+ Add Survey/Bid Item" never got survey photo slots. The "… (accessories + photo schema)" blueprint reads
  `field_2321` in all four schema lookups ([190] / [197] parents, [232] / [241] accessories). Every scenario now reads the
  same field. `bucket-field-visibility_add-product.js` (view_466) still lists the deleted `field_2220`, which is inert.
- **06.02 Sync SOW to match Bid (patched blueprint 2026-10-28, "… (survey accessories)", built on the bracket-safe import)**:
  without it a sub-added camera would reach the SOW with its catalog default bracket ([91]–[100]) AND its survey bracket as
  a second, parentless SOW line. [87] CREATE now skips bid items with a REL_parent; [93] takes the product's Require Sub Bid
  (blank, the default showed as its own row and a non-mounting default fell to the REMOVE sweep); a new route on router [69]
  after the create/update/remove pass ([153]–[167]) takes each bid item with a REL_parent and no SOW line whose parent is on
  the SOW: a default of the parent's product is linked to the SOW line [93] made under that parent (`field_2464` + product +
  this SOW; survey `field_2404`, SOW `field_2630`, photos); an extra gets its own SOW line with `field_2464` = the parent's,
  is linked, and joins the parent's `field_2207`. A default the search cannot find (removed from the SOW meanwhile) stays
  unlinked and the next 06.04 Update takes it off the bid. Import 06.02 before 05.01.
  **Both paths run (found 2026-10-28)**: the reconcile page's "Update SOW to match this bid" sends actionType
  `package_copy_to_sow`, so router [69] runs route 0 (the page's updates / creates / removals lists, labelled "OLD WAY" but
  live) and then route 1 (searches the bid). The "(survey accessories v2)" blueprint closes route 0 too: [168] reads the
  bid line's survey item and router [43] creates only lines with no REL_parent; [46] (route 0's default accessories) takes
  the product's Require Sub Bid; the accessory pass finds a default's SOW line by parent + product and puts it back on this
  SOW (route 1's REMOVE runs before the pass and takes off a non-mounting default that requires a sub bid). Route 0's
  removals still come from the page's list (bid-review/actions.js skips licenses and accessories of a covered parent only),
  so SCW-provided items an older bid never carried are listed for removal in the confirm modal.
- **06.03 Create NEW SOW to match Bid (patched blueprint 2026-10-28, "… (accessory links)", built on the no-double-links
  import)**: route 1 of router [20] ([18] -> [19] -> [29]) creates a SOW line for each bid-only record in the bundle's
  `orphanBidRecords` payload (bid-review/actions.js) with no parent link and a blank Require Sub Bid. A new route right
  after it ([70]–[77]) re-reads each bid-only record's survey item (its `field_2404` was just set by [29]; REL_parent
  `field_2416`): every one gets `field_2479` = the survey item's `field_2478`; an accessory whose parent has a SOW line
  gets `field_2464` = that line and joins its `field_2207`. No bundle change — the payload already carries `bidRecordId`.
  (The all-packages builder can list one survey item once per package cell; the per-bid "+ Create new SOW" sends one.)
- **Still open**: 05.01's equipment route iterates the picked MDF/IDFs ([169]
  over `154.MDFs`), so Other Equipment / Materials added with no MDF/IDF (optional in the modal) may create nothing —
  untested.

### 18. Pre-bundle flash on gated scenes — raw scene paints before the bundle's CSS exists
- **Symptom (scene_1116, likely all NO_KTL_SCENES)**: on load the raw Knack views paint for ~a second, THEN the scene-load veil/spinner appears, then the styled reveal. All in-bundle veil work (scene-tweaks.js `scw-scene-ready` gating, 2026-07-07) only helps AFTER the bundle executes — the first paint races the bundle download and wins.
- **Root cause**: `knack-snippets/ktl-loader-gate.snippet.js` calls `callback()` immediately on gated scenes, letting Knack render while `dist/knack-bundle.js` is still downloading in parallel (loaded separately by the Builder JS). Until the bundle lands, none of its injected CSS (veil, v1 cutover hides, hide-data-source views) exists.
- **Fix direction (Builder-side)**: in the gate snippet's `skip` branch, load the CDN bundle FIRST (LazyLoad is already available there), then call `callback()`. SHA-pinned jsDelivr is immutable + browser-cached, so warm cost is small. Needs a guard so the Builder JS's existing bundle loader doesn't double-load. Update the snippet file in `knack-snippets/` and re-paste into Builder.
- **Status**: parked 2026-07-07 mid-testing ("we'll come back to this") after the in-bundle reveal gating (quiet-window + transform markers incl. `#scw-step-initiate-install`) fixed the post-veil flashes.
- **2026-10-20**: KTL has since been removed from the app entirely and the loader-gate snippet is retired (kept in `knack-snippets/` for history). Whatever Builder boot code loads the bundle now, the fix shape is unchanged: load the CDN bundle before letting Knack render.

### 19. Delete the dead v1 bid-review GRID code (decided 2026-07-14: v1 grid is dead and gone)
- **Runtime state (done 2026-07-14)**: with `bid-review-v2/config.js` `replaceV1: true`, v1's
  `renderMatrix` / `showLoading` short-circuit (`v2OwnsPage()` in `bid-review/render.js`) —
  the v1 matrix is never BUILT, not just hidden. CR-draft rehydration was moved ahead of
  the mount gate in `bid-review/init.js` `runPipeline` so v2's pending cards still hydrate.
- **What remains (the actual deletion)**: physically remove the v1 grid DOM builders and
  their v1-grid-only event wiring — `render.js` (`buildDataRow`, `buildSowDetailCell`,
  `buildDataCell`, `buildSowSection`, toolbar/accordion machinery, `getMismatches`) and the
  init.js handlers that only serve v1 grid DOM (accordion clicks, expand rows / wsTr
  moving, `attachClickHandler` paths). ~thousands of lines across `render.js` (2.8k) and
  `init.js` (4.3k).
- **⚠️ v1 is NOT a dead directory — v2 uses it as a library.** Confirmed call surface v2
  depends on (must survive the deletion): `SCW.bidReview.changeRequests` (the entire CR
  modal/payload/draft engine), the action dispatchers (`dispatchCRAction`,
  `dispatchHeaderAction` — every v2 Revise/Remove/Add/Reinstate button routes through v1
  handlers that resolve rows from v1 `_state`), the data pipeline (`loadRawData`,
  `buildState`, `_state`), `buildSowStatusBar` (rendered INSIDE v2's SOW headers),
  `scrapeRowPhotoUrls`, `addBulkChangeRequest`, `rerender`/`refreshSilently`,
  `refreshHeaderTotals`, `resetDocsIndex`, `renderToast`, `sowFriendlyName`, and
  `CONFIG` (field keys — also read by worksheet-v2/change-requests.js and
  bid-revision-inject.js, incl. `revisionResponseWebhook`). `sales-revision-column.js`
  listens for `scw-bid-review-rendered` (v1-grid-only; no-ops now).
- **How to do it**: work function-by-function in `render.js`/`init.js`, grepping each for
  external references before deleting; keep everything in the list above. Also strip
  v1-grid-only CSS from `bid-review/styles.js` EXCEPT the classes v2 reuses
  (`.scw-bid-review__cell-action*`, overflow menu, status-bar, toast styles).

### 20. Proposal grid: full model-driven rebuild (DEFERRED 2026-07-14 — insane amount of work)
- **The question**: rebuild the proposal grid from `Knack.views[x].model` data into our own DOM (like worksheet-v2 does) instead of layering ~3.5k lines of transforms on Knack's grid render (`proposal-grid.js` reorders, synthesized L2/L3/L4 headers, accessory relocation, subtotal/discount/total rows, label rewrites, TBD masking, CO tint/banner/manifest, 5 safety-net re-runs).
- **Decision**: deferred. The pipeline encodes years of pricing-presentation behavior with no tests; a rebuild risks regressing the PUBLISHED PROPOSAL/PDF pipeline (`buildPublishPayload` scrapes this DOM). Revisit only if the layered approach becomes untenable (e.g. another render-race class of bugs like the CO row-moving failures). If attempted: worksheet-v2's model→DOM architecture is the sibling to copy; the publish payload contract is the compatibility bar.

### 21. buildInvoiceItems base/CO branch — COLLAPSED 2026-09-17
- **What forked (2026-07-17)**: `buildInvoiceItems` (proposal-pdf-export.js) grew an
  `isChangeOrder` param. The CO path aggregated rows by REAL qty
  (`field_1964_raw`) × extended net (`field_2269_raw`); the base path kept the
  legacy 1-per-row unit-price sum (`field_2268_raw` once per row) — a LATENT
  UNDERCOUNT for any line with qty > 1.
- **Collapsed (2026-09-17, INV-11795 audit)**: every row now bills
  `qty (field_1964_raw; blank → 1; explicit 0 → 0) × net unit (field_2268)` with
  the amount taken from `field_2269_raw` (fallback qty × unit when the snapshot
  doesn't project it). Base proposals keep a positive-only include gate
  (`rowAmt > 0`); COs keep non-zero (removes are negative), the signed labor
  lump, `isCredit` and the xeroSafe pass. Invoice equipment lines now reconcile
  to the proposal's Equipment Total (Σ `field_2269`) except License rows, which
  still route to `recurring` and are NOT invoiced by scenario 10.01.
- **Expect invoices to be HIGHER than before on proposals with qty>1 rows** —
  that's the fix, not a regression. Node suite: scratchpad
  `test-invoice-items.js` (base qty math, edge cases, discounts, CO paths).
- **Proposal discount comes off EQUIPMENT (2026-12-18).** The SOW's lump-sum
  "Proposal Discount" (`field_2302`) used to be subtracted from the LABOR lump:
  the invoice total matched the proposal, but installation revenue was short by
  the discount and equipment long by it — and where installation labor is not
  taxed, sales tax was charged on the undiscounted equipment. It now rides as
  ONE negative equipment line (`description: 'Proposal Discount'`, qty 1,
  negative unit amount, `isProposalDiscount: true`), which is how the SOW's own
  math works (`field_2298` net equipment = `field_2297` − `field_2302`;
  `field_2161` installation is left whole). Only a discount larger than the
  equipment subtotal spills onto labor (`labor.proposalDiscount` is that excess,
  normally 0). The result also carries `proposalDiscount` /
  `proposalDiscountOnEquipment` / `proposalDiscountOnLabor`. **No Make change
  needed**: scenario 10.01's equipment iterator books the line on the equipment
  account, its per-line TaxJar call returns a negative tax for a negative
  amount, and 21.03's pending→actual account move copies the line as is.
  **Takes effect for proposals PUBLISHED on the new bundle** — `invoiceItems` is
  stored on the proposal at publish, so an already-published proposal keeps the
  old split until it is re-published. Test: `tests/proposal/test-invoice-items.js`.
- **Still open (Make side, scenario 10.01)**: the combined invoice (module 165)
  hardcodes DueDate now+180 while the acceptance is NET30 (`field_948` = +30);
  the two-invoice route's labor invoice (163) hardcodes a Contact id and +180;
  TaxJar calls (110/149/168) hit `api.sandbox.taxjar.com`; module 234 updates
  object_125 with the ACCEPTANCE id (`{{2.id}}`); `recurring` lines are never
  invoiced anywhere.
- **Service call invoices (scenario 1034355 "Service Call Closeout - Create Invoice",
  2026-12-01)**: the labor tax lookup [86] "Look up tax rates on Repair" (tax code
  19007, its $0 answer turns the labor line tax-exempt in [83]) called TaxJar's
  SANDBOX while the equipment lookup [80] called production. The sandbox has its own
  nexus list, so a labor-only service call in a newly added state (Maine, nexus
  2026-10-01; INV-12081 is the suspected case, not confirmed) went out with no tax.
  [86] now uses the production URL and key, the same as [80]. Not run live yet.

### 17. Builder snippets ship the live Knack REST API key client-side — migrate to view-based reads (HIGH PRIORITY / SECURITY)
- **The hole**: the out-of-bundle Builder snippets that populate `window.SCW.*` globals (`productBucketMap`, and the newer `deliverablesFields` for the questionnaires) authenticate with the app's **REST API key** in client-side JS. That key is delivered to and used in the **browser** — Knack Builder "JavaScript" is NOT server-side — so anyone who can load the page can read it (DevTools → Network → any `api.knack.com` request → `X-Knack-REST-API-Key` header, in plaintext). A Knack REST key is **not role-scoped**: it grants full read/write to every object, bypassing view/role permissions. This is bad on internal pages and **much worse on customer-facing pages** (e.g. the customer questionnaire `view_4031`), where customers could extract it and read/write all app data.
- **Confirmed 2026-06-19**: the `deliverablesFields` key was exposed in chat + lives in client JS. Key must be **rotated** in Knack (Settings → API & Code → reset) and every consumer updated (rotation is app-wide: all Builder snippets + any Make scenarios/integrations on the old key break until updated).
- **The fix (no Make, no key)**: replace each REST-API-key snippet with a **view-based read**. A Knack **view** loads with the logged-in user's **session token** (the cookie), not the API key — the exact MODEL_ONLY pattern the rest of the bundle uses. Add a **hidden, unconnected "all records" grid** of the source object to each scene that needs it, then read `Knack.views[viewKey].model` in the bundle. No key ever ships.
  - **Knack mechanic** (the snag that triggered this TODO): a grid does NOT need a connection to the page's object — the connection only filters to the page record. For global config data (schema defs, product→bucket map) add an **all-records / no-connection** grid. If the Add-Grid flow only offers connected sources, fallback is a **throwaway connection field** on the source object → the page object (never populated) to satisfy Knack, then set the grid's filter to show all.
- **Scope (why it's a TODO, not a quick fix)**: this must be done on **every scene** each global is consumed on — `deliverablesFields` → deploy scene (`view_4093` internal worksheet) + customer questionnaire scene (`view_4031`); `productBucketMap` → all worksheet-v2 scenes + bid-review + the v2 product picker + `filter-products-by-bucket.js` + `bulk-add-mounting-box.js`. Each needs its own hidden grid view.
- **Bundle side is ready for it**: `deliverables-worksheet.js` / `customer-questionnaire.js` `loadSchemaFields()` reads raw Knack records (`field_XXXX`/`_raw`) — a view model returns the identical shape, so swapping `window.SCW.deliverablesFields` → `getViewRecords(SCHEMA_DEF_VIEW)` is a one-line source change per feature (the scaffold originally had `SCHEMA_DEF_VIEW` for exactly this). Add a per-feature `SCHEMA_DEF_VIEW` config + hide the grid, then delete the key snippet.
- **Interim**: rotate the key, keep the snippet running on the new (still-exposed) key until the hidden views are added scene-by-scene, then retire the snippet. Don't add NEW client-side-key snippets in the meantime.

### 18. SOW acceptance write-back — FLAG_accepted is never set and SYS_accepted date is auto-filled
- **Found 2026-07-19** during the quote-value trends analysis (data exports, not bundle code). Two related record-keeping holes on the SOW header object:
  - **`FLAG_accepted` is never written.** All 275 SOWs in the export read "No" — including the 15 SOWs that verifiably went through acceptance (they have install-acceptance records with invoice dates, several with signed agreements). Acceptance truth lives ONLY in the install-acceptance table; anything that filters/reports on the SOW flag silently sees zero accepted SOWs. Correcting this in the analysis moved 2026 accepted totals up ~11% ($1.19M → $1.32M).
  - **`SYS_accepted date` equals `SYS_create date` on 240 of 241 SOWs** that have it (field default "today" stamped at record creation, sample rows show create = accepted = default-expiration). It cannot measure quote→accept cycle time; the analysis had to proxy via the acceptance record's Invoice Date (which itself once predated the SOW create date by 26 days in a CO sequence).
- **Fix shape (small)**: acceptance flows through the accept-SOW DTO / Make scenario — add a write-back at the moment the install-acceptance record is created (or on the e-signature SIGNED webhook, matching the CO design where signature is the gate): PUT the parent SOW's `FLAG_accepted = Yes` and stamp the REAL date into `SYS_accepted date` (or a new dedicated date field if the auto-fill default must stay). One step fixes both holes.
- **Double acceptance (2026-09-18)**: reps were accepting a proposal twice (a second acceptance record → second agreement + invoice). The Accept CTA gate reads `field_2990` (a Knack count that catches up seconds after the record lands, and it counts as accepted when it reads >= 1 — see `published-proposal-render.js` `isAcceptedCount`; it was `> 1` until 2026-09-30, which left the CTA up on singly-accepted proposals. The public token page's snippet `knack-snippets/proposal-access-public.snippet.js` carries its own copy of the rule and must be re-pasted into Builder when it changes), and the accept form is a child page reachable again via Back / a second tab. `accept-proposal-guard.js` now (1) locks the form's submit button on first click, (2) trips a per-browser wire in localStorage (`scw:proposal-accepted:<id>`) on `knack-form-submit`, which the CTA gate and the guard both read at once, and (3) on render GETs the proposal through scene_1279 / view_3813 and replaces the form with an "already accepted" notice when `field_2990` says so. `acceptance-card.js` flags duplicate base acceptances (same SOW token, non-CO, >1 row) with a red "Accepted twice — duplicate" pill and "· accepted twice" in the rollup / Paperwork tile so ops removes the extra. `tests/proposal/test-accept-guard.js`. **The record check never worked for customers (2026-12-30, project 65428215720: proposal 20261217-12854 accepted twice from the public link, 86 s apart, two agreements and two invoice sets)**: it read only view_3813 ("SOW_published proposal" on SOW_published proposal Details, behind the published-proposals login), which answers a logged-out visitor 401, so the guard failed open on every public accept; and it ran on render only. Now it reads view_3952 first (the published-proposal list on the public "secure proposal page" scene_1321, the accept page's parent; it answers a GET by record id with no login and serves `field_2990`, but only for a Published, unexpired proposal), view_3813 second and only with a login; a record that does not serve the count is "unknown", not "not accepted"; and every submit is held until a fresh read says not accepted (then the same click goes through, a 4 s pass; unknown fails open). Checked live 2026-12-30 with the new bundle served in a logged-out browser: the page read view_3952 (200) and replaced the form; a form opened while the count read 0 was blocked at submit (every write aborted in that browser). Why the tripwire did not stop the second accept was not found (a second device would explain it).
- **Follow-up audit**: after the write-back lands, sweep everything that currently READS `FLAG_accepted` (views, filters, Make scenarios, bundle features) — those consumers have only ever seen "No", so their behavior/reporting has been silently understated and may need re-checking once the flag starts flipping.
- **Related nice-to-have**: keep project `REL_company` mandatory (98% populated today) — it is what makes client-level analysis (and the full "Testies" test-project sweep) possible; the legacy quote-era Contact field is only 22% populated and the legacy Company field is empty (3/7,617).

### 22. Product retirement cascade + "where is this product quoted?" — INERT until Builder keys are filled
- **Shipped 2026-09-10** as `src/features/product-lifecycle.js` with a `CONFIG` of Builder TBDs
  that all fail open (one console warning naming what's missing). Full design, rules, and the
  Builder checklist: **`docs/product-retirement.md`**.
- **What it does once configured**: saving a product as Disabled (edit form / grid inline edit on
  the Products page) opens an impact modal and, on confirm, flips a new `FLAG_is disabled` on every
  SOW line item carrying that product whose SOW was quoted in the last 12 months (or never quoted
  but created in the last 12 months); the product details view gets a "Where is this product
  quoted?" panel listing SOWs with a proposal in the last 6 months (window selectable). Writes go
  through a capped retry queue; already-flagged items are skipped.
- **Builder work needed**: `FLAG_is disabled` on SOW Line Item; `SYS_latest proposal date` (Max
  formula over published proposals) on the SOW header; hidden all-records grids of SOW Line Items
  (flag inline-editable) and SOW headers on the Products page; then fill `sceneKey`,
  `productDetailView`, `productStatusViews`, `lineItemsView`, `sowsView`, `lineItem.disabled`,
  `sow.created`, `sow.latestProposal` (+ optional `sow.project`).
- **Do NOT reuse `field_2912`** for the flag — it is derived from the product (Yes = still active)
  and flips for every line item ever created, which is exactly the noise the 12-month rule avoids.
  Follow-up once the flag exists: OR it into the worksheet "discontinued" badge.

### 23. CO product SWAP lands as "Removed by CO" — Make scenario 13.06b (HIGH URGENCY — VERIFIED)

✅ **Independently verified 2026-09-16** by re-reading the blueprint JSON
(router 164 filters and modules 161/219 mappers quoted verbatim below are
exact) and confirmed against the live SW1781CO publish payload. That payload
settles the last open question — WHY the bracket's line specifically won:
feeder [87] emits the CO lines in `field_2173` order (30914 Deputy-Remove,
30915 Informant-Add, **30916 Wall-Bracket-Remove targeting the CAMERA**,
30917 EBM-Add). For the camera that is [161] set → [219] clear → [161] set,
so the last writer is the bracket's Remove line, hence `field_2967` = that
line and the chip shows a bracket name. Router semantics: a Make router runs
*every* route whose filter passes, but the three filters are mutually
exclusive per line — the fight is across LINES, and feeder order decides.
Two corrections to the original read: (a) the EBM Add having no
`field_2966` is CORRECT — it is a net-new accessory, a plain Add, not a
swap leg; (b) the real upstream anomaly is the wall-bracket Remove targeting
the camera's install record instead of its own.

- **Symptom (seen 2026-09-15)**: install record `6a62981788f3ebe5858c08a1`
  (`I-03`, Informant Dual Vision, project `69f0d4b567a35332e743cc27`) renders in
  the worksheet's collapsible **Removed by CO** section with the chip
  `Removed by CO Wall Mount Bra…` — when the change order (`1781CO`, quote
  20260915-11613, signed) was meant to be a **product swap, not a removal**. The
  card still lists BOTH mounts ("Wall Mount Bracket for The Deputy…" and
  "Electrical Box Mount for the Informant 4.0 Dual Vision"), and its As-Quoted
  panel does resolve the 1781CO line (`2 differ`: Connected To, Conduit) — so
  the target-linked Add leg exists.
- **Scenario**: `*13.06b | CHANGE ORDER | True Deployment Records based on
  signed CO`. Relevant modules: router **[164]** (3 routes), **[161]** REMOVE,
  **[219]** SWAP, **[92]** create install line, feeder **[87]** (iterates
  `{{73.view_3896}}` = the CO's LINE ITEMS), **[11]** get SOW (= the CO header,
  `object_106`, `record_id = {{9.field_2666_raw[].id}}`).

**Claimed bug 1 — route 1 has no swap guard.** Router [164] filters:
  - route 0 ADD: `field_2965_raw = "Add"` AND `field_2966_raw[].id` **notexist**
  - route 1 REMOVE: `field_2965_raw = "Remove"` ← *only condition*
  - route 2 SWAP: `field_2965_raw = "Add"` AND `field_2966_raw[].id` **exist**

  A swap is a **linked pair** of CO lines (see the swap contract in
  `worksheet-v2/co-remove.js`, header comment ~lines 27-57) and BOTH carry
  `field_2966` pointing at the same install record. Feeder [87] processes both:
  [219] sets `field_2967: {{null}}` (clears the flag), [161] sets
  `field_2967: {{87.id}}` (re-flags it). They fight; the last one processed
  wins, and the client fires Add-then-remove so the Remove tends to land last.
  Route 0 got the analogous guard; route 1 didn't.
  - **Fix shape**: `field_2966` exist/notexist CANNOT distinguish them (a plain
    Remove needs it to know what to flag). Use the same test the client uses
    (`co-remove.js` `coTargetCounts`: *one* targeting line = plain remove,
    *two+* = swap pair): before feeder [87], aggregate install ids targeted by
    `action = Add AND field_2966 exists` lines into a variable, then add to
    route 1 `target install id NOT IN that set`. Modules **[303]/[304]** already
    build this shape of map. Reordering routes will NOT fix it — feeder order
    decides, not route order.
  - ⚠ **Unconfirmed premise**: whether a Make BasicRouter runs *every* passing
    route or only the first match, and whether that changes the analysis.

**Claimed bug 2 — `field_2967` gets the CO LINE id, not the CO header.**
  [161] maps `field_2967 = "{{87.id}}"`, but [87] iterates CO **line items**, so
  the install record is connected to a SOW Line Item whose identifier is a
  **product name** — hence the bracket text in the chip (`card.js` `shortCoLabel`
  finds no CO digits and falls back to a 14-char truncation).
  `config.js` (~line 232) declares `removedByCo: 'field_2967'` as
  *"CO_REL_removed by co (**→ CO header**)"*.
  - **Fix shape**: `field_2967 = {{11.id}}`. Note [92] does the analogous thing
    correctly — `field_2819 = {{87.id}}` genuinely *is* the source CO line — so
    [161] looks copy-pasted from it.
  - **Builder check needed**: which object does `field_2967` actually connect
    to? It accepted a line-item id and rendered a product name, suggesting it
    points at SOW Line Items, not SOW. Either Builder is wrong or our
    `config.js` comment is. The card's label logic assumes the header.

**Not in this blueprint — upstream.** For the CAMERA's install record to be
flagged by the BRACKET's CO line, that bracket Remove line's `field_2966` must
point at the camera rather than at the bracket's own install record. This
scenario only *consumes* `field_2966`; it's set by whatever handles
`MAKE_CO_REMOVE_ITEMS_WEBHOOK` when the CO lines are created. The client sends
each accessory its own target (`co-remove.js` ~line 1418,
`targetInstallItemId: aRec.id`), so check whether that scenario applies the
device's install id across every id in the call instead of per-id. Fixing bug 1
makes this harmless for swaps but it would still mis-flag a plain accessory
removal. **Also unexplained**: both mounts are still present, i.e. the bracket
accessory was never actually removed.

**Recovery for the affected record**: clear `field_2967` on
`6a62981788f3ebe5858c08a1` (the durable flag — clearing it returns the item to
active scope), confirm the product swap actually applied to the camera, and
check whether the wall-bracket accessory still needs removing.

**Optional client-side guard (not built)**: `card.js` already has the signal —
flag when `field_2967` resolves to a record whose identifier carries no CO
number, and when a removed item still has a target-linked Add. Render amber
rather than presenting the bad state as fact. Same shape as the acceptance-card
bid-basis seal (`acceptance-card.js` `basisDrift`). Useful after the Make fixes
too, since it catches the next regression where someone is actually looking.

### 24. JSON snapshot (`field_2671`) — HTML attributes get mangled in the stored string (bundle FIXED 2026-09-17; Make patch pending)
- **Symptom**: 11.04 module 6 (Parse JSON of `[{{4.field_2671_raw}}]`) fails with
  "invalid JSON" at greenlight. Same read in 13.06b module 73 (`9.field_2671_raw`)
  and 11.06 module 84 (`83.field_2671_raw`).
- **Root cause (confirmed against all 429 published proposals)**: rich-text `_raw`
  values that carry tag ATTRIBUTES (`<ul class="ak-ul">`, `<span style>`, `<a href>`)
  serialize as `class=\"ak-ul\"`; the paragraph field the snapshot is stored in runs
  an HTML-aware sanitizer that mangles every escaped attribute quote to `class="\"`
  (value dropped, one backslash dropped). 21/21 snapshots that ever contained a tag
  with attributes are broken; 0/408 without one; escaped quotes in plain text
  (`26\" monitor`) survive. `stripNonRawFields` already dropped the rendered
  `<span class="id">` twins for this reason — the rich-text raw HTML slipped through.
- **Bundle fix**: `stripHtmlTagAttrs` (proposal-pdf-export.js) runs on every string
  leaf inside `stripNonRawFields`, so `jsonString` never contains `=\"`. Rule going
  forward: **the stored snapshot must never contain an HTML tag with attributes.**
- **Make side (pending — needed for the 21 already-published snapshots)**: repair
  before parsing in each consumer, e.g. 11.04 module 6 JSON string:
  `[{{replace(4.field_2671_raw; "/ [a-zA-Z-]+=[!-#].[!-#]/g"; emptystring)}}]`
  (13.06b module 73 uses `9.`, 11.06 module 84 uses `83.`). Drops the mangled
  attribute (`<ul class="\">` → `<ul>`); the attribute values are already lost and
  nothing downstream needs them. Verified against all 21 broken snapshots (0 hits
  in the 408 clean ones). Shipped for 11.04 as a textual blueprint patch
  (2026-09-17). **Confirmed live 2026-10-29**: SOW 1138's greenlight (a May 2026 proposal,
  snapshot written before the bundle fix, 657,463 characters) failed Parse JSON in 11.04; the
  formula above on module 6's input made it parse. 13.06b / 11.06 still need the same edit —
  the next old proposal fails there instead. **Reading a long snapshot in Make**: the
  execution inspector shows only the first 262,144 characters of a string and labels it
  `IMTString(<real length>): …`; the cut lands mid-field and looks like truncation but is
  not. To see the rest, map `{{substring(4.field_2671_raw; 262144; 524288)}}` (and the
  next slice) into a Set variable module after the Get Record, or
  `{{substring(4.field_2671_raw; 655000)}}` for the tail, which must end `"}]}` (a stray
  `</p>` after the brace would be the sanitizer closing an unclosed tag).
  **Make formula gotchas** (learned the hard way): the regex MUST be a quoted
  string — bare, the editor tokenizes `/ - + =` as arithmetic operators. A literal
  `"` cannot be put inside a Make string: typing `\"` in the editor CLOSES the
  string and it auto-inserts `+` operators around the leftovers (seen in the
  exported mapper). Hence the pattern spells the quote as the character range
  `[!-#]` (`!`, `"`, `#`) and the stray backslash as `.` — no quotes, no
  backslashes, nothing for the editor or IML to reinterpret. Make's `replace()`
  accepts ONE regex flag only (`g`). Fallback with zero escaping: a Text parser →
  Replace module (Pattern ` [a-zA-Z-]+="\\"`, New value empty, Global match yes)
  between the Get Record and the Parse JSON.

### 26. Make 06.04 "Update Bid from SOW" did not true the bid to the SOW (v3 patched blueprint delivered 2026-10-16)
- **Scenario**: `06.04 | BID RECONCILIATION | SOW -> BID - Create Alternative / Update Bid from SOW`
  (ops stepper `request-alt-bid` / `update-matching-bid`, one hook, branches on `actionLabel`). It
  copies the SOW lines (`1.json.view_3896`, from view_4140) onto the survey items (`object_114`,
  `field_2404` = SOW line) for the bid matched by SOW + survey (`object_115`, [88]). Confirmed gaps:
  (1) the item filter ([8]/[59]) was `not Mounting OR (not License AND Require Sub Bid ≠ No)` — a
  non-mounting item always passed, so licenses and Require-Sub-Bid = No items landed on bids; (2) the
  UPDATE module ([61], item already on the survey) skipped labor description `field_2409` and the
  mounting list `field_2463` and read drop length / SCW notes from the DISPLAY twins (blank whenever
  the payload is slimmed past the 4.5 MB budget → would clear them); (3) the create paths ([16]/[65])
  mapped SCW notes `field_2418` from `field_2263` (discount reason) while the update path used
  `field_1953`; (4) [61] `field_2415 = {{88.id}}` REPLACED the item's bids (a variant bid's run wins
  last); (5) the survey pair `field_2380` / `field_2381` was never derived from the SOW's `field_1957`:
  [61] mapped neither, and the in-loop "NETWORK CONNECTIONS" branches ([37] route 2 / [69] route 2)
  were dead — their second iterator read `field_1957_raw` off a CONNECTION bundle (`{id, identifier}`,
  copied from 13.06b's item feeder [87]), always empty, so the aggregator stopped; the update copy also
  searched the parent (`58.id`) instead of the child; (6) items the SOW no longer carries were never
  taken off the bid.
- **Patch v3 (blueprint export, imported INTO the scenario so the hook URL stays)**: item filter = one
  AND group on `field_2479_raw`; [61] parity with the create path for the SOW-derived fields (`_raw`
  reads, + `field_2463` via a cloned mount-list iterator/aggregator ahead of it, bids `distinct(add(…; 88.id))`,
  connections reset with `{{emptyarray}}` — a literal `[]` in a blueprint is an UNMAPPED array field);
  create paths' notes → `field_1953_raw`; the dead branches removed; a SECOND PASS route after each item
  loop (router [86] route 1, router [120] route 1): iterate the payload's SOW lines → (filter
  `length(field_1957_raw) > 0`) search the parent's survey item → iterate `map(field_1957_raw; "id")` →
  search the child's survey item → child `field_2381 = [parent]` → aggregate (stop-if-empty OFF) → parent
  `field_2380 = exactly the children on this survey`; and an UNLINK pass (router [86] route 2, guarded by
  `length(1.json.view_3896) > 0`): aggregate the SOW line ids that pass the item rule into a
  `includedSowIds` variable, search this bid's survey items, `field_2415 = remove(own bids; this bid)`
  for every item with NO `field_2404` (a deleted SOW line — Knack blanks the connection — or a
  sub-added item) OR whose SOW line is not in the set; nothing is deleted (the items stay on the survey
  under "(no bid)"). The update path never writes the sub's labor $ `field_2400` or the labor
  description `field_2409` (v2 briefly re-copied the description; reverted 2026-10-16) — both are only
  SEEDED at create ([16]/[65], original behaviour); survey notes `field_2412`, mounting height
  `field_2455`, photos and the bid PDF stay the sub's too. **Verify live**: remove a camera from an
  NVR on the SOW → Update → its Connected To must blank (else the module dropped `{{emptyarray}}` → a
  Knack "Make an API Call" PUT with `{"field_2380": [], "field_2381": []}` ahead of [61]); delete a SOW
  line → Update → its item leaves the bid.
- **Decisions flagged, not made**: sub-added items leave the bid on Update unless adopted into the SOW
  first; `field_1953` vs `field_2263` for SCW notes; unlinked items stay on the survey (not deleted);
  licenses / Require-Sub-Bid = No items already on bids leave them on the next Update; new items still
  seed labor $ / description from the SOW line.
- **v4 (2026-10-28) — the v3 item rule is REVERSED**: v3's "no License / Mounting / Require Sub Bid = No" rule
  ([8], [59], and the unlink pass's [141]) kept SCW-provided equipment off bids AND unlinked it on every Update — and
  06.02 "Sync SOW to match Bid" removes any SOW line its bid does not carry (its [110] skipped only mounting hardware and
  licenses), so a sync after a v3 Update could drop no-sub-bid equipment from the SOW. The 2026-10-28 export showed 159
  no-sub-bid survey items on NO bid across 35 survey requests. v4: all three filters are **License only** (mounting
  hardware and Require Sub Bid = No ride the bid, priced or not); new parent passes after the loop on both paths
  (Request Alt Bid router [120] route 2 = [145]–[148], Update router [86] route 2 = [149]–[152]: payload SOW lines with a
  `field_2464` parent → the accessory's survey item → its parent's on the same request → `field_2416` REL_parent =
  [parent]); [61] clears `field_2416` (`{{emptyarray}}`) so the pass sets the current parent; [16] / [65] seed conduit
  `field_2368` ← `field_2035` (drop length was already seeded; [61] still re-copies drop length on every update, as
  before — conduit is create-only); mount-list splits on `" for "`; the unlink search [143] limit 500 → 10000.
  **Builder**: view_4140 (the payload's SOW lines) must carry the conduit column `field_2035` for the seed to land; it
  already carries `field_1965` and the parent `field_2464` (proposal-grid-v2 requires it). **06.02 patched with it**:
  [110] also skips `field_2479 = No` lines (a sub's bid prices labor; it never decides whether SCW-provided equipment
  stays on the SOW, and pre-v4 bids never carried those lines), and [78] keeps an accessory's own Require Sub Bid
  (`if(length(80.field_2464_raw) > 0; 80.field_2479_raw; 77.field_2477_raw)`) instead of resetting it from the product,
  so a sync never pops a bracket out from under its device. Import order: 06.02, 06.04, then 04.04 / K2.
- **v5 (2026-10-28, "… (keep sub values)", built on the v4 import)**: [61] (Update path, item already on the survey) keeps the
  survey's drop length and conduit and fills only a blank from the SOW — `ifempty(59.field_2367_raw; 58.field_1965_raw)` /
  `ifempty(59.field_2368_raw; 58.field_2035_raw)`. Before, every Update overwrote the sub's measured drop length with the
  SOW estimate (and 06.02 then copied it back to the SOW); conduit never reached existing items. Trade-off: a revised SOW
  estimate no longer replaces a value already on the survey. The alt-bid path's [15] only adds the bid and is unchanged.

### 25. Sales page photo modal (view_3586) — restricted, QA read-only; Builder activation pending
- **Shipped 2026-09-17**: the worksheet-v2 photo modal now has a per-surface policy
  (`worksheet-v2/photos.js` `PHOTO_MODAL_POLICY`): ops (view_4093) editable QA; sub
  (view_4056) and **sales (view_3586) `qa:'readonly'`** — upload / view / replace /
  remove, the QA sidebar READ-ONLY (status, client signoff, notes, who/when, history
  log incl. the synthesized "Photo uploaded" stamp), never Type/Required editors; a Pass
  freezes replace/remove. (`qa:'none'` — no sidebar at all — stays available.) Filled
  cards on policy surfaces open the modal (Replace/Remove) instead of the lightbox. The
  save view is mapped (`photo-edit-panel.js` SAVE_VIEWS: `view_3586 → view_3522`); before
  that the upload pane fell back to the DEPLOY scene's grid (view_3937) and every PUT
  403'd from scene_1116. Unmapped/unready ⇒ the modal doesn't open and the card keeps
  its native Knack href (empty slot → add-photo page; filled → lightbox).
- **QA data self-activates — two sources**: (a) the worksheet's SOURCE grid, where the
  DOC_photos fields ride THROUGH the photo connection as columns (`extractPhotoRecords`
  reads `td[data-field-key=field_2859…]` → one `span[id=<photoId>]` per photo — the
  ops/sub shape, view_4093/view_4056); or (b) when the source row has no QA status
  column, a same-scene DOC_photos grid mapped in `photos.js` `QA_SOURCE_VIEWS`
  (**sales: view_3586 → view_3522**, the "Additional Photos" grid) — one
  `tr[id=<photoId>]` per photo, the PIC fields as plain cells, plus Knack's built-in
  **Created By (`field_3180`)** as the UPLOADER for every photo (the modal's "Photo
  uploaded" line names them; bulk/Make uploads read as the API user). Each photo carries
  `qaColumns` (served); on a `readonly` surface an unserved photo gets no chit and opens
  the plain viewer instead of a misleading "Needs QA". Source (b) serves a photo only
  when its row is on the grid's current PAGE. The consumed columns are hidden on the
  source grid by injected CSS (`scw-ws-v2-qa-source-css`); its render refreshes the
  worksheet strips (QA state is in the strip signature), and a photo save refetches it.
  **Builder (sales, done 2026-09-17)**: view_3522 carries `field_2859`/`2860`/`2861`/
  `2862`/`2863`/`2865` + `field_3180`; set its page size to 1000 (it was 25).
- **Builder (TO ACTIVATE uploads)**: on view_3522 "Additional Photos" (scene_1116) widen
  the source filter from "Assign to SOW Item is blank" to every photo on this SOW, enable
  inline editing on `field_771` (PIC) — plus `field_2447` (FLAG_complete) so "Remove
  photo" clears the completed flag, and `field_2865` (history) so the sales user's
  replace/remove events land in the log they now read. Give the grid a large page size:
  the save PUT is keyed by record id so pagination never blocks it, but hidden linked
  rows still count against the page, so a small page can leave the visible section empty
  while unassigned photos sit on page 2.
  `photo-grid-unlinked-filter.js` hides the rows whose `field_2342` is populated so the
  section still shows only unassigned photos, fixes "Showing N of N", and stamps
  `data-scw-acc-count` on the view (a new override `ktl-accordion.js` `computeCount`
  honors ahead of the model count). Alternative with no client-side filtering: a separate
  hidden all-photos DOC_photos grid (the view_3584 / view_4070 / view_4158 pattern) and
  point the SAVE_VIEWS entry at it.
- **Not changed**: the survey worksheet (view_3505) still opens the FULL editable QA modal
  for the sub on empty required slots — same class of leak, decide separately.
