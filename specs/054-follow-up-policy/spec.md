# Feature 054 — Follow-up policy (the owner sets it; the paid arrival starts it)

**Branch**: `054-follow-up-policy` · **Lane**: 3 (H1 §9 rule 23 + §5/§12; H4 the consultation fee; H5 a data step) — owner
"go" given 2026-10-30 in the chat (decisions below). **Merge only on the owner's "merge".** Spec version **MVP v1.54** (after
v1.53 of `bugfix/clinic-feedback-2026-10-30` — merge that first, or renumber).

**Written by** the planning session on 2026-10-30; **implemented by** another session (the owner's split to save quota).
Read `AGENTS.md`, `CLAUDE.md`, MVP spec §5 (Organization), §8 rules 18/21/22, §9 rules 23–24, §12 rules 14/27/28/33, §21
*Clinic Workspace* and *Billing*, and `specs/052-bill-handoff/` (the allowance this feature reworks) before starting.

## Why — the clinic's scenario (verbatim, 2026-10-30)

> «فتحت كشف لفريدة ٣ مرات ٢٤-١٠ ٢٧-١٠ ٢٩-١٠ بدون ما السيستم يرفض»
>
> «سيناريو بقى لو إحنا مثلاً جه مريض سجل مثلاً يوم واحد، وبعدين الدكتور فتح الزيارة أو مفتحش الزيارة، سواء كده أو كده هو كده
> كده سجل الاستشارة الأولى ودفع الكشفية. بعد كده جه بعدها بكام يوم، سجل متابعة خلال 14 يوم، المتابعة دي المفروض إن هي بتبقى
> مجانية، إلا لو خلاص إحنا خلصنا الشغل بس الدكتور هو اللي يحدد هو خلص ولا مخلصش يعني، لكن إحنا عايزين تكون المتابعة تبقى في
> خلال 14 يوم مجانية. ممكن يظهر تنبيه خلال ١٤ يوم لو المريض سجل بتحصيل رسوم كشف جديد أو كمتابعة مجانية»

**Today (v1.53)**: §9 rule 23 anchors the follow-up window only on a **completed** `new_consultation` encounter. A patient who
paid the consultation but whose visit the doctor never opened — or left open — has no anchor, so every later arrival is a new
consultation and is charged again (Farida: three consultation fees in five days). New clinics also allow one free follow-up
(052, `free_follow_ups` = 1).

## Owner decisions (2026-10-30, verbatim where quoted)

- **D1 — the paid arrival starts the window**: «if pation pay then the days calc from this time the day of pay not close the
  visit». The new-consultation **arrival** (check-in, where the consultation is charged) anchors the window whether the doctor
  opened the visit, left it open or closed it.
- **D2 — the owner sets the policy, "very very dynamic"**: «make this dynimic the owner want to make the free follow up not 14
  be 30 any like this and also it there is logic of pay or not for follow up the full chagre or lease, make this very very
  dinamic for owner to setup this also need to be visable to owner in todo». The owner chooses the window length (days), how
  many follow-ups the window holds, and the follow-up fee (free = 0, or any amount up to the full consultation fee). The
  policy is an item of the owner's *Finish setup* list.
- **D3 — use the follow-ups, then pay and reset**: «if the owner select 2 follow up and paid follow up the pation get in day
  and then the there 2 follow up in the piroid then the pation user there follow ups then he should pay next time and reset
  the days of follow ups, if owner select 2 times follow in 30 day and pation come there time day 15 and day 30 it is ok but
  after this the pation need to pay again». After the allowed follow-ups are used, or the window has passed, the next arrival
  is a new consultation (charged) and starts a new window from that day.
- **D4 — no desk override**: the alert informs; the doctor's *Treatment finished* (§9 rule 24) is the only early end.
- **Kept from 052 (D1b) unless the owner says otherwise**: a follow-up in which a service was **completed** (a treatment
  session) does not use one of the allowed follow-ups. *Ask the owner at the report if unsure; do not change it silently.*

## User stories

- **US1 (P1) — The paid arrival anchors the window.** Day 0 the patient checks in as a new consultation and pays; the doctor
  never opens the visit. Day 4 the same patient with the same doctor checks in: the visit category is **follow-up** and the
  fee is the follow-up fee (0 by default → nothing charged). Same when the day-0 visit is open or closed.
- **US2 (P1) — The allowance resets.** Policy 30 days / 2 follow-ups: day 0 paid, day 15 free, day 30 free, day 31 →
  new consultation, charged; day 31 starts a new window (day 40 → free follow-up).
- **US3 (P1) — The window passes.** Policy 14 days: day 0 paid, day 15 → new consultation, charged.
- **US4 (P2) — Treatment finished ends it early.** The doctor marks *Treatment finished* on day 3; day 5 → new consultation.
- **US5 (P1) — The desk sees why.** Booking, the walk-in dialog, the appointment dialog's check-in and the Today card show an
  alert: *Free follow-up — consultation on 24-10 with Dr Dina (3 days ago), 1 of 2 used, until 07-11* or *New consultation
  — the 2 follow-ups of the consultation on 24-10 are used* / *— the window ended on 07-11* / *— Dr Dina marked treatment
  finished on 27-10*. Bilingual.
- **US6 (P1) — The owner sets the policy in one place.** *Administration → Billing settings* gets a **Follow-up policy** card:
  *Window (days)* 1–365, *Follow-ups in the window* 1–20 or *No limit*, *Follow-up fee* (the clinic default; providers keep
  their own override in the same page) — one *Save*. The Finish setup list shows **Follow-up policy** (recommended) until
  the owner saves it once; it replaces 052's `free_follow_ups` item.

## Functional requirements

- **FR-001** (§9 rule 23 rewrite) The category of an arrival for patient P with provider D on local day X is `follow_up`
  when there is an **anchor**: P's most recent **new-consultation arrival** with D, not cancelled and not a no-show, dated
  within `follow_up_window_days` before X (inclusive, organisation time zone), whose case D has not closed (rule 24) by it or
  a later visit — **and** the follow-up arrivals with D after that anchor that use the allowance are fewer than
  `free_follow_ups` (NULL = no limit). Otherwise `new_consultation` (which becomes the next anchor).
- **FR-002** An **arrival** = an appointment that reached Awaiting payment, Checked-in, In-progress or Completed (a walk-in
  too). Its category is **fixed at the arrival** in a new column `appointments.visit_category` (nullable `VisitCategory`) in
  the same write as the arrival (check-in, walk-in check-in, early check-in of §8 rule 28, an encounter created without an
  appointment) and never recomputed. A later cancellation of the arrived appointment removes it from the history (it is not
  an arrival any more).
- **FR-003** An encounter created from an appointment copies the appointment's fixed `visit_category` (so the visit, its
  invoice line and the check-in fee agree); an encounter without one (legacy) keeps today's computation.
