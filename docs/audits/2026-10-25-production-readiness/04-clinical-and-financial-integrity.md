# 04 — Clinical and financial integrity

**Commit:** `75bdd10` · Working papers: `evidence/C4-clinical.md` (39-row workflow table), `evidence/C5-finance.md`
(money flows), `evidence/C6-messaging.md` (communication and consent), `evidence/T1-spec-1-17.md`,
`evidence/T2-spec-18-end.md` (spec traceability). Executed results: §7 and `05`.

> Software acceptance (this file) is separate from **clinical governance**: §3 lists what a licensed clinician must
> sign. Nothing here is a clinical or legal opinion.

## 1. Clinical safety verdict

| Property | Result | Evidence |
|---|---|---|
| Automated assessments never stored or shown as a diagnosis | **PASS** (static) | perio suggestions stored as `suggested`, confirmed columns set only on confirm (`perio.service.ts:828-867`); derm flag reads "Warning signs (ABCDE)" |
| Wrong patient | **Risk** | picker shows only name + phone, no stale-response guard (CLN-08); cross-patient links refused for visit documents, derm records, plan items (PASS) |
| Wrong tooth | **FAIL — P1** | raw Universal numbers on plan/visit/perio screens while charts follow the user's notation (CLN-02); prints don't name the notation (CLN-06); plan-item link doesn't check the tooth (P3) |
| Wrong visit / wrong day | **Risk** | check-in / no-show on any day; the visit links to a future appointment, takes that day's ticket, skips payment-first (CLN-03, W-05) |
| Missing alert | **FAIL — P1** | imported medical notes never displayed (CLN-01); alert chips truncated at 320 px, no "no known allergies" (P3) |
| Concurrent editing | **Risk — P2** | clinical writes have no version check; encounter status writes unconditional (CLN-04); perio grid last-write-wins with an "overwritten" notice (per spec P5) |
| Cancelled actions, retries, partial saves | PASS (static) | client never retries writes automatically; compare-and-set on biopsy state; booking under provider-day advisory lock (AUD-13) |
| Visit / appointment state | **Spec deviation** | reopening a completed visit reopens its appointment (CLN-12); an appointment can be completed with no visit (CLN-13) |
| Audit trail completeness | **Gap — P2** | opt-in registry with no completeness test; provider schedule unaudited; entries asynchronous and losable (AUDT-01) |
| Hall display | **Feed PASS / session FAIL** | feed has no patient field (`appointment.calls.ts:21-39`, `appointment.repository.ts:330-336`); TV session can read all patients (TEN-01) |

### Workflow summary (39 workflows, `evidence/C4-clinical.md` §(a))

| Area | Status (static) | Notes |
|---|---|---|
| Patient registration, duplicates, import/undo | PASS with gaps | no national-ID duplicate warning (CLN-09); import undo misses derm tables (P3); A3-1/A3-2/AUD-15 fixes present with tests |
| Soft delete, history, authorship | PASS with gap | finding/tooth author only in the audit log (P3) |
| Appointments, rooms, providers | PASS with gaps | provider-day lock; room can be overbooked across providers (P3, T1 G7); no bulk reschedule (CLN-14) |
| Check-in, walk-in, payment before waiting room (039), tickets (041) | PASS with gaps | W-05 (CLN-03); ticket concurrency of 20 simultaneous arrivals verified statically; a re-dated appointment keeps its ticket (P3) |
| Visit state machine, guided visit, findings | PASS with gaps | CLN-04, CLN-12, CLN-13; procedure status changeable on a closed visit (P3) |
| Dental chart, notation, multi-tooth | **FAIL** | CLN-02, CLN-06 |
| Treatment plans | PASS with P3 | status checked before the plan lock (P3) |
| Perio charting and assessment | PASS with gap | A5-01 partial (CLN-05) |
| Dermatology (038) | PASS with gaps | photo consent enforced server-side; verbal tick can override a recorded refusal (P3); biopsy loop gaps (CLN-10) |
| Consent (media, communication, marketing) | PASS with gaps | worker re-checks consent at send time; STOP lost on manual numbers (MSG-01) |
| Exports (FHIR/CSV/XLSX/QR), anonymisation | PASS with gaps | "anonymised" = pseudonymised (exact dates, P3); F-004 cohort export has no clinical content (P3); CSV lacks notation |
| Data requests, tenant export/deletion, retention | Gaps | no full-record tool for access requests (CLN-11); PHI in audit logs survives deletion (CLN-07) |

## 2. Historical clinical items

