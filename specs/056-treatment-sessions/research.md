# Research — 056 Treatment sessions

Decision / rationale / alternatives for every open point of the plan (no NEEDS CLARIFICATION left).

**R1 — Sessions are computed, not stored.** Decision: a plan's sessions are derived from the linked encounters and appointments (FR-003);
numbering is `row_number` over live visits by date + start. Rationale: owner decision #10 forbids a separate record; a stored number would
drift on every cancel / move. Alternatives: a `treatment_sessions` table (rejected — a second source of truth, RLS and tenant-tables
class), a stored `session_number` on the encounter (rejected — renumbering on cancel).

**R2 — One seam for the plan check.** Decision: `shared/session-plan.ts` (`registerSessionPlanCheck` / `assertSessionPlan`), registered
by the treatment-plan module, like `checkin-payment.ts` and 054's `arrival-category.ts`. Rationale: the appointment and encounter modules
already must not import treatment-plan (the dependency is treatment-plan → encounter through clinical hooks). Alternative: import the
plan repository directly (rejected — reverses the layering the architecture tests guard).

**R3 — A session visit with nothing billable.** Decision: `NoChargeReason` += `treatment_session` (system reason, set like
`covered_by_plan` / `free_follow_up`; `SYSTEM_NO_CHARGE_REASONS` gains it). Rationale: `systemReasonOf` returns `null` for a visit
that is neither covered nor a follow-up, which leaves the visit *Not invoiced* and listed in *Visits to invoice* — a false gap for a session
whose fee is 0 by rule. The enum value ships in the same enum migration as `VisitCategory.treatment_session`. Alternatives: reuse
`free_follow_up` (rejected — wrong meaning in reports and the UI), no reason (rejected — the gap above).

**R4 — Reports and the Today statistics.** Decision: the Today board's `new_consultations` / `follow_ups` counters and the revenue
report's consultation rows stay as they are; a `treatment_session` visit is **not counted** as either (it has no consultation line, so
the revenue report needs no row), and the board adds `treatment_sessions` to its stats object. The CSV label key
`reports.visit_categories.treatment_session` is added (en + ar). Rationale: counting a session as a follow-up would inflate the follow-up
figure the owner reads against the policy; a third counter is additive and no consumer breaks. Alternative: fold into follow-ups
(rejected).

**R5 — Which plans accept sessions.** Decision: Accepted or In-progress (FR-002); a Completed / Cancelled plan refuses a new link with
400 `errors.plan_not_open_for_sessions`; an existing link on a plan that later completes keeps its visit's category (fixed at arrival,
054) and shows in the plan's list. Rationale: spec + "never recomputed". Alternative: allow Presented (rejected — the patient has not
accepted the work).

**R6 — Reason required only when raising after acceptance** (spec decision 4): stored as the latest `session_count_reason`; the audit
record carries before / after / reason through the plan's update snapshot (the audit registry already records plan updates). Lowering
or setting before acceptance stores `session_count_reason = NULL` unless one is given.

**R7 — `treatment_session` and 054's rule.** Decision: in `arrivalCategoryFor` entries of the new category are filtered out before the
anchor search and the allowance count; the arrival decision itself is made in `encounter.arrival.ts` **before** calling the rule when the
appointment has a plan link (so the rule is not asked at all for a session). Rationale: keeps the rule pure and the 054 fixtures valid.

**R8 — Walk-in sessions.** Decision: the desk walk-in dialog sends `treatment_plan_id` (optional) to `POST /appointments/walk-in`; the
doctor's own walk-in visit (`POST /encounters` without an appointment) takes `treatment_plan_id` too; both validate through the seam and
stamp `treatment_session`. Alternative: no walk-in support (rejected — FR-006 asks for the dialog).

**R9 — Data step.** `encounters.treatment_plan_id` is backfilled only where the visit's live procedures all belong to one plan (the
spec); visits with two plans stay NULL (SC-004). Past categories are untouched (#11).

**R10 — Test impact.** Fixtures that build a plan, accept it, then book / check in must keep passing: nothing links an appointment to a
plan unless the new field is sent, so no existing flow changes category.
