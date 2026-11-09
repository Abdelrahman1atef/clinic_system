# Data Model: Audit Bug Fixes (013)

The feature adds **one column, one index and one SQL function**, and changes **one state-machine row**.
Nothing else in the schema changes.

## Patient (`patients`) — MVP v1.5 §7 rule 3

| Field | Type | Change | Notes |
|---|---|---|---|
| `phone_normalized` | `TEXT` (`String?`) | **new** | Canonical form used **only for matching**. It is E.164 (`+9665…`) when the branch country is known, otherwise plain digits. The system maintains it on create and on phone update; clients never send it. It is never returned by the API or written into audit diffs (it is stripped in `serialize`). |
| `phone` | `String` | unchanged | Stored and shown **as typed**. The validator now accepts separators, e.g. `+966 50 123 4567`. |
| `gender` | `Gender?` | unchanged | Registration no longer presets `male`; empty stays `NULL`. (Amended 2026-11-06, DOC-02: superseded by MVP v1.14 and 026 D21 - gender is required to register; empty survives only on imported incomplete patients, MVP §7 rule 19; `patient.validator.ts:93`.) |

- **Index**: `patients_phone_normalized_idx` on `(phone_normalized)`. Single-column, because `patients` has no
  `organization_id`. It serves the organisation-wide duplicate equality through the branch join, like the §19
  `patients_phone_idx`.
- **Derivation**: `canonical_phone(phone, branches.country)`, where the country is the patient's branch
  country. The SQL function and `server/src/shared/phone.ts` `canonicalPhone` share one dialling map, and a
  test asserts parity.
- **Migration** `YYYYMMDDHHMMSS_patient_phone_normalized`:
  1. `ALTER TABLE patients ADD COLUMN phone_normalized TEXT`.
  2. `CREATE OR REPLACE FUNCTION canonical_phone(raw TEXT, country TEXT) RETURNS TEXT … IMMUTABLE`.
  3. `UPDATE patients p SET phone_normalized = canonical_phone(p.phone, b.country) FROM branches b WHERE b.id = p.branch_id`.
  4. `CREATE INDEX patients_phone_normalized_idx ON patients(phone_normalized)`.

  The migration preserves data: `phone` is untouched and row counts are unchanged. Verify with `prisma migrate diff`
  against the shadow DB, and compare row counts before and after.

### Canonical rules (`canonicalPhone(raw, iso)`)

| Input (branch SA) | Result |
|---|---|
| `0501234567`, `050-123-4567` | `+966501234567` |
| `+966 50 123 4567`, `00966501234567` | `+966501234567` |
| `966501234567` (no `+`) | `+966501234567` |
| `501234567` (national, 9 digits) | `+966501234567` |
| `+20 10 1234 5678` | `+201012345678` (keeps its own code) |
| `12345` (wrong length) | `12345` (plain digits) |
| any, branch country unknown (e.g. `US`) | plain digits, or `+digits` if typed with `+`/`00` |

| Country | Code | National length | Trunk `0` |
|---|---|---|---|
| SA | 966 | 9 | yes |
| AE | 971 | 8–9 | yes |
| KW | 965 | 8 | no |
| QA | 974 | 8 | no |
| BH | 973 | 8 | no |
| OM | 968 | 8 | no |
| EG | 20 | 8–10 | yes |
| JO | 962 | 8–9 | yes |

### Search needle (`phoneSearchNeedle(q, iso)`)

- Fewer than 6 digits → `null`, so there is no phone arm and the name and number arms still apply.
- `+…` / `00…` → `+digits`. A trunk-`0` prefix → `+code` + rest, e.g. `050123` → `+96650123`.
- Other inputs are bare digits. They are matched with *contains*, so `966501234567`, `501234567` and tails
  match.
- Queries OR the needle arm (`phone_normalized contains`) with the existing raw arm (`phone contains`). The raw
  arm keeps rows without a canonical value, such as direct test fixtures, findable.

## Appointment status machine — MVP v1.5 §8 / §18

| From | To (v1.5) |
|---|---|
| Scheduled | Confirmed, **Checked-in**, Cancelled, No-show |
| Confirmed | Checked-in, Cancelled, No-show |
| Checked-in | In-progress, No-show |
| In-progress | Completed |
| Completed | — |
| Cancelled | Scheduled |
| No-show | Scheduled |

Scheduled → Checked-in has the same side effects as Confirmed → Checked-in: `check_in_time` is set and the
same audit and caching invalidation apply. No new field is added. The server table is
`appointment.constants.ts` `TRANSITIONS`, and the client gains a mirror (`api/appointments.ts`
`APPOINTMENT_TRANSITIONS`, `canTransition`) that gates the dialog's buttons.

## Encounter notes — MVP v1.5 §9 rule 10

There is no schema change. The client keeps unsaved `chief_complaint` / `clinical_notes` / `examination_notes` and
the follow-up fields through other saves. It saves them with `PUT /encounters/:id` **before**
`POST /encounters/:id/complete` and before navigating to *Book follow-up*.

## Login payload (`POST /auth/login` → `data.user`)

| Field | Change | Notes |
|---|---|---|
| `scopes` | **new**: `Record<"resource:action", "all" \| "own" \| "summary" \| "financial">` | Built from the same effective grants as `permissions`. The client uses it only to hide actions whose server grant is not full-scope, e.g. *Reopen*. The server keeps enforcing it. |

## Unchanged, reused

- Room `status` (active / inactive / maintenance) is reactivated with the existing `PUT /rooms/:id`.
- PlannedProcedure `status = cancelled` uses the existing `PUT /planned-procedures/:id`.
- TreatmentPhase `sort_order` uses the existing `PUT /treatment-phases/:id`. The server now orders ties by
  `phase_number`, a query change only.
- TreatmentPlan `total_discount` uses the existing `PUT /treatment-plans/:id`.
- Procedure `status = cancelled` uses the existing `PUT /procedures/:id`.
- DentalChart `chart_type` on initialisation uses the existing `POST /patients/:id/dental-chart`.