| Item | Status at HEAD | Evidence |
|---|---|---|
| W-05 check-in / no-show before the visit's day | **OPEN** (owner decision pending) | no date check `appointment.service.ts:680-713`; buttons on every date `AppointmentDialog.tsx:211,241` |
| F-004 cohort export content | **OPEN** | `clinical-exchange.service.ts:245-265` returns token / birth year / gender only |
| F-005 microbiology correction UI | **OPEN** | API has edit/delete; `MicrobiologyDialog.tsx:41` creates only |
| A5-01 perio "Health" with missing inputs | **PARTIAL** | CLN-05 |
| A13-01 combobox picked the previous search | FIXED IN CODE + TEST | `packages/ui/test/Combobox.test.tsx` (executed, `05`) |
| A3-1 / A3-2 / AUD-15 import | FIXED IN CODE + TEST; A3-1 regressed for derm tables (P3) | `tests/patient-imports/*` |
| A2-1 / A2-2 / AUD-13 booking | FIXED IN CODE + TEST (A2-2 client dialog not walked) | `tests/appointments/{provider-days-off,move-race}.test.ts` |
| AUD-20 hub scopes | FIXED IN CODE + TEST | `tests/hub/continuity.test.ts` |
| 041 waiting room — feed privacy, tickets | FIXED IN CODE + TEST (static) | `tests/waiting-room/*`; chime, "Fee taken by" with two payers and the hall-TV account **not walked** |

## 3. Clinician / clinical-governance sign-off list (not software acceptance)

1. Dental clinical catalogue (202 ICD-10-CM K00–K14 + symptoms/signs/chronic conditions; D18).
2. Dermatology catalogue (~80 entries) and 16 starter services.
3. Chart-derived finding suggestions and contradiction rules (§10 rules 14–22).
4. Perio 2018 classification implementation: thresholds, bone-loss estimate, grading, recall table.
5. Perio behaviour when inputs are missing; whether a suggestion is pre-filled (CLN-05).
6. Perio last-write-wins with notice (P5); stability / closed-pocket definitions (P22).
7. DM5 warning flag (any ABCDE yes or ≥ 6 mm; "not assessed" counts as no).
8. DM7: 14-day turnaround, alert recipients, result-not-told escalation, flag clearing (CLN-10).
9. DM6 consent: verbal tick vs recorded refusal; photos filed as ordinary documents.
10. Alert display rules incl. imported medical notes (CLN-01), truncation, "no known allergies".
11. Chronic-condition auto-append behaviour.
12. Intake ranges, units, BMI display.
13. Adult chart from age 12.
14. **Tooth-notation policy** (per user or per clinic) and the label on prints (CLN-02, CLN-06).
15. Derm procedure-setting ranges (laser, cryotherapy).
16. Microbiology 12-code panel and count scale.
17. Visit report contents.
18. Text-suggestion starter wording (100 sentence pairs).
19. Multi-tooth entry rules.

## 4. Clinic billing (patient money)

**Overall: mostly sound.** Invoices are locked while edited; numbering `INV-YYYY-NNNNN` is gap-free under a row lock;
issued invoices cannot be changed; payments, refunds, credit notes and insurer allocations are capped under row locks;
server and client billing math are identical (parity fixture `tests/fixtures/billing-reference.json`).

| Rule area | Status | Finding |
|---|---|---|
| Price snapshots on lines | PASS | — |
| Discounts (`invoices:discount`, `max_discount_pct`) | **Gap** | front desk can change unit price/exemption/kind or delete lines → cap bypassed; a 0 consultation admits as paid (FIN-06) |
| Printed invoice | **FAIL** | discounts missing → totals don't add up on paper (FIN-05) |
| Check-in invoice (037) / payment before waiting (039) | PASS with gap | narrow race can bill the consultation twice (P3); non-today gate skip (CLN-03) |
| VAT and citizen exemption | Owner question | 15 % + exemption for every country (FIN-07) |
| Partial payments | Gap | no idempotency key → can be recorded twice (FIN-13) |
| Refunds / credit notes | PASS | capped under lock; insurer payments irreversible (P3) |
| Cancel after issue | Legal question | issued invoices cancellable, no e-invoice data (FIN-14) |
| Reopened visits with unbilled work (A8-2) | **OPEN** | FIN-12 |
| Currency | **FAIL for 3-decimal currencies** | 2 dp storage/validation/maths/print (FIN-04); clinic currency locks after the first issued invoice/payment (PASS, race untested P3) |

## 5. SaaS subscription billing

