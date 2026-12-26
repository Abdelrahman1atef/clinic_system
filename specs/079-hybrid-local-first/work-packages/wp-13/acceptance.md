# WP-13 | Acceptance

What would let someone say the adaptive owner dashboard and the consolidated reporting are done, stated as cases rather than as an opinion. Each names what it proves, what it needs, and its state. **No case has been run**: this package has no implementation on master, so every row below is `Not run` and this file does not create an `EV-` record.

The suite is COMM-10, which master defines as "§9.8 cross-product including overrides, flags, parent, eligibility, caps, boundary times and security holds". The commercial half of that suite belongs to WP-07; the cases here are the reporting half, and the two are consumed together by T046.

## The cases

| # | Case | What it proves | Needs | State |
|---|---|---|---|---|
| A1 | The composed answer agrees with the report that owns each figure | The dashboard is a projection, not a second implementation: change the report service and the figure moves; the same window asked of both gives the same number | T081-01 | Not run |
| A2 | A figure the reader may not see is absent, not zero and not null | Disclosure is decided server-side and the shape of the absence cannot be misread as a real zero | T081-01 | Not run |
| A3 | A drill-through's rows carry the same period and scope as the figure above it | The three depths are one answer, so a row set cannot be from a different window | T081-02 | Not run |
| A4 | A week's total equals the sum of its days, and an over-long period is refused | The period is the existing period rules applied, not a second arithmetic, and a bad request is refused rather than clamped | T081-03 | Not run |
| A5 | A person entitled to two clinics sees both, named; one sees one; a total needing a third is not computed | Consolidation answers only for clinics the caller may read | T082-01 and **OD-30** | Blocked on OD-30 |
| A6 | The isolation proof: another clinic's consolidation cannot be obtained, a figure cannot be inferred by differencing two visible totals, and no row from an unentitled clinic appears | T082 is qualified, and the case is the one T046 consumes | T082-02 | Blocked on T082-01 |

## What "run" means for each

- **A1 to A4** are automated cases in `server/tests/`, run in band against a seeded clinic. A1 and A3 are mutation-checked: the case must go red when the composition re-derives a figure instead of reading it, and when a depth returns rows from another period.
- **A5** is automated once OD-30 is answered; until then its shape depends on what a group is entitled to see, which is the decision itself.
- **A6** is automated and named so that T046 can cite it. Its failure mode is a mutated entitlement read, not a wrong number: the case is about what a caller can reach, so it must be proved able to fail by widening that read.

## What this file does not claim

It does not claim any of these passes, and it does not stand in for the `EV-` records where those are owed. It also does not carry the commercial acceptance - a price, a grant, a right - which is WP-07's and is unaffected by a dashboard that shows it.

## The two things that hold the package open

1. **OD-30** (cross-organisation reporting) is the master plan's "separate specification and privacy review" and it gates A5 and A6. Nothing in T081 waits on it.
2. **T070** (grandfathering, refunds) is unbuilt, which T081's implementation inherits: the dashboard reads what exists, and if T070 changes a refund's shape the composition changes while the isolation proof does not.
