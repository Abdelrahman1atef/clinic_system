# Clinic Management System — MVP Specification v1

> **Document Version:** 1.83
> Amendment (2026-12-04, owner requested): Clinical content (§§9, 12, 20, 28, 29) shows every tab to every authenticated clinic user. Shared clinic catalogues, clinic-wide suggestions and prescription sets, and document wording are readable regardless of role. Existing write, delete, wording-edit, and confirmation permissions remain enforced; personal content stays private. This supersedes earlier edit-only access rules for these shared reference read endpoints.
> Amendment (2026-12-04): §8 rule 22 / §9 / §13 — an unpaid admission preserves its required reason in visit detail and alerts the assigned doctor and active branch-authorized system Owners/Admins with patient, admitting user and reason. This is an admission exception, not a fee waiver; no advance approval is required. §12 rules 28–29 — service invoice detail and PDF must retain visible context for the separate live reception consultation invoice (reference, status, total, patient balance, and paid amount for full readers). The consultation remains charged once on its original invoice; the service invoice totals stay unchanged.
> (1.81 — 2026-12-03, owner approved: the default Doctor role can record patient payments, §20.)
> (1.80 — 2026-11-30, owner supplied the bilingual dental service catalogue; editable SAR reference prices, branch-safe seeding, and unresolved rows held inactive, §12.)
> (1.79 — 2026-11-29, owner approved: manage clinic options from Clinical content, §§7, 9, 12 and 20.)
> (1.78 — 2026-11-29, owner approved: front-desk dashboard layout and branch team management, §§5, 6 and 15.)
> (1.77 — 2026-11-28, owner approved: visits show both dentitions automatically, §10 rule 7.)
> (1.76 — 2026-11-28, owner approved: select existing patient tags in search, switch between table and cards in the waiting-room drawer, and debounce visit note saves, §§7–9.)
> (1.75 — 2026-11-28, owner approved: the assigned provider can identify collectors on their visit and check-in invoices, §§12 and 20, and the default Doctor role includes Patients Update, §20.)
> (1.78 — 2026-11-30, feature 077, owner approved: country-aware owner-selected medical rest recommendation templates.)
> (1.74 — 2026-11-28, owner approved: the visit header collapses to a compact patient bar on scroll, §7 rule 7 and §9 rule 16.)
> (1.73.1 — 2026-11-28, owner approved: zero-fee follow-ups use the check-in invoice workflow, §§8, 12 and 20.)
> (1.73 — 2026-11-27, feature 075, owner approved: compact clinical visit layout, grouped tooth findings, and service execution progress and collection columns, §§9–10, 12 and 20.)
> (1.72 — 2026-11-26, feature 074, owner approved: visit history, visit invoices, clinic activity, and visit document and prescription refinements.)
> (1.71 — 2026-11-25, feature 073, owner approved: waiting-room filters, recall and payment receipts, §8 rules 26–27 and 32.)
> (1.70 — 2026-11-24, feature 072, owner approved: shared waiting-room views and sounds for staff chat and patient activity, §8 rule 32 and §13 rule 23.)
> (1.69 — 2026-11-24, feature 071: record rows open their existing details across the clinic app and operator console.)
> (1.68 — 2026-11-24, feature 070: visit workflow, billing visibility, provider document assets and chat alerts.)
> (1.67 — 2026-11-24, feature 068, owner request and explicit "go": development/staging owner-only database snapshots;
> §24 P24/P58 amendment below covers sealed fields, migration compatibility and managed PostgreSQL role inheritance.)
> (1.66 — 2026-11-23, feature 067, owner request and decisions 2026-11-23: §8 rule 32 — a doctor's waiting room is a simple
> list (Waiting / In chair / Done, one main button per row); rule 33 — a second check-in of a patient who is already checked in
> today warns the desk and goes ahead only once confirmed.)
> (1.65 — 2026-11-22, feature 066, Claude queue item 6: §12 rules 18, 20, 44 and 49 cover post-payment settlement,
> debt-reopening refunds, discount approval and patient credit; §18–§20 cover states, settlement records and permissions.)
> (1.63 — 2026-11-03, feature 063 clinic e-invoicing (finish plan D2, D3, D18; planner decisions 2026-11-03): §12 rule 43 — the clinic's own invoices and
> credit notes become ZATCA e-invoices (Phase 1 / Phase 2) in a clinic that has been onboarded and switched the feature on: one signed document per buyer, one gapless chain per
> solution unit, Phase 2 QR, reporting within 24 hours, an issued invoice never cancelled (credit note only); §19 four new tenant tables and `einvoice_mode` on invoices and credit
> notes; §20 the pair E-invoicing Read / Manage; §25 part 3 note that the clinic reuses the platform's `shared/einvoicing`. Spec: `specs/063-clinic-einvoicing/`.)
> (1.64 — 2026-11-21، الميزة 065: اعتمد المالك تحسين بحث المرضى (§7)، وقائمة الانتظار وإعدادات العيادة (§5 و§8)،
> وتوثيق المتابعة المجانية بفاتورة صفرية (§12)، ومحادثات الموظفين داخل العيادة (§6 و§13 و§17 و§19 و§20).)

> (1.63.19 — 2026-11-21, owner notes 2026-11-12 and 2026-11-13, Claude queue 7–8: §6 rule 35 scopes provider
> lists, bookings, walk-ins and visit reassignment to providers who work in the branch. §12 rule 48 copies a price list
> when a branch is created and lets staff fill an existing branch through Services Write. Concurrent copies add each name once.)
> (1.61.5 — 2026-11-03, production readiness audit C3 (F-004 / D20, F-005 / D20, F-012, F-014, F-019, F-035): §10 X2 — the cohort
> export carries the chart and the periodontal content (not only tokens), always anonymised, with one pseudonym per patient per file, the month of an event and
> never its day, filtered by date range and, for the periodontal sets, exam type; §10 P14 — a new exam with no type given follows from the patient's earlier
> exams; §10 P23 — a microbiology sample can be corrected and deleted in the app; the patient picker searches as you type, the appointment dialog writes its date
> like every other date, the invoice list opens on `?status=`; no migration.)
> (1.61.4 — 2026-11-03, production readiness audit C2b (CLN-05 / D12): §10 — perio bleeding is *not recorded* until it is entered
> (`PerioSite.bleeding` nullable; the entry grid records it in three states and offers *No bleeding on the other sites*), and P19 suggests *health* and
> *gingivitis* only when bleeding was recorded (yes or no) on every probed site, else nothing is suggested and *bleeding* is named as missing; migration
> `…_perio_bleeding_not_recorded`.)
> (1.61.3 — 2026-11-03, production readiness audit E1 (MSG-03, MSG-07, MSG-08, C6-09, C6-10, C6-12 to C6-15, C6-19; decisions D7, D8, D19): §13 — a queued message expires (6 hours for an automatic one, 24 for a manual or campaign one, counted from the later of its creation and the window opening it was last held for, `messages.deferred_until`) and the worker re-checks, at sending time, the appointment a reminder is about (cancelled, done, gone or under way → skipped) and the send window (automatic: the message window; campaign: the marketing window — outside it the job waits for the window to open, no attempt used); a WhatsApp or SMS provider that does not answer in time is not retried (outcome unknown, the sender is told); recording an accepted send is outside the provider call; the monthly allowance is checked and the row inserted under one lock; the platform e-mail sender carries the clinic's Reply-To and SMTP must start TLS (STARTTLS, or port 465); a reminder's dedup key carries the start of the patient's earliest appointment that day (a move to another time is reminded afresh); §14 rule 20 — the stop words are stop, unsubscribe, cancel, end, quit, opt out, إيقاف, ايقاف, توقف, الغاء, إلغاء, الغاء الاشتراك, matched after normalising case, punctuation, diacritics and Arabic letter forms, the opt-out is confirmed once per stop, and on the shared platform number a stop belongs to the clinic whose message the patient replied to (`context.id`), else to every clinic that messaged them from it in the last 30 days; the campaign runner needs the segmentation module; §25 P23 — an entry for a number nobody owns is skipped and noted, the call still answers 200)
> (1.61.2 — 2026-11-02, production readiness audit C2 (CLN-13 / D9, T2-4 / D21, CLN-10 / D10, C4-15 / D11, CLN-08, CLN-09, CLN-06,
> C4-24): §8 rule 16 — an appointment with no visit is completed only by an Owner or Admin, with a reason that is kept, audited and listed in *Visits to
> invoice* (`state=no_visit`); §9 rule 9 / 30 — reopening a completed visit needs a reason shown with *Edited after completion*; §7 rule 3 — duplicate
> detection also matches the national ID and the Arabic name with the date of birth, and the pickers show file number, age and ID; §10 X5 / §16 —
> reports and exports name their tooth notation (visit report teeth, CSV `tooth_fdi` / `tooth_universal`); §11 — a procedure linked to a planned item on
> another tooth warns; §27 DM6 — a recorded photo-consent refusal blocks photographs until a new consent is recorded; DM7 — the biopsy alert and follow-up
> stay open until the patient is told, whatever the result; migrations `…_complete_without_visit`, `…_visit_reopen_reason`.)
> (1.61.1 — 2026-11-02, production readiness audit C1 (CLN-04, C4-27, C4-25): §9 rule 29 and §21 Encounter 12–14 —
> clinical writes at the version the writer saw: a write may carry `expected_updated_at` (the record's `updated_at` as the client read it); a
> record changed since answers 409 `errors.stale_write` and is never overwritten (the patient file with its allergy lists, the visit's notes and
> follow-up, findings, procedures, tooth records, treatment plans, the visit intake); visit status moves are decided once; a plan transition
> re-reads the plan's status inside its lock; no migration.)
> (1.61 — 2026-10-31, feature 061 (VAT checked at issue, owner decision 2026-10-31 "VAT option b"): §12 rule 42 — at
> *Issue* the tax terms (the clinic's VAT rate, the citizen exemption, each service line's `vat_exempt`) are read again; a draft whose terms
> changed is refused (409 `invoice.vat_changed`) until *Refresh*; Refresh re-reads them on every draft kind; an issued invoice, its
> credit notes and its audit entry keep the checked terms; a service line's tax follows its service; no migration.)
> (1.60 — 2026-10-31, feature 060 (desk bill alerts, owner decisions 2026-10-30): §12 rule 40 — the desk
> is alerted to bills: a home card *Bills to collect*, a pop-up with a chime (user preference `bill_alert_sound`, §6 rule 9), a
> bell notification (§13 rule 23 (d)) and a badge on the Invoices menu, for the branch's Payments Create holders, on three
> events — a doctor sends the bill, a visit is closed with an amount due, a patient who owes from before arrives;
> `GET /billing/to-collect`; no migration.)
> (1.59 — 2026-10-31, feature 059 (owner decision 2026-10-30, "Always"): §9 rules 9 / 25 — a doctor with Encounters Update (own scope) reopens their own completed visit at any time (`POST /encounters/:id/reopen`; another doctor's visit 404); Owner/Admin unchanged; the visit page and the doctor's *Closed visits* rows offer *Reopen visit*; §20 note, §21 Encounter 2.)
> (1.58 — 2026-10-31, feature 058 (additional cost approval; owner decisions 2026-10-30 #4, #5, #8, #9, see
> `specs/058-additional-cost-approval/spec.md`): §11 entity `AdditionalCostRequest` and rules 23–26 (a request on an accepted or in-progress plan,
> the patient's consent recorded by staff, the financial approval, withdrawal and expiry — three separate events); §12 rule 41 (nothing
> is billed from an unapproved request; the approval adds a planned procedure or agreement version n+1); §19 table and indexes; §20 new
> resource `Additional Costs` (Request, Record consent, Approve, Read); `Procedure` / `PlannedProcedure.additional_cost_request_id`; migration
> `…_additional_cost_approval`.)
> (1.57 — 2026-10-31, feature 057 (pricing agreement; owner decisions 2026-10-30 #3, #11, #12, see
> `specs/057-pricing-agreement/spec.md`): §11 `TreatmentPlan.pricing_mode` (per session — every plan before v1.57 and the default — or fixed
> plan), entity `PlanAgreement` (version 1 at acceptance for both modes; the live agreement = the latest version not superseded) and rules
> 20–23 (the pricing choice at acceptance, the agreed total and Full / By phase schedule, enforcement of the agreed total, old plans
> untouched); §12 `LineKind.plan_agreement`, `InvoiceItem.plan_agreement_id` / `treatment_phase_id` and the fixed-plan billing rule (cash
> only, VAT as a service line, never above the agreement, credit notes and cancelled invoices free the amount, visits leave a fixed plan's
> planned work to the agreement); §19 table and indexes; §20 note (no new permission pair); migrations
> `20261031200000_pricing_agreement_enum` and `20261031200100_pricing_agreement`.)
> (1.56 — 2026-10-31, feature 056 (treatment sessions; owner decisions 2026-10-30 #4, #7, #10, #11, see
> `specs/056-treatment-sessions/spec.md`): §11 `TreatmentPlan.expected_session_count` and rules 17–19 (the doctor's estimate of the
> plan's visits — a medical reason when raising it after acceptance, every change audited; sessions are *computed* from linked
> visits and appointments, numbered Session k of N, nothing for the doctor to fill in); §8 `Appointment.treatment_plan_id`; §9
> `Encounter.treatment_plan_id`, rule 23 — `visit_category` += `treatment_session` (an arrival booked or linked as a session of an
> Accepted / In-progress plan: no consultation fee, never anchors or uses a follow-up); §12 rule 14 and rule 27 (system no-charge
> reason `treatment_session`); §19; §20 note (no new permission pair); migrations `20261031100000_treatment_sessions_enum` and
> `20261031100100_treatment_sessions`.)
> (1.55 — 2026-10-30, feature 055 (dev clock, owner request 2026-10-30): development-only
> tooling — `DEV_TIME_TRAVEL=true` together with an explicit `NODE_ENV=development` mounts `/api/v1/dev/clock` and shows a
> *Dev clock* control in the clinic app header that moves the API process clock and the browser clock together (Redis
> `dev:clock:offset_ms`, survives a restart until *Reset*); database defaults such as `created_at` stay real; nothing exists
> in production, test or any other build. No entity, permission or business rule changes — Appendix B only.)
> (1.54 — 2026-10-30, feature 054 (follow-up policy; the tester's scenario *a patient opened three
> times in six days without the system refusing* and the owner's decisions D1–D6 of the same day, see
> `specs/054-follow-up-policy/spec.md`): §9 rule 23 rewritten — the visit category is decided at the **arrival** (check-in,
> walk-in, early check-in), not at a completed visit: the paid new-consultation arrival anchors the follow-up window
> whether or not the doctor opened the visit; the category is fixed on the appointment with the clinic's policy of that day
> (window, allowance — a later change never moves it) and two arrivals at once cannot take the last free follow-up; a treatment
> session (a visit with a completed service) never uses the allowance; the answer and the Today card say why
> (`follow_up_basis`); §5 `Organization.follow_up_policy_confirmed_at` and the *Finish setup* item `follow_up_policy`
> (replaces `free_follow_ups`); §8 `Appointment.visit_category`; entities `FollowUpEntitlement` (one per new-consultation arrival: patient, provider, anchor appointment, window days, allowed count — empty = no limit —, fee snapshot, starts_on / ends_on, closed state) and `FollowUpRedemption` (one per follow-up arrival that uses it, with its slot number; unique per appointment and per slot — owner review 2026-10-31); §19 tables, column and index; §21
> Clinic Workspace; migration `20261030200000_follow_up_policy`.)
> (1.53 — 2026-10-30, clinic feedback 2026-10-30 and the owner's decisions of the same day:
> §5 `Organization.services_need_diagnosis` — clinics are created with it on and the existing ones were switched on once
> (migration `20261030100000_services_need_diagnosis_on`); §12 rule 37 — *My collections* over a period `from`–`to` (at
> most 31 days, `by_day`, the slip prints the period); §10 rule 12 — every tooth picker opens on both dentitions whatever the
> age.)
> (1.52 — 2026-10-30, clinic feedback 2026-10-30 (owner's request): §8 rule 27 — a past day's
> waiting room is no longer without actions: its visits keep *Open visit* (a visit that exists), *Close visit* (an In-progress
> visit) and *Patient file*, on the table as on the cards; check-in, call, starting a visit, payment, intake, no-show and
> booking stay today's only. No server change — `POST /encounters/:id/complete` has never depended on the day.)
> (1.51 — 2026-10-28, feature 053 (prescriptions, clinic feedback 2026-10-28; owner decisions
> 2026-10-28, phase 1 — pharmacy sending is phase 2): new **§28 *Prescriptions*** — module `core.prescriptions` on every
> plan; a per-clinic drug catalogue seeded for dental clinics (no controlled drugs); prescriptions drafted and issued in a
> visit (In-progress, or Completed the same local day) by its provider with a licence number, several per visit, linked to
> the visit's diagnoses, numbered `RX-YYYY-NNNNN` at issue, immutable once issued (cancel with a reason, *Correct* = cancel
> + copy); safety warnings (allergy, condition, medication, pregnancy, duplicate class, dose, age) that never block a match
> but need one recorded *Issue anyway* when high; a bilingual A5 print (A4 by setting) with Latin generic names, directions
> in the patient's language and a QR code; favourite sets, repeat, child dosing from the intake weight, a *Recent
> prescriptions* card and an *On course* chip, the front desk's print and send of today's prescriptions (rules RX1–RX22,
> entities, endpoints — the rules marked *(1b)* are built by the feature's phase 1b); §5
> `Organization.prescription_paper_size`; §6 a provider's licence number and specialty edited in Admin → Users; §7
> `Patient.allergy_status`, `pregnancy_status` / `_on` / `pregnancy_due_on` *(1b)*, summary key *(1b)* and timeline type
> `prescription`; §9 rule 16 *Prescription* section, rule 21 next steps; §13 template type `prescription` and three
> placeholders, related type `prescription` *(1b)*; §16 report kind `prescription`; §19 tables and indexes; §20
> *Prescriptions* and *Drug Catalog* rows, note (f); §21 *Prescriptions* edge cases; §22 step; §23 note; §25 export /
> deletion classes. **1.51 addition (phase 1b, 2026-10-28)** — no new version: the rules marked *(1b)* are now built as
> written and no existing rule changes; §28 records the details as built — `POST /prescriptions/:id/send/preview`, one
> source per new draft (`items` | `set_id` | `repeat_of`) with a `skipped` list, the visit list's `dosing` and
> `on_course`, the child-dosing functions of `shared/dose.ts`, the safety rules `allergy_unknown` (replacing the info
> `no_allergies`), `pregnancy_confirm`, `weight_missing` / `weight_stale`, `paed_dose_range` / `paed_daily_max` /
> `paed_single_max`, `formatPrescriptionLines`, six seeded sets and six seeded `prescription` templates, the Today field
> `prescriptions_ready`, the hub summary `{ recent, on_course, open_visit }`, the allergy-status and pregnancy rules with
> their refusals; migrations `20261029160000_prescriptions_speed_enum` and `20261029170000_prescriptions_speed`.)
> (1.50 — 2026-10-28, feature 052 (bill hand-off; the dentist's feedback of 2026-10-27 items
> 1–3, owner decisions 2026-10-28): §12 rule 38 — *Send insurance bill* / *Send cash bill* (`POST /encounters/:id/bill`,
> new **Invoices Send**: Owner, Admin, Doctor own visits) prepares the visit's draft while the visit stays open, the desk
> collects; Invoice `bill_as` (`coverage` | `cash`, rule 16); rule 39 — a supplementary invoice for work added after the
> visit's invoice was issued (at most one draft per visit; closes owner item A8-2); rule 35 — *Collected by* on the visit's
> services (`GET /encounters/:id/billing`), *Received by* on payment tables (names for Payments Read); rule 19 — a visit
> with an issued, uncredited invoice cannot be cancelled; §5 `Organization.free_follow_ups` (1–20, empty = no limit; new
> clinics are created with 1, existing clinics keep no limit and get a recommended *Finish setup* step, SR1) and §9 rule
> 23 — follow-ups without a service use the allowance, then the next visit is a new consultation; §8 rules 21 / 27 — an
> open visit's sent bill on the Today card and the waiting table; §9 rules 9, 21, 28; §12 rules 13, 14, 27, 29; §15 note;
> §19 indexes; §20 row and note; §21 Encounter 2, Clinic Workspace 12–15, Billing 24–31; §22.)
> (1.49 — 2026-10-28, feature 051 (doctor's visit flow; clinic feedback 2026-10-27, owner
> decisions 2026-10-28): §8 rules 18 and 27 — *Open visit* starts, resumes or opens a visit (a completed one read-only),
> *Close visit* completes it from the page or the doctor's row, a doctor's waiting room opens on *Open* with *Closed visits
> (n)* and folds *Done* behind *Show closed visits (n)*; §9 rule 16 — one *Diagnosis* section (intake, complaint, signs and
> symptoms, notes, diagnoses), *Visits* lists every visit the reader may see with an upload per visit (drift fixed: no
> two-row fold since 2026-10-23); rules 8, 10, 21 — *Close visit* names the completion; new rules 26 (a service linked to a
> diagnosis of the patient, required by `Organization.services_need_diagnosis`) and 27 (one procedure per tooth, quantity
> 1); §5 the setting; §9 Procedure `diagnosis_id`; §19 index; §20 note; §21 Encounter 5–11; §22 steps 9, 11, 14, 16.)
> (1.48 — 2026-10-28, feature 050 (reception money; the dentist's feedback of 2026-10-27, owner
> decisions 2026-10-28 D1–D6): §20 new row **Income — Read** (Owner, Admin, Accountant; Doctor (a) own; never the
> Receptionist or the Assistant) covering provider income, insurer receivables and the insurer-payment list; Payments Read
> for the Receptionist becomes (a) — the payments and refunds the user recorded, in the work lists only (a patient's or an
> invoice's payments, receipts and the Today board stay whole); §12 rule 37 *Own collections* — *My collections* and the
> hand-over slip, keyed on the recorded instant, never the payment date (`GET /billing/collections`); §12 rules 22 and 25
> and §15 rule 16 amended; §8 rule 25 note; §6 *Default Roles* Receptionist and Doctor lines; §19 payments index; §20 notes
> and a data step for existing organisations; §21 *Billing* 17–23.)
> (1.47 — 2026-10-28, feature 049 (setup readiness; owner request and decisions 2026-10-28): §5
> *Setup Readiness Amendment* SR1–SR10 (SR10 added 2026-10-29: what a new branch or member still needs) — a *Finish setup* list for the Owner and Admins (a dashboard card, and a bar on every
> screen until the required steps are done), computed from the clinic's data, for every clinic (not only sign-ups): a
> provider, each provider's consultation fees, the billing settings confirmed, working hours in every branch; a consultation
> fee **not set** is not 0 — the clinic's default fees are optional (NULL = not chosen), a fee of 0 is chosen on purpose
> (free), and only the actions that need an undecided fee or unconfirmed billing settings are refused, with 409
> `setup_required` and a link to fix them (check-in and walk-in check-in while the clinic collects first or the arrival is
> early, a doctor's walk-in visit, the check-in invoice, issuing an invoice); `Organization.billing_confirmed_at`; the Owner
> can be made a provider when the clinic is created (sign-up, console, `bootstrap --owner-is-provider`); §6 `is_provider`
> row; §8 rules 22–23; §9 rule 8; §12 Organization row and rules 12, 14, 17, 27, 28, 35; §19; §20 note; §21 *Setup
> readiness*; §22 step 0; §25 P15; §26 G21–G22. Existing clinics (owner decision D1 = A): a default fee of exactly 0 becomes
> *not set* (asked once), other values and every provider's own fee stay; the billing settings count as confirmed from
> their first recorded save, first issued invoice or first payment.)
> (1.46 — 2026-10-28, feature 048 (registration polish, the clinic's feedback of 2026-10-27;
> owner decisions 2026-10-28): §7 rule 12 — a patient without a photo shows a man or woman figure for a male or female
> patient, initials only when the gender is not recorded or `other`; `gender` row — the Male / Female choice carries the
> same figure; `date_of_birth` row and rule 15 — a date of birth (and an import's registration date) is never after the
> clinic's today in its own time zone (§5), today itself accepted at any hour, no lower limit; §8 rule 18 — Arabic
> names: the waiting room «قائمة الانتظار», the appointment waitlist «قائمة انتظار الحجز»; §21 Patient 6–7.)
> (1.45 — 2026-10-27, feature 047 (branch access, production readiness audit 2026-10-25 Wave 2
> TEN-02; owner decisions 2026-10-27): §6 rule 4 and rule 35 — a member works in the branches they are assigned to (one
> default, the active one switched in the header and sent as `X-Branch-Id`); the work lists and every action are limited to
> them; the patient file stays clinic-wide (every branch, read); `branches:access_all` (Owner, Admin, Accountant) sees
> every branch; §19 `user_branches`; §20 note; §21 Branch access edge cases.)
> (1.44 — 2026-10-27, feature 046 (reception and visit decisions, production readiness audit
> 2026-10-25 Wave 2 — CLN-03, CLN-12, CLN-14; owner decisions 2026-10-27): §8 rules 28–31 — an early (or late) arrival is
> checked in after a warning and moves to today, paid before the visit; a no-show before its time asks first and can be
> undone (the count lowered); a doctor's day moved or cancelled in bulk with the patients told; a date move clears the
> ticket (rule 24); §9 rule 25 — reopening a completed visit leaves its appointment Completed and marks the visit *Edited
> after completion*; §18, §21 Appointment 5 and 11–13.)
> (1.43 — 2026-10-27, feature 045 (three-decimal currencies, audit 2026-10-25 FIN-04): §12 rule
> 36 — clinic money in the currency's own minor digits (three for KWD / BHD / OMR / JOD): stored `numeric(13,3)`,
> computed in minor units, validated and shown with those digits; §19 column precision.)
> (1.42 — 2026-10-26, feature 044 (launch blockers, production readiness audit 2026-10-25
> Wave 1): §8 rule 26 — the waiting-hall screen opens with a hall-screen link (`WaitingDisplay`, Branches Write), never a
> staff session (TEN-01); §13 rule 22 and §25 rules P20 / P23 — a manually connected WhatsApp number needs its app
> secret and gets its own webhook address and verify token, the shared webhook route is on whenever `META_APP_SECRET`
> is set, a number's own route acts on its clinic only (MSG-01 / 02 / 06); §25 rules B5 / B6 — a confirmed payment is
> applied (`paid_by_payment_id`), never charged again, and an upgrade charge without an answer is resumed under its own
> key (FIN-01 / 02); rules B15 / B16 / B18 — production refuses the sandbox e-invoicing provider unless acknowledged
> and placeholder seller data with a real one, sandbox documents print as test documents (FIN-03); §3 O4 / O10 —
> certificate and job-queue alerts, a paging webhook, a hardened (switched-off) workflow; §22 — browser journeys for
> the front desk and accounts; §7 rule 14 — a full name matches word by word (found by those journeys); App. B
> `ALLOW_SANDBOX_EINVOICING`, `META_WEBHOOK_VERIFY_TOKEN`, `GRAFANA_ALERT_WEBHOOK_URL`)
> (1.41 — 2026-10-26, feature 043 (pilot blockers, production readiness audit 2026-10-25
> Wave 0, CLN-01 / CLN-02): §7 rule 7 — the patient's medical notes are an alert beside allergies, chronic conditions and
> medications (hub header, *Overview*, every pinned patient strip) and are edited in the patient form; §10 *v1.41* note —
> every tooth shown or printed is in the reader's notation, and a printed record with teeth names its notation (Palmer
> prints in FDI))
> (1.40 — 2026-10-24, feature 041 (waiting-room table; owner request queued by Codex and owner
> decisions 2026-10-24): §8 *Waiting-Room Amendment* rules 24–27 — a daily ticket number per branch given at arrival
> (`appointments.ticket_number`), who checked the patient in (`checked_in_by`) and who recorded the check-in fee's payments
> (Payments Read only), *Call patient* (`POST /appointments/:id/call`, `called_at` / `called_by` / `call_count`) with the
> branch's call mode chosen by the Owner (`branches.call_mode`: table only, sound, or sound and a waiting-hall screen
> `/waiting-display` fed by `GET /appointments/calls`), and the waiting room as a table (ticket, actions, file number,
> patient, doctor and room, visit type, arrival, waiting time, status, payment, checked in by, fee taken by) with the cards
> kept behind a per-user *Table / Cards* switch (§6 rule 9 `waiting_view`))
> (1.39 — 2026-10-24, owner request: §25 rule P61 — the console may give a new clinic's Owner a
> first-time password instead of the e-mailed set-password link (`owner.temporary_password`, §6 rule 7 strength, not a
> well-known one, shown to the operator once more after creation, never e-mailed or logged); §6 rule 34 — a right first-time
> password opens no session: `POST /auth/login` answers `{ password_change: { token, expires_in } }` and the person
> chooses their own on the set-password step (`POST /auth/reset-password`), which ends the first-time one and signs them in;
> `identities.must_change_password`)
> (1.38 — 2026-10-24, owner request during the visual check: §12 rule 35 — the consultation is one
> of the visit's services: the visit's services list starts with it (category, fee, the amount it is billed at and where —
> the appointment's check-in invoice, the visit's invoice, not charged, no fee, or added when the visit is completed),
> read-only, counted in the visit total; `GET /encounters/:id/consultation` (Invoices Read; a doctor's own visits))
> (1.37 — 2026-10-23, owner decision during the final walk: §8 rule 23 — the walk-in check-in
> books the clinic's current minute and checks in at once, never refused by working hours, holidays, days off or a free
> slot; `POST /appointments/walk-in`; §12 rule 34 — the clinic chooses its currency from every ISO 4217 code in Billing settings
> until its first issued invoice or payment locks it)
> (1.36 — 2026-10-23, feature 040 (text suggestions for long text fields, owner request
> 2026-10-23): §3 *Text Suggestions Amendment* rules S1–S10 — a *Suggestions* button on every long free-text field of
> the clinic app opens ready sentences for that kind of field (fourteen fixed contexts), clinic-wide (Owner and Admin
> maintain them on *Administration → Text suggestions*) and personal (each user's own, private), in both languages;
> one click inserts at the cursor or on a new line; *Save current text as my suggestion*; a bilingual starter set per
> clinic, insert-only; entity `TextSuggestion`, endpoints `/text-suggestions`; §20 *Text Suggestions* Read / Write rows)
> (1.35 — 2026-10-23, feature 039 (payment before the waiting room, the owner's decisions of
> 2026-10-23): §8 — a new appointment status **Awaiting payment** between Confirmed and Checked-in (state machine, Valid
> Transitions, rule 4, rule 18's groups, rule 19's statistics, new rule 22 — a check-in waits at the desk while the
> consultation is due, the check-in invoice paid per the clinic's rule admits the patient, *Let in without payment* with a
> required reason through `POST /appointments/:id/admit-unpaid`; Appointment `unpaid_admission_reason`); §12 *v1.35* —
> Organization `checkin_payment_required` (on by default) and `checkin_payment_rule` (full patient share / any payment), rule
> 33, rule 28's billable statuses; §15 and §18 status lists; §20 note — admit-unpaid is Appointments Update)
> (1.34 — 2026-10-23, feature 038 (dermatology module, the second specialty, in beta): new
> §27 *Specialty Modules — Dermatology* — module `derm.chart` and resource `derm_chart` (read / write / observe),
> registry `dermatology` requested → beta, the specialty's catalogue and starter services inserted once per clinic,
> lesions on a body map (BAD body sites), observations with ABCDE warning signs and a manual concern flag, photographs as
> documents with a three-choice photo consent, biopsies tracked until the patient is told, procedure settings, courses
> on treatment plans, the lesion summary and consent prints; 1.33 is feature 037 (reception decisions))
> (1.33 — 2026-10-22, feature 037 (reception decisions, the owner's answers D1–D6 to the
> tester's reception notes): §12 *Front-Desk Amendment* rules 28–32 — the consultation paid at check-in on a check-in
> invoice of the appointment (the completion invoice then leaves the consultation out), the `invoices:discount` grant
> and an optional maximum discount, doctors reading their own plans' invoices, attribution through the appointment;
> §7 rule 13 — an ID type, required with the ID number when an insurance coverage is recorded, names kept as entered;
> §8 rule 21 — *Check in and pay*, *Walk-in* on the dashboard, *Register and check in*, the payment chip on the Today
> card, a returning patient the next day as a follow-up; §9 rule 16 — earlier visits folded to two rows; §15
> attribution; §20 Invoices Discount row)
> (1.32 — 2026-10-22, feature 036 (landing body figure): §26 *The Doctor's Journey —
> Experience* rules G33–G34 — the explorer's figure becomes layered original vector anatomy (skin, skeleton, organs; the
> organs are the selectable regions, anchors unchanged) with a *Skin / Skeleton / Organs* view switch at body depth, a
> gentle heartbeat and breathing only without reduced motion, inside the 033 budgets)
> (1.31 — 2026-10-22, feature 035 (identity and memberships): §6 *Identity* entity — one
> sign-in per person (e-mail, password, second factor, lock-out) — and the *User* row as a membership of that person in
> one clinic (e-mail unique per clinic); rules 28–33 — choosing the clinic after sign-in, the 5-minute single-use
> chooser, switching clinic with a new session, one password / factor / lock-out per person, inviting a person who
> already has an identity, sign-in e-mail changes; endpoints `/auth/choose`, `/auth/switch`, `/auth/memberships`,
> `/users/me/sign-in-email`, `GET /api/public/invitations/:token`; console staff search by person)
> (1.30 — 2026-10-21, feature 034 (tenant data lifecycle and domains): §25 part 4 *Tenant
> Data Lifecycle and Domains* rules L1–L20 — whole-clinic export (contents, Owner-only single-use download, expiry,
> console requests), scheduled deletion of a cancelled clinic after the retention period with the platform owner's
> step-up and the Owner's confirmation and a copy, ordered removal keeping a tombstone and the audit history, the
> `deleted` status, data-subject requests with the PDPL deadline, editable address names with history, tenant hosts and
> branded sign-in, the host never granting access, allowed origins and mail links per clinic, verified custom domains
> and on-demand certificates, restore drills; §5 status `deleted`, `deleted_at`, `slug_changed_at`; §6 rule 26 adds the
> *Clinic data* grants to the Owner-only list; §6 rule 27 (hand-over); App. B lifecycle and host variables)
> (1.29 — 2026-10-20, project audit (`docs/audits/2026-10-19-project-audit.md`): §6 rule 26 —
> only an Owner changes another Owner's e-mail, password, status, deletion or second factor; *Subscription* and *Support
> Access* grants held by the Owner role only; e-mail addresses compared in lower case; §7 rule 8 and §20 note (a) —
> doctors and assistants read all of one patient's visits and appointments on the patient hub (clinical continuity),
> appointment items there need Appointments Read)
> (1.28 — 2026-10-20, feature 033 (landing experience): §26 *The Doctor's Journey —
> Experience* rules G27–G32 — registry freshness and live journey reads, the honest workspace from keyed included
> coverage, the 2.5D explorer with anchors, label cards and zoom inside the site's budgets, new journey events and
> funnel steps, tour screenshots captured only from the fictional demo clinic, the not-yet specialty catalogue)
> (1.27 — 2026-10-19, feature 032 (subscription billing): §25 part 3 — subscriptions
> with their state machine and the clinic status they drive (`status_cause` `payment_failed`), card payments on the
> gateway's own page with tokenised renewals behind a gateway seam (sandbox driver until decision D7), bank transfer for
> yearly and enterprise clinics, renewals and dunning (retries on days 1, 3, 7, grace 14 days, hard declines, card-expiry
> reminders), plan changes with proration, cancellation at the period end, platform tax invoices and credit notes issued
> as ZATCA Phase 2 e-invoices behind an e-invoicing seam (sandbox provider until onboarding), signed idempotent gateway
> callbacks, revenue movements and figures; rules B1–B20, entities, endpoints; §18 Subscription and Platform Invoice
> states; §5 `status_cause`; §20 *Subscription Read / Manage* (Owner) and platform billing rows; App. B billing
> variables) (1.26 — 2026-10-19, feature 031 (public site and self-service onboarding): §26 part 2 —
> public read and write endpoints `/api/public/*` with a self-hosted proof-of-work challenge, per-address and
> per-contact limits and no echo; the bilingual static public site and its claims guardrail; first-party anonymous site
> events and the funnel's visitor steps; the lead unsubscribe link; self-service sign-up with a 24-hour e-mail link,
> trial provisioning and the Owner signed in; the onboarding checklist; rules G14–G26, entities `PublicChallenge`,
> `PendingSignup`, `SiteEvent`; §5 `signup_at`, `first_appointment_at`, `onboarding_hidden_at`; §6 user status
> `invited`, rule 25 (staff invitations, 72-hour single-use link, accepted like rule 10) and endpoints; App. B public-site
> variables) (1.25 — 2026-10-19, feature 030 (dark mode): §3 *Theming Amendment* T1–T6 (a light
> and a dark colour set of the same design tokens, WCAG 2.2 AA in both, the choice Light / Dark / System with System as
> the default, first paint in the right theme, light islands for clinical charts, print, PDF and exported images,
> images never recoloured); §6 rule 9 `theme` interface preference; §25 `PlatformAdmin.theme` and
> `PUT /platform/auth/me/theme`; §23 dark mode moves into scope (colour themes and per-clinic branding stay out))
> (1.24 — 2026-10-18, feature 029 (production observability): §3 *Deployment & Operations
> Amendment* — O3/O4 extended (service/env/version on every line, operator id and support-session marker, a
> published event catalogue, extended masking, an optional self-hosted log store/collector/alerting screen with
> day-one alerts, 30-day default retention and an owner-only on-demand drill); §17 rule 10 (operational logs vs
> audit logs — purpose, readers, content limits, retention); §22 *Reliability Acceptance* (the 60-second test, the
> alert drill, the store-outage test, the production drill); §25 note (P27 gains `health:drill`, platform owner
> only); App. B observability variables) (1.23 — 2026-10-14, feature 028 (platform commerce and growth): §25 part 2 — plans, limits and per-clinic limit overrides, the module registry and entitlement resolution (records of a module that is off stay readable), feature switches, trials and trial end, support sessions with the clinic's *Support access* setting and Owner approval, operator passkeys and *passkey required*, announcements, database row-level security with an audited bypass, platform matrix and endpoints; §26 part 1 — body regions, specialties and their lifecycle, organisation specialties, leads with three consents and a lawful basis, lead events, specialty and demo requests, de-duplication, merge, erasure and 24-month anonymisation, specialty demand and its score, funnel; §5 `plan_id` replaces `subscription_plan`, `trial_ends_at`, `support_access`, `mfa_required_for_all`, status cause, rules 14–16; §6 rules 22–24 (second factor for clinic staff — required for Owners and Admins —, entitlements in effective permissions, support sessions) and endpoints; §17 rule 9; §19 tables, indexes and row-level rules; §20 module column note and new rows; App. B trial, lead-retention, passkey and database-role variables) (1.22 — 2026-10-12, feature 027 (platform core): new §25 *Platform (SaaS) Administration* part 1 — platform realm (platform administrators outside every organisation, own secret and audience, mandatory authenticator code with replay protection and recovery codes, allowed addresses, step-up, 15-minute idle timeout, four fixed roles and the platform matrix), tenant status machine *trialing / active / past_due / suspended / cancelled* and its enforcement at sign-in, refresh, every request and every job, operator console (overview, tenants list and page, health and queues, support tools, platform administrators), one tenant provisioning routine, daily tenant usage, immutable platform audit log, per-tenant messaging channels (WhatsApp through Meta Embedded Signup, envelope-encrypted credentials, webhook verified per Meta app and routed per entry, SSRF guard, fair send queue); §26 reserved for the public site and specialty registry; §5 Organization `type`, `slug`, `country`, status set and platform-owned status and plan, rules 11–13, organisation creation moved to the platform; §6 rules 20–21; §13 rules 21–22 notes; §17 `impersonator_id` and rule 8; §19 tables and indexes; §20 platform matrix note; §23 multi-tenancy in scope; App. B platform variables) (1.21 — 2026-10-09, feature 026 (pilot readiness): §3 *Deployment & Operations Amendment* — pilot topology behind one address, health and readiness, request reference in the error envelope, structured redacted logs, optional error tracking, client error reports, organisation-scoped cache keys, backups and restore, releases and rollback, continuous integration with the §22 journey, performance budgets, demo and performance data; §6 rules 14–19 (session cookie and cross-site protection, rotation grace and reuse, revocation, per-address limits, changing one's own password, no default credentials) and endpoints (`change-password`, cookie-based `refresh` / `logout`); §7 `Patient.previous_file_number` / `import_id`, `PatientImport`, rules 15–19 (import, preview groups, apply, undo, incomplete patients) and endpoints; §15 notes (imported patients are neither registrations nor new patients); §16 rule 16 (storage drivers, no file links); §17 rule 7; §18 Patient Import transitions; §19 `patient_imports` and indexes; §20 *Patients Import* row and notes; §21 *Pilot Readiness* edge cases; §22 *Pilot acceptance*; §24 Phase 6 note; App. B new variables) (1.20 — 2026-10-08, feature 025 (reporting dashboard): §15 Reporting Amendment — metric definitions in the organisation time zone (reschedule moves, settled appointments, billed / credit notes / net billed / collected / collection ratio, provider attribution incl. plan invoices, patient outstanding and age buckets, insurers owe, new vs returning, registrations and conversion, reminded appointments), rules 1–16 (dashboard and *Today at a glance*, finance dashboard, scopes (b) own practice and (c) money only, periods and comparison, revenue / by doctor / by service / by method, appointments, no-shows, patients, outstanding, branch, validation, caching and invalidation, CSV exports and prints, provider income attribution) and endpoints; §12 rule 25 note; §19 indexes; §20 Reports note; §21 Reporting #1–#18) (1.19 — 2026-10-08, feature 024 (segmentation and marketing consent): §14 *Segmentation Amendment* — SavedSegment `counted_at` / `updated_by` / `deleted_at`, name unique per organisation; `Campaign` and `CampaignRecipient`; MarketingConsent `marketing_method` / `marketing_changed_at` / `marketing_changed_by`; Organization marketing window; filter fields `birth_month`, `nationality`, `preferred_language`, `branch_id`, `has_upcoming_appointment`, `has_open_treatment_plan` and operators `between`, `gte`, `lte`, `more_than_days_ago`, `within_days`; rules 7–21 (evaluation, validation, saved segments, preview and known values, CSV export, campaigns with copied filters and content, `marketing` templates campaign-only, eligibility, start, release with the marketing window, rate, one marketing message per patient per day and the opt-out line, sending checks, campaign states and cancel, consent method, WhatsApp stop replies, window) and endpoints; §13 `marketing` template type and Message `campaign_id` note; §17 rule 6; §18 Campaign and Campaign Recipient states; §19 indexes; §20 notes; §21 Segmentation edge cases; §22 note; §23 Advanced Marketing note; App. B `SMS_MARKETING_SENDER`, `CAMPAIGN_RATE_PER_MINUTE`) (1.18 — 2026-10-08, feature 023 (communication center): §13 *Communication Amendment* — MessageTemplate `whatsapp_template_name` / `is_default`; Message `skipped` status, `trigger`, `template_type`, `dedup_key`, `attempts`, `provider_message_id`, `failed_at`, `resend_of_id`, optional `sent_by`; Notification `read_at` / `event_key` / translated keys; `MessageAutomation` per trigger; organisation send window; rules 10–23 (template placeholders per type, rendering, recipient, consent at sending time, automation settings and defaults, the six triggers, send window and deduplication, skipped messages, retries and resend, rate limits, doctors' read scope, channel drivers, WhatsApp delivery receipts, stored notifications) and endpoints (templates, communication settings, preview, send, resend, lists, consent, notifications, WhatsApp webhook); §14 `MarketingConsent` delivered with 023; §6 rule 12 note; §18 Message transitions; §19 indexes; §20 *Message Templates Write* row and notes; §21 Communication #5–#12; App. B channel providers) (1.17 — 2026-10-01, feature 022 (billing and payments): §12 *Billing Amendment* — Service `status` enum, `line_kind`, `vat_exempt`; billing settings (VAT rate, citizen exemption, default consultation and follow-up fees, payment terms) and per-provider fees; invoice coverage snapshot, patient and insurer shares, tax per share; `CreditNote`, `InsurerPayment`, `InsurerPaymentAllocation`; refunds as linked rows; rules 12–26 (automatic draft on encounter completion, consultation line by visit category, shares and tax, expired card as cash, numbering, payments, cancel, credit notes, plan invoices, insurer receivables, overdue, patient balance, cash summary, provider income, bilingual PDFs) and endpoints; §18 invoice transitions; §19 indexes; §20 billing notes; §21 billing edge cases 7–13; revised 2026-10-06 against 021 as implemented: rule 13 — the draft is prepared right after the completion is saved, in its own transaction, and its id is returned; rule 21 — `GET /treatment-plans/:id/invoices`; revised 2026-10-07 (owner decision): preparing and issuing a draft — its lines, header, refresh and *Issue* — need Invoices Create (the front desk issues and collects), cancel / credit notes / insurer payments stay Invoices Update; rule 19 — insurer allocations and credit notes also block a cancel; rule 23 — a part-paid invoice past its due date with a patient balance is overdue; rule 13 — cancelling a reopened encounter cancels its draft; revised 2026-10-08 (owner decision): no empty drafts; no-charge visits; visits to invoice — §9 Encounter `no_charge_reason` / `no_charge_note` / `no_charge_by` / `no_charge_at`; §12 rule 13 amended (no draft when nothing is billable) and rule 27 (billing state of a completed visit, system reasons `free_follow_up` / `covered_by_plan`, re-completion, charging anyway, *Mark no charge* (`waived`, Invoices Update), *Visits to invoice*), endpoints `POST /encounters/:id/no-charge` and `GET /billing/visits-to-invoice`; §17, §19, §20 and §21 Billing #14–#16 notes; credit due — rules 20, 22 and 24 notes: a credit note on a share already paid leaves a negative balance, listed as a credit due to the patient or insurer) (1.16 — 2026-10-01, feature 021 (clinical depth and patient hub; v1.15 is feature 020, front-desk intake, whose §9 rules are 17–19): §5 `Organization.voice_dictation_enabled`; §6 rule 9 new interface preferences; §7 *Patient hub* (pinned header, tabs, clinical snapshot, per-tooth history, paged timeline) rules 8–11 and endpoints; §8 `Appointment.rebooked_from`, rules 14–17 (visit link both ways, cancelled visit → Checked-in, open visit blocks *Complete*, walk-in visit appointment, rebooking a past appointment) and the *Today* board; §9 Diagnosis `laterality`, rule 1 amended, rules 20–22 (follow-up after completion, *Next steps*, chart-derived finding suggestions) and endpoints; §10 condition detail, per-surface caries detail, new condition types, materials, new procedure kinds, missing-tooth detail, chart mobility, orthodontic markers, rules 14–22 (allowed combinations, contradiction warnings, peri-implant status, presets, display-only aids), periodontal rules P10–P20 (index rows, recession set, exam type, probing order and entry modes, copy from previous, 2018 staging and grading, recall interval, stability report, voice dictation, graph and history, comparison, microbiology, calibration and research figures) with `PeriodontalAssessment` and `MicrobiologySample`; clinical data exchange and reports (FHIR R4, CSV/Excel, QR, PDF) with `ClinicalImport`; §16 category `report`, rule 15; §18 appointment and assessment transitions; §19 indexes; §20 Clinical Data, Perio Chart *Analyze* and Microbiology rows; §21 Patient Hub, Appointment Cycle, Dental Chart depth, Periodontal depth and Data Exchange edge cases; §23 Advanced Periodontics moved into scope; second pass, the owner's clinic-workspace notes: §5 logo upload and `follow_up_window_days`; §6 `employee_number`, `default_room_id`, photo upload, rules 12–13 (alerts, staff details); §7 `nationality`, `photo_key`, `InsuranceCompany`, `PatientCoverage`, rules 12–14 (photo, coverage, search across every identifier); §8 rules 18–20 (Today board as the waiting list of the clinic dashboard, pre-visit panel, booking type from the visit category); §9 `visit_category`, `case_closed`, rules 23–24; §15 note; §19 indexes; §20 Insurance Companies rows and notes; §21 Clinic Workspace table; §23 coverage recording in scope, dark mode out) (1.15 — 2026-10-01, feature 020 (front-desk intake): §9 `VisitIntake` (vital signs and body measures recorded on the appointment or in the visit; body-mass index derived), rules 17–19 (who records and reads an intake and when; the follow-up list) and their endpoints; §19 `visit_intakes` and the follow-up index; §20 Encounters *Record intake* and Follow-ups *Read*; §21 *Front-Desk Intake*) (1.14 — 2026-09-30, §7 `Patient.gender` required to register a patient (an update may omit it, never blank it)) (1.13 — 2026-09-30, patient registration follow-up to feature 017: §7 `Patient.middle_name` / `middle_name_ar` (optional second name), `date_of_birth` required to register (an update may omit it, never blank it), gender offered as male / female in the interface (the `other` value stays valid in the API for existing records), the profile shows the full age in years, months and days, and the allergy / chronic condition / medication / tag lists are picked from suggestions or typed (stored bilingually as "English / العربية")) (1.12 — 2026-09-29, feature 019 (periodontal charting, was post-MVP): §10 *Periodontal Charting* — `PerioExam`, `PerioToothReading`, `PerioSite`, rules P1–P9 (permanent teeth, skipped teeth, furcation entrances, recession-positive gingival margin and computed attachment level, per-tooth saves, summary, completion, Owner/Admin reopen, compare), endpoints; §18 Periodontal Exam states; §19 indexes; §20 Perio Chart rows; §21 Periodontal Charting edge cases; §23 note) (1.11 — 2026-09-29, feature 018 (guided visit): §9 *Encounter Flow* note and rule 16 — the encounter page presents the flow as steps (Complaint, Findings, Chart, Procedures, Plan, Summary) with completion marks that never block completion, the dental chart inline in the encounter, and a summary with soft warnings and the follow-up; no entity, endpoint, state or permission change) (1.10 — 2026-09-29, feature 017 (clinical findings): §9 `ClinicalCatalogItem` entity (per-organisation bilingual catalogue seeded with ICD-10-CM K00–K14 plus dental symptoms, signs and chronic conditions), Diagnosis `kind` / `certainty` / `catalog_item_id` / `name_ar` / `tooth_numbers`, rules 11–15 (finding kinds, snapshot, chronic condition added to the patient, assistants record symptoms and signs, catalogue search and upkeep), catalogue endpoints; §10 rule 13 (*Add to chart*); §19 catalogue indexes; §20 Clinical Catalog rows and Encounters *Record findings*; §21 Clinical Findings edge cases) (1.9 — 2026-09-29, feature 016 (advanced dental chart): §6 rule 9 — `chart_style` interface preference (basic / advanced, default basic); §10 *Chart styles* — Basic occlusal arch or Advanced side view with roots plus five-surface top view, same data (rule 7), Advanced drawing rules per work kind, condition and status, deciduous teeth aligned with their successors, always drawn with the patient's right on the viewer's left; rule 11 (display-only styles) and rule 12 (*Pick on chart*); §21 Dental chart edge cases) (1.8 — 2026-09-29, side change (time display): §6 rule 9 — `time_format` interface preference, 12-hour with AM/PM by default, 24-hour on request) (1.7 — 2026-09-29, feature 015 (workflow power tools): §5 rules 8–10 and three endpoints — several days' working hours in one change (*Copy to…*, *apply to every day with this range*), a holiday date range (one holiday per day), holidays copied from another branch, hours/holiday changes affect availability at once; §6 rules 10–11 — a password reset signs an active user in, a role may be created from another role's permissions; §8 `Waitlist.appointment_id`, rules 10–13 and two endpoints — next available slot, calendar availability, atomic self-overlap-tolerant reschedule set only by the reschedule action, booking from a waitlist entry; §10 rule 9 extended to tooth status (bulk status endpoint); §11 `TreatmentPlan.acknowledgment_document_id`, rule 3 (signed form filed from acceptance); §16 rule 14 and the per-tooth document counts endpoint; §19 index; §20 notes) (1.6 — 2026-09-27, feature 014 (workflow shortcuts): §6 `User.preferences` — per-user interface preferences (last booking source, dental chart notation, chart work view) read and changed only by the user through `/users/me/preferences`, rule 9; §20 note for the self-service route) (1.5 — 2026-09-27, feature 013 (audit bug fixes): §8 Scheduled → Checked-in (unconfirmed arrivals are checked in directly) in the transition table, diagram and §18; §7 rule 3 phone numbers compared in one canonical international form using the branch country's dialling code; §9 rule 10 unsaved notes kept through other saves and saved with *Complete visit* / *Book follow-up*) (1.4 — 2026-09-25, feature 012: §16 Document `tooth_numbers` (several teeth, X-rays and photos) replaces `tooth_number`, `archived_at` / `archived_by`, `updated_at`; rules 3, 6, 8 clarified and rules 9–13 (edit/archive/restore rights, restore, one document per file, any patient status, content-based type check); `restore` endpoint; §19 documents indexes; §20 Documents note) (1.3 — 2026-09-24, feature 011: §11 TreatmentPlan acknowledgment/cancellation/amendment fields, phase timestamps + soft delete, optional `PlannedProcedure.service_id`, `source_planned_procedure_id`, rules 2–3, 5–6, 8 clarified and rules 12–16 (price lock, encounter link, amendment, correction transition, receptionist read), `amend` + `procedures/bulk` endpoints; §18 correction transitions; §19 treatment-plan indexes) (1.2 — 2026-09-23, dental roadmap: §10 condition types, `DentalProcedureKind` + `ToothProcedure.kind`, extraction/implant status rules, Palmer display, bulk conditions; §11 `PlannedProcedure.dental_kind` + planned overlay; §12 `Service.dental_kind`) (1.1 — 2026-09-23, feature 010: §10 deciduous tooth-number storage, `ToothProcedure.deleted_at`, procedure `dental` fields)
> **Date:** 2026-09-19
> **Status:** Draft — Awaiting Review & Approval

---

## Table of Contents

1. [Product Vision & MVP Definition](#1-product-vision--mvp-definition)
2. [Tech Stack](#2-tech-stack)
3. [High-Level Architecture](#3-high-level-architecture)
4. [Domain Model Overview](#4-domain-model-overview)
5. [Module 1 — Organization & Branch](#5-module-1--organization--branch)
6. [Module 2 — Users, Roles & Permissions](#6-module-2--users-roles--permissions)
7. [Module 3 — Patient Management](#7-module-3--patient-management)
8. [Module 4 — Appointment Management](#8-module-4--appointment-management)
9. [Module 5 — Visit / Encounter Management](#9-module-5--visit--encounter-management)
10. [Module 6 — Dental Module (Specialty)](#10-module-6--dental-module-specialty)
11. [Module 7 — Treatment Plans](#11-module-7--treatment-plans)
12. [Module 8 — Billing & Payments](#12-module-8--billing--payments)
13. [Module 9 — Communication Center](#13-module-9--communication-center)
14. [Module 10 — Patient Segmentation & Marketing Consent](#14-module-10--patient-segmentation--marketing-consent)
15. [Module 11 — Reporting Dashboard](#15-module-11--reporting-dashboard)
16. [Module 12 — Documents](#16-module-12--documents)
17. [Module 13 — Audit Log](#17-module-13--audit-log)
18. [Core Workflows & State Machines](#18-core-workflows--state-machines)
19. [Database Design Overview](#19-database-design-overview)
20. [Permission Matrix](#20-permission-matrix)
21. [Edge Cases & Business Rules](#21-edge-cases--business-rules)
22. [Acceptance Criteria (MVP)](#22-acceptance-criteria-mvp)
23. [Out of Scope (Post-MVP)](#23-out-of-scope-post-mvp)
24. [Phased Execution Plan](#24-phased-execution-plan)
25. [Platform (SaaS) Administration](#25-platform-saas-administration) — *v1.22, v1.23*
26. [Public Site, Specialty Registry & Growth](#26-public-site-specialty-registry--growth) — *v1.23 part 1; v1.26 part 2 (031)*
27. [Specialty Modules — Dermatology (beta)](#27-specialty-modules--dermatology-beta) — *v1.34 (038)*
28. [Prescriptions](#28-prescriptions) — *v1.51 (053)*

---

## 1. Product Vision & MVP Definition

### Vision

Build a **Clinic Management System** that starts as a complete operational platform for a **single-branch Dental Clinic**, but whose core architecture is designed from day one to scale to **Multi-Specialty Clinics**, then **Hospitals**, and ultimately a **Healthcare Network**.

### MVP Definition

> **MVP = The version that enables a small clinic to manage its entire workday from within the system, without needing any other software for the core workflow.**

The core workflow that must work end-to-end:

```
Patient → Registration → Appointment → Visit → Diagnosis / Treatment →
Treatment Plan → Invoice → Payment → Follow-up → Notification
```

### Success Criteria

The MVP is successful when a small Dental Clinic can run its full day through:

| Role         | Workflow                                                  |
| ------------ | --------------------------------------------------------- |
| Reception    | Register → Book → Confirm → Check-in                     |
| Doctor       | Open Patient → Examine → Diagnose → Treatment Plan → Procedure |
| Finance      | Invoice → Payment → Outstanding Balance                   |
| Clinic Staff | Follow-up → Reminder → Patient Communication             |
| Owner        | Dashboard → Revenue → Patients → Appointments            |

---

## 2. Tech Stack

| Layer             | Technology                | Purpose                                      |
| ----------------- | ------------------------- | -------------------------------------------- |
| **Backend**       | Node.js + Express.js      | REST API server                              |
| **Frontend**      | React                     | Single Page Application (SPA)                |
| **Database**      | PostgreSQL                | Primary relational data store                |
| **Cache**         | Redis                     | Session management, caching, rate limiting   |
| **ORM**           | Prisma *or* Knex.js       | Database migrations, queries, type safety    |
| **Auth**          | JWT + bcrypt              | Authentication & token management            |
| **Validation**    | Joi *or* Zod              | Request/input validation                     |
| **API Docs**      | Swagger / OpenAPI 3.0     | Auto-generated API documentation             |
| **File Storage**  | Local FS → S3 compatible  | Document & image uploads                     |
| **Queue**         | Bull (Redis-backed)       | Background jobs (notifications, reminders)   |
| **Testing**       | Jest + Supertest          | Unit & integration tests                     |
| **Logging**       | Winston                   | Structured application logging               |

### Key Architecture Decisions

- **Monorepo** structure with clear separation: `/server` (Express API) and `/client` (React App).
- **REST API** with versioning (`/api/v1/...`).
- **Redis** used for:
  - Session caching
  - Frequently accessed data (today's appointments, active patients)
  - Rate limiting on public endpoints
  - Background job queue (Bull)
- **PostgreSQL** with proper indexing, constraints, and migrations managed through the chosen ORM.
- **Modular backend** — each domain module is a self-contained directory with its own routes, controllers, services, repositories, and validators.

---

## 3. High-Level Architecture

```
                    ┌──────────────────────────┐
                    │     React Frontend       │
                    │   (SPA — Client Side)    │
                    └────────────┬─────────────┘
                                 │  HTTP / REST
                    ┌────────────▼─────────────┐
                    │   Express.js API Server   │
                    │      (Node.js)            │
                    └────────────┬─────────────┘
                                 │
          ┌──────────────────────┼──────────────────────┐
          │                      │                      │
   ┌──────▼──────┐       ┌──────▼──────┐        ┌──────▼──────┐
   │ PostgreSQL  │       │    Redis    │        │  File Store │
   │  (Primary)  │       │  (Cache /   │        │  (Uploads)  │
   │             │       │   Queue)    │        │             │
   └─────────────┘       └─────────────┘        └─────────────┘
```

### Backend Module Structure

```
server/
├── src/
│   ├── app.js                    # Express app setup
│   ├── server.js                 # Server entry point
│   ├── config/                   # Configuration (env, db, redis, etc.)
│   ├── middleware/               # Auth, error handling, validation, audit
│   ├── shared/                   # Shared utilities, helpers, constants
│   │
│   ├── modules/
│   │   ├── auth/                 # Authentication & authorization
│   │   ├── organization/         # Organization & Branch
│   │   ├── user/                 # Users & Roles
│   │   ├── patient/              # Patient Management
│   │   ├── appointment/          # Appointment & Scheduling
│   │   ├── encounter/            # Visit / Encounter
│   │   ├── clinical/             # Core Clinical Engine (Diagnosis, Procedures)
│   │   ├── dental/               # Dental Specialty Module
│   │   ├── treatment-plan/       # Treatment Plans
│   │   ├── billing/              # Services, Invoices, Payments
│   │   ├── communication/        # Messaging, Notifications, Templates
│   │   ├── marketing/            # Segmentation, Consent
│   │   ├── document/             # File/Document Management
│   │   ├── report/               # Reporting & Dashboard
│   │   └── audit/                # Audit Log
│   │
│   └── jobs/                     # Background job processors (Bull)
│
├── prisma/                       # (or knex/) — Migrations & schema
├── tests/
└── package.json
```

Each module follows:

```
modules/<module-name>/
├── <module>.routes.js          # Express router
├── <module>.controller.js      # Request handling
├── <module>.service.js         # Business logic
├── <module>.repository.js      # Database queries
├── <module>.validator.js       # Input validation schemas
├── <module>.constants.js       # Module-specific constants / enums
└── <module>.types.js           # JSDoc / type definitions
```

### Frontend Structure

```
client/
├── public/
├── src/
│   ├── App.jsx
│   ├── main.jsx
│   ├── api/                     # API client & endpoint definitions
│   ├── assets/                  # Static assets (images, fonts)
│   ├── components/              # Shared/reusable UI components
│   ├── hooks/                   # Custom React hooks
│   ├── layouts/                 # Page layouts (Dashboard, Auth)
│   ├── pages/                   # Route-level page components
│   │   ├── auth/
│   │   ├── dashboard/
│   │   ├── patients/
│   │   ├── appointments/
│   │   ├── encounters/
│   │   ├── dental/
│   │   ├── treatment-plans/
│   │   ├── billing/
│   │   ├── communication/
│   │   ├── reports/
│   │   ├── settings/
│   │   └── admin/
│   ├── store/                   # State management (Context / Zustand)
│   ├── utils/                   # Utility functions
│   └── styles/                  # Global styles & design tokens
├── package.json
└── vite.config.js
```

### Deployment & Operations Amendment (*v1.21*, feature 026)

What a production deployment of the system must provide before a real clinic uses it. Provider-agnostic: the hosting
provider and region are chosen by the owner with legal advice and recorded in the go-live checklist; nothing below
depends on a specific provider.

- **O1 — Topology.** The web application and the API are served from one address behind a reverse proxy that holds
  the TLS certificate: the screens at `/`, the API under `/api/v1`. The pilot runs on one server (proxy, API,
  PostgreSQL, Redis with persistence, backup job); the database, Redis and file storage may each be a managed service
  instead. A staging deployment has the same shape at another address. Each release is a pair of container images
  (API; web application with the proxy) labelled with the commit.
- **O2 — Health.** `GET /health` (public) is a cheap liveness answer. `GET /health/ready` (public) answers
  `{ status: "ready" }` only when the database, Redis and file storage each respond within 2 seconds, and **503**
  `{ status: "not_ready", failing: ["database" | "redis" | "storage", …] }` otherwise — nothing else (no versions,
  hosts or error text).
- **O3 — Request reference.** Every response carries an `X-Request-Id` header (generated by the API, 8 characters
  from an unambiguous alphabet, shown as `XXXX-XXXX`). Every error envelope adds `reference` (`{ status: "error",
  message, error?, reference }`); the client shows it on unexpected errors so support can find the log line. *(v1.24,
  feature 029)* The reverse proxy removes any reference a browser sends and reuses one only from a trusted hop, so
  the same reference ties the proxy's access line, every API line and the response header together end to end.
- **O4 — Logs.** The API writes one structured (JSON) line per request (reference, method, path without query,
  status, duration, organisation, user), per error and per failed background job. Passwords, tokens, cookies,
  authorisation headers, request and response bodies, national ids, phone numbers, e-mail addresses and clinical text
  never appear in logs. *(v1.24, feature 029)* Every line additionally carries the service name, the environment and
  the release version it was written by, and the operator id and support-session marker when the request is in the
  platform realm; business and security events (sign-in, jobs, outbound calls, permission refusals, rate limits) use
  a stable dotted name from a published catalogue, never a free sentence, so they can be counted and alerted on; the
  masking list additionally covers message content and recipients, one-time and recovery codes, card data and
  personal names, by key and by value pattern. An optional self-hosted log store, collector and alerting screen
  (`deploy/compose.observability.yaml`) collects every service's lines for the operator team only — never a clinic —
  with a 30-day default retention (7–90 configurable), day-one alerts (error-rate spike, server-error ratio, sign-in
  failure burst, no heartbeat for 10 minutes, an outside service failing, daily volume budget, a process crash) and
  an owner-only, step-up-gated on-demand drill (`POST /platform/health/log-drill`) that proves a line reaches the
  store within 60 seconds; the base deployment is unchanged when the profile is off. Runbook: `docs/operations/logging.md`.
  *v1.41–v1.42*: also a missed or failed backup, a disk filling up and readiness failing (043), a TLS certificate that
  fails to renew and a job queue backing up (044, the heartbeat carries the longest queue's waiting count); critical and
  security alerts can also be posted to a paging or chat webhook (`GRAFANA_ALERT_WEBHOOK_URL`, optional).
- **O5 — Error tracking.** Optional: when a tracking destination is configured (`ERROR_TRACKING_DSN`), server errors
  and client error reports are forwarded with the reference and with personal data removed; otherwise nothing leaves
  the system. `POST /api/v1/client-errors` (any signed-in user, at most 20 a minute per user) records a crash or
  unexpected error of the web application in the log (message, stack, screen, reference); it is not audited (it
  changes no data).
- **O6 — Web security baseline.** Cross-origin reads only from the configured origins (`CORS_ORIGINS`, default the
  application address `CLIENT_URL`); security headers on every response (content security policy — `default-src
  'none'` for API responses, scripts only from the application's own address for the web application — framing
  refused, type sniffing refused, strict transport security, strict referrer and permissions policies); JSON and form
  bodies at most `MAX_JSON_BODY` (default 1 MB; patient-import uploads 8 MB; files keep §16's limit) — larger bodies
  answer 413 `errors.payload_too_large`; the client address comes only from the configured trusted proxy
  (`TRUST_PROXY`). In production the API refuses to start when a secret is missing, shorter than 32 characters or a
  known example value, when no origin is configured, or when the session cookie would not be `Secure`.
- **O7 — Caches.** Every cached answer is stored under a key that starts with `org:<organization_id>:`; a write
  clears every cached answer it changes (calendar, slots, patient profile and search, dashboard).
- **O8 — Backups.** The database is dumped as one consistent snapshot every hour (kept 48 hours) and every day (kept
  35 days), encrypted to the owner's public key (the servers cannot decrypt a backup), with a manifest of row counts
  per table and the applied migrations, and stored in separate storage. Files are protected by a versioned bucket or,
  on a local disk, by the backup job copying new files (never deleting). A successful backup reports to a heartbeat
  monitor (`BACKUP_HEARTBEAT_URL`); a missed heartbeat is the alert. A restore rebuilds the system from a chosen backup
  into a fresh database and compares it with the manifest; a restore drill is done before go-live and every quarter.
  Targets: data loss ≤ 1 hour on a single server (≤ 15 minutes with a managed database's point-in-time recovery),
  recovery ≤ 4 hours.
- **O9 — Releases.** Deploying applies pending migrations, then starts the new release; a failed migration leaves the
  previous release running. Rolling back starts the previous images. A migration must keep working with the previous
  release (add first; remove or rename in a later release); a destructive statement needs an explicit
  `-- rollback-safe: <reason>` note or the pipeline refuses it. While the API is unavailable the proxy answers web
  navigations with a bilingual maintenance page and API calls with 503.
- **O10 — Continuous integration.** Every push and pull request runs lint, type checks, both test suites against
  PostgreSQL and Redis, both builds, the migration checks (apply to an empty database; no drift between schema and
  migrations; O9's rule), the dependency audit (high and critical advisories in runtime dependencies fail), the image
  builds, the client download budget and the §22 journey in a browser (English, plus an Arabic pass); the default
  branch also rehearses a backup and restore. `master` receives only commits whose checks passed. *v1.42*: the workflow
  runs with a read-only token, actions pinned to commit hashes, the kit and console suites, the backup image build and
  the local backup rehearsal before an image is published; it stays switched off by owner decision (2026-10-26) — the
  same gate runs locally before every merge.
- **O11 — Performance.** On a 2-vCPU / 4 GB server with the *pilot-plus* dataset (20 000 patients; about 60 000
  appointments, 45 000 visits, 45 000 invoices, 50 000 payments and 1 000 000 audit entries over two years), uncached,
  95% of calls answer within 500 ms for patient search, the calendar day, the *Today* board, the patient summary, the
  invoice list and the audit-log list, and within 1 s for the dashboard. The first screen after sign-in is usable
  within 3 s on a 10 Mbit/s connection with an empty cache; the web application's initial script download stays
  within a fixed budget checked by the pipeline. The dataset generator is development-only.
- **O12 — Demo clinic.** A separate demo organisation with fictional bilingual people, phone numbers from a reserved
  test range and the log-only message channel is created by one command (idempotent; `--reset` rebuilds only it); the
  command refuses production deployments (`APP_ENV=production`).
- **O13 — Help and support.** A *Help* entry in the header opens a bilingual guide of task pages for the reader's
  roles (every §22 step of each role), the current screen's topic first. The support contact (`SUPPORT_PHONE`,
  `SUPPORT_WHATSAPP`, `SUPPORT_EMAIL`) is returned with the session (`support`) and shown in *Help* and on
  unexpected-error messages; when none is set the line is hidden.
- **O14 — Connection states.** The web application shows, in the user's language: *No connection* while the browser
  is offline; *Service restarting* on 502/503/504 or no answer — reads are retried automatically with increasing waits,
  writes are not repeated automatically and the user retries; the waiting time on 429; the reference and the support
  contact on unexpected errors. Values typed into an open form are kept in every case.

### Theming Amendment (*v1.25*, feature 030)

- **T1 — Two colour sets, one set of tokens.** Every colour of the clinic app and the operator console comes from the
  shared design tokens; each colour token has a light and a dark value (or is marked *same in both themes* when it is
  used only inside a light island, T4). Switching theme changes token values only — layout, sizes, fonts and
  right-to-left mirroring never change.
- **T2 — Contrast.** In both themes normal text reaches 4.5:1 on its background and large text, control borders,
  focus rings, icons and status indicators 3:1 (WCAG 2.2 AA). Status colours keep their meaning and are never the only
  signal.
- **T3 — The choice.** Light, Dark or System, per person: a clinic user's `theme` interface preference (§6 rule 9), an
  operator's `theme` on their own account (§25). Default System (the device's light/dark setting, followed live; a
  device without one reads as Light). Reached from the account menu in two clicks, applied at once in every open tab
  of that app, saved to the account so it follows the person to any browser. During a support session (§6 rule 24) the
  operator may switch their own view but nothing is saved to the staff member.
- **T4 — Light islands.** The periodontal graph, heat map, comparison and 3D view, the microbiology radar, research plots
  and QR codes keep their light colours on a light panel in Dark, visibly separated from the dark page. *Amended
  2026-10-31 (owner):* the **tooth chart** (both styles, legend, selection, planned layer and the tooth pickers in
  dialogs) is no longer an island — it follows the theme; the four dark material inks (amalgam, metal, metal-ceramic,
  metal-framework) have lighter dark values so every chart ink reaches 3:1 on the dark surface; it has no inner
  scrollbar at normal zoom (scrolling only while pinch-zoomed, §10 *Touch*). Printing, PDF documents and exported
  images (chart images, glTF, QR codes, report documents) are identical in both themes (always the light values).
  *Same day:* the 12 / 24-hour switch is in the user menu only, no longer in the header.
- **T5 — Images.** Photos, radiographs, scans and avatars are shown exactly as stored; only their frame follows the
  theme.
- **T6 — First paint.** Each browser keeps the last applied choice (the word only, no personal data) and applies it
  before the first frame of any page, signed in or not, through a same-origin script (the content-security policy
  allows no inline script); after sign-in or session restore the account's choice replaces it.

### Text Suggestions Amendment (*v1.36*, feature 040)

Ready, complete sentences for the long free-text fields of the clinic app, so a user picks instead of typing (owner
request 2026-10-23).

**Entity — `TextSuggestion`** (`text_suggestions`, one organisation, forced row-level security):

| Field | Rule |
|---|---|
| `id` | UUID |
| `organization_id` | the clinic |
| `user_id` | empty = **clinic-wide**; set = **personal** (that user's own) |
| `context` | the kind of field (S1) |
| `language` | `ar` / `en` |
| `title` | 1–80 characters, shown in the list |
| `body` | 1–2,000 characters, the text that is inserted |
| `sort_order` | integer, smaller first |
| `is_active` | inactive rows are not offered |
| `seed_key` | set on starter rows only, unique per clinic (S8) |
| `created_at`, `updated_at`, `deleted_at` | soft delete |

- **S1 — Kinds of field.** A fixed list in code, mirrored on the client: `chief_complaint`, `clinical_notes`,
  `examination_notes`, `follow_up_notes`, `procedure_notes`, `plan_notes`, `intake_note`, `appointment_notes`,
  `cancellation_reason`, `perio_notes`, `derm_notes`, `document_notes`, `message_text`, `billing_notes`. Every long
  free-text field of the clinic app belongs to one (the mapping is kept in `specs/040-text-suggestions/plan.md`).
  Single-line inputs, names, numbers, codes, template editors and configuration texts have none. *v1.51* (§28):
  `prescription_instructions` (a prescription line's directions) and `prescription_notes` (a prescription's notes),
  with their own starter sentences (insert-only).
- **S2 — The button.** On the field's label row, *Suggestions* / *اقتراحات*, for users holding Text Suggestions Read,
  when the field can be edited (never on a disabled or read-only field).
- **S3 — The dialog.** A search box and the active suggestions of that context in two groups, *Clinic* then *Mine*, the
  reader's language first and then the other; inactive and deleted rows are never listed. It opens over any dialog the
  field is in and never submits that dialog's form. Keyboard reachable; right to left in Arabic.
- **S4 — Search.** A suggestion matches when every word of the search occurs in its title or text, compared folded as
  the clinical catalogue's search (§9 v1.10: letter forms, diacritics, digits, case).
- **S5 — Inserting.** One click inserts: into an empty field the text itself; when the user had placed the cursor
  inside the text, at the cursor (replacing a selection); otherwise on a new line after the existing text. Several may
  be inserted one after another; the dialog stays open until *Done*. Nothing is inserted when the result would exceed
  the field's maximum length (the dialog says so). Inserting changes only the field — the form is saved as usual.
- **S6 — Mine.** *Save current text as my suggestion* stores the field's text as the user's personal suggestion for that
  context: title = the first line (at most 80 characters, editable), language guessed from the text (Arabic letters →
  `ar`, editable). The user edits and deletes their own suggestions from the dialog. A personal suggestion is private:
  nobody else lists, edits or deletes it (it reads as not found, for Owners and Admins too). At most 200 per user.
- **S7 — Clinic-wide.** Created, edited, reordered, deactivated and deleted with Text Suggestions Write on
  *Administration → Text suggestions* (`/admin/text-suggestions`): a context and a language at a time, *Move up* /
  *Move down*, an active switch.
- **S8 — Starter set.** Every clinic receives a bilingual starter set (6–8 short sentences per context and language),
  inserted once per clinic by `seed_key` on every creation path (console, sign-up, bootstrap, demo) and at each start for
  existing clinics — never by a migration. A starter row the clinic edited, deactivated or deleted is never written
  again.
- **S9 — Records.** Every create, update and delete is audited (§17); deletion is soft; the whole-clinic export includes
  the rows and deleting a clinic removes them (§25 L1).
- **S10 — Who.** Text Suggestions Read — every system role (list and personal suggestions); Write — Owner and Admin
  (clinic-wide rows); an essential module (`core.encounters`), never switched off by a plan (§25 P32).

| Endpoint | Grant |
|---|---|
| `GET /text-suggestions?context=&q=` — the active clinic-wide suggestions of the context plus the caller's own, each with `scope` `clinic` / `mine` | Text Suggestions Read |
| `POST /text-suggestions` — `{ context, language, title, body, scope: 'clinic' \| 'mine' }` | Read for `mine`; Write for `clinic` |
| `PUT /text-suggestions/:id` — title, body, language, context, sort order, active | the owner (personal) / Write (clinic-wide) |
| `DELETE /text-suggestions/:id` — soft delete | the owner (personal) / Write (clinic-wide) |
| `GET /text-suggestions/manage?context=` — clinic-wide rows, inactive included | Text Suggestions Write |

---

### Record rows (071)

A data row with an existing authorized record view or detail dialog opens it when the user clicks an ordinary cell or the surrounding record summary. The native detail link or button remains available for keyboard use. Other controls in the row keep their own actions. Rows without a detail destination, such as totals, remain informational.

## 4. Domain Model Overview

### Core Entities & Relationships

```
Organization ──1:N──▶ Branch
Branch ──1:N──▶ User
Branch ──1:N──▶ Room
Branch ──1:N──▶ Service
Branch ──1:N──▶ WorkingHours
Branch ──1:N──▶ Holiday

User ──N:N──▶ Role
Role ──N:N──▶ Permission

User (Provider) ──1:N──▶ ProviderSchedule

Patient ──N:1──▶ Branch (registered at)
Patient ──1:N──▶ Appointment
Patient ──1:N──▶ Encounter
Patient ──1:N──▶ TreatmentPlan
Patient ──1:N──▶ Invoice
Patient ──1:N──▶ Document
Patient ──1:N──▶ Message
Patient ──1:1──▶ MarketingConsent

Appointment ──N:1──▶ Patient
Appointment ──N:1──▶ Provider (User)
Appointment ──N:1──▶ Room
Appointment ──N:1──▶ Branch

Encounter ──N:1──▶ Appointment
Encounter ──N:1──▶ Patient
Encounter ──N:1──▶ Provider
Encounter ──1:N──▶ Diagnosis
Encounter ──1:N──▶ Procedure
Encounter ──1:N──▶ Attachment

TreatmentPlan ──N:1──▶ Patient
TreatmentPlan ──N:1──▶ Provider
TreatmentPlan ──1:N──▶ TreatmentPhase
TreatmentPhase ──1:N──▶ PlannedProcedure

DentalChart ──1:1──▶ Patient
DentalChart ──1:N──▶ ToothRecord
ToothRecord ──1:N──▶ ToothCondition
ToothRecord ──1:N──▶ ToothProcedure

Invoice ──N:1──▶ Patient
Invoice ──N:1──▶ TreatmentPlan (optional)
Invoice ──1:N──▶ InvoiceItem
Invoice ──1:N──▶ Payment

Message ──N:1──▶ Patient
Message ──N:1──▶ User (sender)

AuditLog ──N:1──▶ User
```

### Entity Relationship Diagram (Simplified)

```mermaid
erDiagram
    Organization ||--o{ Branch : has
    Branch ||--o{ User : employs
    Branch ||--o{ Room : contains
    Branch ||--o{ Service : offers
    Branch ||--o{ Patient : registers

    User }o--o{ Role : has
    Role }o--o{ Permission : grants

    Patient ||--o{ Appointment : books
    Patient ||--o{ Encounter : visits
    Patient ||--o{ TreatmentPlan : has
    Patient ||--o{ Invoice : billed
    Patient ||--o{ Document : owns
    Patient ||--|| DentalChart : has

    Appointment }o--|| User : "provider"
    Appointment }o--|| Room : "at"
    Appointment |o--|| Encounter : triggers

    Encounter ||--o{ Diagnosis : records
    Encounter ||--o{ Procedure : performs

    TreatmentPlan ||--o{ TreatmentPhase : contains
    TreatmentPhase ||--o{ PlannedProcedure : includes

    DentalChart ||--o{ ToothRecord : maps
    ToothRecord ||--o{ ToothCondition : has
    ToothRecord ||--o{ ToothProcedure : tracks

    Invoice ||--o{ InvoiceItem : contains
    Invoice ||--o{ Payment : receives
```

---

## 5. Module 1 — Organization & Branch

Branch Settings groups the selected branch’s team, rooms, working hours and holidays. The team roster identifies default and additional branch assignments.

### Entities

#### Organization

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   | Unique identifier                  |
| name               | String    | Required, max 255    | Organization legal name            |
| name_ar            | String    | Optional, max 255    | Arabic name                        |
| logo               | String    | Optional             | Logo file URL — *v1.16*: the storage key of an uploaded JPEG/PNG (≤ 2 MB), shown in the top bar |
| email              | String    | Optional, email      | Primary contact email              |
| phone              | String    | Optional             | Primary phone number               |
| website            | String    | Optional             | Website URL                        |
| tax_id             | String    | Optional             | Tax registration number            |
| license_number     | String    | Optional             | Medical license number (*v1.51*: printed on prescriptions, §28 RX15; edited on the clinic profile) |
| currency           | String    | Default: "SAR"       | Default currency code (ISO 4217)   |
| timezone           | String    | Default: "Asia/Riyadh" | Default timezone                |
| locale             | String    | Default: "ar"        | Default language                   |
| status             | Enum      | trialing / active / past_due / suspended / cancelled / deleted (*v1.22*; *v1.30* `deleted`, terminal, §25 L9–L10; existing rows `active`) | Organization status — *v1.22*: **platform-owned**, changed only from the platform (§25 rules P10–P14) |
| plan_id            | UUID      | FK → Plan, required  | *v1.23* — replaces the `subscription_plan` label (§25 rule P34); platform-owned; existing rows get the Enterprise placeholder |
| trial_ends_at      | Timestamp | Optional             | *v1.23* — end of the trial (§25 rules P41–P43) |
| status_cause       | Enum      | operator / trial_ended / payment_failed, default operator | *v1.23* — why the current status was set (§25 rule P42); *v1.27* `payment_failed` (rules B2, B8–B9) |
| logo_bytes         | Integer   | Optional             | *v1.23* — stored size of the logo (storage limit, §25 rule P35) |
| support_access     | Enum      | allowed_with_notice / approval_required / off, default allowed_with_notice | *v1.23* — the Owner's *Support access* setting (§25 rule P46) |
| mfa_required_for_all | Boolean | Default: false      | *v1.23* — the Owner requires a second factor for every staff member (§6 rule 22) |
| type               | Enum      | dental_clinic / clinic / medical_center / hospital / group, default dental_clinic | *v1.22* — kind of organisation (§25) |
| slug               | String    | Required, unique, lowercase a–z 0–9 and `-`, 3–40 | *v1.22* — URL-safe name; existing rows generated from the English name; reserved for life (also after cancel) |
| country            | String    | Required, ISO 3166-1 alpha-2 | *v1.22* — existing rows take the main branch's country |
| status_changed_at  | Timestamp | Optional             | *v1.22* — last status change (§25 P10; starts 034's retention clock on cancel, §25 L5) |
| deleted_at         | Timestamp | Optional             | *v1.30* — when the deletion ran (§25 L9) |
| slug_changed_at    | Timestamp | Optional             | *v1.30* — last address-name change, one per 24 hours (§25 L12) |
| signup_at          | Timestamp | Optional             | *v1.26* — set when the clinic was created by self-service sign-up (§26 G21) |
| first_appointment_at | Timestamp | Optional           | *v1.26* — the first appointment booked in the clinic (funnel, §26 G23) |
| onboarding_hidden_at | Timestamp | Optional           | *v1.26* — the Owner/Admin hid the onboarding checklist (§26 G22) |
| billing_confirmed_at | Timestamp | Optional           | *v1.47* — the first save of the billing settings (§12 rule 12; §5 SR3) — no invoice is issued before it |
| voice_dictation_enabled | Boolean | Default: false    | *v1.16* — allows browser voice dictation in periodontal exams (§10 rule P17); changed by the Owner only (Organization Write) |
| services_need_diagnosis | Boolean | Default: false   | *v1.49* — a new service (§9 Procedure) must be linked to a diagnosis of the patient (§9 rule 26); changed by the Owner only (Organization Write). *v1.53* (owner 2026-10-30): a clinic is **created with it on** (console, sign-up, bootstrap and demo CLIs, dev seed); the clinics that existed were switched on once by migration; the Owner may turn it off |
| services_need_record | Boolean | Default: false | *v1.63.10* (owner 2026-11-05, the clinic tester's notes) - **no service before the consultation is recorded**: a new service (§9 Procedure) is refused until the visit has a chief complaint, a sign or symptom and a diagnosis (§9 rule 31). **Off by default and for every clinic that exists** - it is a sibling of `services_need_diagnosis`, not an extension of it, because that one is on in every clinic (v1.53) and the owner asked for this rule to be off unless chosen; changed by the Owner only (Organization Write) |
| follow_up_window_days | SmallInt | Default: 14, 1–365 | *v1.16* — the follow-up window of §9 rule 23 (Organization Write) |
| follow_up_policy_confirmed_at | Timestamp | Optional | *v1.54* — the first save of the *Follow-up policy* card (window, follow-ups, follow-up fee — Administration → Billing settings, Owner); the *Finish setup* item `follow_up_policy` is done once it is set (it replaces `free_follow_ups`); the migration stamps the clinics that had chosen an allowance |
| free_follow_ups    | SmallInt  | Optional, 1–20       | *v1.50* — follow-ups without a service allowed in the window of §9 rule 23 before the next visit is a new consultation; empty = no limit. New clinics are created with 1 (by the application — console provisioning, self-service sign-up, `bootstrap`, the demo clinic, the seed; no database default); clinics created before v1.50 keep it empty (the rule as before) and are offered the recommended *Finish setup* step `free_follow_ups` (SR1) (Organization Write) |
| prescription_paper_size | Enum | a5 / a4, Default: a5 | *v1.51* — the paper of the prescription print (§28 RX15) (Organization Write) |
| created_at         | Timestamp | Auto                 | Creation timestamp                 |
| updated_at         | Timestamp | Auto                 | Last update timestamp              |

#### Branch

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   | Unique identifier                  |
| organization_id    | UUID      | FK → Organization    | Parent organization                |
| name               | String    | Required, max 255    | Branch name                        |
| name_ar            | String    | Optional, max 255    | Arabic name                        |
| code               | String    | Unique per org       | Short code (e.g., "MAIN")          |
| address            | Text      | Optional             | Full address                       |
| city               | String    | Optional             | City                               |
| state              | String    | Optional             | State/province                     |
| country            | String    | Default: "SA"        | Country code (ISO 3166)            |
| phone              | String    | Optional             | Branch phone                       |
| email              | String    | Optional             | Branch email                       |
| is_main            | Boolean   | Default: false       | Is this the main/primary branch?   |
| status             | Enum      | active / inactive    | Branch status                      |
| created_at         | Timestamp | Auto                 | Creation timestamp                 |
| updated_at         | Timestamp | Auto                 | Last update timestamp              |

#### Room

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   | Unique identifier                  |
| branch_id          | UUID      | FK → Branch          | Parent branch                      |
| name               | String    | Required             | Room name (e.g., "Room 1")         |
| code               | String    | Optional             | Short code                         |
| type               | Enum      | exam / procedure / general | Room type                    |
| capacity           | Integer   | Default: 1           | Number of chairs/stations          |
| status             | Enum      | active / inactive / maintenance | Room status            |
| notes              | Text      | Optional             | Additional notes                   |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### WorkingHours

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          | Parent branch                      |
| day_of_week        | Integer   | 0-6 (Sun-Sat)        | Day of week                        |
| start_time         | Time      | Required             | Opening time                       |
| end_time           | Time      | Required             | Closing time                       |
| is_open            | Boolean   | Default: true        | Is the branch open this day?       |
| break_start        | Time      | Optional             | Break start time                   |
| break_end          | Time      | Optional             | Break end time                     |

#### Holiday

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          | Parent branch                      |
| name               | String    | Required             | Holiday name                       |
| date               | Date      | Required             | Holiday date                       |
| is_recurring       | Boolean   | Default: false       | Repeats yearly?                    |
| notes              | Text      | Optional             |                                    |

### Business Rules

1. An Organization must have at least one Branch.
2. One Branch must be marked as `is_main = true`.
3. Deleting a Branch is a soft-delete (status → inactive). Active patients/appointments prevent deletion.
4. Working hours cannot have overlapping time ranges for the same day.
5. `break_start` and `break_end` must fall within `start_time` and `end_time`.
6. Holidays override working hours for that date — no appointments can be booked on holidays.
7. Room capacity determines how many concurrent appointments can use that room.
8. *v1.7*: several days' working hours can be changed in one all-or-nothing request — **copy** a day's ranges to
   other days (each target day's ranges are replaced by copies; a target marked closed becomes open; the source day
   needs at least one open range), or **apply** an edit of one range to every range of the branch with the same
   `start_time`, `end_time`, `break_start` and `break_end`. Every resulting day must satisfy rules 4–5 or nothing
   changes; each created, changed or removed row is audited on its own.
9. *v1.7*: a holiday can be entered for a date range (`date` to `end_date`, at most 31 days): one Holiday per day with
   the same name, notes and `is_recurring`; if any day is already a holiday of the branch nothing is created and the
   clashing dates are named. Holidays can be **copied from another branch** of the same organisation: the source's
   holidays dated today or later plus its recurring ones, skipping dates the target already has (reported as
   skipped). Each created holiday is audited on its own.
10. *v1.7*: changes to working hours and holidays take effect for availability (slots, next available, calendar
    availability — §8) immediately; availability caches for the branch are cleared on every such change.
11. *v1.22*: an organisation's `status` and `subscription_plan` are **platform-owned**: `PUT /organizations/:id` ignores
    them (they are no longer in its allow-list) and only the platform changes them (§25). What each status allows is
    §25 rule P11.
12. *v1.22*: organisations are created **only by the platform** (§25 rule P15, `POST /api/v1/platform/tenants`), through
    the one provisioning routine also used by the seed and by start-up provisioning; `POST /api/v1/organizations` is
    removed from the clinic API.
13. *v1.22*: `type`, `slug` and `country` are set by the platform at creation and changed only from the platform;
    a slug is never reused.
14. *v1.23*: `plan_id`, `trial_ends_at` and `status_cause` are platform-owned like `status` (rule 11); the clinic's
    Owners and Admins read their plan, limits and usage at `GET /plan` (§25 rule P40).
15. *v1.23*: `support_access` and `mfa_required_for_all` are changed by an Owner only (`PUT /support-access`,
    `PUT /organizations/:id` for the second), each change recorded in the clinic audit log (and, for support access,
    in the platform audit log).
16. *v1.23*: an organisation has one or more specialties (§26 rule G7), set from the platform; dental clinics have
    Dentistry as their primary specialty.
17. *v1.47*: a clinic is **ready for work** once the required steps of its setup list are done — *Setup Readiness
    Amendment* below.

### Setup Readiness Amendment (*v1.47*, feature 049)

Owner request and decisions of 2026-10-28: a doctor started a visit for a patient with no appointment before any fee was
taken, because the clinic had never set its fees — an undecided fee read as 0. *"The owner must set up this requirement
first … make the system always check if there are settings that need setup before starting work."* A clinic may be one
doctor who is also its Owner and Admin, and one receptionist.

- **SR1 — The setup list.** Computed from the clinic's data, never ticked by hand. **Required**: `provider` (at least one
  active user with `is_provider`), `consultation_fees` (every active or invited provider has a new-consultation and a
  follow-up fee — their own, else the clinic default — chosen, 0 allowed), `billing` (`billing_confirmed_at` set), `hours`
  (every active branch has an open working day). **Recommended**: profile, rooms, services, staff, messaging, first
  patient, first appointment (§26 G22); *v1.50*: `free_follow_ups` (*Free follow-ups in the window*, path `/admin/org`, done
  once `Organization.free_follow_ups` holds a number — a clinic created before v1.50 keeps no limit until its Owner chooses
  one; a new clinic is created with 1, so the step is done; it never blocks anything, §9 rule 23). A step of a module the clinic is not entitled to is left out (`core.billing` off →
  no `consultation_fees`, no `billing`). The clinic is **ready** when every required step is done.
- **SR2 — "Not set" is not 0.** `Organization.default_new_consultation_fee` / `default_follow_up_fee` are optional; NULL =
  not chosen; a new clinic starts with both NULL. A chosen value (0 = free) can be changed, never cleared. A provider's own
  fee NULL = the clinic default. A provider's fee for a category is their own, else the clinic's, else **not set** (§12 rule
  14).
- **SR3 — Billing settings confirmed.** The first `PUT /billing-settings` (any save, a confirming one too) sets
  `billing_confirmed_at`, recorded in that save's audit entry; later saves keep it.
- **SR4 — Refusal.** Only the actions of SR5 are refused, with 409, the message `setup.consultation_fee_not_set` (naming the
  provider) or `setup.billing_not_confirmed`, and `{ code: 'setup_required', item, provider_id?, path }`; the app shows one
  toast with *Fix it* (to `path`) for a holder of the grant that fixes it (Billing Settings Write for fees and billing settings),
  else "Ask an owner or an admin". Each refusal is logged as `setup.action_refused` (the step and the route only). Fee and
  billing refusals apply only to a clinic entitled to `core.billing`.
- **SR5 — Gated actions.** (a) A check-in (§8 rule 22) or walk-in check-in (§8 rule 23) of a provider whose fee for the visit
  category is not set, while the clinic collects first or the arrival is early (§8 rule 28) — before anything is written (no
  walk-in appointment is created); (b) a doctor's walk-in visit with the same fee not set while the clinic collects first;
  (c) the check-in invoice of such an appointment (§12 rule 28); (d) issuing any invoice while `billing_confirmed_at` is not
  set, and issuing a visit's invoice whose consultation is not billed by a check-in invoice while its fee is not set (§12
  rule 17).
- **SR6 — Never refused for setup.** Everything else: registration, booking (§8 rule 1 decides), check-in while the clinic
  does not collect first, *Let in without payment*, charting, completing a visit (§12 rules 13 and 27 decide its billing),
  payments on issued invoices, reports, messages.
- **SR7 — Who sees it.** `GET /api/v1/onboarding` (Organization Read — Owner, Admin) answers `ready` and each step with
  `required`, `done`, `path`, `blocks` and `missing` (the providers and the fees they lack, invited ones included; the
  branches without hours), for every clinic. A card on the dashboard; a bar on every other screen while not ready (not on a
  suspended or cancelled clinic); *Hide* (G22) only once ready, and `hidden` holds only while ready — a required step undone
  later (a new doctor without fees) shows card and bar again. The `provider` step offers *I treat patients myself* (the
  user's own `PUT /users/:id`, Users Write) and *Add a doctor*. The Today card of an appointment whose fee is missing reads
  *Fee not set* (card field `fee_missing`) instead of *Check in*; the walk-in dialog says the same and keeps *Check in* off.
- **SR8 — The Owner who treats patients.** Every way a clinic is made (§25 P15 — console, sign-up G21, `bootstrap
  --owner-is-provider`) asks whether the Owner treats patients; yes → the Owner is created with `is_provider = true`.
- **SR9 — Upgrade.** On v1.47 an existing clinic's default fee of exactly 0 becomes NULL (not set) and any other value
  stays; provider fees stay; `billing_confirmed_at` = the earliest of its first recorded billing-settings save, first issued
  invoice or first payment (none → not confirmed). Rolling back past v1.47 runs `prisma/rollback/…_setup_readiness.sql`
  first (NULL → 0).
- **SR10 — Setup after a change** (owner request 2026-10-29: *"any update that needs setup — adding users of any role or a
  branch — must show in the to-do list"*). The list also checks what each branch and each member still needs: **required**
  `branch_providers` — every active branch has an active provider who works there (their default branch, an assigned branch
  §6 rule 35, or a role with `branches:access_all`), the branches without one listed (`blocks` booking and visits; done while
  there is no active provider at all — the `provider` step says it); **recommended** `rooms` and `services` per branch (an
  active room / an active service in every active branch — a branch has its own price list — the branches without listed;
  `services` also needs one clinic-owned service, G22), `staff` (another member, and none `invited` and not joined, and none
  holding the system Doctor role without `is_provider`, those members listed with `reason` `invited` / `not_provider`). A
  listed branch opens its section of *Branches* (`/admin/branch?branch=<id>#hours` or `#rooms`). `hidden` (SR7) also needs
  nothing **added after** `onboarding_hidden_at` (a branch or member created later) still listed by a step, recommended ones
  included — the card comes back; the bar stays for required steps only. *Hide* again dismisses what is listed then. No
  migration, no new route or permission.

### API Endpoints

```
# v1.22: POST /api/v1/organizations is removed — organisations are created from the platform (§25)
GET    /api/v1/organizations/:id                  # Get organization
PUT    /api/v1/organizations/:id                  # Update organization (v1.16: + voice_dictation_enabled, follow_up_window_days; v1.49: + services_need_diagnosis; v1.50: + free_follow_ups, null clears; v1.63.10: + services_need_record)
POST   /api/v1/organizations/:id/logo             # v1.16 — upload the logo (JPEG/PNG ≤ 2 MB; Organization Write)
GET    /api/v1/organizations/:id/logo             # v1.16 — the logo image (any signed-in member)

POST   /api/v1/branches                           # Create branch
GET    /api/v1/branches                            # List branches
GET    /api/v1/branches/:id                        # Get branch details
PUT    /api/v1/branches/:id                        # Update branch
DELETE /api/v1/branches/:id                        # Soft-delete branch

POST   /api/v1/branches/:id/rooms                 # Create room
GET    /api/v1/branches/:id/rooms                  # List rooms
PUT    /api/v1/rooms/:id                           # Update room
DELETE /api/v1/rooms/:id                           # Soft-delete room

POST   /api/v1/branches/:id/working-hours          # Set working hours
GET    /api/v1/branches/:id/working-hours           # Get working hours
PUT    /api/v1/working-hours/:id                    # Update working hours (v1.7: optional apply_to_matching — rule 8)
POST   /api/v1/branches/:id/working-hours/copy      # v1.7 — copy one day's ranges to other days (rule 8)
DELETE /api/v1/working-hours/:id                    # Remove a range

POST   /api/v1/branches/:id/holidays               # Add holiday
POST   /api/v1/branches/:id/holidays/range         # v1.7 — one holiday per day from date to end_date (rule 9)
POST   /api/v1/branches/:id/holidays/copy          # v1.7 — copy holidays from another branch (rule 9)
GET    /api/v1/branches/:id/holidays                # List holidays
DELETE /api/v1/holidays/:id                         # Remove holiday
```

---

## 6. Module 2 — Users, Roles & Permissions

Branch Settings uses Users Read to display the team roster and Users Write to open the existing staff details editor for assignment changes. The default branch remains one of the member’s assigned branches.

### Entities

#### User

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| branch_id          | UUID      | FK → Branch          | Primary branch                     |
| identity_id        | UUID      | FK → Identity, required | *v1.31* — the person this membership belongs to (rule 28); unique with `organization_id` |
| email              | String    | Required, unique per organisation | Login email — *v1.31*: a copy of the identity's sign-in e-mail, unique within the organisation (no longer across the system) |
| password_hash      | String    | Required             | Bcrypt hashed password — *v1.31*: moved to the identity; the column stays unread until a later clean-up |
| first_name         | String    | Required             |                                    |
| last_name          | String    | Required             |                                    |
| first_name_ar      | String    | Optional             | Arabic first name                  |
| last_name_ar       | String    | Optional             | Arabic last name                   |
| phone              | String    | Optional             |                                    |
| avatar             | String    | Optional             | Profile picture URL — *v1.16*: the storage key of an uploaded JPEG/PNG (≤ 2 MB) |
| avatar_bytes       | Integer   | Optional             | *v1.23* — stored size of the photo (storage limit, §25 rule P35) |
| employee_number    | String    | Optional, max 30, unique per organisation | *v1.16* — staff number shown on the dashboard card |
| default_room_id    | UUID      | FK → Room (opt., same branch) | *v1.16* — the provider's usual room, shown on cards |
| is_provider        | Boolean   | Default: false       | Is this user a clinical provider? *v1.47*: the Owner gets `true` at creation when the creator says the Owner treats patients (§5 SR8) |
| specialty          | String    | Optional             | Medical specialty (if provider); *v1.51*: edited in Admin → Users (staff details), printed on prescriptions |
| license_number     | String    | Optional             | Professional license; *v1.51*: edited in Admin → Users (staff details); a provider issues a prescription only with one (§28 RX3) |
| status             | Enum      | active / inactive / suspended / invited | *v1.26* `invited`: created by an invitation, cannot sign in until it is accepted (rule 25) |
| last_login_at      | Timestamp | Optional             |                                    |
| preferences        | JSON      | Default: {}          | *v1.6* — per-user interface preferences (rule 9) |
| totp_secret        | Encrypted | Optional             | *v1.23* — second factor (rule 22), envelope-encrypted (§25 rule P24) |
| totp_last_step     | BigInt    | Optional             | *v1.23* — last accepted 30-second step (replay protection) |
| recovery_codes     | JSONB     | Hashed, single use   | *v1.23* — ten per set, ≥ 64 bits of entropy each |
| mfa_enrolled_at    | Timestamp | Optional             | *v1.23* — set when the factor is confirmed; empty = no factor |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

*v1.31*: a User row is a **membership** — one person in one organisation (rule 28). `totp_secret`, `totp_last_step`,
`recovery_codes`, `mfa_enrolled_at` and `password_hash` moved to the Identity; the columns stay, unread, until a later
clean-up migration. Names, photo, phone, roles, branch, status, preferences and the plan seat stay per membership.

#### Identity (*v1.31*)

A person's sign-in, platform-level (no organisation; not row-level secured — read and written only by the sign-in and
identity modules through the audited cross-organisation client).

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   | The id of the membership that created it (keeps sealed second-factor secrets valid) |
| email              | String    | Required, unique (lower case) | The sign-in e-mail          |
| password_hash      | String    | Optional             | Bcrypt; empty while only invited    |
| totp_secret, totp_last_step, recovery_codes, mfa_enrolled_at | | | The second factor (rule 22), as on User before v1.31 |
| status             | Enum      | active / inactive    | Inactive = no membership may open   |
| last_login_at      | Timestamp | Optional             |                                    |
| last_membership_id | UUID      | Optional             | The membership opened last (rule 29) |
| anonymised_at      | Timestamp | Optional             | §25 L9 — set when its last membership is anonymised |
| created_at / updated_at | Timestamp | Auto            |                                    |

#### Role

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| name               | String    | Required             | e.g., "Owner", "Doctor"            |
| slug               | String    | Required, unique/org | URL-safe identifier                |
| description        | Text      | Optional             |                                    |
| is_system          | Boolean   | Default: false       | System role (cannot be deleted)    |
| created_at         | Timestamp | Auto                 |                                    |

#### Permission

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| resource           | String    | Required             | e.g., "patients", "appointments"   |
| action             | String    | Required             | e.g., "create", "read", "update", "delete" |
| description        | Text      | Optional             |                                    |

#### UserRole (Join Table)

| Field    | Type | Constraints  |
| -------- | ---- | ------------ |
| user_id  | UUID | FK → User    |
| role_id  | UUID | FK → Role    |

#### RolePermission (Join Table)

| Field          | Type | Constraints      |
| -------------- | ---- | ---------------- |
| role_id        | UUID | FK → Role        |
| permission_id  | UUID | FK → Permission  |

#### ProviderSchedule

| Field          | Type    | Constraints       | Description                     |
| -------------- | ------- | ----------------- | ------------------------------- |
| id             | UUID    | PK                |                                 |
| user_id        | UUID    | FK → User         | Provider                        |
| branch_id      | UUID    | FK → Branch       |                                 |
| day_of_week    | Integer | 0-6               |                                 |
| start_time     | Time    | Required          |                                 |
| end_time       | Time    | Required          |                                 |
| slot_duration  | Integer | Default: 30       | Minutes per appointment slot    |
| is_available   | Boolean | Default: true     |                                 |

### Default Roles & Permissions

```
Owner         → Full access to everything
Admin         → Full access except organization-level settings
Doctor        → Patients (read), Clinical (full), Treatment Plans (full),
                Billing (read), own income, own schedule
Assistant     → Patients (read), Clinical (read/assist), limited write
Receptionist  → Patients (CRUD), Appointments (CRUD), Clinical (none),
                Billing (read/create invoices, collect payments; own collections only —
                no doctors' income or insurer receivables)   (v1.48)
Accountant    → Billing (full), Reports (financial), Patients (read)
```

### Business Rules

1. Every organization has default system roles created on setup (Owner, Admin, Doctor, Assistant, Receptionist, Accountant).
2. System roles (`is_system = true`) cannot be deleted but their permissions can be customized.
3. A user must have at least one role.
4. A user belongs to one primary branch but can be granted access to other branches (*v1.45*: rule 35 — assigned
   branches, the primary one their default).
5. Provider-specific fields (`specialty`, `license_number`, `ProviderSchedule`) only apply when `is_provider = true`.
6. Provider schedules must fall within the branch's working hours.
7. Passwords must meet minimum complexity requirements (min 8 chars, mixed case, number).
8. Failed login attempts are tracked; account locks after 5 consecutive failures for 15 minutes.
9. *(v1.6)* Each user has interface preferences that only they can read and change (`/users/me/preferences`, no
   role grant needed beyond being signed in; nobody reads or edits another user's). Only known keys are stored, each
   with its allowed values: `last_booking_source` (an appointment source), `tooth_label_mode` (universal / fdi /
   palmer) and `chart_work_view` (existing / planned / both) and, *v1.8*, `time_format` (`12h` / `24h`; the interface shows every
   time of day as 12-hour with AM/PM unless the user chose `24h` — display and time inputs only, storage and the API
   stay `HH:mm` 24-hour) and, *v1.9*, `chart_style` (`basic` / `advanced`; the dental chart style of §10 — display
   only, default `basic`) and, *v1.16*, `perio_probing_order` (`standard` / `bern` / `right_to_left` / `custom`, with
   `perio_probing_custom` — the eight segments, each once, each with a direction; §10 rule P15), `perio_entry_mode`
   (`passes` / `pairs`), `perio_indices` (the index rows shown — any of `plaque`, `pi_gi`, `implant_indices`,
   `recession`), `perio_graph_mirror` (boolean), `hide_wisdom_teeth` (boolean), `chart_layers` (any of `pulp`,
   `bone`, `ortho`), `chart_summary_grouping` (`jaw` / `quadrant` / `sextant`), `sidebar_collapsed` (boolean), *v1.60* `bill_alert_sound` (boolean, default true) and
   `voice_dictation` (boolean; has
   effect only when the organisation allows it, §5) and, *v1.25*, `theme` (`light` / `dark` / `system`, default
   `system` — §3 T3). A missing value means the screen's normal default.
   Preferences are returned with the login payload, and changes are audited like any write. They are conveniences:
   no business rule depends on them.
10. *v1.7*: a successful password reset (valid, unused link) of an **active** account signs the user in — the
    response is the login payload (new access + refresh token pair) — after revoking every other refresh token of
    the account and clearing its failed-login counter and lock. For an inactive account the password is changed but
    no session is issued. The reset is audited as an `update` of the user (no password value in `changes`) and the
    session it opens as a `login`.
11. *v1.7*: a custom role may be created as a copy of another role of the same organisation (`copy_from_role_id`):
    it starts with exactly that role's permissions, each with its scope, in the same transaction; afterwards it is an
    ordinary custom role (rule 2 does not apply to it).
12. *v1.16* — **Alerts** (`GET /users/me/alerts`, any signed-in user): the top bar's bell lists alerts worked out
    from existing data, each with a link and only from data the user may read — patients checked in and waiting for
    the user (providers), periodontal recalls due within 7 days (Perio Chart Read), encounter follow-ups due within 7
    days (Encounters Read), and coverages expired or expiring within 30 days for patients booked in the next 7 days
    (Patients Read). Nothing is stored; stored notifications are §13's. *v1.18*: the same bell lists §13's stored
    notifications (rule 23) after the alerts; its count is the alerts plus the unread notifications.
13. *v1.16* — **Staff details**: `employee_number` is unique within the organisation when set; `default_room_id`
    must be a room of the user's branch; the photo (`avatar`) is uploaded as JPEG or PNG of at most 2 MB (content
    checked as in §16 rule 13), replacing the previous one, by Users Write or the user themself.
14. *v1.21* — **Session transport.** The refresh token travels only in a cookie (`clinic_rt`: `HttpOnly`, `Secure`,
    `SameSite=Strict`, `Path=/api/v1/auth`, lifetime = the refresh lifetime) set by login, refresh, a password reset
    that opens a session and a password change; it is never in a response body and never accepted from a body. The
    access token is kept by the web application in memory only; a reload or a new tab restores the session with
    `POST /auth/refresh`, whose answer is the login payload (without any refresh token). Refresh and logout read the
    cookie and are refused (403 `errors.cross_site_request`) unless the request's `Origin` (or `Referer`) is an allowed
    origin and it carries the header `X-Requested-With: clinic-web`. Refresh tokens and reset tokens are stored in
    Redis only as SHA-256 hashes.
15. *v1.21* — **Rotation, grace and reuse.** Each refresh replaces the refresh token. The replaced token presented
    again within 20 seconds (another tab refreshing at the same moment) receives a new access token without a new
    refresh token; presented later it is treated as stolen: the request is refused (401 `errors.session_reused`) and
    every session of the user is revoked. The web application lets one tab refresh at a time and shares the result.
16. *v1.21* — **Revocation.** Deactivating or deleting a user, setting their password through `PUT /users/:id`, a
    password reset and a password change revoke every refresh token of the user and refuse, from that moment, every
    access token issued before it (401 `errors.session_revoked`), on every route.
17. *v1.21* — **Per-address limits.** Requests are counted per client address (from the trusted proxy) in fixed
    windows, shared by every API instance, alongside rule 8's per-account lockout: **failed** sign-ins 20 per 15
    minutes (successful sign-ins are not counted, so a whole clinic behind one address can sign in);
    forgot-password 5 per hour per address and 3 per hour per e-mail address; reset-password 10 per hour; refresh 60
    per minute; every other API call 1 200 per minute (all configurable). A refused request answers **429**
    `errors.too_many_attempts` with `Retry-After` and `error.retry_after_seconds`. The sign-in and reset limits fail
    closed when Redis is unavailable (as sessions do); the general limit fails open.
18. *v1.21* — **Changing one's own password** (`POST /auth/change-password`, any signed-in user): the current password
    and a new password meeting rule 7 (different from the current one); a wrong current password counts towards rule
    8's lockout. The change is audited as an `update` of the user without password values, every other session is
    revoked (rule 16) and the current one continues with a new session.
19. *v1.21* — **No default credentials in production.** A production deployment's first organisation, main branch and
    first Owner are created by a one-off bootstrap command that requires the Owner's e-mail and a password meeting rule
    7 that is not a well-known password and does not contain the e-mail's name; it refuses when the organisation
    already has an active Owner, and records the creation in the audit log (actor: the new Owner, description
    *bootstrap*). The development seed, the demo clinic and the performance-data commands refuse production
    deployments.
20. *v1.22* — **The organisation's status gates the session.** Sign-in, refresh and every clinic request check the
    organisation's status (§25 rule P11): a *cancelled* organisation's non-Owners are refused at sign-in
    (`errors.organization_cancelled`); writes of a *suspended* or *cancelled* organisation answer 403
    `errors.organization_read_only`; a status change reaches every open session within 60 seconds (cancel: non-Owner
    sessions are revoked at once). Forgot-password and reset stay available to anyone allowed to sign in under the status.
21. *v1.22* — **Two realms.** Platform administrators (§25) are not users: they have their own table, secret, token
    audience, cookie and address. A clinic token is refused on every `/api/v1/platform/*` route and a platform token on
    every clinic route. A clinic user and a platform administrator may share an e-mail address.
22. *v1.23* — **Second factor for clinic staff.** Any user may turn on a time-based authenticator code (the code rules
    of §25 rule P2: 30-second steps, ±1 step, each code accepted once) with ten single-use recovery codes shown once.
    It is **required** for users holding the Owner or Admin system role *or any other role that holds a privileged grant* (*v1.63.18*, audit C2-11: `Users — Write`, `Roles — Write`, or any Owner-only grant - the privilege decides, not the role's name, so a custom role copied from Admin is covered) (every plan, trials included) and for every
    user when the Owner set `mfa_required_for_all`; such a user signing in without a factor can only set it up
    (`challenge: factor_setup`), and cannot turn it off. Sign-in with a factor answers a challenge; the session opens
    only after a valid code or recovery code. A password reset (rule 10) does not open a session for a user with a
    factor until a code is given. Code and recovery-code failures count towards rule 8's lock-out; generating a new
    secret does not reset the counter. No "remember this device". Using a recovery code, regenerating them, turning the
    factor off, a factor reset and a failed code e-mail the user. An Owner or Admin (Users Write) resets another
    user's factor; platform owners and support reset it from the console (§25 rule P39; *v1.63.18*, audit C2-16: a factor shared by several clinics only by the platform owner, rule 31), after the support runbook's
    identity check. The development one-click sign-in skips the factor in development builds only.
23. *v1.23* — **Entitlements narrow every grant.** An action is allowed only when the role grants it **and** the
    module of its resource is entitled to the organisation (§25 rules P31–P33); records of a record-holding module
    that is off stay readable (§25 rule P33). The login payload carries `permissions` and `scopes` already narrowed, plus
    `modules` (entitled keys), `read_only_modules` and `features`, so menus, tabs and routes hide without new code.
    Changes reach open sessions within 60 seconds.
24. *v1.23* — **Support sessions.** A platform administrator may act in the clinic app as a chosen staff member in a
    time-boxed support session (§25 rules P45–P52); such a session is not a user session: it has no refresh token or
    cookie, cannot change passwords, users, roles, second factors or channels, export or run campaigns, and every
    request is recorded with the administrator in `impersonator_id`.
25. *v1.26* — **Staff invitations.** A Users Write holder may invite a person instead of choosing their password: name,
    e-mail, roles, provider flag (`POST /users/invitations`). The user is created with status `invited` (counted in the
    plan's user limit, providers in the provider limit), cannot sign in, and receives a single-use link valid 72 hours in
    the clinic's language. Sending again (`POST /users/:id/invitation`) replaces the link; deactivating the invited user
    cancels it. Accepting (`POST /api/public/invitations/accept` with the token and a password meeting rule 7) sets the
    password, makes the user `active` and signs them in like rule 10; a used, replaced or expired link is refused. An
    e-mail that already belongs to any user cannot be invited (one identity per e-mail until feature 035 — *v1.31*: an
    e-mail with an identity is invited as a pending membership accepted by signing in, rule 32; an e-mail already a
    member of this organisation is still refused). Invitations,
    re-sends and acceptances are audited.
26. *v1.29* — **Owner accounts and Owner-only grants** (project audit 2026-10-20). Only a user who holds the Owner role
    may change another Owner's e-mail, password or status, delete them, or reset their second factor; anyone else —
    an Admin included — is refused with 403 `errors.owner_account_restricted` (a sole Owner locked out of their account
    is recovered by platform support after the identity check, §25 rule P39). The *Subscription* and *Support Access*
    grants (§20) belong to the Owner role only: they cannot be given to any other role, directly
    (`PUT /roles/:id/permissions`) or by copying a role (rule 11), and such a grant found on another role is ignored.
    *v1.30*: the *Clinic data* grants (whole-clinic export, deletion confirmation — §25 L2, L6) join that list.
    E-mail addresses are stored and compared in lower case (sign-in, forgot-password, invitations, sign-up, uniqueness).
27. *v1.30* — **Hand-over between clinic addresses.** When someone signs in on a tenant host (§25 L13) of an
    organisation other than their own, no session is created there: after the full sign-in (second factor included)
    the answer is a hand-over URL on their own organisation's address carrying a single-use code valid 60 seconds and
    bound to that address; the address first asks who the code signs in (`POST /auth/handoff/peek`, same-site guard: the name and e-mail, nothing is spent and no
    session opens) and the person confirms with *Continue* - a link alone never signs anyone in, so a link made for someone else's account cannot sign a visitor
    into it unasked (todo-later 652; spec note number to be assigned) - and the address exchanges the code (`POST /auth/handoff/redeem`, same-site guard) for a normal
    session. A refresh from a tenant host of another organisation is refused (`wrong_host`). Sessions are per address.
    *v1.31*: when the person has a membership in the address's organisation, that membership opens directly (rule 29).
28. *v1.31* — **Identity and memberships.** A person signs in with one identity (e-mail, password, second factor). Each
    clinic the person works in holds a membership (a User row): its roles, primary branch, status, staff fields,
    preferences and plan seat. Sessions, tokens, permissions, support sessions and audit entries stay per membership; a
    session belongs to exactly one membership and never reaches another.
29. *v1.31* — **Choosing the clinic.** After the password (and second factor) the session opens in: the only openable
    membership; else the one of the organisation whose address is in use (§25 L13); else the last-used one; else the
    person chooses — the answer `{ choose: { token, memberships } }` (no cookie; the token single use, 5 minutes, bound
    to the identity and the list), then `POST /auth/choose { token, user_id }`, which signs in through the normal path
    (the clinic's second-factor rule for that membership's roles, rule 22; the 034 hand-over when the clinic has its own
    address). Openable = membership active, identity active, organisation not deleted, cancelled organisations for
    Owners only (§25).
30. *v1.31* — **Switching clinic.** `POST /auth/switch { user_id }` (signed in, same identity, openable, same-site guard)
    ends the current session on this browser and signs in to that membership through the normal path; recorded in both
    clinics' audit logs; refused in a support session. `GET /auth/memberships` lists the identity's openable memberships
    for the account menu (*Switch clinic* shows with two or more).
31. *v1.31* — **One password, one second factor, one lock-out.** Changing, resetting or setting the password applies to
    the identity and ends every session of every membership; lock-out counts per identity (invitation acceptances
    included). The second factor belongs to the identity; whether it is asked follows each clinic's rule for the
    membership's roles (rule 22). An Owner resets a member's factor only when the identity has no other membership
    (rule 26 still applies); otherwise the platform owner resets it from the console (step-up, reason), recorded in the
    platform audit and in every clinic of the person.
32. *v1.31* — **Adding a person who already has an identity.** Inviting such an e-mail (rule 25) creates a pending
    membership (`invited`, holding a seat); it becomes active when the person accepts through the link by signing in with
    their existing password (and factor). `GET /api/public/invitations/:token` tells the page which form to show (rate
    limited). Creating a staff member directly with such an e-mail is refused (409 `errors.identity_exists`).
    *B2 (finish plan D13, SEC-04, audit C1-10 / C2-07):* nothing tells a clinic that an e-mail has an account elsewhere — a staff
    create (`POST /users`) with such an e-mail becomes the same invitation (a pending membership, 201), changing a staff e-mail to
    an address held elsewhere answers like one taken here (409 `errors.email_taken`), and an unknown e-mail locks after the same
    number of wrong passwords as a known one (rule 8; the counter is keyed by the e-mail's hash). A membership still `invited`
    does not make an account shared (rules 31, 33: factor reset, e-mail and password edits keep working for the person's real
    clinic), and an administrator cannot activate one by hand (409 `errors.invitation_accept_required`) — only the person accepting
    with their own password opens it. The earlier sentence "creating a staff member directly with such an e-mail is refused (409
    `errors.identity_exists`)" no longer holds.
33. *v1.31* — **Sign-in e-mail.** The person changes their own sign-in e-mail (`PUT /users/me/sign-in-email`, current
    password required; every membership's copy follows; the old address is told). A clinic may change a staff member's
    e-mail only while the identity has no other membership (409 `errors.email_shared`). When an organisation is deleted
    (§25 L9) its memberships are anonymised; the identity is anonymised only when no other membership remains.
34. *v1.39* — **First-time password** (owner request 2026-10-24, §25 rule P61). A person marked `must_change_password`
    who signs in with the right password gets **no session and no cookie**: `POST /auth/login` answers
    `{ password_change: { token, expires_in } }` — a single-use token of the reset flow (rule 10, its lifetime) for the
    membership the sign-in would open. The sign-in page goes straight to *Choose your own password* (the token travels in
    the page state, never the address); `POST /auth/reset-password` sets the new password, clears the mark, ends every
    session and signs the person in (the second factor first when they have or must set one up, rule 22). Any other way
    of setting the password (forgot password, change password) clears the mark too. A wrong password, the lock-out and the
    rate limits behave as for every sign-in.
35. *v1.45* — **Branch access** (audit 2026-10-25 TEN-02; owner decisions 2026-10-27). A member works in the branches they
    are **assigned** to (`user_branches`, at least one; `users.branch_id` is the **default** and always one of them).
    Users Write sets them (`PUT /users/:id { branch_ids, branch_id }`, Admin → Users *Branches* and *Default branch*); the
    set is read per request (never from the token), so a change applies at once without a new sign-in. A request's
    **active branch** is the header `X-Branch-Id` (the header's branch switcher, remembered in that browser) or the
    default. The permission **`branches:access_all`** (default: Owner, Admin, Accountant; editable per role) works in every
    branch of the clinic. For anyone else:
    - **Work lists** cover their branches only — the calendar, slots and next available, the Today board and its
      statistics and calls, the waitlist, the visit and treatment-plan lists, the follow-ups, the invoices, payments,
      insurer payments and receivables, cash summary, visits to invoice and provider income, the message log, the
      reports and dashboards: the active branch by default, an explicit `branch_id` among theirs, never another
      (another branch → 404 `errors.branch_not_found`, as another clinic's).
    - **Actions** on a record of another branch — a check-in or other transition, an edit, a cancel, a call, a visit
      write, an invoice, payment, refund or credit note, a plan write, a bulk reschedule — answer 404 ("not one of
      yours"); what they create (a booking, a walk-in, a visit, a plan) is in the active branch; a manual or plan
      invoice is filed in the patient's branch when they work there, else in the active branch.
    - **A provider works in a branch** when it is their default, one of their assigned branches, or a role of theirs holds
      `branches:access_all` (owner note 2026-11-13). `GET /providers?branch_id=` lists exactly those; a booking, a walk-in or a
      visit reassignment (`PUT /encounters/:id { provider_id }`) naming a provider who does not work in the branch answers 400
      on `provider_id` (`errors.provider_not_in_branch`); the booking, walk-in and calendar pickers ask for the active branch.
    - The **patient file stays clinic-wide**: the patient list and search (no home-branch filter), the patient hub,
      summary and timeline, the patient's appointments, visits, documents, invoices, payments and messages, and any
      single record read by id — every branch.
    Notices sent "to a branch" (the daily failure summary) go to the members of that branch.
36. *B2 (finish plan, 2026-11-01)* — **Session limits and token claims** (audit SEC-05, C2-13, C2-10; decision D1). A clinic session
    ends after **1 hour without a real request** and after **12 hours in any case** (NIST SP 800-63B-4 AAL2). The access token
    carries the session id (`ses`), the audience `clinic` and the issuer `clinic-api`; `authenticate` refuses a token without
    them. Each sign-in arms an idle marker (Redis, 1 hour); a request renews it only when the app marks it `X-User-Active: 1` —
    **activity = a request made within 60 seconds of the person's own input** (pointer, key, wheel, touch, the tab becoming
    visible); the app's polls, the bell and retries carry no mark, so a tab left open on the Today board still goes idle, and a
    request without the mark finds an expired marker refused all the same. A refresh does not renew it — a refresh
    of an idle session is refused (401 `errors.session_idle`) and so is a request after the idle hour; the 12 hours count from
    the sign-in and are carried over every rotation (401 `errors.session_expired`). The app warns two minutes before the idle
    limit with *Stay signed in* (one status read). The 20-second grace of rule 15 never answers a session revoked after the rotation
    (401 `errors.session_revoked`), and a refresh checks the address, the account and the limits **before** it spends the cookie.
    Clearing a person's second factor ends that membership's sessions. A current-password check (change password, sign-in
    e-mail) counts its attempt before it checks, like the sign-in (rule 8).

### Authentication Flow

```
Login Request (email + password)
        ↓
Validate credentials
        ↓
Generate JWT Access Token (15 min) + Refresh Token (7 days)
        ↓
Store refresh token in Redis
        ↓
Return tokens to client
```

> *v1.21*: the refresh token is returned only as a protected cookie and stored hashed (rules 14–15); the access token
> stays in the client's memory; refresh and logout are cookie-based and protected against cross-site requests.

### API Endpoints

```
POST   /api/v1/auth/login                         # Login (v1.21: refresh token set as a cookie — rule 14; v1.39: a first-time password answers { password_change } — rule 34)
POST   /api/v1/auth/refresh                        # Refresh token (v1.21: from the cookie; returns the login payload — rules 14–15)
POST   /api/v1/auth/logout                         # Logout (invalidate token) (v1.21: from the cookie, public, cross-site protected; `all` signs out everywhere)
POST   /api/v1/auth/change-password                # v1.21 — change one's own password (rule 18)
POST   /api/v1/auth/forgot-password                # Send reset email
POST   /api/v1/auth/reset-password                 # Reset password (v1.7: returns a session for an active account — rule 10)

GET    /api/v1/users                               # List users
POST   /api/v1/users                               # Create user
GET    /api/v1/users/:id                            # Get user
PUT    /api/v1/users/:id                            # Update user
DELETE /api/v1/users/:id                            # Deactivate user
PUT    /api/v1/users/:id/roles                      # Assign roles
GET    /api/v1/users/me/preferences                 # v1.6 — the signed-in user's own preferences
POST   /api/v1/users/:id/avatar                     # v1.16 — upload a photo (Users Write; or the user themself via /users/me/avatar)
POST   /api/v1/users/me/avatar                      # v1.16 — upload one's own photo
GET    /api/v1/users/:id/avatar                     # v1.16 — the photo (any signed-in member of the organisation)
GET    /api/v1/users/me/alerts                      # v1.16 — the top bar's derived alerts (rule 12)
PATCH  /api/v1/users/me/preferences                 # v1.6 — change some of them (known keys only)
POST   /api/v1/auth/factor/verify                   # v1.23 — challenge token + code or recovery code → session (rule 22)
POST   /api/v1/auth/factor/setup | /factor/confirm  # v1.23 — set up (challenge or signed in) → recovery codes, session
GET    /api/v1/users/me/factor                      # v1.23 — enrolled?, required?, recovery codes left
POST   /api/v1/users/me/factor/recovery-codes       # v1.23 — new set (current code required)
DELETE /api/v1/users/me/factor                      # v1.23 — turn off (current code; refused when required)
POST   /api/v1/users/:id/factor/reset               # v1.23 — Users Write (v1.31: only when the identity has no other membership — rule 31)
POST   /api/v1/users/invitations                    # v1.26 — Users Write: invite (rule 25; v1.31: a known e-mail → pending membership, rule 32)
POST   /api/v1/users/:id/invitation                 # v1.26 — Users Write: send a new link to an invited user
POST   /api/v1/auth/choose                          # v1.31 — public, rate-limited, same-site: { token, user_id } after a login answered `choose` (rule 29)
POST   /api/v1/auth/switch                          # v1.31 — signed in, same-site: { user_id } → new session for another membership (rule 30)
GET    /api/v1/auth/memberships                     # v1.31 — signed in: the identity's openable memberships (rule 30)
PUT    /api/v1/users/me/sign-in-email               # v1.31 — { email, current_password } (rule 33)
GET    /api/public/invitations/:token               # v1.31 — public, rate-limited: { organization, existing_account } (rule 32)
GET    /api/v1/plan                                 # v1.23 — Plan and usage (Owner, Admin — §25 rule P40)

GET    /api/v1/roles                               # List roles
POST   /api/v1/roles                               # Create custom role (v1.7: optional copy_from_role_id — rule 11)
PUT    /api/v1/roles/:id                            # Update role
PUT    /api/v1/roles/:id/permissions                # Assign permissions
GET    /api/v1/permissions                          # List all permissions

GET    /api/v1/providers                            # List providers
GET    /api/v1/providers/:id/schedule               # Get provider schedule
PUT    /api/v1/providers/:id/schedule               # Set provider schedule
```

---

## 7. Module 3 — Patient Management

### Entities

#### Patient

| Field                  | Type      | Constraints          | Description                        |
| ---------------------- | --------- | -------------------- | ---------------------------------- |
| id                     | UUID      | PK                   |                                    |
| branch_id              | UUID      | FK → Branch          | Registered at branch               |
| patient_number         | String    | Unique, auto-gen     | Human-readable ID (e.g., "P-00001")|
| first_name             | String    | Required             |                                    |
| middle_name            | String    | Optional             | Second name (v1.13)                |
| last_name              | String    | Required             |                                    |
| first_name_ar          | String    | Optional             |                                    |
| middle_name_ar         | String    | Optional             | (v1.13)                            |
| last_name_ar           | String    | Optional             |                                    |
| date_of_birth          | Date      | Required on create   | Cannot be blanked later (v1.13); *v1.21*: may be missing on an imported patient (rule 19); *v1.46*: never after the clinic's today — its own calendar day in the organisation's time zone (§5), today accepted at any hour; no lower limit |
| gender                 | Enum      | male/female/other    | Required on create; cannot be blanked later (v1.14); *v1.21*: may be missing on an imported patient (rule 19); *v1.46*: the Male / Female choice shows a man / woman figure beside its label, also as the patient's default picture (rule 12) |
| national_id            | String    | Optional             | National/Iqama ID                  |
| nationality            | String(2) | Optional, ISO 3166-1 alpha-2 | *v1.16* — shown with its English/Arabic country name |
| photo_key              | String    | Optional             | *v1.16* — storage key of the patient's photo (JPEG/PNG ≤ 2 MB, rule 12) |
| photo_bytes            | Integer   | Optional             | *v1.23* — stored size of the photo (storage limit, §25 rule P35) |
| phone                  | String    | Required             | Primary phone                      |
| phone_secondary        | String    | Optional             |                                    |
| whatsapp_number        | String    | Optional             |                                    |
| email                  | String    | Optional             |                                    |
| address                | Text      | Optional             |                                    |
| city                   | String    | Optional             |                                    |
| country                | String    | Optional             |                                    |
| blood_type             | Enum      | A+/A-/B+/B-/AB+/AB-/O+/O- | Optional                  |
| emergency_contact_name | String    | Optional             |                                    |
| emergency_contact_phone| String    | Optional             |                                    |
| emergency_contact_relation | String | Optional           |                                    |
| preferred_language     | String    | Default: "ar"        |                                    |
| occupation             | String    | Optional             |                                    |
| referral_source        | Enum      | walk_in/social_media/referral/insurance/advertising/other | How they found the clinic |
| referred_by_patient_id | UUID      | FK → Patient (self)  | If referred by another patient     |
| medical_notes          | Text      | Optional             | General medical notes              |
| allergies              | Text[]    | Optional             | List of allergies                  |
| allergy_status         | Enum      | unknown / none_known / listed, Default: unknown | *v1.51 (1b)* — `listed` whenever allergies exist; *No known allergies* only with an empty list (else 422); clearing the list returns to `unknown`; backfilled `listed` for existing patients with allergies (§28 RX21) |
| pregnancy_status       | Enum      | pregnant / breastfeeding, Optional | *v1.51 (1b)* — female patients only (else 422); clearing it clears its dates; a gender change away from female clears it (§28 RX21) |
| pregnancy_status_on    | Date      | Optional             | *v1.51 (1b)* — the day the flag was recorded (the clinic's today by default; never after today) |
| pregnancy_due_on       | Date      | Optional             | *v1.51 (1b)* — *Pregnant* only; not before `pregnancy_status_on` |
| chronic_conditions     | Text[]    | Optional             | List of chronic conditions         |
| current_medications    | Text[]    | Optional             | List of current medications        |
| tags                   | String[]  | Optional             | Patient tags for segmentation      |
| status                 | Enum      | active/inactive/deceased | Patient status                 |
| registration_date      | Date      | Auto (today)         |                                    |
| last_visit_date        | Date      | Optional             | Updated on each visit              |
| created_at             | Timestamp | Auto                 |                                    |
| updated_at             | Timestamp | Auto                 |                                    |
| created_by             | UUID      | FK → User            | Who registered this patient        |
| previous_file_number   | String    | Optional, max 50     | *v1.21* — the clinic's file number before this system; searchable (rule 14) |
| import_id              | UUID      | Optional, FK → PatientImport | *v1.21* — the import that created the patient (rules 15–19) |

### Unified Patient Timeline

The Patient Profile page aggregates data from multiple modules into a single chronological view:

```
Patient Profile
├── Summary Card (demographics, alerts, balance)
├── Timeline (chronological)
│   ├── Appointments
│   ├── Visits / Encounters
│   ├── Diagnoses
│   ├── Treatment Plans
│   ├── Procedures Performed
│   ├── Prescriptions
│   ├── Documents Uploaded
│   ├── Payments Made
│   ├── Communications Sent
│   └── Audit Trail
├── Dental Chart (if dental patient)
├── Treatment Plans (active)
├── Financial Summary
│   ├── Total Billed
│   ├── Total Paid
│   └── Outstanding Balance
└── Quick Actions
    ├── Book Appointment
    ├── Create Encounter
    ├── Send Message
    └── Create Invoice
```

#### Patient Hub (*v1.16*)

The profile is presented as a **patient hub**: a pinned header and one tab at a time.

```
Patient Hub
├── Pinned header — name (EN/AR), number, age, gender, phone, status, alert chips (allergies, chronic
│   conditions, medications, no-show flag), next appointment, periodontal status (last exam, BOP %,
│   stage/grade, recall due), balance slot (empty until billing), quick actions
└── Tabs (one shown at a time; the address carries the tab; Overview is the default)
    ├── Overview      — clinical snapshot: active conditions by type, open (suspected/provisional) findings,
    │                   chronic conditions, latest intake, active plans with progress, last perio summary and
    │                   its change, last 3 visits, upcoming appointments, 5 most recent documents
    ├── Visits        — every encounter, filterable, paged
    ├── Appointments  — upcoming and past
    ├── Chart         — dental chart (§10), per-tooth history
    ├── Periodontal   — exams, assessments, history, microbiology (§10)
    ├── Plans         — treatment plans (§11)
    ├── Documents     — documents (§16)
    └── Timeline      — the unified timeline, filterable by type, paged, every item opens its source
```

### Business Rules

1. `patient_number` is auto-generated per organization with configurable prefix (default: "P-").
2. Phone number is required and should be validated (format).
3. Duplicate detection on (phone + first_name + last_name) — warn, don't block. *v1.61.2* (audit CLN-09): a file with the **same national ID**, or the same Arabic
   name and date of birth, is offered too (`matched_on`: `phone_name` / `national_id` / `name_ar_dob`); still a warning, never a block, and there is no merge. The
   patient pickers (booking, waitlist, walk-in, data requests, invoices) show file number, age and national ID beside the name and keep only the newest search's answer
   (audit CLN-08). *v1.5*: phone numbers are compared — for duplicate detection and for search — in one canonical international form (E.164); a number typed without a country code takes the dialling code of the branch's `country` (SA → +966), a number typed with one keeps it. The number as typed is what is stored and shown.
4. Deleting a patient is always a soft-delete (status → inactive). Patients with encounters can never be hard-deleted.
   *v1.21*: the one exception is undoing an import (rule 18), which removes imported patients nobody has touched.
5. `last_visit_date` is automatically updated when an encounter is completed.
6. Tags are free-form strings useful for segmentation (e.g., "VIP", "needs-followup", "orthodontics").
7. Allergies and chronic conditions should display as prominent alerts on the patient profile. *v1.16*: and in the
   pinned patient strip of every clinical page (hub, encounter, periodontal exam and compare, treatment plan).
   *v1.41* (audit 2026-10-25 CLN-01): `medical_notes` (e.g. "on warfarin", "pacemaker" — imported notes land there,
   rule 15) is an alert too, beside allergies in the hub's pinned header, its *Overview* alerts and the pinned patient
   strip of every clinical page — with its full text on demand; it is read and edited in the patient form
   (*Medical info*). A patient without notes shows no such alert.
   *v1.74*: the compact visit header indicates when clinical alerts are present and opens the full alerts in place.
8. *v1.16* — **Hub summary**: the header and *Overview* come from one summary read
   (`GET /patients/:id/summary`). Each part is included only when the caller may read its data (§20): clinical parts
   need the grant of their module (Encounters, Dental Chart, Perio Chart, Treatment Plans, Documents Read; the
   intake per feature 020), appointment parts need Appointments Read (own scope applies). Parts the caller may not
   read are left out, not refused. *v1.29* (project audit 2026-10-20, clinical continuity): on the patient hub — the
   summary, the timeline and the patient's appointment list (`GET /patients/:id/appointments`) — a Doctor or Assistant
   with Encounters / Appointments Read sees **all** of that patient's visits and appointments, whoever the provider;
   "(a) own records only" keeps applying to lists, the Today board, follow-ups and reports (§20 note (a)). Appointment
   items on the hub (summary, timeline, appointment list) need Appointments Read; visit items need Encounters Read.
   *v1.51* (§28 RX20): the timeline gains type `prescription` (issued and cancelled prescriptions, Prescriptions Read);
   *(1b)* the summary key `prescriptions` (last three, running courses — Prescriptions Read) feeds the *Overview* card
   *Recent prescriptions* and the *On course* chip; the hub keeps its tabs (no new tab). *(1b)* Patient gains
   `allergy_status` (unknown / none_known / listed), `pregnancy_status` (pregnant / breastfeeding), `pregnancy_status_on`
   and `pregnancy_due_on` (§28 RX21). *Built in phase 1b*: the summary key answers `{ recent, on_course, open_visit }`
   (`null` for a patient with no prescription); the hub header shows *No known allergies* when the patient said so; the
   patient form offers *No known allergies* and, for a female patient, the pregnancy flag with its days.
9. *v1.16* — **Tabs**: a tab whose data the caller may not read is not offered; a link to it opens *Overview*.
   A tab's data is read only when the tab is first opened. Billing items (balance, payments, invoices) are not
   shown until §12 is implemented.
10. *v1.16* — **Per-tooth history** (`GET /patients/:id/teeth/:toothNumber/history`, Dental Chart Read): newest
    first, the tooth's status and detail changes (from the audit trail of its tooth record), conditions with their
    status changes, tooth procedures, findings naming the tooth (Encounters Read), planned items (Treatment Plans
    Read), perio readings per exam — deepest pocket, bleeding sites, mobility, furcation, recession (Perio Chart
    Read) — and documents tagged with the tooth (Documents Read; private ones per §16 rule 8). Kinds the caller may
    not read are left out. Each entry carries the id of its source (encounter, plan, exam, document). Between two
    consecutive exams a tooth is *improved* or *worse* when its deepest pocket changes by 2 mm or more, or bleeding
    disappears or appears; otherwise *stable*.
11. *v1.16* — **Timeline paging**: `GET /patients/:id/timeline` takes `types`, `before` (a cursor) and `limit`
    (default 50, at most 100) and returns `next_cursor`; there is no overall cap. Appointment items carry their id.
12. *v1.16* — **Photo**: a patient photo is uploaded (Patients Update) as JPEG or PNG of at most 2 MB, content
    checked as in §16 rule 13, stored with the storage abstraction outside the documents list, replacing the
    previous one (the replacement is audited); shown on every patient card. *v1.46*: when there is none (or while it
    loads, or when it cannot be read), a male or female patient shows a man or woman figure instead: the hub header,
    the pre-visit card, the search results, the patient list and the registration form's photo box, which follows the
    gender as it is picked. Initials remain when the gender is not recorded or is `other`, and for staff.
13. *v1.16* — **Coverage**: a patient has at most one current `PatientCoverage`; none means cash. Recording a new one
    (Patients Update) ends the current one (`valid_to` = today) in the same transaction; earlier ones are kept and
    never deleted. `discount` needs `discount_pct`; `insurance` needs `insurance_company_id` (an active company of
    the organisation) and `card_expiry`; percentages are 0–100. A coverage whose `card_expiry` is past is *expired*
    (shown red everywhere it appears) and one expiring within 30 days is *expiring*. Coverage is read with Patients
    Read. Insurance companies are maintained with Insurance Companies Write and deactivated, never deleted.
    *v1.33 (feature 037, owner decision D3)*: identity data is kept **exactly as entered** — the Arabic name as on the
    national ID, the English name as on the passport; names are never translated or transliterated, and each screen
    shows the reader's language when filled, the other otherwise. A patient has an optional `national_id_type`
    (`national_id` / `iqama` / `passport` / `border_number`) beside `national_id`; both stay optional at registration,
    and the registration and edit forms carry them with the Arabic names. Recording an `insurance` coverage requires
    the patient's `national_id` and `national_id_type` (422 `coverage.id_required`); the coverage request may carry
    them, and they are saved on the patient in the same transaction (audited as a patient update).
14. *v1.16* — **Search**: the header search (`GET /patients/search`) and the full search (`POST /patients/search`)
    both match `q` against first, middle and last names in English and Arabic, `patient_number`, `national_id`,
    `email`, and every phone (`phone`, `phone_secondary`, `whatsapp_number`, compared in the canonical form of
    rule 3); a `q` that is a date (YYYY-MM-DD) matches `date_of_birth`. The full search adds the filters
    `nationality`, `gender`, `min_age`/`max_age`, `tags`, `city`, `referral_source`, `status`, `file_type`,
    `insurance_company_id` and `last_visit_from`/`last_visit_to`, combined with AND, paged (at most 100 per page).
    Results carry the card fields (photo, name, number, national ID, phone, age). *v1.21*: `q` also matches
    `previous_file_number` (exactly, ignoring case and surrounding spaces). *v1.42*: a `q` of two to four words (a full
    name — "Lina Saleh", "Saleh Lina", "لينا صالح") also matches when every word is in one of the name fields.
15. *v1.21* — **Importing patients** (Patients Import): a holder sends the rows of a CSV or Excel file (at most 10 000
    rows; the web application reads the file — UTF-8 CSV with or without a byte-order mark, or `.xlsx` — and refuses
    other encodings) with its header row and a target branch of the organisation. Columns are recognised by their
    English or Arabic heading from the import template (unknown columns are listed and ignored); a file without the
    *first name*, *last name* and *phone* columns is refused. Every row is checked with the registration rules of this
    section — names, phone (canonical form of rule 3 with the branch's country), and every optional field's format —
    except that a missing date of birth or gender does not refuse the row (rule 19); a value that is present but
    invalid (a date after the clinic's today — *v1.46*: its own calendar day, as the `date_of_birth` row —, an unknown
    gender, a malformed e-mail, an unknown nationality code) refuses it.
    Values are stored as plain text (never evaluated); dates are `YYYY-MM-DD` or `DD/MM/YYYY`; Arabic-Indic digits are
    accepted. Optional columns: middle names, Arabic names, date of birth, gender, national id, nationality, secondary
    and WhatsApp numbers, e-mail, address, city, blood type, emergency contact (name, phone, relation), preferred
    language, occupation, allergies / chronic conditions / medications / tags (separated by `;`), medical notes,
    previous file number and registration date (not after the clinic's today; the import date when missing). A holder may send at
    most 10 previews an hour (429 `errors.too_many_attempts`, as §6 rule 17).
16. *v1.21* — **Preview**: every row is placed in exactly one group — **ready** (with *incomplete* marked when the date
    of birth or gender is missing), **possible duplicate** (it matches an existing patient of the organisation, or an
    earlier row of the file, by canonical phone and the same first and last name (rule 3), by national id, or by first
    name, last name and date of birth — the match is shown) or **refused** (with one reason per row). The preview keeps
    the checked rows on the import for 24 hours; refused rows can be downloaded as CSV with a reason column (formula
    cells guarded as §14 rule 11). An import not applied within 24 hours is discarded automatically.
17. *v1.21* — **Apply**: creates the ready rows and the possible duplicates the holder ticked, as patients of the
    import's branch with new patient numbers (rule 1: unique in the organisation, consecutive within each chunk, never
    shared with a concurrent import, and no number lost to a chunk that fails and is retried), the
    previous file number kept, `import_id` set, and **no marketing consent** (§14). Duplicates are checked again at
    apply time against patients created since the preview. Creation runs in the background in chunks; the import
    reports `created`, `skipped` (unticked duplicates) and `refused` counts. Applying (ending applied or failed) and discarding remove the row data
    from the import (only counts remain).
18. *v1.21* — **Undo** (Patients Import, within 30 days of applying): removes the import's patients that nobody has
    touched since — no appointment, waitlist entry, encounter, chart, plan, document, invoice, payment, coverage,
    consent record, message or intake, and never edited — each removal audited with the full record; the others are
    kept and listed with the reason. An import can be undone once.
19. *v1.21* — **Incomplete patients**: a patient without a date of birth or gender is shown as *Incomplete* (profile
    header, patient list, patient picker, booking and the appointment dialog) with *Complete details*, which opens the
    edit form at the missing fields. Editing such a patient never requires the missing fields; once both are set the
    mark disappears. Their age is *unknown*: it is shown as *Unknown* (never guessed), they match no age or
    birth-month condition (§14), and the minor's emergency-contact rule does not apply until a date of birth is set.

#### InsuranceCompany (*v1.16*)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| name               | String    | Required, max 150, unique per organisation | English name   |
| name_ar            | String    | Optional, max 150    | Arabic name                        |
| is_active          | Boolean   | Default true         | Deactivated, never deleted         |
| created_at / updated_at | Timestamp | Auto          |                                    |

#### PatientCoverage (*v1.16*)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| file_type          | Enum      | cash/discount/insurance | How the file is paid            |
| discount_pct       | Decimal(5,2) | 0–100; required for discount | Discount on the patient's bills |
| insurance_company_id | UUID    | FK → InsuranceCompany; required for insurance |            |
| insurance_class    | String    | Optional, max 50     | Class / category of the card       |
| policy_number      | String    | Optional, max 60     |                                    |
| policy_name        | String    | Optional, max 120    |                                    |
| member_number      | String    | Optional, max 60     | Card / member number               |
| card_expiry        | Date      | Required for insurance |                                  |
| copay_pct          | Decimal(5,2) | Optional, 0–100   | Patient share of services          |
| medication_copay_pct | Decimal(5,2) | Optional, 0–100 | Patient share of medication        |
| is_current         | Boolean   | Default true; at most one true per patient |                  |
| valid_from         | Date      | Required, default today |                                 |
| valid_to           | Date      | Set when replaced    |                                    |
| recorded_by        | UUID      | FK → User            |                                    |
| created_at / updated_at | Timestamp | Auto          |                                    |

#### PatientImport (*v1.21*)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| branch_id          | UUID      | FK → Branch          | Branch the patients are registered at |
| file_name          | String    | Required, max 255    | As uploaded                        |
| status             | Enum      | previewed/applying/applied/discarded/undone/failed | Rules 16–18 |
| total_rows         | Integer   |                      |                                    |
| ready_count / incomplete_count / duplicate_count / refused_count | Integer | | Preview counts (incomplete ⊂ ready) |
| created_count / skipped_count | Integer | Default 0  | After apply                        |
| removed_count / kept_count | Integer | Default 0     | After undo                         |
| ignored_columns    | Text[]    |                      | Headings not recognised            |
| rows               | JSON      | Cleared when applied, failed or discarded | Checked rows, groups, reasons, matches |
| created_by / applied_by / undone_by | UUID | FK → User |                               |
| applied_at / undone_at / expires_at | Timestamp |      | `expires_at` = created + 24 h while previewed |
| created_at / updated_at | Timestamp | Auto          |                                    |

### API Endpoints

```
GET    /api/v1/patient-imports                     # v1.21 — imports of the organisation, newest first (Patients Import)
POST   /api/v1/patient-imports                     # v1.21 — check rows and create a preview (rules 15–16)
GET    /api/v1/patient-imports/:id                 # v1.21 — summary, counts, status / progress
GET    /api/v1/patient-imports/:id/rows            # v1.21 — rows of one group, paged; format=csv for the refused rows
POST   /api/v1/patient-imports/:id/apply           # v1.21 — create the patients (ticked duplicates in the body) (rule 17)
POST   /api/v1/patient-imports/:id/discard         # v1.21 — discard a preview
POST   /api/v1/patient-imports/:id/undo            # v1.21 — remove untouched patients (rule 18)
GET    /api/v1/patients                            # List patients (search, filter, paginate)
GET    /api/v1/patients/tags                       # v1.76 — distinct tags for the patient search filter (Patients Read)
POST   /api/v1/patients                            # Register new patient
GET    /api/v1/patients/:id                         # Get full patient profile
PUT    /api/v1/patients/:id                         # Update patient info
DELETE /api/v1/patients/:id                         # Soft-delete patient

GET    /api/v1/patients/:id/timeline                # Get unified timeline (v1.16: types, before, limit — rule 11)
GET    /api/v1/patients/:id/summary                 # v1.16 — hub header + Overview (rule 8)
GET    /api/v1/patients/:id/teeth/:toothNumber/history   # v1.16 — per-tooth history (rule 10)
GET    /api/v1/patients/:id/appointments             # Patient's appointments
GET    /api/v1/patients/:id/encounters               # *v1.63.17* - no route of its own (DOC-02, §7 R21): a patient's visits are `GET /encounters?patient_id=:id`
GET    /api/v1/patients/:id/treatment-plans          # Patient's treatment plans
GET    /api/v1/patients/:id/invoices                 # *v1.63.17* - no route of its own (DOC-02, §7 R21): a patient's invoices are `GET /invoices?patient_id=:id`
GET    /api/v1/patients/:id/documents                # Patient's documents
GET    /api/v1/patients/:id/messages                 # Patient's communication history
GET    /api/v1/patients/:id/balance                  # Financial summary

POST   /api/v1/patients/search                      # Advanced search
GET    /api/v1/patients/duplicates                   # Check for duplicates
POST   /api/v1/patients/:id/photo                    # v1.16 — upload the photo (rule 12)
GET    /api/v1/patients/:id/photo                    # v1.16 — the photo (Patients Read)
GET    /api/v1/patients/:id/coverage                 # v1.16 — current coverage (rule 13)
PUT    /api/v1/patients/:id/coverage                 # v1.16 — record a new current coverage (Patients Update)
GET    /api/v1/patients/:id/coverages                # v1.16 — coverage history
GET    /api/v1/insurance-companies                   # v1.16 — list (include_inactive?)
POST   /api/v1/insurance-companies                   # v1.16 — add (Insurance Companies Write)
PUT    /api/v1/insurance-companies/:id               # v1.16 — edit, activate / deactivate
```

### Redis Caching Strategy

- Cache recently accessed patient profiles (TTL: 5 min).
- Cache patient search results for common queries (TTL: 2 min).
- Invalidate cache on any patient update.

---

### تعديل 065 — بحث المرضى (§7)

- يشمل البحث العام أجزاء الوسوم العربية والإنجليزية. فلتر الوسوم يطابق أحد الوسوم الكاملة المختارة ويقبل الفاصلتين العربية والإنجليزية.
- يقبل بحث الهاتف الأرقام العربية والإنجليزية والدولي والمحلي والجزئي من ستة أرقام. يشمل نتائج كل الفروع المسموح بقراءتها دون دمج المطابقات.
- يعرض فلتر الجنس «الكل» و«ذكر» و«أنثى». تظل قيم المرضى القديمة محفوظة وتظهر عند اختيار «الكل».

## 8. Module 4 — Appointment Management

### Entities

#### Appointment

| Field              | Type      | Constraints          | Description                         |
| ------------------ | --------- | -------------------- | ----------------------------------- |
| id                 | UUID      | PK                   |                                     |
| branch_id          | UUID      | FK → Branch          |                                     |
| patient_id         | UUID      | FK → Patient         |                                     |
| provider_id        | UUID      | FK → User (provider) | Assigned doctor                     |
| room_id            | UUID      | FK → Room (optional) | Assigned room/chair                 |
| service_id         | UUID      | FK → Service (opt.)  | Primary service for this visit      |
| appointment_number | String    | Unique, auto-gen     | Human-readable (e.g., "APT-00001") |
| date               | Date      | Required             | Appointment date                    |
| start_time         | Time      | Required             | Start time                          |
| end_time           | Time      | Required             | End time                            |
| duration           | Integer   | Computed             | Duration in minutes                 |
| type               | Enum      | new/follow_up/emergency/consultation | Appointment type  |
| status             | Enum      | See state machine    | Current status                      |
| priority           | Enum      | normal/urgent        | Priority level                      |
| chief_complaint    | Text      | Optional             | Reason for visit (brief)            |
| notes              | Text      | Optional             | Internal notes                      |
| check_in_time      | Timestamp | Optional             | When patient checked in             |
| check_out_time     | Timestamp | Optional             | When patient left                   |
| cancellation_reason| Text      | Optional             | If cancelled, why                   |
| cancelled_by       | UUID      | FK → User (opt.)     | Who cancelled                       |
| no_show_marked_by  | UUID      | FK → User (opt.)     | Who marked no-show                  |
| unpaid_admission_reason | Text | Optional            | *v1.35* — why the desk let the patient in without payment (rule 22) |
| source             | Enum      | walk_in/phone/online/referral | How was it booked        |
| rebooked_from      | UUID      | FK → Appointment (opt.) | *v1.16* — the past no-show or cancelled appointment this booking replaces (rule 17) |
| treatment_plan_id  | UUID      | FK → TreatmentPlan (opt.) | *v1.56* — the Accepted / In-progress plan of the same patient this booking is a session of (any doctor); changed only before the appointment arrives |
| visit_category     | Enum      | Optional new_consultation/follow_up/treatment_session/pending_classification | *v1.54* — fixed in the arrival's own write (§9 rule 23); NULL until the appointment arrived; cleared when a cancelled or no-show appointment is re-booked |
| *(v1.54)* follow_up_entitlements, follow_up_redemptions | tables | | on a new-consultation arrival the system records a `FollowUpEntitlement` with the clinic's window and allowance of that day (empty allowance = no limit) and the consultation fee of that day; each follow-up arrival that uses it records a `FollowUpRedemption` (slot 1, 2, … unique per entitlement and per appointment); the window of that anchor reads them, never today's settings; a later arrival that finds one ended marks it closed |
| early_from_date    | Date      | Optional             | *v1.44* — the date it was booked for when it was checked in on another day (rule 28) |
| created_by         | UUID      | FK → User            |                                     |
| created_at         | Timestamp | Auto                 |                                     |
| updated_at         | Timestamp | Auto                 |                                     |

#### Waitlist (Basic)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| provider_id        | UUID      | FK → User (optional) | Preferred provider                 |
| preferred_date     | Date      | Optional             |                                    |
| preferred_time     | Enum      | morning/afternoon/evening/any |                           |
| service_id         | UUID      | FK → Service (opt.)  |                                    |
| notes              | Text      | Optional             |                                    |
| status             | Enum      | waiting/contacted/booked/expired |                       |
| priority           | Integer   | Default: 0           | Queue priority                     |
| appointment_id     | UUID      | FK → Appointment (opt.) | *v1.7* — the appointment booked from this entry (rule 13) |
| created_at         | Timestamp | Auto                 |                                    |

### Appointment Status State Machine

```
                              ┌─────────────┐
                     ┌───────►│  Cancelled  │
                     │        └─────────────┘
                     │
┌───────────┐   ┌────┴──────┐   ┌─────────────┐   ┌─────────────┐
│ Scheduled ├──►│ Confirmed ├──►│  Checked-in ├──►│ In-progress │
└─────┬─────┘   └────┬──────┘   └──────┬──────┘   └──────┬──────┘
      │              │                 │                  │
      │              │                 │           ┌──────▼──────┐
      │              │                 │           │  Completed  │
      │              │                 │           └─────────────┘
      │              │                 │
      ▼              ▼                 ▼
┌─────────────┐ ┌───────────┐  ┌─────────────┐
│  Cancelled  │ │ Cancelled │  │   No-show   │
└─────────────┘ └───────────┘  └─────────────┘
```

> *v1.5 (feature 013)*: a patient who arrives for a **Scheduled** (unconfirmed) appointment is checked in directly —
> Scheduled → Checked-in, with the same side effects and date rules as Confirmed → Checked-in. Walk-ups and
> unconfirmed bookings are the common case at the front desk.

> *v1.35 (feature 039)*: **Awaiting payment** sits between the arrival and the waiting room (rule 22). A check-in of a
> Scheduled or Confirmed appointment whose consultation is due goes there instead of Checked-in; the patient moves on to
> Checked-in when the check-in invoice is paid per the clinic's rule, or when the desk lets them in without payment:
>
> ```
> Scheduled ─┐                         ┌──► Checked-in ──► In-progress ──► Completed
>            ├──► Awaiting payment ────┤
> Confirmed ─┘   (paid, or let in      └──► Cancelled / No-show
>                 with a reason)
> ```
>
> Scheduled / Confirmed → Checked-in stays valid: it is the check-in when nothing is due.

**Valid Transitions:**

| From        | To                                        |
| ----------- | ----------------------------------------- |
| Scheduled   | Confirmed, Checked-in (*v1.5*), Awaiting payment (*v1.35*), Cancelled, No-show |
| Confirmed   | Checked-in, Awaiting payment (*v1.35*), Cancelled, No-show |
| Awaiting payment (*v1.35*) | Checked-in (paid per rule 22, or let in with a reason), Cancelled, No-show |
| Checked-in  | In-progress, No-show (rare)               |
| In-progress | Completed; Checked-in (*v1.16*, only when its encounter is cancelled — rule 15) |
| Completed   | — (terminal state)                        |
| Cancelled   | Scheduled (re-book)                       |
| No-show     | Scheduled (re-book; *v1.44*: *Undo no-show* keeps its date and time — rule 29) |

### Business Rules

1. Appointments cannot be booked:
   - Outside branch working hours.
   - On holidays.
   - Outside provider's schedule.
   - When the provider already has an appointment at that time.
   - When the room is already occupied at that time (if room assigned).
2. Default appointment duration comes from the Service's `duration` field, or provider's `slot_duration`.
3. Double-booking the same provider is blocked by default (can be overridden by Admin).
4. When an appointment is moved to "Checked-in", `check_in_time` is auto-set. *v1.35*: a move to "Awaiting payment" sets
   it (the arrival); the move on from "Awaiting payment" to "Checked-in" keeps it.
5. When status becomes "Completed", `check_out_time` is auto-set.
6. Cancellation requires a `cancellation_reason`.
7. No-show appointments should trigger a log entry and optionally increment a patient's no-show counter.
8. Rescheduling = cancel old + create new (linked via `rescheduled_from` reference).
9. Waitlist entries are auto-expired after their `preferred_date` passes.
10. *v1.7* — **next available**: the first free slot of a provider for a duration (resolved as for slots — rule 2),
    searched day by day from a start date (never before today; today only from the current time) up to **60 days**
    ahead, with the same rules as slots (branch hours and breaks, holidays, provider schedule, existing bookings).
    None within the horizon is an empty answer, not an error.
11. *v1.7* — **reschedule** (rule 8) is one transaction: the new appointment is created and the old one cancelled
    together, or neither. The appointment being moved never conflicts with itself (it is excluded from the provider
    and room conflict checks of the new time). `rescheduled_from` is set only by the reschedule action; a booking
    request cannot set it. The new appointment may change date, time, provider and room; everything else is copied.
12. *v1.7* — **calendar availability**: the calendar data carries, for every day shown, the holiday (if any), the
    branch's open time (working hours minus breaks) and each shown provider's available time (branch open time
    intersected with the provider's schedule; the branch open time when the provider has no schedule). The day view
    grouped by provider shows every active provider available that day (plus any provider with appointments that
    day); grouped by room, every active room. Clients shade what is not available and past.
13. *v1.7* — **booking from a waitlist entry**: a booking may name a `waitlist_id`. The entry must belong to the same
    branch and patient and be `waiting` or `contacted`, and the caller must also be allowed to update it (as for
    `PUT /waitlist/:id`). The appointment is created and the entry set to `booked` with `appointment_id` in the same
    transaction; any refusal leaves both unchanged. The entry change is audited on its own.
14. *v1.16* — **Visit link**: an appointment read carries its encounter (`encounter`: id, number, status) when one
    exists and the caller may read encounters; the encounter read already carries its appointment.
15. *v1.16* — **Cancelled visit**: when an encounter is cancelled and its appointment is In-progress, the appointment
    returns to Checked-in in the same transaction (`check_in_time` kept). The change is audited as an appointment
    update whose description names the encounter. A Completed appointment is never changed by this rule.
16. *v1.16* — **Open visit**: `POST /appointments/:id/complete` is refused (409, with the encounter's id) while the
    appointment's encounter is In-progress; completing the encounter completes the appointment (§9 rule 4). An
    *v1.61.2* (audit CLN-13, decision D9) — an In-progress appointment **without** an encounter is no longer completable by staff (409
    `appointment.complete_needs_visit`: a closed appointment has a record - the doctor opens a visit and closes it). An Owner or Admin may
    complete it with `{ reason }` (3-300 characters): the reason and the user are kept on the appointment
    (`completed_without_visit_reason` / `_by`), the change is audited, and the appointment is listed in *Visits to invoice* under
    *Closed without a visit* (`GET /billing/visits-to-invoice?state=no_visit`).
17. *v1.16* — **Rebooking a past appointment**: a booking may name `rebooked_from` — a No-show or Cancelled appointment
    of the same patient and branch. It is an ordinary booking (all of rule 1 applies) that records the link; the old
    appointment is unchanged. Re-booking a future Cancelled or No-show appointment at its own time
    (→ Scheduled) works as before.
18. *v1.16* — **Today board**: `GET /appointments/today` returns, for a date (default today) and branch, the
    appointments readable by the caller (own scope applies) with patient (name, number, alert flags), provider,
    room, status, `check_in_time`, the encounter's status and start time, and whether an intake exists (feature 020).
    The board groups them *Not arrived* (Scheduled, Confirmed), *At the desk — awaiting payment* (*v1.35*, Awaiting
    payment — rule 22), *Waiting* (Checked-in), *In chair* (In-progress), *Done* (Completed) and *No-show / Cancelled*. It is the waiting list of the **clinic dashboard** (*v1.46*: named «قائمة الانتظار» in Arabic and
    *Waiting room* in English; the appointment waitlist of this section is «قائمة انتظار الحجز» / *Waitlist* on every
    screen and server message, so the two never share a name), the home page
    of every user with Appointments Read; others keep the dashboard (§15). It refreshes at least once a minute and
    on demand (its title is a refresh button). Each card also carries the visit category (§9 rule 23 — the fixed
    category once the encounter started, else the rule's answer for that day), the follow-ups since the last new
    consultation, and a coverage summary (file type, company, expired / expiring). *v1.49*: for a doctor (a provider whose
    Appointments Read is their own, §20 (a)) the *Done* group is folded behind *Show closed visits (n)*, as *No-show /
    Cancelled* is; other users (reception, the Owner, the Admin) see it open.
    *v1.76*: the waiting-room drawer offers the same table/card preference as the dashboard and keeps its filters
    and patient actions available in either view.
19. *v1.16* — **Clinic dashboard**: the top row shows the user's card (photo, name, role; for providers also
    `employee_number`, default room and specialty), today's statistics (`GET /appointments/today/stats`: booked,
    awaiting payment (*v1.35*), waiting, in chair, done, no-show, new consultations, follow-ups — own appointments for own-scope readers, the
    branch otherwise) and the patient search (§7 rule 14); the waiting list is below. Selecting a card or a search
    result opens a **pre-visit panel** — patient card (photo, name, number, nationality, national ID, gender, age,
    date of birth, phone; the debt once §12 exists), visit-and-file box (appointment type, visit category, coverage
    of §7 rule 13, follow-ups since the last consultation, last follow-up date) and the treating provider's card —
    without starting anything.
20. *v1.16* — **Booking type**: the booking form pre-fills `type` from §9 rule 23 for the chosen patient, provider
    and date (follow_up or new) unless the user chose a type.
21. *v1.33 (feature 037, owner decisions D4–D5)* — **Front desk**: the consultation can be paid at reception before the
    doctor sees the patient (§12 rule 28).
    - **Check in and pay**: a Scheduled or Confirmed card of today offers *Check in* and, to holders of Invoices Create
      and Payments Create when the visit's consultation fee (§12 rule 14) is above 0, *Check in and pay* — the
      check-in, the check-in invoice and the payment dialog (review, issue, pay) in one flow; closing the dialog
      leaves the patient checked in with a draft check-in invoice that the card offers to *Take payment* for.
      *v1.73.1*: a zero-fee follow-up offers *Check in and invoice* to the same holders. It opens the same review
      with a zero balance and *Issue invoice* (§12 rule 28).
    - **Walk-in**: the walk-in check-in (next free slot of the chosen provider today, booked and checked in) shows
      the fee for the visit category and offers *Take the consultation fee now* (on by default for the same holders).
      *v1.73.1*: a zero-fee follow-up offers *Prepare the invoice now*, also on by default.
      It is reachable from the patient page, from a *Walk-in* button in the waiting-room header of the clinic
      dashboard (patient search, then the dialog), and from registration (*Register and check in* beside *Register
      and book*).
    - **Payment chip**: a card whose appointment has a live check-in invoice shows its state — *Paid*, *Part paid*,
      *To pay* (issued, nothing paid) or *Draft* — to every Invoices Read holder, doctors included (status only,
      §20 (b)). *v1.50*: an In-progress card whose **visit** has a live invoice sent from the visit (§12 rule 38) shows
      *Bill sent* with that invoice's state (*Draft*, *To pay*, *Part paid*, *Paid*), *Open invoice* (Invoices Read) and,
      to Invoices Create + Payments Create holders, *Take payment* / *Record payment* (a draft is reviewed and issued in
      the payment dialog). The card field `invoice` is the invoice the visit shows (§12 rule 27 — the draft first), else
      the check-in invoice, with `source` `visit` or `check_in`. The appointment stays In-progress until *Close visit*
      (§9 rule 28); the waiting-room table (rule 27) offers the same actions.
    - **Returning the next day** (D5): a patient who paid yesterday and comes back is found with the waiting room's
      day picker and booked today as a `follow_up` visit; its fee is the follow-up fee (rule 14 — 0 by default), so
      nothing is charged twice. No appointment is moved between days.
22. *v1.35 (feature 039, owner decisions 2026-10-23)* — **Payment before the waiting room**: a clinic that requires it
    (`Organization.checkin_payment_required`, on by default, §12 *v1.35*) collects the consultation before the patient
    waits for the doctor.
    - **Check-in**: `POST /appointments/:id/check-in` of a Scheduled or Confirmed appointment moves it to **Awaiting
      payment** (`check_in_time` = the arrival) when the setting is on, the appointment is dated today (organisation
      calendar), the consultation fee of its visit category (§12 rule 14 — the provider's fee, else the clinic default;
      the fee §12 rule 28 charges) is above 0 and its live check-in invoice does not satisfy the clinic's rule (§12 rule
      33); otherwise to Checked-in as before. The answer is the appointment (its `status` says which). *v1.47*: when the
      fee of the visit category is **not set** (§5 SR2) and the clinic collects first (or the arrival is early, rule 28),
      the check-in is refused with `setup_required` (§5 SR4) and nothing changes. A user without
      Invoices Create checks patients in the same way; the payment then waits for a colleague, or the let-in below.
      Checking in an Awaiting-payment appointment again admits it only when no payment is due any more (the setting
      switched off, or the invoice paid); while one is due it is refused with 409 `appointment.payment_required`.
    - **Admission after payment**: when a payment is recorded on, or a zero patient share is issued on, the check-in
      invoice of an Awaiting-payment appointment and the rule is then satisfied, the appointment moves to Checked-in
      (`check_in_time` kept), recorded as an appointment update whose description names the invoice. The payment never
      fails because of this move (a concurrent let-in has already moved it). Cancelling the check-in invoice leaves the
      appointment Awaiting payment.
    - **Let in without payment**: `POST /appointments/:id/admit-unpaid` `{ reason }` (Appointments Update, own scope for
      doctors as for every appointment update) moves an Awaiting-payment appointment to Checked-in and stores the reason
      (3–300 characters, required — 400 otherwise) in `unpaid_admission_reason`; any other status → 409
      `errors.invalid_transition`. Audited as an appointment update (status and reason).
    - **Awaiting payment** keeps the slot (rule 1 conflicts), never opens a visit (§9 — only Checked-in and In-progress
      appointments do), takes the desk's intake (§9 *v1.15*) and its check-in invoice (§12 rule 28), and may be cancelled or
      marked No-show. Reminders, segments and campaigns keep looking at Scheduled and Confirmed only.
    - **Front desk**: the Today card of an Awaiting-payment appointment shows the time since arrival, the check-in invoice's
      chip, *Take payment* (Invoices Create and Payments Create — prepares the check-in invoice when there is none and
      opens the payment dialog), *Let in without payment* (a reason, then *Let in*) and *No-show*; the appointment dialog
      offers the same two actions. *Check in and pay* and the walk-in check-in end in the payment dialog; while payment is
      due the walk-in's *Take the consultation fee now* is ticked and cannot be cleared (the visit-category answer carries
      `checkin_payment_required`). A doctor sees the card and its chip, without *Start visit* (*v1.49*: *Open visit*).
23. *v1.37 (owner decision 2026-10-23)* — **Walk-in check-in is never refused by the clock**: the patient is at the desk,
    so `POST /appointments/walk-in` (`patient_id`, `provider_id`, optional `chief_complaint` and `type`, default *new*;
    Appointments Update with its scope and Appointments Create) books the clinic's current minute (organisation time zone)
    for the provider's slot length at the branch (else 30), source *walk-in*, and checks the patient in at once — rule 22
    still decides Checked-in or Awaiting payment (*v1.47*: a fee not set while the clinic collects first →
    `setup_required` before the appointment is made, §5 SR5). None of rule 1's booking checks apply: no working hours, holiday, day off
    or free slot is needed, also after the clinic's or the doctor's working time; a booking already in that time answers
    only the warning `appointment.walk_in_overlap`. A doctor with *own* scope checks in walk-ins for themselves only (another
    provider → 400 on `provider_id`). Audited as an appointment create and update `appointment.walk_in_checkin:<number>`.
    The walk-in dialogs (patient file, waiting room, *Register and check in*) use it; the old free-slot search is gone.
    A doctor's **walk-in visit** (`POST /encounters` without an appointment, §9 rule 1) skips the desk, so while rule 22 makes
    the consultation due first (the setting on and today's fee of this patient with this provider above 0) it is refused
    with 409 `encounter.walk_in_payment_required`; the patient file then offers the doctor *Walk-in check-in* (themselves
    chosen) instead of *Walk-in visit*, and the doctor starts the visit from the board once it is paid or let in. *v1.47*:
    while the clinic collects first, a fee **not set** is refused with `setup_required` (it was let through as 0).

### Waiting-Room Amendment (*v1.40*, feature 041)

Owner request (queued by Codex 2026-10-24, `docs/agents/claude-queue.md`) and owner decisions of 2026-10-24: a ticket per
branch and day, the call mode chosen by the Owner, the table by default with the cards optional, the fee taker shown to
payment readers only.

24. **Ticket number.** An appointment gets `ticket_number` when it **arrives** — the first time it gets its arrival time
    (`check_in_time`): a move to Awaiting payment or Checked-in (desk check-in, *Check in and pay*, walk-in check-in, rule
    23), or straight into the chair with a doctor's walk-in visit (§9 rule 1): the next number of its **branch's day**
    (the appointment's date, organisation time zone), 1 for the first arrival of each day. It never changes for that
    appointment — undoing a check-in keeps it and a new check-in reuses it — is never given twice (unique per branch and
    date), and is independent of the appointment number and the file number. Appointments that arrived before v1.40 have
    none (shown as —).
25. **Who checked in, who took the fee.** The arrival records `checked_in_by` (the user who checked the patient in, or
    made the walk-in check-in; kept when a check-in is undone and redone by the same appointment's first arrival). The
    Today board (rule 18) adds `ticket_number`, `checked_in_by` (id, name, employee number) and, to users with **Payments
    Read** only, `fee_payments`: each payment of the appointment's check-in invoice (rule 21 — amount, kind payment or
    refund, method, date and time, recorded by: id, name, employee number). *Recorded by* is the account that recorded the
    payment (`payments.received_by`); the board never infers it from the booking, the doctor or the check-in. Users
    without Payments Read see only the payment state (rule 21's chip). *v1.48*: any Payments Read scope, including (a),
    receives `fee_payments` — it is one appointment's payments (the patient file), not a work list (§12 rule 37).
26. **Calling a patient.** `POST /appointments/:id/call` (Appointments Update with its scope — a doctor calls their own
    patients) marks today's **Checked-in** or **In-progress** appointment called: `called_at` (now), `called_by`, `call_count` + 1.
    Recall is allowed throughout an open visit, including after the patient steps out and another visit starts. It never
    changes appointment or visit state or the payment rule. Other statuses answer 409 `appointment.not_callable`; other dates
    answer 409 `appointment.call_other_day` using the clinic day. Audited as an appointment update. The board shows *Called hh:mm* (and ×n after the first).
    The branch's **call mode** (`branches.call_mode`, Branch settings, Owner and Admin, default `table`) fits the clinic's
    size: `table` — the mark only (a doctor working alone); `sound` — also a short chime on every open waiting room of the
    branch when someone else calls; `display` — the chime and a **waiting-hall screen**: `/waiting-display` (*v1.42*: opened
    with a hall-screen link, never a staff session — below; full screen, both languages) shows the latest call large and the five before it — ticket number,
    doctor and room, **never patient names** — fed by `GET /appointments/calls?branch_id&date` (Appointments Read, the
    branch's calls of the day, newest first, at most 20), polled every 5 seconds, with the chime after the operator presses
    *Start* (browsers allow sound only after a click). Without `display`, the screen says it is off for the branch.
    *v1.42* (audit 2026-10-25 TEN-01) — **hall-screen links**: the TV held a staff session that could open every patient's
    file. A screen is now a `WaitingDisplay` of the branch (`waiting_displays`: name, sha-256 of its secret, created by, last
    seen, removed), at most five live per branch, managed in Branch settings → *Hall screens* by Branches Write (Owner,
    Admin): `GET` / `POST /branches/:branchId/displays`, `DELETE /branches/:branchId/displays/:displayId` (audited as
    `waiting_display`, never with the key). Creating one answers its key `<organization_id>.<id>.<secret>` and link
    `<clinic address>/waiting-display#key=…` **once**. The calls feed accepts `Authorization: Display <key>` for the key's
    branch and the clinic's today only (the query cannot widen it, no caller is named, no calls unless the mode is
    `display`); the key opens no other route (401), never refreshes, and stops at once when the screen is removed, the
    branch is inactive or the clinic is cancelled or deleted. The page keeps the key in its browser and drops it from the
    address bar.
27. **The waiting room as a table.** The clinic dashboard's waiting room (rule 18) shows the day's **arrived** patients
    (Awaiting payment, Waiting, In chair, Done) as one table ordered by ticket, with the filters in rule 32:
    *Ticket*; *Actions* — icon buttons with a visible label on hover and focus and an accessible name, shown by permission
    and state: *Call* (rule 26), *Open visit* (*v1.49*: one action — starts the visit of a Checked-in appointment or
    resumes its open one (providers, §9 rule 8), opens an In-progress visit, opens a completed visit read-only (Encounters
    Read with its scope); never while Awaiting payment (rule 22) or on a cancelled visit), *Close visit* (*v1.49*: an
    In-progress visit, providers with Encounters Update and its scope — §9 rule 8 —, after a confirmation; the §9
    completion, refused for an empty visit), *Take payment* (a check-in invoice, or — *v1.50* — an In-progress visit's
    sent bill (rule 21), still to pay, rule 22), *Print receipts*, *Invoices*, *Print prescription*, *Patient file*, and
    *More* (record intake, let in without payment, and the card's other actions). The six visit actions appear directly
    on eligible rows. *Print receipts* loads collections on paid check-in and encounter invoices under Invoices Read
    and Payments Read, prints the original collection ticket as a copy, and offers a choice for multiple printable collections.
    The payment ticket's existing scope applies in full (§12 rule 46, §20). *v1.73.2*: a settled zero-fee follow-up check-in
    invoice offers its visit ticket beside any real payment receipts. If it is the sole printable ticket, print it directly.
    *Invoices* uses Invoices Read; *Print prescription*
    uses Prescriptions Print and its scope (§28 RX16).
    *File number*; *Patient* (name in the interface language, alert icons); *Doctor / room*; *Visit* (new consultation,
    follow-up, emergency — §9 rule 23); *Visit date and time* (scheduled time before opening, start time afterward);
    *Waiting* (minutes since arrival, or in
    chair since the visit started); *Status* (with *Called hh:mm*); *Payment* (Paid / Part paid / To pay / Draft / —; *v1.50*: of the check-in invoice, or
    *Bill sent* with the state of an In-progress visit's sent bill, rule 21);
    *Checked in by* (name and employee number); *Fee taken by* (Payments Read only — the recorder of the payment, *+n* with
    the details of every payment when there are several). *Not arrived* and *No-show / Cancelled* stay below as today's
    card lists (they have no ticket). A *Table / Cards* switch keeps the cards view; each user's choice is the preference
    `waiting_view` (`table` default, `cards`; §6 rule 9). On a narrow screen the first columns stay and the table scrolls
    sideways. Past days are read-only (no actions) — *v1.52* (clinic feedback 2026-10-30): except that a past day's visits keep,
    on the table and the cards alike, *Open visit* of a visit that exists (In progress, or completed read-only), *Close visit*
    of a visit still In progress (same rule and confirmation as today), *Patient file* and the look-ups the cards already
    offer (*Open invoice*, *Receipt*, *Print prescription*); nothing on a past day checks in, calls, starts a visit, takes a
    payment, records an intake, marks a no-show or books. Arabic and English, numbers in the interface's digits.

Also in v1.40: §5 Branch `call_mode` (`table` | `sound` | `display`, default `table`); §8 Appointment `ticket_number`
(int, unique with branch and date), `checked_in_by`, `called_at`, `called_by`, `call_count` (default 0); §6 rule 9
`waiting_view`; §19 unique index `(branch_id, date, ticket_number)` and the board's index; §20 — *Call* is Appointments Update
(scope applies), the calls feed Appointments Read (*v1.42*: or a hall-screen link), hall-screen links Branches Write,
`fee_payments` Payments Read.

### Reception Decisions Amendment (*v1.44*, feature 046)

Production readiness audit 2026-10-25 (Wave 2: CLN-03 / W-05, CLN-14) and the owner's decisions of 2026-10-27.

28. **Check-in on another day.** A check-in (`POST /appointments/:id/check-in`) of an appointment whose date is not the
    organisation's today answers 409 `appointment.not_today` (the booked date named) unless the request says
    `{ early: true }` — the desk has warned that the visit moves to today and must be paid first. Then, in the arrival's
    own update, the appointment **moves to today**: `date` today, `start_time` the current minute (capped like a walk-in,
    rule 23), `end_time` from its duration, room cleared, `early_from_date` the date it was booked for; its old slot is
    free again. No booking check of rule 1 applies (the patient is at the desk); an overlap with the provider's other
    bookings today answers only the warning `appointment.early_overlap`. The provider is told of the move (§13 rule 23
    (a)). Payment is **mandatory** for it: rule 22 applies whatever the clinic's *payment before the waiting room* setting
    — with today's fee of the patient with that provider above 0 it goes to Awaiting payment — and *Let in without
    payment* is refused (409 `appointment.early_payment_required`); the visit can be started only once it is paid (§9
    rule 2). With nothing to pay it is checked in directly. Its ticket is today's (rule 31). A patient left in Awaiting
    payment on an earlier day is the same case: checked in again only once confirmed, they move to today (still at the
    desk, today's ticket); *Let in without payment* is for today's appointments only (409 `appointment.not_today`).
    The demo-data command-line tools keep their made-up history on its own day.
29. **No-show before its time, and undoing one.** Marking No-show (`POST /:id/no-show`) before the appointment's start
    (organisation time) answers 409 `appointment.no_show_early` (date and time named) unless the request says `{ early:
    true }` — the desk has confirmed a warning. A no-show can be undone: `POST /appointments/:id/undo-no-show`
    (Appointments Update with its scope) moves No-show → Scheduled keeping its date and time (no booking check — it only
    reverses a mark), clears who marked it, and lowers the patient's `no_show_count` by one (never below 0) in the same
    transaction; the re-book of rule 17 (`PUT` to Scheduled) lowers it too. Like that re-book it clears the arrival the
    appointment had (its time, a let-in reason; the ticket stays — rule 24). A no-show already replaced by a booking
    (rule 17) is not undone (409 `appointment.undo_rebooked`); a booking that took its time meanwhile is only the
    warning `appointment.undo_overlap`. Audited as an appointment update. The count's flag (§21 Appointment 4)
    therefore follows real no-shows only.
30. **A doctor's day moved in one go.** When a provider cannot work (§21 Appointment 5),
    `POST /appointments/bulk-reschedule` (Appointments Update with full scope; Messages Send too when the patients are
    told) takes `provider_id`, `date`, `appointment_ids` (1–100 of that provider and day, Scheduled or Confirmed — others
    are skipped as `not_selectable`), `action` `move` (with `target_provider_id` and / or `target_date`, at least one
    different; each appointment keeps its start time and duration) or `cancel` (with `reason`, 3–300), `notify`, and for a
    cancel notice `message` (1–1000), and `preview`. Each appointment is checked, in the order of its time, as a booking of
    its new slot (rule 1: past time, holiday, working hours, day off, clash — counting the appointments this run already
    moved) and is never forced; *preview* writes nothing and answers what would happen. Applying moves each one **in
    place** (same appointment, rule 31 for its ticket) or cancels it with the reason, each in its own transaction — one
    refusal never stops the others — and answers per appointment `moved` / `cancelled` / `skipped` (with the refusal key)
    and the totals. Each is audited as the single action would be. The original and the target provider get one notice
    each for the run (not one per appointment). With `notify`, each patient gets one message on the clinic's first channel
    that is available, allowed by their consent and has their contact (WhatsApp, then SMS, then e-mail): the clinic's
    default *appointment confirmation* template in their language for a moved appointment (its new day, time and
    doctor), the *general* template with the given text for a cancelled one; a patient who cannot be reached is counted,
    the move or cancel stands — a message that fails never undoes the run (the doctors' notices go first). Each
    refusal is answered with its key and its words in the reader's language. The day view offers *Reschedule day* in
    each doctor's column to users allowed to do it; its results stay on the rows after the calendar reloads.
31. **A date move clears the ticket** (amends rule 24): moving an appointment to another day — an update, an early
    check-in (rule 28) or a bulk move (rule 30) — clears its `ticket_number` (and an early arrival's `early_from_date`,
    also cleared by a re-book); its next arrival gets the new day's number, and an appointment that already arrived is
    numbered on its new day at once. A number is still never given twice for a branch and day.

### Doctor Queue and Second Arrival Amendment (*v1.66*, feature 067)

Owner request and decisions of 2026-11-23: the doctor needs a quick, simple way through the day's visits, and a patient
checked in by one receptionist must not silently get a second check-in from the next shift.

32. **The waiting room uses the same views for every role** (amends rule 27). Table is the default, with the same
    Table / Cards switch and three filters for every role: *Waiting* (default; Awaiting payment, Checked-in and In progress),
    *Closed visits* (Completed) and *All* (all arrivals). Each filter shows its arrival count. The non-arrival groups remain
    accessible below. The dashboard and waiting drawer open on the clinic day, as supplied by the Today board response.
    The table omits the opener and arrival date columns. The existing appointment scopes, branch
    access, fee visibility and action grants determine what each user can see and do. In the table, both open rows
    show the duplicate arrival warning when the same patient is checked in twice (rule 33). The filter count uses
    the same text colour as its label.
33. **A second arrival is confirmed first.** A check-in that is an arrival (`POST /appointments/:id/check-in`, rule 4) or a
    walk-in check-in (`POST /appointments/walk-in`, rule 23) of a patient who already has an **open arrival** the same
    clinic day in the same branch — an appointment Awaiting payment, Checked-in or In progress, with any doctor — answers
    409 `appointment.patient_already_arrived`. The answer lists those arrivals: ticket, doctor, status, arrival time and
    *Checked in by* (rule 25). Nothing is written. The desk shows it and offers *Keep the existing check-in* (the default,
    which closes the dialog) or *Check in again*, which repeats the request with `confirm_second_arrival: true`. The
    check-in then goes ahead and its answer carries the warning `appointment.second_arrival`. An earlier arrival that is
    Done, a No-show or Cancelled does not count. This is a warning, not a refusal (owner, 2026-11-23): the patient may
    see a second doctor. The demo data's made-up history (`keepDay`) is not checked.

### Calendar Views

- **Daily View**: All appointments for a specific date, grouped by provider or room.
- **Weekly View**: 7-day view per provider.
- **Provider View**: One provider's full schedule.
- **Room View**: One room's booking schedule.
- *v1.7*: unavailable time (rule 12) is shaded and cannot be booked by clicking; a scheduled or confirmed
  appointment can be **dragged** to an available cell (another time, provider, room or — in the weekly view — day)
  and, after a confirmation, is rescheduled (rule 11) — by users allowed to update it (a doctor limited to their own
  appointments within their own column). The booking dialog offers *Next available* (rule 10) and, to users who may
  create patients, registration of a new patient in place (§7 rules apply unchanged).

### API Endpoints

```
GET    /api/v1/appointments                        # List (filterable by date, provider, status)
POST   /api/v1/appointments                        # Book appointment (v1.7: optional waitlist_id — rule 13; v1.16: optional rebooked_from — rule 17)
GET    /api/v1/appointments/:id                     # Get appointment details
PUT    /api/v1/appointments/:id                     # Update appointment
DELETE /api/v1/appointments/:id                     # Cancel appointment

POST   /api/v1/appointments/:id/check-in            # Check in patient (v1.35: → Awaiting payment while the consultation is due — rule 22; v1.44: { early } on another day — rule 28)
POST   /api/v1/appointments/:id/admit-unpaid        # v1.35 — let an Awaiting-payment patient in without payment, { reason } (rule 22)
POST   /api/v1/appointments/:id/start               # Start encounter
POST   /api/v1/appointments/:id/complete             # Complete appointment
POST   /api/v1/appointments/:id/no-show              # Mark as no-show (v1.44: { early } before its time — rule 29)
POST   /api/v1/appointments/:id/undo-no-show         # v1.44 — No-show → Scheduled, the count lowered (rule 29)
POST   /api/v1/appointments/bulk-reschedule          # v1.44 — move or cancel a doctor's day, preview first (rule 30)
POST   /api/v1/appointments/:id/reschedule           # Reschedule

GET    /api/v1/appointments/calendar                 # Calendar view data (v1.7: + availability — rule 12)
GET    /api/v1/appointments/slots                    # Available slots for a provider+date
GET    /api/v1/appointments/next-available           # v1.7 — first free slot of a provider from a date (rule 10)
GET    /api/v1/appointments/today                    # v1.16 — Today board (rule 18)
GET    /api/v1/appointments/today/stats              # v1.16 — dashboard statistics (rule 19)
GET    /api/v1/appointments/visit-category           # v1.16 — ?patient_id&provider_id&date → category, follow-ups count (rule 20)

POST   /api/v1/waitlist                             # Add to waitlist
GET    /api/v1/waitlist                              # List waitlist
PUT    /api/v1/waitlist/:id                          # Update waitlist entry
DELETE /api/v1/waitlist/:id                          # Remove from waitlist
```

### Redis Caching Strategy

- Cache today's appointment list per branch (TTL: 1 min, invalidate on change).
- Cache provider available slots (TTL: 1 min).
- Cache appointment counts for dashboard (TTL: 5 min).

---

## 9. Module 5 — Visit / Encounter Management

### Entities

#### Encounter

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| appointment_id     | UUID      | FK → Appointment (opt.) | Linked appointment              |
| patient_id         | UUID      | FK → Patient         |                                    |
| provider_id        | UUID      | FK → User (provider) |                                    |
| encounter_number   | String    | Unique, auto-gen     | e.g., "ENC-00001"                  |
| encounter_date     | Date      | Required             |                                    |
| start_time         | Timestamp | Auto                 |                                    |
| end_time           | Timestamp | Optional             |                                    |
| chief_complaint    | Text      | Optional             | Primary reason for visit           |
| clinical_notes     | Text      | Optional             | Free-text clinical notes           |
| examination_notes  | Text      | Optional             | Physical examination findings      |
| follow_up_needed   | Boolean   | Default: false       |                                    |
| follow_up_date     | Date      | Optional             | Suggested follow-up date           |
| follow_up_notes    | Text      | Optional             |                                    |
| visit_category     | Enum      | new_consultation/follow_up/treatment_session/pending_classification | *v1.16* — fixed when the encounter is created (rule 23); *v1.56*: `treatment_session` for a session of an open treatment plan; `pending_classification` until the doctor classifies the visit (owner review 2026-10-31) |
| treatment_plan_id  | UUID      | FK → TreatmentPlan (opt.) | *v1.56* — the open plan this visit is a session of: copied from its appointment, set by its first procedure of a plan, or linked by hand (`PUT /encounters/:id/treatment-plan`, In-progress visit; an unlink is refused while the visit has procedures of that plan) |
| case_closed        | Boolean   | Default false        | *v1.16* — *Treatment finished* (rule 24) |
| case_closed_at / case_closed_by | Timestamp / UUID | Optional | *v1.16*                  |
| reopened_at / reopened_by | Timestamp / UUID | Optional | *v1.44* — the latest reopen of a completed visit (rule 25) |
| no_charge_reason   | Enum      | free_follow_up/covered_by_plan/waived (opt.) | *v1.17* (2026-10-08) — why a completed visit has no invoice (§12 rule 27); written by billing, never by the encounter module |
| no_charge_note     | Text      | Optional, max 500; required with `waived` | *v1.17* — the waiver's reason |
| no_charge_by / no_charge_at | UUID / Timestamp | Optional | *v1.17* — who set the reason (the completing provider for a system reason) and when |
| status             | Enum      | in_progress/completed/cancelled |                         |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### Diagnosis

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| encounter_id       | UUID      | FK → Encounter       |                                    |
| patient_id         | UUID      | FK → Patient         | Denormalized for easier querying   |
| kind               | Enum      | diagnosis/symptom/sign/chronic_condition, default diagnosis | *v1.10* — the finding's kind |
| catalog_item_id    | UUID      | FK → ClinicalCatalogItem (opt.) | *v1.10* — the catalogue entry it was picked from |
| code               | String    | Optional, max 32     | ICD-10-CM or clinic code (snapshot from the catalogue, or typed) |
| name               | String    | Required             | Finding name (English snapshot, or typed) |
| name_ar            | String    | Optional             | *v1.10* — Arabic name snapshot     |
| description        | Text      | Optional             | Additional details                 |
| type               | Enum      | primary/secondary    | Primary or secondary — diagnoses only (*v1.10*) |
| certainty          | Enum      | suspected/provisional/confirmed | *v1.10* — diagnoses only; default confirmed |
| severity           | Enum      | mild/moderate/severe | Optional severity                  |
| tooth_numbers      | Integer[] | Default []           | *v1.10* — teeth concerned (§10 stored numbers) |
| laterality         | Enum      | left/right/bilateral/unspecified (opt.) | *v1.16* — side of a finding without teeth (e.g. temporomandibular, salivary gland); refused when `tooth_numbers` is not empty |
| notes              | Text      | Optional             |                                    |
| created_at         | Timestamp | Auto                 |                                    |

#### ClinicalCatalogItem (*v1.10*)

Clinic Settings → Clinical content links to the editors for chief complaint suggestions, clinical findings, allergies and services using their existing grants. Allergy is a catalogue kind reserved for patient history, distinct from visit findings. Patient creation and update may read active allergy and chronic-condition options for the clinic. Those options supplement the built-in suggestions. Existing medical history values are stored as entered and catalogue changes affect future selections.

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    | One catalogue per organisation     |
| seed_key           | String    | Optional, max 64; unique per organisation | Set on seeded entries (ICD code or `local:<slug>`); keeps seeding idempotent |
| kind               | Enum      | diagnosis/symptom/sign/chronic_condition | What the entry records |
| code_system        | Enum      | icd10_cm/local       | ICD-10-CM (seeded) or clinic-local |
| code               | String    | Optional, max 32; unique per (organisation, code_system) | e.g. K02.52 |
| name               | String    | Required, max 255    | English name                       |
| name_ar            | String    | Required, max 255    | Arabic name                        |
| synonyms           | String[]  | Default []           | Other words that find the entry    |
| search_text        | Text      | Derived              | Lower-cased, Arabic-letter-folded code, names and synonyms |
| dental_condition   | Enum      | ToothConditionType (opt.) | Chart mapping for *Add to chart* (§10 rule 13) |
| tooth_status       | Enum      | ToothStatus (opt.)   | Chart mapping (only one of the two may be set) |
| is_system          | Boolean   | Default false        | Seeded entry — code, English name, kind and code system are fixed |
| is_active          | Boolean   | Default true         | Deactivated entries are hidden from search; never deleted |
| created_at / updated_at | Timestamp | Auto          |                                    |

#### Procedure

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| encounter_id       | UUID      | FK → Encounter       |                                    |
| patient_id         | UUID      | FK → Patient         | Denormalized                       |
| service_id         | UUID      | FK → Service         | Which service was performed        |
| provider_id        | UUID      | FK → User            | Who performed it                   |
| treatment_plan_id  | UUID      | FK → TreatmentPlan (opt.) | If part of a treatment plan   |
| planned_procedure_id | UUID   | FK → PlannedProcedure (opt.) | Links to planned procedure |
| diagnosis_id       | UUID      | FK → Diagnosis (opt.) | *v1.49* — the diagnosis the service treats (rule 26); kept when the diagnosis's visit is later cancelled |
| name               | String    | Required             | Procedure name                     |
| description        | Text      | Optional             | Additional details                 |
| tooth_number       | Integer   | Optional             | For dental procedures              |
| tooth_surface      | String[]  | Optional             | For dental (e.g., ["M","O","D"])   |
| quantity           | Integer   | Default: 1           |                                    |
| unit_price         | Decimal   | Required             | Price at time of procedure         |
| discount           | Decimal   | Default: 0           | Discount amount                    |
| total_price        | Decimal   | Computed             | (unit_price * quantity) - discount  |
| status             | Enum      | completed/cancelled  |                                    |
| execution_progress | Enum      | completed/partial/not_started | *v1.73*, recorded by the visit doctor |
| notes              | Text      | Optional             |                                    |
| performed_at       | Timestamp | Auto                 |                                    |
| created_at         | Timestamp | Auto                 |                                    |

#### VisitIntake (*v1.15*)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| appointment_id     | UUID      | FK → Appointment (opt.), unique | The appointment that carries the intake |
| encounter_id       | UUID      | FK → Encounter (opt.), unique | Set when the intake is saved from the encounter |
| systolic           | Integer   | Optional, 50–260     | mmHg                               |
| diastolic          | Integer   | Optional, 30–160, lower than systolic | mmHg              |
| pulse              | Integer   | Optional, 20–250     | Beats per minute                   |
| respiratory_rate   | Integer   | Optional, 4–80       | Breaths per minute                 |
| temperature        | Decimal   | Optional, 30.0–45.0  | °C, one decimal                    |
| oxygen_saturation  | Integer   | Optional, 50–100     | %                                  |
| blood_glucose      | Integer   | Optional, 20–800     | mg/dL                              |
| glucose_timing     | Enum      | fasting/random       | Only with `blood_glucose`; random when not chosen |
| weight             | Decimal   | Optional, 0.5–500    | kg, two decimals                   |
| height             | Decimal   | Optional, 20–260     | cm, one decimal                    |
| notes              | Text      | Optional, max 1000   |                                    |
| recorded_by        | UUID      | FK → User            | Who first recorded it              |
| updated_by         | UUID      | FK → User (opt.)     | Who last changed it                |
| created_at / updated_at | Timestamp | Auto            |                                    |

At least one of `appointment_id` and `encounter_id` is set. The body-mass index (weight in kg ÷ height in m²,
one decimal) is computed for display and never stored.

### Encounter Flow

```
Appointment (Checked-in)
        ↓
Create Encounter (status: in_progress) — v1.49: *Open visit*
        ↓
Diagnosis section (v1.49): intake, chief complaint, signs and symptoms, clinical / examination notes, diagnoses
        ↓
Perform Procedures, each linked to a diagnosis (v1.49, rule 26) (updates Dental Chart if dental)
        ↓
Update Treatment Plan (if applicable)
        ↓
Attach Documents (X-rays, photos)
        ↓
Set Follow-up (if needed)
        ↓
Close visit — complete the encounter (status: completed)
        ↓
Appointment → Completed
```

> *v1.11*: the encounter page shows this flow as steps (rule 16). The steps are guidance, not a wizard; the order
> above is the suggested order, and any step may be done at any time.

### Business Rules

1. An encounter can exist without an appointment (walk-in scenario). *v1.16*: an encounter created without an
   appointment creates, in the same transaction, a **walk-in appointment** for it — same patient, branch and provider,
   today at the current time (rounded down to the minute) for the provider's `slot_duration`, `source` walk_in, `type`
   as given (default emergency), no room, status In-progress with `check_in_time` now — and is linked to it. Booking
   rules (§8 rule 1) are not applied; a provider or room overlap is returned as a warning, not a refusal. Encounters
   created before v1.16 keep no appointment.
2. When an encounter is created from an appointment, the appointment status must be "Checked-in" or "In-progress".
3. Creating an encounter auto-transitions the appointment to "In-progress".
4. Completing an encounter auto-transitions the appointment to "Completed".
5. Diagnoses and procedures belong to an encounter, but also have a `patient_id` for timeline queries.
6. Procedure `unit_price` is captured at the time of the procedure (snapshot), not a live reference to the service price.
7. Procedures linked to a Treatment Plan should update the `PlannedProcedure` status to "completed".
8. Only providers (users with `is_provider = true`) can create/complete encounters. *v1.47*: an Owner who treats patients
   marks themselves a provider in one click from the setup list (*I treat patients myself*, §5 SR7), or is created one
   (§5 SR8). *v1.49*: *Open visit* creates one, *Close visit* completes one — on the page or the provider's waiting-room
   row (§8 rule 27). *Close visit* is not *Treatment finished* (rule 24): the case stays open.
9. A completed encounter cannot be edited unless its own doctor, or an Owner or Admin, reopens it (rule 25; with audit trail).
   *v1.59*: a doctor's *Closed* visits list offers *Reopen visit* on the doctor's own visits, at any time; work added after a
   reopen is billed by §12 rule 39.
10. *v1.76*: while the visit is in progress, the chief complaint, clinical notes and examination notes are saved together after a two-second pause in editing. *Save notes* sends pending edits immediately. Only one notes write is in flight, and edits made during it stay in the form. A failure or stale response keeps the draft and pauses automatic retries until the user saves again. Pending text is kept through other saves (diagnoses, procedures, follow-up), saved with *Close visit* and before leaving for *Book follow-up*. Leaving the page with unsaved notes asks for confirmation.
11. *v1.10* — **Findings**: a diagnosis row records one visit **finding** of a kind — diagnosis, symptom, sign or
    chronic condition. Only diagnoses have a role (primary/secondary) and a certainty (suspected, provisional or
    confirmed; confirmed by default). Every row recorded before v1.10 is a diagnosis.
12. *v1.10*: a finding picked from the catalogue keeps a link and a snapshot of its code, English and Arabic names;
    later catalogue edits or deactivation never change recorded findings. Free-text findings (no link) remain allowed.
    *v1.63.7* (audit C4-18): every finding and every tooth condition keeps **who recorded it** (`recorded_by`, set on every create path - a finding, a single or
    bulk condition, a clinical import applied by that person; empty on records from before). The answers carry the recorder's name, and the visit's findings and the
    tooth panel show it where the visit's provider used to stand in - an assistant's symptom is the assistant's, not the provider's.
13. *v1.10*: saving a **chronic-condition** finding adds "English name / Arabic name" (or the one name there is) to
    the patient's `chronic_conditions` in the same transaction, unless an entry equal (case-insensitive, trimmed) to
    the English name, the Arabic name or that combined form is already there. The patient change is audited as a
    patient update with before/after lists and clears the patient caches. It needs no Patients grant. Removing or
    editing the finding never changes the patient's list. The patient list is longitudinal history; the encounter
    finding documents this visit. The encounter UI labels and displays these scopes separately. Editing the patient
    list uses the patient update flow and Patients Update permission; removing a visit finding never silently removes
    a patient-history condition.
14. *v1.10*: diagnosis and chronic-condition findings are written with Encounters **Update** (as before). Symptom and
    sign findings may also be written with Encounters **Record findings** (§20).
    - Holders whose Encounters Read is own-records-only (the Assistant) may, through this grant, list and open the
      **in-progress** encounters of their branch.
    - On those encounters they may add, change and remove symptoms and signs only; every other part stays read-only.
    - Completed and cancelled encounters stay outside their reach.
15. *v1.10* — **Catalogue**: every organisation has one catalogue, seeded with ICD-10-CM K00–K14 billable codes plus
    common dental symptoms, signs and chronic conditions, all in English and Arabic. The seed is idempotent and runs
    at organisation creation and once for existing organisations.
    - **Search**: it matches a code prefix, any word of either name, or a synonym, case-insensitively. Arabic letter
      forms (أ إ آ → ا, ة → ه, ى → ي) and diacritics are folded. Only active entries are returned, code and
      name-start matches first, at most 20.
    - **Empty query**: it returns the organisation's 10 most used active entries of the kind over the last 90 days.
    - **Clinic entries**: administrators add them, edit all their fields, and may edit the Arabic name, synonyms and
      chart mapping of seeded entries.
    - **No deletion**: entries are deactivated and reactivated, never deleted.
16. *v1.11* — **Guided encounter**: the encounter page presents the flow as steps — *Complaint*, *Findings*,
    *Chart*, *Procedures*, *Plan*, *Summary* — in a sticky step bar. A click scrolls to the step, and the step on
    screen is marked current.
    *Revised 2026-10-19, 2026-10-23 and v1.49 (feature 051)*: the page opens with the patient card and a short visit card
    (date, file type = visit category, provider, appointment, the visit's actions) side by side, then one button per
    section, in this order: *Visits*, *Diagnosis*, *Services* (procedures), *Dental chart*, *Skin* (§27), *Periodontal
    chart*, *Treatment plan*, *Documents*, *Summary* — each with its completion mark or count; sections the user may not
    read are left out. One section is shown at a time (kept in the address as `?panel=`; the former `complaint` and
    `findings` open *Diagnosis*); an open visit starts on *Diagnosis*, a finished one on *Summary*; switching keeps unsaved
    drafts. (The v1.33 fold of the earlier visits to two rows is gone since 2026-10-23: they are their own section.)
    *v1.63.10* (feature 064, owner request 2026-11-02, clarified 2026-11-03) - **compact top and compact Diagnosis**: the patient card shows the patient's photo - or, without a readable one, the
    figure of their gender (initials for other or unknown) - beside the name, file number, phone, age and gender, once; the visit card holds the date, provider, appointment, the consultation /
    follow-up category (separate from the financial file type) and the visit's actions; the **financial file type** is the patient's recorded coverage (§7): *Cash*, *Discount* with its percentage (the
    owner's "company discount agreement" is this existing type - no corporate payer, field or contract exists) or *Insurance* with its company and status, whose policy details (class, policy and member
    number, expiry, copay, medicine copay) open read-only in one click and close in one (Patients Read only; a failed or forbidden read is never shown as Cash; a current coverage is not proof that the
    visit was billed through insurance). Clinical alerts, active medication courses and the read-only notice stay. In *Diagnosis* the compact intake (rule 17: one reader and editor, the values with
    their units and BMI, notes and recorder behind a disclosure) follows the cards; *Chief complaint*, *Signs and symptoms* and *Diagnosis* share one row on a wide screen and stack on a narrow one
    (390 px, no horizontal overflow), and the clinical and examination notes follow below with the one *Save notes*. No business rule changes: unsaved drafts, the stale-write check (rule 29) and the
    assistants' limits (rule 14) are as before.
    - **Visits**: every visit of the patient the reader may see (Encounters Read with its scope, §20 (a)) — this visit
      first, marked *This visit*, then the rest by date, 20 a page with *Show more*; each row opens its visit and, for
      Documents Upload holders on a visit that is not cancelled, offers *Add photo or X-ray* (file picker → the upload
      dialog with that visit and category X-ray, §16), without leaving the visit on screen. Shown to providers and full
      Encounters readers. The count is all rows.
    - **Diagnosis**: the intake (rule 17), the chief complaint, *Signs and symptoms* (symptom and sign findings), the
      clinical and examination notes with one *Save notes* (the complaint and both notes), and *Diagnosis* (diagnosis and
      chronic-condition findings, with the chart-derived suggestions of rule 22). Assistants write signs and symptoms
      only (rule 14).
    - *v1.51* — **Prescription** (§28, Prescriptions Read, module `core.prescriptions`) comes right after *Diagnosis*:
      the visit's prescriptions (drafts and issued ones, the cancelled ones marked) with the editor while §28 RX2 allows.
      Its count is the prescriptions not cancelled; it is marked when one is issued; it raises no summary warning (many
      visits need none). Each diagnosis row of *Diagnosis* offers *Prescribe* (Prescriptions Write, open visit) that opens
      this section with that diagnosis linked — section, drug, *Issue and print* = 3 clicks. The *Summary* lists the
      visit's prescriptions as a row (number and drug count), never a warning. *(1b, built)*: set chips above the drug
      picker (the sets naming the visit's diagnoses first — section, chip, *Issue and print* = 3 clicks), *Save as my set*
      on a draft, a child's weight-dose hint on each line with *Use weight dose* and *Record weight* (§28 RX14), *Send* on an
      issued prescription; the patient strip shows *On course: <drug> until <date>* (§28 RX20).
    - **Completion marks**:

      | Step | Marked when |
      |---|---|
      | Diagnosis | At least one finding of kind diagnosis (*v1.49*; its count: all findings) |
      | Chart | A condition linked to the encounter, a tooth procedure, or *Mark chart reviewed* in the page session (not stored) |
      | Procedures | At least one non-cancelled procedure |
      | Plan | A plan created from, or a planned item recorded in, the encounter |
      | Summary | Completed |

    - Steps never block *Close visit* (*v1.49*; was *Complete visit*). Only the empty-encounter rule applies; creating a
      service may need a diagnosis (rule 26).
    - **Chart**: the dental chart is shown inline (always open) with its full behaviour. On an open encounter,
      *Treat* and planning work without leaving the page, and the chart refreshes in place after saves that change
      it.
    - **Summary**: it recaps the encounter and holds the follow-up. Its soft warnings — no complaint, no diagnosis,
      no procedure, unsaved notes, follow-up not booked — never block. *v1.16*: it also lists the periodontal exams
      and the documents linked to the encounter (*None* when empty, never a warning).
    - *v1.74*: the full visit header shows patient context, visit controls and clinical alerts at the top of the page.
      On downward scroll it gives way to a compact pinned bar with the patient's name, a clinical alert indicator when
      applicable, and a control to show or hide the full details in place. Returning to the top restores the full header.
      The *Chart* step holds a periodontal
      card: exams linked to the encounter and the patient's last completed exam with its summary, *New exam*, *Open*.
17. *v1.15* — **Visit intake**: an intake holds the vital signs and body measures taken before the provider sees
    the patient. Every value is optional; an intake needs at least one value or a note.
    - **One per appointment and one per encounter.** Saving again replaces the values (no second row); the change
      is audited with the values before and after.
    - **The appointment carries it.** An encounter started from an appointment shows that appointment's intake with
      no re-typing. An intake saved from an encounter that has an appointment is the same record. An encounter
      without an appointment has its own.
    - **Ranges** (table above) catch typing mistakes; they are not clinical limits. A value out of range refuses
      the whole save, naming the field and its range. No reference ranges or alerts are applied, for adults or
      children.
    - **Units** are fixed: mmHg, beats and breaths per minute, °C, %, mg/dL, kg, cm.
    - It never blocks an encounter, changes no step mark and raises no summary warning. It adds no timeline entry.
18. *v1.15* — **Who records and reads an intake, and when**:
    - **On an appointment** — recording needs Appointments Read and Encounters *Record intake* (§20). It is allowed
      for a scheduled, confirmed or checked-in appointment dated today (the branch's day), and while the
      appointment is in progress. It is refused for a cancelled, no-show or completed appointment, and for an
      inactive or deceased patient.
    - **In an encounter** — recording needs Encounters Read and Encounters *Record intake*, on an in-progress
      encounter. Holders whose Encounters Read is own-records-only but whose *Record intake* is unrestricted (the
      Assistant) reach the in-progress encounters of their branch, as in rule 14.
    - **Reading** on an appointment needs Appointments Read together with either Encounters *Record intake* or
      Encounters Read; any other appointment reader gets the appointment without the intake. Reading in an
      encounter needs Encounters Read.
    - A holder without Encounters Read (the Receptionist) reaches the intake only through the appointment and gains
      no access to any other part of an encounter. An intake response carries intake fields only.
    - A completed or cancelled encounter's intake is read-only for everyone.
19. *v1.15* — **Follow-up list**: a read-only list of completed encounters whose follow-up was requested
    (`follow_up_needed`), for turning the request into a booking without opening the encounter.
    - **Row**: patient (name, number, phone), provider, follow-up date, follow-up note, and the booking state.
      No diagnosis, note, procedure, chart or plan content.
    - **Booked** means the patient has a scheduled or confirmed appointment with that provider dated today or
      later; the row shows that appointment's date.
    - **Left out**: inactive and deceased patients; rows already followed by a later completed encounter of the
      same patient with the same provider; and, unless *Older* is asked for, rows more than 12 months past their
      follow-up date (or, without a date, past their encounter). No row is ever deleted.
    - **Order**: by follow-up date, rows without a date last; a date before today is marked overdue.
    - **Filters**: provider, *Not booked*, *Older*.
    - **Access**: Follow-ups *Read* (§20). An own-records-only holder (the Doctor) sees their own patients' rows.
      The grant gives no access to encounters.
20. *v1.16* — **Follow-up after completion**: `follow_up_needed`, `follow_up_date` and `follow_up_notes` stay editable on
    a completed encounter (`PUT /encounters/:id/follow-up`, Encounters Update with its scope); nothing else is
    reopened. The change is audited. Booking a follow-up from the encounter carries patient, provider, date, type
    follow_up and the follow-up notes into the booking.
21. *v1.16* — **Next steps**: after *Complete visit* (*v1.49*: *Close visit*) the encounter page offers *Book follow-up* (when needed and not
    booked), *Back to Today*, *Print visit summary* and, once §12 is implemented, *Create invoice*.
    *v1.17 (2026-10-08)*: *Open invoice* only when a draft exists; a visit completed with no charge (§12 rule 27) shows
    no invoice button but the hint "Did a procedure? Add it before leaving."; a visit left *not invoiced* offers *Create
    invoice*. The page header names the reason ("No charge — free follow-up / covered by plan / waived"), keeps a
    secondary *Create invoice* (Invoices Create) and offers *Mark no charge* (Invoices Update) on a visit not invoiced.
    *v1.50*: **while the visit is open**, the *Services* step offers *Send insurance bill* and *Send cash bill* — or one
    *Send bill* (`coverage`) when no insurance coverage is in force on the visit day — to Invoices Send holders (§12 rule
    38); after sending it shows a chip per live invoice of the visit (*Bill sent — Draft*, *Cash bill sent — …*, *Added
    bill — …* for a supplementary one, §12 rule 39), *Open invoice* (Invoices Read) and, when completed services are not
    on the bill, "Services not on the bill: n" with *Send again* (the route already sent). *Close visit* (rule 8) stays
    where it is and ends the visit.
    *v1.51* (§28): *Print prescription* when the visit has an issued prescription (Prescriptions Print) and *(1b)* *Send
    to patient* (built in phase 1b — Prescriptions Print + Messages Send, §28 RX17); the visit summary report lists the
    issued prescriptions (number, drugs).
22. *v1.16* — **Chart-derived suggestions**: for an In-progress encounter, `GET /encounters/:id/finding-suggestions`
    lists coded findings derived from the dental chart for teeth with a condition linked to the encounter or a tooth
    procedure in it, using the published rule table (§10 rule 21). Each suggestion names the rule, the tooth and an
    active catalogue entry; suggestions whose entry is inactive, that match a finding already on the encounter (same
    code and tooth) or that were dismissed for this encounter are left out. Accepting creates a finding through the
    ordinary finding endpoint; dismissing (`POST /encounters/:id/finding-suggestions/dismiss`, rule key + tooth) is
    stored per encounter (`FindingSuggestionDismissal`: id, encounter_id, rule_key, tooth_number, dismissed_by,
    created_at) and audited. Nothing is created without the user's action. Reading needs Encounters Read and
    Dental Chart Read; accepting and dismissing need the grant that writes that finding kind (rule 14).
23. *v1.16* — **Visit category**: for a patient, provider and day, the category is `follow_up` when the patient has a
    completed encounter of category `new_consultation` with that provider whose date is no more than
    `Organization.follow_up_window_days` days before (inclusive, organisation time zone) and whose case was not
    closed by it or a later encounter of that provider; otherwise `new_consultation`. Cancelled encounters never count.
    It is computed and fixed in `visit_category` when the encounter is created (encounters created before v1.16 are
    `new_consultation`) and never recomputed. "Follow-ups since the last consultation" counts that provider's
    completed `follow_up` encounters after the anchoring consultation.
    *v1.50* (owner decisions 2026-10-28 D1a–c) — **Allowance**: when `Organization.free_follow_ups` (§5) is set, a visit
    whose anchoring consultation already has that many completed `follow_up` encounters of the provider **without a
    completed procedure** after it is a `new_consultation` — a new consultation fee (§12 rule 14) and, once completed, the
    anchor of a new window. Follow-ups with a completed procedure (treatment sessions) never use the allowance; in-progress
    and cancelled ones are not counted; visits already created keep their fixed category. Empty = no limit (the rule as
    before): new clinics are created with 1, clinics created before v1.50 keep it empty until the Owner chooses (a
    recommended *Finish setup* step, §5 SR1), so no clinic that did not choose it suddenly charges a consultation.
    Exceptions are an invoice discount of 100 % (§12 rule 30) or *Mark no charge* (§12 rule 27). The visit-category
    answer (`GET /appointments/visit-category`) carries `free_follow_ups`.
    *v1.54* (feature 054, owner decisions 2026-10-30 D1–D6) — **The arrival decides.** The category of an arrival is `follow_up`
    when the patient's latest **new-consultation arrival** with the same provider (an appointment that reached Awaiting payment,
    Checked-in, In-progress or Completed — a walk-in too; not cancelled, not a no-show; whether or not the doctor opened or closed
    its visit) is no more than the window of **that arrival's snapshot** days before (inclusive, organisation time zone), the
    provider has not closed the case since (rule 24), and the follow-up arrivals since it that use the allowance are fewer than
    its snapshotted allowance (empty = no limit); otherwise `new_consultation`, which becomes the next anchor and stores the
    clinic's window and allowance of its day (changing the policy later never moves an existing window). A follow-up arrival
    uses the allowance unless its visit has a completed service (a treatment session). The category is written on the
    appointment in the arrival's own write, under a lock on (organisation, patient, provider) so two simultaneous check-ins
    cannot both take the last free follow-up, and is copied to the visit created from it; it is never recomputed. The Owner sets
    the window (1–365 days), the follow-ups it holds (1–20 or no limit) and the follow-up fee in one *Follow-up policy* card
    (Billing settings); new clinics keep 14 days and 1 follow-up. `GET /appointments/visit-category` and the Today card carry
    `follow_up_basis` `{ reason: first_visit | in_window | allowance_used | window_passed | case_closed, anchor, window_ends_on,
    used, allowed }`; booking, the walk-in dialog, the appointment dialog's check-in and the Today card show it. The desk cannot
    override it — only the doctor's *Treatment finished* ends a window early.
    *v1.56* — **Treatment session.** An arrival whose appointment is linked to an Accepted / In-progress treatment plan (§11 rule 19), and a
    visit created with such a link, is category `treatment_session`: it has **no consultation fee** (§12 rule 14) and the check-in lets
    the patient straight in; it never anchors a follow-up window and never uses a follow-up (rule 23 above), but a case the doctor
    closes on it still ends the window (rule 24). Its procedures are billed as before. Linking a visit later does not change the
    category fixed at its arrival.
    *v1.56 (owner review 2026-10-31)* — **Pending classification.** When the arriving patient has an Accepted / In-progress plan and the
    appointment is not linked to one (the desk did not choose it), the arrival is `pending_classification`: the system imposes no
    consultation fee, exempts nothing automatically, issues no consultation invoice, and neither anchors nor uses a follow-up. The
    doctor classifies the visit in the visit (`PUT /encounters/:id/classification`): a session of the plan (`treatment_session`, the plan
    is linked), or a consultation — then the rules of this rule decide new consultation or follow-up under the same lock, dated by the
    arrival day, and any fee goes on the visit bill (§12 rule 38). The visit cannot be completed while it is pending (409). Any other
    arrival follows this rule unchanged. A session is labelled automatically *Session 2 of 3 planned* (*Session 2* without an estimate);
    changing the estimate never renumbers the sessions already held.

    In the provider's Today cards, waiting table, pre-visit panel, and encounter summary, the visit label is **New visit** for a
    new consultation and **Follow-up** for a follow-up or treatment session. Plan session details remain available with their plan.
    A pending visit shows that the doctor needs to make a decision. Emergency booking priority is shown separately in the queue.
24. *v1.16* — **Close the case**: on an In-progress or completed encounter, its provider (Encounters Update with its
    scope) may set or clear `case_closed` (*Treatment finished*, `PUT /encounters/:id/case`); setting it records who
    and when and is audited. A closed case ends the follow-up window of rule 23 for that provider.
25. *v1.44* (audit CLN-12, owner decision 2026-10-27) — **Reopening a completed visit leaves its appointment
    Completed** (§8: Completed is terminal). `POST /encounters/:id/reopen` (rule 9 — full scope, or *v1.59*: own scope on the caller's own visit, another doctor's visit 404) moves only the encounter
    back to In-progress and records `reopened_at` / `reopened_by` (the latest reopen); completing it again sets its end
    time and leaves the appointment as it is (rule 4 applies to the first completion); cancelling the reopened visit
    (§12 rule 13) still returns its appointment to Checked-in, as §8 rule 15 does. The visit page, the visit lists and
    the patient timeline mark such a visit **Edited after completion** with who reopened it and when (the audit log keeps
    every reopen).
26. *v1.49* (feature 051, owner decisions 2026-10-28 D4–D6) — **A service names its diagnosis.** A procedure may carry
    `diagnosis_id`: a finding of kind **diagnosis**, not removed, of the same patient, from a visit that is not cancelled —
    this visit or an earlier one (a later stage of earlier work keeps its first diagnosis) — and, for a caller whose
    Encounters scope is own records, from this visit or one of their own visits; anything else is refused
    (`errors.diagnosis_link_invalid`, field `diagnosis_id`). A chronic condition is history, not a reason: it is not linkable.
    - With `Organization.services_need_diagnosis` (§5) on, a new procedure without a link is refused
      (`errors.procedure_diagnosis_required`); an edit may change the link but not clear it; cancelling is always allowed;
      services recorded before the setting was turned on keep no link.
    - With it off, the link is offered and pre-picked, never required.
    - The service form pre-picks the diagnosis whose teeth include the service's (first) tooth — this visit's before an
      earlier visit's —, else the visit's only diagnosis, else the only one offered; with none on this visit it reminds the
      user, opens *Diagnosis* or records one in place (catalogue search or free text) and picks it. Every per-tooth
      procedure of one entry (rule 27) carries the same link.
    - A diagnosis linked to a non-cancelled procedure cannot be removed (409 `errors.diagnosis_linked_to_service`, naming
      the services); once they are cancelled it can (the cancelled procedures keep the link as history). The *Services*
      section reminds while the visit has no diagnosis (a warning when the setting is on).
    - `GET /encounters/:id` carries `services_need_diagnosis` and, for an In-progress visit, `earlier_diagnoses` (the
      patient's linkable diagnoses of other visits within the reader's Encounters Read scope — an assistant reading an open
      branch visit gets none —, newest first, at most 50: id, code, names, teeth, visit id / number / date); each procedure
      carries its `diagnosis` (id, code, names, visit). The *Services* list shows it as *Linked to* (with *Earlier visit*
      when it comes from another visit). Doctors hold no Organization Read, so the setting rides on the visit.
27. *v1.49* (feature 051, owner decision D8) — **Quantity follows the teeth.** A service recorded on several teeth is
    saved as one procedure per tooth, each of quantity 1; the form shows *Quantity: N (one per tooth)* and the total N × the
    per-tooth total. The API refuses a new procedure with a tooth and a quantity above 1 (`errors.quantity_per_tooth`, field
    `quantity`), and an edit that raises a toothed procedure above 1 or sets a tooth on one above 1. Work spanning teeth
    (§10 rule 15 `covered_teeth` kinds) and services without a tooth keep a free quantity. Rows recorded before v1.49 keep
    theirs (an edit that keeps both is accepted). The *Services* list shows each row's tooth with its surfaces in the
    reader's notation (§10 *v1.41* note), the covered teeth of spanning work, or "—", and the *Cancel selected* list names
    the tooth beside each service.
28. *v1.50* (feature 052, owner decisions 2026-10-28 D3a–b) — **Send the bill while the visit is open.** See §12 rule 38.
    Sending never changes the encounter's or the appointment's status (the appointment stays In-progress until *Close
    visit*); a cancelled visit cannot be sent; a closed one is billed by the desk (*Create invoice*, §12 rule 13). Work
    added after the visit's invoice was issued — also after a reopen — goes on a supplementary invoice (§12 rule 39).
30. *v1.61.2* (audit T2-4, decision D21) — **Reopening needs a reason.** `POST /encounters/:id/reopen` takes `{ reason }` (3-300 characters; refused 422
    without it). The reason is kept on the visit (`reopen_reason`), audited with the reopen and shown with *Edited after completion* on the visit, in the visit lists
    and in the patient timeline. Grants are unchanged (§9 rule 9, §20). Visits reopened earlier have no reason.
29. *v1.61.1* (audit CLN-04, C4-27, C4-25) — **Writes at the version the writer saw.** A clinical write may carry `expected_updated_at`, the
    `updated_at` of the record as the client read it. When the record has been changed since, the write is refused with 409
    `errors.stale_write` and nothing is saved (the client reloads); the check is made in the update itself, so two writers holding one version
    cannot both win. It covers `PUT /patients/:id` (the allergy and chronic lists included), `PUT /encounters/:id` and its follow-up,
    `PUT /diagnoses/:id`, `PUT /procedures/:id`, `PUT /teeth/:id`, `PUT /treatment-plans/:id` and the visit and appointment intake saves. A write
    without the field (an older client, a script) is accepted as before. A visit's status moves (complete, reopen, cancel) happen only from
    the status the writer read: of two simultaneous moves one wins and the other answers 409. A treatment plan's transitions (present, accept,
    amend, cancel) check the status again inside the plan's lock, so an accept and a cancel at once cannot both succeed.

31. *v1.63.10* (feature 064, owner decision 2026-11-05, the clinic tester's notes) - **No service before the consultation is recorded.** With `Organization.services_need_record` (§5) on, a **new**
    procedure on a visit - one service, or one per tooth (rule 27), through `POST /encounters/:id/procedures`, which also carries the work done for a plan item - is refused (400
    validation error, one field failure per missing part - fields `chief_complaint`, `signs_symptoms`, `diagnosis`, keys `errors.record_missing_complaint` / `_signs_symptoms` / `_diagnosis`) until the visit has all three: (a) a **chief complaint** that is not blank; (b) at
    least one **sign or symptom** finding (§9 rule 14: kinds `symptom` and `sign`, not removed) - a routine visit with nothing to find records the seeded catalogue sign **No signs or symptoms**
    (لا توجد علامات أو أعراض; `seed_key` `local:none-found`, bilingual, inserted once into every clinic's catalogue by the existing insert-only seeders, existing clinics included), chosen deliberately like any
    sign, which then counts and shows in the record - there is no separate "none" field; (c) at least one **diagnosis** finding (kind `diagnosis`, not removed - a chronic condition is history and
    does not count, as in rule 26). It is read as the visit stands when the service is saved, so a reopened visit is held to it too. It gates only the creation: an edit, a cancel, a revive and a
    removal of a sign or symptom after the service exist are not refused by it, and services recorded before the setting was turned on stay. No other write is gated (the consultation fee, a check-in
    invoice, prescriptions, documents, the plan's own items). There is **no override** for one visit: an emergency is the Owner turning the setting off. It is a separate setting from
    `services_need_diagnosis` (rule 26): the two stack - with both on, a service needs the record **and** its link to a diagnosis. `GET /encounters/:id` carries `services_need_record` and
    `missing_for_services` (the same three names, computed by the same function the write uses; empty when the setting is off or the visit is complete), so the *Services* section
    shows *Add service* disabled with the missing parts listed and a one-click way to *Diagnosis*; the server stays the authority. Assistants record signs and symptoms only (rule 14) and add no
    services. The setting is the Owner's, in *Clinic settings* beside *Services need a diagnosis* (Organization Write); a change is audited with the organisation's update. No grant, route or
    permission is new, and nothing is migrated beyond one additive column.
32. *v1.63.15* (owner request 2026-11-05, the clinic tester's notes: *a summary and the notes beside each visit*; audit finding of 2026-11-06) - **The visit list shows a short summary and carries no raw notes.**
    `GET /encounters` rows no longer return `clinical_notes` or `examination_notes`, for any role (they were returned to everyone who could read the visit, a widened assistant on an open branch visit
    included, which the detail endpoint's rules (14, 20) never intended for a list; `GET /encounters/:id` is unchanged and still carries both). With the opt-in flag `summary=true` each row adds
    `summary: { excerpt, diagnoses }` - `diagnoses` = the names of the visit's live diagnosis findings (kind `diagnosis`, not removed) in the **reader's language** (from the bilingual catalogue snapshot; the
    name as entered when the finding has none), and `excerpt` = the clinical notes, else the examination notes, else null, **cut on the server** to 200 characters (whitespace folded, an ellipsis when cut).
    The excerpt is returned **only** to the Owner, the Admin and the visit's own provider (`provider_id` = the reader); for every other reader - an assistant, an accountant, a receptionist, another doctor
    on a visit their grant lets them list, a support session (its read-only token reads no notes) - `excerpt` is null and the names alone come back. Without the flag the row is the list as before minus the
    two note fields. The patient file's visit lists (*Visits* in the hub and in the visit page's history) send the flag and show one line under each visit: the diagnosis names, then the excerpt.
    No grant, route or column is new.

### API Endpoints

```
POST   /api/v1/encounters                          # Create encounter
GET    /api/v1/encounters                           # List encounters (v1.63.15: rows carry no clinical_notes / examination_notes; `summary=true` adds `summary` - rule 32)
GET    /api/v1/encounters/:id                        # Get encounter details (v1.49: + services_need_diagnosis, earlier_diagnoses — rule 26; v1.63.10: + services_need_record, missing_for_services — rule 31)
PUT    /api/v1/encounters/:id                        # Update encounter
POST   /api/v1/encounters/:id/complete               # Complete encounter (v1.49: *Close visit*, on the page or the doctor's row)
POST   /api/v1/encounters/:id/reopen                 # Completed → In-progress (rule 9, full scope or *v1.59* own scope on one's own visit; v1.44: appointment untouched — rule 25)
PUT    /api/v1/encounters/:id/follow-up              # v1.16 — follow-up fields, also after completion (rule 20)
GET    /api/v1/encounters/:id/finding-suggestions    # v1.16 — chart-derived coded suggestions (rule 22)
PUT    /api/v1/encounters/:id/case                   # v1.16 — set / clear Treatment finished (rule 24)
POST   /api/v1/encounters/:id/finding-suggestions/dismiss   # v1.16 — dismiss one for this encounter (rule 22)
POST   /api/v1/encounters/:id/bill                   # v1.50 — send the bill { bill_as } while open (rule 28; §12 rule 38, Invoices Send)
GET    /api/v1/encounters/:id/billing                # v1.50 — the visit's invoices and *Collected by* (§12 rule 35, Invoices Read)

POST   /api/v1/encounters/:id/diagnoses              # Add diagnosis / finding (v1.10: kind, certainty, catalog_item_id, tooth_numbers)
GET    /api/v1/encounters/:id/diagnoses               # List diagnoses / findings
PUT    /api/v1/diagnoses/:id                          # Update diagnosis / finding
DELETE /api/v1/diagnoses/:id                          # Remove diagnosis / finding

GET    /api/v1/clinical-catalog/patient-options       # Active allergy and chronic-condition options for patient creation or update
GET    /api/v1/clinical-catalog                       # Search (q, kind, include_inactive) or most used (no q)  (v1.10)
POST   /api/v1/clinical-catalog                       # Add a clinic entry                                     (v1.10)
PUT    /api/v1/clinical-catalog/:id                   # Edit an entry (seeded: Arabic name, synonyms, mapping)  (v1.10)
POST   /api/v1/clinical-catalog/:id/deactivate        # Hide from search                                       (v1.10)
POST   /api/v1/clinical-catalog/:id/activate          # Show again                                              (v1.10)

POST   /api/v1/encounters/:id/procedures              # Add procedure (v1.49: + diagnosis_id — rule 26; quantity rule 27)
GET    /api/v1/encounters/:id/procedures               # List procedures
PUT    /api/v1/procedures/:id                          # Update procedure (v1.49: + diagnosis_id — rule 26; quantity rule 27)

GET    /api/v1/appointments/:id/intake                # The appointment's intake, or none            (v1.15)
PUT    /api/v1/appointments/:id/intake                # Record or replace it                          (v1.15)
GET    /api/v1/encounters/:id/intake                  # The encounter's intake, or none               (v1.15)
PUT    /api/v1/encounters/:id/intake                  # Record or replace it                          (v1.15)
GET    /api/v1/follow-ups                             # Follow-up list (provider_id, not_booked, older) (v1.15)
```

---

## 10. Module 6 — Dental Module (Specialty)

### Design Principle

> The Dental Module is a **plugin** on top of the Core Clinical Engine. The core system (Encounter, Diagnosis, Procedure) is specialty-agnostic. The Dental Module adds dental-specific data structures (Teeth, Surfaces, Odontogram) that augment the core entities.

### Entities

#### DentalChart

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| patient_id         | UUID      | FK → Patient, unique | One chart per patient              |
| chart_type         | Enum      | adult/child          | Permanent or deciduous             |
| notes              | Text      | Optional             | General dental notes               |
| last_updated_at    | Timestamp | Auto                 |                                    |
| created_at         | Timestamp | Auto                 |                                    |

#### ToothRecord

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| dental_chart_id    | UUID      | FK → DentalChart     |                                    |
| tooth_number       | Integer   | Required (1-32 adult, 51-85 child) | Universal tooth numbering |
| status             | Enum      | present/missing/implant/impacted/unerupted | Tooth status |
| missing_detail     | Enum      | fresh_socket/closed_gap (opt.) | *v1.16* — only while `status` = missing; cleared when the status changes |
| mobility           | SmallInt  | Optional, 0–3        | *v1.16* — mobility recorded on the chart (rule 17) |
| mobility_recorded_at / mobility_recorded_by | Timestamp / UUID | Set with `mobility` | *v1.16* |
| ortho_appliance    | Enum      | bracket/band (opt.)  | *v1.16* — orthodontic marker (rule 18) |
| ortho_drift        | Enum      | mesial/distal (opt.) | *v1.16*                            |
| ortho_vertical     | Enum      | extrusion/intrusion (opt.) | *v1.16*                      |
| ortho_rotated      | Boolean   | Default false        | *v1.16*                            |
| notes              | Text      | Optional             |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### ToothCondition

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| tooth_record_id    | UUID      | FK → ToothRecord     |                                    |
| encounter_id       | UUID      | FK → Encounter (opt.)| When this was diagnosed            |
| condition          | Enum      | caries/fracture/abscess/periodontitis/erosion/other + *v1.2*: pulpitis/pulp_necrosis/periapical_lesion/root_caries/attrition/abrasion/abfraction/calculus/discoloration/resorption/retained_root + *v1.16*: crown_margin_leakage/filling_defect/open_contact/peri_implant_mucositis/peri_implantitis | Condition type |
| surfaces           | String[]  | Optional             | Affected surfaces (M,O,D,B,L,I)   |
| severity           | Enum      | mild/moderate/severe | *v1.16*: for `peri_implantitis` it is the disease severity (rule 16) |
| detail             | Enum      | ToothConditionDetail (opt.) | *v1.16* — allowed values per condition type (rule 14) |
| lesion_type        | Enum      | granuloma/cyst/abscess (opt.) | *v1.16* — `periapical_lesion` only |
| surface_details    | JSON      | Optional             | *v1.16* — `caries` only: `{ "<surface>": { "icdas": 0–6, "radiographic_depth": "E1"/"E2"/"D1"/"D2"/"D3" } }` for surfaces in `surfaces` |
| secondary          | Boolean   | Default false        | *v1.16* — `caries` only: at or under an existing restoration |
| under_crown        | Boolean   | Default false        | *v1.16* — `caries` only: under a crown |
| description        | Text      | Optional             |                                    |
| diagnosed_at       | Timestamp | Auto                 |                                    |
| resolved_at        | Timestamp | Optional             | When condition was treated         |
| status             | Enum      | active/treated/monitoring |                              |

#### ToothProcedure

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| tooth_record_id    | UUID      | FK → ToothRecord     |                                    |
| procedure_id       | UUID      | FK → Procedure       | Links to core procedure            |
| kind               | Enum      | DentalProcedureKind, default `other` | What was done to the tooth — drives the odontogram drawing (*v1.2*) |
| surfaces           | String[]  | Optional             | Surfaces treated                   |
| material           | String    | Optional             | Material used (e.g., "composite") — *v1.16*: free text kept for rows recorded before v1.16 and for `other` |
| material_code      | Enum      | DentalMaterial (opt.) | *v1.16* — the structured material; allowed values per kind (rule 15) |
| parapulpal_pin     | Boolean   | Default false        | *v1.16* — `filling` only                |
| covered_teeth      | Integer[] | Default []           | *v1.16* — removable and bar kinds only: every tooth the work spans (same arch, stored numbers); the row sits on the lowest of them |
| shade              | String    | Optional             | Shade code                         |
| notes              | Text      | Optional             |                                    |
| performed_at       | Timestamp | Auto                 |                                    |
| deleted_at         | Timestamp | Optional             | Set when the linked procedure's tooth number is cleared (soft delete; *v1.1*) |

> *v1.1 (feature 010)*: exactly one `ToothProcedure` per `procedure_id` (unique). Material, shade and
> notes are captured on the encounter procedure write as an optional `dental` object
> (`{ material, shade, notes, resolves_condition_ids }`) on `POST /encounters/:id/procedures` and
> `PUT /procedures/:id`; the listed conditions become `treated` (rule 5).
>
> *v1.2*: the `dental` object also carries `kind` (a `DentalProcedureKind`); when omitted it is taken
> from the procedure's service (`Service.dental_kind`, §12), else `other`.

### Dental-Specific Constants

#### Dental Procedure Kinds (*v1.2*)

```
filling, sealant, crown, veneer, inlay_onlay, root_canal, post_core,
extraction, implant, bridge_abutment, bridge_pontic, scaling, other
v1.16: crown_preparation, endo_dressing, root_filling_incomplete, apicoectomy,
       removable_partial_denture, removable_full_denture, healing_abutment,
       locator_attachment, bar_attachment, locator_overdenture, bar_overdenture
```

#### Condition Details (*v1.16*)

| Condition | `detail` values |
|---|---|
| `pulpitis` | reversible, irreversible |
| `periapical_lesion` | symptomatic_apical_periodontitis, asymptomatic_apical_periodontitis, condensing_osteitis (plus `lesion_type`) |
| `abscess` | acute_apical, chronic_apical |
| `resorption` | internal, external_cervical |
| `discoloration` | tetracycline, fluorosis, non_vital, extrinsic, other_cause |
| `root_caries` | active, arrested, active_cavitated |
| `filling_defect` | marginal, fracture, wear |
| every other type | none |

`caries` carries per-surface ICDAS (0–6) and radiographic depth (E1, E2, D1, D2, D3), `secondary` and `under_crown`
instead. `open_contact` uses the surfaces M or D only.

#### Dental Materials (*v1.16*)

| Kind | `material_code` values |
|---|---|
| `filling` | amalgam, composite, glass_ionomer, temporary |
| `inlay_onlay` | lithium_disilicate, gold, composite, zirconia, metal, metal_ceramic, temporary |
| `crown`, `bridge_abutment`, `bridge_pontic` | lithium_disilicate, gold, composite, zirconia, metal, metal_ceramic, telescopic, temporary |
| `veneer` | lithium_disilicate, composite, zirconia, temporary |
| `post_core` | fibre, metal |
| `removable_partial_denture`, `removable_full_denture`, `locator_overdenture`, `bar_overdenture` | acrylic, metal_framework |
| every other kind | none (free-text `material` allowed for `other`) |

Existing work is drawn on the odontogram by kind (surface fill for filling / sealant / inlay_onlay,
crown ring for crown / implant crown / pontic, buccal arc for veneer, pulp mark for root_canal /
post_core, a connector between neighbouring teeth of the same arch that both carry a bridge kind).

#### Tooth Numbering (Universal / FDI)

```
Adult (Permanent):  1-32  (Universal) / 11-48 (FDI)
Child (Deciduous):  A-T  (Universal) / 51-85 (FDI)
```

MVP uses Universal numbering with optional FDI mapping.

> *v1.1 (feature 010) — storage of `ToothRecord.tooth_number` (Integer)*: permanent teeth are stored as
> Universal 1–32; deciduous teeth, whose Universal labels A–T cannot be stored in an integer column,
> are stored as their FDI numbers 51–55, 61–65, 71–75, 81–85 (the "51–85 child" range above) and
> displayed as A–T in Universal mode. No other values are valid.

> *v1.2 — Palmer display*: the odontogram may also label teeth in Palmer (Zsigmondy) notation —
> quadrant + position 1–8 for permanent teeth, A–E for deciduous teeth. Palmer, like FDI, is a
> display option only; storage is unchanged.

> *v1.41 — one notation everywhere* (audit 2026-10-25 CLN-02, CLN-06): every tooth shown to a user — plan items, a
> visit's procedures and open plan items, findings, invoice lines, perio assessment reasons, printed reports — is in the
> reader's notation, never the stored number, and a tooth typed anywhere is typed in that notation. A printed record that
> shows teeth names its notation under the patient line; the report font has no Palmer brackets, so a Palmer reader's
> print uses FDI and says so.

#### Tooth Surfaces

```
M  = Mesial
O  = Occlusal
D  = Distal
B  = Buccal (Facial)
L  = Lingual (Palatal)
I  = Incisal
```

#### Chart Styles (*v1.9*)

The odontogram of rule 7 can be drawn in two **styles**. Each user chooses one (`chart_style`, §6 rule 9), and
it applies to every chart that user opens (patient profile, visit, *Pick on chart*). The default is Basic. Both
styles are views of the **same data** and change nothing that is stored.

| Style | Drawing |
|---|---|
| **Basic** | The occlusal (top-down) arch, the v1.0–v1.8 drawing, unchanged |
| **Advanced** | One column per tooth: a buccal **side view** of the whole tooth (crown and roots) plus a **five-surface top view** (M, D, B, L and O, or I on front teeth) on the crown side, with the tooth label |

**Advanced layout**
- The upper arch is above the lower arch. Upper roots point up and lower roots point down.
- Within an arch the patient's right is on the viewer's left, around a midline marked *patient's right / patient's
  left*. The order never mirrors with the interface language.
- Each tooth has the schematic shape of its type: incisors, canines, premolars and molars, with a typical number of
  roots. Left and right teeth are mirror images.
- Deciduous teeth use deciduous shapes and sit in their own row, in the column of the permanent successor (for
  example 53 under 13). Outside visits, a child-only chart shows the deciduous rows only; a mixed chart shows both.

**Advanced drawing rules.** Colours and precedence are those of the Basic style: open conditions only, active
over monitoring. Planned work (§11 rule 11) is drawn with the same shapes, dashed in the planned colour.

| Data | Advanced drawing |
|---|---|
| Condition with surfaces | Those surfaces on the top view, and on the side view where visible |
| Whole-tooth condition | The whole crown |
| `pulpitis`, `pulp_necrosis` | The pulp coloured |
| `periapical_lesion`, `abscess` | A lesion at each root tip |
| `root_caries`, `calculus` | A band at the tooth's neck |
| `resorption` | The root tinted |
| `retained_root` | A root stump with a ghost crown |
| `filling`, `sealant`, `inlay_onlay` | The treated surfaces |
| `crown`, `bridge_abutment` | A cap over the crown |
| `veneer` | A facing on the buccal surface |
| `root_canal` | The canal filled inside the roots |
| `post_core` | The canal filled, with a post |
| `implant` kind or status `implant` | A fixture in place of the roots |
| `bridge_pontic` | A crown without a root |
| `extraction`, `scaling`, `other` | The Basic style's generic marker |
| Bridge connector | Between neighbouring same-arch teeth with bridge kinds, as in the Basic style |
| Status `missing` | A faint ghost with a cross |
| Status `impacted`, `unerupted` | A dashed outline below the gum line |
| X-ray/photo marker (§16 rule 14) | As in the Basic style |

**v1.16 drawing additions** (both styles; Basic draws the crown-level part only):

| Data | Drawing |
|---|---|
| Caries ICDAS / radiographic depth | The surface fill gets stronger with depth (ICDAS 1–2 / 3–4 / 5–6; E1–E2 / D1 / D2–D3) |
| Caries `secondary` | A ring at the edge of the restoration on that surface |
| Caries `under_crown` | A band at the crown margin |
| `periapical_lesion` `lesion_type` | Lesion shape at the apex (granuloma round, cyst outlined, abscess filled) |
| `crown_margin_leakage` | A broken line at the crown margin |
| `filling_defect` | A broken edge on the filled surface |
| `open_contact` | A gap mark on the mesial or distal side |
| `peri_implant_mucositis` / `peri_implantitis` | Gum tint around the fixture / bone loss around the fixture by severity (Advanced) |
| `crown_preparation` | A prepared (reduced) crown outline until a crown is recorded on the tooth |
| `endo_dressing` / `root_filling_incomplete` | The canal partly filled (dressing hatched) |
| `apicoectomy` | The root tip cut off |
| `healing_abutment`, `locator_attachment`, `bar_attachment` | A cap / stud / bar on the fixture |
| Removable dentures and overdentures | A band across `covered_teeth` (dashed edge for removable) |
| `missing_detail` | `fresh_socket`: an open socket; `closed_gap`: the neighbours drawn closer, no ghost |
| Chart mobility | A small 1–3 mark next to the label |
| Orthodontic markers | A bracket or band on the crown, an arrow for drift / vertical change, a curved arrow for rotation (the `ortho` layer) |
| Material | Material colour/texture of the work, named in the legend and tooltip |

### Business Rules

1. A `DentalChart` is auto-created when a patient's first dental encounter occurs.
2. `chart_type` defaults to "adult" for patients aged >= 12.
3. Each tooth (1-32 for adult) gets a `ToothRecord` created automatically with default status "present".
4. When a dental procedure is performed (via Encounter -> Procedure), a `ToothProcedure` record is created linking it to the relevant tooth.
5. Conditions can be marked as "treated" when a corresponding procedure is completed.
6. The Dental Chart is a **living document** — it accumulates all historical conditions and treatments.
7. The Odontogram UI renders the visual tooth chart using the `ToothRecord`, `ToothCondition`, and `ToothProcedure` data — *v1.2*: existing work is drawn by `ToothProcedure.kind` (cancelled procedures are not drawn), and open `PlannedProcedure`s are drawn as *planned* (§11 rule 11).
   *v1.77*: In a visit, both chart styles show permanent and deciduous positions by default, including for existing charts. Positions without a tooth record are labelled unrecorded and are display-only. Opening the chart does not create or change tooth records.
8. *v1.2*: when a **completed** procedure of kind `extraction` is recorded on a tooth, the tooth's status becomes `missing`; of kind `implant`, it becomes `implant`. The status change is audited. Cancelling the procedure later does not revert the status (the dentist corrects it by hand), mirroring rule 5.
9. *v1.2*: one condition can be added to several teeth of the same chart in a single request (bulk add, whole-tooth — no surfaces); each created condition is audited individually and the request is all-or-nothing. *v1.7*: likewise one **status** can be set on several teeth of the same chart in a single all-or-nothing request (the patient must be active, as for one tooth); teeth already at that status are left unchanged, and each changed tooth is audited individually.
10. *v1.7*: during an encounter in progress, a condition that is active or monitored can be **treated** from the chart: the procedure form opens pre-filled with its tooth and surfaces, a suggested `DentalProcedureKind` (caries/root caries → filling, pulpitis/pulp necrosis/periapical lesion → root_canal, calculus → scaling, retained root → extraction, otherwise none) and the condition among those the procedure resolves (rule 5). Nothing is saved until the procedure is saved.
11. *v1.9*: the chart styles (*Chart Styles* above) are display-only views of the same data. Every chart action
    (select, add or edit a condition, bulk condition or status, *Treat*, *Plan*) behaves the same and saves the
    same data in both styles. On the Advanced style, clicking a surface of the top view selects the tooth and
    pre-fills that surface in the next *Add condition*.
12. *v1.9* — **Pick on chart**: tooth-number fields of the encounter procedure form, the planned-procedure form (one
    tooth) and the document upload/edit form (several teeth) offer choosing the teeth on a chart drawn in the
    user's style and notation.
    - One tooth: a click chooses it and returns to the form.
    - Several teeth: a click toggles a tooth, Shift adds a range, then the user confirms.
    - The picker returns the stored numbers of this section (Universal 1–32, FDI 51–85).
    - It shows the patient's teeth when the user may read the chart (`dental_chart:read`) and the chart exists;
      otherwise it shows a plain dentition, adult or child by rule 2, without reading or creating a chart.
    - *v1.53* (owner decision 2026-10-30): the picker opens on **Mixed** — permanent and primary teeth together, whatever
      the patient's age or chart type; teeth the chart has no record of are drawn blank and may be chosen (a service on one
      adds its record to the chart, as before). *Permanent* / *Primary* narrow the view. On a chart, the region buttons
      (*Upper*, *Lower*, …) pick only the teeth the chart has. The chart itself keeps its type (rules 2–3).
13. *v1.10* — **Add to chart**: a finding with tooth numbers, on an in-progress encounter, whose catalogue entry maps
    to a condition type or a tooth status, can be recorded on the patient's chart by a user with Dental Chart Write.
    - A condition mapping adds one active, whole-tooth condition per tooth, linked to the encounter, with the
      finding's severity (moderate when none). It uses rule 9's bulk condition.
    - A status mapping sets the status with rule 9's bulk status.
    - When any of the teeth is not on the chart, nothing is recorded and the missing teeth are named.
14. *v1.16* — **Condition detail**: `detail`, `lesion_type`, `surface_details`, `secondary` and `under_crown` are
    accepted only as listed in *Condition Details*; other values are refused per field. Conditions recorded before
    v1.16 have none and display as before.
15. *v1.16* — **Materials and combinations**: `material_code` must be allowed for the kind (*Dental Materials*). On a
    tooth with status `implant` only crown, bridge, healing abutment, attachment and overdenture kinds are accepted; on
    a `missing` tooth only `bridge_pontic` and removable kinds; on a tooth with an open `retained_root` condition only
    extraction and `post_core`. `covered_teeth` is required for removable and bar kinds, must be in one arch and
    must include the tooth the row sits on. Planned procedures (§11) are checked only for a valid kind — not against the tooth's current state (they describe future work) and they carry no material.
16. *v1.16* — **Peri-implant status**: `peri_implant_mucositis` and `peri_implantitis` are accepted only on a tooth
    with status `implant`; `peri_implantitis` severity is mild, moderate or severe.
17. *v1.16* — **Mobility on the chart**: `PUT /teeth/:id` may set `mobility` 0–3 (not on a missing tooth); the chart
    shows the most recent of the chart value and the last completed perio exam's value, with its date and source.
18. *v1.16* — **Orthodontic markers** are set through `PUT /teeth/:id` (Dental Chart Write) and audited like status.
19. *v1.16* — **Contradiction warnings**: saving work or a condition that contradicts the tooth (a filling, root canal
    or caries on a missing tooth; `crown_margin_leakage` with no crown on the tooth; mobility 3 on an implant) succeeds
    and returns `warnings` (translation keys) that the client shows; only rule 15's combinations are refused.
20. *v1.16* — **Presets** use the existing actions after a confirmation that lists affected teeth: primary / mixed
    dentition change the chart's tooth records as `chart_type` and §10 rule 3 allow; edentulous upper or lower sets
    the arch's non-implant teeth to `missing` through rule 9's bulk status; prosthetic-span presets add planned items
    to a draft plan the user picks through §11's bulk planning. Nothing is deleted.
21. *v1.16* — **Rule table for chart-derived suggestions** (§9 rule 22): a published table maps a condition and its
    detail to an ICD-10-CM code of the catalogue (for example caries ICDAS 1–2 → enamel caries, ICDAS 3–6 or D1–D3 →
    dentine caries, root caries → root caries, pulpitis reversible / irreversible, pulp necrosis, symptomatic /
    asymptomatic apical periodontitis, acute / chronic apical abscess, retained root, calculus, attrition, abrasion,
    erosion, resorption; missing teeth → the partial-loss codes). Peri-implant conditions and conditions without a
    code produce no suggestion. The table is kept with the feature and checked by reference cases.
22. *v1.16* — **Display-only aids**: keyboard navigation (arrow keys in reading order, Enter/Space, Escape), touch
    (tap menu, long press, pinch zoom 50–300 %, arch switch), status quick filters, hidden wisdom teeth (a wisdom
    tooth with any record or selected is always shown), the written summary by jaw / quadrant / sextant, the
    *Planned changes* list (per tooth, existing state → state after open plans) and the pulp / bone / ortho layers
    change nothing that is stored.

### API Endpoints

```
GET    /api/v1/patients/:id/dental-chart             # Get dental chart
POST   /api/v1/patients/:id/dental-chart             # Initialize dental chart
PUT    /api/v1/dental-charts/:id                      # Update dental chart metadata

GET    /api/v1/dental-charts/:id/teeth                # Get all teeth records
PUT    /api/v1/teeth/:id                              # Update tooth status (v1.16: + missing_detail, mobility, orthodontic markers — rules 17–18)
POST   /api/v1/teeth/:id/conditions                   # Add tooth condition
POST   /api/v1/dental-charts/:id/conditions/bulk      # Add one condition to several teeth (v1.2)
POST   /api/v1/dental-charts/:id/teeth/status/bulk    # Set one status on several teeth (v1.7, rule 9)
PUT    /api/v1/tooth-conditions/:id                    # Update tooth condition

GET    /api/v1/teeth/:id/procedures                    # Get tooth procedure history
```

### Periodontal Charting (*v1.12*)

A periodontal exam records pocket depths and related findings for the **permanent** teeth of one patient on one
date. Exams are kept as a dated history and compared over time. They are independent of `ToothCondition`: no
condition is created from an exam.

#### PerioExam

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| encounter_id       | UUID      | FK → Encounter (opt.) | Visit it was recorded in (same patient, not cancelled) |
| examiner_id        | UUID      | FK → User            | The examining provider             |
| exam_date          | Date      | Required, default today |                                 |
| status             | Enum      | draft/completed      | See §18                            |
| exam_type          | Enum      | initial/re_evaluation/maintenance/custom, default initial | *v1.16* — rule P14 |
| exam_type_label    | String    | Required when custom, max 60 | *v1.16*                    |
| indices            | String[]  | Maintained by the server | *v1.16* — index sets with at least one value: plaque, pi_gi, implant_indices, recession (rule P10) |
| notes              | Text      | Optional             |                                    |
| summary            | JSON      | Set on completion    | Snapshot of rule P6's figures (*v1.16*: + rule P11's)      |
| completed_at / completed_by | Timestamp / UUID | Set on completion |                        |
| was_completed      | Boolean   | Default false        | True once ever completed (blocks deletion) |
| deleted_at         | Timestamp | Optional             | Soft delete (never-completed drafts only) |
| created_at / updated_at | Timestamp | Auto          |                                    |

#### PerioToothReading

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| perio_exam_id      | UUID      | FK → PerioExam       |                                    |
| tooth_number       | Integer   | 1–32 (Universal); unique per exam | Permanent teeth only    |
| skipped            | Boolean   | Default false        | Not examined (missing, not erupted…) |
| implant            | Boolean   | Default false        | Preset from the chart's `implant` status; no furcation |
| mobility           | SmallInt  | Optional, 0–3        |                                    |
| furcation_b / furcation_l / furcation_m / furcation_d | SmallInt | Optional, 0–3; only entrances of rule P3 | Furcation grade per entrance |
| implant_status     | Enum      | healthy/mucositis/peri_implantitis/treated (opt.) | *v1.16* — implant readings only (rule P13) |
| phenotype          | Enum      | thin/medium/thick (opt.) | *v1.16* — gingival phenotype (rule P12) |
| ktw_b / ktw_l      | SmallInt  | Optional, 0–15 mm    | *v1.16* — keratinised tissue width, buccal / lingual |
| miller_b / miller_l | SmallInt | Optional, 1–4        | *v1.16* — Miller recession class   |
| cej_visible_b / cej_visible_l | Boolean | Optional    | *v1.16*                            |
| step_b / step_l    | Boolean   | Optional             | *v1.16* — cervical step (wedge-shaped defect) |
| copied_layers      | String[]  | Default []           | *v1.16* — layers copied from an earlier exam and not changed since (rule P18) |
| notes              | Text      | Optional             | *v1.16*: entered from the grid as the tooth's short note |
| updated_at         | Timestamp | Auto                 |                                    |

#### PerioSite

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| tooth_reading_id   | UUID      | FK → PerioToothReading |                                  |
| site               | Enum      | mb/b/db/ml/l/dl; unique per tooth reading | Mesio-buccal … disto-lingual (lingual = palatal on upper teeth) |
| probing_depth      | SmallInt  | Optional, 0–15 mm    |                                    |
| gingival_margin    | SmallInt  | Optional, −5 to +10 mm | Positive = recession (margin apical to the CEJ) |
| bleeding           | Boolean   | Nullable, no default | Bleeding on probing; *v1.61.4* null = not recorded yet, false = recorded none |
| suppuration        | Boolean   | Default false        |                                    |
| plaque             | Boolean   | Optional (null = not assessed) | *v1.16* — O'Leary plaque  |
| plaque_index       | SmallInt  | Optional, 0–3        | *v1.16* — Silness–Löe              |
| gingival_index     | SmallInt  | Optional, 0–3        | *v1.16* — Löe–Silness              |
| mpi / mbi          | SmallInt  | Optional, 0–3        | *v1.16* — Mombelli modified plaque / bleeding index, implant readings only |

#### Rules

- **P1**: an exam covers the 32 permanent teeth. It starts with teeth that are `missing` on the patient's chart
  skipped, or with none skipped when there is no chart; no chart is created. Any tooth may be skipped or
  un-skipped. Implants are measured like teeth, with no furcation.
- **P2**: clinical attachment level = probing depth + gingival margin, computed per site where both exist. It is
  never stored.
- **P3**: furcation entrances are:

  | Tooth | Entrances |
  |---|---|
  | Upper molars | B, M, D (mesio- and disto-palatal) |
  | Lower molars | B, L |
  | Upper first premolars | M, D |

  Other teeth and entrances are refused.
- **P4**: a tooth and its six sites are saved together, in one audited write, when entry moves past the tooth. The
  last write wins per tooth.
- **P5**: entry follows the probing order: upper buccal from patient-right to patient-left, upper palatal back,
  lower lingual from patient-left to patient-right, lower buccal back. Skipped teeth are passed over.
- **P6** — **Summary** over measured sites:
  - bleeding on probing %;
  - mean probing depth and mean attachment level;
  - sites with probing depth ≥ 4 mm and ≥ 6 mm;
  - teeth with mobility ≥ 1;
  - teeth with any furcation ≥ 1;
  - teeth measured.
- **P7**: completing an exam fixes its summary, sets `completed_at`/`completed_by`/`was_completed` and makes it
  read-only. It then appears in the patient timeline (§7) for Perio Chart readers. Only drafts that were never
  completed can be deleted (soft).
- **P8**: Owner/Admin (Perio Chart *Reopen*) may reopen a completed exam to draft. The reopen is audited, with the
  previous summary in the audit entry, and completing again fixes a new summary.
- **P9**: two exams of the same patient can be compared per site. The probing-depth change is shown, and changes of
  ≥ 2 mm are flagged worse or better. Attachment-level changes are shown but not flagged.

*v1.16 rules*:

- **P10 — Index sets**: plaque (`plaque` per site), pi_gi (`plaque_index`, `gingival_index` per site), implant_indices
  (`mpi`, `mbi`, implant readings only) and recession (rule P12) may be recorded on any exam. `indices` lists the
  sets that hold at least one value. Which rows the grid shows is a user preference (§6 rule 9); hiding a row never
  deletes values.
- **P11 — Summary additions**: plaque % = sites with plaque ÷ sites assessed for plaque; mean plaque index, mean
  gingival index, mean mPI and mBI over assessed sites; recession sites = sites with gingival margin > 0. A figure
  with no assessed site is *not recorded* (null), never 0.
- **P12 — Recession set**: recession (mm) is the gingival margin where it is > 0 — it is never typed twice. Per side
  (buccal, lingual): keratinised tissue width 0–15 mm, Miller class 1–4, CEJ visible, step. Per tooth: phenotype.
  The **Cairo type** per side is computed, never stored: RT1 when the interproximal attachment level (the larger of
  that side's mesial and distal sites) is 0; RT2 when it is > 0 and ≤ the mid-site attachment level; RT3 when it is
  greater. It needs the three sites of that side.
- **P13 — Implants**: `implant_status`, `mpi` and `mbi` are accepted on implant readings only.
- **P14 — Exam type**: initial, re-evaluation, maintenance or custom with a label; shown wherever the exam is listed.
  *v1.61.5* (audit F-019): a new exam started with no type given is *Initial* for a patient with no completed exam, a
  *Re-evaluation* after a completed Initial, and *Maintenance* after any other (judged by the latest completed exam by date;
  drafts and deleted exams do not count); a type that is given always wins and can be changed on the exam (planner decision 2026-11-03; the owner may revisit it in the clinical review).
- **P15 — Probing order**: per user (§6 rule 9). `standard` is rule P5. `bern` is upper buccal right → left, upper
  palatal left → right, lower buccal left → right, lower lingual right → left (the patient's sides; research
  confirms it against the reference). `right_to_left` takes every segment from the patient's right to left. `custom`
  lists the eight segments (four quadrants × buccal / oral) each once with a direction. Skipped teeth are passed
  over in every order.
- **P16 — Entry mode**: `passes` (all depths of a segment, then its margins — v1.12's behaviour) or `pairs` (margin
  then depth at each site). Neither changes what is saved (rule P4).
- **P17 — Voice dictation**: offered only when the organisation's `voice_dictation_enabled` is true, the user's
  `voice_dictation` preference is on and the browser supports speech recognition. Dictated values follow the same
  ranges and saves as typed ones; commands: a number, *bleeding*, *pus*, *plaque*, *skip*, *next tooth*,
  *tooth NN site*, *undo*, *stop*. The control states that the browser's speech service may send audio to its
  vendor. The system never sends patient identifiers to it.
- **P18 — Copy from a previous exam**: on a draft, `POST /perio-exams/:id/copy` copies chosen layers — skipped teeth
  and implants, mobility, furcation, depths, margins, bleeding, plaque — from the patient's last completed exam (or a
  named completed exam of the same patient). A layer is copied only when it holds no value on the draft. Copied
  layers are listed in each reading's `copied_layers` until a value of that layer changes on that tooth.
  `DELETE /perio-exams/:id/copy?layers=…` clears the values that are still marked copied. Teeth skipped on the
  source are left empty. Audited.
- **P19 — Periodontal assessment (2018 classification)**: on completion an assessment is suggested from the exam,
  with the measurement and rule behind each value:
  - *Diagnosis*: periodontitis when interdental attachment loss is detectable at ≥ 2 non-adjacent teeth, or buccal /
    oral attachment level ≥ 3 mm with probing depth > 3 mm at ≥ 2 teeth; otherwise gingivitis when bleeding ≥ 10 %;
    otherwise health.
  - *Stage* (Tonetti, Greenwell & Kornman 2018; the highest indicated): worst interdental attachment loss 1–2 mm I,
    3–4 mm II, ≥ 5 mm III; bone loss (the radiographic value when entered, else estimated as worst attachment loss ÷
    the average root length of that tooth type) < 15 % I, 15–33 % II, > 33 % III; teeth lost to periodontitis ≤ 4
    III, ≥ 5 IV. Complexity raises the stage: maximum depth ≥ 6 mm or furcation ≥ 2 → at least III; mobility ≥ 2 or
    fewer than 20 remaining teeth → IV.
  - *Extent*: molar-incisor pattern when only molars and incisors are involved; otherwise localised when < 30 % of
    teeth are involved, else generalised.
  - *Grade*: starts at B. Bone loss % ÷ age < 0.25 A, 0.25–1.0 B, > 1.0 C; smoking < 10 a day or diabetes with
    HbA1c < 7.0 % at least B; smoking ≥ 10 a day or HbA1c ≥ 7.0 % C. Without bone loss or age the grade stays B
    (raised by risk factors) and the reason says which input was missing.
  - *Health and gingivitis* (Chapple et al. 2018): health when bleeding < 10 % and no site > 3 mm; gingivitis when
    bleeding ≥ 10 % and no site > 3 mm (localised 10–30 %, generalised > 30 %). *v1.61.4* (audit CLN-05, decision D12):
    both need bleeding **recorded** (yes or no) on every probed site - an unrecorded bleeding is not "no bleeding". Otherwise
    nothing is suggested and the missing input *bleeding* is named. The entry grid records bleeding in three states (click:
    bleeding, again: none, again: bleeding; clearing a cell = not recorded) and *No bleeding on the other N probed sites*
    records none on every probed site with nothing entered. Migration: exams with no bleeding mark anywhere read as not recorded.
  - A diagnosis or stage whose inputs are missing (too few measured teeth) is not suggested; the missing input is
    named.
  - The clinician records the risk factors (they live on the assessment, pre-filled from the patient's previous
    one), then confirms or overrides each value; an override needs a reason; suggested and confirmed values are both
    kept. Reopening the exam returns the assessment to *suggested*, keeping the confirmed values for review.
  - A confirmed periodontitis or gingivitis can be added to an encounter's findings as a confirmed diagnosis with
    the mapped catalogue code (stage I slight, II moderate, III–IV severe; localised K05.31x, generalised or
    molar-incisor K05.32x; gingivitis K05.10).
- **P20 — Recall interval** (Ramseier et al. 2019, as published by perio-tools): the share of sites (present
  natural teeth × 6) with depth ≥ 4, ≥ 5 and ≥ 6 mm is compared with the limits below; each column gives the longest
  interval whose limit is met and the suggestion is the shortest of the three (never under 3 months):

  | Interval | ≥ 4 mm | ≥ 5 mm | ≥ 6 mm |
  |---|---|---|---|
  | 3 months | ≤ 30 % | ≤ 20 % | ≤ 4 % |
  | 4 months | ≤ 20 % | ≤ 10 % | ≤ 3 % |
  | 6 months | ≤ 20 % | ≤ 6 % | ≤ 2 % |
  | 9 months | ≤ 10 % | ≤ 4 % | ≤ 1 % |
  | 12 months | ≤ 10 % | ≤ 2 % | ≤ 1 % |

  The suggestion is then shortened by exactly one step (never under 3) when any of these holds: smoker, diabetes,
  any furcation ≥ 2, bleeding > 23 % (non-smoker) or > 16 % (smoker). The clinician picks the interval;
  `next_recall_date` = exam date + interval. Recall rows appear in feature 020's follow-up list.
- **P21 — Stability report**: plaque %, bleeding %, sites ≥ 6 mm and furcations ≥ 2 against fixed targets (plaque
  < 20 %, bleeding < 20 %, no site ≥ 6 mm, no furcation ≥ 2), printable for the patient in English or Arabic.
- **P22 — Graph, history and comparison**: the graph fills the pocket between the margin line and the attachment
  level line and draws implants; it may be mirrored (preference). In a comparison a site is *improved* when its
  depth is ≥ 2 mm shallower, *worse* when ≥ 2 mm deeper, else *stable*; a **closed pocket** is a site now ≤ 4 mm
  without bleeding that was ≥ 5 mm, or 4 mm with bleeding; *sites needing treatment* are those ≥ 5 mm, then 4 mm
  with bleeding, deepest first. The history (`GET /patients/:id/perio-history`) returns every completed exam's
  summary, assessment and per-site values for the heatmap, the consecutive-bleeding marks (2, 3, 4 exams in a row)
  and the time-lapse; each exam after the first is marked early, on time (± 30 days) or late against the interval
  chosen at the exam before.
- **P23 — Microbiology**: a patient's samples (`MicrobiologySample`) hold counts for a fixed panel of 12 —
  *Aggregatibacter actinomycetemcomitans*, *Porphyromonas gingivalis*, *Tannerella forsythia*, *Treponema
  denticola*, *Prevotella intermedia*, *Parvimonas micra*, *Fusobacterium nucleatum*, *Campylobacter rectus*,
  *Eubacterium nodatum*, *Eikenella corrodens*, *Capnocytophaga* spp. and total bacterial load — each 0 or an
  exponent 1–9 (×10ⁿ). Two samples can be compared. Samples are soft-deleted. *v1.61.5* (audit F-005, decision D20): the
  card in the Periodontal tab *Corrects* the selected sample (the same form, filled in) and *Deletes* it after a
  confirmation, for anyone holding Microbiology Write; both are audited.
- **P24 — Research figures** (Perio Chart *Analyze*):
  - *Surface areas* of a completed exam: total attachment surface from published average root surface areas per tooth
    type, the lost surface (attachment level ÷ average root length per site share) and the inflamed surface (bleeding
    sites' share), in cm² and %; implants estimated separately. A 3D model is drawn in the browser and downloadable
    as glTF.
  - *Calibration* of two exams of the same patient by different examiners: intraclass correlation (two-way, absolute
    agreement, single measures) for depth, margin and attachment level, Bland–Altman (mean difference ± 1.96 SD), the
    ten largest differences and a breakdown by jaw and tooth type; exams more than 7 days apart carry a warning;
    two exams by the same examiner are refused.
  - *Change statistics* of two exams: before/after depth distribution, Pearson correlation of depth change with
    bleeding change, and a 2 × 2 chi-square of depth improvement against bleeding resolution.

#### PeriodontalAssessment (*v1.16*)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| perio_exam_id      | UUID      | FK → PerioExam, unique | One per exam                     |
| patient_id / branch_id | UUID  | FK                   |                                    |
| status             | Enum      | suggested/confirmed  | See §18                            |
| suggested          | JSON      | Set on completion    | Suggested diagnosis, stage, extent, grade, recall interval, reasons, missing inputs (rules P19–P20) |
| diagnosis          | Enum      | health/gingivitis/periodontitis (opt.) | Confirmed         |
| stage              | Enum      | stage_1/stage_2/stage_3/stage_4 (opt.) | Confirmed         |
| extent             | Enum      | localized/generalized/molar_incisor (opt.) | Confirmed     |
| grade              | Enum      | grade_a/grade_b/grade_c (opt.) | Confirmed                 |
| override_reasons   | JSON      | Optional             | Reason per overridden value        |
| smoking            | Enum      | none/under_10/ten_or_more (opt.) | Risk factor             |
| diabetes           | Enum      | none/hba1c_under_7/hba1c_7_or_more (opt.) | Risk factor   |
| hba1c / hba1c_date | Decimal / Date | Optional, 3.0–20.0 % |                                |
| teeth_lost_perio   | SmallInt  | Optional, 0–32       |                                    |
| bone_loss_pct      | SmallInt  | Optional, 0–100      | Radiographic value, when entered   |
| recall_interval_months | SmallInt | 3/4/6/9/12 (opt.) | Chosen interval                    |
| next_recall_date   | Date      | Optional             | Exam date + chosen interval        |
| confirmed_at / confirmed_by | Timestamp / UUID | Optional |                              |
| created_at / updated_at | Timestamp | Auto          |                                    |

#### MicrobiologySample (*v1.16*)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| patient_id / branch_id | UUID  | FK                   |                                    |
| sample_date        | Date      | Required             |                                    |
| sites              | String    | Optional, max 200    | Teeth / sites sampled              |
| laboratory         | String    | Optional, max 120    |                                    |
| counts             | JSON      | Required             | Panel code → 0 or exponent 1–9 (rule P23) |
| notes              | Text      | Optional             |                                    |
| recorded_by        | UUID      | FK → User            |                                    |
| deleted_at         | Timestamp | Optional             | Soft delete                        |
| created_at / updated_at | Timestamp | Auto          |                                    |

#### API Endpoints

```
GET    /api/v1/patients/:id/perio-exams               # List a patient's exams (summary figures)
POST   /api/v1/patients/:id/perio-exams               # Start a draft (encounter_id?, exam_date?, examiner_id?)
GET    /api/v1/perio-exams/:id                        # Exam with teeth, sites, computed values
PUT    /api/v1/perio-exams/:id                        # Update draft header (date, examiner, notes, encounter link)
PUT    /api/v1/perio-exams/:id/teeth/:toothNumber     # Save one tooth + its six sites (rule P4)
POST   /api/v1/perio-exams/:id/complete               # Draft → completed (rule P7)
POST   /api/v1/perio-exams/:id/reopen                 # Completed → draft (rule P8)
DELETE /api/v1/perio-exams/:id                        # Soft-delete a never-completed draft
POST   /api/v1/perio-exams/:id/copy                   # v1.16 — copy layers from a completed exam (rule P18)
DELETE /api/v1/perio-exams/:id/copy                   # v1.16 — clear still-copied layers (rule P18)
GET    /api/v1/perio-exams/:id/assessment             # v1.16 — suggested / confirmed assessment (rule P19)
PUT    /api/v1/perio-exams/:id/assessment             # v1.16 — risk factors, confirm / override, recall (rules P19–P20)
GET    /api/v1/patients/:id/perio-history             # v1.16 — all completed exams for history views (rule P22)
GET    /api/v1/patients/:id/microbiology-samples      # v1.16 — rule P23
POST   /api/v1/patients/:id/microbiology-samples      # v1.16
PUT    /api/v1/microbiology-samples/:id               # v1.16
DELETE /api/v1/microbiology-samples/:id               # v1.16 — soft delete
GET    /api/v1/perio-exams/:id/surface-areas          # v1.16 — research figures (rule P24, Analyze)
GET    /api/v1/perio-analytics/calibration            # v1.16 — ?exam_a=&exam_b= (rule P24, Analyze)
GET    /api/v1/perio-analytics/change                 # v1.16 — ?exam_a=&exam_b= (rule P24, Analyze)
```

### Clinical Data Exchange and Reports (*v1.16*)

- **X1 — Export**: a patient's dental chart and periodontal exams are exported as HL7 FHIR R4 (a Bundle: tooth
  records, conditions and work as Observations / Conditions / Procedures whose body site carries the tooth in ADA
  Universal notation (`http://terminology.hl7.org/CodeSystem/ADAUniversalToothDesignationSystem`) and in ISO 3950
  (FDI) notation — deciduous included — and each exam's readings as LOINC Observations (panel 86603-8; probing depth
  32910-2, recession 32911-0, attachment level 32912-8, bleeding 85272-3, furcation 34015-8, mobility 34005-9)), a single exam as JSON, and lists as CSV
  or Excel. Exports with identifiers need Clinical Data *Export*; anonymised exports need Clinical Data *Export
  anonymised* (own patients for doctors). **Anonymising** removes names, patient number, national ID, phone numbers,
  email, address, emergency contact and every free-text note, and reduces the birth date to the year. *v1.63.5* (audit C4-20,
  finish plan 2026-10-31 phase 5): what remains - sex, birth year, the clinical content - is **pseudonymised, not anonymous**, and the
  screens and files say so (*Export pseudonymised*, a note under the toggle, the FHIR Bundle's `meta.security` code `PSEUDED`);
  the file number of the old system, tags and occupation are on the removed list, and **every date of one anonymised FHIR
  export moves by the same random number of days (1-180, either way)**, so intervals survive and exact days do not.
- **X2 — Cohort export** (several patients, Clinical Data *Export cohort*): always anonymised; filters by date range
  and exam type. *v1.61.5* (audit F-004, decision D20): the file holds clinical content, one data set at a time -
  *chart* (every tooth condition and procedure dated in the range: tooth in both notations, condition or kind, severity,
  surfaces, status), *perio* (one row per probed site of every completed exam dated in the range: tooth in both
  notations, mobility, site, probing depth, recession, bleeding; optional `exam_type`), *stability* (one row per completed
  exam with the figures stored at completion; optional `exam_type`). Each row carries the pseudonym of its patient
  (one per patient inside one file, new in the next file), the birth year and the sex; an event is dated by its month,
  never its day; no name, number, phone, address or free text. The range is the clinic's own calendar days (first day from its start, last day to its end,
  in the organisation's time zone; a perio exam date is a plain date, both days included). The audit entry records the kind, the format, the patient
  count and the row count.
- **X3 — QR code**: a periodontal exam's anonymised readings, encoded compactly so one code holds a full mouth.
- **X4 — Import** (Clinical Data *Import*): a FHIR R4 file for one patient is read into a **preview**
  (`ClinicalImport`); a warning is shown when its patient identifiers do not match. Only the items the user accepts
  are created — conditions, work and periodontal exams (as completed exams with the import date) — each marked as
  imported (`clinical_import_id`). Imported work has no encounter procedure: `ToothProcedure.procedure_id` may be
  empty only when `clinical_import_id` is set (the one-row-per-procedure rule of v1.1 applies to the rest).
  Nothing existing is changed. Items that cannot be mapped are listed with the
  reason. Applying and discarding are audited.
- **X5 — Reports**: PDF reports of the dental chart, a periodontal exam (graph, readings, summary, assessment,
  recall, optional comparison), a visit, and the stability report (rule P21) are produced in the browser from data
  the user may read, in the interface language and direction, with the chart never mirrored; PNG and SVG images of
  the chart and the perio graph likewise. Producing one records an audit entry (`POST /report-events`). *Save to
  documents* uploads it as a Document of category `report` (§16), linked to the encounter when produced from one.
- **X6 — Audit**: every export (format, patients, anonymised or not), import, report and image is audited.

#### ClinicalImport (*v1.16*)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| patient_id / branch_id | UUID  | FK                   |                                    |
| imported_by        | UUID      | FK → User            |                                    |
| file_name          | String    | Required             |                                    |
| format             | Enum      | fhir_r4              |                                    |
| status             | Enum      | previewed/applied/discarded | See §18                     |
| items              | JSON      | Required             | Parsed items with accepted flag and result |
| applied_at         | Timestamp | Optional             |                                    |
| created_at         | Timestamp | Auto                 |                                    |

Records created by an import carry `clinical_import_id` (tooth conditions, tooth procedures, perio exams).

```
GET    /api/v1/patients/:id/clinical-export           # ?format=fhir|csv|xlsx&parts=chart,perio&anonymise= (X1)
GET    /api/v1/perio-exams/:id/export                 # ?format=json|qr&anonymise= (X1, X3)
POST   /api/v1/clinical-exports/cohort                # Anonymised CSV / Excel of several patients (X2)
POST   /api/v1/patients/:id/clinical-imports          # Upload a FHIR file → preview (X4)
POST   /api/v1/clinical-imports/:id/apply             # Create the accepted items (X4)
POST   /api/v1/clinical-imports/:id/discard           # Discard the preview (X4)
POST   /api/v1/report-events                          # Audit a produced report or image (X5)
```

---

## 11. Module 7 — Treatment Plans

### Entities

#### TreatmentPlan

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| provider_id        | UUID      | FK → User (provider) | Created by                         |
| encounter_id       | UUID      | FK → Encounter (opt.)| Originated from encounter          |
| plan_number        | String    | Unique, auto-gen     | e.g., "TP-00001"                   |
| title              | String    | Required             | Plan title                         |
| description        | Text      | Optional             | Plan description                   |
| status             | Enum      | draft/presented/accepted/in_progress/completed/cancelled |  |
| total_estimated    | Decimal   | Computed             | Sum of all planned procedure costs |
| total_discount     | Decimal   | Default: 0           | Plan-level discount                |
| total_final        | Decimal   | Computed             | total_estimated - total_discount   |
| notes              | Text      | Optional             |                                    |
| presented_at       | Timestamp | Optional             | When presented to patient          |
| accepted_at        | Timestamp | Optional             | When patient accepted              |
| acknowledgment_method | Enum   | verbal/signed (opt.) | *v1.3* — how the patient acknowledged the plan (rule 3); set on accept |
| acknowledgment_note | Text     | Optional             | *v1.3* — e.g. who witnessed a verbal acceptance |
| acknowledgment_document_id | UUID | FK → Document (opt.) | *v1.7* — the signed consent form filed on a *signed* acceptance (rule 3) |
| completed_at       | Timestamp | Optional             | When all procedures done           |
| cancelled_at       | Timestamp | Optional             | *v1.3* — when the plan was cancelled |
| cancel_reason      | Text      | Optional             | *v1.3* — required when cancelling  |
| pricing_mode       | Enum      | per_session/fixed_plan, default per_session | *v1.57* — how the plan is priced; chosen when the plan is accepted; every plan accepted before v1.57 stays per session (no re-pricing) |
| expected_session_count | SmallInt | Optional, 1–50 | *v1.56* — the doctor's estimate of the visits the plan needs (empty = not estimated); never changes prices, status or completion |
| session_count_reason, session_count_changed_at, session_count_changed_by | Text, Timestamp, UUID | Optional | *v1.56* — the latest change of the estimate: the medical reason, when and by whom |
| amends_plan_id     | UUID      | FK → TreatmentPlan (opt.) | *v1.3* — the plan this one amends (§21 Treatment Plan edge case 2, rule 14) |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### PlanAgreement (*v1.57*)

| Field | Type | Constraints | Notes |
|---|---|---|---|
| id | UUID | PK | |
| treatment_plan_id | UUID | FK → TreatmentPlan | |
| version | SmallInt | ≥ 1, unique per plan | 1 at acceptance for both modes; later versions by amendment or an approved extra cost (058) |
| pricing_mode | Enum | per_session / fixed_plan | per session records the plan total as a reference only |
| agreed_total | Decimal(13,3) | ≥ 0, at the clinic currency's digits | net of VAT; may differ from the items' sum |
| currency | String(3) | | snapshot |
| billing_schedule | Enum | full / by_phase — set exactly when the mode is fixed_plan | |
| phase_amounts | JSON | `[{ phase_id, amount }]` — set exactly when the schedule is by_phase; adds up to `agreed_total` | |
| vat_snapshot | JSON | | the clinic's VAT settings of the day |
| accepted_by, accepted_at, reason, superseded_at | | | reason for version ≥ 2; the live agreement has no `superseded_at` |

#### AdditionalCostRequest (*v1.58*)

| Field | Type | Constraints | Notes |
|---|---|---|---|
| id | UUID | PK | |
| treatment_plan_id | UUID | FK → TreatmentPlan | plan accepted or in progress |
| encounter_id | UUID | FK, optional | the visit it was raised in |
| kind | Enum | extra_session / extra_procedure / other | |
| service_id, tooth_number, description | | optional | |
| clinical_reason | Text | 3–1000 chars | the medical reason |
| proposed_amount | Decimal(13,3) | > 0, at the clinic currency's digits | net of VAT |
| status | Enum | pending_patient_consent / pending_financial_approval / approved / rejected / withdrawn / expired | compare-and-set on every change |
| requested_by, requested_at | | | |
| consent_outcome, consent_given_by, consent_giver_name, consent_method, consent_document_id, consent_recorded_by, consent_recorded_at | | all set together | who consented (patient or guardian + name), how (in person / phone / signed document), the recorder and when — the recorder is never the consenter |
| financial_decision, financial_note, decided_by, decided_at | | | |
| expires_at | Timestamp | consent + 30 days | |
| withdrawn_by, withdrawn_at, planned_procedure_id, plan_agreement_id | | | what the approval created |

#### TreatmentPhase

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| treatment_plan_id  | UUID      | FK → TreatmentPlan   |                                    |
| phase_number       | Integer   | Required             | Order (1, 2, 3...)                 |
| name               | String    | Required             | e.g., "Phase 1 — Initial"         |
| description        | Text      | Optional             |                                    |
| status             | Enum      | pending/in_progress/completed | *v1.3*: derived from its planned procedures |
| sort_order         | Integer   | Required             | Display order                      |
| created_at         | Timestamp | Auto                 | *v1.3*                             |
| updated_at         | Timestamp | Auto                 | *v1.3*                             |
| deleted_at         | Timestamp | Optional             | *v1.3* — soft delete (removal from a draft plan) |

#### PlannedProcedure

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| treatment_phase_id | UUID      | FK → TreatmentPhase  |                                    |
| service_id         | UUID      | FK → Service (opt.)  | *v1.3*: optional — a standalone item needs `name` and `estimated_price` (as procedures, §9) |
| provider_id        | UUID      | FK → User (opt.)     | Assigned provider                  |
| tooth_number       | Integer   | Optional             | For dental                         |
| tooth_surfaces     | String[]  | Optional             |                                    |
| dental_kind        | Enum      | DentalProcedureKind (opt.) | *v1.2* — pre-filled from `Service.dental_kind`; drives the planned drawing (§10) |
| name               | String    | Required             | Procedure name                     |
| estimated_price    | Decimal   | Required             |                                    |
| discount           | Decimal   | Default: 0           |                                    |
| final_price        | Decimal   | Computed             |                                    |
| status             | Enum      | planned/scheduled/completed/cancelled |                   |
| scheduled_date     | Date      | Optional             | When it's scheduled                |
| completed_date     | Date      | Optional             | When it was completed              |
| procedure_id       | UUID      | FK → Procedure (opt.)| Link to actual procedure record    |
| notes              | Text      | Optional             |                                    |
| sort_order         | Integer   | Required             | Display order within phase         |
| source_planned_procedure_id | UUID | FK → PlannedProcedure (opt.) | *v1.3* — on an amendment's copy, the original item it was copied from (rule 14) |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |
| deleted_at         | Timestamp | Optional             | *v1.3* — soft delete (removal from a draft plan) |

### Treatment Plan Status State Machine

```
┌─────────┐    ┌────────────┐    ┌──────────┐    ┌─────────────┐    ┌───────────┐
│  Draft  ├───►│ Presented  ├───►│ Accepted ├───►│ In Progress ├───►│ Completed │
└────┬────┘    └─────┬──────┘    └────┬─────┘    └──────┬──────┘    └───────────┘
     │               │               │                  │
     ▼               ▼               ▼                  ▼
┌───────────┐  ┌───────────┐  ┌───────────┐     ┌───────────┐
│ Cancelled │  │ Cancelled │  │ Cancelled │     │ Cancelled │
└───────────┘  └───────────┘  └───────────┘     └───────────┘
```

> *v1.3*: **Completed → In Progress** is allowed only as the automatic correction of rule 15 (the
> procedure that completed a planned procedure is cancelled or unlinked). No other transition leaves
> Completed or Cancelled.
>
> Planned procedure: Planned → Scheduled (a `scheduled_date` is set) → Completed; Scheduled → Planned
> when the date is cleared; Planned/Scheduled → Cancelled; *v1.3*: Completed → Scheduled/Planned (or
> → Cancelled in a closed plan) only through rule 15.

### Business Rules

1. A Treatment Plan starts as "Draft".
2. Moving to "Presented" records the `presented_at` timestamp. *v1.3*: requires at least one non-cancelled planned procedure.
3. Moving to "Accepted" records the `accepted_at` timestamp and requires patient acknowledgment (verbal or signed). *v1.3*: stored as `acknowledgment_method` (+ optional `acknowledgment_note`); a signed form is uploaded through Documents (§16). *v1.7*: a *signed* acceptance may name `acknowledgment_document_id` — a non-archived `consent_form` document of the same patient that the caller may see (§16 rule 8), typically uploaded from the acceptance dialog just before; it is optional. Archiving that document later does not clear the reference. On the patient profile's chart, a single selected tooth offers planning like several teeth (bulk planned procedures with one tooth).
4. A plan moves to "In Progress" when the first planned procedure is scheduled or completed.
5. A plan moves to "Completed" when all non-cancelled planned procedures are completed. *v1.3*: at least one must be completed — a plan whose items were all cancelled is never completed automatically.
6. `total_estimated` is always the sum of all `PlannedProcedure.final_price`. *v1.3*: of all **non-cancelled** planned procedures; `final_price = estimated_price − discount` (0 ≤ discount ≤ estimated_price) and 0 ≤ `total_discount` ≤ `total_estimated`, so `total_final` is never negative. An explicit edit that would break the bound is refused; when cancelling items lowers `total_estimated` below a locked (rule 12) or cascaded discount, `total_discount` is reduced to `total_estimated` automatically (audited).
7. When a PlannedProcedure is completed (via a Procedure in an Encounter), its `procedure_id` is set and status updated.
8. Only Draft plans can have procedures added/removed freely. Accepted plans require Admin approval for modifications. *v1.3*: "Admin approval" means the change is made by an Owner or Admin (as the §21 Appointment double-booking override); it applies to Presented, Accepted and In Progress plans (content: adding, cancelling or re-targeting planned procedures; adding, renaming, re-ordering or removing phases). Outside Draft, planned procedures are cancelled, never removed, and a phase can be removed only while empty. Any writer may still change plan title/description/notes and item notes, and — on Accepted/In Progress plans — an item's assigned provider and `scheduled_date`. Completed and Cancelled plans are read-only.
9. Financial data from the treatment plan feeds into Invoice generation.
10. A patient can have multiple active treatment plans.
11. *v1.2*: the patient's odontogram shows open (`planned` / `scheduled`) planned procedures with a `tooth_number`, from plans that are neither `draft` nor `cancelled`, as **planned** work — drawn by `dental_kind` in a style distinct from existing work. Planned items are returned only to callers with `treatment_plans:read`. When the planned procedure is completed through an encounter procedure, its planned mark gives way to the drawn existing work.
12. *v1.3*: on Accepted and In Progress plans, `estimated_price` and `discount` of every planned procedure and the plan's `total_discount` are locked for everyone (§21 Treatment Plan edge case 1); an item an Owner/Admin adds after acceptance is priced when added and locked from then on. The only automatic exception is the discount reduction of rule 6.
13. *v1.3*: an encounter procedure may name a `planned_procedure_id` only when the planned procedure belongs to the same patient, its plan is Accepted or In Progress, and it is open (planned/scheduled — a completed one is already linked), and only for callers who also hold `treatment_plans:write` (clearing an existing link needs it too; a save that leaves the link unchanged — including cancelling or re-completing the procedure — or has none, needs no plan permission and is never refused because of the plan: if the item can no longer be completed, the link completes nothing); a procedure of a cancelled encounter never completes one. The procedure's `treatment_plan_id` is taken from the planned procedure; the planned procedure becomes Completed with `completed_date` = the encounter date. When the procedure creates a `ToothProcedure`, its kind is the chosen kind, else the planned procedure's `dental_kind`, else the service's, else `other`.
14. *v1.3* — amendment (§21 Treatment Plan edge case 2): a writer may amend a Presented, Accepted or In Progress plan. The amendment is a new Draft plan (`amends_plan_id` = original) copying the original's title, phases and open planned procedures without their `scheduled_date` (each copy records `source_planned_procedure_id`); completed and cancelled items are not copied. A plan has at most one pending (not Accepted, not Cancelled) amendment. The original stays fully usable until the amendment is accepted; then, if the original is still Presented, Accepted or In Progress, its open items are cancelled and it becomes Completed if it has at least one completed item, otherwise Cancelled (an original already Completed or Cancelled is left as it is). The amendment lists its copies whose originals were completed meanwhile (`superseded_items`).
15. *v1.3* — correction: when a procedure linked to a planned procedure is cancelled, unlinked or re-linked, or its open encounter is cancelled, the planned procedure returns to Scheduled (if it has a `scheduled_date`) or Planned and loses `procedure_id` and `completed_date`; its phase is recomputed and a Completed plan returns to In Progress (clearing `completed_at`). **Exception**: in a Cancelled plan, or an original whose amendment has been accepted (rule 14 — at any time, whatever the amendment's status now), the planned procedure becomes Cancelled instead and the plan's status does not change. Reopening a completed encounter changes nothing, and procedures of a cancelled encounter never (re)complete a planned procedure.
16. *v1.3*: the Receptionist's (b) *summary* read of Treatment Plans (§20) is a full read — no plan fields are hidden.
17. *v1.56* — **Expected sessions** (owner decisions #4, #7): `PUT /treatment-plans/:id/sessions` `{ expected_session_count: 1–50 | null,
    reason? }` (Treatment Plans Write). Raising an existing estimate on an Accepted / In-progress plan needs a `reason` (3–300
    characters, 400 otherwise); setting it, lowering it or clearing it needs none; a Completed or Cancelled plan refuses a change.
    The latest reason, time and user are stored on the plan and every change is audited with before and after. It never changes
    the plan's prices, status or completion — cost changes are a separate step.
18. *v1.56* — **Sessions are computed** (owner decision #10): a plan's sessions are its linked visits that are not cancelled (ordered
    by date and start, numbered 1…n), then its linked appointments that have not arrived (booked, numbered after them), then —
    greyed and unnumbered — its cancelled and no-show appointments. The label is *Session k of N* with N = the estimate raised to
    the live count (no *of N* while the plan has no estimate). Nothing is stored and the doctor fills in no extra record;
    `GET /treatment-plans/:id` returns `expected_session_count`, the reason fields and `sessions`; the Today card carries `plan_session`.
19. *v1.56* — **Linking** (owner decision #11: older accepted plans and visits keep working as they were — nothing is re-priced):
    an appointment is a session of a plan when `treatment_plan_id` names an Accepted / In-progress plan of the same patient
    (any doctor; 400 `errors.plan_not_open_for_sessions` otherwise, 404 for another patient's plan), set at booking, on a walk-in or
    by a change before arrival; the visit opened from it copies the link; a visit also becomes a session when it records a
    procedure of a plan (the first plan wins) or by `PUT /encounters/:id/treatment-plan`.
20. *v1.57* — **Pricing at acceptance** (owner decisions #3, #11): `POST /treatment-plans/:id/accept` takes `pricing_mode` (`per_session`, the
    default, or `fixed_plan`), and for a fixed plan `agreed_total` (default the plan total; any amount ≥ 0 at the clinic currency's digits, it may
    differ from the items), `billing_schedule` (`full` or `by_phase`) and, by phase, `phase_amounts` — one per live phase, adding up to the agreed
    total (the interface defaults them in proportion to each phase's final prices). The agreement is recorded in the acceptance's own transaction:
    an invalid one refuses the whole acceptance. Whoever may accept chooses (Treatment Plans Write). Plans accepted before v1.57 have no agreement
    and read and bill as per session, unchanged.
21. *v1.57* — **Enforcement** (§12 rule 41): the live agreement of a fixed plan can be billed only up to its agreed total (a phase up to its amount);
    it changes after acceptance only through an amendment (rule 14) or an approved additional cost.
22. *v1.57* — **Read**: `GET /treatment-plans/:id` returns `pricing_mode` and the live `agreement`; `GET /treatment-plans/:id/invoices` (Invoices
    Read) returns, for a fixed plan, `agreement { agreed_total, billed_net, remaining_to_bill, phases[] }` — net of VAT.
23. *v1.58* — **Additional cost** (owner decisions #5, #8, #9): on an accepted or in-progress plan a holder of `additional_costs:request` asks
    for an extra cost (kind, medical reason, proposed amount) → *Pending patient consent*. A holder of `record_consent` (Doctor on their own
    plans, Receptionist, Owner) records the patient's consent — who consented, how, optionally a signed document — or the patient's refusal
    (→ *Rejected*). Consent → *Pending financial approval*; a holder of `approve` (Owner, Accountant; Admin only when a role grants it)
    approves or rejects with a note. Medical request, patient consent and financial approval are three separate events: recording a
    consent is never evidence that the recorder consented.
24. *v1.58* — **Order and states**: consent before finance (finance on an unconsented request is 409). `approved`, `rejected`, `withdrawn`,
    `expired` are final. The requester or an Owner withdraws a request not yet approved; a request not decided 30 days after its consent
    expires (daily step). A changed amount means withdraw and ask again.
25. *v1.58* — **Approval effect**, in the same transaction as the decision and once only: a per-session plan gains a planned procedure at the
    approved amount (marked as an additional cost); a fixed-price plan gets agreement version n + 1 with `agreed_total` raised by the amount
    (reason = the request; by phase, the last phase's amount rises with it).
26. *v1.58* — **Emergency work**: a visit procedure may be linked to a request before the decision; it is left off the visit invoice until the
    request is approved (then it is billed once, as the planned item) and never billed after a rejection, withdrawal or expiry.

### API Endpoints

```
POST   /api/v1/treatment-plans                     # Create treatment plan
GET    /api/v1/treatment-plans                      # List treatment plans
GET    /api/v1/treatment-plans/:id                   # Get treatment plan details
PUT    /api/v1/treatment-plans/:id                   # Update treatment plan
POST   /api/v1/treatment-plans/:id/present           # Present to patient
POST   /api/v1/treatment-plans/:id/accept            # Patient accepts (v1.7: optional acknowledgment_document_id — rule 3)
POST   /api/v1/treatment-plans/:id/cancel            # Cancel plan

POST   /api/v1/treatment-plans/:id/phases            # Add phase
PUT    /api/v1/treatment-phases/:id                   # Update phase
DELETE /api/v1/treatment-phases/:id                   # Remove phase

POST   /api/v1/treatment-phases/:id/procedures        # Add planned procedure
PUT    /api/v1/planned-procedures/:id                  # Update planned procedure
DELETE /api/v1/planned-procedures/:id                  # Remove planned procedure
POST   /api/v1/planned-procedures/:id/complete         # Mark as completed

POST   /api/v1/treatment-plans/:id/amend              # Create an amended version (v1.3, rule 14)
POST   /api/v1/treatment-phases/:id/procedures/bulk   # One planned procedure per selected tooth, all-or-nothing (v1.3)
```

---

## 12. Module 8 — Billing & Payments

### Entities

#### Service (Service Catalog)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| category_id        | UUID      | FK → ServiceCategory |                                    |
| code               | String    | Optional, unique/org | Service code                       |
| name               | String    | Required             |                                    |
| name_ar            | String    | Optional             |                                    |
| description        | Text      | Optional             |                                    |
| specialty          | String    | Optional             | e.g., "dental", "general"          |
| dental_kind        | Enum      | DentalProcedureKind (opt.) | *v1.2* — what a dental service does to a tooth (§10); pre-fills procedures and planned procedures |
| default_price      | Decimal   | Required             |                                    |
| duration           | Integer   | Optional             | Default duration in minutes        |
| is_active          | Boolean   | Default: true        |                                    |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### ServiceCategory

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| name               | String    | Required             | e.g., "Preventive", "Restorative" |
| name_ar            | String    | Optional             |                                    |
| sort_order         | Integer   | Default: 0           |                                    |

#### Invoice

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| treatment_plan_id  | UUID      | FK → TreatmentPlan (opt.) | If from a treatment plan      |
| encounter_id       | UUID      | FK → Encounter (opt.)| If from an encounter               |
| invoice_number     | String    | Unique, auto-gen     | e.g., "INV-2026-00001"            |
| invoice_date       | Date      | Default: today       |                                    |
| due_date           | Date      | Optional             |                                    |
| subtotal           | Decimal   | Computed             | Sum of items before discount       |
| discount_amount    | Decimal   | Default: 0           | Invoice-level discount             |
| discount_type      | Enum      | fixed/percentage     |                                    |
| tax_amount         | Decimal   | Default: 0           | Tax (VAT)                          |
| total              | Decimal   | Computed             | subtotal - discount + tax          |
| paid_amount        | Decimal   | Computed             | Sum of payments                    |
| balance            | Decimal   | Computed             | total - paid_amount                |
| status             | Enum      | draft/issued/partially_paid/paid/overdue/cancelled/refunded |  |
| notes              | Text      | Optional             |                                    |
| created_by         | UUID      | FK → User            |                                    |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

#### InvoiceItem

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| invoice_id         | UUID      | FK → Invoice         |                                    |
| service_id         | UUID      | FK → Service (opt.)  |                                    |
| procedure_id       | UUID      | FK → Procedure (opt.)| If from a performed procedure      |
| description        | String    | Required             | Item description                   |
| quantity           | Integer   | Default: 1           |                                    |
| unit_price         | Decimal   | Required             |                                    |
| discount           | Decimal   | Default: 0           | Item-level discount                |
| total              | Decimal   | Computed             | (unit_price * quantity) - discount  |
| tooth_number       | Integer   | Optional             | For dental line items              |

#### Payment

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| invoice_id         | UUID      | FK → Invoice         |                                    |
| patient_id         | UUID      | FK → Patient         | Denormalized                       |
| payment_number     | String    | Unique, auto-gen     | e.g., "PAY-00001"                  |
| amount             | Decimal   | Required, > 0        |                                    |
| payment_method     | Enum      | cash/card/bank_transfer/insurance/other |                  |
| payment_date       | Date      | Default: today       |                                    |
| reference_number   | String    | Optional             | Card transaction ref, etc.         |
| notes              | Text      | Optional             |                                    |
| status             | Enum      | completed/refunded   |                                    |
| refund_reason      | Text      | Optional             | If refunded                        |
| received_by        | UUID      | FK → User            | Who received the payment           |
| created_at         | Timestamp | Auto                 |                                    |

### Invoice Status State Machine

```
┌─────────┐    ┌────────┐    ┌──────────────────┐    ┌──────┐
│  Draft  ├───►│ Issued ├───►│ Partially Paid   ├───►│ Paid │
└────┬────┘    └───┬────┘    └──────────────────┘    └──────┘
     │             │
     ▼             ▼
┌───────────┐ ┌─────────┐
│ Cancelled │ │ Overdue │ (auto, if past due_date with balance > 0)
└───────────┘ └─────────┘
```

### Business Rules

1. Invoice `subtotal` = sum of all `InvoiceItem.total`.
2. Invoice `total` = subtotal - discount_amount + tax_amount.
3. Invoice `paid_amount` = sum of all `Payment.amount` where status = "completed".
4. Invoice `balance` = total - paid_amount.
5. When a payment is added:
   - If `balance` == 0 -> status = "paid"
   - If `balance` > 0 && `paid_amount` > 0 -> status = "partially_paid"
6. Partial payments are allowed — the patient pays what they can.
7. Refunds create a new Payment record with negative amount and status "refunded" (or a dedicated Refund entity).
8. A cancelled invoice cannot receive new payments.
9. Invoice numbers are sequential per year per organization (e.g., "INV-2026-00001").
10. Tax rate is configurable per organization (default: 15% VAT for Saudi Arabia).
11. Service prices at time of invoice are snapshots — changing the service price doesn't affect existing invoices.

### API Endpoints

```
GET    /api/v1/services                            # List services
POST   /api/v1/services                            # Create service
PUT    /api/v1/services/:id                         # Update service
DELETE /api/v1/services/:id                         # Deactivate service

GET    /api/v1/service-categories                   # List categories
POST   /api/v1/service-categories                   # Create category

POST   /api/v1/invoices                            # Create invoice
GET    /api/v1/invoices                             # List invoices
GET    /api/v1/invoices/:id                          # Get invoice details
PUT    /api/v1/invoices/:id                          # Update invoice (draft only)
POST   /api/v1/invoices/:id/issue                    # Issue invoice
POST   /api/v1/invoices/:id/cancel                   # Cancel invoice

POST   /api/v1/invoices/:id/items                    # Add invoice item
PUT    /api/v1/invoice-items/:id                     # Update item
DELETE /api/v1/invoice-items/:id                     # Remove item

POST   /api/v1/invoices/:id/payments                 # Record payment
GET    /api/v1/payments                              # List payments
GET    /api/v1/payments/:id/ticket                   # v1.63.12 - the data of the 80 mm collection ticket of one payment (Payments Read, own scope as the payment) - rule 46
GET    /api/v1/billing/cash-position                 # v1.63.13 - a cashier's expected cash since their last count (Cash Counts Read; (a) own) - rule 47
POST   /api/v1/cash-counts                           # v1.63.13 - count a cashier's cash and record the hand-over (Cash Counts Record) - rule 47
GET    /api/v1/cash-counts                           # v1.63.13 - the counts, `open=true` for unreviewed differences (Cash Counts Read; (a) own) - rule 47
GET    /api/v1/cash-counts/:id                       # v1.63.13 - one count (Cash Counts Read) - rule 47
POST   /api/v1/cash-counts/:id/review                # v1.63.13 - resolve a shortage or surplus: explained | accepted + note (Cash Counts Review) - rule 47
POST   /api/v1/cash-counts/:id/void                  # v1.63.13 - void the latest count, reason mandatory (Cash Counts Void - Owner only) - rule 47
POST   /api/v1/payments/:id/refund                   # Refund payment

GET    /api/v1/patients/:id/balance                   # Patient financial summary
GET    /api/v1/patients/:id/outstanding                # Outstanding invoices
GET    /api/v1/patients/:id/statement                  # v1.63.11 - the account statement by doctor (Invoices Read; doctors: own tables, no payments) - rule 45
```

### Billing Amendment (*v1.17*, feature 022)

Builds on v1.16 (visit category §9 rule 23, `PatientCoverage` §7 rule 13, the hub and dashboard places §7–§8).

**Field changes**

| Entity | Change |
|---|---|
| Service | `is_active` is replaced by `status` (enum `active` / `inactive`); `default_price` is the stored price; + `line_kind` (enum `procedure` / `medication` / `other`, default `procedure`), `vat_exempt` (Boolean, default false); `code` unique per organisation when set; + `updated_at` |
| ServiceCategory | + `created_at`, `updated_at`; services may have no category |
| Organization | + `vat_rate` (Decimal 0–100, default 15), `vat_exempt_citizens` (Boolean, default true), `default_new_consultation_fee`, `default_follow_up_fee` (Decimal, optional — *v1.47*: NULL = not chosen, a new clinic starts with both NULL, §5 SR2; before v1.47 default 0), `payment_terms_days` (SmallInt 0–365, default 0 = due on issue) — the **billing settings** (rule 12) |
| User | + `new_consultation_fee`, `follow_up_fee` (Decimal, optional; providers only) |
| Invoice | + `issued_at`, `issued_by`, `cancelled_at`, `cancelled_by`, `cancellation_reason`; coverage snapshot `file_type`, `insurance_company_id`, `discount_pct`, `copay_pct`, `medication_copay_pct`, `coverage_expired` (Boolean); `vat_rate`, `vat_exempt_reason` (enum `none` / `citizen`); `patient_total`, `insurer_total`, `patient_paid`, `insurer_paid`, `credit_patient`, `credit_insurer`, `patient_balance`, `insurer_balance` (all computed and stored, rule 15); unique non-cancelled invoice per `encounter_id` (*v1.50*: replaced by **at most one draft** per `encounter_id` — an encounter may have several live invoices, rule 39); *v1.50* + `bill_as` (enum `coverage` / `cash`, NOT NULL, default `coverage`, rule 16) |
| InvoiceItem | *v1.57*: `line_kind` += `plan_agreement`; + `plan_agreement_id` (FK, opt.), `treatment_phase_id` (FK, opt.) — the agreement version and the phase a `plan_agreement` line bills |
| InvoiceItem | + `line_kind` (enum `consultation` / `procedure` / `medication` / `other`), `planned_procedure_id` (FK, opt.), `vat_exempt`, `patient_share`, `insurer_share`, `patient_tax`, `insurer_tax`; `quantity` ≥ 1; `discount` ≤ `unit_price × quantity` |
| Payment | + `kind` (enum `payment` / `refund`, default `payment`), `refund_of_payment_id` (FK → Payment, refunds only); `amount` is always positive; `status` stays `completed` (refunds are their own rows, rule 18) |

**New entities**

- **CreditNote**: `id`, `invoice_id`, `credit_number` (`CN-YYYY-00001`, yearly per organisation), `reason` (required),
  `procedure_id` (opt.), `patient_amount`, `insurer_amount`, `patient_tax`, `insurer_tax`, `created_by`, timestamps.
- **InsurerPayment**: `id`, `branch_id`, `insurance_company_id`, `payment_number` (`IP-00001` per organisation),
  `amount` (> 0), `payment_date`, `method` (`bank_transfer` / `cheque` / `other`), `reference_number`, `notes`,
  `received_by`, timestamps.
- **InsurerPaymentAllocation**: `id`, `insurer_payment_id`, `invoice_id`, `amount` (> 0), timestamps; the allocations
  of one payment sum to at most its amount.

**Rules (v1.17)**

12. **Billing settings** (`GET`/`PUT /billing-settings`, Billing Settings Write — Owner and Admin): the Organization fields
    above and each provider's fees (`PUT /users/:id/fees`). Changes apply to drafts prepared afterwards, never to
    issued invoices, and are audited. *v1.47*: the first save sets `billing_confirmed_at` (§5 SR3); a default fee left
    empty stays *not set* and a chosen one is never cleared; the answer carries both (`null` = not set) and lists invited
    providers with the active ones. *v1.63.2* (audit FIN-07, C5-06, decision D16): a clinic created from the console or by sign-up
    starts with its country's standard VAT rate - SA 15, AE 5, BH 10, OM 5, EG 14, JO 16, KW 0, QA 0 (`shared/operating-countries.ts`) -
    and with the citizen exemption switched on only in SA, where the State bears the VAT of private healthcare for citizens; the
    Owner's confirmation before the first issue (`billing_confirmed_at`) stays. Clinics that already exist are not changed.
13. **Automatic draft**: completing an encounter (§9 rule 4) creates its draft invoice in the same request, right
    after the completion is saved and in a transaction of its own, unless a non-cancelled invoice exists for it; the
    completion response carries the draft's `invoice_id`; failure to prepare the draft never blocks completion (the error is
    logged and `POST /encounters/:id/invoice` stays available). Re-completing a reopened encounter refreshes the lines
    of its draft; an issued invoice is left alone. Encounters completed before v1.17 are invoiced on demand.
    *Revised 2026-10-08 (owner decision)*: **no draft is created when the encounter has nothing billable** (rule 27) — the
    completion response then carries no `invoice_id`, and the encounter takes its no-charge reason instead.
    *v1.50*: the draft is also prepared by *Send bill* (rule 38) on an open encounter; completion then refreshes the open
    draft (its `bill_as` kept), or — when the encounter's live invoices are all issued and completed work is on none of
    them — makes a supplementary draft (rule 39) with the route of the newest; otherwise as above. An issued invoice itself
    is still left alone.
14. **Lines from an encounter**: one `consultation` line when the fee is **chosen** and > 0 — `new_consultation` encounters
    use the provider's `new_consultation_fee` else the organisation default; `follow_up` encounters use the provider's
    `follow_up_fee` else `default_follow_up_fee` (*v1.47*: not set by default; a chosen 0 means no line); a fee **not set**
    (§5 SR2) adds no line and leaves the visit's consultation undecided (rule 17 refuses its issue) — plus one `procedure` (or the service's
    `line_kind`) line per completed procedure with its `unit_price`, `quantity`, `discount`, `tooth_number`,
    `service_id` and `procedure_id`. Procedures already on another non-cancelled invoice, directly or through a
    plan invoice of their planned item, are left out. *v1.50*: the consultation line goes only on an encounter's first
    live invoice — never on a supplementary invoice (rule 39); rule 29 unchanged.
    *v1.56* — a visit of category `treatment_session` (§9 rule 23) has **no consultation fee**: the fee is 0 — never *not set* — so no consultation line is made and the check-in gate lets the patient in; a session visit with nothing billable gets the system no-charge reason `treatment_session` (rule 27) instead of staying *Not invoiced*.
15. **Shares and tax**, per line, amounts rounded to 2 decimals: net = `unit_price × quantity − discount`; coverage
    (snapshot taken when the draft is prepared, rule 16): `cash` → patient 100 %; `discount` → net × (1 −
    `discount_pct`), patient 100 %; `insurance` → patient = net × `copay_pct` (`medication_copay_pct` for medication
    lines), insurer = net − patient (the rounding cent goes to the patient). Tax per share = share × `vat_rate`,
    0 when the line is VAT-exempt or the invoice is citizen-exempt (`vat_exempt_citizens` and the patient's
    `nationality` equals the branch country; a patient without nationality is taxed and the draft warns). Invoice
    totals: `patient_total` = Σ patient shares + patient tax; `insurer_total` likewise; `total` = both;
    `patient_balance` = `patient_total` − `patient_paid` − `credit_patient`; `insurer_balance` likewise. The
    invoice-level discount of v1.0 applies to the patient share only.
16. **Coverage snapshot**: the coverage current on the encounter's day (the invoice date for manual invoices) is
    copied onto the invoice when the draft is prepared and refreshed only while it is a draft. An insurance coverage
    whose `card_expiry` is before that day is applied as `cash` with `coverage_expired` = true and a warning.
    *v1.50*: the invoice's `bill_as` chooses the route — `coverage` (the default; manual, plan and check-in invoices)
    applies this rule; `cash` bills the patient as cash whatever coverage is on file (`file_type` cash, no insurer, no
    `discount_pct` / `copay_pct` / `medication_copay_pct`, `coverage_expired` false; the same VAT terms). The route is kept
    by *Refresh*, re-completion and *Close visit*; the desk changes it on a draft with `PUT /invoices/:id` `bill_as`
    (Invoices Create; re-snapshot and re-price, audited as an invoice update); an issued invoice is never switched (409
    `billing.invoice_not_draft`).
17. **Issue and numbering**: issuing a draft (Invoices Create — the user who prepared and reviewed it) assigns
    `INV-YYYY-00001` (yearly per organisation, no gaps, under a lock), sets `issued_at/by` and `due_date` = issue date +
    `payment_terms_days`; lines are then frozen. Editing a draft's lines and header and refreshing it also need Invoices
    Create. A zero-total invoice is issued directly as `paid` (§21 Billing #3). *v1.47*: refused with `setup_required`
    (§5 SR4) while `billing_confirmed_at` is not set, and for a visit's invoice whose consultation is undecided (rule 14)
    and not billed by a check-in invoice (rule 29) — after the fee is chosen, *Refresh* adds the line.
18. **Payments and refunds**: payments (Payments Create) go to `issued`, `partially_paid` or `overdue` invoices, never
    above `patient_balance`; methods `cash` / `card` / `bank_transfer` / `other` (`insurance` is recorded through
    insurer payments). Each gets `PAY-00001` (per organisation). A refund (Payments Refund) is a `refund` row linked to
    one payment, with a reason, never above that payment's amount minus earlier refunds; `patient_paid` = payments −
    refunds. Rule 49 guards refunds and accounts separately for non-cash patient credit applications.
    Status after any payment, refund or credit: `patient_balance` = 0 and `insurer_balance` = 0 → `paid`
    (or `refunded` when every payment was refunded and the balance was cleared by credit notes); some patient money
    paid → `partially_paid`; none → `issued`; past `due_date` with a patient balance → `overdue` (rule 23).
19. **Cancel**: drafts can be cancelled with a reason (Invoices Update). *Audit FIN-14, owner decision D2 (2026-10-31)*: an **issued
    invoice is never cancelled** — it is corrected with a credit note (an e-invoice may not be modified or cancelled after issue); invoices
    cancelled before this change stay as they are. An invoice with payments, insurer allocations or credit notes cannot (refund first). Cancelling a reopened encounter
    cancels its draft (reason `visit cancelled`); refresh and issue refuse a cancelled encounter's draft. Cancelled
    invoices keep their number. *v1.50*: an **encounter** whose live invoice is issued, partially paid, paid, overdue or
    refunded and not fully credited (`credit_patient` + `credit_insurer` below its `total`) cannot be cancelled — 409
    `encounter.has_issued_invoice` naming the number: cancel that invoice first (no money moved) or refund and credit it
    (rule 20). It is checked inside the cancel's transaction with the encounter's invoices locked — an *Issue* racing it
    either wins and the cancel is refused, or waits and is refused with `invoice.encounter_cancelled`. A draft is still
    cancelled with the encounter.
20. **Credit notes** (Invoices Update): against an issued, partially paid, paid or overdue invoice, for one billed
    procedure's line (its shares and tax; *v1.63.8*: the procedure need not be cancelled - cancelling it is refused until the line is credited, rule 44) or a stated
    amount; never above what remains of each share (and, for a line, of the line - rule 44); reduces the
    balances; `CN-YYYY-00001`. Cancelling a procedure that is on an issued invoice is refused until a credit note covers its line - a return request is the way
    (rule 44; §21 Billing #5, #32-#33). *2026-10-08*: crediting a share already paid leaves its balance below zero — a **credit due** back
    to the patient or insurer, shown as a positive amount labelled *Credit due*. Rule 49 governs settlement of the patient's share.
    The invoice is `paid` once both balances
    are ≤ 0 (rule 18) and never `overdue` (rule 23); it appears in the patient balance (rule 24) and receivables (rule 22).
21. **Plan invoices**: from an accepted, in-progress or completed plan (Invoices Create) — whole plan, one phase or
    chosen items — at the accepted `final_price` of each planned procedure (`planned_procedure_id` on the line);
    items on another non-cancelled invoice are left out. The plan shows billed, paid and remaining amounts
    (`GET /treatment-plans/:id/invoices`, Invoices Read — never to roles without it, such as assistants).
22. **Insurer receivables**: per insurance company, the issued invoices with `insurer_balance` > 0 and their age;
    insurer payments (Invoices Update) are allocated to those invoices, never above each `insurer_balance`.
    *2026-10-08*: invoices with `insurer_balance` < 0 (rule 20) are listed too as a credit due to the insurer — out of the
    ageing and the total owed, summed as `credit_due` with the `net`; they take no allocation.
    *v1.48*: the receivables and the insurer-payment list need **Income Read** (§20). Doctors (a) see the receivables of
    their attributed invoices (rule 32) and no insurer-payment rows. Recording an insurer payment still needs Invoices Update.
23. **Overdue**: an invoice past `due_date` with a patient balance is `overdue`, whether or not part of it was paid;
    a part payment keeps it `overdue`, full payment makes it `paid`; applied when invoices are read or listed
    and by a daily job.
24. **Patient balance** (`GET /patients/:id/balance`, Invoices Read; doctors summary only): billed (Σ `patient_total`
    of issued invoices), paid, credits, outstanding (Σ `patient_balance` > 0), credit due (Σ of the balances < 0 as a
    positive amount, *2026-10-08*, rule 20), insurer pending (Σ `insurer_balance` > 0).
    Shown in the hub header, the pre-visit patient card, the hub Overview and a *Billing* tab; booking a patient with
    an outstanding balance warns (§21 Patient #2).
25. **Summaries**: daily cash summary (`GET /billing/cash-summary`, Payments Read) by method and receiver for a day (the
    payment date) and branch — *v1.48*: under Payments Read (a) only the reader's own rows, and `by_receiver` holds only
    the reader; provider income (`GET /billing/provider-income`, **Income Read** (*v1.48*; was Invoices Read) — doctors
    (a) only their own; naming another provider → 403) billed by
    issue date and collected by payment date, by day and by service, for encounters of that provider.
    *v1.20*: and for plan invoices of that provider's treatment plans (attribution, §15 *Reporting Amendment* rule 16).
26. **Documents**: invoices, receipts, credit notes and statements print as bilingual PDFs through §10 X5's report
    pipeline (audited as `print`); *v1.63.11*: the statement's content is rule 45; *v1.63.12*: the collection ticket's is rule 46; *v1.63.13*: the cash count's is rule 47.
27. **No-charge visits** (*revised 2026-10-08, owner decision* — invoice numbers are taken only on issue and an issued
    e-invoice cannot be cancelled, so the system never prepares an invoice that has nothing to charge):
    - **Nothing billable**: the consultation fee (rule 14) is 0 and, after leaving out work already billed (rule 14:
      procedures on another live invoice, directly or through a plan invoice of their planned chain), no completed
      procedure line has `unit_price × quantity` > 0. A priced line fully discounted is still billable (the invoice
      records the waiver).
    - **On completion** with nothing billable no draft is created and the encounter stores a system reason:
      `covered_by_plan` when it had completed procedures and every one was already billed elsewhere, else `free_follow_up`
      for a `follow_up` encounter whose follow-up fee was **chosen** 0; otherwise (*v1.47*: a fee not set — §5 SR2 — the
      consultation is undecided; a new consultation at a fee of 0; an inactive patient, whose draft is skipped) no
      reason, so the visit stays *Not invoiced*. A system reason records the completing provider and the time; a later fee change never
      alters a stored reason.
    - **Billing state** of a completed encounter, in this order: a live (non-cancelled) invoice → *invoiced* (with its
      status); else a reason → *no charge* (with the reason); else *not invoiced*. *v1.50*: any live invoice of the
      encounter → *invoiced*, showing its draft, else the newest still owing a patient balance, else the newest (the
      invoice the visit *shows*).
    - **Re-completion** (after a reopen) recomputes: billable with no live invoice → the draft is created and the reason
      cleared; a live draft holding only the encounter's own lines (procedure lines, the consultation line) that would now
      bill nothing → cancelled with the reason key `invoice.nothing_to_bill` (it never had a number) and the visit takes
      its reason as above; a draft with lines added by hand → refreshed and kept; an issued invoice → left alone (rule 20).
      A waiver stays while there is still nothing to bill. *v1.50*: with only issued invoices, completed work on none of
      them goes on a supplementary draft (rule 39) with the route of the newest; a draft keeps its `bill_as`.
    - **Charging anyway**: `POST /encounters/:id/invoice` (Invoices Create) still creates a draft for a no-charge encounter
      (possibly empty; lines are added by hand). The invoice then wins; if it is cancelled, the encounter is again *no
      charge* with its stored reason.
    - **Mark no charge** (`POST /encounters/:id/no-charge`, Invoices Update — Owner, Admin, Accountant): a completed encounter
      without a live invoice is waived with a required note (3–500 characters): reason `waived`, note, who and when; 409
      otherwise (*v1.50*: any live invoice of the encounter — its first, a supplementary one or a draft — refuses it).
    - **Visits to invoice** (`GET /billing/visits-to-invoice`, Invoices Read; doctors (b) their own encounters only;
      organisation-wide for the others, like the invoice list): `not_invoiced` — completed encounters with no live
      invoice and no reason, completed since billing was installed (encounters completed before the billing migration
      are never flagged); `no_charge` — encounters with a reason and no live invoice (filter by reason); `stale_draft` —
      encounters whose live invoice is a draft prepared more than two days ago (organisation calendar) — *v1.50*: also open
      (In-progress) encounters whose sent draft (rule 38) is that old, with `encounter_status`. Filters: provider,
      encounter dates, page. Each row: encounter number and date, patient, provider, state, reason, note (and who
      waived), the live invoice when any (*v1.50*: the invoice the visit shows, the draft first). Shown as the *Visits to invoice* view of the Invoices page with *Create
      invoice* and *Mark no charge* per row; the Today board's completed cards carry the billing state (*No charge* /
      *Covered by plan* chips offer no *Create invoice*; *Not invoiced* does).

**Endpoints (v1.17)**

```
GET    /api/v1/billing-settings                          # rule 12 (Services Read)
PUT    /api/v1/billing-settings                          # rule 12 (Billing Settings Write)
PUT    /api/v1/users/:id/fees                            # provider fees (Billing Settings Write)
PUT    /api/v1/service-categories/:id                    # edit a category (Services Write)
POST   /api/v1/encounters/:id/invoice                    # draft from an encounter, or the existing invoice (rule 13–14)
POST   /api/v1/treatment-plans/:id/invoices              # draft from a plan (rule 21)
GET    /api/v1/treatment-plans/:id/invoices              # the plan's invoices with billed / paid / remaining (rule 21)
POST   /api/v1/invoices/:id/credit-notes                 # rule 20
GET    /api/v1/invoices/:id/credit-notes
GET    /api/v1/insurance-companies/:id/receivables       # rule 22 (Income Read — v1.48; was Invoices Read)
POST   /api/v1/insurer-payments                          # rule 22 (Invoices Update) with allocations
GET    /api/v1/insurer-payments                          # rule 22 (Income Read — v1.48)
GET    /api/v1/billing/cash-summary                      # rule 25 (Payments Read; (a) own rows — v1.48)
GET    /api/v1/billing/provider-income                   # rule 25 (Income Read — v1.48; was Invoices Read)
GET    /api/v1/billing/collections                       # rule 37 — date, branch_id, received_by (Payments Read)   (v1.48; v1.53: or from/to, ≤ 31 days)
POST   /api/v1/encounters/:id/no-charge                  # rule 27 — Mark no charge { note } (Invoices Update)   (2026-10-08)
GET    /api/v1/billing/visits-to-invoice                 # rule 27 — state, reason, provider_id, from, to, page (Invoices Read)
GET    /api/v1/billing/to-collect                        # rule 40 (v1.60) — skip, take (Invoices Read + Payments Create)
GET    /api/v1/encounters/:id/consultation               # rule 35 — the consultation among the visit's services (Invoices Read)   (v1.38)
POST   /api/v1/encounters/:id/bill                       # rule 38 — Send insurance / cash bill { bill_as } (Invoices Send)   (v1.50)
GET    /api/v1/encounters/:id/billing                    # rule 35 — the visit's invoices, Collected by (Invoices Read)   (v1.50)
```

### Front-Desk Amendment (*v1.33*, feature 037)

The owner's answers (2026-10-22, D1–D6) to the tester's reception notes (`docs/feedback/2026-10-22-reception-notes.md`):
the clinic collects the consultation at reception before the doctor, as Egyptian and many Gulf clinics do.

**Field changes**

| Entity | Change |
|---|---|
| Invoice | + `appointment_id` (FK → Appointment, optional) — set only on a **check-in invoice** (rule 28); at most one non-cancelled invoice per `appointment_id` |
| Patient | + `national_id_type` (enum `national_id` / `iqama` / `passport` / `border_number`, optional) — §7 rule 13 |
| Organization | + `max_discount_pct` (Decimal 0–100, optional; none = no cap) — a billing setting (rule 12, rule 30) |

**Rules (v1.33)**

28. **Check-in invoice** (D4): `POST /appointments/:id/invoice` (Invoices Create) prepares the consultation invoice of
    an appointment that is Scheduled, Confirmed, Checked-in or In-progress and dated today (organisation calendar), or
    returns its live one. It has `appointment_id`, no `encounter_id`, the coverage snapshot of the appointment's day
    (rule 16) and one `consultation` line at the fee of rule 14 for the visit category of §9 rule 23 (the encounter's
    fixed category when one exists, else the rule's answer for the appointment's provider and day). It is refused with
    409 `invoice.appointment_not_billable` for an appointment of another day or in another status, with
    422 `invoice.no_consultation_fee` when that fee is 0 for a category other than follow-up, with 409
    `setup_required` when it is **not set** (§5 SR4), and with 409
    `invoice.visit_already_invoiced` when the appointment's encounter already has a live invoice holding a
    consultation line. A follow-up with a configured zero fee offers the same invoice review at scheduled and walk-in check-in.
    The draft shows a zero-valued consultation line. The desk issues it as settled without recording a payment (rule 17),
    and the zero fee does not require payment before admission. Rule 29 prevents a second consultation line at completion.
    It is then an ordinary invoice: edited, issued (rule 17), paid (rule 18), cancelled (rule 19)
    and credited (rule 20) as any other; an Invoices Read holder sees it on the patient's *Billing* tab and the
    Invoices list. At check-in the patient pays their share (the copay for an insured patient; the insurer's share is
    collected as for any invoice) — in full or in part (rule 18). Cancelling or marking the appointment *No-show* leaves
    a paid check-in invoice as it is — money goes back only by a refund (Payments Refund) and a credit note (Invoices
    Update).
29. **Completion after a check-in invoice** (D4): when an encounter's appointment has a live check-in invoice, the
    encounter's own lines (rule 14) leave out the consultation line — on the completion draft, on a refresh and on
    `POST /encounters/:id/invoice`; procedures are billed on the completion draft as before, so a visit may have two
    invoices (its check-in invoice and its completion invoice). For rule 27 the check-in invoice counts as the visit's
    live invoice: a visit with nothing else billable gets no draft and no reason, its billing state is *invoiced* with
    the check-in invoice's status, and *Visits to invoice* never lists it as `not_invoiced`; the Today card's
    `invoice` is the completion invoice when one exists, else the check-in invoice. *v1.50*: also on *Send bill* (rule
    38) — the consultation stays on the check-in invoice; with nothing else billable *Send* answers 409 (reason
    `paid_at_check_in`). The Today card's `invoice` is the invoice the visit shows (rule 27), else the check-in invoice,
    with `source` `visit` or `check_in` (§8 rule 21).
30. **Discount grant** (D2): setting or changing an invoice-level discount, or a line's discount, on a draft needs
    **Invoices Discount** (`invoices:discount` — Owner, Admin and Accountant by default; the Receptionist and other
    roles only when a role is granted it in *Roles*); a request that changes a discount (a new invoice discount, or
    a line discount other than the stored one) without the grant is refused (403); the same request may carry the
    unchanged values. Lines copied from the visit's procedures keep the discount the provider recorded. When `max_discount_pct`
    is set, an invoice-level discount above that percentage of the patient share before discount (a percentage
    discount above the value, or a fixed one above the amount it represents) is refused with 422
    `invoice.discount_over_max`, except for holders of Billing Settings Write (who change the billing settings — Owner and
    Admin by default). The payment dialog shows a discount field on a draft only to grant holders.
31. **Doctors' plan invoices** (D6): a doctor's (b) invoice list, invoice detail and patient outstanding cover the
    invoices of their own encounters, of their own treatment plans and of their own appointments' check-in invoices —
    summary only (no payment or credit-note rows), so the list explains *My income* (rule 25).
32. **Attribution** (§15): an invoice belongs to its encounter's provider, else its treatment plan's provider, else its
    appointment's provider (a check-in invoice); *My income*, the revenue reports and the invoice lists' provider
    column follow it.

**Endpoints (v1.33)**

```
POST   /api/v1/appointments/:id/invoice                 # rule 28 — the appointment's check-in invoice (Invoices Create)
```

**Payment before the waiting room (*v1.35*, feature 039)** — the owner's decisions of 2026-10-23: the patient pays at the
desk before waiting for the doctor (§8 rule 22).

| Entity | Change |
|---|---|
| Organization | + `checkin_payment_required` (Boolean, default **true** — every clinic, existing ones too) and `checkin_payment_rule` (enum `full_share` (default) / `any_amount`) — billing settings (rule 12), read and changed with them (Billing Settings Write), audited |

- Rule 28 (*v1.35*): a check-in invoice may also be prepared for an appointment in **Awaiting payment**.
33. **Payment before the waiting room** (*v1.35*): the check-in invoice **satisfies the clinic's rule** when it is issued
    (not a draft, not cancelled) and — `full_share` — its `patient_balance` is 0 or less (the patient's whole share,
    the copay for an insured patient, and its tax), or — `any_amount` — a patient payment stands (`patient_paid` above 0)
    or its `patient_balance` is 0 or less. The invoice status `paid` is never required: an insured patient's invoice
    stays `partially_paid` while the insurer owes, and the patient is still admitted. A satisfied check-in invoice
    admits its Awaiting-payment appointment (§8 rule 22) after the payment (rule 18) or after the issue of a zero
    patient share (rule 17). A later refund or credit note does not move an admitted patient back.
34. **The clinic currency** (*v1.37*, owner decision 2026-10-23): Owner and Admin (Billing Settings Write) choose
    `Organization.currency` in *Billing settings* (`PUT /billing-settings` `currency`, also `PUT /organizations/:id`) from
    every ISO 4217 code (the runtime's `Intl` list; sent in any case, stored upper case; an unknown code → 422). Invoices,
    receipts, statements, reports and message placeholders carry no currency of their own, so the currency is **locked**
    once the clinic has an issued invoice (any status but draft or cancelled) or a payment: a change is then refused with
    409 `billing_settings.currency_locked` (the same currency is not a change), and `GET /billing-settings` answers
    `currency_locked: true` so the screen shows the selector disabled with the reason. Each change is in the audit log.
    A per-invoice currency (to change it after money was recorded) is not in v1.37.
35. **The consultation among the visit's services** (*v1.38*, owner request 2026-10-24): the visit's *Services* list starts
    with its consultation — *New consultation* or *Follow-up consultation* (the encounter's `visit_category`), quantity 1, and
    the amount it is billed at — so the doctor and the desk see every charge of the visit in one list, and the visit total
    counts it. `GET /encounters/:id/consultation` (Invoices Read; a doctor's (b) scope reaches only their own visits, any other
    answers 404) reads it by the rules that build the visit's lines, never a second rule: the rule-14 fee for the provider and
    category; **where it is billed** — the appointment's live check-in invoice (rule 29) when it has a consultation line, else
    the visit's live invoice when it has one (`check_in_invoice` / `visit_invoice`, with the invoice id, number — none on a
    draft — and status), *not on the invoice* when a live invoice exists without that line (removed by hand), the encounter's
    rule-27 no-charge reason (`no_charge`), `no_fee` when the fee is 0, *v1.47* `fee_not_set` (with `fee: null`; who holds
    Billing Settings Write gets *Set the fee* — §5 SR4) when it is not set and nothing bills it yet, else `pending` (added when the visit is completed;
    a completed visit without an invoice reads *Not invoiced*). The amount is the invoice line's total when it is on an
    invoice, the fee when pending, else 0. The row is read-only — the fee comes from the doctor's or the clinic's fees and is
    changed on the invoice — and is not shown on a cancelled visit or to a role without Invoices Read.
    *v1.50* — **Collected by**: `GET /encounters/:id/billing` (same access — Invoices Read, a doctor's (b) scope only their
    own visits, else 404) answers `encounter_status`, `can_bill_insurance` (an insurance coverage in force on the visit
    day, card not expired — rule 38), `unbilled_count` (completed services with a price on no live invoice),
    `bill_out_of_date` (an open visit with a visit invoice and `unbilled_count` above 0), the visit's live invoices (id,
    number, status, `bill_as`, `source` — `visit` / `check_in` / `plan` / `other` —, `supplementary`, patient and insurer
    balance, `collected_by`), the consultation (this rule's answer) and, per procedure, the invoice billing it (a direct
    line, or a plan invoice — `via_plan`). `collected_by` lists each person who recorded the invoice's patient payments
    (name, employee number, amount net of what was refunded of their payments, method of their latest payment, last time,
    count) for Payments Read at any scope, with the assigned-provider exception below (§20 (a)). The *Services*
    list shows a *Collected by* column: the invoice number or *Draft*, its state (*Draft* / *To pay* / *Part paid* /
    *Paid* / *Refunded*), and for Payments Read holders the names ("Mona +1"; one click lists each with amount and
    method); *Not billed yet* for a row on no invoice; nothing on a cancelled visit. *v1.75*: an assigned provider
    without Payments Read also sees collector names and employee codes for the visit's own and check-in invoices.
    Additional collection details and collectors on invoices from outside the visit still require Payments Read. Invoice
    detail payments carry `received_by_user` (id, names, employee number); the invoice page and the patient's *Billing*
    tab show *Received by*.
36. **Money precision** (*v1.43*, audit 2026-10-25 FIN-04; owner decision 2026-10-26 — full support): every clinic money
    amount carries the **minor digits of the clinic currency** — three for KWD, BHD, OMR and JOD (fils / baisa), two for
    SAR, AED, QAR and EGP, the ISO / CLDR default clamped to 2–3 for any other code (a currency with fewer keeps two). Prices, provider and default fees, procedure
    and treatment-plan prices, invoice lines, shares, taxes, totals, payments, refunds, credit notes and insurer payments
    are stored with three decimals (`numeric(13,3)`), computed in the currency's own minor units (rules 14–18 unchanged:
    shares and taxes round half-up to the currency's smallest unit — for a two-decimal currency exactly as before),
    answered as strings with the currency's digits ("12.345", "12.50"), and accepted with at most those digits — more is
    refused with the field named (the route's validation error — 422 on the billing routes), never truncated. A
    currency change (rule 34, before the first issued invoice) applies to its own request — a fee saved with it is checked
    in the new currency's digits — and to every later one. A **percentage** (an invoice discount in percent, rates) keeps
    two decimals whatever the currency. Screens, PDFs, CSV exports, reports, the dashboard, segment
    filters and message placeholders show the currency's digits; money inputs step by its smallest unit. Platform (SaaS)
    billing stays SAR with two decimals (§25).
37. **Own collections** (*v1.48*, owner decisions 2026-10-28). `GET /billing/collections` (Payments Read; `date`,
    `branch_id`, `received_by`) lists the payment and refund rows **recorded** by one person (`received_by`) whose
    **`created_at` falls in that local day** of the organisation's time zone (default today), on invoices of the branch
    (§6 rule 35's active branch by default; a branch outside the reader's set → 404).
    - **Scope**: under (a) the person is always the reader, and `received_by` naming anyone else → 403. A full Payments
      Read may name any member (default: the reader; unknown → 404).
    - **Figures**: received, refunded and net **by method** with a count, totals, **cash to hand over** (cash received −
      cash refunded), the number of invoices collected on, and each row's recorded time and payment date, in the
      currency's minor digits (rule 36). A row whose payment date differs from its recorded day is marked *back-dated*.
      A back-dated `payment_date` never moves a row out of the day it was recorded (the cash summary, rule 25, still
      places it on its payment date).
    - A refund belongs to the collections of the user who recorded it, not the original payment's.
    - **Screen**: *My collections* («تحصيلاتي») is the sidebar entry of holders of Payments Read below full scope. Full
      holders reach any person's collections from the cash summary's *By receiver* card.
    - **Slip**: a bilingual *hand-over slip* PDF (§10 X5 report framework). It shows the clinic header, cashier (name,
      employee number), branch, day, print time, totals by method, cash to hand over and the rows, with signature blocks
      *Handed over by* / *Received by* (name, signature, time).
    - Read-only: not audited, no report event (it is about no patient). A recorded and confirmed hand-over is not in v1.48.
    - *v1.53* (clinic feedback 2026-10-30) — **A period**: instead of `date`, `from` and `to` (local days, both included; one
      alone is that day) read every day between them the same way — at most **31 days**; an end before the start, a longer
      period or `date` together with either answers 422 (fields `to` / `date`). The answer always carries `from`, `to` and
      `by_day` (each day with a row: received, refunded, net, cash to hand over, count; `date` stays the first day) and each
      row its `recorded_date`. *My collections* has *From* / *To* (default today–today, `?from=&to=`; `?date=` still opens
      one day); a period shows a *By day* table and each row's day, and the slip prints *Period* from–to with the same day
      table.

**Bill hand-off (*v1.50*, feature 052)** — the dentist's feedback of 2026-10-27 (items 1–3) and the owner's decisions of
2026-10-28: the doctor hands the visit's bill to the desk while the visit stays open, and the desk collects before *Close
visit*. Invoice `bill_as` (rule 16) and at most one draft per encounter (§19); `Organization.free_follow_ups` (§5, §9
rule 23).

38. **Send the bill** (*v1.50*, D3a): `POST /encounters/:id/bill` `{ bill_as: coverage | cash }` (**Invoices Send**, §20 —
    doctors (a) their own encounters, another's → 404; a branch outside the member's set → 404, §6 rule 35) on an
    **In-progress** encounter only: Completed → 409 `invoice.visit_closed` (the desk uses *Create invoice*, rule 13),
    Cancelled → 409 `invoice.encounter_cancelled`, an inactive patient → 409 `errors.patient_inactive`. Under the
    patient's billing lock, with the encounter's invoices locked:
    - a draft → its encounter lines rebuilt (rule 14) with the route — hand-added lines and the invoice discount kept;
      when nothing billable remains and it holds only encounter lines it is cancelled as `invoice.nothing_to_bill`
      (rule 27; the answer says `cancelled: true`);
    - no live invoice and something billable (rule 27) → a new draft (201);
    - only issued invoices and unbilled billable work → a supplementary draft (rule 39; 201, `supplementary: true`);
    - only issued invoices and nothing new → 200 with the newest, `unchanged: true` (a different route answers the
      warning `billing.route_frozen`);
    - nothing billable and no live invoice → 409 with the message `invoice.nothing_to_bill_reason.<reason>` and
      `{ code: 'nothing_to_bill', reason }` — `covered_by_plan`, `paid_at_check_in` (rule 29), `free_follow_up`, `no_fee`
      — and nothing stored (the rule-27 reason is set only at completion); a consultation whose fee was never chosen
      with nothing else to bill → 409 `setup_required` (§5 SR4).

    The answer is `{ invoice (in the caller's Invoices Read scope), created, supplementary, unchanged, cancelled,
    warnings }`. Self-audited: an invoice create with `bill_as` and `supplementary`, an invoice update with its header
    and lines before and after, or a read. The encounter and its appointment never move (§9 rule 28). *Send insurance
    bill* is offered only when an insurance coverage is in force on the encounter's day, its card not expired
    (`can_bill_insurance`, rule 35); a patient without one sees one *Send bill* (`coverage` — rule 16 as before). The
    doctor never edits lines or discounts, issues or collects. Billing maths (rules 15–16) unchanged.
39. **Supplementary invoice** (*v1.50*, D3b; closes owner item A8-2): when every live invoice of an encounter is issued
    and it has completed procedures on no live invoice (rule 14), *Send bill* (rule 38), completion (rule 13) or
    `POST /encounters/:id/invoice` prepares one more draft for that work only — never the consultation (rule 14), so
    issuing it never waits for an undecided consultation — with the route of the request (completion and *Create
    invoice*: the route of the newest invoice). An encounter has at most one draft at a time (§19).
    `POST /encounters/:id/invoice` answers the open draft, else (no live invoice) a new one as before, else a
    supplementary draft for unbilled work, else the invoice the visit shows (rule 27). A supplementary invoice is
    numbered at issue (rule 17), attributed like the encounter's first invoice (rule 32) and counted by reports on its
    own issue day (§15).
40. *v1.60* — **Bills to collect (desk alerts)**. `GET /billing/to-collect` (Invoices Read + Payments Create; `skip` / `take`)
    lists, for the active branch (§6 rule 35) and **any day**, newest first: live invoices (issued, partially paid, overdue) with a
    patient balance above zero, and the drafts a doctor sent from a visit (rule 38); each row names the invoice, the patient
    (file number), the doctor, the source (*Bill sent from the visit*, *Visit closed*, *Check-in*, *Plan*, *Manual*), when, and
    the amount for the patient to pay; the answer carries `count` and `latest`. Insurer-only balances are not listed. Three events
    — a doctor's *Send bill* made or rebuilt a draft, a visit completed whose invoice has a patient balance or is a draft to issue,
    an arrival (check-in, early or walk-in) of a patient who owes on other invoices — each store one `payment` notification
    per desk member (§13 rule 23 (d)), once per event and invoice or arrival. The client reads the list every 30 s while the
    tab is visible: the home card, the badge on the Invoices menu and a pop-up with *Take payment* (and the chime, unless
    `bill_alert_sound` is off) for a bill it has not shown before; the first answer after opening the app is silent.
41. *v1.57* — **Billing a fixed-price plan** (owner decisions #3, #12): `POST /treatment-plans/:id/invoices` on a `fixed_plan` plan bills by the
    agreement — schedule `full`: scope `plan`, one `plan_agreement` line for the agreed total minus what is already billed; schedule
    `by_phase`: scope `phase`, one line for that phase's amount minus what is billed for it (any other scope: 400 `plan.scope_not_allowed`). The
    invoice is **cash only** — no insurer share whatever the patient's coverage — and VAT is as for a service line. *Billed* = the net of the live
    (not cancelled) `plan_agreement` lines minus the net of their credit notes, so a credit note or a cancelled invoice frees the amount again;
    a request that finds nothing left, or would exceed the agreement, is refused `409 plan.agreement_exceeded { agreed_total, billed, remaining }`,
    checked under a row lock on the plan (two desks at once give one invoice). A visit's procedures linked to planned items of a fixed plan are
    never billed on the visit (they count as covered by the agreement, rule 27 `covered_by_plan`); work outside the plan is billed as usual.
    *VAT basis (owner review 2026-10-31).* The **agreed price is before VAT** (every service price is, and VAT depends on the patient — the
    citizen exemption — so it cannot be fixed in advance), and the cap applies to the net amount: **Remaining = Agreed price (before VAT) −
    Net billed (before VAT)**, where Net billed = Σ net of the live `plan_agreement` lines − Σ net of their credit notes (a credit note's net is
    its gross amount minus its tax, so a partial credit note on an invoice with VAT frees exactly its net amount and VAT is never deducted
    twice). VAT of each invoice follows the patient's eligibility and the clinic's rules on that invoice's own day (an earlier invoice never
    changes). The plan's Agreement card and `GET /treatment-plans/:id/invoices` show, each labelled: Agreed price (before VAT), Billed so far
    (before VAT), VAT billed so far, Total billed (including VAT), Remaining to bill (before VAT), and — for this patient now — the VAT of the
    agreed price and the agreed price including VAT.
42. *v1.61* — **VAT checked at issue** (owner decision 2026-10-31: «الضريبة تحسب وفق أهلية المريض والقواعد المعتمدة وقت إصدار الفاتورة»).
    Under the invoice lock, *Issue* (also *Issue and save payment*) reads the tax terms again — the clinic's `vat_rate`; `vat_exempt_citizens`
    with the patient's nationality and the branch country (`vat_exempt_reason`); each service-linked line's `vat_exempt` against its
    service — and compares them with the draft. Any difference → **409 `invoice.vat_changed`** with `details { code, before, after }`;
    nothing is issued, no number taken, nothing edited. *Refresh* (rule 16) re-reads the terms on **every** draft kind — visit, manual,
    plan, check-in, `plan_agreement` — and re-snapshots each service line's flag even where it does not rebuild lines (a
    `plan_agreement` line has no service: header only, never repriced); the totals follow, then the issue succeeds. A **service
    line's tax follows its service**: the API takes `vat_exempt` from the service and ignores what is sent; a line without a service
    keeps its own flag. An issued invoice keeps the checked terms for good: a later change of nationality, rate or service never changes
    it, its credit notes (their tax is the invoice's own) or its PDF data; the issue is audited once, with `vat_terms` (rate, reason,
    exempt lines). Cancelling a draft or issued invoice and credit notes are not checked.

41. *v1.58* — **Additional costs are billed only when approved**: `encounterLines` leaves out a procedure linked to a request that is not
    `approved`; the plan invoice bills the planned procedure the approval created (per session) or the raised agreement total (fixed
    price). The approval's write and the state change are one transaction; repeating an approval changes nothing (409).

43. *v1.63* — **Clinic e-invoicing (ZATCA)** (finish plan D2 / D3 / D18; `specs/063-clinic-einvoicing/`). A clinic is *onboarded* when its Owner has completed ZATCA's
    onboarding in the app (tax details → one-time code → compliance certificate → compliance checks → production certificate) for an environment (*sandbox* — our own
    test provider —, *simulation* or *production*); the clinic keeps one **solution unit** per environment (the signing identity and the chain position; the key is stored
    sealed and never leaves the server). The feature is a per-clinic switch, **off until onboarded**; a clinic that has not entered its e-invoicing settings sees no change.
    When it is on, **issuing an invoice or a credit note creates its e-invoice document in the same transaction**: a UBL 2.1 XML (simplified tax invoice 388 / credit note
    381, subtype 02; standard 01 only if the insurer-share mode needs it) signed with the unit's certificate, the unit's next counter value (ICV) and the previous document's
    hash (PIH), a UUID, the invoice hash and the Phase 2 QR (nine TLV fields). The unit's row is locked in the **last** block of the issue transaction so the chain has no gap
    and no fork; `admitIfPaid`, notifications and every call to ZATCA run after commit. Tax: a taxable line is category S at the clinic's rate; a line under the clinic's
    citizen exemption is category Z with exemption reason `VATEX-SA-HEA` and the patient's national ID and name on the document; an invoice with a service line exempt for
    any other reason is **not issued** as an e-invoice (message names the service). The document's totals equal the invoice's to the halala, else the issue is refused. The
    desk is warned **before** issue (Today card, check-in, payment dialog) of anything that would stop it; a refused issue points to *Admit unpaid* / fix the patient.
    **Reporting**: simplified documents are reported in the background within 24 hours of generation, retried with growing pauses, warned at 20 and 24 hours, and never block
    the desk; a rejected document keeps ZATCA's reason and is corrected by a credit note (*Credit and reissue*). **An issued invoice is never cancelled** (drafts only,
    rule 19). Before onboarding or with the switch off, an invoice is issued as before: with a Phase 1 QR (basic fields) if the clinic
    has entered its VAT number, never reported. Certificate: a renewal keeps the old certificate valid; after expiry or revocation the clinic's certificate rule applies (default:
    issuing is blocked; the Owner's audited emergency switch lets Phase 1 invoices out with a warning, and only while the certificate is expired or revoked - with a valid certificate the switch changes nothing and invoices keep being signed). Printed invoices and credit notes show the fields ZATCA's Annex 2 requires, Arabic
    always present. Endpoints: `GET /einvoicing/status`, `PUT /einvoicing/settings`, `POST /einvoicing/onboarding/{start,compliance-csid,compliance-checks,production-csid}`,
    `POST /einvoicing/certificate/{renew,revoke}`, `PUT /einvoicing/{switch,emergency}`, `GET /einvoicing/documents[/:id[/xml]]`, `POST /einvoicing/documents/:id/retry`,
    `POST /invoices/:id/credit-and-reissue`. Permissions (§20): **E-invoicing Read** — Owner, Admin, Accountant; **E-invoicing Manage** — Owner only; the XML download needs Read
    and is limited to Owner and Accountant. Open owner decisions: the insurer's share (one document per buyer, per visit or per period) and the certificate rule. *v1.63.1* (063 hardening, planner review): **what an invoice prints is what was signed, fixed at issue.** Each document keeps its `print` (lines, tax subtotals by rate, totals and, for a citizen, the buyer name and national ID - exactly as the XML carries them) and its `seller`; a Phase 1 invoice or credit note (switch off, emergency, before onboarding) keeps the seller and the basic QR (tags 1-5) it was issued with. **Dates are Saudi time**: IssueDate, IssueTime and the QR timestamp come from one function in Asia/Riyadh with no suffix. The reporting run walks each unit in chain order, answers only HTTP 400 with *rejected* (401/403 stop the unit and tell the Owner, anything else is retried), still reports for a suspended or cancelled clinic, and extends its lock; a credit note follows its invoice (a note on a signed invoice is a signed document whatever the switch says; any other is Phase 1 and never blocked); the clinic name is limited to what fits the QR (150 UTF-8 bytes); the application role cannot delete a signed document; master-key rotation covers the unit's sealed key and secrets; support sessions cannot write to e-invoicing or read the signed XML; the status panel lists the drafts that would refuse an issue (an exempt service line, a citizen without a citizen ID).
44. *v1.63.8* — **A billed service is locked** (the clinic tester's notes of 2026-11-05; owner go the same day; `docs/agents/claude-queue.md`, *Paid services locked*).
    **Billed.** A procedure is *billed* while it is on a line of an issued invoice - `issued`, `partially_paid`, `overdue`, `paid` or `refunded` - through the line's
    `procedure_id`, or through the `planned_procedure_id` it performed on a plan invoice (rule 21), **unless** that line is fully credited (below) or its invoice is
    (`credit_patient` + `credit_insurer` at or above `total`, the way rule 19 reads *fully credited*). Paid or not: an issued invoice has its number and, in a clinic that
    signs (rule 43), a signed document, so it is never edited (rule 19). **Locked.** While a procedure is billed, a change to its **service and its name** (the
    invoice line's description), **tooth or surfaces, quantity, unit price, discount, its plan link and its additional-cost link** (they decide which line is its own and what is
    billable), and **any change of status** - a cancellation or removal, or a cancelled procedure revived - are refused - 409 `procedure.billed_locked`, naming the invoice number and the way out (*request a
    return*); its notes, material and shade, which are not on the invoice, stay editable. **Not locked:** a procedure on no invoice or only on a draft (edited as before;
    *removing* one is the existing cancel - a soft delete: the row, its audit entries and its history stay, and the draft's refresh drops its line); a procedure under a
    **fixed-price plan** (§11 rules 20-22), whose money is on the `plan_agreement` line, not on the procedure; and a procedure whose invoice or line is fully credited, which
    is how *credit and reissue* (rule 43) frees the old procedures. *Unpaid* therefore means *not on an issued invoice*; an issued invoice nobody has paid yet is locked like a
    paid one. Replaces the v1.17 behaviour where cancelling a billed procedure went through with the warning `billing.credit_note_suggested`.
    **A line's remainder.** A credit note is tied to a line by `procedure_id` (the whole-line note) or by the new nullable `credit_notes.invoice_item_id` (every note made
    for a line, a part note included; the whole-line note sets both from now on). A line's *remainder* per share is the line's gross for that share (its share plus its
    tax, as rule 20 takes it) minus the notes tied to it. The whole-line note credits the **remainder** and is allowed once (`billing.credit_already_issued` now speaks of a
    second whole-line note only); a part note is bounded by the line's remainder **and** by what remains of the invoice's share; a line is fully credited when both of
    its remainders are zero. Notes made by stated amount alone (no line) lower the invoice's balances and never a line's remainder.
    **The return** is the only way out and reuses credit notes (rule 20); the only new thing is the request.
    (a) *Request* - **Invoices Request return** (§20: Owner, Admin, Accountant, Receptionist - all; Doctor - the visits they provide): names the procedure, a reason
    (3-500 characters) and either *the whole line* or stated `patient_amount` / `insurer_amount` (a part - a price correction). One open request per procedure; states
    `requested -> approved | declined | withdrawn`; the requester or an Owner withdraws. It needs an issued invoice with a line of that procedure whose remainder is not
    zero (else 409). The same person may request and approve; both names are recorded.
    (b) *Approval* - **Invoices Update**, the grant that already issues credit notes (Owner, Admin, Accountant; rule 20), no new approver grant. **One transaction** under
    the invoice's lock: the certificate gate (d), the credit note, the request set to `approved` with its `credit_note_id`, and - for the whole line - the procedure's
    status set to `cancelled`. The cancel goes through the same save path as any cancel: the procedure's `beforeProcedureSave` checks and derivations (dental chart, plan
    link) run first, before the transaction opens; its `onProcedureSaved` reactions (the tooth's chart state, a plan item returning to open) run right after the commit - they
    cannot run inside a transaction, for any cancel - and a failed reaction is logged and handled as for any cancel (the chart is corrected by saving it again), never undoing
    the note or the cancel. So the note and the cancelled procedure are never apart. A part request issues a part note tied to the line and the procedure **stays billed and
    locked**; further part requests are allowed until the line is fully credited, and then it unlocks. The approver may approve less than was asked (a part of a whole-line
    request), never more, and may decline with a reason. Approval is a compare-and-set on `requested`; a holder of Invoices Update may still credit directly
    (`POST /invoices/:id/credit-notes`, rule 20 unchanged), and a note that leaves the line's remainder at zero unlocks the procedure and closes an open request on it as
    approved by that note.
    (c) A cancelled procedure that has a line on an issued invoice - credited in full by a return, or a historic cancel that was never credited - is **not revived** (409
    `procedure.credited_no_revive` / `billed_locked`): the invoice has it, and corrected work is a new procedure. The plan's own writer is guarded the same way: completing a plan
    item by linking a billed procedure of the visit is refused as a change of its plan link. After a whole-line return the corrected work is entered as a **new** procedure and billed by a new draft (the visit's supplementary draft, rule 39); a closed visit is
    **reopened as usual** first (§9). Nothing on an issued invoice is ever changed.
    (d) *With e-invoicing* (rule 43) the credit note is an ordinary one: when the invoice has a signed document the note gets its own signed document naming the invoice,
    chained at the next place and reported within 24 hours; when the invoice is Phase 1 the note is Phase 1 with its own basic QR. The certificate gate applies to the
    approval: with no valid certificate and no emergency switch, approving is refused with the certificate message (409), the request stays `requested` and nothing changes
    (a return never writes outside the chain); with the Owner's emergency switch the note is Phase 1. Declining and withdrawing never touch the chain. A return on an issued
    but **unpaid** invoice lowers its balance and nothing is refunded; a return of a **paid** line leaves a *credit due* (rule 20) and the money goes back only through a
    refund (Payments Refund) under rule 49. The existing branch-scoped approval remains available when the approver cannot refund.
    (e) *Locking.* Every procedure save that changes a locked field or the status, and every approval, takes the visit's invoices (and the plan invoice of its planned item)
    `FOR UPDATE`, by id, before it reads the billed state and writes; `issue` already locks its invoice row (rule 43's order - invoice, patient billing, unit - is kept). An
    edit racing an issue therefore either lands first (the issue bills what was saved) or finds the invoice issued and is refused; there is no moment in which an issued line
    and its procedure disagree.
    (f) Every transition is self-audited with its actor (`procedure_return`: requested, approved, declined, withdrawn - the approval's entry names the credit note); a request
    tells every holder of Invoices Update who works in the invoice's branch (assigned to it, or with access to every branch) by a bell notice, and a decision tells the requester. **Data**: table `procedure_return_requests` (§19; forced
    row-level security; `invoice_id`, `invoice_item_id`, `procedure_id`, `requested_by`, `reason`, `kind` whole | part, the stated amounts, `status`, `decided_by` /
    `decided_at`, `decision_reason`, `credit_note_id`) and the nullable `credit_notes.invoice_item_id`; one migration with the per-organisation grants step for Invoices
    Request return (the system roles above and custom roles that hold Invoices Update or Create), its rollback file, the migration test and the RBAC matrix, as Invoices Send
    had. **No procedure or invoice row changes**: procedures already on issued invoices are locked from the deploy.
45. *v1.63.11* - **The account statement, by doctor** (the clinic tester's notes of 2026-11-05; owner decision the same day). `GET /patients/:id/statement` (Invoices Read; optional `from` and `to`,
    `YYYY-MM-DD`, on the invoice date) reads the patient's **issued** invoices - `issued`, `partially_paid`, `overdue`, `paid`, `refunded`, never a draft or a cancelled one - and groups them into
    **numbered tables, one per doctor**, then a last table *Not linked to a doctor* for hand-made invoices. A doctor is the invoice's attribution (§15: the visit's provider; a plan invoice's plan
    provider; a check-in invoice's appointment provider). Tables are numbered by the date of their first row (Table 1 is the doctor seen first). The rows of a table are the invoices **by the date and
    time of the visit they bill** - the encounter's date and time; a check-in invoice the appointment's start; a plan or hand-made invoice its issue time - oldest first, each **linked to the visit**
    (its number, and in the app a link to it; an invoice with no visit shows its own number). A row carries the invoice number, the descriptions of its lines, the patient's share billed
    (`patient_total`), **what the patient paid** on it (`patient_paid`: payments minus refunds), what was credited (`credit_patient`, the credit notes listed beneath), the balance (`patient_balance`;
    a credit due reads as in rule 20) and, for information, the insurer's share (`insurer_total`, `insurer_balance`). A table totals its rows - **what the patient paid at that doctor**, billed,
    credited, owing - and one grand total closes the statement. Every figure is the invoice's own stored figure, never recalculated, so the statement is net of credit notes and refunds exactly as
    each invoice shows it.
    - **Returns** (rule 44): an approved return is its credit note (a credit row beneath the invoice with the note's number and date); a **requested** return shows as *Return requested* beside the service
      until it is decided - no amount moves, and neither the reason nor the requester is shown; declined and withdrawn requests are not shown.
    - **Who reads what**: with Invoices Read `all` (Owner, Admin, Receptionist, Accountant) the whole statement - every doctor's table, each payment (date, time, method, amount, who took it) and each credit
      note, as the invoice detail already shows them. A **doctor** (Invoices Read `summary`) gets **only their own tables** - the invoices attributed to them, as everywhere in billing - with the
      totals the summary scope has always shown, the share billed and the balance: **never** a payment, what was paid, a credit note, or another doctor's table (not even its name). An Assistant has no access.
      The statement is no wider than the invoice detail: nothing in it is a figure a user could not already open invoice by invoice.
    - **Branches** (§6 rule 35): the statement follows the **patient-file rule** - every branch, even for a reader limited to some branches - because it is about the patient, as `GET /invoices?patient_id=`
      already is. Reading an invoice or a visit of another branch by its id is clinic-wide as well (only writes there answer 404), so the visit links work from every branch. This is deliberate and no wider
      than what the reader can already open: the statement shows figures only, never more than the invoice detail lists.
    - **Credit due** (rule 20): an invoice whose credit notes exceed what the patient owes has a negative `patient_balance`. A row shows it as **Credit due**, positive, in its own column, and its *Owing* is 0.
      A table and the grand total keep two separate lines - *Owing* (the sum of the positive balances) and *Credit due* (the sum of the credits owed back) - and **never net one against the other**.
    - **Size**: at most the latest 500 invoices; beyond that the answer carries `truncated`, the totals cover **only the rows shown**, and the print says so **beside the totals** ("The totals cover only the latest 500
      invoices") as well as asking for a period, so a partial sum is never read as the whole account.
    - **Where**: *Print statement* on the patient's Billing tab (it replaces the page of totals and open invoices) and a new **Patient statement** button in the visit's billing area, for anyone with Invoices
      Read, on a visit that is not cancelled - nobody has to open the patient file. The visit's button prints the same statement for the visit's patient with this visit's row marked. Both are a bilingual PDF
      through the report pipeline (rule 26), audited as `print` of the patient (the audit names the patient, never an amount).
    - A read only: no schema, migration, grant or write.
46. *v1.63.12* - **The collection ticket** (the clinic tester's notes of 2026-11-05, item 4; owner decision the same day: *small printed ticket after the fee*). A small roll-paper ticket for **one payment**, printed
    the moment the money is taken, so the patient leaves the desk with proof of what was paid, to whom, for which visit and what is still owed. It is **added to** the A4 receipt of rule 26, not a replacement.
    `GET /payments/:id/ticket` (Payments Read - the same scope rule as the payment itself, rule 37: a reader limited to their own collections gets the tickets of the payments they took, another's is 404)
    returns everything the ticket prints in one answer; the print is a bilingual PDF through the report pipeline (rule 26), 80 mm wide (the height follows the content), audited as `print` of the payment.
    - **It is a payment receipt, never a tax invoice** (planner decision 2026-11-06): the ticket carries the clinic's VAT number and may carry the invoice's QR, so a reader could take it for the tax document. It is therefore **titled
      *Payment receipt* (إيصال دفع)** and carries the line ***This is not a tax invoice* (هذا ليس فاتورة ضريبية)**, in Arabic and English, **in every case** - with or without a QR, a test document, a refund (*Refund receipt*) or a copy.
      The invoice stays the tax document; the QR printed on the ticket is the invoice's, as the invoice's own print shows it.
    - **What it carries, in this order** (a fixed list in this feature; the clinic's choice of fields is the second step, below):
      1. **Letterhead**: the clinic's logo, name (Arabic and English), **clinic licence number** (`Organization.license_number`, §5) and **VAT number** (`Organization.tax_id`); a line missing on the clinic is left out, never printed empty.
      2. **The visit**: the day's **ticket number** and the **room** of the appointment (rule 24 of §8; the check-in appointment of the invoice, else the visit's appointment - a payment with neither prints no ticket-number or room line),
         the **doctor** (the invoice's attribution, §15) with their **licence number** when they have one, and the **patient** (name and file number; never the national ID, phone or date of birth).
      3. **The collection**: date and **time of collection** in the clinic's time zone (the payment's `created_at`, not the back-dated payment date; when the two differ the payment date is printed as well), the **invoice
         number** (or *Check-in fee* wording when the invoice is the check-in invoice), the ticket's own payment number, and **who took the money** (name; employee number when set).
      4. **The payment, by type**: method (cash, card, transfer, ...) and **the amount paid**, the reference number for a card or transfer; a **refund** prints the same ticket headed *Refund* with the amount shown as money returned.
      5. **How the amount came about**, from the invoice's own stored figures (never recalculated): the invoice total, the **discount** (`discount_amount`, with its percentage when `discount_type` is percentage), the **company / file discount**
         (`discount_pct` of a coverage of kind *discount*, shown with the percentage and the company's name when it has one), the **insurer's share** (`insurer_total`, with the insurer's name and the co-pay percentage) and **the patient's
         share**; a line whose figure is 0 is left out.
      6. **Where the account stands after this payment**: *Paid so far* (the patient's net payments up to and including this one) and *Remaining* (the patient's share less credit notes dated before it and less that net payment,
         never below 0; a credit due is not shown on a ticket). Because both are computed from the rows up to this payment, **a reprint a month later shows exactly the first print**.
      7. **QR**: the invoice's **e-invoice QR** (rule 43) when the invoice has one - the Phase 2 QR of a signed document or the Phase 1 QR stored on the invoice - drawn as a vector path (as `EInvoiceQr`); with none, **no QR is printed and none is
         invented**. Under the *Test document* wording of rule 43 the ticket carries the same statement.
    - **Where**: a **Print ticket** button in the payment dialog's success step (the desk takes the payment and prints with one click; this is the only extra click), on every payment row of the invoice page (and of the patient's Billing tab where
      its payment rows already carry a print control). The Today card's *Receipt* and *My collections* open the invoice, whose payment rows carry the button, so neither needs one of its own. A reprint is marked **Copy** on the ticket (the first print, made from the dialog, is not), and the audit counts it.
    - **Printing**: the ticket opens as the PDF in the print preview at 80 mm; nothing is sent to a device, and no driver or thermal-printer protocol is built (a clinic's roll printer prints a page of that size). A narrower roll is a later setting.
    - **Who can print**: whoever can read the payment (Payments Read); a doctor and an assistant have no Payments Read and so no ticket (the doctor's own payments are not theirs to print). A cancelled invoice's payment cannot exist (rule 19).
    - **No-charge follow-up ticket** (*v1.73.2*): the check-in invoice success dialog, the waiting-room print shortcut (§8 rules 27 and 32),
      and *Print ticket* in the visit's invoice list offer an 80 mm visit ticket for an issued, settled check-in invoice with a
      zero-priced follow-up line and zero total. The ticket shows the patient's name and file number, visit date, doctor, invoice number, zero total, and the
      waiting number and room when available. The title identifies it as a no-charge visit ticket. Printing requires Invoices
      Read and Payments Read as for the waiting-room shortcut (§20), and uses the invoice print audit. No payment, collection
      reference, receipt number, or payment method is created. The success dialog also offers *Print invoice* to users who can read the invoice.
    - **The second step (not built here)**: the clinic choosing which of the lines 1-7 to print (a setting under Billing settings) and a narrower roll; the fixed list above is kept as one list in one place so that setting only filters it.
    - **Not built - a QR "to view on the mobile"** (the tester's request): a code the patient scans to see their payment on a phone needs a **public page showing a patient's money with no sign-in**, a separate decision the owner has not
      made (privacy, what it may show, how long a link lives). Until then the only QR on the ticket is the invoice's e-invoice QR; no link, no patient identifier and no amount is ever put in a code by this feature.
    - A read only: no schema, migration or grant; the only data it needs (ticket number, room, licence, tax number, discount and coverage figures, QR) is already stored.
47. *v1.63.13* - **The cash count (custody check)** (owner's requirement of 2026-10-24: *every money detail is recorded under the user who collected it, so the accountant can count each person's custody and find any shortage*;
    owner's go of 2026-11-05: schedule it after the ticket). Rules 25 and 37 already say **who collected** each payment and refund (`received_by`) and how much cash each person should hand over; what was missing is the
    comparison with **the cash actually counted**. The total collected alone proves no shortage - only *expected cash* against *counted cash* does. A read of figures that already exist plus one new record; **no payment, refund, invoice or
    credit note is created or changed by a count**.
    - **Custody of a cashier in a branch** (`cashier` = any user who recorded payments: reception, doctor, assistant, accountant). Between two counts it is *Opening* (the float left by the previous live count of that cashier in that branch)
      **+ cash received − cash refunded** by that cashier on invoices of that branch, taking the rows by the instant they were **recorded** (`created_at`, as rule 37 - never the back-dated `payment_date`) after the previous
      count and up to this one. **Card, bank transfer, insurance and other methods are never custody**: they are shown for information and never enter the expected amount. A refund belongs to the user who recorded it (rule 37), so a cash
      refund of another person's payment lowers the refunder's custody and never re-attributes the original payment; the expected amount may therefore be negative and is shown as it is.
    - **The first count of a cashier in a branch is a baseline, not a comparison.** Before it nobody has said what the drawer held, so expecting "every cash payment ever collected" would report a false shortage on a clinic that has run for
      months. A baseline **fixes the float and starts the chain**: it records the counted amount, the amount handed over and the float left, **no expected amount and no difference** (they are empty, never 0), it is shown as *Baseline* and
      is never open, reviewed or counted as balanced. Only counts after it compare. Voiding the baseline (it is the latest) makes the next count a baseline again.
    - **Insurer payments are never custody**: the system records an insurer payment only by bank transfer, cheque or other (§12 rule 22) - there is no cash method - so it never enters the expected cash. Cash that an insurer hands over at the
      desk is outside this count until the owner decides to add a cash method for insurer payments (then it would count in the custody of the user who recorded it, like a cash patient payment).
    - **A payment is never reversed or deleted** (rule 19): what undoes cash is a **refund row**, which belongs to the period in which it is **recorded** (`created_at`). A period that has been counted is **never recalculated** - its figures
      are fixed at the count - so a refund of a payment from an earlier, counted period lowers the custody of the period it is recorded in.
    - **`GET /billing/cash-position?cashier_id=&branch_id=`** (Cash Counts Read; defaults: the reader, the active branch; a branch outside the reader's set 404; under the (a) scope only the reader's own position, another person 403): opening, cash received, cash
      refunded, **expected cash** (for a cashier with no previous live count: `baseline: true` and no expected amount), the non-cash totals by method for information, the previous count and the time the period began. Read-only, not audited.
    - **Counting** - `POST /cash-counts` `{ cashier_id, branch_id, counted_amount, handed_over_amount, note? }` (Cash Counts Record): the counter counts the cash in the drawer and, in the same step, records how much of it is taken away (handed over
      to the accountant or the safe; `0 <= handed_over_amount <= counted_amount`). The server fixes everything at that instant, in one transaction: whether it is a baseline (no previous live count: nothing is compared), the period (from the previous live count's time, `counted_at` = the server clock, never typed), the
      opening, received and refunded cash, the **expected** amount, the **difference = counted − expected** (negative = *shortage*, positive = *surplus*, zero = *balanced*) and the **float = counted − handed over**, which is the **next count's
      opening**. A payment of that cashier and a count are serialised (one lock per organisation, cashier and branch), so a row recorded while the count runs falls in this period or the next, never in neither or both. Amounts are validated in the
      currency's digits (rule 36); `counted_amount` may be 0. **Nobody counts their own cash** (403 `cash_count.self_count`) - the person holding the cash is not the only one checking it - **except the Owner** (a clinic with an Owner and no Accountant would otherwise never be counted); the same one-function rule as the reviewer's (`mayCount` beside `mayReview`). The *Count cash* button is not offered on the reader's own row unless they are the Owner.
    - **A count is never edited.** A baseline and a balanced count are final. A count with a difference is **open** until reviewed. A **voided** count can be neither reviewed nor voided again (409 `cash_count.voided`).
    - **Review** - `POST /cash-counts/:id/review` `{ resolution: explained | accepted, note }` (Cash Counts Review; note 3-300 characters, mandatory): the reviewer states what became of a shortage or a surplus (*explained* - a cause was found,
      for example a mistaken entry or a recount; *accepted* - the clinic accepts the difference). **The review records the decision, not money**: no ledger, payment or invoice row is created, a recovery from the cashier or a write-off happens outside
      the system and is named in the note. A reviewer is **never the cashier or the counter** (403 `cash_count.reviewer_conflict`) - **except the Owner, who may review any count** (a small clinic with an Owner and a receptionist and no Admin would otherwise never be able to close a
      difference; an Owner who collects cash or counts is covered the same way; the owner's decision of 2026-11-06). A baseline or balanced count cannot be reviewed (409).
    - **Void** - `POST /cash-counts/:id/void` `{ reason }` (Cash Counts Void - Owner only; reason 3-300): only the **latest live count** of that cashier in that branch (an older one 409 `cash_count.not_latest`); it stays visible, marked voided, and the
      period reopens (the count before it is the boundary again, so the next count covers both periods). It is how a miscounted entry is corrected: void, then count again.
    - **Reads** - `GET /cash-counts` (Cash Counts Read; `cashier_id`, `branch_id`, `from`, `to`, `open=true` for the unreviewed ones; branches in scope, rule 35; under (a) only the reader's own) and `GET /cash-counts/:id`: every figure above, who counted, who
      reviewed, the resolution and note, voided state. A cashier **sees their own counts and their result** - a shortage is never kept from the person it is recorded against.
    - **Record** - one table `cash_counts` (forced row-level security, §19; added to the tenant export; no soft delete - a count is voided, never deleted): `organization_id`, `branch_id`, `cashier_id`, `counted_by`, `counted_at` (server clock),
      `period_from` (the previous live count's `counted_at`, null for the baseline), `is_baseline`, `opening_amount`, `cash_received`, `cash_refunded`, `expected_amount`, `counted_amount`, `handed_over_amount`, `float_amount`, `difference`, `note`,
      `resolution` (`explained` | `accepted`, null until reviewed), `resolved_by`, `resolved_at`, `resolution_note`, `voided_at`, `voided_by`, `void_reason`; money `numeric(13,3)` (rule 36). Checks: `handed_over_amount` between 0 and `counted_amount`;
      `float_amount = counted_amount - handed_over_amount`; a baseline has no `opening_amount`, `cash_received`, `cash_refunded`, `expected_amount` or `difference` (all null) and every other count has all of them, with
      `difference = counted_amount - expected_amount`; a resolution needs its reviewer, time and note and never exists on a baseline or a balanced count; a void needs its actor, time and reason.
    - **Hand-over slip**: the existing slip of rule 37 prints from a count too, with *Counted*, *Expected*, *Difference*, *Handed over* and *Float left* and the signature blocks *Handed over by* / *Received by*.
    - **Audit**: every count, review and void is recorded by its own service (rule 8 of §17) with the actor, the cashier, the branch and the amounts.
    - **Where**: the cash summary's *By receiver* card (rule 25) gets **Count cash** on each person's row for Cash Counts Record holders (one click opens the position and the two amounts - no navigation); a *Cash counts* page under *Billing*
      (`/billing/cash-counts`) lists counts with *Open differences* and holds the review dialog; *My collections* shows the reader's own latest counts.
    - **Not built (limits of this feature)**: reconciling card, transfer or insurance money against the bank or the card terminal; counting by banknote denomination; several drawers for one cashier; **cash paid out of the drawer for clinic expenses** - until an
      expense record exists, such a payment is recorded as **handed over** with the reason in the note; automatic reminders for an open difference; blocking the front desk when a count is missing (a count never blocks a payment).


48. *v1.63.19* - **A branch's price list** (owner note 2026-11-12: *the services and categories I uploaded were not activated*). Services belong to a branch; categories belong to the clinic (as before). A branch made after the
    first starts with the **oldest other branch's price list that has one** (every service by name, with its category, price, duration, kind, VAT flag and status; **not its code**, which is unique in the clinic). A branch that
    is already empty can be filled the same way: `POST /services/copy-from-branch { from_branch_id }` (Services Write) copies into the **active** branch. Both are insert-only by name - a service the branch already has, its price and its
    category are never changed; the answer is `{ added }`; the same branch, or a branch the member does not work in, is refused (409 `service.copy_same_branch` / 404). Self-audited (`service.copy_from_branch:n`). The built-in dental defaults have English and Arabic names; when a default service already exists with no Arabic name, seeding may fill that missing label only. It never replaces a non-empty clinic-edited Arabic name or changes the service's price, status, category, duration, code or dental kind.
    *Services* shows a *Copy price list* control while the active branch has no services.

49. *v1.65* — **Settlement after payment** (owner approval 2026-11-22, queue item 6).
    (a) A standalone refund is allowed only if its amount is covered by the patient's unconsumed credit due on that invoice.
    An explicitly classified `payment_error` with a recorded reason may reverse money entered as received in error and reopen
    the invoice balance. Other refunds that would create or increase debt return 409 `billing.refund_creates_debt`; existing
    payment limits, invoice scope, currency and cash custody rules apply. Approved cancellations that reduce what was charged
    use a credit note, including service returns and post-payment discounts.
    (b) Staff enter a discount as an amount or percentage of the invoice's patient share before invoice-level discount. Use the
    rule 30 organisation ceiling and include prior discounts in the cap check so splitting requests cannot bypass it.
    Invoices Discount is required to request it. Issuing the discount note also needs Invoices Update. Above the ceiling,
    a different user with Invoices Update,
    Invoices Discount and Billing Settings Write must approve. Pending or declined requests move no money. An approved discount
    issues a reasoned credit note, leaves the original issued lines intact and cannot exceed the uncredited patient share.
    The cap compares shares before tax; a percentage discount's credit note carries the tax of that share. Invoice-level
    patient credit notes count as prior discounts. A request from a user without Invoices Update always waits for that
    approval. What the request will do with the new credit is checked when it is made, and the paid condition again at
    approval. The requester may withdraw a pending request but never decline it.
    (c) For a return or discount on a paid or partly paid invoice, show the part of the adjustment that lowers outstanding debt
    and the newly available patient credit separately. Staff choose to refund, retain, or apply that credit to another open
    invoice. A full return defaults to refund for a user who can refund, with confirmation. A choice may use part of the credit,
    with the remainder retained. Insurer credit stays separate. A return approval follows rule 44 and can retain credit for a
    separately authorised staff member to settle later. Cash out requires Payments Refund and stays linked to eligible original
    receipts and their methods. Applying credit requires Payments Create and Invoices Update and access to both invoices for the
    same clinic, patient and currency. It cannot exceed the source credit or destination debt. It affects invoice balances and
    waiting-room settlement under rule 33. It does not enter custody or cash collection totals.
    (d) When one operation issues a note and settles its new credit, the note, refund or application, relevant approval decision,
    and resulting balances commit together under invoice locks. Required credit-note issuance under rule 43 must succeed before
    the local operation commits. Later asynchronous reporting follows rule 43. A retry of the same confirmed settlement
    must not issue another note, refund or application. Keep the note, payment, decision and application linked and auditable.
    (e) Invoice detail and the patient statement distinguish receipts, refunds, credit notes, credit applied and credit remaining.
    Net billed reports use the original invoice's provider attribution and the credit note's date. Collection totals include
    actual refunds on the refund date. An Owner-only financial report flags historical refunds with evidence of invoice debt
    reopening, shows current outstanding and identifies inconclusive history. The report makes no changes to old records.

50. *v1.80* — **Bilingual dental service catalogue** (owner-supplied catalogue, 2026-11-30). The 15 categories and their Arabic and English names, plus the coded and uncoded services in `service/dental-catalogue.seed.ts`, are the clinic's starter defaults. Services remain branch-specific; categories are shared by the organisation. Existing service rows matched by the source name or an explicit alias keep their id, English name, non-empty Arabic name, code, price, status, duration and category; seeding fills only missing Arabic names, missing category links and an unused `DENT-*` code. The service code stays unique per organisation, so the same code is assigned no more than once across branches. A new branch inherits the existing price-list copy rules and never duplicates an organisation-wide code.
    - A quoted exact SAR price remains exact. For a finite range, the initial SAR default is its midpoint rounded to two decimal places; a `+` range uses the midpoint of the stated endpoints. The original approximate range is kept in the service's bilingual description. These are editable reference values, not universal prices.
    - Only a clinic whose configured currency is SAR receives those source prices and active status. For a non-SAR clinic the new service is created at zero and inactive with a prompt to set a local price. Services with no quoted price are likewise zero and inactive. A service stays inactive while an identified overlap awaits clinic review; its source name, code and quoted range remain available.
    - The six source overlaps are handled conservatively: the unspecified pediatric crown, implant-and-crown package, bridge retainer, pontic, moderate sedation, emergency pain relief and the general-anesthesia pediatric package stay inactive pending clarification of the material, inclusions or method. The per-unit bridge, emergency visit, IV sedation, general anesthesia and specified stainless-steel crown remain distinct catalogue rows. No price or item is combined silently.
---

## 13. Module 9 — Communication Center


### Entities

#### MessageTemplate

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| name               | String    | Required             | Template name                      |
| type               | Enum      | appointment_reminder/appointment_confirmation/follow_up/payment_reminder/general/report |  |
| channel            | Enum      | whatsapp/sms/email   | Target channel                     |
| subject            | String    | Optional             | For email                          |
| body               | Text      | Required             | Message body with placeholders     |
| variables          | String[]  | Optional             | e.g., ["patient_name","appointment_date"] |
| language           | String    | Default: "ar"        |                                    |
| is_active          | Boolean   | Default: true        |                                    |
| created_at         | Timestamp | Auto                 |                                    |

#### Message

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| template_id        | UUID      | FK → MessageTemplate (opt.) |                              |
| sent_by            | UUID      | FK → User            |                                    |
| channel            | Enum      | whatsapp/sms/email   |                                    |
| recipient          | String    | Required             | Phone number or email              |
| subject            | String    | Optional             |                                    |
| body               | Text      | Required             | Rendered message content           |
| status             | Enum      | queued/sent/delivered/failed/read |                        |
| sent_at            | Timestamp | Optional             |                                    |
| delivered_at       | Timestamp | Optional             |                                    |
| read_at            | Timestamp | Optional             |                                    |
| error_message      | Text      | Optional             | If failed, why                     |
| related_entity_type| String    | Optional             | e.g., "appointment", "invoice"     |
| related_entity_id  | UUID      | Optional             | ID of the related entity           |
| created_at         | Timestamp | Auto                 |                                    |

#### Notification (Internal/System)

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| user_id            | UUID      | FK → User            | Recipient user                     |
| title              | String    | Required             |                                    |
| body               | Text      | Required             |                                    |
| type               | Enum      | appointment/payment/system/alert |                         |
| is_read            | Boolean   | Default: false       |                                    |
| action_url         | String    | Optional             | Deep link to related page          |
| created_at         | Timestamp | Auto                 |                                    |

### Message Template Placeholders

```
{{patient_name}}
{{patient_first_name}}
{{appointment_date}}
{{appointment_time}}
{{doctor_name}}
{{clinic_name}}
{{branch_name}}
{{branch_phone}}
{{invoice_amount}}
{{outstanding_balance}}
{{follow_up_date}}
{{custom_message}}
```

### Automated Triggers (Background Jobs)

| Trigger                        | Channel           | Template Type              |
| ------------------------------ | ----------------- | -------------------------- |
| Appointment created            | WhatsApp/SMS      | appointment_confirmation   |
| 24h before appointment         | WhatsApp/SMS      | appointment_reminder       |
| 2h before appointment          | WhatsApp/SMS      | appointment_reminder       |
| Invoice issued                 | WhatsApp/Email    | payment_reminder           |
| Invoice overdue (configurable) | WhatsApp/SMS      | payment_reminder           |
| Follow-up date reached         | WhatsApp/SMS      | follow_up                  |

### Business Rules

1. All automated messages check `MarketingConsent` before sending.
2. Appointment reminders only sent for status = "Scheduled" or "Confirmed".
3. Message templates support Arabic and English.
4. Failed messages are retried up to 3 times with exponential backoff.
5. Users can send manual messages from the Patient Profile directly.
6. All messages are logged in the patient's communication history.
7. WhatsApp integration uses the WhatsApp Business API (external service — configured via environment variables).
8. SMS integration uses a configurable SMS gateway.
9. Email uses SMTP or a transactional email service (e.g., SendGrid).

### API Endpoints

```
GET    /api/v1/message-templates                    # List templates
POST   /api/v1/message-templates                    # Create template
PUT    /api/v1/message-templates/:id                 # Update template

POST   /api/v1/messages/send                        # Send message to patient
GET    /api/v1/patients/:id/messages                 # Patient's message history
GET    /api/v1/messages                              # All messages (filterable)

GET    /api/v1/notifications                         # Current user's notifications
PUT    /api/v1/notifications/:id/read                # Mark as read
PUT    /api/v1/notifications/read-all                # Mark all as read
```

### Redis Usage

- Message queue (Bull) for async message sending.
- Rate limiting on message sending (prevent spam).
- Cache notification count per user (TTL: 1 min).

### Communication Amendment (*v1.18*, feature 023)

Builds on v1.17 (invoices, patient balance), v1.16 (alerts bell §6 rule 12, hub tabs, own-patient definition §20
notes), v1.15 (follow-up date), v1.5 (canonical phone numbers §7 rule 3). The §14 `MarketingConsent` record is
introduced here (rules 1 and 13 need it); segments and campaigns stay in §14 / feature 024.

**Field changes**

| Entity | Change |
|---|---|
| MessageTemplate | + `whatsapp_template_name` (String, optional — the provider-approved WhatsApp template, rule 21), `is_default` (Boolean, default false — the template automation uses for its type, channel and language; at most one per combination), `updated_at`; `language` is `ar` or `en`; `variables` is derived from the body on save; templates are never deleted (`is_active = false`) |
| Message | `status` + `skipped` (rule 17); `sent_by` optional (empty = automatic); + `trigger` (enum `appointment_confirmation` / `appointment_reminder_24h` / `appointment_reminder_2h` / `invoice_issued` / `invoice_overdue` / `follow_up_due`, empty for manual), `template_type` (snapshot of the template's type, or `general` for free text), `dedup_key` (String, unique when set — rule 16), `attempts` (SmallInt), `provider_message_id` (String), `failed_at`, `resend_of_id` (FK → Message), `updated_at`; `related_entity_type` is `appointment` / `invoice` / `encounter` |
| Notification | + `organization_id`, `read_at`, `event_key` (String — unique per user when set, rule 23), `title_key` / `body_key` / `params` instead of fixed text (rendered in the reader's language); `type` stays `appointment` / `payment` / `system` / `alert` |
| MessageAutomation (new) | `organization_id`, `trigger` (unique per organisation), `is_enabled`, `channels` (ordered list of channels), `offset_minutes` (the invoice-issued delay or the overdue delay; fixed for reminders), `enabled_at`, `created_at`, `updated_at` — one row per trigger (rule 14) |
| Organization | + `message_window_start`, `message_window_end` (HH:mm, default 08:00–21:00, rule 15) |
| MarketingConsent (§14) | as §14, + `updated_by` (FK → User), `created_at` |

**Business rules (continued)**

10. **Templates**: a body uses only the placeholders above; each type allows the common ones (`patient_name`,
    `patient_first_name`, `clinic_name`, `branch_name`, `branch_phone`, `custom_message`) plus its own —
    appointment types: `appointment_date`, `appointment_time`, `doctor_name`; `follow_up`: `follow_up_date`,
    `doctor_name`; `payment_reminder`: `invoice_amount`, `outstanding_balance`; `general` and `report`: the common
    ones only. Saving refuses any other placeholder, naming it; an e-mail template needs a subject. Every organisation
    is seeded with default Arabic and English templates for each type and channel automation uses and a `general`
    template (insert-only: a clinic's edits are never overwritten). Making a template the default clears the previous
    default of its type, channel and language; deactivating a default leaves none (automation then skips, rule 17).
    *v1.51 (1b)* (§28 RX17): `MessageTemplate.type` += `prescription` with `prescription_number`, `prescription_lines`,
    `verify_code` and `doctor_name`; `Message.related_entity_type` += `prescription`; seeded bilingual templates. *Built in
    phase 1b*: six seeded `prescription` templates (WhatsApp, SMS, e-mail × Arabic, English — `seed_key`
    `prescription.<channel>.<language>`, insert-only at boot as the others); the placeholders are fifteen; the manual
    routes (`/messages/preview`, `/messages/send`) refuse `related.type = prescription` (400) — a prescription is sent from
    the prescription only; `prescription_lines` comes from `formatPrescriptionLines` (`shared/message-placeholders.ts`,
    mirrored in the client, fixture parity).
11. **Rendering**: placeholders are filled when the message is created, from the patient, the branch, the
    organisation and the related record — dates and times in the branch time zone, in the template's language,
    amounts in the organisation's currency. `invoice_amount` is the related invoice's patient share, or, for a
    message about several invoices (the overdue trigger, or a manual message without an invoice), the sum of their
    unpaid patient balances; `outstanding_balance` is the patient's balance (§12 rule 24, positive part).
    `custom_message` is the sender's text (empty for automatic messages). A manual message whose text still contains
    a placeholder is refused. The stored subject and body are the rendered text; a later template edit never changes
    them.
12. **Recipient**: WhatsApp goes to `whatsapp_number` (else `phone`), SMS to `phone`, e-mail to `email`; numbers in
    the canonical international form of §7 rule 3 (branch country's dialling code). A number that cannot be made
    canonical fails the message at once, without retries (§21 #2).
13. **Consent**: service messages (every trigger, and every manual message — rule 2 of §14) use the channel opt-ins;
    a patient without a consent record has the defaults (WhatsApp, SMS, e-mail on; marketing off). The check is made
    when the message is sent, not when it is queued. A manual message on an opted-out channel is refused; an
    automatic one tries the next channel of its trigger (§21 #1). Marketing (feature 024) needs `marketing_opt_in`.
    Consent is read with Patients Read and recorded with Patients Update; each change stores the date and the user.
14. **Automation settings**: one `MessageAutomation` per trigger, created with the organisation (defaults:
    confirmation on [WhatsApp, SMS]; 24-hour reminder on [WhatsApp, SMS]; 2-hour reminder off [WhatsApp, SMS];
    invoice issued off [WhatsApp, e-mail], 60 minutes; invoice overdue on [WhatsApp, SMS], 7 days; follow-up on
    [WhatsApp, SMS]). A channel whose provider is not set up on the server is unavailable and skipped. Switching a
    trigger on sets `enabled_at`: only messages due at or after that moment are created, so enabling never floods
    patients with past events.
15. **Triggers** (evaluated by a background job every minute, per branch time zone):
    - *Confirmation*: an appointment created scheduled or confirmed, for a future time; due when created; sent until
      15 minutes before it starts. Not for an appointment created checked in, in progress or in the past.
    - *24-hour reminder*: due 24 hours before the start, sent until 2 hours before; *2-hour reminder*: due 2 hours
      before, sent until 15 minutes before. Only while the appointment is scheduled or confirmed (rule 2), and only
      when the appointment existed at the due time (a booking made after the mark gets no late reminder).
    - *Invoice issued*: due `offset_minutes` after the issue; sent only if the invoice still has a patient balance.
    - *Invoice overdue*: on the day an invoice with a patient balance is `offset_minutes / 1440` days past its due
      date; one message per patient per day, about all of that patient's invoices reaching the mark that day.
    - *Follow-up due*: on the `follow_up_date` of a completed encounter with `follow_up_needed`, unless the patient
      has a scheduled or confirmed appointment with the encounter's provider starting after the encounter.
    Patients soft-deleted or inactive get no automatic messages. Messages of a day-based trigger are sent only on
    their day.
16. **Send window**: automatic messages are created only between `message_window_start` and `message_window_end`
    (branch time); a message due outside it waits for the window and is dropped if its sending period (rule 15) ends
    first. **Deduplication** (§21 #4): `dedup_key` = trigger + patient + the date the message is about (appointment
    date for reminders, issue date, overdue day, follow-up date), and appointment id for confirmations (each booking,
    including a rebooking, is confirmed once). The unique key makes two scheduler runs send one message.
17. **Skipped**: when an automatic message cannot go out for a patient-level reason — every channel of its trigger
    opted out, no usable number or e-mail, no active default template in either language — it is stored as
    `skipped` with the reason in `error_message`, so staff can see why. Template language: the patient's
    `preferred_language`, else the other language.
18. **Sending and retries**: a message is created `queued` and sent in the background (Bull). A temporary failure
    (provider rate limit, timeout, server error) is retried up to 3 times with exponential backoff (1, 2, 4 minutes —
    rule 4, §21 #3); a permanent failure (invalid recipient, content refused) is not retried; the last error is kept.
    A message is sent at most once: its state is checked before every attempt and its id is passed to providers that
    accept an idempotency key. *Resend* (Messages Send) of a failed or skipped message creates a new queued message
    with the same text to the patient's current recipient, `resend_of_id` set. *v1.61.3* (audit MSG-03): a queued message
    that waited too long is skipped, not sent — 6 hours for an automatic message, 24 for a manual or campaign one. The time
    counts from the later of its creation and the send-window opening the worker last held it for (`deferred_until`), so a
    night outside the window does not use it up, while an outage or a backlog does. At sending time the worker also
    re-checks the appointment a reminder is about and the send window.
19. **Rate limits** (Redis): a user may send at most 30 manual messages per minute; at most 10 manual messages per
    patient per day. Body length: SMS ≤ 1 000 characters, WhatsApp ≤ 4 096, e-mail ≤ 10 000; subject ≤ 200.
20. **Read scope**: Messages Read (b) for doctors = the history of their own patients (an appointment or an
    encounter with them, as for clinical exports) with the text of `payment_reminder` messages withheld; the
    branch-wide message list needs full Messages Read. Receptionists, Admins and Owners read the whole branch.
21. **Channels** (§13 rules 7–9) are drivers chosen by environment variables (App. B): WhatsApp `meta` (WhatsApp
    Business Cloud API — a template with `whatsapp_template_name` is sent as that approved template, its body
    placeholders in order as the template's parameters; otherwise as text, which the provider may refuse outside
    its 24-hour conversation window), SMS `http` (a JSON gateway: `SMS_API_URL`, `SMS_API_KEY`, `SMS_SENDER`), e-mail
    `smtp` (the existing mailer); each also `log` (marks the message sent and writes it to the server log — §22
    step 6 "or logs it") and `none` (not set up). Tests use an in-memory driver.
    *v1.22*: credentials and sender identities are **per organisation** (§25 rules P20–P25): a message is sent through
    the organisation's own connected channel, or through the platform's identity (the environment variables above)
    only when the platform switched that organisation to *platform default*; otherwise it is recorded as `failed` with
    `errors.channel_not_connected` — never through another identity. E-mail carries the clinic's display name and
    reply-to; the sending address stays on the platform's verified domain.
22. **Delivery receipts**: `GET /webhooks/whatsapp` answers the provider's verification (`WHATSAPP_VERIFY_TOKEN`);
    `POST /webhooks/whatsapp` accepts status reports signed with `WHATSAPP_APP_SECRET` (HMAC-SHA256 of the raw
    body), matched by `provider_message_id`: sent → delivered → read, never backwards; a later `failed` report fails
    the message with the provider's reason. An unsigned or wrongly signed report is refused. SMS and e-mail stay at
    `sent`. *v1.22*: the signature is checked over the raw body with the secret of the Meta app the number is connected
    through (the platform's app for Embedded Signup, the stored app secret for a manually connected number); each entry
    of a call is routed to the organisation owning its phone number id **before** any
    `provider_message_id` is matched; an entry for a number nobody owns is skipped and noted, and the call still answers 200 (§25 rule P23). *v1.42*: the shared
    route `POST /webhooks/whatsapp` is on whenever `META_APP_SECRET` is set (Embedded Signup numbers), not only with
    `WHATSAPP_PROVIDER=meta`; its handshake accepts `META_WEBHOOK_VERIFY_TOKEN` (or the platform's
    `WHATSAPP_VERIFY_TOKEN`). A manually connected number posts to its own route `/webhooks/whatsapp/<token>`, whose
    entries are routed to that organisation only (§25 rule P23).
23. **Notifications** (stored, beside §6 rule 12's derived alerts in the same bell): created for (a) an appointment
    booked, rescheduled or cancelled for a provider by another user (type `appointment`, to the provider); (b) a
    manual message that finally failed (type `alert`, to its sender); (c) once a day at the window's start, the
    number of automatic messages that failed the day before (type `system`, to Message Templates Write holders,
    `event_key` = date). Each has a link. The reader sees only their own; `read-all` marks every unread one.
    (e) A new staff chat message sounds for its recipient. A committed arrival, appointment status change, visit
    status change or payment/refund alerts the assigned provider and authorized reception staff in its branch,
    excluding the actor. Payment notifications contain no amount or method. Authorized reception staff have branch
    access and full appointment read with an appointment update grant. Retry of the same recorded payment does
    not repeat the notice. The bell sounds once per newly noticed batch after the first successful read and user
    interaction. The staff-chat sidebar badge counts unread messages. Existing permission pairs and scopes (§20) apply.
    The unread count is cached per user for one minute and cleared when the user's notifications change. Read
    notifications older than 90 days are deleted by a daily job (they are not medical records).
    *v1.60* (d): a bill for the desk to collect (§12 rule 40) — type `payment`, to the active members who work in the branch and
    hold Payments Create (the doctor of the visit only if they hold it too), `event_key` per event and invoice (or arrival),
    linked to the invoice (or the list of bills to collect).

**Endpoints (continued)**

```
GET    /api/v1/message-templates                    # rule 10 — ?type&channel&language&active (Messages Send or Message Templates Write)
GET    /api/v1/message-templates/:id                 # (same)
POST   /api/v1/message-templates                    # Message Templates Write
PUT    /api/v1/message-templates/:id                 # Message Templates Write (incl. is_active, is_default)
GET    /api/v1/communication-settings               # rule 14 — automations, send window, channel availability (Message Templates Write)
PUT    /api/v1/communication-settings               # Message Templates Write

POST   /api/v1/messages/preview                     # rule 11 — render without sending (Messages Send)
POST   /api/v1/messages/send                        # rules 11–13, 19 (Messages Send)
POST   /api/v1/messages/:id/resend                  # rule 18 (Messages Send)
GET    /api/v1/messages                              # ?date_from&date_to&status&channel&type&automatic&patient_id&page (Messages Read, full)
GET    /api/v1/patients/:id/messages                 # rule 20 (Messages Read)

GET    /api/v1/patients/:id/consent                  # §14 — Patients Read (defaults when none recorded)
PUT    /api/v1/patients/:id/consent                  # §14 — Patients Update

GET    /api/v1/notifications                         # ?unread&page — the caller's, with unread_count (self-service)
PUT    /api/v1/notifications/:id/read                # self-service
PUT    /api/v1/notifications/read-all                # self-service

GET    /api/v1/webhooks/whatsapp                     # rule 22 — provider verification (public)
POST   /api/v1/webhooks/whatsapp                     # rule 22 — signed status reports (public, signature-checked)
```

*v1.19* (feature 024): templates gain the type `marketing` (common placeholders only), used only by §14 campaigns —
a one-patient send refuses it (§14 rule 13); campaign messages carry `campaign_id`, are released by §14 rule 16 inside
the marketing window, at most one per patient per day, and are skipped at sending when marketing consent was withdrawn
or the campaign cancelled (§14 rule 17); the WhatsApp webhook also reads incoming stop replies (§14 rule 20).

---

## 14. Module 10 — Patient Segmentation & Marketing Consent

### Entities

#### MarketingConsent

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| patient_id         | UUID      | FK → Patient, unique | One consent record per patient     |
| whatsapp_opt_in    | Boolean   | Default: true        |                                    |
| sms_opt_in         | Boolean   | Default: true        |                                    |
| email_opt_in       | Boolean   | Default: true        |                                    |
| marketing_opt_in   | Boolean   | Default: false       | Explicit marketing consent         |
| consent_date       | Timestamp | Auto                 | When consent was recorded          |
| updated_at         | Timestamp | Auto                 |                                    |

#### SavedSegment

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| name               | String    | Required             | Segment name                       |
| description        | Text      | Optional             |                                    |
| filters            | JSONB     | Required             | Filter criteria (stored as JSON)   |
| patient_count      | Integer   | Computed             | Last calculated count              |
| created_by         | UUID      | FK → User            |                                    |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 |                                    |

### Segmentation Filter Schema

```json
{
  "conditions": [
    { "field": "gender", "operator": "eq", "value": "female" },
    { "field": "age", "operator": "gt", "value": 30 },
    { "field": "last_visit_date", "operator": "lt", "value": "2026-03-01" },
    { "field": "tags", "operator": "contains", "value": "orthodontics" },
    { "field": "city", "operator": "eq", "value": "Riyadh" }
  ],
  "logic": "AND"
}
```

### Supported Filter Fields

| Field               | Operators                    |
| ------------------- | ---------------------------- |
| gender              | eq                           |
| age (computed)      | eq, gt, lt, gte, lte         |
| city                | eq, in                       |
| country             | eq, in                       |
| tags                | contains, not_contains       |
| referral_source     | eq, in                       |
| registration_date   | gt, lt, between              |
| last_visit_date     | gt, lt, between, is_null     |
| total_visits        | eq, gt, lt                   |
| outstanding_balance | eq, gt, lt                   |
| marketing_opt_in    | eq                           |

### Business Rules

1. `marketing_opt_in` defaults to `false` — must be explicitly set.
2. Service communications (appointment reminders, payment reminders) use `whatsapp_opt_in`, `sms_opt_in`, `email_opt_in` — these default to `true`.
3. Marketing campaigns can only target patients with `marketing_opt_in = true`.
   *v1.18*: the consent record and its two endpoints are delivered with the communication center (feature 023,
   §13 rule 13); segments, export and bulk sends follow in feature 024. *v1.19*: see the *Segmentation Amendment*
   below (rules 7–21).
4. Saved segments are re-evaluated on demand (not materialized).
5. Segment results can be exported to CSV.
6. Segment results can be used as an audience for bulk messaging.

### API Endpoints

```
GET    /api/v1/patients/:id/consent                  # Get consent status
PUT    /api/v1/patients/:id/consent                  # Update consent

POST   /api/v1/segments/preview                      # Preview segment (run filters, return count + sample)
POST   /api/v1/segments                              # Save segment
GET    /api/v1/segments                               # List saved segments
GET    /api/v1/segments/:id                            # Get segment details + patients
PUT    /api/v1/segments/:id                            # Update segment
DELETE /api/v1/segments/:id                            # Delete segment

POST   /api/v1/segments/:id/export                    # Export to CSV
POST   /api/v1/segments/:id/send-message              # Bulk send to segment
```

### Segmentation Amendment (*v1.19*, feature 024)

Builds on v1.18 (§13 consent record, templates, message pipeline, send window, WhatsApp webhook, notifications),
v1.17 (patient balance §12 rule 24), v1.16 (nationality, search fields §7 rule 14), v1.5 (canonical phone numbers §7
rule 3). Rules 1–6 above stand; a *campaign* is one bulk send of a saved segment (rule 6).

**Field changes**

| Entity | Change |
|---|---|
| SavedSegment | `name` ≤ 120, unique per organisation ignoring case among segments not deleted; `description` ≤ 500; `filters` = `{ conditions, logic }` (rule 7); `patient_count` = the last count, + `counted_at` (Timestamp, when it was counted), `updated_by` (FK → User), `deleted_at` (soft delete, rule 9) |
| Campaign (new) | `id`, `organization_id`, `segment_id` (FK → SavedSegment), `name` (≤ 120), `filters` (JSONB — copy of the segment's filters at creation), `channel` (whatsapp / sms / email), `content` (JSONB — per language `ar` / `en`: `template_id`, `subject`, `body`, `whatsapp_template_name`, `custom_message`, copied at creation), `status` (enum `scheduled` / `sending` / `completed` / `cancelled`), `scheduled_at`, `started_at`, `completed_at`, `cancelled_at`, `cancelled_by` (FK → User, empty when the system cancelled), `cancel_reason` (`user` / `audience_too_large` / `no_eligible_recipients` / `channel_unavailable`), `matched_count`, `eligible_count`, `excluded_counts` (JSONB, per reason), `created_by` (FK → User), `created_at`, `updated_at`; *v1.23*: `hold_reason` (enum `plan_limit`, opt.) and `held_at` — a campaign held at the monthly message limit (§25 rule P37) |
| CampaignRecipient (new) | `id`, `campaign_id` (FK → Campaign), `patient_id` (FK → Patient), `status` (enum `pending` / `released` / `excluded`), `exclusion` (enum `no_marketing_consent` / `channel_opted_out` / `no_recipient` / `already_contacted_today` / `patient_inactive`, set when excluded), `message_id` (FK → Message, set when released), `released_at`, `created_at`, `updated_at`; unique (`campaign_id`, `patient_id`) |
| MessageTemplate (§13) | `type` + `marketing` (rule 13) |
| Message (§13) | + `campaign_id` (FK → Campaign); a campaign message has `template_type = marketing`, `trigger` empty, `sent_by` = the campaign's creator and `dedup_key` = `mkt:<patient>:<local date>` (rule 16) |
| MarketingConsent | + `marketing_method` (enum `in_person` / `phone` / `signed_form` / `patient_reply`), `marketing_changed_at` (Timestamp), `marketing_changed_by` (FK → User, empty for `patient_reply`) — how, when and by whom marketing consent was last given or withdrawn (rule 19) |
| Organization | + `marketing_window_start`, `marketing_window_end` (HH:mm, default 09:00–21:00, rule 16) |

**Supported Filter Fields (v1.19 — replaces the table above)**

| Field | Operators | Value |
|---|---|---|
| gender | eq | `male` / `female` / `other` |
| age (computed) | eq, gt, lt, gte, lte, between | whole years 0–150; `between` = `[from, to]` |
| birth_month | eq, in | 1–12 |
| city | eq, in | text (case and surrounding spaces ignored) |
| country | eq, in | text (as city) |
| nationality | eq, in | ISO 3166-1 alpha-2 |
| preferred_language | eq | `ar` / `en` |
| branch_id | eq, in | branch ids of the organisation |
| tags | contains, not_contains | one tag (case ignored; matches a whole tag) |
| referral_source | eq, in | §7 enum |
| registration_date | gt, lt, between, more_than_days_ago, within_days | `YYYY-MM-DD` (local day); days 1–3 650 |
| last_visit_date | gt, lt, between, is_null, more_than_days_ago, within_days | as registration_date; `is_null` takes `true` / `false` |
| total_visits | eq, gt, lt, gte, lte | whole number ≥ 0 |
| outstanding_balance | eq, gt, lt, gte, lte | amount ≥ 0 (2 decimals) |
| marketing_opt_in | eq | `true` / `false` |
| has_upcoming_appointment | eq | `true` / `false` |
| has_open_treatment_plan | eq | `true` / `false` |

`in` takes 1–50 values; `logic` is `AND` or `OR`; at most 20 conditions (0 = every active patient).

**Business rules (continued)**

7. **Evaluation**: a filter is evaluated against the **active** patients of the caller's organisation (inactive and
   deceased patients never match), live, every time a segment is previewed, opened, exported or sent (rule 4); one level
   of conditions joined by `logic`. Definitions: age = full years on today's date in the organisation's time zone, and
   birth month from the date of birth (a patient without one matches no age or birth-month condition; 29 February counts
   in February); `total_visits` = completed encounters; `outstanding_balance` = §12 rule 24 *outstanding* (Σ positive
   patient balances of open invoices); `last_visit_date` = §7 rule 5; date operators compare local days, and
   `more_than_days_ago N` / `within_days N` mean before / on or after today − N days; `has_upcoming_appointment` = a
   scheduled or confirmed appointment from now on; `has_open_treatment_plan` = a plan presented, accepted or in
   progress; a missing value (no city) matches no `eq` / `in` and every `not_contains`.
8. **Validation**: an unknown field, an operator the field does not take, a value of the wrong type or out of range, an
   empty or oversized list, or a `between` whose start is after its end is refused (422) naming the condition (its index)
   and the reason; nothing is evaluated.
9. **Saved segments** (Segmentation Write): name unique per organisation (case ignored, deleted segments excluded);
   editing replaces name, description and filters; deleting sets `deleted_at` (a segment is kept for the campaigns that
   used it and never shown again). Opening a segment evaluates it and stores `patient_count` and `counted_at`.
   Segments belong to the organisation: every Segmentation Read holder sees all of them.
10. **Preview** (Segmentation Read): `count`; `marketing` = how many of them may receive marketing on each channel —
    `marketing_opt_in` and the channel's opt-in (§13 rule 13, no record = the defaults) and a usable recipient (§13
    rule 12); and a sample of the first 20 patients by patient number. Nothing is stored. The builder offers the
    organisation's known values (`GET /segments/options`: cities, countries, nationalities, tags, referral sources,
    branches).
11. **Export** (Segmentation Read): CSV, UTF-8 with a byte-order mark, columns `patient_number`, first / middle / last
    name in English and Arabic, gender, age, date of birth, phone, WhatsApp number, e-mail, city, country, nationality,
    preferred language, tags, referral source, registration date, last visit date, total visits, outstanding balance,
    WhatsApp / SMS / e-mail / marketing opt-in — headers in the request language, rows by patient number; option
    `marketing_only` (only `marketing_opt_in = true`); at most 50 000 rows (422 beyond); a cell starting with `=`, `+`,
    `-`, `@`, a tab or a carriage return is prefixed with `'`. Audited as action `export` on the segment (row count,
    option); the file is not stored.
12. **Campaigns** (Segmentation Write **and** Messages Send): created from a saved segment with a name, one channel whose
    provider is set up, content for `ar` and/or `en` — an active `marketing` template of that channel and language, or
    the sender's own body (and subject for e-mail) — an optional custom message per language, and a start (`now`, or a
    time from now up to 30 days ahead). The campaign copies the segment's filters and the content (template subject,
    body, approved WhatsApp template name) when it is created — later edits change neither. A dry run
    (`send-message/preview`) returns the audience (matched, eligible, excluded by reason) and each language's text
    rendered for a sample patient with the opt-out line (rule 16), its length and limit and any placeholder left empty.
    Refused: no content (422), a template inactive, of another type, channel or language (422), a placeholder other than
    the common ones (422), text longer than the channel allows with the opt-out line (422), channel not set up (409),
    no eligible recipient (422 `campaign.no_eligible_recipients`), more than 10 000 eligible (422
    `campaign.audience_too_large`).
13. **Marketing templates**: type `marketing` allows the common placeholders only (§13 rule 10). Every organisation is
    seeded with default `marketing` templates in Arabic and English for WhatsApp, SMS and e-mail with
    `{{custom_message}}` (insert-only). Marketing templates are used only by campaigns: a one-patient send (§13
    `POST /messages/send`) with one is refused (422 `message.marketing_campaign_only`) and the send dialog does not offer
    them.
14. **Eligibility** (rule 3): a patient receives a campaign only if active, with `marketing_opt_in = true`, the opt-in of
    the campaign's channel, and a usable recipient for it — checked at the start (rule 15), at release (rule 16) and at
    sending (rule 17). Excluded patients get no message.
15. **Start**: a scheduled campaign starts at the first tick at or after `scheduled_at` inside the marketing window: its
    copied filters are evaluated, every matched patient becomes a recipient — `pending` when eligible, `excluded` with the
    reason otherwise — and the counts are stored; status `sending`. More than 10 000 eligible → `cancelled`
    (`audience_too_large`); none → `cancelled` (`no_eligible_recipients`); channel no longer set up → `cancelled`
    (`channel_unavailable`); in each case its creator is notified.
16. **Release**: every minute, inside the organisation's **marketing window** (`marketing_window_start` …
    `marketing_window_end`, its time zone), at most `CAMPAIGN_RATE_PER_MINUTE` (App. B, default 60) pending recipients
    per organisation, oldest campaign first, are released: consent and recipient are checked again (a failure →
    `excluded` with the reason); the message is rendered in the patient's `preferred_language` (else the other language
    of the content) with values that do not exist written as empty text, and — unless sent as an approved WhatsApp
    template — ends with the **opt-out line** of its language and channel (WhatsApp: reply STOP / إيقاف; SMS and e-mail:
    contact the branch phone); stored `queued` with `campaign_id`, `template_type = marketing`, `sent_by` = the creator,
    `dedup_key = mkt:<patient>:<local date>` — **one marketing message per patient per day**; a patient already holding
    that key is `excluded` (`already_contacted_today`). Campaign messages do not count toward §13 rule 19's manual
    limits. Promotional SMS use `SMS_MARKETING_SENDER` when set. When no recipient is pending the campaign is
    `completed` and its creator is notified once with the totals.
17. **Sending**: the §13 worker sends campaign messages like any other (rule 18 retries); before each attempt it also
    skips a campaign message whose patient no longer has `marketing_opt_in` (`message.skip.marketing_opted_out`) or whose
    campaign was cancelled (`message.skip.campaign_cancelled`). A failed campaign message notifies nobody (rule 23 (b)
    is for one-patient sends). A campaign message is never resent (§13 rule 18's *Resend* refuses it — 409
    `message.campaign_not_resendable`): a resend would bypass the consent, daily-limit, window and cancel rules; the
    owner sends a new campaign instead.
18. **States and cancel**: `scheduled → sending → completed`; `scheduled → cancelled`; `sending → cancelled` (§18).
    Cancelling (Segmentation Write + Messages Send, or the system per rule 15) excludes nothing already sent: pending
    recipients stay `pending` and are never released, queued messages are skipped at sending (rule 17). A completed or
    cancelled campaign cannot change.
19. **Consent method**: switching `marketing_opt_in` on needs `marketing_method` (`in_person`, `phone`, `signed_form`;
    default `in_person`); every marketing change stores `marketing_changed_at` and `marketing_changed_by` (rule 13 of
    §13 still stores `consent_date` and `updated_by` for every change). Registration records the choices when they
    differ from the defaults.
20. **Patient reply**: a signed WhatsApp incoming message (§13 rule 22) whose text, normalised (case, spaces, punctuation and
    emoji dropped, Arabic letter forms and diacritics folded), is exactly one of `stop`, `unsubscribe`, `cancel`, `end`, `quit`,
    `opt out`, `إيقاف`, `ايقاف`, `توقف`, `الغاء`, `إلغاء`, `الغاء الاشتراك` (*v1.61.3*; before: `STOP`, `إيقاف`, `ايقاف` exactly), or
    whose quick-reply button payload is the template's stop button, sets `marketing_opt_in = false` with
    `marketing_method = patient_reply` for every patient whose WhatsApp number (else phone) is that number in canonical form.
    *v1.61.3*: the sender gets ONE WhatsApp text confirming it, in the language of the first patient it switched off - one per stop, however many clinics or patients it reached; it says that promotional messages stopped, that appointment and care messages continue and that the clinic is the place to change or cancel an appointment (STOP, CANCEL and END often mean the latter), and names the clinic when exactly one was reached; on the platform's shared number the
    stop applies to the clinic whose message the patient replied to (`context.id`), else to every clinic that messaged them from it in
    the last 30 days. Other incoming messages are ignored.
21. **Window**: `marketing_window_start` < `marketing_window_end`, both HH:mm, set with Message Templates Write on the
    communication settings; the default sits inside Saudi promotional hours (09:00–22:00; the clinic adjusts it for
    Ramadan).

**Endpoints (continued)**

```
POST   /api/v1/segments/preview                      # rules 7, 8, 10 (Segmentation Read)
GET    /api/v1/segments/options                       # rule 10 — known values for the builder (Segmentation Read)
POST   /api/v1/segments                              # rule 9 (Segmentation Write)
GET    /api/v1/segments                               # ?q&skip&take (Segmentation Read)
GET    /api/v1/segments/:id                            # evaluated now + ?skip&take patients (Segmentation Read)
PUT    /api/v1/segments/:id                            # rule 9 (Segmentation Write)
DELETE /api/v1/segments/:id                            # rule 9 — soft delete (Segmentation Write)
POST   /api/v1/segments/:id/export                    # rule 11 — CSV file (Segmentation Read)
POST   /api/v1/segments/:id/send-message/preview      # rule 12 — dry run (Segmentation Write + Messages Send)
POST   /api/v1/segments/:id/send-message              # rule 12 — creates a campaign (Segmentation Write + Messages Send)
GET    /api/v1/campaigns                               # ?status&skip&take (Segmentation Read)
GET    /api/v1/campaigns/:id                            # counts by state and reason (Segmentation Read)
GET    /api/v1/campaigns/:id/recipients                 # ?status&skip&take (Segmentation Read)
POST   /api/v1/campaigns/:id/cancel                     # rule 18 (Segmentation Write + Messages Send)
# changed: GET/PUT /communication-settings (+ marketing window, rule 21); GET/PUT /patients/:id/consent (+ marketing
# method, rule 19); POST /webhooks/whatsapp (+ stop replies, rule 20); POST /messages/send (refuses marketing, rule 13);
# POST /messages/:id/resend (refuses campaign messages, rule 17)
```

---

## 15. Module 11 — Reporting Dashboard

The reception dashboard starts with Bills to collect where permitted, a compact Branch today summary and the waiting room. Awaiting payment, Waiting and In chair are visible immediately. Other daily counts can be expanded. The greeting and patient search follow the waiting room. The waiting room remains the first workflow section for providers.

### Daily Dashboard (Home Screen)

> *v1.16*: for users with Appointments Read the home page is the **clinic dashboard** of §8 rule 19 (user card,
> live today statistics, patient search, waiting list). The report metrics below are added above it by the
> reporting feature (025); users without Appointments Read keep this dashboard.
> *v1.20*: realised by the *Reporting Amendment* below (rules 1–4): Reports Read holders who read appointments see
> these metrics in the clinic dashboard's *Today at a glance* card (replacing the §8 rule 19 statistics card for
> them); Reports Read holders without Appointments Read get the finance dashboard; the placeholder figures are retired.

| Metric                   | Source                         |
| ------------------------ | ------------------------------ |
| Today's Appointments     | Appointments (today, all statuses) |
| Upcoming (next hour)     | Appointments (next 60 min)     |
| Awaiting payment (*v1.35*) | Appointments (status: awaiting_payment, §8 rule 22) |
| Checked-in / Waiting     | Appointments (status: checked_in) |
| Completed Today          | Appointments (status: completed, today) |
| Cancelled Today          | Appointments (status: cancelled, today) |
| No-shows Today           | Appointments (status: no_show, today) |
| New Patients Today       | Patients (registration_date = today) |
| Today's Revenue          | Payments (today, sum)          |
| Outstanding Payments     | Invoices (balance > 0, sum)    |

### Business Reports

#### Revenue Reports

| Report                 | Filters                        | Output                          |
| ---------------------- | ------------------------------ | ------------------------------- |
| Revenue by Date Range  | date_from, date_to             | Daily/weekly/monthly totals     |
| Revenue by Doctor      | date_from, date_to, provider_id | Revenue per provider           |
| Revenue by Service     | date_from, date_to             | Revenue per service/category    |
| Revenue by Payment Method | date_from, date_to          | Revenue per payment method      |

#### Appointment Reports

| Report                     | Filters                    | Output                          |
| -------------------------- | -------------------------- | ------------------------------- |
| Appointments by Status     | date_from, date_to         | Count per status                |
| Appointments by Doctor     | date_from, date_to         | Count per provider              |
| No-show Rate               | date_from, date_to         | No-shows / total                |
| Cancellation Rate          | date_from, date_to         | Cancellations / total           |

#### Patient Reports

| Report                     | Filters                    | Output                          |
| -------------------------- | -------------------------- | ------------------------------- |
| New vs Returning           | date_from, date_to         | Count of new vs returning       |
| Patient Acquisition        | date_from, date_to         | By referral source              |
| Patients with Balance      | min_balance                | List with outstanding amounts   |

### API Endpoints

```
GET    /api/v1/reports/dashboard                     # Daily dashboard metrics
GET    /api/v1/reports/revenue                       # Revenue report
GET    /api/v1/reports/revenue/by-doctor             # Revenue by doctor
GET    /api/v1/reports/revenue/by-service            # Revenue by service
GET    /api/v1/reports/appointments                  # Appointment stats
GET    /api/v1/reports/patients                      # Patient stats
GET    /api/v1/reports/no-shows                      # No-show report
GET    /api/v1/reports/outstanding                   # Outstanding balances
```

### Redis Caching Strategy

- Dashboard metrics cached (TTL: 5 min, invalidated on relevant changes).
- Report results cached per unique filter combination (TTL: 10 min).

### Reporting Amendment (*v1.20*, feature 025)

Builds on v1.16 (clinic dashboard, Today board and statistics §8 rules 18–19, visit category §9 rule 23, report
pipeline §10 X5), v1.17 (invoices, credit notes, payments and refunds, insurer payments, cash summary and provider
income §12 rules 15–27) and v1.18 (appointment reminders §13 rule 15). No entity is added: every figure is computed
from the records at read time and cached for minutes (rule 14); only indexes are added (§19).

**Definitions** (every *day* is the organisation's local day in `Organization.timezone`; *today* is that day now)

| Term | Definition |
|---|---|
| Reschedule move | An appointment in `cancelled` that another appointment names in `rescheduled_from` (§8 rule 11). Counted only as *rescheduled*; left out of every other appointment count and rate. |
| Settled appointment | Not a reschedule move, and dated before today — or dated today in `completed`, `cancelled` or `no_show`. |
| Not closed | A settled appointment dated before today still in `scheduled`, `confirmed`, `awaiting_payment` (*v1.35*), `checked_in` or `in_progress`. |
| Billed invoice | An invoice in `issued`, `partially_paid`, `paid`, `overdue` or `refunded` (never `draft` or `cancelled`), placed on the day of its `issued_at`. |
| Billed | Σ `total` of billed invoices (VAT included); *VAT* = Σ `tax_amount` of the same invoices. |
| Credit notes | Σ (`patient_amount` + `insurer_amount`) of credit notes, placed on the day of their `created_at`. *v1.63.17* (DOC-02, audit SPEC-D-01): the amounts already include their tax, so `patient_tax` and `insurer_tax` are not added again (owner-confirmed 2026-10-09; `report.repository.ts` sums the two amounts). |
| Net billed | Billed − Credit notes. |
| Collected from patients | Σ `amount` of `payment` rows − Σ `amount` of `refund` rows, placed on their `payment_date`. |
| Collected from insurers | Σ `amount` of insurer payments, placed on their `payment_date` (allocated or not). |
| Collected | Collected from patients + Collected from insurers. *Today's revenue* is today's Collected. |
| Collection ratio | Collected ÷ Net billed for the same period; *—* when Net billed ≤ 0. |
| Attribution | An invoice belongs to the provider of its encounter; else (a plan invoice) to the provider of its treatment plan; else (*v1.33*, a check-in invoice, §12 rule 28) to the provider of its appointment; else to nobody (*Not linked to a provider*). A payment, refund or credit note follows its invoice. Insurer payments belong to nobody. |
| Patient outstanding | Per invoice in `issued`, `partially_paid` or `overdue`: `patient_balance` when > 0. A patient's outstanding is the sum over their invoices. *Credit due* (a billed invoice's `patient_balance` < 0, §12 rule 20, as a positive amount) is summed apart, never netted. |
| Insurers owe | Σ `insurer_balance` > 0 over billed invoices (as §12 rule 22); an insurer credit due is left out. |
| Overdue | The part of patient outstanding whose invoice's `due_date` is before today. |
| Age bucket | Days past `due_date` at today: *not yet due* (≤ 0), *1–30*, *31–60*, *61–90*, *over 90*. |
| Patient seen | A patient with an encounter in `completed` whose `encounter_date` is in the period. |
| New patient | A patient seen whose first completed encounter in the organisation (any branch, any provider) is in the period; otherwise *returning*. *v1.21*: an imported patient (`import_id` set, §7 rule 17) is always *returning*. |
| Registration | A patient whose `registration_date` falls on a day of the period; *converted* when they now have a completed encounter. *v1.21*: imported patients are not registrations; the patients report counts them apart as *imported* (by the day the import was applied). |
| Reminded appointment | An appointment with a message of trigger `appointment_reminder_24h` or `appointment_reminder_2h` (§13) related to it that reached `sent`, `delivered` or `read`. |

*v1.50* (*Billed invoice*, §12 rules 38–39): an invoice issued while its visit is still open is billed on its issue day;
the visit counts as seen (and in revenue-by-doctor visit counts) once completed. A supplementary invoice is billed on its
own issue day and attributed like the visit's first invoice.

**Rules (v1.20)**

1. **Dashboard** (`GET /reports/dashboard`, Reports Read): for a branch (the caller's by default) and a day (today by
   default): `appointments` — `total` (every status, reschedule moves excluded), `upcoming_next_hour` (scheduled or
   confirmed, `start_time` from now to now + 60 minutes; only for today), `awaiting_payment` (*v1.35*, at the desk,
   §8 rule 22), `waiting` (checked in), `in_chair` (in
   progress), `completed`, `cancelled` (reschedule moves excluded), `no_show`, `rescheduled`, `new_consultations` and
   `follow_ups` (counted exactly as §8 rule 19, from the same appointments); `patients.new_today` (registrations at
   the branch that day); `money` — `revenue_today` (Collected at the branch that day, with its patient and insurer
   parts; the patient part equals the cash summary's `net`, §12 rule 25), `outstanding` (patient outstanding of the
   branch's invoices), `overdue`, `insurers_owe`, and `month_to_date` (net billed, collected and collection ratio
   from the first of the month to the day). Every count is 0, never absent, on an empty day.
2. **Home page**: Reports Read holders who also hold Appointments Read see rule 1's figures in the clinic dashboard's
   *Today at a glance* card instead of §8 rule 19's statistics card (one set of figures; the waiting list and the
   rest of the dashboard are unchanged); the card reloads with the waiting list. Users without Reports Read keep §8
   rule 19's card. Reports Read holders without Appointments Read get the **finance dashboard** (today's revenue,
   month-to-date, outstanding, overdue, insurers owe, links to the reports and billing pages they may open). Users with
   neither see a greeting and their quick links — never placeholder figures. Each figure opens the report or page
   behind it.
3. **Scopes** (§20 Reports Read): `all` (Owner, Admin) — everything, any provider. `summary` (Doctor, note (b)) — the
   caller's own practice: appointments whose provider is the caller, encounters of the caller, money attributed to the
   caller (no insurer figures), new patients among the caller's appointments of the day; the provider filter is the
   caller (another provider → 403); `/reports/outstanding` and the acquisition part of `/reports/patients` → 403.
   `financial` (Accountant, note (c)) — the money parts of the dashboard (appointment and patient parts are `null`),
   `/reports/revenue*` and `/reports/outstanding`; `/reports/appointments`, `/reports/no-shows` and
   `/reports/patients` → 403. A user whose roles grant both `summary` and `financial` is `financial` (the merge ranks
   `financial` above `summary`).
4. **Periods**: reports take `from` and `to` (dates, `from` ≤ `to`, at most 366 days; default the current month to
   today), `group_by` (`day` — at most 92 days —, `week` — Sunday to Saturday —, or `month`; by default `day` up to 31
   days, `week` up to 92, else `month`) and `branch_id` (a branch of the organisation; all branches when omitted).
   Headline totals carry the **comparison period**: a whole month → the previous whole month; month-to-date → the
   same days of the previous month (capped at its last day); year-to-date or a whole year → the same days of the
   previous year (29 February → 28); any other range → the equally long range ending the day before `from`.
5. **Revenue** (`GET /reports/revenue`): per period row and in total — billed, VAT, credit notes, net billed,
   collected from patients, collected from insurers, collected, collection ratio — and `by_method`: received,
   refunded and net per patient payment method plus an *insurance companies* row (Σ insurer payments), adding up to
   Collected. With `provider_id` (or `summary` scope) only attributed money is counted and the insurer figures are
   left out.
6. **Revenue by doctor** (`GET /reports/revenue/by-doctor`): per provider — completed encounters (`encounter_date` in
   the period), billed, credit notes, net billed, collected from patients and net billed per completed encounter —
   for every active provider and every provider with figures; plus *Not linked to a provider* (billed, credit notes,
   collected from patients) and *Insurance companies* (collected from insurers) rows; the rows add up to rule 5's
   totals. A provider's billed and collected from patients equal their provider income (§12 rule 25, as amended
   below) for the same period.
7. **Revenue by service** (`GET /reports/revenue/by-service`, `group` = `service` | `category`): over the lines of the
   period's billed invoices — per service (current name in both languages) or per service category, `quantity` and
   `amount` = Σ (`patient_share` + `insurer_share`) (before VAT and invoice-level discounts); `consultation` lines
   without a service grouped by the encounter's visit category; other lines without a service by their description;
   reconciling rows *Invoice discounts* (Σ shares − (Σ `total` − Σ `tax_amount`)), *VAT* and *Credit notes*, so the
   table adds up to Net billed.
8. **Appointments** (`GET /reports/appointments`, appointment `date` in the period): counts per status (reschedule
   moves excluded) and `rescheduled`; `settled`, `not_closed`; `no_show_rate` = no-shows ÷ settled and
   `cancellation_rate` = cancelled ÷ settled (*—* when nothing is settled); `reminders` — settled appointments
   reminded, and the no-show rate of reminded and not reminded settled appointments; `by_provider` (total, completed,
   cancelled, no-shows, both rates); a trend per `group_by` (total, completed, cancelled, no-shows).
9. **No-shows** (`GET /reports/no-shows`): the period's `no_show` appointments, newest first, paged (patient, phone,
   provider, date, time, the patient's `no_show_count`, the appointment that rebooked it via `rebooked_from` if any),
   and the patients with a no-show in the period whose `no_show_count` ≥ 3 (§21 Appointment #4). A row not rebooked
   offers *Rebook* (Appointments Create; §8 rule 17).
10. **Patients** (`GET /reports/patients`): patients seen, new and returning (totals count each patient once; each
    trend row counts the distinct patients of that row, new when their first completed encounter is in that row), with
    the comparison period; `acquisition` — registrations by `referral_source` (the six values and `not_recorded`) with
    count, share and converted (`all` scope only).
11. **Outstanding** (`GET /reports/outstanding`, `min_balance` default 0.01, paged, largest first then oldest due
    date): per patient with patient outstanding ≥ `min_balance` — number, names, phone, invoices owed, outstanding,
    the five age buckets, oldest `due_date`, last payment date, credit due; totals over the whole filtered list;
    `credit_due` (patients and Σ) and `insurers_owe` (Σ, linking to §12 rule 22's receivables).
12. **Branch**: with `branch_id`, appointments, encounters and registrations are those of the branch, invoices (and the
    payments, refunds and credit notes of those invoices) those of the branch, insurer payments those of the branch;
    without it, the whole organisation. *New* is always decided across the organisation.
13. **Validation**: dates as `YYYY-MM-DD`; a range over 366 days, `from` > `to`, `day` grouping over 92 days, an
    unknown branch, provider or value → 422 with the field named.
14. **Caching** (Redis, §15 strategy): the dashboard per branch, day and scope (`all`, `financial`, or `own` + user)
    for 5 minutes, cleared at once by any write to that branch's appointments, patients, encounters, invoices, credit
    notes, payments, refunds or insurer payments; each report per organisation, report, scope and canonical filter set
    for 10 minutes (time-to-live only). `fresh=true` recomputes and replaces the cached answer. Every answer carries
    `generated_at`. A cache failure never fails a request (the figures are computed directly).
15. **Exports and prints**: every report route also answers `format=csv` (with `part` naming the table when a report
    has several): UTF-8 with a byte-order mark, column names and labels in the `Accept-Language` language, amounts as
    numbers with two decimals, dates `YYYY-MM-DD`, text cells beginning with `=`, `+`, `-`, `@`, tab or carriage
    return prefixed with `'`; same scope and filters as the JSON answer; recorded in the audit log as `export`
    (entity type `report`, the report, part and filters in the description). Printing a report tab builds a bilingual
    PDF through §10 X5's report pipeline and is recorded through `POST /report-events` (kind `business_report`, no
    patient) as `print`. Reading a report on screen is not recorded: §17's sensitive reads are reads of one record
    (a patient file, an invoice); reports are lists and aggregates, like the invoice list and *Visits to invoice*
    (§17 v1.17 note) — the data leaving the system (CSV, print) is what is recorded.
16. **Provider income** (§12 rule 25, amended; *v1.48*: Income Read — doctors (a) their own): billed and collected are attributed per the definition above — plan
    invoices count for the plan's provider — so a doctor's provider income equals their row of rule 6.

**Endpoints (v1.20)**

```
GET    /api/v1/reports/dashboard              # rule 1 — ?branch_id&date&fresh (Reports Read; scope per rule 3)
GET    /api/v1/reports/revenue                # rule 5 — ?from&to&group_by&branch_id&provider_id&fresh&format&part (periods|methods)
GET    /api/v1/reports/revenue/by-doctor      # rule 6 — ?from&to&branch_id&provider_id&fresh&format
GET    /api/v1/reports/revenue/by-service     # rule 7 — ?from&to&branch_id&provider_id&group&fresh&format
GET    /api/v1/reports/appointments           # rule 8 — ?from&to&group_by&branch_id&provider_id&fresh&format&part (status|providers|trend)
GET    /api/v1/reports/patients               # rule 10 — ?from&to&group_by&branch_id&fresh&format&part (seen|acquisition)
GET    /api/v1/reports/no-shows               # rule 9 — ?from&to&branch_id&provider_id&skip&take&fresh&format&part (list|repeat)
GET    /api/v1/reports/outstanding            # rule 11 — ?branch_id&min_balance&skip&take&fresh&format (all, financial)
POST   /api/v1/report-events                  # rule 15 — + kind business_report { report, from, to } (Reports Read)
```

---

## 16. Module 12 — Documents

### Entity

#### Document

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| branch_id          | UUID      | FK → Branch          |                                    |
| patient_id         | UUID      | FK → Patient         |                                    |
| encounter_id       | UUID      | FK → Encounter (opt.)| Linked to encounter                |
| uploaded_by        | UUID      | FK → User            |                                    |
| file_name          | String    | Required             | Original file name                 |
| file_path          | String    | Required             | Storage path / URL                 |
| file_size          | Integer   | Required             | File size in bytes                 |
| mime_type          | String    | Required             | e.g., "image/jpeg", "application/pdf" |
| category           | Enum      | xray/lab_report/prescription/consent_form/photo/scan/other + *v1.16*: report | *v1.16*: `report` = a report generated by the system (§10 X5, rule 15) |
| title              | String    | Optional             | Document title                     |
| description        | Text      | Optional             |                                    |
| tooth_numbers      | Integer[] | Default: empty       | *v1.4* (replaces `tooth_number`) — teeth shown, for X-rays and photos only (rule 6) |
| is_private         | Boolean   | Default: false       | Only visible to providers          |
| archived_at        | Timestamp | Optional             | *v1.4* — set when archived (rule 7), cleared on restore (rule 10) |
| archived_by        | UUID      | FK → User (opt.)     | *v1.4* — who archived it           |
| created_at         | Timestamp | Auto                 |                                    |
| updated_at         | Timestamp | Auto                 | *v1.4*                             |

### Business Rules

1. Supported file types: JPEG, PNG, PDF, DICOM (basic), TIFF.
2. Maximum file size: 20MB per file.
3. Files are stored on the local filesystem initially, with a path structure: `uploads/{org_id}/{patient_id}/{year}/{filename}`. *v1.4*: `{filename}` is generated by the system (never the uploaded name) and `{year}` is the upload year; the original name is kept in `file_name` and used for display and download.
4. Architecture must allow easy migration to S3-compatible storage.
5. Documents are displayed in the patient timeline.
6. X-rays can be tagged with a tooth number for dental chart association. *v1.4*: a document may be tagged with several teeth (`tooth_numbers`), on X-ray and photo documents only, using the §10 numbering (permanent 1–32, deciduous 51–55, 61–65, 71–75, 81–85); changing the category to anything else clears the tags.
7. Documents cannot be deleted, only marked as archived (for compliance).
8. Private documents (`is_private = true`) are only visible to providers and admins. *v1.4*: "providers" are users flagged `is_provider`, "admins" are users with the Owner or Admin role; privacy filters on top of Documents Read (§20). Only those users may set or clear `is_private`; for everyone else a private document is absent from every list, count, timeline and tooth view, and requests for it answer *not found*.
9. *v1.4*: editing metadata needs both Documents Read and Documents Upload (§20). Archiving and restoring additionally need the caller to be the document's `uploaded_by` user or an Owner/Admin. The file itself never changes after upload.
10. *v1.4*: an archived document can be restored (clears `archived_at` / `archived_by`). Archived documents stay viewable and downloadable but are read-only and hidden from the default list, the timeline and the tooth views.
11. *v1.4*: one document per file — a client may upload several files in one action with shared details, but each file is validated, stored and audited on its own, and a failed file never blocks the others.
12. *v1.4*: documents may be uploaded for patients of any status (active, inactive, deceased) — unlike new encounters and treatment plans.
13. *v1.4*: the file type is determined from the file's content (signature), not from its name or declared type; the stored `mime_type` is the detected type.
14. *v1.7*: archiving needs no separate confirmation step; the client offers *Undo* (a restore — rule 10) for 10 seconds after archiving, and *Restore* on archived rows. The dental chart shows which teeth have documents: per-tooth counts of the patient's **non-archived X-ray and photo** documents tagged with that tooth, counting only documents the caller may see (rule 8) and requiring Documents Read.
15. *v1.16*: a report generated by the system (§10 X5 — chart, periodontal exam, visit, stability report) can be filed
    in one step as a PDF document of category `report`, uploaded through the ordinary upload (Documents Upload),
    linked to the encounter when produced from one. Report documents cannot carry tooth numbers (rule 6).
    *v1.51* (§28 RX15): report kind `prescription` (Prescriptions Print) — its *Save to documents* files the PDF in the
    existing category `prescription` (not `report`), linked to the visit.
16. *v1.21* — **Storage drivers**: documents, patient photos, staff photos and the organisation logo are stored on
    the local disk (`STORAGE_DRIVER=local`) or in a private S3-compatible bucket (`STORAGE_DRIVER=s3`, server-side
    encryption when the provider offers it), under the same organisation-prefixed keys. Files are served only through
    the existing authorised endpoints (permission, organisation and private-document checks; reads audited as today);
    no public, pre-signed or otherwise reusable file link is ever handed out. A one-off copy command moves existing
    local files into the bucket, verifying each by checksum, skipping files already copied and never deleting the
    source; a dry run lists what it would copy.
17. *v1.63.16* (owner request 2026-10-31, spec `specs/062-export-quality`, Amendment A) - **Every document and export the system produces is complete and reads correctly in Arabic and in English.**
    - **Every PDF** carries a footer on every page (page x of y, the clinic name, the printed-on date and time in the reader's format, the printing user; the 80 mm ticket one short line), the clinic letterhead (when the clinic has details) and the document's own date, in a long localised date - never raw ISO. Print is the same PDF the user can save; the application page is never printed (`window.print`), and a print stylesheet hides the application shell as a fallback.
    - **One digit system per document**: quantities, amounts, dates and times follow the reader's language; identifiers (document, file and invoice numbers, phones, national IDs, tooth codes) keep Western digits and their own order inside left-to-right isolates; free text written by a person or by the clinic's own wording keeps what it holds. Right-to-left is applied by one documented mechanism, with the workaround react-pdf needs for rows kept in one place.
    - **Tables**: columns run right to left in Arabic, a long table repeats its header row on each page, a missing value prints as "-", never "undefined" or a blank that looks like zero.
    - **CSV** is UTF-8 with a BOM and CRLF, text is guarded against formulas and numbers (negative ones too) are written as numbers; **Excel files** have translated headers, one typed cell per value (a list is joined text), every column of every row, and a right-to-left sheet in Arabic; every download has a meaningful file name (never an identifier alone) readable by the browser (`Content-Disposition` exposed) and is saved through one helper that revokes its object URL only after the download has begun; a failed export tells the user with the error's reference; every export that leaves the system records its report event (`POST /report-events`, §10 X5: besides the patient kinds, `perio_model` - the 3D model, format `glb` - and the kinds about no patient, `cash_summary`, `collections_slip` and `cash_count_slip`, which print as a PDF, need Payments Read / Cash Counts Read as their screens do, and are audited as a `report` print).
    - **Checked automatically**: an export harness builds every document in both languages from fixtures and checks required fields, footer, direction, column order, digits, isolates, Arabic shaping, raw keys, dates, marks (sample, cancelled, draft, test) and a page-1 snapshot, and parses every CSV, Excel file and archive back - with a known-gap list that only shrinks.

### API Endpoints

```
POST   /api/v1/documents/upload                     # Upload document
GET    /api/v1/patients/:id/documents                # List patient documents
GET    /api/v1/documents/:id                          # Get document metadata
GET    /api/v1/documents/:id/download                 # Download file
PUT    /api/v1/documents/:id                          # Update metadata
DELETE /api/v1/documents/:id                          # Archive document
POST   /api/v1/documents/:id/restore                  # Restore an archived document (v1.4)
GET    /api/v1/patients/:id/documents/tooth-counts   # v1.7 — per-tooth counts of visible X-rays/photos (rule 14)
```

---

## 17. Module 13 — Audit Log

### Entity

#### AuditLog

| Field              | Type      | Constraints          | Description                        |
| ------------------ | --------- | -------------------- | ---------------------------------- |
| id                 | UUID      | PK                   |                                    |
| organization_id    | UUID      | FK → Organization    |                                    |
| branch_id          | UUID      | FK → Branch (opt.)   |                                    |
| user_id            | UUID      | FK → User (*v1.22*: optional when `impersonator_id` is set) | Who performed the action |
| impersonator_id    | UUID      | FK → PlatformAdmin (opt.) | *v1.22* — the platform administrator acting for the clinic (support actions, §17 rule 8; 028's support sessions); at least one of `user_id` / `impersonator_id` is set (CHECK) |
| support_session_id | UUID      | FK → SupportSession (opt.) | *v1.23* — set on every entry written during a support session (rule 9) |
| action             | Enum      | create/read/update/delete/login/logout/export/print |      |
| entity_type        | String    | Required             | e.g., "patient", "appointment"     |
| entity_id          | UUID      | Required             | ID of affected entity              |
| description        | String    | Required             | Human-readable action description  |
| changes            | JSONB     | Optional             | Before/after values for updates    |
| ip_address         | String    | Optional             | Client IP                          |
| user_agent         | String    | Optional             | Client user agent                  |
| created_at         | Timestamp | Auto                 | When the action occurred           |

### Changes JSON Structure

```json
{
  "field_name": {
    "before": "old_value",
    "after": "new_value"
  },
  "another_field": {
    "before": "old",
    "after": "new"
  }
}
```

### Implementation

- Audit logging is implemented as **Express middleware** that automatically captures:
  - All write operations (POST, PUT, PATCH, DELETE).
  - Login/logout events.
  - Sensitive read operations (patient records, financial data).
- The audit service compares before/after states for updates and stores the diff.
- Audit logs are **write-only** — they cannot be updated or deleted.
- Audit log writes are non-blocking (queued via Redis/Bull) to avoid impacting request latency.
- *v1.17 (2026-10-08)*, §12 rule 27 — exactly one entry per event: a no-charge reason set or cleared by a completion is
  recorded in that completion's own encounter update (with the reason); a waiver is one encounter update (reason, note,
  who, when); a draft the system cancels as having nothing to bill is one invoice update (`cancellation_reason`
  `invoice.nothing_to_bill`); *Create invoice* stays one invoice create. *Visits to invoice* is a list and, like the
  invoice list, is not recorded as a read.

### API Endpoints

```
GET    /api/v1/audit-logs                            # List audit logs (admin only)
GET    /api/v1/audit-logs/entity/:type/:id            # Logs for a specific entity
GET    /api/v1/audit-logs/user/:id                    # Logs for a specific user
```

### Business Rules

1. Audit logs are immutable — no update or delete allowed.
2. Audit log storage should be considered for archival after 2 years (future).
3. Only Admin and Owner roles can view audit logs.
4. Audit logs include the IP address and user agent for security tracing.
5. Password fields are never logged in the `changes` field.
6. *v1.19* (§14): segment create / update / delete are recorded (delete with its before-snapshot); an export is
   recorded as action `export` on the segment with the row count and option; a campaign's creation and a user's
   cancellation are recorded on the campaign (without message texts); campaign messages, the start, the releases and a
   system cancellation are not (the campaign, its recipients and the messages are the trail, as for §13 automatic
   messages); a patient's WhatsApp stop reply has no user — it is recorded on the consent record
   (`marketing_method = patient_reply`, `marketing_changed_at`).
7. *v1.21* (§6, §7, §3): a patient import's preview, apply, discard and undo are recorded on the import (counts, never
   row values); every patient the import creates is recorded as a `create` (description *import*) and every patient
   an undo removes as a `delete` with its before-snapshot; the production bootstrap's Owner creation and a password
   change are recorded as `create` / `update` of the user without password values; the IP address recorded is the
   client's address from the trusted proxy. Client error reports and health checks are not recorded (they change no
   data).
8. *v1.22* (§25): platform actions are recorded in their own immutable **platform audit log** (§25 rule P29), not here,
   except support actions on a clinic's staff (reset link, unlock, revoke sessions), which are recorded in both logs —
   here with the platform administrator in `impersonator_id` and the affected user as the entity. Clinic audit screens
   show the acting platform administrator when present.
9. *v1.23* (§25 rules P45–P52): during a support session **every** request — reads included — is recorded here with
   the platform administrator in `impersonator_id`, the staff member acted as in `user_id` and the session id; the
   session's start, approval, decline and end, a factor reset from the console and changes of the *Support access*
   setting are recorded too. The Owner's *Support access* page links each session to its entries.
10. *v1.24* (§3 O4, feature 029) — **operational logs are a separate record from this audit log.** Audit logs here
    answer *who changed what*: kept in this database, immutable, shown on the clinic and platform audit screens,
    retained by the clinic's own rules, and readable by the roles rule 3 and rule 8 name. Operational logs (request,
    job, outbound-call and security-event lines — §3 O4) answer *how the system behaved*: they live only in the
    optional log store, never in this database, are visible only to the operator team (never a clinic, whatever its
    role), are kept for a shorter, configurable hot window (default 30 days) and never carry patient data beyond a
    patient's internal id. Neither log replaces the other: a support session's reads are still recorded here by rule
    9 even though the same request also writes an operational line; an operational security event (a failed sign-in,
    a permission refusal, a rate limit) is never written here unless it is also one of this table's actions.

---

## 18. Core Workflows & State Machines

### Primary Workflow (End-to-End)

```
┌─────────────────────────────────────────────────────────────────────┐
│                     PATIENT JOURNEY (MVP)                          │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│  ┌──────────┐    ┌──────────────┐    ┌───────────────┐              │
│  │ Register │───►│ Book Appt.   │───►│ Confirm (auto)│              │
│  │ Patient  │    │              │    │ via WhatsApp  │              │
│  └──────────┘    └──────────────┘    └───────┬───────┘              │
│                                              │                      │
│                                    ┌─────────▼─────────┐            │
│                                    │ Reminder (24h/2h) │            │
│                                    │ via WhatsApp      │            │
│                                    └─────────┬─────────┘            │
│                                              │                      │
│  ┌──────────────┐    ┌───────────────────────▼──────┐               │
│  │ Patient      │───►│ Check-in at Reception       │               │
│  │ Arrives      │    │ Appt -> Checked-in           │               │
│  └──────────────┘    └──────────────┬───────────────┘               │
│                                     │                               │
│                      ┌──────────────▼───────────────┐               │
│                      │ Doctor Opens Encounter       │               │
│                      │ Appt -> In-progress           │               │
│                      └──────────────┬───────────────┘               │
│                                     │                               │
│                      ┌──────────────▼───────────────┐               │
│                      │ Clinical Workflow:            │               │
│                      │  - Chief Complaint            │               │
│                      │  - Examination                │               │
│                      │  - Diagnosis                  │               │
│                      │  - Dental Chart Update        │               │
│                      │  - Procedures                 │               │
│                      │  - Treatment Plan Update      │               │
│                      │  - Documents / X-rays         │               │
│                      │  - Follow-up Decision         │               │
│                      └──────────────┬───────────────┘               │
│                                     │                               │
│                      ┌──────────────▼───────────────┐               │
│                      │ Complete Encounter            │               │
│                      │ Appt -> Completed              │               │
│                      └──────────────┬───────────────┘               │
│                                     │                               │
│          ┌──────────────────────────┼──────────────────┐            │
│          │                          │                  │            │
│  ┌───────▼───────┐     ┌───────────▼──────┐   ┌──────▼──────┐     │
│  │ Generate      │     │ Book Follow-up   │   │ Send Report │     │
│  │ Invoice       │     │ Appointment      │   │ via WhatsApp│     │
│  └───────┬───────┘     └──────────────────┘   └─────────────┘     │
│          │                                                         │
│  ┌───────▼───────┐                                                 │
│  │ Record        │                                                 │
│  │ Payment       │                                                 │
│  └───────┬───────┘                                                 │
│          │                                                         │
│  ┌───────▼────────────┐                                            │
│  │ Payment Reminder   │ (if balance > 0, periodic)                 │
│  │ via WhatsApp       │                                            │
│  └────────────────────┘                                            │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

### State Machines Summary

| Entity         | States                                                        |
| -------------- | ------------------------------------------------------------- |
| Appointment    | Scheduled -> Confirmed -> Checked-in -> In-progress -> Completed |
|                | *v1.5*: Scheduled -> Checked-in (unconfirmed arrival)          |
|                | Any (pre-complete) -> Cancelled / No-show                     |
|                | *v1.16*: In-progress -> Checked-in (its encounter cancelled, §8 rule 15) |
|                | *v1.35*: Scheduled / Confirmed -> Awaiting payment -> Checked-in (paid per §12 rule 33, or let in with a reason); Awaiting payment -> Cancelled / No-show (§8 rule 22) |
|                | *v1.44*: No-show -> Scheduled (*Undo no-show*, §8 rule 29); Completed stays Completed when its encounter is reopened (§9 rule 25) |
| Encounter      | In-progress -> Completed -> (Cancelled)                        |
|                | Completed -> In-progress (reopen, full scope or the visit's own doctor — §9 rule 9; *v1.44*: appointment untouched, rule 25) |
| Periodontal Exam | Draft -> Completed -> (Draft, Owner/Admin reopen) (*v1.12*)  |
| Periodontal Assessment | Suggested -> Confirmed; Confirmed -> Suggested when its exam is reopened (*v1.16*, §10 rule P19) |
| Clinical Import | Previewed -> Applied / Discarded (*v1.16*, §10 X4)            |
| Treatment Plan | Draft -> Presented -> Accepted -> In Progress -> Completed    |
|                | Any -> Cancelled                                               |
|                | *v1.3*: Completed -> In Progress (correction only, §11 rule 15) |
| Planned Proc.  | Planned -> Scheduled -> Completed -> (Cancelled)              |
|                | *v1.3*: Scheduled -> Planned; Completed -> Scheduled/Planned, or -> Cancelled in a closed plan (correction only, §11 rule 15) |
| Invoice        | Draft -> Issued -> Partially Paid -> Paid                    |
|                | Draft/Issued -> Cancelled; Issued -> Overdue                  |
|                | *v1.17*: Overdue -> Partially Paid / Paid; Paid -> Partially Paid / Issued / Overdue after a refund; Paid -> Refunded (all money refunded, balance credited); Draft -> Paid when the total is 0 (§12 rules 17–18) |
|                | *v1.65*: A standalone refund can reopen debt only for a recorded payment error; applications settle both invoices under §12 rule 49. |
| Post-payment discount request | Requested -> Approved / Declined / Withdrawn (§12 rule 49). |
| Message        | Queued -> Sent -> Delivered -> Read; Queued -> Failed          |
|                | *v1.18*: Queued -> Skipped (patient-level reason at sending time, §13 rule 17); Sent -> Read (no delivered report); Sent / Delivered -> Failed (later provider report, §13 rule 22) |
| Campaign       | *v1.19*: Scheduled -> Sending -> Completed; Scheduled / Sending -> Cancelled (§14 rules 15–18) |
| Campaign Recipient | *v1.19*: Pending -> Released / Excluded (§14 rules 15–16) |
| Waitlist       | Waiting -> Contacted -> Booked -> (Expired)                   |
| Subscription   | *v1.27*: Incomplete -> Active -> Past due -> Active / Unpaid; Unpaid -> Active; Active -> Canceled (period end after a cancellation); Past due / Unpaid -> Canceled (operator) (§25 rule B2) |
| Platform Invoice | *v1.27*: Draft -> Issued -> Paid; Draft / Issued (not yet shared) -> Void; a shared invoice is corrected by a credit note (§25 rules B16–B17) |
| Patient Import | *v1.21*: Previewed -> Applying -> Applied / Failed; Previewed -> Discarded (by the holder or 24 h after the preview); Applied / Failed -> Undone (once, within 30 days) (§7 rules 16–18) |

---

## 19. Database Design Overview

### Schema Strategy

- **PostgreSQL** with UUID primary keys.
- **Soft deletes** via `deleted_at` timestamp (nullable) on core entities.
- **Multi-tenancy** via `organization_id` on root entities, `branch_id` on operational entities.
- **Timestamps** (`created_at`, `updated_at`) on all tables.
- **JSONB** for flexible data: `changes` in audit logs, `filters` in segments, `metadata` for extensibility.
- **Enums** stored as PostgreSQL ENUMs or string columns with application-level validation.
- **Money** (*v1.43*, §12 rule 36): clinic money columns are `numeric(13,3)` — the clinic currency's minor digits (two or
  three) are applied by the application; platform (SaaS) billing columns stay `numeric(12,2)` (SAR).

### Indexing Strategy

| Table           | Index                                          | Type       |
| --------------- | ---------------------------------------------- | ---------- |
| patients        | (branch_id, status)                            | B-Tree     |
| patients        | (phone)                                        | B-Tree     |
| patients        | (first_name, last_name)                        | GIN (trgm) |
| patients        | (patient_number)                               | Unique     |
| appointments    | (branch_id, date, status)                      | B-Tree     |
| appointments    | (provider_id, date)                            | B-Tree     |
| appointments    | (patient_id)                                   | B-Tree     |
| appointments    | (patient_id, provider_id, visit_category, date) | B-Tree (*v1.54*) |
| encounters      | (patient_id, encounter_date)                   | B-Tree     |
| invoices        | (patient_id, status)                           | B-Tree     |
| invoices        | (branch_id, invoice_date)                      | B-Tree     |
| payments        | (invoice_id)                                   | B-Tree     |
| audit_logs      | (entity_type, entity_id)                       | B-Tree     |
| audit_logs      | (user_id, created_at)                          | B-Tree     |
| messages        | (patient_id, created_at)                       | B-Tree     |
| tooth_records   | (dental_chart_id, tooth_number)                | Unique     |
| plan_agreements | (treatment_plan_id, version)                   | Unique B-Tree (*v1.57*) |
| additional_cost_requests | (treatment_plan_id, status), (organization_id, status, expires_at) | B-Tree (*v1.58*) |
| procedure_return_requests | (organization_id, status, created_at), (procedure_id) unique WHERE status = 'requested' | B-Tree + partial unique (*v1.63.8*) |
| credit_notes    | (invoice_item_id)                              | B-Tree (*v1.63.8*) |
| invoice_discount_requests | (organization_id, branch_id, status, created_at) | B-Tree (*v1.65*, §12 rule 49) |
| patient_credit_applications | (organization_id, source_invoice_id), (organization_id, target_invoice_id) | B-Tree (*v1.65*, §12 rule 49) |
| invoice_settlements | (organization_id, actor_id, idempotency_key) | Unique (*v1.65*, §12 rule 49) |
| invoice_items   | (plan_agreement_id), (treatment_phase_id)      | B-Tree (*v1.57*) |
| treatment_plans | (patient_id, status)                           | B-Tree (*v1.3*) |
| treatment_plans | (branch_id, status, created_at)                | B-Tree (*v1.3*) |
| planned_procedures | (treatment_phase_id, sort_order)            | B-Tree (*v1.3*) |
| planned_procedures | (procedure_id)                              | Unique (*v1.3*) |
| documents       | (patient_id, created_at)                       | B-Tree (*v1.4*) |
| documents       | (encounter_id)                                 | B-Tree (*v1.4*) |
| waitlist_entries | (appointment_id)                              | Unique (*v1.7*) |
| clinical_catalog_items | (organization_id, code_system, code)     | Unique (*v1.10*) |
| clinical_catalog_items | (organization_id, kind, is_active)       | B-Tree (*v1.10*) |
| clinical_catalog_items | (search_text)                            | GIN trigram (*v1.10*) |
| diagnoses       | (catalog_item_id, created_at)                  | B-Tree (*v1.10*) |
| procedures      | (diagnosis_id)                                 | B-Tree (*v1.49*) |
| perio_exams     | (patient_id, exam_date)                        | B-Tree (*v1.12*) |
| perio_exams     | (encounter_id)                                 | B-Tree (*v1.12*) |
| perio_tooth_readings | (perio_exam_id, tooth_number)             | Unique (*v1.12*) |
| perio_sites     | (tooth_reading_id, site)                       | Unique (*v1.12*) |
| visit_intakes   | (appointment_id)                               | Unique (*v1.15*) |
| visit_intakes   | (encounter_id)                                 | Unique (*v1.15*) |
| visit_intakes   | (patient_id, created_at)                       | B-Tree (*v1.15*) |
| encounters      | (branch_id, follow_up_needed, follow_up_date)  | B-Tree (*v1.15*) |
| perio_assessments | (perio_exam_id)                              | Unique (*v1.16*) |
| perio_assessments | (branch_id, next_recall_date)                | B-Tree (*v1.16*) |
| perio_assessments | (patient_id, created_at)                     | B-Tree (*v1.16*) |
| microbiology_samples | (patient_id, sample_date)                 | B-Tree (*v1.16*) |
| clinical_imports | (patient_id, created_at)                      | B-Tree (*v1.16*) |
| finding_suggestion_dismissals | (encounter_id, rule_key, tooth_number) | Unique (*v1.16*) |
| appointments    | (rebooked_from)                                | B-Tree (*v1.16*) |
| encounters      | (appointment_id)                               | B-Tree (*v1.16*, if not already present) |
| encounters      | (patient_id, provider_id, visit_category, started_at) | B-Tree (*v1.16*) |
| patient_coverages | (patient_id, is_current)                     | B-Tree (*v1.16*; partial unique where is_current) |
| patient_coverages | (insurance_company_id)                       | B-Tree (*v1.16*) |
| insurance_companies | (organization_id, name)                    | Unique (*v1.16*) |
| users           | (organization_id, employee_number)             | Unique where set (*v1.16*) |
| invoices        | (encounter_id) where status = draft             | Unique (*v1.50* — at most one draft per encounter, §12 rule 39; was `where status <> cancelled`, *v1.17*) |
| invoices        | (encounter_id)                                 | B-Tree (*v1.50*) |
| invoices        | (treatment_plan_id)                            | B-Tree (*v1.17*) |
| invoices        | (insurance_company_id, status)                 | B-Tree (*v1.17*) |
| invoices        | (organization, year, invoice_number)            | Unique (*v1.17*) |
| invoice_items   | (procedure_id), (planned_procedure_id)         | B-Tree (*v1.17*) |
| payments        | (patient_id, payment_date)                     | B-Tree (*v1.17*) |
| payments        | (organization_id, payment_date)                | B-Tree (*v1.20* — revenue reports, §15) |
| payments        | (organization_id, received_by, created_at)     | B-Tree (*v1.48* — own collections, §12 rule 37) |
| cash_counts     | (organization_id, cashier_id, branch_id, counted_at) WHERE voided_at IS NULL | B-Tree (*v1.63.13* - the latest live count, the next opening, §12 rule 47) |
| cash_counts     | (organization_id, branch_id, counted_at)       | B-Tree (*v1.63.13* - the list) |
| cash_counts     | (organization_id) WHERE resolution IS NULL AND difference <> 0 AND voided_at IS NULL | B-Tree (*v1.63.13* - open differences) |
| invoices        | (organization_id, issued_at)                   | B-Tree (*v1.20* — billed by issue day, §15) |
| credit_notes    | (organization_id, created_at)                  | B-Tree (*v1.20*) |
| einvoice_settings | (organization_id)                            | Unique (*v1.63*) |
| einvoice_units  | (organization_id, environment, branch)         | Unique, branch empty = the clinic (*v1.63*) |
| einvoice_documents | (unit_id, icv)                              | Unique — the chain (*v1.63*) |
| einvoice_documents | (organization_id, status, first_pending_at) | B-Tree — the 24-hour clock (*v1.63*) |
| einvoice_documents | (invoice_id, buyer_kind), (credit_note_id, buyer_kind) | Unique where set (*v1.63*) |
| patients        | (branch_id, registration_date)                 | B-Tree (*v1.20* — registrations, §15) |
| patients        | (organization_id, lower(previous_file_number)) | B-Tree (*v1.21* — search, §7 rule 14) |
| patients        | (import_id)                                    | B-Tree (*v1.21* — undo, reports, §7 rules 17–18) |
| patient_imports | (organization_id, created_at)                  | B-Tree (*v1.21* — import list) |
| patient_imports | (status, expires_at)                           | B-Tree (*v1.21* — automatic discard, §7 rule 16) |
| appointments    | (rescheduled_from)                             | B-Tree (*v1.20* — reschedule moves, §15) |
| credit_notes    | (invoice_id)                                   | B-Tree (*v1.17*) |
| insurer_payment_allocations | (invoice_id)                       | B-Tree (*v1.17*) |
| services        | (organization via branch, code)                 | Unique where set (*v1.17*) |
| encounters      | (status, end_time)                              | B-Tree (*v1.17*, 2026-10-08 — *Visits to invoice*) |
| messages        | (dedup_key)                                     | Unique where set (*v1.18*) |
| messages        | (branch_id, created_at), (status, created_at)   | B-Tree (*v1.18*) |
| messages        | (provider_message_id)                           | B-Tree (*v1.18*) |
| message_templates | (organization_id, type, channel, language) where is_default | Unique (*v1.18*) |
| message_automations | (organization_id, trigger)                  | Unique (*v1.18*) |
| notifications   | (user_id, is_read, created_at)                  | B-Tree (*v1.18*) |
| notifications   | (user_id, event_key)                            | Unique where set (*v1.18*) |
| marketing_consents | (patient_id)                                 | Unique (*v1.18*, §14) |
| saved_segments  | (organization_id, lower(name)) where deleted_at is null | Unique (*v1.19*) |
| campaigns       | (organization_id, status, scheduled_at)         | B-Tree (*v1.19*) |
| campaign_recipients | (campaign_id, patient_id)                   | Unique (*v1.19*) |
| campaign_recipients | (campaign_id, status)                       | B-Tree (*v1.19*) |
| campaign_recipients | (message_id) where set                      | Unique (*v1.19*) |
| messages        | (campaign_id, status)                           | B-Tree (*v1.19*) |
| organizations   | (slug)                                          | Unique (*v1.22*) |
| organizations   | (status)                                        | B-Tree (*v1.22*) |
| organization_status_changes | (organization_id, created_at)       | B-Tree (*v1.22*) |
| platform_admins | (lower(email))                                  | Unique (*v1.22*) |
| platform_audit_logs | (organization_id, created_at), (platform_admin_id, created_at), (action, created_at) | B-Tree (*v1.22*); immutable (trigger, as `audit_logs`) |
| tenant_channel_settings | (organization_id, channel)              | Unique (*v1.22*) |
| tenant_channel_settings | (whatsapp_phone_number_id) where set    | Unique (*v1.22*) |
| tenant_usage_daily | (organization_id, date)                      | Unique (*v1.22*) |
| audit_logs      | (impersonator_id) where set                     | B-Tree (*v1.22*) |
| plans           | (lower(code))                                   | Unique (*v1.23*) |
| organizations   | (plan_id), (trial_ends_at) where status = trialing | B-Tree (*v1.23*) |
| organization_plan_changes | (organization_id, created_at)         | B-Tree (*v1.23*) |
| tenant_limit_overrides | (organization_id, limit_key)             | Unique (*v1.23*) |
| feature_flags   | (key)                                           | Unique (*v1.23*) |
| tenant_feature_overrides | (organization_id, key)                 | Unique (*v1.23*) |
| support_sessions | (organization_id, status), (platform_admin_id, status) | B-Tree (*v1.23*) |
| platform_passkeys | (credential_id)                               | Unique (*v1.23*) |
| announcements   | (starts_at, ends_at)                            | B-Tree (*v1.23*) |
| announcement_dismissals | (announcement_id, user_id)              | Unique (*v1.23*) |
| body_regions, specialties | (slug)                                | Unique (*v1.23*) |
| organization_specialties | (organization_id, specialty_id); (organization_id) where is_primary | Unique (*v1.23*) |
| leads           | (email_normalized) where open and not erased, (phone_e164) where open and not erased | B-Tree (*v1.23*) |
| leads           | (status, assigned_to), (last_activity_at) where organization_id is null | B-Tree (*v1.23*) |
| lead_events     | (lead_id, created_at)                           | B-Tree (*v1.23*) |
| specialty_requests | (lead_id, specialty_id)                      | Unique (*v1.23*) |
| specialty_requests | (specialty_id, created_at)                   | B-Tree (*v1.23*) |
| *every table carrying clinic data* | (organization_id, …) leading     | *v1.23* — row-level rules (§25 rules P57–P60); child tables gain `organization_id` (NOT NULL, filled by the migration) |
| text_suggestions | (organization_id, context, is_active), (user_id) | B-Tree (*v1.36*) |
| text_suggestions | (organization_id, seed_key)                    | Unique (*v1.36*) |
| drug_catalog_items | (organization_id, seed_key) (NULLs distinct = only set keys collide) | Unique (*v1.51*) |
| drug_catalog_items | (organization_id, is_active); GIN (search_text gin_trgm_ops) | B-Tree, GIN (*v1.51*) |
| prescriptions | (organization_id, number); (organization_id, verification_code); (supersedes_id) — NULLs distinct | Unique (*v1.51*) |
| prescriptions | (organization_id, patient_id, issued_at desc), (encounter_id), (organization_id, branch_id, issued_at) | B-Tree (*v1.51*) |
| prescription_items | (prescription_id, position) | Unique (*v1.51*) |
| prescription_items | (drug_catalog_item_id, created_at) — the catalogue's most used (§28 RX13) | B-Tree (*v1.51*) |
| prescription_diagnoses | (prescription_id, diagnosis_id) | Unique (*v1.51*) |
| prescription_sets | (organization_id, seed_key) — NULLs distinct = only set keys collide | Unique (*v1.51*, 1b) |
| prescription_sets | (organization_id, owner_user_id, is_active) | B-Tree (*v1.51*, 1b) |

*v1.47* (feature 049, §5 SR2–SR9): `organizations.default_new_consultation_fee` / `default_follow_up_fee` nullable without a
default; + `organizations.billing_confirmed_at`; + `pending_signups.owner_is_provider` (Boolean, default false). No new table
or index; no row-level-security change. Migration `…_setup_readiness` with the SR9 data step (one organisation at a time
under its own policies) and a rollback script (`prisma/rollback/…_setup_readiness.sql`: NULL → 0, NOT NULL, default 0).

*v1.50* (feature 052, §12 rules 16, 38–39, §9 rule 23): enum `InvoiceBillAs` (`coverage`, `cash`) and
`invoices.bill_as` (NOT NULL, default `coverage`); the unique `invoices_encounter_live_key` is replaced by the unique
`invoices_encounter_draft_key (encounter_id) WHERE status = 'draft'` and a plain `invoices_encounter_id_idx`;
`organizations.free_follow_ups` SMALLINT NULL, CHECK 1–20 or NULL (no database default — new clinics get 1 from the
application; no organisation row is rewritten). Migration `20261029130000_bill_handoff` with the Invoices Send data step
(§20) and a rollback script (`prisma/rollback/20261029130000_bill_handoff.sql`, usable only before the first
supplementary invoice). No new table; no row-level-security change.

*v1.51* (feature 053, §28): tables `drug_catalog_items`, `prescriptions`, `prescription_items`,
`prescription_diagnoses` (*(1b)* `prescription_sets`), each with `organization_id` under forced row-level security (§25
P57–P60) and class DELETE in the tenant tables (§25 L-rules); enums `DrugForm`, `DrugRoute`, `DoseUnit`,
`DoseFrequency`, `QuantityUnit`, `DrugPregnancyAdvice`, `PrescriptionStatus`, `PrescriptionPaymentRoute`,
`PrescriptionPaperSize`; `organizations.prescription_paper_size` (default `a5`); CHECKs on the prescription states
(§28.1). Migrations `20261029140000_prescriptions_enum` (`TextSuggestionContext` += `prescription_instructions`,
`prescription_notes`, on its own — an added enum value cannot be used in the transaction that adds it) and
`20261029150000_prescriptions` with the data steps: permission pairs, grants per organisation (§20), `core.prescriptions`
on every plan, the global feature-flag row. *(1b)*: `patients.allergy_status` / `pregnancy_*`,
`prescriptions.allergy_status_snapshot`, `prescription_sets`. *Built in phase 1b*: migrations
`20261029160000_prescriptions_speed_enum` (`MessageTemplateType` += `prescription`, `MessageRelatedType` +=
`prescription`, on their own — `-- rollback-safe: enum values added`) and `20261029170000_prescriptions_speed` — enums
`AllergyStatus`, `PregnancyStatus`; `patients.allergy_status` (NOT NULL, default `unknown`), `pregnancy_status`,
`pregnancy_status_on`, `pregnancy_due_on` (DATE) with a CHECK (the dates only with a status);
`prescriptions.allergy_status_snapshot`; table `prescription_sets` (owner FK cascade, creator FK set null, the two indexes
above, CHECKs: a name in one language at least, `items` a JSON array of 1–10, at most 20 diagnosis codes; forced
row-level security `tenant_isolation`); one DATA STEP per organisation under its own policies: `allergy_status = 'listed'`
where allergies exist and the status is `unknown`, and the system Receptionist's Prescriptions Print (§20 note (g))
(`-- rollback-safe: additive column, backfill only`).

### Migrations

All schema changes are managed through versioned migration files:

```
migrations/
├── 001_create_organizations.sql
├── 002_create_branches.sql
├── 003_create_users_roles.sql
├── 004_create_patients.sql
├── 005_create_appointments.sql
├── 006_create_encounters.sql
├── 007_create_dental.sql
├── 008_create_treatment_plans.sql
├── 009_create_billing.sql
├── 010_create_communication.sql
├── 011_create_documents.sql
├── 012_create_audit_logs.sql
├── 013_create_segmentation.sql
└── 014_seed_default_data.sql
```

---

## 20. Permission Matrix

### Resource x Action x Role

| Resource          | Action | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
| ----------------- | ------ | ----- | ----- | ------ | --------- | ------------ | ---------- |
| Organization      | Read   | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Organization      | Write  | ✅     | ❌     | ❌      | ❌         | ❌            | ❌          |
| Subscription      | Read   | ✅     | ❌     | ❌      | ❌         | ❌            | ❌          |
| Subscription      | Manage | ✅     | ❌     | ❌      | ❌         | ❌            | ❌          |
| Branch            | Read   | ✅     | ✅     | ✅      | ✅         | ✅            | ✅          |
| Branch            | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Users             | Read   | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Users             | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Roles             | Read   | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Roles             | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Patients          | Read   | ✅     | ✅     | ✅      | ✅         | ✅            | ✅          |
| Patients          | Create | ✅     | ✅     | ❌      | ❌         | ✅            | ❌          |
| Patients          | Update | ✅     | ✅     | ✅      | ❌         | ✅            | ❌          |
| Patients          | Delete | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Patients          | Import | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Appointments      | Read   | ✅     | ✅     | ✅ (a)  | ✅ (a)     | ✅            | ❌          |
| Appointments      | Create | ✅     | ✅     | ✅      | ❌         | ✅            | ❌          |
| Appointments      | Update | ✅     | ✅     | ✅ (a)  | ❌         | ✅            | ❌          |
| Appointments      | Delete | ✅     | ✅     | ❌      | ❌         | ✅            | ❌          |
| Encounters        | Read   | ✅     | ✅     | ✅ (a)  | ✅ (a)     | ❌            | ❌          |
| Encounters        | Create | ✅     | ✅     | ✅      | ❌         | ❌            | ❌          |
| Encounters        | Update | ✅     | ✅     | ✅ (a)  | ❌         | ❌            | ❌          |
| Encounters        | Record findings | ✅ | ✅    | ✅ (a)  | ✅ (d)     | ❌            | ❌          |
| Encounters        | Record intake | ✅  | ✅     | ✅ (a)  | ✅ (e)     | ✅ (f)        | ❌          |
| Follow-ups        | Read   | ✅     | ✅     | ✅ (a)  | ❌         | ✅            | ❌          |
| Clinical Catalog  | Read   | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Clinical Catalog  | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Text Suggestions  | Read   | ✅     | ✅     | ✅      | ✅         | ✅            | ✅          |
| Text Suggestions  | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Prescriptions     | Read   | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Prescriptions     | Write (draft, issue, cancel, correct, repeat, personal sets) | ✅ | ✅ | ✅ (a) | ❌ | ❌ | ❌ |
| Prescriptions     | Print (issued only: print, save, send) | ✅ | ✅ | ✅ | ✅ | ✅ (g) *(1b, built)* | ❌ |
| Drug Catalog      | Write (catalogue, clinic-wide sets) | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Perio Chart       | Read   | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Perio Chart       | Write  | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Perio Chart       | Reopen | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Perio Chart       | Analyze | ✅    | ✅     | ✅      | ❌         | ❌            | ❌          |
| Microbiology      | Read   | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Microbiology      | Write  | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Clinical Data     | Export | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Clinical Data     | Export anonymised | ✅ | ✅  | ✅ (a)  | ❌         | ❌            | ❌          |
| Clinical Data     | Export cohort | ✅ | ✅     | ❌      | ❌         | ❌            | ❌          |
| Clinical Data     | Import | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Insurance Companies | Read | ✅     | ✅     | ✅      | ✅         | ✅            | ✅          |
| Insurance Companies | Write | ✅    | ✅     | ❌      | ❌         | ❌            | ✅          |
| Dental Chart      | Read   | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Dental Chart      | Write  | ✅     | ✅     | ✅      | ❌         | ❌            | ❌          |
| Treatment Plans   | Read   | ✅     | ✅     | ✅      | ✅         | ✅ (b)        | ✅          |
| Treatment Plans   | Write  | ✅     | ✅     | ✅      | ❌         | ❌            | ❌          |
| Additional Costs *(v1.58)* | Request | ✅ | ✅ | ✅ (a) | ❌ | ❌ | ❌ |
| Additional Costs *(v1.58)* | Record consent | ✅ | ❌ | ✅ (a) | ❌ | ✅ | ❌ |
| Additional Costs *(v1.58)* | Approve | ✅ | ❌ (grantable) | ❌ | ❌ | ❌ | ✅ |
| Additional Costs *(v1.58)* | Read | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Services          | Read   | ✅     | ✅     | ✅      | ✅         | ✅            | ✅          |
| Services          | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Invoices          | Read   | ✅     | ✅     | ✅ (b)  | ❌         | ✅            | ✅          |
| Invoices          | Create | ✅     | ✅     | ❌      | ❌         | ✅            | ✅          |
| Invoices          | Update | ✅     | ✅     | ❌      | ❌         | ❌            | ✅          |
| Invoices          | Discount | ✅   | ✅     | ❌      | ❌         | ❌ (d)        | ✅          |
| Invoices          | Request return | ✅ | ✅ | ✅ (own) | ❌ | ✅ | ✅ |
| Invoices          | Send   | ✅     | ✅     | ✅ (a)  | ❌         | ❌            | ❌          |
| E-invoicing *(v1.63)* | Read   | ✅ | ✅     | ❌      | ❌         | ❌            | ✅          |
| E-invoicing *(v1.63)* | Manage | ✅ | ❌     | ❌      | ❌         | ❌            | ❌          |
| Payments          | Read   | ✅     | ✅     | ❌      | ❌         | ✅ (a)        | ✅          |
| Payments          | Create | ✅     | ✅     | ✅      | ❌         | ✅            | ✅          |
| Payments          | Refund | ✅     | ✅     | ❌      | ❌         | ❌            | ✅          |
| Income *(v1.48)*  | Read   | ✅     | ✅     | ✅ (a)  | ❌         | ❌            | ✅          |
| Cash counts *(v1.63.13)* | Read   | ✅ | ✅ | ✅ (a) | ✅ (a) | ✅ (a) | ✅ |
| Cash counts *(v1.63.13)* | Record | ✅ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Cash counts *(v1.63.13)* | Review | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Cash counts *(v1.63.13)* | Void   | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Documents         | Read   | ✅     | ✅     | ✅      | ✅         | ❌            | ❌          |
| Documents         | Upload | ✅     | ✅     | ✅      | ✅         | ✅            | ❌          |
| Messages          | Read   | ✅     | ✅     | ✅ (b)  | ❌         | ✅            | ❌          |
| Messages          | Send   | ✅     | ✅     | ✅      | ❌         | ✅            | ❌          |
| Staff Chat        | Read (member opt-in) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Staff Chat        | Send (member opt-in) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Staff Chat        | Manage | ✅     | ❌     | ❌      | ❌         | ❌            | ❌          |
| Message Templates | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Segmentation      | Read   | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Segmentation      | Write  | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |
| Reports           | Read   | ✅     | ✅     | ✅ (b)  | ❌         | ❌            | ✅ (c)      |
| Audit Logs        | Read   | ✅     | ✅     | ❌      | ❌         | ❌            | ❌          |

**Notes:**
- (a) = Own records only (their own appointments/encounters). *v1.29*: except on one patient's hub (§7 rule 8), where
  a Doctor or Assistant reads all of that patient's visits and appointments (clinical continuity). *v1.48*: for
  **Payments**, (a) = the payments and refunds the user recorded (`received_by`), in the work lists — `GET /payments`
  without a patient or an invoice, the cash summary and *My collections*. A patient's or an invoice's payments, the
  invoice page, receipts and the Today board's `fee_payments` stay whole (the patient file, §6 rule 35). For **Income**,
  (a) = the user's own attributed income (§12 rule 32).
- (b) = Limited view (summary only, not detailed financial data)
- (c) = Financial reports only
- (d) = *v1.10*: in-progress encounters of the user's branch, symptoms and signs only (§9 rule 14)
- (e) = *v1.15*: the intake of in-progress encounters of the user's branch (§9 rule 18)
- *v1.21* (pilot readiness): Patients *Import* covers every `/patient-imports` route (list, preview, rows, apply,
  discard, undo); the branch must belong to the organisation. Existing organisations' Owner and Admin roles receive
  the grant once, on upgrade; custom roles receive none. `POST /auth/change-password` and `POST /client-errors` need
  only a valid session; `POST /auth/logout` and `POST /auth/refresh` are authenticated by the session cookie (§6
  rule 14); `GET /health/ready` is public.
- (f) = *v1.15*: through the appointment only — the holder has no Encounters Read (§9 rule 18)
- *v1.19* (segmentation and campaigns, §14 rules 7–21): Segmentation Read covers the segment list, preview, known
  values, opening a segment with its patients, the CSV export and the campaign list, detail and recipients;
  Segmentation Write covers saving, editing and deleting segments; a campaign's dry run, creation and cancellation
  need Segmentation Write **and** Messages Send. The marketing window is a communication setting (Message Templates
  Write). The marketing consent method is recorded with Patients Update; a patient's stop reply arrives through the
  public, signature-checked WhatsApp webhook. Campaigns are started, released and completed by the system without a
  grant. No new rows; no permission data step.
- *v1.18* (communication): Messages Send covers preview, send and resend and lists active templates; Messages Read
  covers a patient's history (doctors (b): their own patients — an appointment or an encounter with them — without
  the text of payment messages, §13 rule 20) and, in full scope only, the branch's message list; *Message
  Templates Write* (new row) covers creating and editing templates and the communication settings (automations,
  send window). Consent is read with Patients Read and changed with Patients Update. Notifications are
  self-service (a user reads and marks only their own). The WhatsApp webhook is public and authenticated by the
  provider's signature (§13 rule 22). Automatic messages are created by the system without a grant. Existing
  organisations' Owner and Admin roles receive Message Templates Write once, on upgrade; custom roles receive none.
- *v1.63.19* (branch price lists): copying services into the active branch requires Services Write (§12 rule 48).
- *v1.65* (post-payment settlement, §12 rule 49): the existing grants above apply to their respective steps.
  Discount request and application need Invoices Discount. Above-cap approval needs Invoices Discount, Invoices Update
  and Billing Settings Write, and a different actor. Issuing a note needs Invoices Update, refunding needs Payments Refund,
  and applying patient credit needs Payments Create and Invoices Update. The historical refund review needs Reports Read
  with financial access and the clinic Owner role. Existing branch and own-record restrictions still apply.
- *v1.17* (billing): billing settings and provider fees need Billing Settings Write (Owner, Admin by default). Services Write manages the service catalogue and its prices. Invoice list access uses Invoices Read; drafts from encounters
  and plans, editing a draft and issuing it need Invoices Create; cancelling, credit notes and insurer payments need
  Invoices Update;
  payments need Payments Create and refunds Payments Refund; receivables need Income Read (*v1.48*; was Invoices Read);
  the cash summary needs Payments Read; provider income needs Income Read (*v1.48*) — doctors (a) only their own; the
  patient balance needs Invoices Read (doctors summary only). The automatic draft on completion is created by the
  system for the completing provider (no Invoices grant needed). *2026-10-08* (§12 rule 27): a system no-charge reason
  is likewise set on completion without an Invoices grant; *Mark no charge* needs Invoices Update (Owner, Admin,
  Accountant — never the Receptionist or the Doctor); *Visits to invoice* needs Invoices Read (doctors (b) their own
  encounters); the Today board's billing state is filled only for Invoices Read holders.
- *v1.33* (feature 037, §12 rules 28–31): the check-in invoice (`POST /appointments/:id/invoice`) needs Invoices
  Create; *Check in and pay* and *Check in and invoice* need Invoices Create and Payments Create as well as
  Appointments Update. **(d) Invoices
  Discount** (setting a discount on a draft, rule 30) is off for the Receptionist by default and switchable per role in
  *Roles* (a custom role, or the system role's grant). Doctors (b) read the summary of their own encounters', treatment
  plans' and appointments' invoices (list, detail, outstanding) and see the payment chip of their Today cards.
- *v1.71* (feature 073, §8 rules 26–27): recall uses Appointments Update, including own-provider and branch scope.
  The waiting-room receipt shortcut uses Invoices Read to find invoices and Payments Read to print tickets, including
  the existing own-collection scope. *v1.73.2*: the no-charge visit ticket requires the same grants, scoped to the readable
  check-in invoice. Open and close visit and prescription print continue to use their §9 and §28 grants.
- *v1.20* (reporting, §15 *Reporting Amendment* rule 3): Reports Read covers the dashboard figures and every
  `/reports` route. (b) for Reports = the doctor's **own practice** — their appointments, their encounters' patients
  and the money attributed to them, as totals and breakdowns; no other provider's figures, no patient list with money
  owed (`/reports/outstanding`), no acquisition by referral source. (c) = **financial reports only** — the dashboard's
  money figures, `/reports/revenue*` and `/reports/outstanding`; no appointment, no-show or patient reports. A user
  holding both (b) and (c) through several roles is (c). Report CSV downloads are recorded as `export` and prints as
  `print`; on-screen reads are not recorded. *Rebook* and *Send payment reminder* from a report row still need
  Appointments Create and Messages Send. No grant changes and no data step: the row exists since v1.0.
- *v1.75*: newly provisioned Doctor roles include Patients Update, including patient details, coverage, photo and consent.
  Existing clinic role settings are preserved by the insert-only default role provisioner.
- *v1.16* (clinic workspace): coverage is read with Patients Read and recorded with Patients Update; patient photos
  need Patients Update (upload) / Read (view); staff numbers, default rooms and photos need Users Write (a user may
  upload their own photo); the logo and the follow-up window need Organization Write; the dashboard statistics,
  visit category and Today board need Appointments Read (own scope applies); alerts and the user's own card are
  self-service; *Treatment finished* needs Encounters Update with its scope. Existing organisations' system roles
  receive the Insurance Companies defaults once, on upgrade.
- *v1.16*: Perio Chart *Analyze* covers the research figures (§10 rule P24); copying layers, recording indices and
  recession, and the assessment (risk factors, confirm, recall) use Perio Chart Write; the history uses Perio Chart
  Read. Microbiology Read / Write cover samples (rule P23). Clinical Data *Export* (identified) and *Export
  anonymised* (doctors: own patients — those they have an appointment or encounter with) cover single-patient
  exports; *Export cohort* is always anonymised; *Import* covers preview, apply and discard (§10 X1–X4). Reports
  (X5) need only the Read grants of what they contain. The hub summary, per-tooth history and Today board use the
  existing Read grants (§7 rules 8–10, §8 rule 18); follow-up after completion uses Encounters Update with its
  scope (§9 rule 20); chart-derived suggestions use Encounters Read + Dental Chart Read to list and the finding's
  write grant to accept or dismiss (§9 rule 22); the voice-dictation setting is Organization Write (Owner).
  Existing organisations' system roles receive the default grants of the new rows once, on upgrade; custom roles
  receive none.
- *v1.15*: Encounters *Record intake* writes a visit intake; on an appointment it also needs Appointments Read, in
  an encounter it also needs Encounters Read. Reading an intake on an appointment needs Appointments Read plus
  either *Record intake* or Encounters Read. Follow-ups *Read* opens the follow-up list only and gives no access to
  encounters (§9 rule 19). Existing organisations' system roles receive the default grants of the two new rows
  once, on upgrade; custom roles receive neither.
- *v1.12*: Perio Chart — listing, viewing and comparing exams need Read; starting, saving teeth, completing and deleting drafts need Write; reopening a completed exam needs Reopen. Existing organisations' system roles receive the defaults once, on upgrade.
- *v1.10*: Encounters *Record findings* writes symptom and sign findings; diagnosis and chronic-condition findings
  still need Encounters Update. The catalogue search needs Clinical Catalog Read. Reading active patient history options needs Patients Create or Patients Update. Adding, editing, deactivating and
  reactivating entries need Clinical Catalog Write. *Add to chart* uses Dental Chart Write (§10 rule 13). Existing
  organisations' system roles receive the default grants of the new rows once, on upgrade.
- *v1.6*: `/users/me/preferences` is self-service — every signed-in user reads and changes their own preferences
  only (§6 rule 9); it is not a Users grant.
- *v1.3*: for Treatment Plans, the Receptionist's (b) is a full read — no plan fields are hidden (§11 rule 16).
- *v1.7*: the new routes use existing grants — hours copy and holiday range/copy need Branch Write; next available
  needs Appointments Read (as slots); booking from a waitlist entry needs Appointments Create plus the Update needed
  to change that entry; dragging reschedules through the existing reschedule (Appointments Update, (a) own for
  doctors); bulk tooth status needs Dental Chart Write; per-tooth document counts need Documents Read; copying a
  role's permissions needs Roles Write; the password-reset session needs no grant (public route, §6 rule 10).
- *v1.4*: Documents — uploading needs Upload; listing, viewing and downloading need Read; editing metadata needs Read **and** Upload; archiving and restoring additionally need the caller to be the uploader or an Owner/Admin; private documents are visible only to providers and Owners/Admins (§16 rules 8–10).
- *v1.22*: platform routes (`/api/v1/platform/*`) are **not** in this matrix: they use the separate platform matrix of
  §25 (rule P5), replayed by its own tests; no clinic role grants anything there and no platform role grants anything
  here. `POST /organizations` is removed (§5 rule 12). The clinic-side channel routes of §25 (`GET
  /communication/channels`, `POST /communication/channels/whatsapp/connect`) need Message Templates Write, like the
  communication settings. Every grant is further narrowed by the organisation's status (§25 rule P11).
- *v1.27*: *Subscription Read / Manage* (§25 rules B1–B18) belong to the Owner only and to an essential module (never
  switched off by a plan). Platform billing keys: `billing:read` (owner, finance, support, viewer), `billing:write` and
  `billing:refund` (owner, finance; refunds need step-up), `revenue:read` (owner, finance).
- *v1.23*: every grant is also narrowed by the organisation's **entitlements** (§6 rule 23, §25 rules P31–P33): each
  resource belongs to a module (§25 *Module registry*); a non-entitled module refuses its routes with 403
  `errors.module_not_entitled`, except reads of a record-holding module's existing records. New rows: **Support
  Access** — Read / Manage (setting, approve, decline, end): Owner only; **Plan** — Read: Owner, Admin. One's own
  second factor (`/users/me/factor`) is self-service like preferences; resetting another user's factor needs Users
  Write. Existing organisations' system roles receive the defaults once, on upgrade; custom roles receive neither.
  During a support session the acted-as user's grants are further narrowed by §25 rule P49.
- *v1.34*: **Dermatology** (§27.5, module `derm.chart`, clinics holding the dermatology specialty only) — Read: Owner,
  Admin, Doctor, Assistant; Write (lesions, biopsies, procedure settings): Owner, Admin, Doctor; Observe (observations,
  photographs, photo consent): Owner, Admin, Doctor, Assistant. Receptionist and Accountant: none. Adding a photograph
  also needs Documents Upload.
- *v1.35* (feature 039, §8 rule 22): *Let in without payment* (`POST /appointments/:id/admit-unpaid`) is Appointments
  Update (own scope for doctors), like the check-in; *Take payment* needs Invoices Create and Payments Create as in v1.33;
  the two settings of §12 rule 33 are billing settings (Billing Settings Write).
- *v1.36*: **Text Suggestions** (§3 *Text Suggestions Amendment* S6–S10, essential module `core.encounters`) — Read
  (every system role) lists suggestions and lets the holder create, edit and delete **their own** personal ones; Write
  (Owner, Admin) creates, edits, reorders, deactivates and deletes the clinic-wide ones and opens the management list.
  Another user's personal suggestion reads as not found. Existing organisations' system roles receive the defaults
  once, on upgrade; custom roles receive neither.
- *v1.47* (setup readiness, §5 SR1–SR9): no new permission and no new route. The setup list is Organization Read (Owner,
  Admin); fixing it uses existing grants — Billing Settings Write (fees, billing settings), Branches Write (hours), Users Write
  (*I treat patients myself*, *Add a doctor*). A `setup_required` refusal is not a permission refusal: it answers every role
  the same way. The Today card field `fee_missing` is read by every board reader (it says nothing about money).
- *v1.48* (feature 050, §12 rules 22, 25, 37; owner decisions 2026-10-28):
  - **Income Read** covers `GET /billing/provider-income`, `GET /insurance-companies/:id/receivables` and
    `GET /insurer-payments` (module `core.billing`, a records module — reads survive a plan change);
  - `GET /billing/collections` needs Payments Read (full: anyone's; (a): one's own);
  - collecting (*Check in and pay*, *Take payment*, *Pay* on the invoice list) still needs Invoices Create and Payments
    Create only;
  - the server maps every grant scope explicitly — a scope other than `all` never reads as everyone's.
  - **Data step**: existing organisations' system Owner, Admin and Accountant roles receive Income Read, and the Doctor
    receives (a). Every custom role holding Invoices Read receives Income Read at the matching scope (`all` → all,
    narrower → (a)). The system Receptionist's Payments Read becomes (a) where it is still `all`. Custom roles keep
    their Payments Read — the Owner reviews them in *Roles*.
- *v1.49* (feature 051, §8 rules 18 and 27, §9 rules 16, 26–27): no new permission and no new route. *Open visit* on a
  completed visit needs Encounters Read with its scope; *Close visit* on the waiting-room row is Encounters Update with its
  scope, providers only (§9 rule 8); linking a service to a diagnosis is part of the procedure write (Encounters Update with
  its scope), and the diagnoses offered follow Encounters Read (a); the *Services need a diagnosis* setting is Organization
  Write (Owner) and is audited as an organisation update; *Add photo or X-ray* on a *Visits* row is Documents Upload (§16).
- *v1.50* (feature 052, §12 rules 35, 38–39): **Invoices Send** (`POST /encounters/:id/bill`) prepares or rebuilds an open
  encounter's draft (or a supplementary draft) with the chosen route — the doctor's own encounters ((a); another's answers
  404); it never edits lines or discounts, issues or collects. Module `core.billing`. No `is_provider` check: the grant and
  its scope decide (an Owner or Admin may send for a doctor). Existing organisations' system roles receive the defaults
  once (the migration's data step); custom roles receive none. Completion still prepares the draft without an Invoices
  grant. Changing `bill_as` on a draft is Invoices Create; `GET /encounters/:id/billing` is Invoices Read (doctors (b)
  their own encounters). Collector details (`collected_by`) need Payments Read (any scope), with the assigned-provider
  identity-only exception for visit and check-in invoices in §12 rule 35; `free_follow_ups` is
  Organization Write (Owner), audited as an organisation update. Reopening a completed visit is full scope (Owner,
  Admin) or, *v1.59*, the own scope of its own doctor.
- *v1.51* (feature 053, §28): **Prescriptions** and **Drug Catalog** (module `core.prescriptions`, every plan).
  Prescriptions Read is not narrowed to own records — its lists are per patient and per visit (§7 rule 8 clinical
  continuity); the visit list also needs the visit itself to be readable. Write (a) = the visits the doctor provides.
  Issuing also needs a provider with a licence number (§28 RX3); sending *(1b)* also needs Messages Send. The drug list
  is read with Prescriptions Write or Drug Catalog Write. (g) = *v1.51 (1b)*: issued prescriptions of today's visits in
  the member's branches (§28 RX16). Existing organisations' system roles receive the defaults once (the migration's data
  step); custom roles receive none. Support sessions read only (§25 P49). *Built in phase 1b*: the Receptionist's grant is
  `all` in the role editor and narrowed by the service (Print without Read = RX16's reach, 404 outside it); her grant is
  given to existing organisations by the `…_prescriptions_speed` data step. The Assistant prints (Print) but does not
  send (no Messages Send — 403). Personal sets need Prescriptions Write (their owner only); clinic-wide sets Drug Catalog
  Write.

---

## 21. Edge Cases & Business Rules

### Patient

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Duplicate patient registration | Warn on matching (phone + name), allow override |
| 2 | Patient with outstanding balance tries to book | Allow booking, show warning |
| 3 | Patient has allergies/chronic conditions | Display prominent alert on all clinical screens |
| 4 | Patient requests data deletion | Soft-delete only; medical records retained for legal compliance |
| 5 | Minor patient (< 18) | Emergency contact is mandatory |
| 6 | Today's date of birth entered just after midnight (before 03:00 at UTC+3, 04:00 at UTC+4) | *v1.46*: accepted — "today" is the clinic's calendar day in its time zone (§5), never UTC; a later date is refused with `validation.future_date` on create, update and import; the form's calendar offers no later day |
| 7 | Patient without a photo | *v1.46*: the man / woman figure for a male / female patient; initials when the gender is not recorded or `other` (§7 rule 12) |

### Appointment

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Double-booking same provider | Block by default, Admin can override |
| 2 | Booking on a holiday | Block — holidays override working hours |
| 3 | Booking outside working hours | Block |
| 4 | Patient no-shows 3+ times | Flag patient, show warning to receptionist |
| 5 | Provider calls in sick (day-of) | Bulk reschedule option for all their appointments (*v1.44*: §8 rule 30 — move to another doctor or day, or cancel, the patients told; the ones that do not fit stay for the desk) |
| 6 | Walk-in patient (no appointment) | Allow creating encounter without appointment |
| 7 | Appointment in the past | Prevent new bookings in the past |
| 8 | Concurrent edit conflict | Optimistic locking via `updated_at` versioning - *v1.63.17* (DOC-02, audit T2-8): checked when the request carries the `updated_at` the client last read (the clinic's appointment dialog sends it with its edits); a request that omits it, such as a script, is not version-checked |
| 9 | *v1.35* — Patient arrives and cannot pay the consultation | Awaiting payment (§8 rule 22); the desk lets them in with a reason, or marks them No-show if they leave |
| 10 | *v1.35* — Payment and let-in at the same moment | The first move wins; the payment is kept either way, the second move changes nothing |
| 11 | *v1.44* — Patient arrives on another day than booked | After a warning the appointment moves to today and is paid before the visit (§8 rule 28) |
| 12 | *v1.44* — No-show marked by mistake | *Undo no-show*; the patient's count is lowered again (§8 rule 29) |
| 13 | *v1.44* — A bulk move that does not fit (clash, day off, holiday) | That appointment is skipped with the reason; the others move (§8 rule 30) |

### Branch access (*v1.45*, §6 rule 35)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | A receptionist asks for another branch's calendar (a link with `branch_id`) | 404 `errors.branch_not_found` |
| 2 | A patient seen in two branches | The whole file (both branches) to everyone who reads patients; actions only in one's own branches |
| 3 | A member's branches change while they are signed in | The next request uses the new set; the switcher falls back to the default when the active branch was removed |
| 4 | The default branch is removed from a member's set | Refused — the default is always one of them (choose another default first) |
| 5 | A clinic with one branch | Nothing changes: no switcher, every list is that branch |

### Setup readiness (*v1.47*, §5 SR1–SR10)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Doctor's fee not set, clinic collects first, patient arrives | Check-in and walk-in check-in refused with the link (`setup_required`); nothing written, no walk-in appointment made |
| 2 | Same, clinic does not collect first | Check-in allowed; at completion no consultation line and no `free_follow_up` (*Not invoiced*); the issue waits for the fee, then *Refresh* adds the line |
| 3 | A fee of 0 chosen | A follow-up check-in invoice has one zero line and settles on issue without a payment. For other categories a zero-fee check-in invoice is refused as `invoice.no_consultation_fee`. |
| 4 | A doctor's own fee cleared while the clinic default is not set | The doctor is *not set* again; card and bar return |
| 5 | New doctor (ticked or invited) without own fees | Listed under consultation fees until covered by own or default fees |
| 6 | First invoice before the billing settings were saved | Refused with the link; one *Save* confirms (the currency then locks at the first issue, §12 rule 34) |
| 7 | Required step done, then undone | The hidden card and the bar come back |
| 8 | Clinic without the billing module | No fee or billing steps; no setup refusal |
| 9 | Existing clinic on upgrade | Default 0 → not set; other values kept; confirmation from its history (§5 SR9) |
| 10 | Appointment already *Awaiting payment* when its fee is cleared | *Take payment* refused with the link; *Let in without payment* stays (§8 rule 22) |
| 11 | Early arrival (§8 rule 28) with the fee not set | Refused even when the clinic does not collect first (an early arrival always pays first) |
| 12 | Suspended or cancelled clinic | Its status bar wins; the setup bar is not shown |
| 13 | New branch with hours but no doctor working there (SR10) | `branch_providers` lists it — not ready, card and bar back — until a provider is assigned to it (or the Owner/Admin who works everywhere treats patients) |
| 14 | New branch without rooms or services, after *Hide* | Listed under rooms / services; the card comes back (no bar) until they exist or *Hide* is pressed again |
| 15 | Member invited after *Hide* | Listed under staff as not joined; the card comes back until they join |
| 16 | Member given the Doctor role without *Is provider* | Listed under staff (cannot be booked) until marked a provider |

### Encounter

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Encounter without appointment | Allowed (walk-in) |
| 2 | Edit completed encounter | The visit's own doctor, or an Owner or Admin, reopens it (*v1.59*: always, no time limit); all changes audited; *v1.50*: new work is billed on a supplementary invoice (§12 rule 39) |
| 3 | Multiple encounters same day | Allowed (e.g., morning visit + emergency afternoon) |
| 4 | Provider leaves mid-encounter | Allow reassigning provider on an open encounter |
| 5 | *v1.49* — Removing a diagnosis a service is linked to | Refused, naming the services; allowed once they are cancelled (§9 rule 26) |
| 6 | *v1.49* — Continuing earlier work (root canal stage 2) | The service links the earlier visit's diagnosis (§9 rule 26) |
| 7 | *v1.49* — *Services need a diagnosis* turned on with older unlinked services | They stay; an edit may not clear a link; a cancel is free |
| 8 | *v1.49* — Another doctor's earlier diagnosis (own-scope doctor) | Not offered and refused; the doctor records one on this visit |
| 9 | *v1.49* — A linked diagnosis's visit cancelled later | The link stays; that diagnosis is not offered or accepted for new links |
| 10 | *v1.49* — One service on several teeth | One procedure per tooth, quantity 1 each; spanning work keeps its quantity (§9 rule 27) |
| 11 | *v1.49* — *Close visit* on an empty visit from the waiting room | Refused (empty encounter); the row stays in *Waiting* |
| 12 | *v1.61.1* — Two tabs (or two users) edit the same visit's notes, a finding, a procedure, a tooth, a plan or the intake | The second save, made on the older read, is refused (409) and keeps the first; the writer reloads (§9 rule 29) |
| 13 | *v1.61.1* — Two staff add different allergies to one patient file at once | The second is refused (409); the first allergy is kept; the second writer reloads and adds theirs |
| 14 | *v1.61.1* — Close and cancel a visit (or accept and cancel a plan) at the same moment | One wins; the other answers 409 and the record ends consistent with the winner |
| 15 | *v1.63.10* — *Services need the consultation record* on; a service is added to a visit with no complaint, no sign or symptom or no diagnosis | 400 validation error naming each missing part (`chief_complaint`, `signs_symptoms`, `diagnosis`); nothing is saved (§9 rule 31) |
| 16 | *v1.63.10* — The visit has a chronic-condition finding but no diagnosis | Not enough: a chronic condition is history; the service is refused for the missing diagnosis |
| 17 | *v1.63.10* — A service on several teeth while the record is incomplete | All or nothing: refused, no procedure is saved |
| 18 | *v1.63.10* — The last sign or symptom is removed after services were recorded | Allowed; the setting gates only a new service |
| 19 | *v1.63.10* — The setting is turned on with older services on visits that have no complaint | They stay; only a new service is refused |
| 20 | *v1.63.10* — Both *Services need a diagnosis* and *Services need the consultation record* are on | The record is checked first, then the service form asks for its diagnosis link (rule 26) |
| 21 | *v1.63.10* — A routine visit with nothing to find | The doctor chooses the catalogue sign *No signs or symptoms*; it counts as the sign or symptom and shows in the record (§9 rule 31) |
| 22 | *v1.71* — Recall the first patient after opening a second patient's visit | The first call count increments; both visits remain in progress |
| 23 | *v1.71* — A staff member with own-collection Payments Read opens a paid visit's receipts | Only their printable collections are offered; the payment ticket still checks branch and receiver |

### Dental Chart (*v1.9*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | *Pick on chart* for a user without `dental_chart:read` (e.g. a receptionist filing an X-ray) | Plain dentition; no chart data is read |
| 2 | *Pick on chart* for a patient without a chart | Plain dentition (adult/child by §10 rule 2); no chart is created |
| 3 | Tooth status `implant` without a recorded implant procedure | Drawn as an implant (status decides) |
| 4 | Retained root with crown work recorded on the same tooth | Both drawn, so the inconsistency is visible |
| 5 | Unknown `chart_style` value | Basic style |

### Clinical Findings (*v1.10*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Catalogue entry edited or deactivated after use | Recorded findings keep their code and names (snapshot) |
| 2 | Chronic condition already on the patient | Not added again (case-insensitive match on either name or the combined form) |
| 3 | Chronic-condition finding removed | The patient's list is unchanged; removing it there is a patient edit |
| 4 | Seeded code reused by a clinic entry | Refused (code unique per organisation and code system) |
| 5 | *Add to chart* with teeth missing from the chart | Nothing recorded; the missing teeth are named |
| 6 | Assistant opens a completed or cancelled encounter | Not found (outside their reach) |
| 7 | Assistant adds a diagnosis or chronic condition | Refused (needs Encounters Update) |

### Periodontal Charting (*v1.12*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Patient without a dental chart | All 32 permanent teeth present; nothing skipped; no chart created |
| 2 | Missing tooth on the chart that is actually present | User un-skips it |
| 3 | Furcation on a tooth or entrance without one | Refused |
| 4 | Value out of range (depth 0–15, margin −5…+10, grades 0–3) | Refused; shown on the site |
| 5 | Partly measured exam completed | Allowed; the summary counts measured sites only |
| 6 | Delete a completed or reopened exam | Refused |
| 7 | Encounter link to another patient's or a cancelled encounter | Refused |
| 8 | Compare with an exam that skipped a tooth | No change shown for that tooth |

### Front-Desk Intake (*v1.15*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Second save for the same appointment or encounter | Replaces the values; audited with before and after |
| 2 | Value out of range, or diastolic not lower than systolic | Whole save refused; the field and its range are named |
| 3 | No value and no note | Refused |
| 4 | Appointment cancelled or no-show after an intake was recorded | Intake kept; not shown on any other appointment or encounter |
| 5 | Appointment rescheduled | The intake stays with the original appointment |
| 6 | Encounter cancelled and started again from the same appointment | The new encounter shows the appointment's intake |
| 7 | Encounter started without an appointment | Intake recorded in the encounter |
| 8 | Correction from the appointment while the encounter is in progress | Allowed; the encounter shows the new values |
| 9 | Intake on a completed or cancelled encounter, or a completed appointment | Read-only |
| 10 | Weight or height missing | Body-mass index shown as not enough data |
| 11 | Appointment reader with neither *Record intake* nor Encounters Read | Sees the appointment without the intake |
| 12 | Follow-up nobody booked for over 12 months | Left out by default; listed with *Older* |
| 13 | Follow-up requested without a date | Listed last, as no date |
| 14 | Follow-up date already passed when booking from the list | The booking opens on today |

### Patient Hub (*v1.16*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Link to a tab the user may not read | Opens *Overview*; no error |
| 2 | Old `#section` link (e.g. `#perio`) | Opens the matching tab |
| 3 | Patient with hundreds of timeline items | Paged; header and Overview unaffected |
| 4 | Tooth with deciduous and permanent records | Both in the tooth history, labelled |
| 5 | Cancelled procedure / plan, archived document in tooth history | Shown with that state, not hidden |
| 6 | Inactive or deceased patient | Status in the header; actions the API refuses are not offered |

### Appointment Cycle (*v1.16*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Patient checked in for two appointments on one day | Two board cards; each encounter links its own appointment |
| 2 | Encounter cancelled after its appointment was completed (reopened visit) | Appointment stays Completed; the cancellation is audited |
| 3 | Walk-in visit outside working hours or overlapping | Appointment created; overlap returned as a warning |
| 4 | Rebooking a past no-show whose provider left the branch | Booking dialog opens without a provider |
| 5 | Today board on a holiday | *Closed* shown with any appointments that exist |
| 6 | *Complete* on an appointment whose encounter is open | Refused (409) with the encounter's id |

### Dental Chart Depth (*v1.16*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | ICDAS or depth on a surface outside the condition's surfaces or the tooth's anatomy | Refused |
| 2 | Material not allowed for the kind | Refused with the allowed list |
| 3 | Removable denture `covered_teeth` across both arches | Refused |
| 4 | Peri-implant condition on a natural tooth | Refused |
| 5 | Mobility on a missing tooth | Refused; mobility 3 on an implant is a warning |
| 6 | Preset touching teeth with work or conditions | Listed for confirmation first; nothing deleted |
| 7 | Suggestion whose catalogue entry is inactive | Not offered |
| 8 | Wisdom teeth hidden while a wisdom tooth has a record | That tooth is shown |
| 9 | `missing_detail` on a tooth that is not missing | Refused; cleared when the status changes |

### Periodontal Depth (*v1.16*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Index set started halfway through an exam | Earlier teeth have no value; summaries count assessed sites only |
| 2 | Plaque never assessed | Plaque % *not recorded*, not 0 |
| 3 | Copy a layer that already has values on the draft | Refused for that layer |
| 4 | Custom probing order missing or repeating a segment | Refused |
| 5 | Staging input missing (age, bone loss, measured teeth) | That value not suggested; the input is named |
| 6 | Recall with unknown risk factors | Suggested from measurements only, with a note |
| 7 | Dictated value out of range | Refused; cursor stays |
| 8 | Voice dictation while the organisation setting is off | Not offered |
| 9 | Calibration exams by the same examiner | Refused |
| 10 | Calibration exams more than 7 days apart | Allowed with a warning |
| 11 | Microbiology count outside 0 and 1–9 | Refused |

### Clinical Data Exchange (*v1.16*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Doctor asks for an identified export | Refused; anonymised only, own patients |
| 2 | Cohort export by a doctor-scoped role | Refused (Owner/Admin) |
| 3 | FHIR file whose patient identifiers do not match | Warning; the user must confirm before applying |
| 4 | FHIR items with unknown codes | Listed as not imported, with the reason |
| 5 | Name present in only one script in a report | The other script's field is left out |
| 6 | Applying an import twice | Refused (already applied) |

### Clinic Workspace (*v1.16*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Visit on the last day of the follow-up window | Follow-up (inclusive); the next day is a new consultation |
| 2 | Window setting changed after visits started | Started visits keep their fixed category |
| 3 | Consultation encounter cancelled | Does not anchor a window and is not counted |
| 4 | Same patient with another provider inside the window | New consultation for that provider |
| 5 | Case closed, then cleared on the same encounter | The window is open again |
| 6 | Coverage changed while a visit is open | Recorded as a new current coverage; billing (§12) decides which applies |
| 7 | Insurance company deactivated | Not offered for new coverages; existing ones keep it |
| 8 | Photo or logo not JPEG/PNG or over 2 MB | Refused; the previous image stays |
| 9 | Duplicate employee number in the organisation | Refused |
| 10 | Default room of another branch | Refused |
| 11 | Waiting list refresh fails | The last list stays, marked with its time and an error |
| 12 | *v1.50*: Second procedure-free follow-up in the window, `free_follow_ups` = 1 (a new clinic's value) | New consultation (its fee, §12 rule 14), and a new window once completed (§9 rule 23); a clinic created before v1.50 has no limit until the Owner chooses |
| 13 | *v1.50*: Treatment sessions in the window (a completed procedure) | Not counted against the allowance; they stay follow-ups |
| 14 | *v1.50*: `free_follow_ups` lowered after visits started | Started visits keep their fixed category |
| 15 | *v1.50*: Two follow-ups open at once | Only completed ones count |

### Treatment Plan

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Price change after plan accepted | Accepted plan prices are locked; new plan for new prices |
| 2 | Patient wants to modify accepted plan | Create amended version, link to original |
| 3 | Procedure completed outside of plan | Allow standalone procedures |
| 4 | Plan partially completed, patient stops | Plan stays "In Progress"; can be cancelled |

### Billing

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Overpayment | System should not allow payment > balance |
| 2 | Refund exceeds paid amount | Block |
| 3 | Invoice with zero total | Allowed (free consultation / follow-up) |
| 4 | Discount > item price | Block (discount cannot exceed item total) |
| 5 | Invoice issued, then procedure cancelled | *v1.63.8*: refused (`procedure.billed_locked`) until a credit note covers the line - request a return (§12 rule 44); on a draft the line goes at the next refresh |
| 6 | Multiple invoices for same treatment plan | Allowed (e.g., per-phase invoicing) |
| 7 | *v1.17*: Same encounter invoiced twice (concurrent) | One invoice; the second request gets the existing one |
| 8 | *v1.17*: Expired insurance card on the visit day | Billed as cash with a warning |
| 9 | *v1.17*: Patient without nationality, citizen exemption on | VAT charged; the draft warns |
| 10 | *v1.17*: Insurer allocation above the invoice's insurer balance | Refused |
| 11 | *v1.17*: Cancel an invoice with payments | Refused; refund first |
| 12 | *v1.17*: Planned item invoiced through the plan, then performed in a visit | Not charged again on the visit invoice |
| 13 | *v1.17*: Fees changed after a draft was prepared | The draft keeps its prices until it is refreshed; issued invoices never change |
| 14 | *v1.17 (2026-10-08)*: Free follow-up, or a visit whose only work is already billed on a plan invoice | No draft; the visit is *no charge* (`free_follow_up` / `covered_by_plan`) — a later fee change never alters it |
| 15 | *v1.17 (2026-10-08)*: A reopened visit's only procedure is cancelled and the visit completed again | Its draft (visit lines only) is cancelled as `invoice.nothing_to_bill`; a draft with hand-added lines is kept |
| 16 | *v1.17 (2026-10-08)*: A no-charge visit is charged anyway, then that invoice is cancelled | The visit is *no charge* again with its stored reason |
| 17 | *v1.48*: Payment recorded today with a back-dated payment date | In today's collections of its recorder, marked *back-dated*; the cash summary still places it on its payment date |
| 18 | *v1.48*: Payment recorded at 23:59 / 00:01 local time | Belongs to that local day of the organisation's time zone |
| 19 | *v1.48*: Refund of a payment another user took | In the refunder's collections; the original payment stays in its recorder's |
| 20 | *v1.48*: Receptionist (Payments Read (a)) asks for a colleague's payments or collections | `GET /payments?received_by=` → empty list; `GET /billing/collections?received_by=` → 403 |
| 21 | *v1.48*: Receptionist opens a patient's Billing tab or an invoice | Every payment of it, whoever took it, with receipts |
| 22 | *v1.48*: Receptionist working in two branches | Collections of the active branch; another branch's after switching; a branch outside her set → 404 |
| 23 | *v1.48*: Receptionist asks for provider income, receivables or the insurer-payment list | Refused (403) |
| 24 | *v1.50*: Service added after the visit's bill was paid | A supplementary draft for that service only; the paid invoice is unchanged (§12 rule 39) |
| 25 | *v1.50*: *Send cash bill* for an insured patient | Billed as cash — no insurer share, copay or file discount (§12 rule 16) |
| 26 | *v1.50*: Card expires between opening the page and *Send insurance bill* | Billed as cash with the expired-card warning (§12 rule 16) |
| 27 | *v1.50*: Two sends of the same visit at once | One draft (patient billing lock, one draft per encounter) |
| 28 | *v1.50*: *Send* on a visit with nothing billable | 409 with the reason (free follow-up, covered by plan, paid at check-in, no fee); nothing stored |
| 29 | *v1.50*: Cancel a visit whose invoice is issued | Refused (`encounter.has_issued_invoice`) until that invoice is cancelled or fully credited; a draft is cancelled with the visit |
| 30 | *v1.50*: *Send* after the consultation was paid at check-in | Procedures only; the consultation stays on the check-in invoice (§12 rule 29) |
| 31 | *v1.50*: Desk switches cash ↔ insurance on the draft | Re-snapshotted and re-priced, audited; an issued invoice is never switched |
| 32 | *v1.63.8*: Edit the service, its name, the tooth, quantity, price, discount, or the plan or additional-cost link of a procedure on an issued invoice | 409 `procedure.billed_locked` naming the invoice; notes, material and shade still save (§12 rule 44) |
| 33 | *v1.63.8*: Cancel (remove) a procedure on an issued invoice - paid or not | Refused the same way; the way out is a return request (§12 rule 44); an unbilled or draft-only procedure is cancelled as before |
| 34 | *v1.63.8*: Reception or the doctor requests a return; an Invoices Update holder approves it in full | One transaction: the credit note (rule 20) and the procedure `cancelled` through the normal save path; the chart and plan-item reactions run right after the commit; the corrected work is a new procedure on a supplementary draft |
| 35 | *v1.63.8*: Approval for a part of the line (a price correction) | A part note tied to the line; the procedure stays billed and locked; never above the line's remainder or the invoice's share; further parts allowed until the line is fully credited, then it unlocks |
| 36 | *v1.63.8*: Approving a return when the e-invoicing certificate is not valid and the emergency switch is off | 409 with the certificate message; the request stays `requested`, nothing is written |
| 37 | *v1.63.8*: Two requests for one procedure, or a request for a line whose remainder is zero | 409; one open request per procedure |
| 38 | *v1.63.8*: A request is open and an Invoices Update holder credits the line directly | The request closes as approved by that credit note when it leaves the remainder at zero; no second note |
| 39 | *v1.63.8*: A part note on a line, then the whole-line note | The whole-line note credits only the remainder; part + whole never exceed the line |
| 40 | *v1.63.8*: *Credit and reissue* on an invoice, then editing or cancelling its old procedures | Allowed - the invoice is fully credited, so its procedures are no longer billed (rule 44) |
| 41 | *v1.63.8*: A procedure under a fixed-price plan | Not locked - its money is on the `plan_agreement` line (§11 rules 20-22) |
| 42 | *v1.63.8*: An edit of a procedure races the issue of its invoice | Both take the invoice lock: the edit lands before the issue, or finds the invoice issued and is refused |
| 43 | *v1.63.8*: The corrected work after a whole-line return, on a closed visit | The visit is reopened as usual, the new procedure is entered and billed by a supplementary draft |
| 44 | *v1.63.8*: Revive a cancelled procedure that has a line on an issued invoice (credited by a return, or never credited) | 409 `procedure.credited_no_revive` / `procedure.billed_locked`; the corrected work is entered as a new procedure |
| 45 | *v1.63.8*: Unlink a billed procedure from its plan item, or complete a plan item by linking a billed procedure | Refused: the plan link is a locked field, and the plan's own writer runs the same guard |
| 46 | *v1.63.8*: A return is requested while the approvers work in another branch | The bell goes to the approvers of the invoice's branch and those with access to every branch only |
| 47 | *v1.63.11*: A patient was seen by two doctors and paid at both | Two numbered tables, each with its own paid, billed, credited and owing; one grand total (§12 rule 45) |
| 48 | *v1.63.11*: A doctor opens the statement of a patient other doctors also saw | Only their own table(s), with the share billed and the balance; no payment rows, no paid, no credit notes, no other doctor's name |
| 49 | *v1.63.11*: An invoice with no visit (a plan invoice, a hand-made one) | Listed under its doctor by its issue time (a plan invoice) or under *Not linked to a doctor*; it shows its own number, not a visit |
| 50 | *v1.63.11*: A payment was partly refunded, or a credit note was issued | The invoice's own figures: paid is net of the refund, credited shows the note beneath the row; nothing is recomputed |
| 51 | *v1.63.11*: A return is requested on a service of a listed invoice | *Return requested* beside the service until decided; no amount, no reason, no requester; once approved it is the credit note (§12 rule 44) |
| 52 | *v1.63.11*: A patient with no issued invoice | An empty statement saying nothing has been billed; a draft or cancelled invoice is never listed |
| 53 | *v1.63.11*: More than 500 issued invoices | The latest 500, `truncated`; the print asks for a period |
| 54 | *v1.63.11*: The statement is printed from a visit | The same statement as from the Billing tab, with that visit's row marked; a cancelled visit has no button |
| 55 | *v1.63.11*: A reader limited to one branch opens the statement of a patient seen in two | Every branch's tables, as the patient file shows them; the visit links work (reads are clinic-wide), writes in the other branch still answer 404 |
| 56 | *v1.63.11*: A paid invoice was credited afterwards | A *Credit due* amount, positive, beside an *Owing* of 0; the table and grand total list *Owing* and *Credit due* separately and never net them |
| 57 | *v1.63.11*: The statement is truncated | The totals say, beside them, that they cover only the latest 500 invoices |
| 58 | *v1.63.12*: The desk takes a payment | One click on *Print ticket* in the success step prints the 80 mm *Payment receipt* (always with *This is not a tax invoice*, Arabic and English): letterhead with licence and VAT number, ticket number and room, doctor, patient, time of collection, invoice number, method and amount, discounts and insurer share, paid so far and remaining (§12 rule 46) |
| 59 | *v1.63.12*: The ticket of a payment is printed again a month later | The same figures as the first print, marked *Copy*; later payments and credit notes do not change it |
| 60 | *v1.63.12*: A payment of an invoice with a file discount and an insurer share | The invoice discount, the company discount with its percentage and name, the insurer's share and the patient's share each on their own line; a zero line is left out |
| 61 | *v1.63.12*: An invoice with no e-invoice QR (or no appointment, doctor licence or clinic licence) | No QR is printed and none invented; the missing lines are left out, never printed empty |
| 62 | *v1.63.12*: A receptionist limited to her own collections asks for another cashier's ticket | 404 (rule 37); a doctor or assistant has no ticket at all |
| 63 | *v1.63.12*: A refund is recorded | The same ticket headed *Refund* with the amount as money returned |
| 64 | *v1.63.13*: The accountant counts a cashier's drawer for the first time, on a clinic that has collected cash for months | A **baseline**: the counted amount, the hand-over and the float are recorded and the chain starts; no expected amount and no difference, shown as *Baseline*, never open; it is not compared with every cash payment ever collected (§12 rule 47) |
| 65 | *v1.63.13*: The cashier took card and transfer payments too | They are shown for information and never enter the expected cash |
| 66 | *v1.63.13*: A payment is recorded while the count is saved | It falls in this period or the next, never both and never neither (one lock per organisation, cashier and branch) |
| 67 | *v1.63.13*: A cash payment is back-dated | It counts in the period it was recorded in (`created_at`), as in *My collections* |
| 68 | *v1.63.13*: A cashier refunded cash from another person's payment | The refund lowers the refunder's custody; the original payment stays with its collector; the expected cash may read negative |
| 69 | *v1.63.13*: The count differs from the expected cash | A shortage or surplus is open until a reviewer other than the cashier and the counter records *explained* or *accepted* with a note; no money row is created |
| 70 | *v1.63.13*: The cashier reviews their own shortage, or the counter does | 403 `cash_count.reviewer_conflict` - except the Owner, who may review any count (a clinic with an Owner and a receptionist and no Admin can still close a difference) |
| 71 | *v1.63.13*: A balanced count is reviewed | 409; it is final |
| 72 | *v1.63.13*: A count was miscounted | The Owner voids the latest count with a reason and counts again; an older one 409 `cash_count.not_latest`; the voided one stays visible |
| 73 | *v1.63.13*: A reader limited to their own collections opens the counts | Only their own counts and results; another person's position 403, another's count 404 |
| 74 | *v1.63.13*: A voided count is reviewed or voided again | 409 `cash_count.voided` |
| 75 | *v1.63.13*: An insurer payment is recorded by a user whose cash is counted | It never enters the expected cash (the system has no cash method for insurer payments); the count is unchanged |
| 76 | *v1.63.13*: A cash refund is recorded for a payment taken in a period that was already counted | The refund lowers the custody of the period it is recorded in; the counted period is never recalculated |
| 77 | *v1.63.13*: The baseline is voided | The next count is a baseline again; a count after a non-baseline void compares with the count before it |

### Reporting (*v1.20*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Day or period with no activity | Every count and amount is 0; a rate with nothing settled (or a ratio with no net billed) is *—* |
| 2 | Appointment rescheduled (cancel + linked new booking) | The old one counts only as *rescheduled*; the new one counts on its own day and status |
| 3 | Past appointment never closed (still scheduled / checked in) | Counted as settled and listed as *Not closed* |
| 4 | Invoice issued in one period, cancelled in a later one | Left out of Billed in every period (reports show records as they stand now) |
| 5 | Credit note or refund in a later period than its invoice or payment | Reduces Net billed / Collected in its own period |
| 6 | Insurer payment not fully allocated | Its whole amount is Collected on its payment date (*Insurance companies* row); no provider gets any of it |
| 7 | Plan invoice (no encounter) | Attributed to the plan's provider, in the reports and in provider income |
| 8 | Patient owing on one invoice with a credit due on another | Listed with the debt; the credit due is shown apart, never netted |
| 9 | Patient whose only balance is the insurer's | Not listed as owing; counted in *Insurers owe* |
| 10 | Patient seen at two branches in the period | Once organisation-wide; once per branch with a branch filter; *new* decided across the organisation |
| 11 | Invoice issued at 00:30 local time | Belongs to that local day (organisation time zone), whatever the server's zone |
| 12 | Range over 366 days, `from` after `to`, day grouping over 92 days | Refused (422) naming the field |
| 13 | Doctor asks for another provider, the outstanding report or acquisition | Refused (403) |
| 14 | Accountant asks for appointment, no-show or patient reports | Refused (403); the dashboard's appointment and patient parts are `null` |
| 15 | User holding Reports Read (b) and (c) | Treated as (c) |
| 16 | Cache unavailable | Figures computed directly; the request succeeds |
| 17 | Text cell starting with `=`, `+`, `-` or `@` in a CSV | Prefixed with `'` so it cannot run as a formula |
| 18 | Period before reminders existed (before v1.18) | Reminder figures *—* |

### Communication

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Patient opted out of WhatsApp | Skip WhatsApp, fall back to SMS or skip |
| 2 | Invalid phone number | Mark message as failed, log error |
| 3 | WhatsApp API rate limit | Queue with exponential backoff |
| 4 | Duplicate reminder (edge in scheduler) | Deduplicate by (patient_id + template_type + date) — *v1.18*: the trigger stands for the template type (the 24-hour and 2-hour reminders are two triggers), confirmations by appointment (§13 rule 16) |
| 5 | *v1.18*: Appointment cancelled, no-show or checked in before its reminder | No reminder (the trigger re-checks the status when it is due) |
| 6 | *v1.18*: Appointment rescheduled (cancel + rebooked appointment) | The old one gets no more reminders; the new one is confirmed and reminded |
| 7 | *v1.18*: Patient's consent changed after a message was queued | The consent at sending time applies |
| 8 | *v1.18*: Template edited after a message was queued | The message keeps the text it was rendered with |
| 9 | *v1.18*: No active default template in the patient's language | The other language's default is used; with neither, *skipped — no template* |
| 10 | *v1.18*: Automatic message due outside the send window | Waits for the window; dropped if its sending period ends first |
| 11 | *v1.18*: Trigger switched on | Only messages due from that moment are created (no flood of past events) |
| 12 | *v1.18*: Delivery report older than the message's status (read before delivered) | The status never goes backwards |

### Segmentation (*v1.19*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Patient matches every condition but is inactive or deceased | Never in a segment, an export or a campaign |
| 2 | Patient without a date of birth / city | Matches no age, birth-month or `eq` / `in` city condition; matches `not_contains` |
| 3 | Patient without marketing consent in a campaign's segment | Excluded (`no_marketing_consent`); no message, nothing in their history |
| 4 | Marketing consent withdrawn after the campaign started | Excluded at release; a queued message is skipped at sending (`marketing_opted_out`) |
| 5 | Patient in two campaigns on the same day | Only the first reaches them; the second excludes them (`already_contacted_today`) |
| 6 | Two schedulers release the same recipient | One message (unique recipient per campaign and daily marketing key) |
| 7 | Campaign due outside the marketing window | Waits for the window; a campaign still sending at the window's end continues at the next opening |
| 8 | Segment or template edited / deleted after the campaign was created | The campaign sends its copied filters and text |
| 9 | Campaign cancelled while sending | Nothing more is released; queued messages are skipped (`campaign_cancelled`); sent ones stay sent |
| 10 | Audience grows beyond 10 000 eligible by the start | Campaign cancelled (`audience_too_large`), creator notified |
| 11 | Export cell beginning with `=`, `+`, `-`, `@` | Written with a leading `'` so the spreadsheet does not run it |
| 12 | WhatsApp reply "STOP" / "إيقاف" from a number shared by two patients | Both lose marketing consent (`patient_reply`); a reply like "cancel" changes nothing |
| 13 | One-patient send with a marketing template | Refused (`message.marketing_campaign_only`) |
| 14 | *Resend* of a failed or skipped campaign message | Refused (`message.campaign_not_resendable`) — a new campaign is sent instead |

### Pilot Readiness (*v1.21*)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Two tabs refresh the session at the same moment | Both continue; the second gets a new access token from the 20-second grace (§6 rule 15) |
| 2 | A rotated refresh token is presented again after the grace | Refused (`session_reused`); every session of the user revoked |
| 3 | A user is deactivated while signed in on two computers | Both sessions end; the next request of each is refused (`session_revoked`) |
| 4 | The whole clinic signs in from one internet address | Allowed: only failed sign-ins count towards the address limit (20 / 15 min); rule 8's per-account lockout stops one person's wrong passwords |
| 5 | A client sends a forged `X-Forwarded-For` straight to the API | Ignored; only the configured proxy's header is trusted |
| 6 | The browser blocks cookies | Sign-in works until the page is reloaded; a notice says the session will not survive a reload |
| 7 | Redis is unavailable | No session is issued or refreshed; sign-in and reset limits refuse; readiness answers 503; the application shows *Service restarting* |
| 8 | File storage is unavailable | Uploads and downloads fail with a bilingual message; everything else works; readiness answers 503 naming storage |
| 9 | Backup storage full or unreachable | The backup fails, the heartbeat is missed (alert), nothing is deleted |
| 10 | A release whose migration removes a column is rolled back | Prevented: the pipeline refuses a destructive migration without a `rollback-safe` note (§3 O9) |
| 11 | Import file saved in a non-UTF-8 encoding | Refused before upload: "Save the file as UTF-8 CSV or Excel" |
| 12 | Import row with only an Arabic name | Refused (English first and last name required) |
| 13 | Import row without a date of birth or gender | Imported as *incomplete* (§7 rule 19); an invalid value refuses the row |
| 14 | Import cell beginning with `=`, `+`, `-`, `@` | Stored as text; written with a leading `'` in the refused-rows file |
| 15 | Two imports applied at once in one organisation | Patient numbers stay unique (consecutive within each chunk, none lost to a failed chunk); duplicates between the files are caught at apply |
| 16 | Undo after some imported patients were booked or edited | Those patients are kept and listed (*changed since import*); the others are removed |
| 17 | Undo after 30 days, or a second undo | Not offered / refused (`patient_import.undo_not_allowed`) |
| 18 | Imported patients in reports | Not new registrations (counted as *imported*); their first visit counts as *returning* |
| 19 | Demo, seed or performance-data command on a production deployment | Refused; nothing written |
| 20 | Help opened on a screen without its own topic | The role's task list opens |

### Prescriptions (*v1.51*, §28)

| # | Edge Case | Business Rule |
|---|-----------|---------------|
| 1 | Two tabs issue the same draft | Compare-and-set: one issues and takes one number; the other gets 409 `stale_update` |
| 2 | The visit is cancelled with a draft and an issued prescription | The draft is discarded; the issued one stays, marked "visit cancelled" |
| 3 | A linked diagnosis is removed | Dropped from a draft; an issued prescription keeps the copied code and names |
| 4 | A catalogue entry is edited or deactivated | Issued items unchanged; a draft with a deactivated entry cannot be issued |
| 5 | The patient is inactive or deceased | Creating and issuing refused; earlier prescriptions stay readable and printable |
| 6 | The child's weight is older than 30 days or missing *(1b, built)* | Caution (`weight_missing` / `weight_stale`) with *Record weight*; issuing stays possible; nothing is copied as the prescription's weight |
| 7 | Insurance route with an expired card or no diagnosis | Caution; cash suggested |
| 8 | An Admin reopens the visit the next day | RX2 applies again while it is In-progress |
| 9 | The provider has no licence number | Drafts allowed; issue 403 `prescription.license_required` |
| 10 | A support session | Reads only; create, issue, cancel, correct, discard and send refused |
| 11 | Module not entitled (plan or global flag off) | Reads answer; writes 403 `errors.module_not_entitled` |
| 12 | Member outside the visit's branch | 404 for every write (§6 rule 35) |
| 13 | Receptionist opens yesterday's or a draft prescription *(1b, built)* | 404 (a cancelled one and another branch's too) |
| 14 | A typed (free-text) drug | Allowed with info "not checked"; refused when its name matches a controlled entry |
| 15 | Year change between draft and issue | The number takes the year of `issued_at` |
| 16 | A set or an earlier prescription names an entry deactivated, made controlled or gone since *(1b)* | That line is skipped and named in the answer's `skipped`; the other lines make the draft |
| 17 | *Repeat* of another patient's prescription *(1b)* | 422 `prescription.repeat_other_patient`; a draft or an unknown id 404 |
| 18 | The clinic has no `prescription` template on the chosen channel *(1b)* | Send 409 `prescription.no_template`; the preview says `template_missing` and the dialog offers another channel |
| 19 | A pregnancy recorded more than 42 weeks ago *(1b)* | Ignored by the checks; info `pregnancy_confirm` asks to confirm it |

---

## 22. Acceptance Criteria (MVP)

### Critical Path Test Scenario

The following end-to-end workflow must work without errors:

```
1. Admin creates Organization + Branch + Rooms + Working Hours
2. Admin creates Users (Doctor, Receptionist)
3. Admin sets up Service Catalog (dental services)
4. Receptionist registers a new Patient
5. Receptionist books an Appointment for the Patient
6. System sends WhatsApp confirmation (or logs it)
7. System sends WhatsApp reminder 24h before
8. Patient arrives -> Receptionist checks them in
9. Doctor opens the encounter (*Open visit*)
10. Doctor records chief complaint, examination notes
11. Doctor adds a diagnosis (the *Diagnosis* section)
12. Doctor views/updates dental chart
13. Doctor creates/updates treatment plan
14. Doctor performs procedures (linked to the treatment plan and to a diagnosis)
15. Doctor attaches X-ray document
16. Doctor closes the encounter (*Close visit*)
17. Doctor sets follow-up appointment
18. Receptionist creates invoice from encounter/treatment plan
19. Patient makes partial payment
20. System shows outstanding balance on patient profile
21. System sends payment reminder
22. Owner views daily dashboard with accurate metrics
23. Admin views audit log showing all actions
```

*v1.47* — step 0 note (§5 SR1–SR9): a clinic made by `bootstrap` (or the console, or sign-up) starts **not ready** — its
default consultation fees are not set and its billing settings unconfirmed, so a check-in while the clinic collects first
(step 8) and an issue (step 18) would be refused with `setup_required`. Before step 8 the Owner sees the *Finish setup* bar,
chooses the fees (0 = free) and saves *Billing settings* once; the 23 steps then run as before.

*v1.51* — between steps 11 and 16 (§28): the doctor (a provider with a licence number) issues and prints a prescription
from the visit's *Prescription* section — a high safety warning is acknowledged with one *Issue anyway* — and the issued
prescription is listed on the visit summary and the patient timeline. The step numbers stay as they are.

### Module-Level Acceptance Criteria

| Module             | Criteria                                              |
| ------------------ | ----------------------------------------------------- |
| Organization       | Can create org + branch + rooms + hours + holidays     |
| Users & Auth       | Can login, logout, RBAC enforced, password reset       |
| Patients           | CRUD, search, timeline view, duplicate detection       |
| Appointments       | Book, confirm, check-in, complete, cancel, no-show, calendar views |
| Encounters         | Create (*Open visit*), add notes/diagnoses/procedures linked to a diagnosis, close (*Close visit*) |
| Dental             | View/update dental chart, tooth conditions, procedures |
| Treatment Plans    | Create phases, plan procedures, track completion       |
| Billing            | Create invoices, record payments, track balances (*v1.50*: a doctor sends a cash or insurance bill from an open visit and the desk collects it before *Close visit*; work added after payment is billed on a supplementary invoice; with `free_follow_ups` = 1 the second procedure-free review in the window is charged as a consultation; *Collected by* names reach Payments Read holders only) |
| Communication      | Send messages, automated reminders (at least queued)   |
| Segmentation       | Filter patients, save segments, export (*v1.19*: and send a campaign only to patients with marketing consent) |
| Reports            | Daily dashboard, revenue/appointment/patient reports   |
| Documents          | Upload, view, download, categorize                     |
| Audit              | All write operations logged, viewable by admin         |
| Prescriptions      | *v1.51*: draft, issue (numbered, safety warnings acknowledged), print A5 bilingual with a QR, cancel and correct; drug catalogue upkeep; *(1b)* a set printed in 3 clicks, a child dosed from the intake weight, a repeat from the hub, the Receptionist prints and sends today's prescription from the Today board in 2 clicks |

### Pilot Acceptance (*v1.21*)

Before a real clinic uses a production deployment, and as the exit of the pilot:

| Area | Criteria |
|---|---|
| Critical path | The 23 steps above pass automatically on every change against the built images (English), with an Arabic pass finding no untranslated text on the main screens (§3 O10) |
| Front desk and accounts | *v1.42*: browser journeys against the built images — the consultation paid before the waiting room, a walk-in, letting a patient in without payment, the waiting-room table, calling a patient and the hall screen opened by its link (and stopped when it is removed); a wrong second-factor code refused and a recovery code accepted once; one person in two clinics choosing and switching (`e2e/reception.spec.ts`, `e2e/account.spec.ts`) |
| Security | No Critical or High finding open in the security review; session token unreadable by page scripts; revocation immediate; per-address limits, allowed origins, security headers and trusted proxy in force (§6 rules 14–19, §3 O6) |
| Isolation | Two-organisation tests prove no cached answer crosses organisations (§3 O7) |
| Operations | Readiness check, structured redacted logs with references, hourly and daily encrypted backups with a heartbeat, a restore drill done within 4 hours, rollback to the previous release (§3 O1–O9) |
| Performance | §3 O11 budgets met on the pilot-plus dataset |
| Data | The clinic's existing patients imported (§7 rules 15–19) |
| People | Every staff member has a role-specific guide in *Help* and the support contact (§3 O13) |
| Pilot exit | One clinic, five consecutive working days in production, real staff doing every critical-path step, backups verified daily, one restore drill, no Critical or High defect open |

### Reliability Acceptance (*v1.24*, feature 029)

Before a real clinic uses a production deployment (added to the pilot acceptance above):

| Area | Criteria |
|---|---|
| 60-second test | Given any reference taken from a response header or an error message, an operator sees all of that request's lines — across every service, with user, clinic, timings and any error — in under 60 seconds, in 10 out of 10 tries (§3 O3–O4) |
| Alert drill | Each day-one alert (error-rate spike, server-error ratio, sign-in failure burst, logs stopped, an outside service failing, daily volume budget, a process crash) fires within its window plus 2 minutes during a drill and clears when the condition ends |
| Store outage | During a 10-minute outage of the log store, zero lines are lost (all searchable after recovery) and request response times stay within the §3 O11 budgets |
| Safety | The safety suite finds zero secrets and zero patient-identifying values in the lines produced by a full run of the automated test suite and the acceptance walk |
| Production drill | The platform owner runs the on-demand drill from the console's Health page (step-up required); the tagged test error is found by reference within 60 seconds |

---

## 23. Out of Scope (Post-MVP)

### Explicitly Excluded

| Category                | Features                                           |
| ----------------------- | -------------------------------------------------- |
| Hospital Management     | Beds, admission, discharge, OR, ICU, nursing       |
| External Integrations   | Pharmacy, laboratory, radiology, insurance, national health (*v1.16*: recording a patient's file type and insurance coverage, §7 rule 13, is in scope; claims, approvals and connections to insurers stay out) |
| Interface theming       | *v1.16*: dark mode and colour themes (a later feature; no light/dark control until then). *v1.25*: dark mode is in scope (§3 *Theming Amendment*); further colour themes and per-clinic branding stay out |
| Advanced Business       | Full ERP, statutory filing, payroll tax calculation and purchase orders remain deferred. Clinic management accounting is specified for feature 078 below. |
| Advanced Marketing      | Automation engine, funnels, omnichannel, AI marketing, loyalty, referrals (*v1.19*: one-off campaigns to a saved segment on one channel, §14 rules 12–18, are in scope; recurring or triggered campaigns, channel fallback within a campaign, A/B tests, link tracking, e-mail unsubscribe links and SMS stop replies stay out) |
| Advanced Technology     | Patient mobile app, doctor mobile app, AI diagnosis, telemedicine, voice docs, BI (*v1.16*: browser voice dictation of periodontal values, §10 rule P17, is in scope; free-text voice documentation stays out) |
| Complex Inventory       | Full inventory/procurement management              |
| Prescribing beyond the clinic | *v1.51*: prescribing itself is in scope (§28); sending a prescription to a pharmacy, national e-prescription platforms, pharmacy and insurance claims, controlled drugs and licensed drug-interaction databases stay out (phase 2 of feature 053 looks at pharmacy sending) |
| Advanced Periodontics  | *v1.12*: plaque and gingival indices, keratinised gingiva, 2017 AAP/EFP staging and grading, peri-implant indices (periodontal charting itself is in scope, §10). *v1.16*: all of these moved **into** scope (§10 rules P10–P24); still out: periodontal charting of primary teeth |
| Clinical AI & exchange | *v1.16*: sending patient data to third-party AI services, live integrations with other systems, importing vendor-specific PDF charts (file-based FHIR R4 exchange is in scope, §10 X1–X4); rule-based chart suggestions (§10 rule 21) are not AI diagnosis |

**Clinic Accounting & Profitability amendment (078, planned).** One organization has one book and currency. The bilingual workspace recognizes delivered services, reconciles receipts and costs, and publishes versioned monthly management statements. Optional Owner follow-ups allow clinics to continue daily work. The [feature requirements](../specs/078-clinic-accounting-profitability/spec.md), [posting, close and permission rules](../specs/078-clinic-accounting-profitability/contracts/accounting.md) and [acceptance fixtures](../specs/078-clinic-accounting-profitability/quickstart.md) extend §§5, 12, 15, 17, 19, 20 and 22.

### Architecture Must Not Block

Even though these are excluded from MVP, the architecture must support future addition of:

- Multi-branch operations (data is already branch-scoped)
- Additional specialty modules (clinical engine is specialty-agnostic)
- External integrations (Integration Layer is planned)
- Mobile applications (API is already RESTful and mobile-ready)
- Advanced reporting/BI (data model is comprehensive)
- Multi-tenancy / SaaS (organization_id scoping is already in place) — *v1.22*: **now in scope**: platform
  administration, tenant lifecycle and per-tenant channels (§25); plans, entitlements, the specialty registry and growth
  (028), the public site and sign-up (029), subscription billing (030), tenant export / deletion and domains (031) and
  identity memberships (032) follow. Departments, hospital modules and dedicated databases per tenant stay out.

---

### تعديل 065 — سير العمل والمحادثة

- **§5 و§8.** تكون قائمة الانتظار أول محتوى عملي للطبيب الذي يستطيع قراءة المواعيد، وفق نطاق صلاحياته. يجمع زر إعدادات العيادة روابط الإدارة المصرح بها وتفاصيل استكمال الإعداد، مع بقاء عوائق التشغيل ظاهرة.
- **§12.** المتابعة المجانية المستحقة لها سجل زيارة وفاتورة صفرية دون إيصال تحصيل إضافي أو حركة دفع. تنشأ المسودة عند إتمام الزيارة أو إرسال الفاتورة وتصدر بالصلاحية المعتادة. يستخدم السطر الصفري الفاتورة نفسها إن كانت تتضمن خدمات مدفوعة. تظل قواعد الإصدار والضريبة والفوترة الإلكترونية نافذة. لا إعادة فوترة للماضي.
- **§12 قاعدة 44.** تعرض قائمة طلبات المرتجع وعدد المنتظرة للموافق المخوّل بحسب نطاق الفرع. الوصول إلى القائمة متاح عند تأخر الإشعار. يظل اعتماد المرتجع منفصلًا عن رد النقد.
- **§6 و§13.** محادثات نصية فردية بين موظفين نشطين ومصرح لهم داخل العيادة عبر فروعها، مع حالة غير مقروء ورابط من إشعار داخلي. لا حذف تلقائي في الإصدار الأول.
- **§17.** يسجَّل تمكين المحادثة وسحب الإذن والعمليات الحساسة دون نص الرسالة. لا يظهر نصها في معاينة الإشعار.
- **§19.** جداول المحادثات والعضوية والرسائل تحمل معرّف العيادة وتخضع لعزل الصفوف الإجباري. تمنع القيود ازدواج المحادثة الفردية وتكرار الإرسال عند إعادة المحاولة.
- **§20.** صلاحيات المحادثة هي `staff_chat:read` و`staff_chat:send` و`staff_chat:manage`. الإدارة للمالك فقط ولا تمنحه حق قراءة محادثة ليس عضوًا فيها. يمنع سحب الإذن أو تبديل العيادة الوصول إلى محادثات النطاق السابق.

## 24. Phased Execution Plan

### Phase 0 — Product & Domain Design (Current Phase)

| Deliverable                    | Status       |
| ------------------------------ | ------------ |
| MVP Specification (this doc)   | Complete     |
| Domain Model & Entities        | Complete     |
| Entity Relationships           | Complete     |
| Permission Model               | Complete     |
| Workflows & State Machines     | Complete     |
| Business Rules & Edge Cases    | Complete     |
| Acceptance Criteria            | Complete     |
| Database Schema Design (DDL)   | Next Step    |
| API Contract (OpenAPI Spec)    | Next Step    |

---

### Phase 1 — Foundation (Estimated: 2-3 weeks)

**Goal:** Project setup, authentication, organization management.

| Task                                    | Priority |
| --------------------------------------- | -------- |
| Initialize monorepo (server + client)   | P0       |
| PostgreSQL schema + migrations (core)   | P0       |
| Redis connection + configuration        | P0       |
| Express app scaffolding + middleware     | P0       |
| Authentication (JWT + refresh tokens)   | P0       |
| Organization & Branch CRUD              | P0       |
| Users & Roles CRUD                      | P0       |
| Permission middleware (RBAC)            | P0       |
| Audit log middleware                    | P0       |
| Error handling & validation framework   | P0       |
| React app scaffolding                   | P0       |
| Login / Auth pages                      | P0       |
| Admin — Organization settings           | P1       |
| Admin — User management UI              | P1       |
| Admin — Rooms, Working Hours, Holidays  | P1       |

---

### Phase 2 — Patient & Scheduling (Estimated: 2-3 weeks)

**Goal:** Patient management and appointment booking.

| Task                                    | Priority |
| --------------------------------------- | -------- |
| Patient CRUD + Search                   | P0       |
| Patient registration page               | P0       |
| Patient profile page + timeline         | P0       |
| Appointment CRUD                        | P0       |
| Appointment state machine               | P0       |
| Calendar views (daily/weekly)           | P0       |
| Available slots calculation             | P0       |
| Conflict detection (provider + room)    | P0       |
| Check-in flow                           | P0       |
| Waitlist (basic)                        | P1       |
| Duplicate patient detection             | P1       |

---

### Phase 3 — Clinical (Estimated: 3-4 weeks)

**Goal:** Encounter management, dental chart, treatment plans.

| Task                                    | Priority |
| --------------------------------------- | -------- |
| Encounter CRUD                          | P0       |
| Diagnosis management                    | P0       |
| Procedure management                    | P0       |
| Dental Chart backend                    | P0       |
| Dental Chart UI (Odontogram)            | P0       |
| Tooth conditions & procedures           | P0       |
| Treatment Plan CRUD                     | P0       |
| Treatment phases & planned procedures   | P0       |
| Treatment plan state machine            | P0       |
| Link procedures to planned procedures   | P0       |
| Document upload                         | P0       |
| Clinical encounter UI                   | P0       |
| Follow-up scheduling                    | P1       |
| Dental chart Advanced style + *Pick on chart* (*v1.9*, feature 016) | P1 |
| Clinical findings catalogue + finding kinds (*v1.10*, feature 017) | P1 |
| Guided visit — steps, inline chart, summary (*v1.11*, feature 018) | P1 |
| Periodontal charting — exams, graph, compare (*v1.12*, feature 019) | P1 |

---

### Phase 4 — Finance (Estimated: 2 weeks)

**Goal:** Complete billing and payment flow.

| Task                                    | Priority |
| --------------------------------------- | -------- |
| Service catalog CRUD                    | P0       |
| Service categories                      | P0       |
| Invoice generation                      | P0       |
| Invoice items management                | P0       |
| Invoice state machine                   | P0       |
| Payment recording                       | P0       |
| Partial payments                        | P0       |
| Patient balance tracking                | P0       |
| Refund processing                       | P0       |
| Invoice to Treatment Plan linking       | P0       |
| Billing UI pages                        | P0       |
| Patient financial summary               | P1       |

---

### Phase 5 — Communication & Reports (Estimated: 2-3 weeks)

**Goal:** Messaging, notifications, reporting dashboard.

| Task                                    | Priority |
| --------------------------------------- | -------- |
| Message templates CRUD                  | P0       |
| Message sending (manual)               | P0       |
| Patient communication history           | P0       |
| WhatsApp integration (basic)            | P0       |
| Background job processor (Bull)         | P0       |
| Automated appointment reminders         | P0       |
| System notifications                    | P0       |
| Marketing consent management            | P0       |
| Patient segmentation engine             | P1       |
| Daily dashboard                         | P0       |
| Revenue reports                         | P0       |
| Appointment reports                     | P0       |
| Patient reports                         | P1       |

---

### Phase 6 — Polish & Pilot (Estimated: 2 weeks)

**Goal:** End-to-end testing, bug fixes, real-world readiness.

| Task                                    | Priority |
| --------------------------------------- | -------- |
| End-to-end workflow testing             | P0       |
| Performance optimization                | P0       |
| Redis caching implementation            | P0       |
| Security audit (auth, RBAC, injection)  | P0       |
| UI/UX polish                            | P0       |
| Error handling & edge cases             | P0       |
| Data seeding for demo                   | P1       |
| User documentation / guide              | P1       |
| Deployment configuration               | P1       |
| Real clinic pilot test                  | P0       |

> *v1.21*: feature 026 (pilot readiness) delivers every task above except the pilot week itself — §3 *Deployment &
> Operations Amendment*, §6 rules 14–19, §7 rules 15–19 (patient import), §16 rule 16, §22 *Pilot Acceptance*.

---

### Total Estimated Timeline

| Phase   | Description              | Duration   |
| ------- | ------------------------ | ---------- |
| Phase 0 | Product & Domain Design  | 1 week     |
| Phase 1 | Foundation               | 2-3 weeks  |
| Phase 2 | Patient & Scheduling     | 2-3 weeks  |
| Phase 3 | Clinical                 | 3-4 weeks  |
| Phase 4 | Finance                  | 2 weeks    |
| Phase 5 | Communication & Reports  | 2-3 weeks  |
| Phase 6 | Polish & Pilot           | 2 weeks    |
| **Total** |                        | **14-18 weeks** |

> *v1.22*: after the MVP, the SaaS platform continues as phases 7–11 of `phases.md` (features 027–033, from
> `docs/saas-docs/`); §25 and §26 hold their contract.

---

## 25. Platform (SaaS) Administration

> *v1.22 — feature 027 (platform core), part 1.* The operator of the service ("the platform") manages organisations
> ("tenants") from a separate realm and a separate application (the operator console, `admin.<domain>`), without
> database access and without seeing patient data. *v1.23*: plans, limits, entitlements, feature flags, trials,
> support sessions, announcements, passkeys and row-level security are part 2 below (feature 028). *v1.27*:
> subscriptions, platform invoices and revenue are part 3 (feature 032). *v1.30*: tenant export, deletion, data-subject
> requests and domains are part 4 (feature 034).

### Entities

#### PlatformAdmin

| Field | Type | Constraints | Description |
|---|---|---|---|
| id | UUID | PK | |
| name | String | Required, max 120 | |
| email | String | Required, unique among platform administrators (case-insensitive) | May equal a clinic user's e-mail (§6 rule 21) |
| password_hash | String | Optional until an invited administrator sets it | bcrypt, §6 rule 7 strength |
| role | Enum | platform_owner / platform_support / platform_finance / platform_viewer | Fixed roles (rule P5) |
| status | Enum | invited / pending_factor / active / deactivated | `invited` until the password is set (rule P7); `pending_factor` until the second factor is set up |
| totp_secret | Encrypted | Optional until set-up | Envelope-encrypted (rule P24) |
| totp_last_step | BigInt | Optional | Last accepted 30-second step (replay protection) |
| recovery_codes | JSONB | Hashed, single use | Ten per set |
| factor_enrolled_at, last_login_at, created_by | Timestamp, Timestamp, UUID | Optional | |
| theme | Enum | light / dark / system, default system | *v1.25* — the console theme (§3 T3); changed only by the administrator themselves |
| created_at, updated_at | Timestamp | Auto | |

Failed-attempt counters and locks (rule P3), sessions, step-up and idle markers are kept in Redis, not in the table.
Transitions: `invited → pending_factor` (password set) → `active` (factor set up); `active → pending_factor` (factor
reset); `invited | pending_factor | active → deactivated`; `deactivated → pending_factor` (reactivated).

#### PlatformAuditLog *(immutable)*

| Field | Type | Description |
|---|---|---|
| id | UUID | |
| platform_admin_id | UUID (opt.) | Empty only for the bootstrap command and refused sign-ins of unknown e-mails |
| role | Enum | The administrator's role at the time |
| action | String | e.g. `tenant.read`, `tenant.suspend`, `staff.unlock`, `auth.login`, `audit.export` |
| target_type, target_id | String, UUID (opt.) | |
| organization_id | UUID (opt.) | The tenant concerned |
| reason | String (opt.) | Required for lifecycle and support actions |
| outcome | Enum | success / refused / failed |
| changes | JSONB (opt.) | Before / after for changes; never secrets or passwords |
| ip_address, user_agent | String | |
| created_at | Timestamp | |

#### OrganizationStatusChange

`organization_id`, `from_status`, `to_status`, `reason`, `platform_admin_id`, `created_at` — one row per change; the
clinic's status history.

#### TenantChannelSetting

| Field | Type | Description |
|---|---|---|
| organization_id, channel | UUID, Enum whatsapp / sms / email | Unique together |
| provider | String | e.g. `meta`, `http`, `smtp` |
| connection | Enum | embedded_signup / manual |
| status | Enum | not_connected / connected / error / disabled / platform_default |
| sender | String | Display number, SMS sender name or e-mail display name |
| reply_to | String (opt.) | E-mail only |
| whatsapp_business_account_id, whatsapp_phone_number_id | String (opt.) | Phone number id unique across organisations |
| endpoint_token | String (opt.) | Random, unique — the webhook path of a manually connected number (rule P23) |
| credentials | Encrypted JSONB | Envelope-encrypted (rule P24): master-key id, wrapped data key, parameters, ciphertext |
| credentials_hint | String (opt.) | Last four characters, the only part ever shown |
| verified_at, last_error, last_error_at, updated_by | | `updated_by`: the platform administrator (manual) or the clinic user (Embedded Signup) |

#### TenantUsageDaily

`organization_id`, `date`, `users`, `active_users` (signed in within 30 days), `providers`, `branches`, `patients`,
`appointments`, `messages_whatsapp`, `messages_sms`, `messages_email`, `documents`, `storage_bytes`, `computed_at` —
unique per organisation and date.

### Business Rules

**Realm and access**

- **P1** — Platform administrators belong to no organisation and use their own signing secret
  (`PLATFORM_JWT_SECRET`), token audience `platform`, cookie (host-only, `HttpOnly`, `Secure`, `SameSite=Strict`, path
  `/api/v1/platform/auth`, on the console's address) and session store. Access token 10 minutes; refresh 8 hours; a
  refresh after 15 minutes without activity is refused. A clinic token is refused on platform routes and the reverse
  (§6 rule 21).
- **P2** — Sign-in needs the password and then a time-based code from an authenticator app (RFC 6238, 30-second steps,
  ±1 step tolerated) or one recovery code. A code is accepted once only (its step must be later than `totp_last_step`).
  An administrator in `pending_factor` can only set up the factor: scan the secret, confirm with a code, receive ten
  recovery codes shown once.
- **P3** — Password, code and recovery-code failures share one counter: after 5 failures the account is locked 15
  minutes, doubling on each further lock-out; per-address limits as §6 rule 17. Using a recovery code, regenerating the
  set, changing the password or the factor, and a factor reset e-mail the administrator.
- **P4** — Requests must come from an address in `PLATFORM_ALLOWED_IPS` (IPv4 / IPv6 addresses and CIDR ranges, read
  from configuration, validated at start-up; ranges matching everything refused). The console's reverse proxy and the
  API both check it, using only the trusted proxy's address (§3 O-rules, `TRUST_PROXY`); the API is reachable only
  through the proxy. Required in production (the server refuses to start without it). A refused request answers 404
  and is logged. A locked-out team recovers by editing the configuration and restarting (runbook).
- **P5** — Roles are fixed; the platform matrix (below) is replayed by tests. Destructive and security actions need a
  **step-up**: a code (or recovery code) given within the last 5 minutes — suspend, reactivate, cancel, create tenant,
  change tenant profile, change channel credentials, manage administrators, reset a factor, change one's own password,
  factor or recovery codes, export the platform audit log.
- **P6** — The first platform owner is created by `node dist/cli/platform-bootstrap.js --email <e-mail> --name <name>`
  with the password from `PLATFORM_OWNER_PASSWORD_FILE` or typed at the terminal (never an argument); it refuses a weak
  or well-known password (§6 rule 19 list) and refuses when any `platform_owner` exists. The account starts in
  `pending_factor`. A second command resets a factor when only one platform owner exists. Both are recorded in the
  platform audit log.
- **P7** — Platform owners invite administrators (a set-password link, single use, 60 minutes), change roles and
  deactivate them; the last active platform owner cannot be deactivated or demoted; resetting another administrator's
  factor needs a different platform owner than the one being reset.

**Tenant lifecycle**

- **P10** — Status machine: `trialing → active | past_due | suspended | cancelled`; `active ↔ past_due`;
  `active | past_due → suspended`; `suspended → active` (reactivate); `any → cancelled`; `cancelled → active`
  (reactivate, platform owner). In 027 the platform's actions are *suspend*, *reactivate* and *cancel*; `trialing` and
  `past_due` are set by 028 and 030. Each change needs a reason and writes an OrganizationStatusChange and a platform
  audit entry; repeating the current status changes nothing.
- **P11** — What a status allows (checked at sign-in, refresh, every clinic request and every job):

  | Status | Sign-in | Reads and exports | Changes | Messages and jobs | Banner |
  |---|---|---|---|---|---|
  | trialing, active | everyone | ✓ | ✓ | ✓ | — |
  | past_due | everyone | ✓ | ✓ | ✓ | Owners: settle the account |
  | suspended | everyone | ✓ | ✗ (403 `errors.organization_read_only`) | none created or sent; queued ones marked *skipped — clinic suspended*; running campaigns paused; jobs skip the clinic except incoming receipts and opt-outs | everyone: changes and patient reminders paused |
  | cancelled | Owners only (others: `errors.organization_cancelled`) | Owners ✓ | ✗ | as suspended; campaigns cancelled | Owners: account cancelled |

  "Exports" includes export requests that change nothing (e.g. `POST /clinical-exports/cohort`); they are listed
  explicitly. Forgot-password and reset stay available to anyone allowed to sign in. Reads stay audited.
- **P12** — The status is cached for at most 60 seconds and the cache is cleared on every change, so open sessions
  follow a change within 60 seconds; *cancel* also revokes every non-Owner session at once (§6 rule 16 mechanism).
- **P13** — Jobs (automations, campaigns, overdue invoices, waitlist expiry, usage, cleanup) iterate organisations one
  at a time and pass the organisation to every read and write; they skip organisations whose status forbids them.
- **P14** — A cancelled organisation's slug and Owner e-mail stay reserved; its usage keeps being recorded; the
  cancellation time starts 034's retention clock (part 4, L5). Reactivation restores every staff member's access and
  cancels a scheduled deletion (L7).
- **P15** — **Provisioning.** One routine creates, in one transaction: the organisation (names EN/AR, type, slug,
  country, currency, time zone, locale), its main branch, the system roles, the clinical catalogue, message templates
  and automations, the service catalogue and billing defaults, and the Owner (no password); it then sends the Owner a
  set-password link (§6 rule 10's reset flow, organisation language) — or, *v1.39*, the Owner gets the first-time
  password of rule P61 instead. The seed and start-up provisioning use the same routine. A slug or Owner e-mail already used is refused before anything is created.
  *v1.47*: the request may say the Owner treats patients (`owner.is_provider`, a strict yes / no — the console's *The owner
  also treats patients*, §5 SR8): the Owner is then created with `is_provider = true`. A new clinic's default consultation
  fees start not set and its billing settings unconfirmed (§5 SR2–SR3) — its *Finish setup* list asks for them.

**Isolation**

- **P16** — Every repository function reading or writing clinic data takes the organisation as a required argument
  (an architecture test fails on an optional one); every client-supplied id is resolved together with the caller's
  organisation, in reads and writes (sweeps, expiries, bulk updates); a foreign id answers 404 with nothing revealed.
  Clinic data access is shaped so a request can later run in one transaction carrying its organisation (028
  row-level security); no organisation setting outlives a transaction on a pooled connection.
- **P17** — A two-organisation suite covers every clinic route touched by a feature and every job.

**Operator console**

- **P18** — Screens: *Overview* (clinics by status, created in 7 / 30 days, messages today by channel, queue health,
  errors in the last hour; each tile opens the filtered list), *Clinics* (name EN/AR, slug, type, country, status,
  branches, active users, patients, messages this month, storage, created, last activity; search by name, slug or Owner
  e-mail; filters status / type / country; paging; audited CSV with the §14 formula guard), *Clinic* page (Profile with
  status history, Staff, Branches, Channels, Usage, Audit), *Staff search*, *Health*, *Audit log*, *Administrators*,
  *My account*. Bilingual, right-to-left, built from the shared kit (`packages/ui`).
- **P19** — **No patient data on the platform.** No platform answer contains patient records, clinical text, documents,
  images or message content; staff appear as metadata only (name, e-mail, roles, status, last sign-in, locked). A test
  scans platform answers for patient and clinical fields.

**Per-tenant channels**

- **P20** — WhatsApp is connected through **Meta Embedded Signup** (the platform registered with Meta as a Tech
  Provider): the clinic Owner starts *Connect WhatsApp* in the clinic app (communication settings), completes Meta's
  window, and the server exchanges the one-time code for the clinic's business token, registers the number, subscribes
  the platform's app to the account and stores the account id, phone number id and display number. *Reconnect* is
  offered when the token stops working. Until Meta approves the platform, and for numbers from a business solution
  provider, the operator enters WhatsApp credentials manually in the console. *v1.42*: a manual number needs its Meta
  app's **app secret** (refused without it — its webhooks could not be checked; *Verify* reports a number saved
  without one); the answer to saving it, and a step-up `GET /platform/tenants/:id/channels/whatsapp/webhook`
  (Channels Write), give the operator the number's webhook address and verify token to enter in that Meta app — never
  a list, the clinic's view, the audit or a log.
- **P21** — SMS and e-mail credentials are entered by the operator in the console. The operator can verify any channel
  (a test call), disable it, and switch a clinic to *platform default* (the platform's own identity, App. B). The clinic
  Owner sees each channel's status and sender only; no answer ever contains a secret (a masked hint at most).
- **P22** — Sending uses the organisation's connected channel, or the platform identity only when switched to *platform
  default*; otherwise the message fails with `errors.channel_not_connected`. A token or credential that stops working
  sets the channel to `error` (shown to the Owner with *Reconnect*, and on the health page); nothing falls back.
- **P23** — Incoming WhatsApp calls are verified over the raw body with the secret of the Meta app the number is
  connected through, then each entry is routed by phone number id to its organisation before any message
  is matched; an entry for a number nobody owns is skipped and noted, and the call still answers 200 (*v1.61.3*: the earlier wording said "refused"). *v1.42*: a call on a manual number's own route is routed to that
  organisation only (another organisation's or the platform's number in it is refused as unknown); a wrongly signed
  call on it is recorded with the reason `invalid_signature` in the console's webhook errors.
- **P24** — **Envelope encryption.** Each secret (channel credentials, business tokens, TOTP secrets) gets a random data
  key and authenticated encryption; the data key is wrapped by the master key read from `PLATFORM_MASTER_KEY_FILE` (a
  mounted secret file in production); stored with the master-key id; organisation (or administrator), channel and field
  bound as associated data. Rotation: new values use the new key id, a background run re-wraps the rest, the old key
  stays until that run and the backups that need it are done. Production refuses to start when a referenced key id
  cannot be resolved.
- **P25** — Any outbound address that the platform or a clinic can configure must be HTTPS and is refused when it
  resolves to a private, loopback, link-local or metadata address (checked when saved and when connecting); no
  redirects; short time-outs; a response size cap. The message send queue shares its rate fairly between organisations.

**Usage, health, support, audit**

- **P26** — A daily run writes one TenantUsageDaily row per organisation and date (idempotent; a missed day is filled
  on the next run).
- **P27** — *Health*: readiness of API, database, Redis and storage (§3), each queue's waiting / active / delayed /
  failed counts, recent webhook errors, failed messages per clinic; platform owners and support retry a queue's failed
  jobs. "Errors in the last hour" (overview, P18) is the number of 5xx answers of the API in the last 60 minutes,
  counted per minute in Redis by the error handler (no request data kept). *(v1.24)* The platform owner only — with
  step-up — may run an on-demand logging drill (`health:drill`) that writes one harmless, tagged test error and
  returns its reference, proving within the console that a line reaches the (optional) log store within 60 seconds.
- **P28** — Support finds staff by e-mail across clinics (metadata), sends the reset link (§6 rule 10), unlocks an
  account (clears rule 8's lockout) and revokes every session of a user (§6 rule 16), always with a reason; the platform
  never sets, shows or receives a clinic password. Each action is recorded in both audit logs (§17 rule 8).
- **P29** — Every platform request — reads included, refused ones too — writes one platform audit entry. Entries are
  immutable (a database trigger refuses update and delete).
- **P30** — Platform owners and support search the platform audit log (support: entries about clinics and their own);
  platform owners export it (step-up), and the export is itself recorded.

### Platform Permission Matrix (027)

| Resource × action | owner | support | finance | viewer |
|---|---|---|---|---|
| overview, tenants, staff metadata, usage, health, queues: read | ✅ | ✅ | ✅ | ✅ |
| queues: retry failed | ✅ | ✅ | ❌ | ❌ |
| tenants: create, edit profile | ✅ | ✅ | ❌ | ❌ |
| tenants: suspend, reactivate (from suspended) | ✅ | ✅ | ✅ | ❌ |
| tenants: cancel, reactivate from cancelled | ✅ | ❌ | ❌ | ❌ |
| tenants: change plan label | ✅ | ❌ | ✅ | ❌ |
| tenants: CSV export | ✅ | ✅ | ✅ | ❌ |
| channels: enter / change credentials, switch platform default, disable | ✅ | ❌ | ❌ | ❌ |
| channels: verify | ✅ | ✅ | ❌ | ❌ |
| support tools (reset link, unlock, revoke sessions) | ✅ | ✅ | ❌ | ❌ |
| platform audit log: read | ✅ | ✅ (clinic entries + own) | ❌ | ❌ |
| platform audit log: export | ✅ | ❌ | ❌ | ❌ |
| platform administrators: manage, reset factor | ✅ | ❌ | ❌ | ❌ |
| own account (password, factor, recovery codes) | ✅ | ✅ | ✅ | ✅ |

### API Endpoints

```
# Platform realm — every route: allowed address → platform token (aud=platform) → platform matrix → validator → platform audit
# Sign-in routes: allowed address → per-address limit → validator (no platform token; constitution 1.3.1)
POST   /api/v1/platform/auth/login                     # e-mail + password → challenge: code or factor set-up
POST   /api/v1/platform/auth/factor/setup              # pending_factor only: secret + otpauth URI (QR)
POST   /api/v1/platform/auth/factor/confirm            # first code → status active, ten recovery codes (shown once), session
POST   /api/v1/platform/auth/factor/verify             # code or recovery code → session (cookie + access token)
POST   /api/v1/platform/auth/refresh | /logout         # cookie; same-site check as §6 rule 14 (ADMIN_URL, X-Requested-With: clinic-admin)
POST   /api/v1/platform/auth/accept-invite             # set-password link of rule P7 → factor set-up
# Signed in
GET    /api/v1/platform/auth/me
PUT    /api/v1/platform/auth/me/theme                  # v1.25 — { theme: light | dark | system }, any role, own account only (§3 T3)
POST   /api/v1/platform/auth/step-up                   # fresh code → step-up valid 5 minutes
POST   /api/v1/platform/auth/change-password | /recovery-codes   # step-up

GET    /api/v1/platform/overview
GET    /api/v1/platform/tenants                        # ?q&status&type&country&page&page_size (&format=csv)
POST   /api/v1/platform/tenants                        # provisioning (rule P15), step-up
GET    /api/v1/platform/tenants/:id
# (*v1.63.17* - no `PATCH /platform/tenants/:id` (DOC-02, audit T2-1): the Owner edits the clinic's name (both languages), contact and tax details, licence number, currency, time zone, language and the other organisation settings in the app (Organization Write, `ORGANIZATION_UPDATABLE_FIELDS`); the plan changes only through the console's plan assignment; the organisation's type and country are set when the clinic is provisioned and nothing edits them afterwards, in the app or the console; the console holds no `tenants:update` permission)
GET    /api/v1/platform/tenants/:id/status-history
POST   /api/v1/platform/tenants/:id/suspend | /reactivate | /cancel   # { reason } — step-up
GET    /api/v1/platform/tenants/:id/staff | /branches | /usage?from&to | /audit-logs
GET    /api/v1/platform/tenants/:id/channels
PUT    /api/v1/platform/tenants/:id/channels/:channel  # manual credentials — step-up
POST   /api/v1/platform/tenants/:id/channels/:channel/verify | /disable | /platform-default
GET    /api/v1/platform/staff                          # ?q (3 to 100 characters; *v1.63.17*, DOC-02: the parameter is `q`, not `email`) (v1.31: one row per person with their memberships — §6 rule 28) — `support:act`
POST   /api/v1/platform/staff/:userId/reset-link | /unlock | /revoke-sessions   # { reason } — *v1.63.17* (DOC-02): the path is `/staff/:userId/...` (not under `/tenants/:id`), `support:act`, step-up
POST   /api/v1/platform/identities/:id/factor/reset    # v1.31 — step-up, { reason }: a shared second factor (§6 rule 31), recorded in every clinic of the person
GET    /api/v1/platform/health                         # readiness, queue counts, webhook errors, failed messages per clinic
POST   /api/v1/platform/queues/:name/retry-failed
GET    /api/v1/platform/audit-logs                     # ?admin&organization&action&from&to&page (&format=csv, step-up)
GET    /api/v1/platform/admins ; POST /api/v1/platform/admins ; PATCH /api/v1/platform/admins/:id
POST   /api/v1/platform/admins/:id/reset-factor        # step-up, another platform owner

# Clinic realm (Message Templates Write)
GET    /api/v1/communication/channels                  # status + sender per channel, no secrets
POST   /api/v1/communication/channels/whatsapp/connect # Embedded Signup: { code, waba_id, phone_number_id } → connected
# Clinic realm (any signed-in user, allowed under every status)
GET    /api/v1/auth/status                             # { organization: { id, status, banner } } (§6 rule 20)
# Webhooks (§13 rule 22, rule P23)
POST   /api/v1/webhooks/whatsapp/:endpointToken        # manually connected number with its own Meta app (GET: verification)

# Removed: POST /api/v1/organizations (§5 rule 12)
```

### Commerce, Entitlements, Support and Security (*v1.23*, feature 028)

> *v1.23 — feature 028 (platform commerce and growth), part 2.* Prices are **placeholders** until decision D4.
> Subscriptions, payments and automatic conversion are feature 030.

#### Entities

**Plan** — `id`, `code` (unique, case-insensitive), `name`, `name_ar`, `price_monthly`, `price_yearly` (SAR, 2
decimals), `currency` (SAR), `limits` JSONB `{ users, providers, branches, messages_per_month, storage_bytes }` (each a
non-negative integer or `null` = unlimited), `module_keys` text[] (validated against the registry), `is_public`,
`sort_order`, `status` (*active / retired*), `created_by`, timestamps. Never deleted once assigned; every change is a
platform audit entry with before / after.

**TenantLimitOverride** — `organization_id`, `limit_key` (users / providers / branches / messages_per_month /
storage_bytes), `value` (integer or `null` = unlimited), `reason`, `ends_at` (required), `set_by`, timestamps; one per
organisation and limit.

**FeatureFlag** — `key` (a module key or a sub-feature key), `description`, `description_ar`, `default_enabled`,
`starts_at` (optional — scheduled), `updated_by`, timestamps. **TenantFeatureOverride** — `organization_id`, `key`,
`enabled`, `reason`, `ends_at` (required), `set_by`, timestamps; one per organisation and key.

**SupportSession** — `id`, `organization_id`, `platform_admin_id`, `target_user_id`, `mode` (*read_only / full*),
`ticket_reference`, `reason`, `minutes` (1–60), `status` (*pending / active / ended / declined / expired*),
`requested_at`, `approved_by_user_id`, `approved_at`, `declined_by_user_id`, `declined_at`, `started_at`,
`expires_at`, `ended_at`, `ended_by` (*operator / owner / expiry / setting_off / operator_signed_out / operator_changed
/ target_deactivated*), timestamps.

**PlatformPasskey** — `id`, `platform_admin_id`, `name`, `credential_id` (unique), `public_key`, `sign_count`,
`backup_eligible`, `backup_state`, `transports`, `last_used_at`, timestamps. **PlatformSetting** — key / value
(`passkey_required` boolean, default false).

**Announcement** — `id`, `title`, `title_ar`, `body`, `body_ar`, `severity` (*info / warning / critical*), `audience`
JSONB `{ all: boolean, plan_ids[], specialty_ids[], organization_ids[] }`, `roles` (*everyone / owners_admins*),
`starts_at`, `ends_at`, `dismissible`, `created_by`, `ended_at`, timestamps. **AnnouncementDismissal** —
`announcement_id`, `user_id`, `organization_id`, `created_at`.

#### Module registry (code, mirrored in the clinic app)

| Module key | Resources / sub-features | Kind |
|---|---|---|
| `core.patients` | patients | essential |
| `core.scheduling` | appointments (incl. waitlist, Today) | essential |
| `core.encounters` | encounters, clinical_catalog | essential |
| `core.admin` | organization, branches, users, roles, audit_logs, staff_chat | essential |
| `core.intake` | encounters *record_intake*, visit intake | records |
| `core.followups` | follow_ups | tool |
| `core.documents` | documents | records |
| `core.plans` | treatment_plans | records |
| `core.billing` | services, invoices, payments | records |
| `core.billing.insurance` | insurance_companies, coverage, insurer payments, receivables | records |
| `core.communication.manual` | messages, message_templates | records (history readable) |
| `core.communication.automations.basic` | confirmations, 24 h / 2 h reminders (sub-feature) | tool |
| `core.communication.automations.all` | invoice issued, overdue, follow-up, failed summary (sub-feature) | tool |
| `core.segmentation` | segmentation, campaigns | tool |
| `core.reports` | reports | tool |
| `dental.chart` | dental_chart | records (Dentistry) |
| `dental.perio` | perio_chart (read, write, reopen), microbiology | records (Dentistry) |
| `dental.perio.research` | perio_chart *analyze*, clinical_data *export_cohort*, 3-D view (sub-feature `dental.perio.3d`) | tool (Dentistry) |
| `clinical.exchange` | clinical_data export / export_anonymised / import (the single-patient export of an access request is always allowed) | tool |
| `org.multibranch` | a second active branch | tool |
| `core.prescriptions` | prescriptions (read, write, print), drug_catalog — *v1.51*, §28; on every plan, with a global flag row | records |

#### Business Rules

**Entitlements**

- **P31** — Every permission resource (and every sub-feature without a permission pair) belongs to exactly one module
  of the registry; an architecture test fails on a catalogued resource without a module.
- **P32** — `entitled(m)` = `m` is essential, **or** ( no live override turns it off **and** ( a live override turns
  it on, **or** ( `m` ∈ plan.module_keys **and** (`m` is core **or** `m` belongs to one of the organisation's
  specialties) **and** the global flag of `m`, when one exists, is on (and started) ) ) ). A live per-clinic override
  therefore beats the global flag in both directions (switch a feature off for everyone and on for one clinic, and only
  that clinic sees it). Essential modules cannot be turned off by a plan, an override or a flag (refused). Resolved per
  organisation, cached 60 seconds and cleared on any plan, override, flag, specialty or status change.
- **P33** — Effective permission = role grant ∩ entitled module (§6 rule 23). For a **record-holding** module that is
  not entitled, *read* actions stay (view, print, the patient's export) and every other action answers 403
  `errors.module_not_entitled`; a **tool** module that is not entitled is refused entirely and hidden. Nothing is
  deleted, changed or archived; re-entitling restores editing. Sub-features are guarded by `requireFeature(key)`.

**Plans and limits**

- **P34** — Every organisation has a plan. Platform owners create, edit and retire plans; a plan ever assigned cannot be
  deleted (a plan never assigned may be deleted; a retired plan may be un-retired); a retired plan cannot be newly
  assigned. Changing an organisation's plan (platform owner, finance) needs a reason and step-up and writes an
  **OrganizationPlanChange** (`organization_id`, `from_plan_id`, `to_plan_id`, `reason`, `note`, `platform_admin_id`,
  `created_at`), shown with the status history. The migration seeds
  placeholder plans *Starter, Clinic, Multi-branch, Enterprise* (not public) and gives existing organisations
  *Enterprise* (every module, no limits).
- **P35** — Effective limit = a live override's value, else the plan's. Usage: active users; active users with
  `is_provider`; active branches; messages created this month for sending (the organisation's time zone, all
  channels, excluding messages skipped by the limit and support-session and platform actions); stored bytes of
  documents and images (`logo_bytes`, `avatar_bytes`, `photo_bytes`).
- **P36** — Creation beyond a limit answers 403 `errors.plan_limit_reached` with `{ limit, allowed, used,
  upgrade_hint }`; reactivating a user or branch and setting `is_provider` count as creation; the check and the
  creation are atomic (a per-organisation lock or a conditional insert). A lower limit never deactivates or deletes
  anything.
- **P37** — **Messages at the monthly limit.** Manual messages, campaigns (a running one pauses with
  `paused_reason = plan_limit`) and automations other than confirmations and reminders are refused. Appointment
  confirmations and reminders through the organisation's own connected channel are counted and never blocked; through
  the platform default identity they continue to 110 %, then are recorded `skipped` with `errors.plan_limit_reached`.
  Owners are notified once at 80 %, once at 100 % and when reminders stop (re-armed by an upgrade or override); the
  counter restarts on the first day of the month.
- **P38** — Limit overrides (platform owner, finance): value or unlimited, reason, end date (required), step-up; an
  ended override stops applying automatically; overrides ending within 14 days are listed on the overview.
- **P39** — **Console factor reset** of a clinic user (platform owner, support): reason, step-up, both audit logs, an
  e-mail to the user; the user sets the factor up again at next sign-in.
- **P40** — **Plan and usage** (`GET /plan`, Owner and Admin): plan name, included modules, each limit with usage,
  live overrides with end dates, trial days left, the upgrade hint (026 support contacts).

**Trials**

- **P41** — The operator creates an organisation as *trialing* with a plan (default *Clinic*) and `trial_ends_at` =
  now + `TRIAL_DAYS` (14). Platform owners, support and finance extend a trial with a reason (a *past_due* trial or a
  *suspended* organisation whose `status_cause = trial_ended` returns to *trialing*). Platform owners and finance
  *activate* a trialing, past-due or trial-ended suspended organisation on a plan (→ *active*).
- **P42** — A daily run: at `trial_ends_at` a trialing organisation becomes *past_due* (`status_cause = trial_ended`);
  `TRIAL_GRACE_DAYS` (7) later it becomes *suspended* (`status_cause = trial_ended`). An operator suspension
  (`status_cause = operator`) is lifted only by *reactivate* (rule P10). Nothing cancels or deletes an organisation
  automatically. Each change writes an OrganizationStatusChange (with cause) and a platform audit entry (actor
  *system*).
- **P43** — Owners of a trialing organisation see a banner with the days left; Owners are notified (bell and e-mail)
  3 days before the end, on the last day and at the end of the grace period, each notice naming the date patient
  reminders stop. Links in reminders already sent keep working.

**Feature switches**

- **P44** — Platform owners set a flag's global state (with an optional future start) and per-organisation overrides
  (on / off, reason, end date — required); overrides end automatically; every change is audited with before / after
  and clears the entitlement cache.

**Support sessions**

- **P45** — Platform owners and support start a **read-only** session (organisation, active staff member, ticket
  reference, reason, 1–60 minutes, step-up). A **full** session is requested by a platform owner only, never acts as a
  user holding the Owner role (the console suggests the least-privileged staff member), and starts only after an
  active Owner approves it in the clinic app; an approval starts exactly one session; an unanswered request expires
  after 30 minutes; the Owner can decline.
- **P46** — The organisation's `support_access` (Owner): *allowed_with_notice* (default — read-only sessions start
  without approval), *approval_required* (every session waits for an Owner's approval), *off* (no session starts;
  active sessions end at once). Changes are recorded in both audit logs.
- **P47** — Opening: the console receives a single-use hand-off code (60 seconds) and opens
  `<CLIENT_URL>/support-session#<code>` in a new tab; the clinic app exchanges it at `POST /auth/support-session`,
  accepted only from an address allowed by `PLATFORM_ALLOWED_IPS`; the answer is an access token (aud `clinic`, claim
  `sid`, expiry = the session's end, no refresh token, no cookie) and the acted-as user's login payload with
  `support_session { id, mode, operator_name, ends_at }`.
- **P48** — Every request with a support token is checked against the session row (cached ≤ 5 s, cleared on end):
  *active* and not past `expires_at`; the session ends when the operator ends it, an Owner ends it, it expires, the
  setting turns *off*, the operator signs out of the console or is deactivated or changes role, or the target user is
  deactivated.
- **P49** — A read-only session is refused every write (403 `errors.support_session_read_only`). Every session is
  refused (403 `errors.support_session_forbidden`): password, user, role and permission changes; second factors;
  channel connection; *Support access* approval and setting; file and data exports (CSV, FHIR, cohort, segment, report
  and audit exports, patient import); campaigns. *v1.51* (§28 RX22): every prescription write (create, edit, discard,
  issue, cancel, correct; *(1b)* send, and every prescription-set write) — a support session reads prescriptions only.
- **P50** — Every request of a session — reads included — writes a clinic audit entry (§17 rule 9) and a platform
  audit entry (`support_session.request`, method and route pattern, no data). Start, approval, decline and end are
  recorded in both logs.
- **P51** — The clinic app shows a banner during a session (mode, operator, end time, *End session*). Owners are
  notified in the bell and by e-mail when a session starts or is requested; the *Support access* page lists the
  setting and pending, active and past sessions with *Approve*, *Decline*, *End* and a link to the session's audit
  entries.
- **P52** — Support-session and platform actions never count towards limits (rule P35) and are never a "last
  activity" of the clinic.

**Operator passkeys**

- **P53** — An administrator registers passkeys (WebAuthn, user verification required, relying party = the console's
  host, no attestation) after step-up, names them, removes them after step-up; each registration and removal e-mails
  them. A passkey assertion is accepted in place of the authenticator code at sign-in and for step-up. A zero
  signature counter is accepted; a counter regression on a device-bound credential is flagged, never refused.
- **P54** — The authenticator code stays mandatory at enrolment as the set-up and recovery factor. A platform owner may
  set `passkey_required` (step-up): an administrator with at least two passkeys may then use the code only as recovery
  (e-mail, platform audit entry, prompt to register a new passkey). Every code sign-in by an administrator who has
  passkeys is recorded as `auth.factor_downgrade`.

**Announcements**

- **P55** — Platform owners and support create, edit and end announcements; the window must end in the future; the
  audience matches an organisation when `all` or its plan, one of its specialties or its id is listed; `roles =
  owners_admins` limits it to users holding the Owner or Admin role.
- **P56** — Active, matching, undismissed announcements are an alert source (§6 rule 12) shown in the user's language;
  `dismissible` ones can be dismissed per user; *critical* ones also show as a banner until `ends_at`.

**Row-level security**

- **P57** — Every table carrying clinic data has row-level rules (`ENABLE` and `FORCE`) with `USING` and `WITH CHECK`
  `organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid`; tables that reached their
  organisation through a branch or a parent row gain `organization_id` (NOT NULL, indexed, filled by the migration).
  Global tables (permissions, plans, flags, registry, leads, platform tables, `_prisma_migrations`) are on an explicit
  exempt list; an architecture test fails on a table with `organization_id` and no rules, or a table neither covered nor
  exempt.
- **P58** — The application connects as a role with `NOSUPERUSER NOBYPASSRLS` that owns no table (`DATABASE_URL`);
  migrations run as the owner role (`DATABASE_MIGRATION_URL`); the bypass role (`BYPASSRLS`, `DATABASE_BYPASS_URL`) is
  used only through one helper for console metadata reads, usage counting, webhook routing, provisioning, seeding and
  start-up provisioning, and each use is recorded (platform audit entry for console requests; one log line per job
  run with the job and the organisations touched). *v1.63.17* (DOC-02, audit C1-09): the bypass client may be imported only by
  the allow-listed files (`server/tests/architecture/bypass-allowlist.ts`: the platform realm, usage, leads, specialties, plans,
  announcements, feature flags, entitlements, trials, support sessions, limits, the sign-in and identity look-ups, the channel,
  e-invoice key re-wrapping, clinic deletion, permission-catalogue and payment-gateway repositories, the queue files, jobs,
  `config/`, the CLIs and start-up); `bypass-usage.test.ts` refuses any other static import, dynamic `import()` or `require`,
  and `bypass-transitive.test.ts` refuses a route to it through other files. The look-ups made before the clinic is known
  (sign-in, payment-gateway and WhatsApp routing) are bounded by that list and are not logged one by one.
  *v1.67* (068, development/staging tooling): the owner-only `db-snapshot` CLI may export all Prisma tables (including
  identities, platform records and password hashes, excluding the migration ledger) as a local tar.gz with manifest and
  JSONL tables, and load it into a compatible empty migrated development/staging database. It refuses `APP_ENV=production`
  before connecting; uses only `DATABASE_MIGRATION_URL`, requires inherited `clinic_rls_bypass` access and table ownership,
  and never starts Redis, application services, audit queues or caches. PostgreSQL 16+ grants explicitly set `INHERIT TRUE`
  for the migration owner and bypass role, including existing memberships; the application role never joins the group.
  Export may omit audit/event tables or include document objects from local `UPLOAD_DIR`; it preserves database scalar
  text (decimal/bigint/timestamp precision), JSON text and bytea (base64). Both databases' API/jobs must be stopped while
  copying; this is a development seeder, not the production backup procedure (§3 O8).
  Import checks migration and archive integrity before writes, inserts parents before children in bounded batches without
  a long interactive transaction, and keeps all triggers enabled. Export uses a dedicated read-only repeatable-read
  transaction, committed after staging; file objects still require stopped writers. Optional cyclic links are restored
  after their parents; CHECK-dependent links are kept, with self-references inserted in parent-ready batches. Legacy
  arrivals without tickets keep their NULL tickets and original sequence counters through temporary unused ticket values
  followed immediately by updating only the ticket column (the check-in trigger stays enabled).
  A fresh target may contain only migration-seeded catalogues (permissions, plans, body regions, specialties and their status history, feature flags,
  platform settings and the initial platform e-invoice chain); these are replaced children-first. Any application data
  requires `--reset`; reset uses owner
  TRUNCATE of all snapshot tables, never the migration ledger,
  and refuses before writes if an immutable-audit TRUNCATE guard blocks it (use a fresh database). No trigger is disabled.
  P24 exception: sealed credentials are retained only when their wrapped keys authenticate with the target's actual master
  key; otherwise factor secrets, recovery codes and enrolment markers are cleared and affected accounts are identified in
  local CLI output. Channel credentials are disconnected, saved payment tokens emptied/inactivated, and signing units
  cleared/revoked when their keys cannot be opened. Required JSON secret fields use JSON null. Never print secrets,
  hashes, row contents or connection URLs. Counts must match the manifest and the RLS checks must pass; restart the API
  to clear caches. An interrupted import is partial: use another empty database rather than retrying over it. Snapshots
  may hold real people's data: never commit them unless the owner confirms all contents are fictional; the Render/Vercel
  dev stack accepts fictional data only. No HTTP endpoint or §20 permission pair is added.
- **P59** — Each clinic request and each per-organisation job step runs its queries with `app.organization_id` set for
  the transaction (`set_config(…, true)`), never for a session; an empty or missing setting gives no rows and refuses
  writes.
- **P60** — Contract tests connect as the application role: an unfiltered query returns only the current
  organisation's rows; a cross-organisation insert or update is refused; no setting gives no rows and no error; one
  pooled connection reused across two organisations leaks nothing; the role cannot bypass the rules; the 026
  performance budgets still hold.
- **P61** — *withdrawn by the finish plan, decision D14 (audit C2-15, 2026-11-01).* The console no longer offers a first-time Owner password: `POST /platform/tenants` answers 400 on `owner.temporary_password` and the Owner always gets the e-mailed set-password link (`owner.first_sign_in` is `set_password_link`, or `own_password` for a sign-up). The text below is kept as history; §6 rule 34 still governs a person already marked `must_change_password`.
  ~~P61~~ — *v1.39* (owner request 2026-10-24) **First-time Owner password.** *Create clinic* offers, beside the e-mailed
  set-password link (the default), a **first-time password** the operator hands over (`owner.temporary_password` on
  `POST /platform/tenants`): §6 rule 7 strength and not a well-known password (400 on the field otherwise); the console
  fills a generated one (three groups of four unambiguous letters and digits) that may be replaced, and shows it once
  more after creation with *Copy*. It is hashed like any password, never e-mailed, logged or kept in the platform audit
  log; no set-password e-mail is sent; the Owner's person is marked `must_change_password` (§6 rule 34). The answer
  carries `owner.first_sign_in` (`set_password_link` / `temporary_password`). A self-service sign-up never uses it.

#### Platform Permission Matrix additions (028)

| Resource × action | owner | support | finance | viewer |
|---|---|---|---|---|
| plans: read | ✅ | ✅ | ✅ | ✅ |
| plans: write | ✅ | ❌ | ❌ | ❌ |
| tenants: change plan, limit overrides, activate | ✅ | ❌ | ✅ | ❌ |
| tenants: extend trial | ✅ | ✅ | ✅ | ❌ |
| feature flags and per-tenant switches: write | ✅ | ❌ | ❌ | ❌ |
| tenants: set specialties | ✅ | ✅ | ❌ | ❌ |
| registry (body regions, specialties): write | ✅ | ❌ | ❌ | ❌ |
| registry, demand, funnel: read | ✅ | ✅ | ✅ | ✅ |
| leads: read | ✅ | ✅ | ✅ | ✅ |
| leads: write, assign, merge, requests | ✅ | ✅ | ❌ | ❌ |
| leads: erase, export | ✅ | ❌ | ❌ | ❌ |
| announcements: write | ✅ | ✅ | ❌ | ❌ |
| support sessions: read-only | ✅ | ✅ | ❌ | ❌ |
| support sessions: full (with Owner approval) | ✅ | ❌ | ❌ | ❌ |
| clinic user factor reset | ✅ | ✅ | ❌ | ❌ |
| settings (`passkey_required`) | ✅ | ❌ | ❌ | ❌ |
| own passkeys | ✅ | ✅ | ✅ | ✅ |

#### API Endpoints (028)

```
# Platform realm (027 chain; step-up where marked)
GET    /api/v1/platform/modules                             # the registry (keys, names, kind, resources)
GET    /api/v1/platform/plans ; POST /api/v1/platform/plans ; PATCH /api/v1/platform/plans/:id   # write: step-up
POST   /api/v1/platform/plans/:id/retire | /unretire        # step-up
DELETE /api/v1/platform/plans/:id                           # step-up; refused (409) when ever assigned
GET    /api/v1/platform/overrides/ending                    # ?days=14 — limit and feature overrides ending soon
PUT    /api/v1/platform/tenants/:id/plan                    # { plan_id, reason } — step-up
GET    /api/v1/platform/tenants/:id/limits                  # effective limits, usage, overrides
PUT    /api/v1/platform/tenants/:id/limits/:limit ; DELETE …   # { value|null, reason, ends_at } — step-up
POST   /api/v1/platform/tenants/:id/extend-trial            # { days | ends_at, reason }
POST   /api/v1/platform/tenants/:id/activate                # { plan_id, reason } — step-up
GET    /api/v1/platform/tenants/:id/features                # every module: state + source
PUT    /api/v1/platform/tenants/:id/features/:key ; DELETE …   # { enabled, reason, ends_at } — step-up
PUT    /api/v1/platform/tenants/:id/specialties             # { specialties: [{ id, is_primary }] }
GET    /api/v1/platform/feature-flags ; PUT /api/v1/platform/feature-flags/:key   # step-up
GET    /api/v1/platform/support-sessions                    # ?organization&status
POST   /api/v1/platform/tenants/:id/support-sessions        # { user_id, mode, ticket_reference, reason, minutes } — step-up
POST   /api/v1/platform/support-sessions/:id/open           # → { code } single use, 60 s (active session only)
POST   /api/v1/platform/support-sessions/:id/end
POST   /api/v1/platform/tenants/:id/users/:userId/factor-reset   # { reason } — step-up
GET    /api/v1/platform/auth/passkeys ; POST /api/v1/platform/auth/passkeys/options | /passkeys   # register: step-up
DELETE /api/v1/platform/auth/passkeys/:id                   # step-up
POST   /api/v1/platform/auth/passkey/options | /passkey/verify   # sign-in second step and step-up (challenge token)
GET    /api/v1/platform/settings ; PUT /api/v1/platform/settings   # passkey_required — step-up
GET    /api/v1/platform/announcements ; POST … ; PATCH /api/v1/platform/announcements/:id ; POST /:id/end
# Clinic realm
POST   /api/v1/auth/support-session                         # { code } → support token + payload (allowed platform address only; per-address limit)
POST   /api/v1/auth/support-session/end                     # support token
GET    /api/v1/support-access                               # Support Access Read: setting + sessions
PUT    /api/v1/support-access                               # { setting } — Support Access Manage
POST   /api/v1/support-access/sessions/:id/approve | /decline | /end   # Support Access Manage
POST   /api/v1/announcements/:id/dismiss                    # any signed-in user
```

---

### Subscriptions, Platform Invoices and Revenue (*v1.27*, feature 032)

> *v1.27 — feature 032 (subscription billing), part 3.* Pending owner decisions are built behind seams and flagged:
> the payment gateway (D7 — a **sandbox gateway** until then), ZATCA Phase 2 onboarding (a **sandbox e-invoicing
> provider** until then), prices (D4), the operator's seller details (D12) and VAT for clinics outside Saudi Arabia
> (15 % applied to every invoice until tax advice).

#### Entities

**Subscription** — `organization_id` (one live subscription per organisation: unique where status ≠ *canceled*),
`plan_id`, `cycle` (*monthly / yearly*), `method` (*card / bank_transfer*), `status` (*incomplete / active / past_due /
unpaid / canceled*), `current_period_start` / `_end`, `cancel_at_period_end`, `canceled_at`, `scheduled_plan_id`,
`scheduled_cycle`, `past_due_since`, `retry_count`, `next_retry_at`, `hard_declined`, `payment_method_id`,
`first_paid_at`, creator (Owner or platform administrator), timestamps. **SubscriptionEvent** — one row per change
(kind, from / to status, data without card details, actor *system / owner / operator*).

**PaymentMethod** — the gateway's token reference (sealed like channel credentials, never returned), `brand`, `last4`,
`exp_month`, `exp_year`, `status` (*active / replaced*). Card numbers and security codes are never received, stored or
logged.

**PlatformInvoice** — `number` (`PINV-YYYY-NNNNN`, year in Asia/Riyadh, set on issue), `kind` (*subscription /
proration / manual*), `status` (*draft / issued / paid / void*), `issue_date`, `due_date` (bank transfer), period,
lines (description en / ar, plan, period, quantity, unit and line amount), `subtotal`, `vat_rate`, `vat_amount`,
`total`, `amount_paid`, `currency` (SAR), seller and buyer snapshots, e-invoice data (`type` *standard / simplified*,
`status` *pending / cleared / reported / rejected*, `uuid`, invoice counter `icv`, previous hash `pih`, own `hash`,
Phase 2 `qr`, provider message, submitted / reported times), `void_reason`, `paid_at`, *v1.42* `paid_by_payment_id` (the
payment that paid it, rule B5) and `einvoice_provider` (rule B16; also on credit notes; §19: payments indexed by
`(status, received_at)` for the billing run's search). **PlatformCreditNote** —
`number` (`PCN-YYYY-NNNNN`), linked invoice, `subtotal`, `vat_amount`, `total`, `reason`, the refund it records, the
same e-invoice data. **PlatformPayment** — invoice, `amount`, `method`, `status` (*pending / succeeded / failed /
refunded / partially_refunded / canceled*), gateway payment id (unique) or transfer reference, `attempt`, decline code
and kind (*soft / hard*), `refunded_amount`, `received_at`. **GatewayEvent** — provider, event id (unique per provider),
type, signature valid, payload digest (never the payload), outcome. **RevenueMovement** — subscription, month,
kind (*new / expansion / contraction / churn / reactivation*), plan, MRR before / after, causing invoice.

#### Business Rules

**Subscriptions and status**

- **B1** — The clinic Owner subscribes, changes and cancels (permission *Subscription Manage*, Owner only); Admins keep
  028's read of plan and usage. Platform owners and finance manage billing in the console; support and viewers read.
- **B2** — Subscription transitions: *incomplete → active* (first payment confirmed), *active → past_due* (a charge
  fails or a bank-transfer invoice passes its due date), *past_due → active* (paid), *past_due → unpaid* (grace ended),
  *unpaid → active* (paid), *active → canceled* (period end after a cancellation; also *past_due / unpaid → canceled*
  when an operator ends it). The clinic follows: *active* ↔ active; *past_due* ↔ past_due (cause `payment_failed`);
  *unpaid* ↔ suspended (cause `payment_failed`); *canceled* ↔ cancelled. A payment never lifts a suspension whose cause
  is `operator` (rule P10). 028's trial run handles only cause `trial_ended`.
- **B3** — Converting a trialing, past-due or trial-ended suspended clinic by card starts a period of the chosen cycle on
  the confirmed payment date. Monthly periods end on the same day next month (clamped to the month's last day), yearly
  on the same date next year.

**Payments**

- **B4** — Card details are entered only on the gateway's own page; the system keeps a token reference and the card's
  brand, last four digits and expiry. The Owner's return to the app is never proof of payment: the server confirms the
  payment with the gateway before applying it.
- **B5** — Gateway callbacks (`/api/v1/webhooks/payments/:provider`) are checked for their signature before the payload
  is read (refused and recorded otherwise), recorded by event id and applied once; a repeat or a stale event changes
  nothing. A second successful payment of the same invoice is refunded automatically. *v1.42*: an invoice records the
  payment that paid it (`paid_by_payment_id`); an issued invoice is marked paid in the same transaction as its payment. A
  payment the gateway confirmed that did not pay its invoice (a stop between the two) is applied — never charged again —
  by the gateway's redelivery, the next charge attempt, *Pay now* or a new checkout (409
  `errors.payment_already_received`), and by the billing run, which looks for such payments first (a month back); one
  whose invoice another payment paid is refunded once. *v1.63.18* (audit T2-7, kept on purpose): the body of a callback whose signature failed is read only to describe the refusal - the claimed type (cut at 60 characters) and event id in the recorded rejection, within the raw-body size limit and the refused-callback rate limit - and is never applied.
- **B6** — Upgrades charge the saved card off-session; a decline changes nothing (402 `errors.payment_declined`).
  *v1.42*: a charge that gets no answer answers 409 `errors.payment_outcome_unknown` and stays pending; the next change
  request or the billing run (after 10 minutes) resumes it under the same idempotency key, amount, card and description
  (never with a card saved after it, nor after its period — then finance is told and other changes go on), and a late
  success from the gateway applies the upgrade (once — compare-and-set on the plan) while the period it paid for runs and
  the plan has not changed since; an invoice paid without a recorded payer is never refunded automatically.

**Renewals and dunning**

- **B7** — At the period end an active card subscription is charged for the next period's invoice; success starts the
  next period and issues a paid invoice.
- **B8** — A failed charge makes the subscription and clinic past due (grace counted from that moment) and notifies the
  Owners (bell and e-mail, *Pay now*). The charge is retried on days 1, 3 and 7 (`BILLING_RETRY_DAYS`), each result
  notified. A hard decline (expired, lost or stolen card, closed account) stops the retries and asks for a new card.
- **B9** — When `BILLING_GRACE_DAYS` (14) pass unpaid the subscription becomes *unpaid* and the clinic suspended
  (read-only, records readable and exportable, nothing deleted); the Owners are told the day before and on the day.
- **B10** — Paying the open invoice (Owner by card, or finance marking a bank transfer paid) makes a past-due or unpaid
  subscription active. *v1.63.3* (audit FIN-11, decision D17): a past-due subscription keeps its period dates (its failed renewal already opened
  the new period); an **unpaid** (suspended) one starts a **fresh period on the payment date** - the clinic owes the invoice it paid and nothing for the
  months it was suspended, and the hourly run never catches those months up. A new card on a past-due subscription is charged at once.
- **B11** — Owners are reminded 30 and 7 days before the saved card expires.
- **B12** — Bank-transfer subscriptions issue each period's invoice at its start with a due date of
  `BANK_TRANSFER_DUE_DAYS` (14); an unpaid invoice past its due date makes the clinic past due (B8–B9, no retries).

**Plan changes and cancellation**

- **B13** — An upgrade (higher monthly-equivalent price; yearly counted as ÷ 12) applies at once and charges
  (new period price − old period price) × days left ÷ days in the period, VAT added. Downgrades and cycle changes are
  scheduled for the next renewal and can be unscheduled; a downgrade below current usage warns with the limits exceeded
  and removes nothing (rule P36 refuses new records beyond the limit afterwards).
- **B14** — The Owner cancels at the period end and may resume before it; at the period end the subscription is
  *canceled*, nothing is charged and the clinic becomes cancelled (Owner read-only and export). Subscribing again
  creates a new subscription.

**Invoices and e-invoicing**

- **B15** — Every charge is backed by a platform invoice. Plan prices are VAT-exclusive; VAT (`BILLING_VAT_RATE`, 15 %)
  is computed on the subtotal and rounded half up; amounts are SAR with two decimals. The seller snapshot comes from
  configuration (`SELLER_*`), the buyer snapshot from the organisation (name, Arabic name, tax id) and its main branch.
  *v1.42* (audit 2026-10-25 FIN-03): production refuses to start with a real e-invoicing provider and placeholder or
  empty seller data (name in both languages, a VAT number `3…3` of 15 digits, a 10-digit commercial registration, an
  address).
- **B16** — Every platform invoice and credit note is submitted as a ZATCA Phase 2 e-invoice: *standard* (cleared in
  real time before it is shared) when the buyer has a VAT number, *simplified* (shared at once, reported within 24
  hours) otherwise; each takes the next invoice counter and the previous document's hash under one lock, a UUID, its own
  hash and the Phase 2 QR code (TLV, tags 1–9). A provider failure leaves it *pending* and the billing run retries it;
  a rejection is shown to finance with the provider's message. *v1.42*: each document records the provider that
  issued it (`einvoice_provider`); production refuses the sandbox provider unless `ALLOW_SANDBOX_EINVOICING=true` (a
  pilot that knows its documents are not tax invoices).
- **B17** — A shared (cleared or reported) invoice is never voided or changed: a refund or correction is a credit note
  linked to it. Only a draft, or an issued invoice not yet shared, may be voided (with a reason). *v1.63.4* (audit FIN-15, decision D18): the same holds for every **issued** invoice, whatever its report says - it has a number and a place in the ZATCA chain (its hash is the next document's previous hash), so it is never voided, only credited; only a draft can be voided.
- **B18** — The Owner downloads a bilingual PDF of each invoice (seller, buyer, lines, VAT, totals, QR); a standard
  invoice becomes downloadable once cleared (409 `errors.einvoice_not_cleared` before). *v1.42*: a document issued
  through the sandbox provider is titled *Test document — not a tax invoice* (and says so under the title) in both
  languages, on screen and on paper.

**Console and revenue**

- **B19** — Console actions (bank-transfer subscription, change plan, retry, mark paid with the transfer reference,
  void, resend, e-invoice retry, refund) need a reason; refunds also need step-up; each is a platform audit entry.
- **B20** — A revenue movement is recorded whenever a subscription's monthly-recurring amount changes: *new* (first
  activation), *expansion*, *contraction*, *churn* (canceled or unpaid), *reactivation* (unpaid → active), with the
  causing invoice. MRR at a month end = sum of the latest monthly-recurring amounts of live subscriptions; ARR = MRR × 12;
  ARPA = MRR ÷ paying clinics; net new MRR = new + expansion + reactivation − contraction − churn; logo churn = churned
  clinics ÷ paying clinics at the month start; revenue churn = churned MRR ÷ MRR at the month start; trial conversion =
  clinics whose trial ended in the month and that have a first paid subscription ÷ clinics whose trial ended in the
  month. The console shows each month's figures next to the paid invoices net of credit notes.

#### API Endpoints

```
# Clinic realm (Owner — Subscription Read / Manage)
GET    /api/v1/subscription
POST   /api/v1/subscription/checkout | /pay | /preview-change | /change | /cancel | /resume | /card
DELETE /api/v1/subscription/scheduled-change
GET    /api/v1/subscription/payments/:id ; GET /api/v1/subscription/invoices/:id
# Gateway callbacks (signature first — no token)
POST   /api/v1/webhooks/payments/:provider
GET    /api/v1/webhooks/payments/sandbox/pay/:session ; POST …   # sandbox hosted page (PAYMENT_GATEWAY=sandbox only)
# Platform realm
GET    /api/v1/platform/subscriptions[/:id] ; PUT /api/v1/platform/tenants/:id/subscription
POST   /api/v1/platform/subscriptions/:id/change-plan | /retry
GET    /api/v1/platform/platform-invoices[/:id]
POST   /api/v1/platform/platform-invoices/:id/mark-paid | /void | /resend | /einvoice-retry
POST   /api/v1/platform/platform-payments/:id/refund        # step-up
GET    /api/v1/platform/revenue ; GET /api/v1/platform/revenue/export
```

### Tenant Data Lifecycle and Domains (*v1.30*, feature 034)

> *v1.30 — feature 034, part 4.* A clinic can take all its data, leave for good after a retention period with both sides
> agreeing, record its patients' data-protection requests, and be reached at its own address. Pending owner decisions are
> placeholders, flagged: the retention period before a deletion (D10, default 90 days), which plans include custom
> domains (D9, the Enterprise placeholder plan), the brand and base domain (D12), the legal confirmation of the
> data-request deadline.

#### Entities

| Entity | Key fields | Notes |
|---|---|---|
| TenantExport | organization, requested by (user or platform admin), status queued / preparing / ready / failed / expired, progress, storage key, size, counts, ready / expires / removed at, downloads | One queued or preparing per organisation |
| TenantDeletion | organization, scheduled for, retention ends at, scheduled by + reason, Owner confirmation (user, time, copy: export_downloaded / kept_elsewhere), status scheduled / confirmed / running / completed / cancelled, cancellation, step, result counts | One open per organisation |
| DataSubjectRequest | organization, patient (or requester name), type access / correction / erasure / objection, channel, received, due, extension (once, reason), status received / in_progress / completed / refused, decision reason, notes | Events record every change |
| OrganizationSlugHistory | organization, former slug (unique), replaced at | Former slugs never reused |
| TenantDomain | organization, host (unique), verification token, status pending / active / disabled, last check, check failures, disabled reason | Custom domains |
| RestoreDrill | performed on, duration, result passed / failed, notes, recorded by | Platform record |

#### Business Rules

- **L1** — **Export contents.** A whole-clinic export holds every record of the organisation as JSON and CSV per table,
  every stored file of the organisation, a manifest (format version, generated-at, per-table counts, files and bytes,
  files missing from storage) and a bilingual readme, in one compressed archive. Excluded: secrets (password hashes,
  second-factor secrets and recovery codes, sealed channel credentials, payment tokens, token hashes) and operator-side
  records (platform audit, leads, revenue movements, limit and feature overrides). A test classifies every table with an
  organisation as exported or excluded. *v1.51*: the prescription tables (`drug_catalog_items`, `prescriptions`,
  `prescription_items`, `prescription_diagnoses`; *(1b)* `prescription_sets` — built, `PrescriptionSet` in the tenant
  tables' DELETE class) are exported and deleted with the clinic (class DELETE).
- **L2** — **Who exports.** Owners request exports in the clinic app (Tenant Data *Export*); platform owners request one
  from the console after step-up. Only one export is queued or preparing per organisation; an Owner may request three in
  24 hours. Exports are allowed in every status (cancelled: Owners).
- **L3** — **Delivery.** A ready export notifies the organisation's Owners (bell and e-mail, their language). The archive
  is downloaded only by a signed-in Owner, through a single-use link valid 5 minutes minted on request; the export
  expires 24 hours after it is ready and its archive is removed after 7 days (and at once on deletion). Operators never
  download exports.
- **L4** — **Isolation.** Exports read through the application role inside the organisation's context (row-level
  security applies); a two-organisation test proves an export holds nothing of another organisation.
- **L5** — **Scheduling a deletion.** Only a *cancelled* organisation can be scheduled, by a platform owner after
  step-up with a reason, for a date on or after cancellation + `TENANT_RETENTION_DAYS` (placeholder D10, default 90).
- **L6** — **The Owner's confirmation.** A scheduled deletion runs only after an Owner confirms it in the clinic app by
  typing the organisation's slug and either having downloaded an export or stating that the clinic keeps its records
  elsewhere; the Owner may withdraw the confirmation until it runs.
- **L7** — **Cancelling.** A platform owner (step-up) cancels a deletion until it runs; reactivating the organisation
  cancels it automatically.
- **L8** — **Reminders.** Owners are reminded 30, 7 and 1 days before the date, each reminder offering a final export.
- **L9** — **Execution.** A daily job runs due, confirmed deletions inside the organisation's context: stored files
  first, then every content table in a fixed children-first order, in batches with checkpoints so a failed run resumes;
  users are kept but anonymised (e-mail `deleted+<id>@deleted.invalid`, names and phone cleared, password removed,
  inactive, sessions revoked) because audit entries reference them; the organisation is kept as a tombstone (names
  *Deleted clinic* / «عيادة محذوفة», contacts and logo cleared, status `deleted`, slug reserved); audit logs (§17) and
  platform records (status and plan history, subscriptions and platform invoices, usage, platform audit) are kept. A
  test classifies every table as deleted or kept. The deletion keeps its counts.
- **L10** — **Deleted.** `deleted` is terminal: no sign-in, request, link, address or job reaches the organisation.
- **L11** — **Data-subject requests.** Owners and Admins record requests (Data Requests *Read / Write*), each due 30
  days after receipt, extendable once by 30 days with a reason; refusing needs a reason; erasure requests state that
  medical records are kept for the retention period; open requests remind Owners and Admins 7 days before the due date
  and are flagged when overdue. Recording a request erases nothing. *v1.63.6* (audit CLN-11): an **access** request that names a patient produces the patient's
  whole record - `GET /data-requests/:id/record` (Data Requests *Write*; not for a refused request; audited as an `export` of the request; never during a support
  session): a `.tar.gz` with one JSON file per table holding that patient's rows (visits, notes, findings, charts, periodontal exams, intake, documents, billing,
  messages, prescriptions, skin records - found from the schema, so a new clinical table joins by itself), the files the record holds, a manifest and a README;
  passwords, secrets, tokens and channel credentials are never in it.
- **L12** — **Address names.** The slug is the clinic's address name; the Owner changes it (Domains *Write*): lower-case
  letters, digits and hyphens, 3–40 characters, not starting or ending with a hyphen, not reserved, not used now or
  before, at most once per 24 hours. Former slugs are kept, never reused, and redirect to the current one.
- **L13** — **Tenant hosts.** With `TENANT_SUBDOMAINS` on, `<slug>.<APP_BASE_DOMAIN>` serves the clinic app; its
  sign-in page shows the organisation's name (page language) and logo through public reads; unknown or deleted slugs
  show a neutral page linking to the main sign-in. The main address keeps working for everyone.
- **L14** — **The host never grants access.** Sign-in on a tenant host of another organisation creates no session: it
  answers a hand-over (§6 rule 27) to the user's own address; a refresh from such a host is refused (`wrong_host`).
  Sessions are per host (host-only cookie).
- **L15** — **Allowed origins.** Browser origins allowed by CORS and the same-site guard are the configured ones, the
  current tenant hosts and the active custom domains (refreshed within 60 seconds of a change).
- **L16** — **Mail links.** Links in clinic e-mails (password reset and set-password, invitations) use the
  organisation's address: its active custom domain, else its subdomain, else `CLIENT_URL`.
- **L17** — **Custom domains.** Organisations entitled to the `org.custom_domains` module (placeholder D9) add hosts
  (unique across organisations), publish a `_clinic-verify.<host>` TXT record with the token and verify (on demand and
  daily); a verified host becomes *active*; three failed daily checks in a row disable it and notify the Owners; the
  platform owner disables a host from the console (step-up).
- **L18** — **Certificates.** Certificates are obtained on demand only for an active custom domain of an organisation
  allowed to sign in or for a current or former slug host of a non-deleted organisation (a former name loads, then moves to the current one) (the reverse proxy asks
  `GET /internal/tls-ask`, which answers by status only), with issuance rate-limited.
- **L19** — **Restore drills.** The backup and restore procedure is documented; platform owners record each restore
  drill (step-up); the console shows the last successful drill and warns when it is older than 90 days.
- **L20** — **Audit.** Export requests and downloads, every deletion step, every data-request change and every address
  or domain change are recorded in the organisation's audit log (while it exists) and, for operator actions, in the
  platform audit log.

#### API Endpoints

```
# Clinic realm
GET    /api/v1/tenant-exports ; POST /api/v1/tenant-exports            # Tenant Data Export (Owner)
POST   /api/v1/tenant-exports/:id/download-link                        # single-use, 5 minutes
GET    /api/v1/tenant-exports/download/:token                          # the archive (token only)
GET    /api/v1/tenant-deletion ; POST /api/v1/tenant-deletion/confirm | /withdraw   # Tenant Data Delete confirm (Owner)
GET    /api/v1/data-requests[/:id] ; POST /api/v1/data-requests ; PATCH /api/v1/data-requests/:id
POST   /api/v1/data-requests/:id/extend
GET    /api/v1/organization/address ; PUT /api/v1/organization/address
GET    /api/v1/domains ; POST /api/v1/domains ; POST /api/v1/domains/:id/verify ; DELETE /api/v1/domains/:id
POST   /api/v1/auth/handoff/peek                                       # §6 rule 27 - who the code signs in; spends nothing, opens no session
POST   /api/v1/auth/handoff/redeem                                     # §6 rule 27
# Public
GET    /api/public/tenant-host?host= ; GET /api/public/tenant-logo/:slug   # { main: true } on the main address; 404 unknown_address + main_url
# Internal (reverse proxy only)
GET    /internal/tls-ask?domain=
# Platform realm
GET    /api/v1/platform/tenants/:id/data
POST   /api/v1/platform/tenants/:id/exports                            # step-up
POST   /api/v1/platform/tenants/:id/deletion ; DELETE …                # step-up
POST   /api/v1/platform/tenants/:id/domains/:domainId/disable          # step-up
GET    /api/v1/platform/restore-drills ; POST …                        # step-up to record
```


---

## 26. Public Site, Specialty Registry & Growth

> *v1.23 — feature 028, part 1*: the specialty registry, organisation specialties, leads and demand, used by the
> operator console. *v1.26 — feature 031, part 2*: public endpoints `/api/public/*`, the public site, sign-up,
> onboarding checklist (staff invitations are §6 rule 25) — they call the services defined here. See
> `docs/saas-docs/LANDING_PAGE_SPEC.md` (the console's design input, SUPER_ADMIN_SPEC, was retired on 2026-10-23 — §25 is its contract).

### Entities

**BodyRegion** — `id`, `slug` (unique), `name`, `name_ar`, `parent_id`, `anchor_key` (the public drawing's anchor),
`sort_order`, timestamps.

**Specialty** — `id`, `slug` (unique), `name`, `name_ar`, `parent_id` (sub-specialty), `body_region_ids` uuid[],
`status` (*requested / planned / in_development / beta / partial / available / declined*), `module_keys` text[],
`summary`, `summary_ar`, `coverage` JSONB (items `{ text, text_ar, included: boolean }`), `is_featured`, `sort_order`,
`notes` (internal), `fit_rating`, `market_rating`, `risk_rating` (0–5, optional), timestamps; **SpecialtyStatusChange**
— `specialty_id`, `from_status`, `to_status`, `note`, `platform_admin_id`, `created_at`.

**OrganizationSpecialty** — `organization_id`, `specialty_id`, `is_primary` (exactly one per organisation).

**Lead** — `id`, `source` (*demo_request / specialty_request / trial / manual / referral*), `status` (*new / contacted /
qualified / demo_scheduled / trial / won / lost / nurture*), `lost_reason`, `name`, `clinic_name`, `role`, `email`,
`email_normalized`, `phone`, `phone_e164`, `country`, `city`, `language`, `specialty_id`, `requested_specialty_text`,
`plan_interest`, `branches`, `staff_size`, `contact_consent_at`, `marketing_consent_at`, `progress_consent_at`, each
with `…_withdrawn_at`, `consent_text_version`, `lawful_basis` (*consent / own_request / legitimate_interest*),
`contact_origin`, `entered_by`, `utm` JSONB, `first_touch` JSONB (landing path, first specialty explored),
`assigned_to`, `organization_id` (on conversion), `merged_into_id`, `erased_at`, `review_flag`, `last_activity_at`,
timestamps. **LeadEvent** — `id`, `lead_id`, `kind` (*created / status / note / call / assigned / request / demo /
merged / converted / consent / erased / anonymised*), `payload` JSONB (no personal data after erasure),
`platform_admin_id`, `created_at`. **SpecialtyRequest** — `id`, `lead_id`, `specialty_id` (opt.), `free_text`,
`body_region_id`, `design_partner_interest`, `notify_on_progress`, `created_at` (one per lead and specialty).
**DemoRequest** — `id`, `lead_id`, `preferred_slot`, `channel` (*call / whatsapp / video*), `status` (*requested /
scheduled / done / no_show / cancelled*), `scheduled_at`, timestamps.

### Business Rules

- **G1** — Platform owners curate body regions and specialties (bilingual texts, parent, regions, module keys,
  coverage, featured, order, notes, ratings). A specialty becomes *available* or *partial* only when it lists module
  keys that all exist in the registry (§25); every status change needs a note and writes a SpecialtyStatusChange. A
  start-up check flags a specialty whose module key no longer exists (shown as inconsistent; nothing changes by itself).
- **G2** — Transitions are free among the seven statuses except the rule above; *declined* keeps its history;
  declining a parent leaves its sub-specialties unchanged.
- **G3** — When a specialty moves to *beta* or *available*, the operator may notify the requesters with
  `notify_on_progress` and an unwithdrawn progress consent, by e-mail in their language; each e-mail says how to stop
  (reply "stop" or contact support) and the operator records the withdrawal (`progress_consent_withdrawn_at`); a
  one-click unsubscribe link is added with 029's public endpoints.
- **G4** — A starter registry is seeded (head-and-neck regions down to mouth and teeth; Dentistry *available* with
  `dental.chart`, `dental.perio`; its sub-specialties; a few common specialties *requested*); publishing on the public
  site waits for the owner's clinical review (D18, feature 029).
- **G5** — Leads: contact, interest, three consents (contact, marketing, progress) each with time, text version and
  withdrawal; a manual lead records `lawful_basis`, `contact_origin` and `entered_by`. Status moves: forward through
  *new → contacted → qualified → demo_scheduled → trial → won* (skipping allowed), *lost* (reason required) and
  *nurture* from any open status, *nurture → contacted*; *won* is final; each change is a LeadEvent.
- **G6** — **De-duplication**: e-mail lower-cased and trimmed; phone canonicalised with the lead's country (§7 rule 3,
  `shared/phone.ts`); a new submission matching an open, unerased lead attaches to it (a `request` event); matching
  different leads by e-mail and by phone attaches to the e-mail match and sets `review_flag`; a manual entry shows the
  match first. **Merge** (owner, support): the survivor keeps every request and event and the earliest attribution;
  the other keeps no personal data and `merged_into_id`.
- **G7** — Organisation specialties: platform owners and support choose among *available*, *partial* and *beta*
  specialties, exactly one primary; provisioning gives a dental clinic Dentistry; existing organisations get Dentistry
  as primary. A change clears the entitlement cache (§25 rule P32). A specialty moved back to *planned* or *declined*
  stays on its organisations but cannot be newly assigned.
- **G8** — **Erasure** (platform owner, step-up): personal fields, notes and free texts removed, consents kept as
  times only, `erased_at` set, an `erased` event without personal data; an erased lead is read-only, never matched,
  excluded from exports. **Anonymisation**: a daily run applies the same path to leads without `organization_id` and
  without activity for `LEAD_RETENTION_MONTHS` (24); leads due within 30 days are listed in the console.
- **G9** — **Conversion**: opens the create-clinic form pre-filled; the created organisation is linked
  (`organization_id`) and the lead becomes *trial* (created trialing) or *won* (created active, or later activated).
  Creating a trial organisation without a lead creates one (`source = trial`). The funnel milestones (trial started,
  first appointment, activated) are read from the linked organisation's usage metadata.
- **G10** — Specialty requests (one per lead and specialty; a repeat is an event) and demo requests attach to a lead;
  scheduling a demo moves the lead to *demo_scheduled* when it was earlier in the order.
- **G11** — **Demand view**: per specialty — status, requests in the last 30 days and in total (distinct leads),
  qualified (leads at *qualified* or later), design-partner offers, countries, trend (last 30 days vs the 30 before),
  score; free-text requests listed apart with *Map to specialty*. **Score** = 35 % qualified + 25 % fit + 20 % design
  partners + 10 % market + 10 % (5 − risk), measured factors scaled to the highest specialty (0–100), rated factors
  ×20; unrated factors count 0 and are marked.
- **G12** — **Funnel**: for a period, leads reaching each status and the converted organisations' milestones, the
  conversion between consecutive steps and the biggest drop, filtered by country, specialty, source, campaign and
  language. Visitor steps are reserved for 029.
- **G13** — Lead exports (platform owner, step-up): CSV with the formula guard (§14), erased leads excluded, recorded.
  Lead screens show a WhatsApp click-to-chat link for the phone. Clinic users never see leads or the registry beyond
  their own organisation's specialties.

### API Endpoints

```
GET    /api/v1/platform/body-regions ; POST … ; PATCH /api/v1/platform/body-regions/:id
GET    /api/v1/platform/specialties ; POST … ; PATCH /api/v1/platform/specialties/:id
POST   /api/v1/platform/specialties/:id/status             # { status, note }
POST   /api/v1/platform/specialties/:id/notify-requesters
GET    /api/v1/platform/leads                              # ?q&status&source&specialty&assigned&country&page (&format=csv, step-up, owner)
POST   /api/v1/platform/leads ; GET|PATCH /api/v1/platform/leads/:id
GET    /api/v1/platform/leads/match                        # ?email&phone&country — duplicate warning for a manual entry
POST   /api/v1/platform/leads/:id/events | /specialty-requests | /demo-requests
PATCH  /api/v1/platform/demo-requests/:id
POST   /api/v1/platform/leads/:id/merge                    # { other_id }
POST   /api/v1/platform/leads/:id/erase                    # step-up, owner
GET    /api/v1/platform/leads/due-for-anonymisation
POST   /api/v1/platform/specialty-requests/:id/map         # { specialty_id }
GET    /api/v1/platform/specialty-demand                   # ?from&to&country
GET    /api/v1/platform/funnel                             # ?from&to&country&specialty&source&campaign&language
GET    /api/v1/specialties/mine                            # clinic realm: the organisation's specialties (any signed-in user)
```

### Public Site & Self-Service Onboarding (*v1.26*, feature 031)

**PublicChallenge** (Redis, not a table) — a proof-of-work puzzle: `salt`, `challenge` (SHA-256 of salt + secret
number), `max_number`, `expires_at` (5 minutes), `signature` (HMAC with `PUBLIC_CHALLENGE_SECRET`); a solved puzzle is
remembered until it expires so it cannot be used twice.

**PendingSignup** — `id`, `email_normalized` (unique), `clinic_name`, `clinic_name_ar`, `owner_first_name`,
`owner_last_name`, `phone_e164`, `country`, `city`, `specialty_id`, `password_hash`, `terms_version`, `language`,
`attribution` JSONB, `token_hash` (unique), `expires_at`, `created_at`; *v1.47* `owner_is_provider` (Boolean, default false
— G21, §5 SR8). Platform-level (no organisation).

**SiteEvent** — `id`, `name` (allow-listed), `props` JSONB (allow-listed keys, no personal data), `session_id` (random
per tab), `language`, `path`, `occurred_on` (date), `created_at`. Platform-level; rows older than 13 months are removed
daily.

- **G14** — **Public reads** (`GET /api/public/specialties`, `GET /api/public/plans`) need no sign-in. Specialties: the
  regions and every specialty not *declined*, with status, bilingual names and summary, coverage, parent and children,
  featured flag and order, and `request_count` only when the specialty has at least 10 distinct qualified leads
  (rounded down to the ten; otherwise `null`). Plans: the active public plans with bilingual names, prices, currency,
  limits and module keys. Cached for 10 minutes.
- **G15** — **Bot check**: `GET /api/public/challenge` issues a PublicChallenge; every public write carries the solved
  `{ challenge_id, number, signature }` and is refused (`errors.challenge_invalid`) when the signature, the answer or the
  expiry fails or the puzzle was already used.
- **G16** — **Limits**: public writes are limited per client address (20 an hour) and per contact (e-mail or canonical
  phone; 5 a day for requests, 3 an hour for sign-ups), answering 429 with the waiting time (§6 rule 17 mechanism).
- **G17** — **No echo**: public write answers carry only `{ status }` (`received`, `already_listed`, `check_email`…);
  validation errors name fields with translated messages, never the submitted values.
- **G18** — **Specialty and demo requests** (`POST /api/public/specialty-requests`, `/demo-requests`) go through the lead
  submission of G5–G6 and G10 with source `specialty_request` / `demo_request`, lawful basis `own_request`, the consents
  with their text version, the attribution (`utm`, first touch) and `contact_origin = public_site`; a repeat of the
  same contact and specialty within 30 days answers `already_listed`.
- **G19** — **Unsubscribe**: every lead marketing or progress e-mail carries a link with a signed, non-expiring token;
  `GET /api/public/unsubscribe?token=` shows a confirmation page and `POST /api/public/unsubscribe` withdraws the
  marketing and progress consents (times kept) and writes a `consent` lead event.
- **G20** — **Site events** (`POST /api/public/events`): batched, allow-listed names (the LANDING §8 visitor events),
  allow-listed property keys, values truncated, no IP address stored; the console funnel (G12) shows the visitor steps
  per period and language from them.
- **G21** — **Sign-up** (`POST /api/public/signup`): clinic name, owner names, work e-mail, mobile, password (§6 rule 7
  plus the weak-password list), country, city, specialty (*available* or *partial* only), terms and privacy acceptance
  (version), bot check. An e-mail of an existing user answers `sign_in_instead` (nothing more); otherwise a PendingSignup
  is stored (an earlier pending one for the e-mail is replaced) and a single-use link valid 24 hours is e-mailed in the
  chosen language; `POST /api/public/signup/resend` sends a new link. `POST /api/public/signup/verify` with a valid
  token provisions the clinic through §25 rule P15 as a **trial** with the chosen specialty as primary, the owner's
  password from the sign-up (no set-password e-mail), `signup_at`, a lead with source `trial` linked to it (G9), deletes
  the PendingSignup and answers with the login payload (cookie session, §6 rule 14). A used or expired token is refused;
  a token whose clinic already exists answers `already_verified`. *v1.47*: the form also asks *Do you also treat
  patients?* (Yes / No, nothing preselected, required on the page; `owner_is_provider`, a strict yes / no, optional in the
  API for older pages), stored on the PendingSignup (`owner_is_provider`, Boolean, default false) and passed to P15 (§5 SR8).
- **G22** — **Onboarding checklist** (`GET /api/v1/onboarding`, Owner and Admin): items computed from the clinic's data
  — profile (logo or VAT number), working hours on at least one day, at least one room, at least one active service of
  the clinic's own (added, renamed or priced differently from the seeded default list, which every clinic starts with),
  another staff member (active or invited), billing settings saved (a recorded save), a messaging channel connected (optional), first
  patient, first appointment — each with its screen; `POST /api/v1/onboarding/hide` sets `onboarding_hidden_at`, allowed
  once every required item is done. *v1.47*: it is the *Finish setup* list of §5 SR1 and SR7, for **every** clinic (not
  only sign-ups): **required** — a provider, each provider's consultation fees, the billing settings confirmed
  (`billing_confirmed_at`, not the audit trail) and working hours in every active branch; **recommended** — profile,
  rooms, services, staff, messaging, first patient, first appointment. The answer adds `ready` and, per item, `blocks`
  and `missing`; `hidden` holds only while ready; `hide` as before (409 `errors.onboarding_incomplete` while not ready).
- **G23** — The first appointment booked in a clinic sets `first_appointment_at` once; the funnel reports minutes from
  `signup_at`.
- **G24** — **Public site**: a static bilingual site (Arabic at `/`, English at `/en/`) built from snapshots of G14's
  reads; brand name, addresses and contacts from configuration; legal pages marked *pending legal review*; a build check
  fails on the LANDING §14 claims guardrail phrases.
- **G25** — CORS for `/api/public/*` allows the public site's origin (`PUBLIC_SITE_URL`) and the app's origin; the
  routes are outside the clinic and platform realms and need no token.
- **G26** — `SIGNUP_ENABLED=false` turns sign-up off (the endpoints answer 404 and the site shows *Book a demo* only).

```
GET    /api/public/specialties | /plans | /challenge
POST   /api/public/specialty-requests | /demo-requests       # bot check, limits, no echo (G15–G18)
GET    /api/public/unsubscribe ; POST /api/public/unsubscribe # G19
POST   /api/public/events                                     # G20
GET    /api/public/signup                                     # G21 — the terms version the page sends back (404 when off)
POST   /api/public/signup | /signup/resend | /signup/verify   # G21
POST   /api/public/invitations/accept                         # §6 rule 25
GET    /api/v1/onboarding ; POST /api/v1/onboarding/hide      # G22 (Owner, Admin)
```

### The Doctor's Journey — Experience (*v1.28*, feature 033)

The journey of G24 becomes the owner's "Meet your clinic before you create it": a dark stage for the journey scenes
(greeting, explorer, specialty, workspace, tour) and the light token set for the content sections (specialties,
security, pricing, FAQ, legal). Design source: `docs/saas-docs/LANDING_PAGE_SPEC.md` §4–§5, §12, §15.

- **G27** — **Freshness**: every registry write (region, specialty, status) and every public-plan write clears the
  public catalogue cache; the public reads carry `Cache-Control: public, max-age=60, stale-while-revalidate=300`. The
  journey reads the registry live (after the browser is idle or at the first interaction, 4-second limit, shape check)
  and keeps its build snapshot on any failure; static pages, the sitemap and pricing stay on the snapshot until the
  site is rebuilt.
- **G28** — **Honest workspace**: a coverage line may carry a key from a fixed list — *appointments, patients, visits,
  intake, dental_chart, perio, treatment_plans, documents, billing, insurance, messaging, follow_ups, reports* — each
  tied to a module; an included keyed line whose module is a specialty module requires that module in the specialty's
  module keys (console writes are refused otherwise). The label card's "N workflows" and the workspace scene's cards
  come only from **included** coverage lines (keyed lines first in the fixed order, then the others); a count of zero
  is not shown; not-yet lines of a partial specialty are listed after the scene.
- **G29** — **Explorer**: a layered, original 2.5D drawing (never mirrored in Arabic) beside the regions as buttons —
  the equal keyboard and screen-reader path. A region is placed by its `anchor_key` (one of *head, brain, ent, eyes,
  face, mouth, teeth, gums, jaw, chest, lungs, abdomen, kidneys, pelvis, joints, skin, whole*, or none = button only).
  Hover or focus shows a label card (specialties, status in words, "N workflows"); choosing a region zooms within 600 ms
  (body → head → the dental arch) and lists its specialties; Escape or *Zoom out* steps back. Reduced motion shows every
  state at once. The scenes load only after the visitor starts exploring; the home page's JavaScript stays within 90 KB
  gzip (build-checked) and the greeting text remains the largest first paint.
- **G30** — **Events**: the site events of G20 add `body_zoom_out`, `workspace_card_opened`, `workspace_build_skipped`
  and `journey_back` (props `card`, `depth`, `skipped`, `stage`); the funnel adds the steps *explored*
  (`body_region_selected`) and *proof completed* (`demo_completed`). Hover is never tracked.
- **G31** — **Real screens**: the tour's screenshots are captured only from the fictional demo clinic (its *showcase*
  story: a full periodontal exam, an accepted phased plan, an invoice with an insurer share, an open visit with intake),
  in Arabic and English, desktop and phone; they are encoded within a size budget, listed in a manifest the tour reads,
  and captioned as a fictional demo clinic; a missing image falls back to the drawn screen marked *Illustrative*.
- **G32** — **Catalogue**: the registry seed adds the common specialties that are not built yet as *requested* (with
  their regions and anchors) and keyed coverage for the dental specialties; it never changes an existing row except to
  fill an anchor that is still empty or coverage that is still empty.

*v1.32, feature 036 — the body figure* (owner 2026-10-22: Human Atlas, MIT, as the reference for the look; nothing of
its code, models or data is used):

- **G33** — **Layered figure**: the explorer's body depth draws original vector anatomy generated in code (no traced,
  stock or atlas artwork) in three layers — the skin (the body outline), a simplified skeleton, and the organs. The
  organs are the selectable shapes of G29: brain → `brain`, heart → `chest`, lungs → `lungs`, liver, stomach and
  intestines → `abdomen`, kidneys → `kidneys`, bladder → `pelvis`, the large joints → `joints`; the head depth keeps
  eyes, ears and nose, face and mouth, and the mouth depth keeps the dental arch. Anchor keys, the button list, the
  label cards, the zoom and the tracked events are unchanged. A *Skin / Skeleton / Organs* view switch (one choice of
  three as a radio group, *Organs* by default, shown at body depth only, keyboard reachable, not tracked) brings one layer forward and
  dims the others; it changes only the drawing. *Skin* also lights the `skin` region as G29's skin overlay does. Small
  organs keep a pointer target at least as large as G29's shapes. The figure is never mirrored in Arabic.
- **G34** — **Calm and light**: the heart beats about once a second and the lungs breathe about every four seconds
  for at most five seconds when the body view appears and again while the visitor points at them or focuses their
  button (WCAG 2.2.2), only when the visitor has not asked for reduced motion; reduced motion shows a still figure. The figure stays inside
  G29's budgets (home page JavaScript ≤ 90 KB gzip, every on-demand chunk ≤ 35 KB, build-checked) with a target of
  ≤ 15 KB gzip for the explorer chunk; its new colours are stage tokens with at least 3:1 contrast against the stage.

---

## 27. Specialty Modules — Dermatology (beta)

*v1.34, feature 038 — the second specialty.* The core stays specialty-agnostic (PRODUCT_VISION §7.1); a specialty module
adds its own records, screens, catalogue and prints through the existing seams. **Provisional choice** (owner review
pending): dermatology, ranked first by fit with the core because no pilot demand exists yet (PRODUCT_VISION §7.3). The
module ships as **beta**: the platform owner gives the specialty to design-partner clinics; it becomes *available* (and
selectable at self-service sign-up) only after their acceptance walk.

### 27.1 Module, specialty and catalogue

- **DM1** — Module `derm.chart` (kind *records*, specialty `dermatology`) owns the permission resource `derm_chart`. A
  clinic is entitled under §25 P32: it holds the dermatology specialty and its plan (or an override) includes the key.
  Not entitled: the clinic app shows no dermatology screen; reads of existing records still answer, every write answers
  403 `errors.module_not_entitled`.
- **DM2** — The registry entry `dermatology` (region `skin`) moves from `requested` to `beta` with `module_keys`
  `['derm.chart']` and included coverage lines (body map; lesion follow-up and photographs; biopsies and results;
  procedures, settings and courses; consent and printouts). A deploy changes only an entry that is still `requested`
  with empty coverage — an operator's edits are kept. §26 G24: sign-up offers only `available` / `partial`.
- **DM3** — When an organisation gains the dermatology specialty (console, provisioning), its dermatology catalogue
  entries (common ICD-10-CM L00–L99 diagnoses, D22/D23/C43/C44 skin neoplasms, frequent symptoms and signs) and
  starter services (bilingual, price 0) are inserted once — never duplicated, never overwriting the clinic's edits.
  Clinics without the specialty receive none.

### 27.2 Entities (own tables; every row carries `organization_id` under forced row-level security)

| Entity | Key fields |
|---|---|
| `DermLesion` | patient, per-patient `number` (unique per patient, never reused), `body_site` (British Association of Dermatologists' body-site code), `side` (left / right / midline / none), `view` (front / back), marker position on the view, `lesion_type`, `size_mm` (0.1–999.9), `colour`, `border`, `distribution`, `note`, `status` (active / resolved / excised) + `status_on`, `warning_abcde`, `clinical_concern`, first visit, recorder, soft delete |
| `DermLesionObservation` | lesion, visit (optional), `observed_on`, `size_mm`, `asymmetry` / `border_irregular` / `colour_varied` / `diameter_6mm` / `evolving` (yes / no / not_assessed), `dermoscopy_note`, `note`, recorder |
| `DermLesionPhoto` | lesion, patient document (category `photo`, unique), observation (optional) |
| `DermBiopsy` | lesion, visit, visit procedure (optional), `taken_on`, `method` (shave / punch / incisional / excisional), `laboratory`, `specimen_label`, `status` (awaiting_result / resulted / cancelled), `cancel_reason`, diagnosis (catalogue item or text), `margins` (clear / involved / not_stated), `resulted_on`, report document, `patient_informed_on` + `patient_informed_how` (in_person / phone / message) |
| `DermProcedureSettings` | visit procedure (unique), `kind` (laser / cryotherapy / injection), validated settings, treated lesions |
| `DermPhotoConsent` | patient, `clinical_record` / `teaching` / `publication` (yes / no each), `consented_on`, `verbal`, signed copy (document), `withdrawn_on`, recorder |

No core table gains a dermatology column: a specialty keeps its data in its own tables (PRODUCT_VISION §7.1).

### 27.3 Rules

- **DM4** — Numbering: a lesion takes the patient's next number (max + 1 under a row lock); resolved, excised and deleted
  lesions keep theirs. A lesion may be deleted only on the day it was created and only while it has no observation,
  photograph, biopsy or treated procedure; otherwise it is resolved.
- **DM5** — Warning signs: `warning_abcde` is true when the latest observation answers yes to asymmetry, irregular border,
  colour variation or evolving, or `diameter_6mm` yes, or `size_mm` ≥ 6; it is recomputed on every observation and
  cleared by a biopsy result. `clinical_concern` is set and cleared only by a doctor. Either flag marks the lesion on the
  map, in the list and in the hub summary.
- **DM6** — Photographs are uploaded through the documents module (§16 size, type and privacy rules; category `photo`; the
  visit when taken in one) and linked to the lesion; reading one is a sensitive read (§17). Adding a photograph needs a
  current consent with `clinical_record` yes, or the uploader confirms verbal consent, which records a consent
  (`verbal`, clinical record only) by that user. A withdrawn consent blocks new photographs; existing ones stay in the
  record. *v1.61.2* (audit C4-15, decision D11): a **recorded refusal** (the latest consent says clinical record no) also blocks new photographs - the
  verbal tick of an upload cannot override it (409 `errors.photo_consent_refused`); only a new consent (written or verbal, with who and when) lets photographs in
  again. A patient with no consent on file can still be photographed on the verbal tick.
- **DM7** — Biopsy loop: a biopsy `awaiting_result`, or `resulted` with no `patient_informed_on`, is a follow-up row
  (source `biopsy`). One awaiting its result more than 14 days after `taken_on` is an alert (`biopsy_overdue`, warning)
  for its recorder and for Owners / Admins. A result clears the lesion's `warning_abcde`; `excisional` with `clear`
  margins marks the lesion `excised`. Cancelling needs a reason. *v1.61.2* (audit CLN-10, decision D10): the follow-up row **and the alert stay open
  until `patient_informed_on` is recorded, whatever the result** - a recorded result not yet told is an alert too (`biopsy_overdue` with the wording *result
  recorded, patient not told*) once the result is 2 days old, at once when the biopsy was already overdue.
- **DM8** — Procedures and courses: dermatology services are ordinary services (§12); a visit procedure may carry
  `DermProcedureSettings` (laser / light: device, wavelength nm, fluence J/cm², spot mm, pulses, area; cryotherapy:
  cycles, freeze seconds; injection: product, dose or units, sites) and treated lesions. Courses are treatment plans
  (§11) with one planned procedure per session; nothing in plan or billing rules changes.
- **DM9** — Hub, timeline and visit: the patient summary gains `skin` (active / flagged counts) for `derm_chart:read`;
  the timeline lists lesion creation, observations with photographs, biopsies and results; the visit page gains a
  *Skin* step (body map) for entitled clinics; the patient hub a *Skin* tab.
- **DM10** — Prints (§16 report documents, both languages, right-to-left in Arabic): the lesion summary (letterhead,
  patient, body map with markers, lesion details, latest observation, chosen photographs, biopsy results) and the photo
  consent form (three choices, the note that a published image may not be withdrawable, signature lines).
- **DM11** — Lifecycle: the new tables are exported with the clinic (§25 L1–L4) and deleted with it (L5–L10); the
  clinical FHIR export (§10 X-rules) does not include them in this version.

### 27.4 Endpoints (all under `authenticate`, validated, audited; writes refused for support sessions)

| Method & path | Permission |
|---|---|
| `GET /patients/:patientId/skin` — lesions with latest observation, flags, consent state | `derm_chart:read` |
| `POST /patients/:patientId/lesions` · `PATCH /derm-lesions/:id` · `DELETE /derm-lesions/:id` | `derm_chart:write` |
| `GET /derm-lesions/:id` — observations, photographs, biopsies, procedures | `derm_chart:read` |
| `POST /derm-lesions/:id/observations` | `derm_chart:observe` |
| `POST /derm-lesions/:id/photos` (multipart) | `derm_chart:observe` (+ `documents:upload`) |
| `DELETE /derm-lesions/:id/photos/:photoId` (unlink) | `derm_chart:write` - *v1.63.17* (DOC-02, audit T2-3): an assistant adds photographs (observe) but only a doctor, Owner or Admin unlinks one |
| `POST /derm-lesions/:id/biopsies` · `POST /derm-biopsies/:id/result` · `/notified` · `/cancel` | `derm_chart:write` |
| `GET` / `PUT /procedures/:procedureId/derm-settings` | `derm_chart:read` / `derm_chart:write` |
| `GET /patients/:patientId/photo-consents` · `POST` same · `POST /derm-photo-consents/:id/withdraw` | `derm_chart:read` / `derm_chart:observe` |

### 27.5 Permissions (§20 rows)

| Resource : action | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|
| `derm_chart:read` | ✓ | ✓ | ✓ | ✓ | — | — |
| `derm_chart:write` (lesions, biopsies, settings, clinical concern) | ✓ | ✓ | ✓ | — | — | — |
| `derm_chart:observe` (observations, photographs, consent) | ✓ | ✓ | ✓ | ✓ | — | — |

---

## 28. Prescriptions

*v1.51, feature 053.* Prescribing is clinical work in scope; sending a prescription to a pharmacy, national
e-prescription platforms, insurance claims and controlled drugs stay out (§23). The rule content (drug list, sets, the
safety table, doses) ships for review by a named clinician before release (owner item, `docs/todo-later.md` *053*); the
platform can pause the module with its global flag until then. Rules marked *(1b)* are built by the feature's phase 1b;
phase 1a (drafts, issue, safety, print, catalogue, the visit section, licences) is the rest. *1.51 addition (phase 1b,
2026-10-28)*: the *(1b)* rules are built as written; the sentences marked *Built in phase 1b* record how (no earlier rule
changes).

### 28.1 Module and entities

- **RX1** — Module `core.prescriptions` (kind *records*, specialty core) owns the resources `prescriptions` (read, write,
  print) and `drug_catalog` (write); every plan carries it (§25 P31–P33), with a global feature-flag row (on). Not
  entitled: no prescription screen; reads still answer; writes 403 `errors.module_not_entitled`.

| Entity | Key fields |
|---|---|
| `DrugCatalogItem` | `seed_key`, `generic_name` (Latin INN) / `generic_name_ar`, `brand_names`, `search_text`, `form`, `strength` (+ `strength_mg`, `strength_per_ml`), `route`, `atc_code`, default dose / unit / frequency / days / directions EN-AR, `max_daily_mg_adult`, `min_age_years`, paediatric mg/kg limits, `safety_classes`, `pregnancy` (none / caution / avoid), `controlled`, `is_system`, `is_active` |
| `Prescription` | branch, patient, visit (required), prescriber, `status` (draft / issued / cancelled), `number`, `verification_code`, `issued_at`, cancel fields, `supersedes_id`, `payment_route` (cash / insurance), `coverage_snapshot`, `patient_age_months`, `weight_kg` / `weight_on`, `allergies_snapshot`, `allergy_status_snapshot` *(1b)*, `prescriber_snapshot`, `print_language`, `notes`, `safety_acknowledgements`, `deleted_at` (drafts) |
| `PrescriptionItem` | `position` (1–10), catalogue entry (optional) + snapshots (generic names, form, strength, route, classes), `dose` + `dose_unit`, `frequency` (once_daily, bid, tid, qid, q4h, q6h, q8h, q12h, at_bedtime, stat), `prn` + `prn_reason`, `duration_days` (1–90), `quantity` + `quantity_unit`, `mg_per_kg`, directions EN / AR, `substitution_allowed`, `indication` |
| `PrescriptionDiagnosis` | prescription, visit finding (kind diagnosis), snapshot `code`, `name`, `name_ar` |
| `PrescriptionSet` *(1b)* | owner user (none = clinic-wide), `name` / `name_ar` (one at least), `diagnosis_codes` (≤ 20), `items` (1–10, validated JSON lines — a catalogue entry by `drug_catalog_item_id` or `drug_seed_key`, or a typed drug by name and form; with `dose`, `dose_unit`, `frequency`, `duration_days`, `prn` / `prn_reason`, `mg_per_kg`, directions EN / AR — what a line leaves out comes from the entry's defaults), `seed_key`, `position`, `is_active`, `created_by`, soft delete |

Database CHECKs: a draft has no number, verification code or `issued_at`; an issued or cancelled prescription has all
three; a cancelled one has its reason and time; `position` 1–10, `dose` > 0, `duration_days` 1–90.

### 28.2 Rules

- **RX2** — **When**: a draft is created, edited and issued only in a visit that is In-progress, or Completed on the same
  day in the organisation's time zone; a reopened visit (§9 rule 25) counts as In-progress. Otherwise 409
  `prescription.visit_closed`. Writes follow §6 rule 35 (the member's branches; another branch → 404).
- **RX3** — **Who**: the Doctor writes on visits they provide (scope own); Owner and Admin on any visit. **Issuing** needs
  the signed-in user to be a provider (`is_provider`) with a `license_number` — else 403 `errors.providers_only` /
  `prescription.license_required`; drafts may be saved without a licence. The issuer becomes the prescriber.
- **RX4** — **Several per visit**; each is numbered on its own.
- **RX5** — **Diagnoses**: only diagnosis-kind findings of the same visit can be linked (else 422); the visit's confirmed
  primary diagnoses are pre-selected; the code and names are copied on the link. A finding removed later is dropped from a
  draft; an issued prescription keeps its copy. An insurance-route prescription without a diagnosis gets a caution.
- **RX6** — **Items**: 1–10. From the catalogue (active, not controlled) or typed (generic name, form, strength); name,
  form, strength, route and classes are copied, so catalogue edits never change a prescription. `duration_days` is required
  unless the frequency is `stat`; `prn_reason` is required with `prn`. The quantity defaults to `quantityFor(dose, frequency,
  days, form, strength)` (`shared/dose.ts`, mirrored in the client) and may be changed.
- **RX7** — **Issue**: compare-and-set from `draft` (0 rows → 409 `stale_update`); then, in the same transaction, the number
  `RX-YYYY-NNNNN` (yearly per organisation, the year of `issued_at` in the organisation's time zone) and an 8-character
  verification code (Crockford alphabet, unique per organisation); then the snapshots: age in months, weight and its date
  when known or used, allergies and *(1b)* their status, coverage (insurer, member number, policy, card expiry) on the
  insurance route, prescriber name / specialty / licence. The payment route defaults from the patient's current coverage
  file type.
- **RX8** — **Immutable once issued**: no edit (409 `prescription.not_draft`). *Cancel* needs a reason (3–300) and records
  who and when; the number is never reused; a reprint carries "CANCELLED". *Correct* (only inside RX2) cancels it and opens
  a draft copy linked by `supersedes_id` in one step. A draft can be discarded (soft delete). Transitions: draft → issued,
  issued → cancelled, draft → discarded; nothing else. A cancelled visit (§9) discards its drafts; its issued
  prescriptions stay, marked "visit cancelled".
- **RX9** — **Safety warnings** (`shared/prescription-safety.ts`, mirrored in the client, one published table, parity-tested
  against one fixture): each draft answer carries `warnings` — `{ key, severity (info / caution / high), item, rule,
  params }` — from the patient's allergies (folded Arabic / English terms → drug classes), chronic conditions, current
  medications, the pregnancy flag *(1b)* and the chronic-condition text, age, weight *(1b)*, the other items and the
  patient's **running courses** (issued, not cancelled, `issued_at` + longest `duration_days` ≥ today). Examples (review
  pending): allergy class match → high, a cross-reacting class (penicillin allergy → cephalosporin) → caution; warfarin or a
  DOAC with metronidazole, miconazole oral gel or an NSAID → high; antiplatelet, methotrexate or lithium with an NSAID →
  high; ACE inhibitor / ARB / diuretic with an NSAID → caution; clarithromycin or erythromycin with a statin → high; kidney
  disease, peptic ulcer or bleeding disorder with an NSAID → high; asthma with an NSAID → caution; liver disease with
  paracetamol → caution; heart valve or prosthesis → info (consider prophylaxis per guideline); a tetracycline under 8
  years or in pregnancy → high, another drug marked *avoid* in pregnancy → high, *caution* → caution; two drugs of one
  class, or a class the patient is already on a running course of → high; a daily total above the adult maximum, an age
  under the entry's minimum → high; an entry with no adult maximum → info; unknown allergy status → caution *(1b)* (before
  1b: an empty list → info); a typed drug → info "not checked"; an expired card on the insurance route → caution (cash
  suggested). *Built in phase 1b* (the fixture `prescription-safety-reference.json` holds a case for each): `allergy_unknown`
  — an empty list whose status is not `none_known` → caution (replaces the 1a info `no_allergies`, kept as a rule name for
  prescriptions issued before); the dated pregnancy flag or the chronic-condition text both make a pregnancy (the warning
  names the text entry, or the flag); a *Pregnant* flag recorded more than 42 weeks (294 days) ago is ignored and
  `pregnancy_confirm` (info) asks to confirm it (breastfeeding has no expiry); for a child (RX14) — `weight_missing` /
  `weight_stale` (caution, once, when a line is dosed by weight and no weight of the last 30 days is known),
  `paed_dose_range` (one dose's mg/kg outside the entry's range), `paed_daily_max` (the day's mg/kg above the entry's daily
  maximum) and `paed_single_max` (one dose above the adult single dose) → high; the adult daily maximum is checked from 12
  years (and for an unknown age).
- **RX10** — **Acknowledgement**: issuing with a high warning needs its key in `acknowledged` (one *Issue anyway* click;
  an optional reason ≤ 300) — else 409 `prescription.warnings_unacknowledged` with the current list and the missing keys.
  Caution and info need nothing. What was shown, what was acknowledged and the reason are stored and audited.
- **RX11** — **Refused outright** (never a warning): no items (422 `prescription.no_items`); a controlled or deactivated
  catalogue entry, or a typed name equal (folded) to a controlled entry's generic name (409 `prescription.drug_unavailable`
  with the positions); a patient who is inactive or deceased (409 `prescription.patient_inactive`); RX2 / RX3 failures.
- **RX12** — **Controlled drugs** carry `controlled`; they are never offered or issued here (the picker shows a hint to the
  national controlled-drug platform). The seeded lists contain none.
- **RX13** — **Catalogue**: one per organisation, readable by prescribers (`prescriptions:write`) and editors. Starter
  entries (dentistry family, 30 generics, `seed_key` `dental:<slug>`) are inserted once per clinic holding a dental
  specialty through the specialty seeders (§27 DM3 seam — several seeders may share a specialty) — never duplicated, never
  overwriting edits; seeded rows keep generic name, form, strength and route (422 `drug_catalog.identity_locked`); entries
  are deactivated, never deleted (`drug_catalog:write`, Administration → *Drug list*). The 10 most-used entries of the
  last 180 days are offered on focus, filled with the rest of the active list.
- **RX14** — **Child dosing** *(1b)*: a patient under 12 years at the visit date is dosed by weight: the latest intake
  weight (§9 rule 17) of the last 30 days is used and copied (older or none → caution with *Record weight*); `doseFromWeight`
  gives mg from mg/kg, shown in mL for liquids rounded to 0.5 mL and capped at the adult single dose; a mg/kg dose outside
  the entry's range or above its daily maximum → high. *Built in phase 1b* (`shared/dose.ts`, mirrored in the client,
  fixture `dose-reference.json`): `isChild` (whole years at the visit date under 12; an unknown age is never a child),
  `weightFresh` (recorded at most 30 days ago), `defaultMgPerKg` (the top of the entry's per-dose range, never above its
  daily maximum spread over the day's doses — review pending), `doseFromWeight` (mg = weight × mg/kg, capped at
  `paed_max_single_mg`; a liquid with a known strength in mL rounded to 0.5, never above the cap after rounding, never below
  0.5 mL; anything else in mg). The server doses again the catalogue lines of a set or a repeat for a child weighed in the
  last 30 days (the line's mg/kg, else the starting one; the quantity follows); for a drug picked by hand the editor's hint
  offers *Use weight dose*. `GET /encounters/:id/prescriptions` answers `dosing` `{ age_years, child, weight_kg, weight_on,
  weight_age_days, weight_fresh }`; a draft's lines carry `mg_per_kg` and `limits` (`strength_mg`, `strength_per_ml` and
  the four paediatric limits of the entry). *Record weight* takes the doctor to the visit's intake card. The weight and its
  day are copied at issue only when recent.
- **RX15** — **Print** (§16 report documents, light): A5, or A4 by `Organization.prescription_paper_size`; headings in
  both languages, the page direction of `print_language` (the patient's preferred language unless changed); letterhead
  (logo, clinic names, clinic licence, branch address and phone); "℞ Prescription / وصفة طبية", number and date; patient
  (name, file number, age, gender, ID when set, weight when used); insurance box on the insurance route; ICD-10 diagnoses;
  allergies ("None known" / "Not recorded" / the list); numbered items — Latin generic name, form, strength; dose ·
  frequency · days · quantity; PRN reason; "Do not substitute" when set; directions in the print language; notes;
  prescriber name, specialty and licence with signature and stamp boxes; a QR code of "RX-… · code". Report kind
  `prescription` (Prescriptions Print); *Save to documents* files it in category `prescription`. The letterhead travels
  with the visit's prescription list and a single prescription's answer, so a doctor without Organization Read can print.
- **RX16** — **Front desk** *(1b)*: Prescriptions Print without Read (the Receptionist) reaches only **issued**
  prescriptions of visits dated today in her branches (else 404); the Today card, waiting table and appointment dialog show
  *Prescription ready* with *Print* and *Send*. The Assistant reads and prints. *Built in phase 1b*: `GET
  /prescriptions/:id` needs Prescriptions Read or Print; without Read the prescription must be `issued`, its visit's
  `encounter_date` the organisation's today and its branch one the member works in (§6 rule 35) — else 404, never revealed (a
  draft, a cancelled one, yesterday's, another branch's). The Today card field `prescriptions_ready` (`[{ id, number }]` of
  the card's visit's issued prescriptions, or `null`) is filled for Prescriptions Print holders only — without Read for
  today's cards only. *Print* and *Send* on the chip are two clicks from the board (SC-006).
- **RX17** — **Send to the patient** *(1b)*: through §13 manual messages (Prescriptions Print + Messages Send; issued
  only; consent, contact, channel and limits as §13; a message row related to the prescription; audited). Template type
  `prescription` with `prescription_number`, `prescription_lines` (one line, items joined by " ؛ " — WhatsApp template
  parameters allow no line breaks), `verify_code` and `doctor_name`; seeded bilingual templates. No attachment or link.
  *Built in phase 1b*: `POST /prescriptions/:id/send` `{ channel? }` (WhatsApp when none is named) takes the clinic's
  default `prescription` template of that channel in the prescription's print language (else the other language) — none:
  409 `prescription.no_template`; a full reader sending a draft or a cancelled prescription gets 409
  `prescription.not_issued` (a print-only reader RX16's 404); then the §13 manual send (consent, recipient, the monthly
  allowance and rate limits; a queued `message` with `related_entity_type = prescription`, `template_type =
  prescription`, the rendered parameters for an approved WhatsApp template) — recorded by the message service as a
  `message` create (where it went, never the text); never in a support session. `POST /prescriptions/:id/send/preview` (the
  same permissions) answers the §13 preview (text, recipient, each channel's consent, contact and set-up) plus
  `template_missing`. `prescription_lines` = `formatPrescriptionLines` — "Amoxicillin 500 mg: 1 capsule three times a day
  for 5 days" / "Amoxicillin 500 mg: 1 كبسولة ثلاث مرات يوميًا لمدة 5 أيام" (Latin generic names and digits; "when needed" /
  "عند اللزوم" for a PRN line; no days for a single dose), every run of white space one space, lines joined by " ؛ ". The
  WhatsApp template's approval by Meta is the clinic's (owner item); until then WhatsApp reaches the patient only inside
  the 24-hour window — SMS and e-mail need none.
- **RX18** — **Sets** *(1b)*: personal (its owner, Prescriptions Write, ≤ 50 each) or clinic-wide (Drug Catalog Write);
  ≤ 10 items; sets whose `diagnosis_codes` match the visit's codes come first, then personal, then clinic-wide. Creating a
  prescription from a set copies its items; inactive or controlled entries are skipped with a note. Six clinic-wide starter
  sets are seeded insert-only with the dental list. *Built in phase 1b*: a set's code matches when the visit's diagnosis
  code starts with it (`K04` matches `K04.7`); another member's personal set answers 404 (never revealed), a clinic-wide
  write without Drug Catalog Write 403, a 51st personal set 422 `prescription_set.personal_limit`; a set's lines must name
  entries of the clinic's list (never a controlled one) or a typed drug with its form and regimen (400 otherwise). `POST
  /encounters/:id/prescriptions` takes one source — `items`, `set_id` or `repeat_of` (400 `prescription.one_source`); a set
  that is not the caller's or the clinic's, or switched off, answers 404 `prescription_set.not_found`; the answer lists the
  lines left out in `skipped` (`{ position, generic_name, reason: inactive | controlled | missing }`). The six starter sets
  (`seed_key` `dental:<slug>`, review pending): *After extraction* (ibuprofen, paracetamol, chlorhexidine 0.12 %), *Dental
  abscess* (amoxicillin, ibuprofen — K04.6, K04.7, K05.5), *Dental abscess — penicillin allergy* (metronidazole,
  paracetamol — the same codes), *Pericoronitis* (metronidazole, chlorhexidine 0.2 %, ibuprofen — no code until the review
  names one), *Dry socket* (ibuprofen, paracetamol, chlorhexidine 0.12 % — K10.3), *Child — after extraction* (paracetamol
  120 mg/5 mL at 15 mg/kg, ibuprofen 100 mg/5 mL at 10 mg/kg), inserted through the same dental specialty seeders. The
  editor's chips: matching first, one click makes the draft (panel → chip → *Issue and print* = 3 clicks, SC-001); *Save as
  my set* keeps a draft's lines as a personal set; Administration → *Prescription sets* keeps the clinic's.
- **RX19** — **Repeat** *(1b)*: a new draft in an open visit (RX2) of the same patient copies the items of an earlier
  prescription; checks run again, child doses are recomputed, diagnoses are not copied. *Built in phase 1b*: `repeat_of`
  names an issued or cancelled prescription (a draft or an unknown id 404; another patient's 422
  `prescription.repeat_other_patient`); the lines are copied without their quantity (worked out again), a catalogue entry
  switched off, made controlled or gone since is skipped with a note; the new visit's confirmed primary diagnoses are linked
  as for any new draft.
- **RX20** — **Patient hub**: the timeline lists issued and cancelled prescriptions (type `prescription`); *(1b)* the
  summary key `prescriptions` (last three, running courses) feeds the *Overview* card *Recent prescriptions* (*Print*,
  *Repeat* when the reader has an open visit with the patient) and the *On course: <drug> until <date>* chip of the hub
  header and the visit strip; nothing is written into `current_medications`. *Built in phase 1b*: the key answers `{
  recent (the last three issued or cancelled, with the prescriber and the drugs), on_course ([{ number, generic_name,
  ends_on }]), open_visit }` — `open_visit` is the newest In-progress visit of the patient the reader may prescribe in (a
  Doctor's own visits; any in the member's branches for Owner and Admin; `null` without Prescriptions Write); `null` for a
  patient with no prescription. A course runs through its last day (`issued_at`'s day + days − 1). The visit list answers
  `on_course` too (the visit strip's chip).
- **RX21** — **Allergy status and pregnancy** *(1b)*: `Patient.allergy_status` is `unknown`, `none_known` or `listed`
  (listed whenever allergies exist; `none_known` with allergies → 422; clearing the list returns to `unknown`); existing
  patients with allergies become `listed`. `pregnancy_status` (pregnant / breastfeeding) with `pregnancy_status_on` and an
  optional `pregnancy_due_on`, offered for female patients; a pregnancy recorded more than 42 weeks ago is ignored with an
  info "confirm". *Built in phase 1b* (`patient.rules.ts` `resolveAllergyStatus`, `checkPregnancy`): 422
  `patient.allergies_none_known_conflict`; an untouched `none_known` stays across other edits; a patient import sets
  `listed` for imported allergies. The pregnancy flag: female patients only (422 `patient.pregnancy_female_only`); a new
  flag is recorded on the clinic's today unless a day is given, never after today (400 `validation.future_date`); a due
  date for *Pregnant* only (422 `patient.due_date_pregnant_only`) and not before the recorded day (422
  `patient.due_before_recorded`); clearing the flag clears its dates; a gender changed away from female clears it. The
  allergy status is copied at issue (`allergy_status_snapshot`); the print's allergies line says "None known" (none_known),
  "Not recorded" (unknown, or a prescription issued before 1b without allergies) or the list.
- **RX22** — **Lifecycle and support**: the tables are exported with the clinic and deleted with it (§25 L-rules, class
  DELETE); the clinical FHIR export does not include prescriptions in this version. Support sessions may read but never
  create, issue, cancel, correct, discard or send a prescription (§25 P49 deny list).

### 28.3 Endpoints (all under `authenticate`, validated, audited)

| Method & path | Permission |
|---|---|
| `GET /drug-catalog?q=` (most used when empty; `all=true&status=` pages the whole list — inactive rows only for `drug_catalog:write`) | `prescriptions:write` or `drug_catalog:write` |
| `POST /drug-catalog` · `PUT /drug-catalog/:id` · `POST /drug-catalog/:id/activate` · `/deactivate` | `drug_catalog:write` |
| `GET /encounters/:encounterId/prescriptions` (the visit must be readable; answers `prescriptions`, `window_open`, `issuer`, `letterhead`; *(1b)* `dosing`, `on_course`) | `prescriptions:read` |
| `POST /encounters/:encounterId/prescriptions` — items, or `set_id` *(1b)*, or `repeat_of` *(1b)* — one source only (400 `prescription.one_source`); *(1b)* the answer's `skipped` | `prescriptions:write` |
| `GET /patients/:patientId/prescriptions` (issued and cancelled) | `prescriptions:read` |
| `GET /prescriptions/:id` | `prescriptions:read`, or `prescriptions:print` within RX16 *(1b)* |
| `PUT /prescriptions/:id` (`expected_updated_at`) · `DELETE /prescriptions/:id` — drafts | `prescriptions:write` |
| `POST /prescriptions/:id/issue` `{ acknowledged[], ack_reason? }` · `/cancel` `{ reason }` · `/correct` `{ reason }` | `prescriptions:write` |
| `POST /prescriptions/:id/send` `{ channel? }` *(1b)* — 201 with the queued message | `prescriptions:print` + `messages:send` |
| `POST /prescriptions/:id/send/preview` `{ channel? }` *(1b)* — the §13 preview + `template_missing`; never recorded | `prescriptions:print` + `messages:send` |
| `GET /prescription-sets?encounter_id=` · `POST` (`scope` personal / clinic) · `PUT /:id` · `DELETE /:id` (soft) *(1b)* | `prescriptions:write` (own) / `drug_catalog:write` (clinic-wide) — the service tells them apart |
| `GET /prescription-sets/manage` *(1b)* (the clinic-wide sets, switched-off ones too) | `drug_catalog:write` |

### 28.4 Permissions (§20 rows)

| Resource : action | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|
| `prescriptions:read` | ✓ | ✓ | ✓ | ✓ | — | — |
| `prescriptions:write` (draft, issue, cancel, correct, repeat, personal sets) | ✓ | ✓ | ✓ own | — | — | — |
| `prescriptions:print` (issued only: print, save, send) | ✓ | ✓ | ✓ | ✓ | ✓ (§20 note (g)) *(1b, built)* | — |
| `drug_catalog:write` (catalogue, clinic-wide sets) | ✓ | ✓ | — | — | — | — |

## 29. Visit Documents

### Visit responsibility, emergency takeover and financial approvals (policy amendment, 2026-12-04)

An appointment and its resulting visit form one care episode; direct walk-in visits are episodes without an appointment. Each episode has one current responsible receptionist and one current responsible clinical provider. Assignment supplements existing permissions and never grants a professional, clinical, financial, or branch entitlement. Existing Owners and Admins receive no episode-write bypass. Read access continues to follow the existing role and scope rules.

Every episode-scoped write must resolve its actual parent episode from the stored child record, then authorize the authenticated actor, existing action grant, active organization and branch membership, current responsibility, resource state, and expected revision in the same transaction as the write. Requests that cannot resolve a unique episode are denied. This rule covers bulk operations, imports, exports with side effects, child-ID routes, aliases, and background workers. Denial must happen before any mutation or external side effect.

Ordinary transfer is initiated by a currently responsible actor and requires explicit acceptance by the incoming eligible staff member. Acceptance updates responsibility atomically, records an immutable history entry, and invalidates pending offers and episode-bound capabilities. A prior assignee loses write authority immediately; authorship and performer fields remain unchanged.

An eligible provider in the same active branch may use a dedicated emergency takeover action for another provider's `in_progress` episode. It requires the takeover permission, the baseline permission for the requested clinical action, an explicit reason, confirmation, expected revision, and an idempotency key. It cannot target an arbitrary provider or reopen a completed/cancelled visit. Takeover changes the current clinical responsibility only; it preserves desk responsibility, original booking, historical performers, financial attribution, entitlements, signatures, and unrelated appointments. All affected concurrent writes serialize on the episode lock; stale or losing requests have no side effects.

Financial staff outside the episode team may decide only an immutable, exact financial request submitted by an authorized episode-team actor. Approval/rejection records actor, reason, expiry, and outcome; approval executes only the bounded approved effect once. It does not authorize direct invoice, payment, refund, credit, discount, settlement, or no-charge edits. Cash reconciliation remains an independent accounting action and must not invent patient payments.

Enforcement and emergency takeover remain disabled until every affected write path is covered, legacy attribution and episode backfill parity is verified, database row-level security and migration safety pass, and the integrated regression gates in `docs/agents/visit-responsibility-implementation-plan.md` pass. Unresolved historical episodes remain read-only pending an audited assignment; no historical authorship or responsibility may be inferred.

*v1.63.14* - the clinic tester's notes of 2026-11-05 (item 5: *sick leave, review notice, medical report, and a detailed doctor's report with procedures and attachments*) and the owner's go of the same day. The visit already prints a
summary (§9, report kind `visit`, FR-084); this section adds **three documents a patient takes away**: a **medical report** (*issued*: numbered, signed by the doctor, immutable - like a prescription, §28), a **review notice** and a **detailed doctor's
report** (both *printed from the visit's live data*: nothing is recorded but the print). **The sick leave is not built and waits for counsel** (owner's decision of 2026-11-06, VD8): off for clinics in Saudi Arabia, and elsewhere only if a lawyer agrees.
**The wording of the medical report is a legal text the clinic's counsel has not yet reviewed**: it lives in editable templates and every print carries a "sample" mark until the Owner confirms it (VD7).

### 29.1 Module, entities and cited facts

- **Medical rest recommendation templates (feature 077).** The Owner can inspect and select clinic-scoped templates grouped by country and document type. The first catalog covers Egypt and Saudi Arabia with standard and patient-copy layouts for the existing medical rest recommendation. Every entry states its purpose, required information and country-specific use notes. Countries without a catalog entry cannot issue this document until an appropriate template is reviewed and added. An ordinary clinic template must not be represented as statutory sick leave or as proof of official authority. Saudi use notes identify Sehhaty as the regular route; Egyptian notes explain that relevant rules refer to designated treatment facilities. See the [approved template plan and sources](agents/medical-certificate-templates-plan.md).
- Use the existing visit document scopes, audit and issue window. The assigned treating provider may issue the recommendation when both provider and clinic licence numbers are recorded. Store the inclusive start and end days, both on or after the encounter date, with a distinct `RR-YYYY-NNNNN` sequence. Issuance freezes the selected template metadata, bilingual wording, disclaimer, patient and letterhead details; later selection changes do not alter reprints. Existing cancellation and correction rules apply. Every reprint identifies cancellations. Print and Download PDF produce a bilingual, side-by-side A4 report with patient details, recommendation period, treating clinician and signature area. The PDF omits diagnosis, procedures and national ID.
- The review notice preview also offers Download PDF when a follow-up date is available. The existing print audit policy applies to both output actions.
- Staff with Visit Documents Print and Documents Upload can save a review notice or an issued medical rest recommendation as a PDF in the patient's Documents. The upload is filed under Report and linked to the originating visit.

- **VD1** - Resource `visit_documents` (read, write, print, wording, confirm) in the **essential** module `core.encounters` (every plan carries it; no feature switch). Support sessions may read but never issue, cancel or correct (§25 deny list, as prescriptions).

| Entity | Key fields |
|---|---|
| `VisitDocument` | branch, patient, visit (required), `kind` (`medical_report` / `medical_rest_recommendation`), `status` (`issued` / `cancelled`), `number` (`MR-YYYY-NNNNN` or `RR-YYYY-NNNNN`, yearly per organisation in its time zone), `issued_at`, issuer user + snapshots (name, specialty, licence), `wording_confirmed`, fixed `body_ar` / `body_en` for a medical report, `patient_id_number` snapshot for a medical report, or inclusive `rest_start` / `rest_end`, a `rest_letterhead` snapshot and a `rest_template_snapshot` for a medical rest recommendation, cancel fields (`cancelled_at`, `cancelled_by`, `cancel_reason`), `supersedes_id`, `created_at`. Only the medical rest recommendation has a rest period; **neither kind is statutory sick leave**. |
| `VisitDocumentTemplate` | per organisation and `kind` (`medical_report` / `review_notice`): `body_ar`, `body_en` (placeholders `{{patient_name}}`, `{{patient_id}}`, `{{doctor_name}}`, `{{clinic_name}}`, `{{date}}`, `{{follow_up_date}}` and, in the medical report's template only, `{{statement}}` - where the doctor's own text goes, mandatory in that template; **no leave or rest placeholder exists**), `is_seed`, `confirmed_at`, `confirmed_by`, `updated_by`, `updated_at` |

`Organization.visit_document_rest_template_id` stores the Owner's selected country-specific catalog entry. The catalog is resolved from the server-side organization country; selection requires `visit_documents:confirm` (Owner only), and every change is audited. `rest_template_snapshot` carries the chosen entry and exact bilingual wording/disclaimer used at issue so reprints are immutable.

Database CHECKs: an issued or cancelled document has its number and `issued_at`; a cancelled one has its reason, actor and time; the number prefix is `MR-` for a medical report and `RR-` for a medical rest recommendation.

- **Cited facts (to be verified with counsel and the ministries before go-live; not legal advice)**: the Ministry of Health runs an **official electronic sick-leave service** - [moh.gov.sa Sick Leaves](https://moh.gov.sa/en/eServices/Pages/Sick-Leaves.aspx) and
  [electronic sick leaves](https://moh.gov.sa/en/eServices/cards/Pages/electronic-sick-leaves.aspx) - which a health facility joins by registering on the *Seha* platform or by linking its own system, and the ministry has warned against fake sick leaves
  (jail and a fine of SAR 100,000: [Saudi Gazette](https://saudigazette.com.sa/article/649981/SAUDI-ARABIA/Health-Ministry-warns-of-SR100000-fine-for-fake-sick-leave), secondary). Commercial HR sites say an employer accepts a private facility's
  certificate only when it carries a verification code from the platform ([Qoyod](https://www.qoyod.com/en/templates/sick-leave-request/), secondary, not found in an official source).
  **The ministry's statement of 9 March 2025** ([MoH: *Warns Against Forgery Sick Leaves and Confirms Legal Penalties*](https://www.moh.gov.sa/en/Ministry/MediaCenter/News/Pages/News2025-03-09-001.aspx), primary, read 2026-11-06) says the regular way to obtain a sick leave is the
  *Sehhaty* platform, that the ministry periodically checks sick leaves against each beneficiary's medical record, and that issuing a forged medical report is a crime (up to one year in prison and a fine up to SAR 100,000). It does **not** say in so many words that a
  certificate printed by a clinic is invalid (a stricter reading is possible, and counsel decides which applies). Either way, **a clinic-printed "sick leave certificate" carries legal risk in Saudi Arabia**, which is why it is not built (VD8).
- **No verification code and no QR on any visit document (decision of 2026-11-06)**: a code or QR that nobody can check, on a medical document, can be read as official verification. The document **number** is the only identifier printed.

### 29.2 Rules

- **VD2** - **When**: a medical report is drafted and issued only in a visit that is In-progress, or Completed on the same day in the organisation's time zone (a reopened visit, §9 rule 25, counts as In-progress); otherwise 409
  `visit_document.visit_closed`. Writes follow §6 rule 35 (the member's branches; another branch 404). A review notice and a detailed report may be printed at any time the visit is readable.
- **VD3** - **Who issues**: the visit's **Doctor** (scope own) on visits they provide; Owner and Admin on any visit; **issuing needs a provider (`is_provider`) with a `license_number`** - else 403 `errors.providers_only` / `visit_document.license_required`;
  the issuer becomes the signer. Assistants and the Receptionist never issue. *Printing* an issued document (a copy for the patient) needs Visit Documents Print: the Receptionist reaches only **issued** documents of today's visits (as RX16).
- **VD4** - **Statutory sick leave: not built, waits for counsel** (see VD8). There is no `sick_leave` document kind or official issuance flow. The separate Egyptian medical rest recommendation follows the amendment above. When counsel allows statutory issuance for a country, it is a
  separate amendment with its own spec note.
- **VD5** - **Medical report** (`POST /encounters/:encounterId/visit-documents` `{ kind: 'medical_report', body }`): a free-text `body` the doctor writes (Arabic, English or both; at least one; 20-4000 characters) **prefilled from the visit** (complaint, diagnoses, procedures)
  as editable text - the doctor edits, then issues. It is the doctor's statement of what was found and done; the template only supplies the opening and closing lines around it (the statement goes in its `{{statement}}` slot; the text is rendered once at issue and fixed, in both languages - a statement written in one language stands in both framings). The patient's **national ID number** is printed when the patient has one (employers and insurers ask for it) and the
  line is left out when not; the diagnosis is part of the doctor's text, so the doctor decides what to disclose. **A medical report can never serve as a sick leave**: it has no rest-days or leave field, the seeded wording grants no leave, and every print carries a fixed line in both languages
  (not editable, not part of the template) - *This is a medical report. It is not a sick leave and does not grant leave from work* / *هذا تقرير طبي وليس إجازة مرضية ولا يمنح إجازة من العمل*. A body that tries to carry a rest period is the doctor's own text and the fixed line still prints.
- **VD6** - **Review notice** (*no record*): `GET /encounters/:encounterId/visit-documents/review-notice` returns what the print needs - the follow-up date and reason of the visit (§9 rule 20; else the earliest booked appointment of the patient after the
  visit; else none and the print is refused with 409 `visit_document.no_follow_up`), the doctor, the clinic - and the page prints the template wording. Nothing is numbered or stored; each print is audited.
- **VD7** - **Wording and counsel**: the two templates are seeded per organisation (insert-only) with **neutral, factual wording** and `confirmed_at` empty. Owner and Admin edit them (Administration > *Document wording*, both languages, a live preview with sample data);
  **only the Owner confirms** ("I confirm this wording has been reviewed"), which stamps `confirmed_at` / `confirmed_by`; **editing a confirmed template clears the confirmation**. Until the medical report's template is confirmed, every medical report **issued and
  printed from it carries the watermark *Sample - wording not confirmed*** (the §28 report watermark) and `wording_confirmed = false` is kept on the document, so a document issued before the confirmation keeps its mark on reprint while later ones do not. Issuing stays
  allowed meanwhile (a clinic can test the flow); the unconfirmed state is shown on the issue dialog and on the wording page. The review notice is a courtesy note and carries no mark.
- **VD8** - **The sick leave is not built** (owner's decision of 2026-11-06, on the planner's recommendation): **off for clinics in Saudi Arabia, and elsewhere only if a lawyer agrees**. The Ministry of Health's regular channel is the official *Sehhaty* platform (cited facts);
  this system does not call Seha or Sehhaty or issue statutory sick leave. Whether to link to the official platform, or to issue a certificate in another country, is a separate later decision; **the counsel question is in `docs/todo-later.md`**.
- **VD9** - **Print** (§16 report documents, light): A4, headings in **both languages** whatever the interface language (a medical document is shown to employers and insurers), letterhead (logo, clinic names, clinic licence, branch address and phone), the document title
  and number, patient (name, file number, ID number where VD5 allows, age, gender), the wording, the signer's name, specialty and licence with signature and stamp boxes - **no verification code and no QR** (see the cited facts; there is no public verification page either: a page showing a patient's data
  without sign-in is a separate decision, as for the ticket). A cancelled document reprints under the mark *CANCELLED*; "visit cancelled" is added when the visit was cancelled. Report kinds `medical_report`, `review_notice`, `detailed_report` (Visit Documents Print; `detailed_report`
  needs Encounters Read); each print is audited (the audit names the patient and the number, never the wording).
- **VD10** - **Detailed doctor's report** (*no record*; extends the visit report, FR-084): everything the visit summary holds plus **the procedures with tooth numbers, surfaces and dental kind**, the diagnoses with codes and certainty, the issued prescriptions, the plan items linked
  to the visit, the intake and the follow-up - **and the visit's attachments the doctor ticks** in the print dialog: **images** (JPEG, PNG) are embedded at the page width under their title, date and teeth, at most 10 and each under 5 MB; **PDF, TIFF and DICOM files are
  listed by name and date, never embedded**; a **private** document appears only when the printer can see it (§16 rule 5), and an archived one never. Money is never in this report. Only sections the printer may read are included (FR-085).
- **VD11** - **Immutable once issued; cancel and correct** (as RX8): no edit (409 `visit_document.issued`); *Cancel* needs a reason (3-300), records who and when, the number is never reused and a reprint carries *CANCELLED*; *Correct* (only inside
  VD2) cancels it and opens a new issue form prefilled from it, linked by `supersedes_id`, in one step. A cancelled visit (§9) leaves its issued documents in place, marked.
- **VD12** - **Where** (minimum clicks, §6a): one **Documents** button in the visit page's header and in each visit row of the patient hub opens a small menu - *Review notice*, *Medical report*, *Detailed report* - each opening its own dialog, with *Print* and *Save to documents*
  (report category `report`, §16) after issuing; the visit summary lists the issued documents; the patient timeline gets type `visit_document` (issued and cancelled); Administration gets *Document wording* (VD7). Sending a document to the patient by message is not built.
- **VD13** - **Lifecycle**: the tables are exported with the clinic and deleted with it (§25 L-rules, class DELETE); the FHIR export does not include them. Audit: issue, cancel and print are recorded by their own service (§17 rule 8).

### 29.3 Endpoints (all under `authenticate`, validated, audited)

| Method & path | Permission |
|---|---|
| `GET /encounters/:encounterId/visit-documents` (issued and cancelled of the visit; answers `window_open`, `issuer`, `letterhead`, `wording_confirmed` per kind) | `visit_documents:read` |
| `POST /encounters/:encounterId/visit-documents` (`kind: 'medical_report'`, `body`) - issues in one step | `visit_documents:write` |
| `GET /visit-documents/:id` | `visit_documents:read`, or `visit_documents:print` within VD3 |
| `POST /visit-documents/:id/cancel` `{ reason }` · `POST /visit-documents/:id/correct` | `visit_documents:write` |
| `GET /patients/:patientId/visit-documents` (issued and cancelled) | `visit_documents:read` |
| `GET /encounters/:encounterId/visit-documents/review-notice` | `visit_documents:print` |
| `GET /encounters/:encounterId/detailed-report` (sections the caller may read; attachments by id) | `encounters:read` |
| `GET /visit-document-templates` · `PUT /visit-document-templates/:kind` (clears the confirmation) | `visit_documents:wording` (Owner, Admin) |
| `POST /visit-document-templates/:kind/confirm` | `visit_documents:confirm` (**Owner only**) |

### 29.4 Permissions (§20 rows)

| Resource | Action | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|---|
| Visit documents | Read | ✅ | ✅ | ✅ (a) | ✅ | ❌ | ❌ |
| Visit documents | Write (issue, cancel, correct) | ✅ | ✅ | ✅ (a) | ❌ | ❌ | ❌ |
| Visit documents | Wording (edit the templates) | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Visit documents | Print (issued only) | ✅ | ✅ | ✅ (a) | ✅ | ✅ (g) | ❌ |
| Visit documents | Confirm wording | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |

The wording templates and their page are Owner and Admin only (`wording`); a Doctor's Write is for issuing; confirming is its own Owner-only pair. The resource therefore has five actions (`read`, `write`, `print`, `wording`, `confirm`).

### 29.5 Edge cases (§21 *Visit Documents*)

| # | Case | Expected |
|---|---|---|
| 1 | A doctor without a licence number issues a medical report | 403 `visit_document.license_required`; the form says to enter the licence in the profile |
| 2 | The patient has no ID number | The ID line is left out; the report still issues |
| 3 | A medical report is issued before the Owner confirmed the wording | It prints with *Sample - wording not confirmed*; after the confirmation new ones do not; the earlier one keeps its mark on reprint |
| 4 | The Owner edits a confirmed wording | The confirmation is cleared; the next issue is marked again |
| 5 | The visit has no follow-up date and no later booked appointment | The review notice is refused, 409 `visit_document.no_follow_up`, with *Book follow-up* offered |
| 6 | A medical report was issued by mistake | Cancel with a reason (it reprints *CANCELLED*) or *Correct*; the number is never reused |
| 7 | Issuing on a visit completed yesterday | 409 `visit_document.visit_closed`; the issued documents stay readable and printable |
| 8 | The detailed report has a private document and the printer cannot see it | The document is not offered and not printed; a PDF attachment is listed by name only |
| 9 | The Receptionist prints a medical report of yesterday's visit | 404 (VD3: today's issued documents only) |
| 10 | Someone wants a sick leave | Not built (VD4, VD8): no kind, no field, no menu item; the medical report carries no rest days and prints *This is a medical report. It is not a sick leave and does not grant leave from work* |
| 11 | A request names `kind: 'sick_leave'` or sends `rest_days` | 422 on the field `kind` (only `medical_report` is accepted); `rest_days` is not a known field and is ignored |

---

## Appendix A — Naming Conventions

| Element           | Convention                   | Example                    |
| ----------------- | ---------------------------- | -------------------------- |
| Database tables   | snake_case, plural           | `patients`, `audit_logs`   |
| Database columns  | snake_case                   | `first_name`, `created_at` |
| API endpoints     | kebab-case, plural nouns     | `/treatment-plans`         |
| JS variables      | camelCase                    | `firstName`, `createdAt`   |
| JS files          | kebab-case                   | `patient.service.js`       |
| React components  | PascalCase                   | `PatientProfile.jsx`       |
| Constants/Enums   | UPPER_SNAKE_CASE             | `APPOINTMENT_STATUS`       |
| Environment vars  | UPPER_SNAKE_CASE, prefixed   | `DB_HOST`, `REDIS_URL`     |

## Appendix B — Environment Variables

```env
# Server
NODE_ENV=development
PORT=5000
API_VERSION=v1

# Database
DB_HOST=localhost
DB_PORT=5432
DB_NAME=clinic_system
DB_USER=postgres
DB_PASSWORD=

# Redis
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=

# JWT
JWT_SECRET=
JWT_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d

# File Upload
UPLOAD_DIR=./uploads
MAX_FILE_SIZE=20971520

# WhatsApp Business API (v1.18: §13 rules 21–22)
WHATSAPP_PROVIDER=none          # none | log | meta
WHATSAPP_API_URL=               # default https://graph.facebook.com/v21.0
WHATSAPP_API_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_APP_SECRET=            # verifies delivery-report signatures
WHATSAPP_VERIFY_TOKEN=          # answers the webhook verification

# SMS Gateway (v1.18)
SMS_PROVIDER=none               # none | log | http
SMS_API_URL=
SMS_API_KEY=
SMS_SENDER=
SMS_MARKETING_SENDER=           # v1.19 §14 rule 16: promotional sender name (Saudi "AD-…"); empty = SMS_SENDER

# Marketing campaigns (v1.19, §14 rule 16)
CAMPAIGN_RATE_PER_MINUTE=60     # campaign messages released per organisation per minute (1–600)

# Patient e-mail messages (v1.18; uses the SMTP settings below)
EMAIL_PROVIDER=none             # none | log | smtp

# Email (SMTP)
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASSWORD=
EMAIL_FROM=

# Logging
LOG_LEVEL=info

# Deployment & security (v1.21 — §3 O1–O14, §6 rules 14–19, §16 rule 16)
APP_ENV=production              # production | staging | development — demo / seed / performance-data commands refuse production
CLIENT_URL=https://clinic.example.com   # the application's address (links in e-mails, allowed origin, cross-site check)
CORS_ORIGINS=                   # extra allowed origins, comma-separated (default: CLIENT_URL only)
TRUST_PROXY=1                   # proxies in front of the API whose client-address header is trusted (0 = none)
COOKIE_SECURE=true              # session cookie only over HTTPS (must be true in production)
MAX_JSON_BODY=1mb               # JSON / form body limit (patient-import uploads: 8 MB)
RATE_LIMIT_SIGNIN=20            # failed sign-ins per address per 15 minutes
RATE_LIMIT_FORGOT=5             # per address per hour (and 3 per e-mail address per hour)
RATE_LIMIT_RESET=10             # per address per hour
RATE_LIMIT_REFRESH=60           # per address per minute
RATE_LIMIT_API=1200             # per address per minute, every other route
RATE_LIMIT_WEBHOOK=3000         # v1.29 (audit AUD-23): provider callbacks per address per minute (fails open)
RATE_LIMIT_WEBHOOK_REFUSED=30   # v1.29 (audit AUD-23): refused payment callbacks recorded per address per 15 minutes
ERROR_TRACKING_DSN=             # optional; empty = nothing is sent
SUPPORT_PHONE=
SUPPORT_WHATSAPP=
SUPPORT_EMAIL=

# File storage (v1.21: s3)
STORAGE_DRIVER=local            # local | s3
S3_ENDPOINT=                    # any S3-compatible service
S3_REGION=
S3_BUCKET=
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
S3_FORCE_PATH_STYLE=false
S3_SERVER_SIDE_ENCRYPTION=AES256   # or empty when the provider does not support it

# Backups (backup job, v1.21 §3 O8)
BACKUP_AGE_RECIPIENT=           # the owner's public key; the private key stays offline
BACKUP_REMOTE=                  # destination in another account (S3-compatible)
BACKUP_HEARTBEAT_URL=           # pinged after each successful backup — v1.41: required when APP_ENV=production

# Platform (SaaS) administration (v1.22, §25)
ADMIN_URL=https://admin.clinic.example.com   # the operator console's address (invitation links, cross-site check)
PLATFORM_JWT_SECRET=            # platform realm signing secret — different from JWT_SECRET; required in production
PLATFORM_ALLOWED_IPS=           # space-separated IPv4/IPv6 addresses and CIDR ranges (the same value feeds Caddy's client_ip matcher; the API also accepts commas); required in production (rule P4)
PLATFORM_MASTER_KEY_FILE=/run/secrets/platform_master_key   # envelope-encryption master key(s) (rule P24); required in production
PLATFORM_MASTER_KEY_ID=         # id of the key used for new values (rotation: older ids stay in the key file)
PLATFORM_OWNER_PASSWORD_FILE=   # bootstrap only (rule P6); never pass the password as an argument
META_APP_ID=                    # Embedded Signup (rule P20) — the platform's Meta app (Tech Provider)
META_APP_SECRET=                # verifies webhooks of numbers connected through Embedded Signup; exchanges sign-up codes
META_EMBEDDED_SIGNUP_CONFIG_ID= # the Embedded Signup configuration id
META_WEBHOOK_VERIFY_TOKEN=      # v1.42: verify token of the shared webhook route (rule P23); META_APP_ID, META_APP_SECRET, META_EMBEDDED_SIGNUP_CONFIG_ID and this are set together or not at all
# The WHATSAPP_* / SMS_* / SMTP_* values above are now the platform's own identity, used only for organisations
# switched to "platform default" (§13 rule 21).

# Commerce, support and row-level security (v1.23, §25 part 2, §26)
TRIAL_DAYS=14                   # default trial length (rule P41, decision D5)
TRIAL_GRACE_DAYS=7              # past-due grace after a trial ends, then suspended (rule P42)
# v1.27 — subscription billing (§25 part 3)
PAYMENT_GATEWAY=sandbox        # sandbox | none — the real driver after decision D7; production refuses sandbox unless ALLOW_SANDBOX_BILLING=true
PAYMENT_WEBHOOK_SECRET=        # HMAC secret of gateway callbacks (production: at least 32 characters)
ALLOW_SANDBOX_BILLING=false    # pilot only: allow the sandbox gateway in production
EINVOICE_PROVIDER=sandbox      # sandbox — the real ZATCA provider after onboarding
ALLOW_SANDBOX_EINVOICING=false # v1.42: pilot only — production refuses the sandbox e-invoicing provider without it (rule B15)
EINVOICE_SANDBOX_KEY=          # sandbox signing key (PEM, secp256k1); generated in development when empty
SELLER_NAME= SELLER_NAME_AR= SELLER_VAT_NUMBER= SELLER_CR_NUMBER= SELLER_ADDRESS= SELLER_CITY=   # operator's details (D12 placeholders)
BILLING_VAT_RATE=15            # percent
BILLING_RETRY_DAYS=1,3,7       # retries after the first failed charge (rule B8)
BILLING_GRACE_DAYS=14          # past due → unpaid / suspended (rule B9)
BANK_TRANSFER_DUE_DAYS=14      # due date of bank-transfer invoices (rule B12)
LEAD_RETENTION_MONTHS=24        # unconverted leads without activity are anonymised (§26 rule G8)
WEBAUTHN_RP_NAME=               # passkey relying-party display name (the relying-party id is ADMIN_URL's host — rule P53)
DATABASE_MIGRATION_URL=         # owner role: migrations only (rule P58); DATABASE_URL is the application role (no bypass)
DATABASE_BYPASS_URL=            # bypass role: the audited cross-organisation helper only (rule P58); required in production
DB_APP_PASSWORD=                # `npm run db:roles` / the deploy migrate job: password of the clinic_app role (required in production)
DB_BYPASS_PASSWORD=             # ... and of the clinic_bypass role (required in production)
MFA_ENFORCE_PRIVILEGED=true     # Owners and Admins must use a second factor (§6 rule 22); always on in production, off only in the test harness

# Observability (v1.24, §3 O3–O4, feature 029)
SERVICE_NAME=api                # the `service` field on every log line
APP_VERSION=                    # the `version` field, /health and the error-tracking release — set by the image build (dev: falls back to the git revision)
LOG_FORMAT=json                 # json | pretty — pretty in development, json elsewhere (same fields either way)
LOG_LEVEL=info                  # error | warn | info | http | debug — debug in development, info elsewhere; anything else refuses to start
LOG_DRILL_TOKEN=                # the drill script only (never in the API's own environment): a platform owner's access token
LOKI_QUERY_URL=http://localhost:3100   # the drill script's store query address
# Observability profile (deploy/.env*, read only when OBSERVABILITY=true adds deploy/compose.observability.yaml)
LOGS_HOST=logs.localhost        # the log screen's host behind the reverse proxy
LOG_RETENTION_DAYS=30           # hot retention, 7–90 (the deploy script refuses another value)
GRAFANA_ADMIN_PASSWORD_FILE=./secrets/grafana_admin_password   # the stack refuses to start without this; admin/admin never works
GRAFANA_ALERT_EMAILS=           # comma-separated; empty = no alerts are sent (still visible in the alert list)
GRAFANA_ALERT_WEBHOOK_URL=      # v1.42: optional — critical and security alerts also posted here (paging / chat webhook)
LOG_DAILY_BUDGET_MB=500         # per-service daily volume alert threshold
LOG_MAX_SIZE=50m                # Docker log rotation per container (the on-disk buffer)
LOG_MAX_FILE=5

# Public site and sign-up (v1.26, §26 G14–G26, feature 031)
PUBLIC_SITE_URL=http://localhost:4321   # the public site's origin (CORS for /api/public/*, links in e-mails)
PUBLIC_CHALLENGE_SECRET=                # HMAC secret for the proof-of-work challenge (required in production, ≥ 32 chars)
SIGNUP_ENABLED=true                     # false = self-service sign-up off (G26)
TERMS_VERSION=2026-10-19                # the terms and privacy version a sign-up accepts
CONSENT_TEXT_VERSION=2026-10-19         # the lead consent text version of the public forms
# landing/ build (PUBLIC_* are inlined into the static site at build time)
PUBLIC_BRAND_NAME=Clinic System         # placeholder until decision D12
PUBLIC_BRAND_NAME_AR=نظام العيادة
PUBLIC_APP_URL=http://localhost:5173    # sign-in / sign-up links
PUBLIC_API_URL=http://localhost:5000    # snapshot reads at build time and form posts from the browser
# v1.30 — tenant data lifecycle and domains (§25 part 4)
TENANT_RETENTION_DAYS=90                # days after cancellation before a deletion may run (30–3650; placeholder D10)
TENANT_SUBDOMAINS=false                 # true = <slug>.<APP_BASE_DOMAIN> serves the clinic app (L13)
APP_BASE_DOMAIN=                        # e.g. example.com (D12); localhost in development
TLS_ASK_TOKEN=                          # optional shared secret the reverse proxy adds to /internal/tls-ask (L18)

# Development only (never set on a shared or production server)
# One-click sign-in as any active user from the login screen (GET/POST /api/v1/dev/quick-login, no password).
# Honoured only when NODE_ENV is explicitly `development`; test and production never mount the routes.
DEV_QUICK_LOGIN=false
# v1.55 — the dev clock: a header control that moves the API and the app clock (GET/PUT/DELETE /api/v1/dev/clock, loopback +
# same-site only). Honoured only when NODE_ENV is explicitly `development`; test and production never mount the routes. Database
# defaults (created_at …) stay real; timers and Redis TTLs are untouched. The operator console has no control.
DEV_TIME_TRAVEL=false
```

---

> **Next Steps:**
> 1. Review and approve this specification.
> 2. Create the detailed Database Schema (DDL / Prisma schema).
> 3. Create the OpenAPI specification for the API contract.
> 4. Begin Phase 1 implementation.

### Feature 075 — Visit clinical progress (MVP v1.73)

- **§§9–10.** In a visit, the clinical panel presents chief complaint, signs and symptoms, and diagnosis in its first row. The compact second row contains vital signs, chronic conditions, and allergies. The last row presents visit details and notes, backed by the existing clinical and examination notes fields.
- **§§9–10.** A chart-based diagnosis, sign or symptom can apply to multiple selected teeth on one finding. The visit keeps one tooth-based entry for the same finding even when the selected teeth differ. The clinician can extend the original finding to additional teeth. Historical entries remain readable.
- **§§9, 12 and 20.** The doctor responsible for a visit, with Encounters Update, can record execution progress on an active service in an open or completed visit as completed, partial, or not started. This audited field describes execution for the services list and return review. Chart and plan completion continue to follow the existing procedure lifecycle. Existing invoice, settlement, and return approvals apply.
- **§§12 and 20.** The services table shows row number, service, tooth, linked item, quantity, price, execution status, payment status, collector employee code, invoice number, and actions. Collector codes follow the payment-read scope of rule 35.

### Feature 074 — Clinic workflow follow-up (MVP v1.72)

- **§8 rules 26–27 and 32 and §20.** The waiting-room table, cards and drawer show visits in progress in Waiting without presenting chair occupancy. Actions follow the same permissions and appointment/visit state for new and follow-up visits. *Invoices* opens the visit's check-in and service invoices, including issues added later. Existing invoice and payment grants apply to printing.
- **§12 rule 45.** The encounter's Visits heading has a compact *Patient statement* action in place of an inline statement overview. A credited issued invoice remains in the audit history with its credit notes and net balance. A cancelled invoice stays excluded.
- **§13 rule 23.** Patient-arrival and payment sounds use the existing scoped activity notifications and browser audio unlock. The clinic application refreshes activity automatically without a page reload.
- **§§28–29 and §20.** Review, medical and detailed report actions use the common API envelope and PDF paths. Compact prescription printing targets one sheet where the content fits at a readable size. Sick leave follows VD4 and VD8.

### Feature 070 — Visit workflow refinements (MVP v1.68)

- **§§6, 15 and 20.** The existing recipient-scoped staff-chat inbox also presents an actionable in-app notification for a new unread chat message observed after the initial load. A focused clinic tab plays one short, quiet chime per arrival batch after user interaction, with a default-on account preference `staff_chat_sound`. Existing notification access applies.
- **§§7–9 and 20.** Use the ticket-first visit list and the compact, focus-driven clinical editor. The historical visit table shows coverage recorded for the visit and marks unknown legacy values explicitly. Feature 074 supersedes the inline statement placement with a Visits heading action. Opening and collection actors come from the relevant event or payment.
- **§§9–10 and 12.** Permit multiple teeth for tooth-based services and reject a second active entry for the same service and tooth in a visit. Audited removal of an erroneous unbilled entry reconciles visit, chart, plan and draft totals. Issued lines follow their existing settlement rules.
  **Remove service** uses Encounters Update and its visit scope. `POST /procedures/:id/remove` checks the procedure version when supplied and requires an open visit. Removal hides the service and its chart work, reopens or cancels the linked plan item according to the plan's state, and removes the service's own draft lines. The audit retains the original entry and actor. Issued lines, including zero-value and fully credited lines, refuse removal.
- **§12 and 20.** The invoice list adds filtered count, visit, issuance and latest payment metadata. Individual payments remain the source of their original 80 mm tickets, accessible from the list. Show an issued positive patient balance to authorized clinic roles. Financial coverage uses the existing cash, discount and insurance types.
- **§§28–29 and 20.** Repair the existing review notice and report workflows and allow providers to apply their privately stored stamp and signature to their issued reports and prescriptions. Issued documents retain the version used at issue. Sick leave follows VD4 and VD8.
  Providers manage their own PNG or JPEG images (up to 256 KB each) from My profile. `GET /users/me/document-assets` lists availability, and `PUT` or `DELETE /users/me/document-assets/:kind` replaces or removes one image. A provider may explicitly select their own saved signature or stamp when issuing a medical report or prescription. Existing document access governs printing with the stored issue snapshot.

### Visit responsibility, emergency takeover and financial approvals (policy amendment; 2026-12-04)

- **§§6, 7, 8, 9, 17, 20 and 21.** An appointment and resulting visit share one care episode; a walk-in visit is an episode without an appointment. Each episode has one current responsible receptionist and one current responsible clinical provider. Existing action grants, professional eligibility and branch membership remain mandatory. Assignment is additional scope, not a permission grant. Owner/Admin status grants no direct episode-write bypass; existing read scopes remain unchanged.
- **§§8–9, 17 and 21.** Every episode write resolves the true episode from stored parent records, checks actor, grant, organization/branch, current responsibility, state and expected revision, and commits under the episode lock. This includes child-ID, bulk, import, hook, alias and background paths. An unresolved or ambiguous episode is denied without side effects. A routine provider transfer requires acceptance by the incoming eligible provider; acceptance revokes the prior provider's write authority atomically and preserves authorship and performer history.
- **§§9, 17, 20 and 21.** Emergency takeover is a dedicated grant, never inferred from Owner/Admin or encounter update. An eligible same-branch provider may take over another provider's `in_progress` visit only with baseline clinical grant, explicit reason, confirmation, expected revision and idempotency key. It cannot reopen closed visits or name an arbitrary target. It changes current clinical responsibility only; it preserves the desk assignment, original booking, historical performers, frozen financial attribution, entitlements and issued signatures. Competing writes serialize; losing/stale requests do nothing.
- **§§12, 17, 20 and 21.** A financial actor outside the assigned episode team may decide only an immutable, exact team-submitted request and may not directly edit that episode's invoices, payments, refunds, credits, discounts, settlements or no-charge state. Approval executes only the approved bounded effect once. Cash reconciliation remains a distinct accounting action and cannot create fictional patient payments. Original cashiers, issuers, historical financial scopes and totals remain unchanged by assignment or takeover.
- **§§12, 28–29 and App. B.** Enforcement and takeover activate only after complete endpoint coverage, safe additive migration and backfill, financial attribution parity, RLS, migration-safety, concurrency and regression gates pass. Until activation, no legacy write bypass may be newly introduced; unresolved legacy episodes are read-only until responsibility is assigned through an audited operation. No historical responsibility or authorship may be guessed. Activation and rollback remain strict; an older permissive API is not a valid rollback.
  The deployment setting `CARE_EPISODE_POLICY_MODE` accepts only `legacy` (temporary pre-cutover compatibility) or `strict` (fail-closed episode policy, assignment, finance requests and takeover together). Invalid values fail startup. `strict` is enabled only after the migration/backfill and endpoint gates; after activation rollback never returns to `legacy` or an older permissive API.
