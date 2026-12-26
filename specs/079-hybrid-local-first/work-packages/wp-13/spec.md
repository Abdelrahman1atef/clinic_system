# WP-13 | Adaptive owner dashboards — specification

**Status:** specified by this document set's first slice. Documentation only: no product code, no schema, no route.

**Master trace.** Tasks T081 (implement adaptive owner management dashboard) and T082 (qualify consolidated reporting and organization isolation), gap G45 (P1, adaptive owner dashboards, CL/FIN/ACC, "progressive disclosure and authorized reporting evidence"), per `master-plan-r3.md`. Decisions reviewed: OD-30 (cross-organisation reporting).

**The inherited gap, stated first because it changes how this document is read.** T081's prerequisites are T080 and T070 (`master-plan-r3.md`). T080 is on master (WP-12 T080-01, departments, `#788`). **T070 is not**: WP-07's grandfathering and refunds sit behind T129 and T130, which sit behind T066 (open in review). So T081's *implementation* child inherits an unmerged prerequisite, recorded here rather than assumed away, and the specification is written so that the dashboard it describes does not depend on how T070 settles.

## 1. Purpose and value

A clinic's owner opens one screen and sees the day, the money and the patients, without asking anyone. Today the report module answers that question well for **one branch of one clinic on one day**, and it answers it nine different ways. What G45 asks for is progressive disclosure: the same owner sees the figure that matters, can ask why, and reaches the rows behind it — and what T082 asks is that the answer can be consolidated across a group **without** the consolidation becoming a hole between clinics.

## 2. What exists on master, read at `c2a59b97`

