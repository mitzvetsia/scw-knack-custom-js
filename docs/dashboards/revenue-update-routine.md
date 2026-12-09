# Revenue update routine — handoff

Runbook for the Monday / Wednesday / Friday revenue update. Written to be handed to a
fresh Claude session with no prior context. Everything needed is below; nothing in this
file requires reading the conversation it came from.

**You pull the numbers. Micah decides whether they get posted.** Never post without an
explicit answer to the approval question in §6.

---

## 1. What this is

SCW tracks revenue on a live dashboard (a Claude Artifact with a shared database). Three
numbers used to be typed in by hand from two reports; both are now pullable directly.
The routine is:

1. Pull install (Xero) and eCommerce (HubSpot).
2. Surface big-deal candidates — Micah decides what counts.
3. Write the month record to the board.
4. Present the figures and **ask** where they should go.
5. Post only what was approved.

Cadence: **Monday, Wednesday, Friday**, late morning Eastern.

---

## 2. The board

> **Check your tools before you start.** This routine needs **five** connections: Xero,
> HubSpot, Slack, and the **`Artifact` / `ArtifactData`** tools. The board lives at a
> `claude.ai/code/artifact/…` address and **only those two tools can reach it** — a
> session with a different artifacts connector gets "not found" on every read (the link,
> the id, a month record, the history record, a search) and the cause is the tool
> mismatch, not sharing or permissions. If you have Xero, HubSpot and Slack but not
> `Artifact`/`ArtifactData`, you can still pull and report the figures but you cannot
> write the board: hand the four numbers to a session that has them, or to Micah.

| | |
|---|---|
| Artifact | `https://claude.ai/code/artifact/38f8f30f-7f94-4e19-9751-3d082b4d7cc2` |
| Tool | `ArtifactData` (actions `get`, `update`, `batch`) |
| Month records | collection `months`, doc id `YYYY-M` — **no zero padding** (`2026-12`, `2027-1`) |
| History / goals | collection `board`, doc `history` |

### Month record fields (whole dollars)

```
mInstall      install revenue              <- Xero, §3
mMagento      eCommerce revenue            <- HubSpot, §4
mCheckMO      check + money order          <- manual, see §5
mBigDeal      portion of mInstall+mMagento that is a one-off  <- judgement, §5
mPendInstall  RETIRED - leave 0, see §8
mDaysTD       business days elapsed        <- the board recomputes this itself
mDaysTotal    business days in the month   <- the board recomputes this itself
mGoal1        monthly modest goal          <- already set through Mar 2027, §7
mGoal2        monthly stretch goal         <- already set through Mar 2027, §7
dayStamp      "YYYY-M-D"   monthStamp "YYYY-M"
```

Write only `mInstall`, `mMagento`, `mCheckMO`, `mBigDeal`. Leave the goals and day counts
alone — the board owns those. Always pin the write with `if_version` from your `get`.

---

## 3. Install — Xero

Organisation `SCW`, id `5f09198b-f05a-48a1-bd7a-36de4b1ca963`.

```
mcp__Xero__get_profit_and_loss
  organisation_id = 5f09198b-f05a-48a1-bd7a-36de4b1ca963
  start_date      = first day of the current month
  end_date        = TODAY   (never the month boundary — the month is in progress)
```

Add two accounts from `income_accounts.all_accounts`, matched by exact name:

- `Installation Services Revenue - Equipment`
- `Installation Services Revenue - Installation Fees`

Round the sum to the nearest dollar. Verified 2026-12-07: $216,224.75 + $266,956.00 =
**$483,180.75**, matching the $483,181 that had been typed in by hand.

Accrual basis (the default). Do not use `SALES` — that is a different stream and will not
match.

---

## 4. eCommerce — HubSpot

Custom object `p5417380_ecommerce_order` (Magento orders synced into HubSpot).

`mcp__HubSpot__query_crm_data` requires `mcp__HubSpot__tool_guidance` to be called once
first in the session. Then:

```sql
SELECT eo_status, SUM(eo_subtotal), SUM(eo_total_refunded), COUNT(*)
FROM p5417380_ecommerce_order
WHERE eo_order_date BETWEEN '<first of month>' AND '<today>'
GROUP BY eo_status
```

**`mMagento` = the sum of every status EXCEPT `pending`.**

