# Revenue board — rebuild handoff

Everything needed to rebuild, republish or recover the revenue dashboard. Companion to
`revenue-update-routine.md`, which covers the Mon/Wed/Fri update that reads this board.

| | |
|---|---|
| Live artifact | `https://claude.ai/code/artifact/38f8f30f-7f94-4e19-9751-3d082b4d7cc2` |
| Page source | `revenue-board.html` — **not in this repo**, see §1 |
| Data snapshot | §9 of this file, or `board-data.json` |
| Sharing | owner-only, and it must stay that way — see §2 |

**The page source is not committed here.** SCW's revenue history is embedded in it, so it
is handed over out of band as `revenue-board.html` (as published at version 34,
2026-12-07, with the artifact wrapper already stripped). If you were not given that file,
ask for it — do not write a new dashboard from this description, or it will behave as
described but look nothing like the board Ben and Matt know. The live artifact is the
source of truth for both code and data; this file is the map.

---

## 1. The quickest path

To republish the existing board after editing:

```
1. Artifact action="read"  url=<artifact url>        # mandatory, see §2
2. edit docs/dashboards/revenue-board.html
3. Artifact action="publish" url=<artifact url> file_path=<that file>
```

**Before rebuilding, check whether you can just read the existing board.** The artifact is
reachable from any session on Micah's account with `Artifact action="read"` and the URL
above — a session that has never seen it can still read it, and that is the fix for "I
cannot see the board", not a rebuild. Rebuild only if that read genuinely fails.

A rebuild publishes a **new artifact with a new link**. The old one is not repaired, the
team has to be re-sent the link, and anything typed into the live board since your data
snapshot is lost. Confirm with Micah before doing it.

To stand up a **new** board from scratch (the old one lost, or a second copy):

```
1. Artifact action="publish" file_path=docs/dashboards/revenue-board.html
                             capabilities={"db":{}}  icon="chart"
2. restore the data per §4
```

Then update the artifact URL in both docs and tell Micah the link changed.

---

## 2. Artifact mechanics that will bite you

**Author without the HTML skeleton.** The committed file starts at `<title>` and ends at
`</script>`. The publish step wraps it in `<!doctype html><html><head>…</head><body>`. If
you read the live artifact back you get the *wrapped* page — strip everything up to and
including `<body>`, and the trailing `</body></html>`, before treating it as source.

**You must read before you publish.** A publish to an artifact the session has not read is
refused. The refusal hands you the live version; merge into that rather than resending.

**The `db` capability must be declared** on a first publish (`capabilities={"db":{}}`). On
a republish, omit `capabilities` entirely — it carries forward. Passing `{}` clears it and
breaks every saved number.

**An artifact using `db` cannot be shared publicly.** Turning on public sharing fails with
a 422. It is shared with named people only. Do not offer Micah a public link.

**Contract version.** The live board runs contract `0.2.41`. Omit `contract` on republish
to stay there. Do not upgrade casually — it changes runtime behaviour.

**Version conflicts are real.** Micah edits numbers in the browser, which writes to the db;
other sessions republish. If a publish is refused as a conflict, re-read, merge, republish.
Never `force`.

**No thumbnail.** Pages using `db` get no automatic screenshot, so the gallery card is
blank. That is expected; it can be set from the Share menu.

---

## 3. How the page is built

One file, no build step, no dependencies beyond Google Fonts. Plain ES5-ish JS in a single
IIFE, hand-rolled SVG charts, CSS custom properties for theming (light and dark).

### Render pipeline

```
restoreHistory()      load board/history from localStorage, migrate() to current shape
restoreMonth()        load this month's entries
attachDb()            claude.use('db') -> live snapshots overwrite local, then re-render
renderAll()
  renderMonth()       compute() -> hero, thermometer, readouts, burn-up, last month,
                      catch-up card. MCHARTS drawn here.
  renderQ2()          derive() -> period hero, tiles, window + history charts, table,
                      topline. QCHARTS drawn here.
```

`compute()` turns the current month's inputs into every month-level figure.
`derive()` walks the selected goal period and produces every window-level figure. Those
two functions are where the arithmetic lives; the render functions only format.

### Key concepts

- **Goal periods.** A period is `{startY, startM, len, modest, stretch, pace, stretchPace}`.
  Two exist: `2026-apr` (Q2 & Q3) and `2026-oct` (Q4 & Q1). The masthead picker switches
  between them and everything in Parts 2 and 3 re-derives. Holding a period as
  (start, length) rather than a slice of one year is what lets Oct–Mar cross December.
- **Per-month goals beat the period pace.** `goalOf(abs, 'mGoal1')` reads a month's own
  stored goal; open months project at that, falling back to the period's flat `pace` only
  when no goal is set. The Oct–Mar months are deliberately unequal, so this matters.
- **Derived Q4.** Oct–Dec was never captured monthly before 2026. `qtr4Of(y)` recovers the
  quarter as annual total minus Jan–Sep where the monthly cells are blank.
- **Charts.** `QCHARTS` / `MCHARTS` are arrays of `[hostId, fn]`; add a chart by adding an
  entry and a host `<div class="chart" id="…">`. Shared helpers: `niceAxis`, `declutter`,
  `mkTip`, `tipRows`, `legend`, `axisText`, `valText`, `hatch`.