| Rule area | Status | Finding |
|---|---|---|
| AUD-11 double charge (retries, checkout race, `change()` lock) | FIXED IN CODE + TEST | `4f1874c` |
| AUD-12 double numbering / credit note > invoice | FIXED IN CODE + TEST | `4f1874c` |
| AUD-16 double refund / phantom transfer / void / applyFailed | FIXED IN CODE + TEST | `4f1874c` |
| AUD-17 renewal idempotency / lock extension | FIXED IN CODE + TEST (+ partial unique index) | `4f1874c`; lock is never extended during a long run (FIN-10) |
| A12-01 cancelled clinic revived | FIXED IN CODE + TEST | |
| A12-02 gateway exception mid-renewal | FIXED for renewals; **OPEN for upgrades** (FIN-02) | |
| New: paid charge not applied → recharge | **OPEN — P1** | FIN-01 |
| Callback robustness | Gaps | interrupted callback answered `duplicate` forever, no reconciliation (FIN-08); amount/currency not checked (FIN-09) |
| Recovering an unpaid clinic | Spec question | bills suspended months (FIN-11) |
| E-invoice chain | Gaps | void leaves a hole; hashes are not ZATCA hashes (FIN-15) |

## 6. Sandbox vs real integrations

| Integration | Drivers present | Production default | Production refusal | Live-provider test | Status |
|---|---|---|---|---|---|
| Payment gateway (SaaS) | `sandbox`, `none` | `none` | sandbox refused unless `ALLOW_SANDBOX_BILLING` | **none** | **No real driver** — card billing not production-ready; bank transfer works |
| E-invoicing (ZATCA) | `sandbox` only | `sandbox` | **none** | **none** | **Placeholder in production** (FIN-03) |
| Seller identity (`SELLER_*`) | env placeholders | VAT `300000000000003` | **none** | — | Not enforced (FIN-03) |
| Clinic patient e-invoicing | none | — | — | — | Absent — legal question |
| WhatsApp platform / per clinic | `none`, `log`, `meta` / Embedded Signup | `none` | settings required for `meta`; **`log` allowed** | **none** (mocked fetch only) | Real driver, unverified live (MSG-01/02/04/05) |
| SMS | `none`, `log`, `http` | `none` | `log` allowed | none | Real driver, unverified |
| Patient e-mail | `none`, `log`, `smtp` | `none` | `log` allowed | none | Real driver, unverified |
| System mail (resets, invitations, billing notices) | SMTP or log fallback | log fallback when `SMTP_HOST` empty | **none** — silently dropped | none | Risk (P3) |
| Storage | `local`, `s3` | `local` | s3 settings when chosen | S3 tested only against MinIO | Real |
| Error tracking | Sentry when DSN | off | — | none | Optional |
| DNS TXT (custom domains) | system resolver + seam | real | — | none | Real |

**No test anywhere exercises a real provider.** Every sandbox/log/no-op driver above must be replaced or explicitly
accepted (with the owner's name and date) before the related feature is used with real people or money.

### Sign-offs these money flows need (detail in `10`)

Payment gateway choice and merchant contract (D7); ZATCA onboarding (CSR → compliance CSID → production CSID, EGS unit,
UBL 2.1 + XAdES, clearance/reporting); seller legal entity, VAT and CR numbers (D12); prices and public plans (D4); VAT
treatment outside KSA; 14 tax/legal questions — `evidence/C5-finance.md` §(f) — answered by an accountant / counsel:
clinic ZATCA obligations, citizen exempt vs zero-rated, other countries' VAT, rounding and discount presentation,
Arabic content, receipts, 3-decimal currencies, KSA VAT on non-Saudi clinics, validity of pre-onboarding e-invoices,
seller identity, statutory retention of clinic tax records (they are deleted with the tenant), arrears for suspended
months, PCI scope.

## 7. Executed clinical / financial tests

Filled from the server run (see `05`).

| Area | Test folders | Result at HEAD |
|---|---|---|
| Patients / import | `patients`, `patient-imports` | PASS (144) |
| Appointments / waitlist / cycle | `appointments`, `cycle`, `follow-ups` | PASS (156) |
| Front desk / waiting room (039–041) | `waiting-room`, `intake` | PASS (122) |
| Visits / findings / catalogue | `encounters`, `clinical-catalog`, `hub` | PASS (189) |
| Dental chart | `dental`, `dental-depth` | PASS (246 + 196 on isolated re-run) |
| Periodontal / research | `perio`, `perio-depth`, `research` | PASS (307) |
| Dermatology (038) | `derm` | PASS (40) |
| Treatment plans | `treatment-plans` | PASS (117) |
| Documents / exchange | `documents`, `exchange`, `storage` | PASS (185) |
| Text suggestions (040) | `text-suggestions` | PASS (22) |
| Clinic billing | `billing` | PASS (354) |
| Reports | `reports` | PASS (271) |
| Subscriptions / platform billing / e-invoicing | `subscriptions`, `platform-billing`, `einvoicing`, `plans`, `usage` | PASS (100) |
| Messaging / consent / campaigns | `communication`, `segmentation`, `channels` | PASS (684) |
| Lifecycle (export / deletion / data requests / domains) | `tenant-export`, `tenant-deletion`, `data-requests`, `domains`, `lifecycle` | PASS (76) |
| Migrations data steps | `migrations` | PASS (64) |