This reproduces the "This Month Revenue Summary – Received" card on Micah's HubSpot
dashboard; the `pending` bucket alone reproduces the "– Pending" card. Verified
2026-12-07: Processing $18,195.95 + Shipped $97,830.50 = **$116,026.45** (Received, and
the figure entered by hand), Pending $2,565.02.

Subtract `SUM(eo_total_refunded)` if it is ever non-zero — it has been zero so far and the
dashboard card shows it as a separate column.

> **Caveat to re-check if the number ever drifts.** The dashboard card says "Filters (2)".
> The two filters were *inferred* by matching totals — date range and status. If that
> report carries a filter that is not visible on the card (a store or website exclusion,
> say), this query will diverge silently. Ask Micah to confirm the filter list once.

---

## 5. The two manual inputs

**`mBigDeal` — a judgement call, always Micah's.** It is the portion of the month's
revenue that is a single outsized deal. The board holds it out of the daily run rate and
adds it back to the month projection, so that one deal cannot make the pace look
permanently better than it is.

Do not set it yourself. Surface candidates and let him choose:

```
mcp__Xero__get_invoices
  organisation_id   = 5f09198b-f05a-48a1-bd7a-36de4b1ca963
  issued_date_start = first of month      issued_date_end = today
```

Group by customer and by the project number in `reference`, and list anything over about
$75K. A single project often splits across two invoices — one "Equipment", one
"Installation" — under *different* contact names (install invoices sit under the
placeholder contact `PLACE HOLDER FOR INSTALL INVOICES`), so group by project number, not
by contact. Use `amount_net`, not `amount_total`, since the board's revenue figures
exclude tax.

If Micah has already set `mBigDeal` for this month, carry it forward unchanged unless he
says otherwise.

**`mCheckMO` — leave as it is.** Source not established; it is entered by hand and is
usually small or zero. Carry the existing value forward. Do not zero it.

---

## 6. The approval gate — the part that matters

Present the figures in chat, then ask. The question has **four** answers and you must get
one before posting anything:

1. **Don't post** — figures written to the board, nothing sent.
2. **Ben + Matt only** — the group DM.
3. **Ben + Matt and the full revenue team** — both messages.
4. Anything else he tells you.

Use `AskUserQuestion` so it is one click, or accept a plain reply. Writing the month
record to the board is fine without asking; **sending Slack messages is not**.

### Slack destinations

| Audience | Channel id | What it is |
|---|---|---|
| Ben + Matt | `GEY8207PW` | group DM: Micah, Matthew Nederlanden, Ben LaRue |
| Full revenue team | `CHF58N3P0` | public `#revenue_team` |

Tool: `mcp__Slack__slack_send_message`. **There is no edit or delete tool.** A sent message
cannot be unsent — if something is wrong, post a correction and tell Micah the original
has to be removed by hand.

### What goes in each

**Ben + Matt** — the full picture. Month to date, run rate, projection vs the monthly
goal, the six-month window position, and the honest read. End with `_Sent using @Claude_`.

**Revenue team** — *the current month only.* No window figures, no six-month totals, no
year-over-year. Micah's standing instruction: **"We don't need any rah rah bullshit — just
the numbers."** Short, factual, one closing line stating what is left and what clears it.

### Content boundaries — standing instruction

Never put the following in the Ben + Matt update: budget-model detail, breakeven figures,
staff-cost or headcount economics, or meta-commentary about the goals being provisional or
carried over. Those are for Micah directly. He asked for this explicitly after one such
paragraph went out.

---

## 7. The numbers the board already holds

**Goal period: Q4 & Q1, Oct 2026 – Mar 2027.** Window modest **$6,650,000**, stretch
**$7,850,000**. These are fixed; do not change them.

Monthly goals (set deliberately — weighted to seasonality and to two AMs starting in
January; they sum exactly to the window pair):

| | Modest | Stretch | Business days |
|---|---|---|---|
| Oct 2026 | $1,115,000 | $1,300,000 | 22 |
| Nov 2026 | $1,200,000 | $1,420,000 | 19 |
| Dec 2026 | $1,038,000 | $1,228,000 | 20 |
| Jan 2027 | $1,023,000 | $1,211,000 | 20 |
| Feb 2027 | $1,105,000 | $1,308,000 | 20 |
| Mar 2027 | $1,169,000 | $1,383,000 | 23 |