### Sections

1. **Topline** — three-up summary band.
2. **Two-month catch-up** — what this month must do to put it and last month back above
   their combined goal. Generic: reads previous + current from their own stored goals, so
   it rolls forward by itself and hides when it cannot be computed.
3. **Backstage** — presenter-only entry drawer, month navigator, holiday list.
4. **Part 1 — this month** — hero, thermometer, readouts, burn-up, last month.
5. **Part 2 — the goal period** — hero, goal track, four tiles, window + ask charts, callout.
6. **Part 3 — history** — monthly lines, ten-year chart, month-over-month, quarter-over-quarter.
7. **Maintenance** — history editor, JSON import/export, methodology footer.

---

## 4. The data, and how to restore it

Two collections. `docs/dashboards/board-data/` holds a snapshot taken 2026-12-07.

**`board/history`** — one document: `months` (by year, **thousands**, 12 slots, `null`
for months not yet closed), `decade` (annual totals, whole dollars), `periods`,
`activePeriod`, `holidays`, `dataVersion`.

**`months/<YYYY-M>`** — one per tracked month, whole dollars. Fields listed in
`revenue-update-routine.md` §2.

Restore with `ArtifactData`:

```
action="set" collection="board" doc_id="history"   file_path=board-data/board/history.json
action="batch" writes=[ {op:"set", collection:"months", doc_id:"2026-12",
                         file_path:"board-data/months/2026-12.json"}, … ]
```

Omit `if_version` when creating into an empty db; pin it on every write to a document that
already exists.

**`migrate()` runs on boot and on every db snapshot**, bringing an older stored shape up to
the current one without losing entered figures. If you change the shape of `DATA`, extend
`migrate()` in the same commit — another viewer's cached page will still be writing the old
shape.

---

## 5. Conventions — settled, do not relitigate

- **Pacing, not plan.** No "plan" language in UI copy.
- **eCommerce**, never "magento", in anything user-facing.
- **Colour expresses pacing, not category.** Red/amber only below modest, blue from 90%,
  green at modest, green + gold star at stretch. Never colour a positive number with a
  warning hue. Every coloured figure also carries an icon or a word, so colour never does
  the work alone.
- **No invented goal lines on charts.** Actuals, plus one forward dashed segment for the
  month in progress.
- **Compact currency rounds to thousands first**, so $999,700 reads $1.00M and never
  $1000K.
- **Big deal** is held out of the daily average and added back to the projection, so one
  outsized deal cannot make the run rate look permanently better. This applies to the
  per-stream projections too — they attribute it pro rata, hold it out, add it back once,
  and must sum to the month projection.
- **A rate needs three days.** Below three business days elapsed, suppress "we are running
  $X/day" rather than passing off a one-day figure as a trend.
- **Saving happens in input handlers, never in `renderMonth()`.** A snapshot-driven render
  that wrote back to the store would retrigger itself.
- **Business days auto-default from the calendar**; the ±¼ buttons are manual adjustments
  that expire the same day.
- **Closed is not the same as assumed.** A month the calendar has passed but which has no
  entered figure is flagged, not quietly carried at pace.

---

## 6. Previewing locally

Playwright and Chromium are installed. Find the binary — the path moves between container
images:

```bash
find /opt/pw-browsers -maxdepth 3 -name chrome -type f
```

Seed both localStorage keys so the render matches what the team sees, and pin the clock:

```js
await ctx.addInitScript(([h, m]) => {
  localStorage.setItem('scw-board-history-v1', h);   // board/history
  localStorage.setItem('scw-q2-board-v2', m);        // {"YYYY-M": {…}, …}
}, [historyJson, monthsJson]);
await page.clock.install({ time: new Date('2026-12-07T14:00:00Z') });
await page.goto('file://' + path);
```

The local file has no artifact skeleton, so add `[hidden]{display:none!important}` to the
preview or hidden banners will appear in the shot. Watch `pageerror` and `console` —
a thrown error leaves the page half-rendered and otherwise looks like a layout bug.

---

## 7. After any rebuild, check

- [ ] The month hero, the period hero and the topline all agree with each other.
- [ ] Per-stream projections sum to the month projection (the big-deal invariant).
- [ ] The period picker switches between Q2 & Q3 and Q4 & Q1 and everything re-derives.
- [ ] "This month" lands on the current calendar month on load.
- [ ] A closed-but-unentered month raises the stale banner rather than passing silently.
- [ ] The catch-up card reads the previous and current month and hides when it cannot.
- [ ] No console errors.
- [ ] Dark mode: load with `prefers-color-scheme: dark`.
- [ ] Narrow width: goal labels collapse to the stacked list under 760px.

---

## 8. Open work

- **Retire pending install.** SCW no longer factors it in. The "With pending" readout tile
  and the burn-up chart's "With pending" line should go; keep the Backstage input defaulted
  to zero so nothing breaks.
- **Revenue mix card** is `hidden`. Its per-stream projections are now big-deal-correct, so
  it can be restored by removing the `hidden` attribute and re-halving the card above it.
- **Basis.** 2026 Jan–Sep are accrual-book figures; Oct and Nov are tracker figures. Worth
  re-pointing to the books when an income statement covering them lands.