- **FR-004** "Uses the allowance": a follow-up arrival counts unless its visit has a **completed** procedure (052 D1b, kept).
  In-progress visits **do** count now (the arrival is what counts, D1/D3). Cancelled / no-show never count.
- **FR-005** The visit-category answer (`GET /appointments/visit-category`) and the Today card gain `follow_up_basis`:
  `{ reason: 'first_visit' | 'in_window' | 'allowance_used' | 'window_passed' | 'case_closed', anchor: { date, appointment_id,
  provider: { id, name, name_ar } } | null, window_ends_on: date | null, used: number, allowed: number | null }`.
- **FR-006** Policy fields stay where they are stored (`organizations.follow_up_window_days`, `free_follow_ups`,
  `default_follow_up_fee`, providers' `follow_up_fee`); new `organizations.follow_up_policy_confirmed_at` (nullable
  timestamp) is stamped by the first save of the Follow-up policy card (`PUT /billing-settings` or the organisation update —
  pick the endpoint that already owns the most fields; the Owner only, audited as today).
- **FR-007** Onboarding: recommended item `follow_up_policy` (path `/admin/billing#follow-up-policy`), done once
  `follow_up_policy_confirmed_at` is set; the 052 item `free_follow_ups` is removed (a clinic that chose the allowance before
  gets the stamp from the data step, FR-009).
- **FR-008** New clinics: keep `NEW_CLINIC_FREE_FOLLOW_UPS` = 1 and window 14 — **confirmed by the owner 2026-10-30**:
  "keep 14 days and 1 follow-up for new clinics". The to-do item makes each owner choose their own.
- **FR-009** Migration `<ts>_follow_up_policy` (additive + data steps, rollback file): `appointments.visit_category`;
  `organizations.follow_up_policy_confirmed_at`; data step 1 backfills `appointments.visit_category` from the linked live
  encounter for arrived appointments; arrived appointments **without** an encounter are backfilled as `new_consultation`
  when their check-in invoice has a live consultation line charged at the new-consultation fee, else left NULL (not counted);
  data step 2 stamps `follow_up_policy_confirmed_at` where `free_follow_ups` is not NULL (052's item was done). Replay test
  under `server/tests/migrations/`.
- **FR-010** Billing: the check-in fee (§12 rule 28, `invoiceService` check-in paths), the walk-in fee, `draftOnCompletion`
  (`free_follow_up` no-charge reason) and the reports read the fixed category; nothing else in billing math changes
  (`billing-math.ts` untouched — H4 limited to which category applies).
- **FR-011** Client: the alert component (one, shared) in `BookAppointmentDialog`, `WalkInCheckInDialog`, `AppointmentDialog`
  (before *Check in*), the Today card / waiting table (a chip `Free follow-up 1/2` or `New consultation` with the reason in
  its title); the Follow-up policy card; help topic `follow_up_policy` (en + ar); every string en + ar.
- **FR-012** Parity: `server/src/shared/visit-category.ts` stays the one rule (pure function), mirrored nowhere new; the
  fixture `server/tests/fixtures/visit-category-reference.json` gains the arrival cases (US1–US4, open visit anchor, no-visit
  anchor, cancelled arrival, no-show, two doctors, allowance 2 in 30 days with days 15 / 30 / 31, closed case).

## Success criteria

- **SC-001** Farida's three arrivals (24-10 new + paid, visit never opened; 27-10; 29-10) with policy 14 days / no limit give
  new, follow-up, follow-up — one consultation fee.
- **SC-002** Policy 30 days / 2: arrivals day 0, 15, 30, 31, 40 → new, follow-up, follow-up, new, follow-up.
- **SC-003** The alert names the anchor date, the doctor and the reason on every check-in path; no path charges a follow-up
  fee different from what the alert said.
- **SC-004** The owner changes window / count / fee in one card with one save; the to-do item clears.
- **SC-005** The existing visit-category, free-follow-ups, check-in, walk-in and report tests stay green (update only the
  cases whose expected answer the new rule changes, each named in the commit).

## Out of scope

- A desk override of the category (D4). Per-provider window or count (the clinic's policy applies to every provider; the
  fee keeps its per-provider override). Refund of fees charged before this feature.