Every "confirmed" below was read from the file; every "missing" says how it was checked. The report module, `shared/report-periods.ts` and this directory are **unchanged between `c2a59b97` and `9122591b`** - `git diff --stat` over those paths is empty - so these citations hold at current master, and the two merges between them (#853, #850) touch other modules.

### 2.1 Nine report routes, all clinic- and branch-scoped

- **Confirmed:** `server/src/modules/report/report.routes.ts:31-43` mounts `/dashboard`, `/revenue`, `/revenue/by-doctor`, `/revenue/by-service`, `/outstanding`, `/historical-refund-debt`, `/appointments`, `/no-shows`, `/patients`. Every one is a `GET` behind `reportGuard(...)`; `/historical-refund-debt` additionally requires the `owner` role (`requireRoles(['owner'])`, line 38).
- **Confirmed:** the guard and the validators are per route (`report.validator.ts`), so each report has its own period and grouping rules rather than one shared shape.

### 2.2 The dashboard is a branch-and-day figure, and it already discloses by role

- **Confirmed:** `DashboardInput` (`server/src/modules/report/report.dashboard.ts:19-30`) carries exactly `organization_id`, `timezone`, `today`, `now`, `branch_id`, `date`, `scope` and `actor`. There is no list of branches and no organisation set: the unit of the answer is one branch on one day.
- **Confirmed:** the three scopes are `all`, `summary`, `financial` (`report.constants.ts:39`, `REPORT_SCOPES`), and the file's own header states what each sees: the accountant gets the money only, the doctor their own appointments, the new patients among them, and the money attributed to them, without insurer figures.
- **Confirmed:** the appointment figures are built from 021's `todayStats` rather than re-queried (`report.dashboard.ts` imports `appointment.today`), so the dashboard and the waiting list cannot disagree about the day.
- **Confirmed:** "upcoming in the next hour" exists only when the requested date is today (`isToday` in `appointmentFigures`).

### 2.3 The rows behind a figure are a CSV, not a drill-through

- **Confirmed:** `report.csv.ts` exposes `csvTable` and `buildCsv`, and the parts a caller may ask for are `CSV_PARTS`, defined and exported in `report.constants.ts:24` - the CSV file names them only in the comment above `csvTable` (`report.csv.ts:298`), which validates the requested part against that constant rather than owning it. So a report can be exported part by part, and the parts are the same list the validator holds. The audit registry names `report` as an entity type for CSV downloads (`export`) and prints (`print`) (`audit.registry.ts:263-265`).

### 2.4 Nothing reads across clinics

- **Missing, and checked how:** `grep -rn "platform" server/src/modules/report/` returns nothing, and every service entry point takes one `organization_id` in its input type. There is no consolidated view, no comparison between clinics, no saved report definition, no scheduled delivery, and no drill-through from a figure to the rows behind it other than the CSV.

## 3. What T081 adds

1. **One screen, three depths.** The owner's screen shows the figures that decide the day; each figure can be opened to the breakdown it is made of and from there to the rows. The existing per-route reports stay the sources — the dashboard composes them rather than re-deriving them, so a number on the screen and the report behind it are the same number by construction.
2. **Disclosure that follows the person, not the screen.** What `summary` and `financial` already decide server-side becomes the rule for the composed screen: a figure the person may not see is absent, not hidden by the client.
3. **A period that is not one day.** The dashboard is the day today; the owner's questions are the week and the month. The period rules (`shared/report-periods.ts`, with its groupings and limits) are the ones the other reports already use.

## 4. What T082 adds, and what OD-30 gates

1. **A consolidated answer across a group's clinics**, for a person entitled to more than one: the same figures, summed and comparable, with the clinic always named.
2. **The isolation proof, as a test**: a person entitled to one clinic cannot obtain a consolidated answer for another, cannot infer a figure by differencing two totals, and a group's consolidation contains no row from a clinic they are not entitled to. This is the case T046 consumes, so its name and its assertions are the qualification, not a smoke test.

**OD-30 is answered: no cross-clinic consolidation for now.** The owner decided on 26 December 2026 that reporting stays single-clinic, because the data belongs to the clinic and one clinic's owner never sees figures drawn from another's. So T082-01 and T082-02 stay specified and unbuilt rather than blocked, and nothing in this package builds a consolidated answer. What that leaves standing: §3's composition, which never leaves one clinic, and §4.2's isolation proof, which is the case that must pass unchanged if the answer is ever revisited - a "no for now" is not a reason to delete the proof that the boundary holds.

## 5. What this slice deliberately does not do

No change to a report's figures, no new route, no schema change, no client screen, no price, and no decision about what a group is entitled to see. Nothing here reopens a merged report: if the read finds a defect, it is filed as an issue rather than corrected in the slice.

## 6. Prerequisites and decisions

| Question | State | What this slice does about it |
|---|---|---|
| **OD-30 — cross-organisation reporting** | **Answered: no, for now** (owner, 26 December 2026). Reporting stays single-clinic | T082-01/02 stay specified and unbuilt; §4 records the answer, and §4.2's isolation proof stays the case that must pass if it is revisited |
| **T070 (grandfathering, refunds)** | Not built; behind T129/T130/T066 | Recorded as an inherited prerequisite for T081's implementation, not as a reason to park the specification. The dashboard reads what exists; if T070 changes a refund's shape, the composition changes and the isolation proof does not |
| **T080 (departments)** | On master (`#788`) | Nothing is blocked |
| Is the unit a branch or a clinic? | **Decided here: both, and the screen says which.** Every figure today is a branch's; a clinic's figure is the sum of its branches, and a group's is the sum of its clinics. The label is part of the answer, so a number cannot be read at the wrong level |

## 7. Acceptance for this slice

Every "confirmed" claim above cites a path read at `c2a59b97`; every "missing" claim says how it was checked; OD-30 is recorded with the owner's answer of 26 December 2026 rather than left open; and T070's absence is recorded as an inherited prerequisite.

## 8. What is still owed by WP-13

`plan.md`, `tasks.md` and `acceptance.md`, and the children they name: the composition and its three depths (T081), then the consolidation and its isolation proof (T082, after OD-30). This slice delivers the fact base those three documents are written on.
