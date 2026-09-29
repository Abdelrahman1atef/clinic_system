# Data Model: Workflow Power Tools (015)

MVP spec v1.7 (commit `57d526e`). Two additive columns; everything else is new operations on existing entities.

## Migration `<ts>_workflow_power_tools` (hand-written, data-preserving)

```sql
ALTER TABLE "waitlist_entries" ADD COLUMN "appointment_id" UUID;
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_appointment_id_fkey"
  FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "waitlist_entries_appointment_id_key" ON "waitlist_entries"("appointment_id");

ALTER TABLE "treatment_plans" ADD COLUMN "acknowledgment_document_id" UUID;
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_acknowledgment_document_id_fkey"
  FOREIGN KEY ("acknowledgment_document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
```

Existing rows keep `NULL`. Verified with `prisma migrate diff` against `clinic_system_shadow` (port 5433) — the diff
after applying must be empty. Appointments and documents are never hard-deleted (soft delete / archive), so
`SET NULL` only guards manual clean-ups.

## WaitlistEntry (`waitlist_entries`) — §8

| Field | Change | Rule |
|---|---|---|
| `appointment_id` | **new**, UUID? unique, FK → Appointment | Set only when an appointment is booked with `waitlist_id` (MVP §8 rule 13), in the booking transaction, together with `status = booked`. Never set by `PUT /waitlist/:id` (not in `WAITLIST_UPDATE_FIELDS`). |

Status machine unchanged (`waiting → contacted/booked/expired`, `contacted → booked/waiting/expired`,
`expired → waiting`); booking from the entry is the `→ booked` transition from waiting/contacted.

## TreatmentPlan (`treatment_plans`) — §11

| Field | Change | Rule |
|---|---|---|
| `acknowledgment_document_id` | **new**, UUID?, FK → Document | Set on accept when `acknowledgment_method = signed` and the id names a non-archived `consent_form` document of the plan's patient visible to the caller (MVP §11 rule 3). Never cleared; archiving the document keeps it. Copied to nothing on amendment (an amendment is accepted on its own). |

## Operations on existing entities (no schema change)

| Entity | Operation | Invariants |
|---|---|---|
| WorkingHours (§5) | copy day → days | Target days' rows deleted and re-created from the source's `is_open` rows; each target day = copy of a valid day, so rules 4–5 hold; source must have ≥ 1 open row; `from_day ∉ to_days`; all-or-nothing. |
| WorkingHours (§5) | apply edit to matching | Matching = same `start_time`, `end_time`, `break_start`, `break_end` (null-equal) in the branch; every changed day re-validated against its other rows; all-or-nothing. |
| Holiday (§5) | range create | `date ≤ end_date`, span ≤ 31 days; unique `(branch_id, date)` for every day or 409 with the clashing dates. |
| Holiday (§5) | copy from branch | Source in the same organisation, ≠ target; rows with `date ≥ today` (org timezone) or `is_recurring`; target dates that exist are skipped. |
| Role / RolePermission (§6) | create as copy | New role + `role_permissions(role_id, permission_id, scope)` copied from the source role in one create. |
| Appointment (§8) | reschedule | One transaction: create (new provider/date lock) + conditional cancel of the old (`status ∈ {scheduled, confirmed}`); old excluded from its own conflict checks; `rescheduled_from` only here. |
| ToothRecord (§10) | bulk status | Teeth of one chart; changed ones updated; unchanged counted; patient active. |
| Document (§16) | tooth counts | `category ∈ {xray, photo}`, `archived_at IS NULL`, privacy filter; count per tooth number in `tooth_numbers`. |

## Client-side state

- No new browser storage and no new preference keys (014's store is unchanged).
- `RescheduleConfirmDialog` holds the pending move (`appointment`, `date`, `start_time`, `provider_id?`, `room_id?`)
  in component state only.
- `AcceptPlanDialog` keeps the uploaded document id between a refused accept and its retry (dialog state).