The six modest goals sum to exactly **$6,650,000** and the six stretch goals to exactly
**$7,850,000**. If a table you are reading does not add up to those two figures it is out
of date — read the goals off the live month records instead, which are authoritative.

Closed months, 2026 ($K, in `board/history` → `months.2026`):

```
Jan 1067  Feb  963  Mar  799  Apr 1240  May 1355  Jun 1080
Jul 1264  Aug 1173  Sep 1614  Oct 1187  Nov 1060  Dec —
```

Jan–Sep are on the accrual books. **Oct and Nov are tracker figures** — re-point them to
the books if an income statement covering them arrives.

Holidays observed (these drive the business-day counts): New Year's Day, Memorial Day,
Independence Day, Labor Day, Thanksgiving, the day after Thanksgiving, Christmas Eve,
Christmas Day, New Year's Eve. Not observed: MLK, Presidents', Good Friday, Juneteenth,
Indigenous Peoples', Veterans Day.

---

## 8. Formulas — match the board exactly

```
rev        = mInstall + mMagento + mCheckMO
big        = min(mBigDeal, rev)
adj        = (rev - big) / daysElapsed          <- the run rate. Quote THIS, not rev/days.
projection = adj * daysInMonth + big
toGoal     = (mGoal1 - rev) / daysLeft          <- rev includes the big deal: it is banked
```

Window (Oct–Mar):

```
banked        = sum of closed months in the window + current month rev
daysLeft      = business days remaining in the window (see §7)
modestPerDay  = (6,650,000 - banked) / daysLeft
stretchPerDay = (7,850,000 - banked) / daysLeft
```

Compare `modestPerDay` / `stretchPerDay` against **`adj`**, never against `rev / daysElapsed`.
A big deal in the current month makes the raw rate meaningless — in December 2026 it was
$193K/day raw against $49.8K/day underlying.

**Two-month catch-up** (the board renders this card itself; useful in the Ben + Matt text
when the previous month missed):

```
pairGoal  = previous month's mGoal1 + this month's mGoal1
mustTotal = pairGoal - previous month's actual
stillToBook = mustTotal - rev
```

---

## 9. Known traps

- **`mPendInstall` is retired.** SCW does not factor pending install in any more. Leave it
  at 0 and do not report it. It is still visible on the board in a "With pending" tile and
  a burn-up chart line; removing those is an open piece of work.
- **The day count moves on its own.** The board recomputes `mDaysTD` from the calendar, so
  a record stamped two days ago will read a different elapsed count than the stored
  `mDaysTD`. Compute from today's business-day count, not from the stored field.
- **End date for the Xero P&L is today**, never the end of the month, or an in-progress
  month comes back wrong.
- **Dollars vs thousands.** Month records are whole dollars; `board/history → months` is
  **thousands**. Entering a month's close means writing e.g. `1060`, not `1059973`.
- **Close out a month** by writing its total into `board/history → months.<year>[<0-based
  month>]`. Until that happens the board shows "closed month, still assumed" and every
  window figure is an estimate.
- **No Slack edit or delete.** See §6.
- Do not put an API key in this repo or in any message.

---

## 10. Shape of a good update

Ben + Matt, for reference:

> **Dec 7 — December**
>
> **$599.2K booked through 4 of 20 business days**, including the **$400K big deal**.
> Strip that out and the underlying pace is **$49.8K/day**, which paces the month to
> **$1.40M — 134% of the $1.038M goal**.
>
> • Goal needs **$27.4K/day** over the 16 days left
> • Stretch needs **$39.3K/day**
>
> **The six-month window (Oct–Mar):** banked **$2.85M**, 79 business days left, modest
> needs **$48.2K/day**, stretch **$63.3K/day**, underlying rate **$49.8K/day**.
>
> Hold that and the window lands at **$6.78M**, just over the floor. The honest read: the
> big deal rescues November's miss, but it is a one-off — the recurring rate only just
> covers modest.
>
> _Sent using @Claude_

Revenue team, same day, no window figures:

> **Where we're at — December**
>
> **$599K booked through 4 business days.**
>
> • Goal is $1.038M — clearing it needs **$27K/day** over the 16 days left
> • We're running well above that
>
> Sixteen days left. $439K clears it.

Lead with what the numbers say, including when that is bad news. Micah has consistently
asked for the uncomfortable version — a month that is slipping should say so plainly, with
the figure that shows it.
