# Data model — 064

User Stories 1-3 (layout): no persisted model, enum, index, migration or API payload changes.

User Story 4 (the required-entries rule, MVP v1.63.10): one additive column `organizations.services_need_record BOOLEAN NOT NULL DEFAULT false` (migration + rollback), accepted by
`PUT /organizations/:id` (Owner, Organization Write), and two fields on `GET /encounters/:id`: `services_need_record` and `missing_for_services` (`complaint` | `signs_symptoms` | `diagnosis`).

| Existing source | Display | Permission |
|---|---|---|
| Encounter.patient | Patient identity, phone, date of birth, gender, alerts | Existing Encounters Read scope |
| Patient.photo_url | Authorized image loader / gender or initials fallback | Patients Read for additional patient read |
| PatientCoverage or null | Cash, discount percentage, insurance company and policy/status | Patients Read |
| Encounter.visit_category | Consultation/follow-up badge, independent of financial file type | Existing encounter read |
| Encounter appointment/provider/date | Visit context and existing appointment action | Existing encounter/appointment grants |
| VisitIntake | Measurements, units, BMI, notes, recorder, timestamps and existing editor | Existing intake grants/module |
| Existing prescription on-course data | Retained clinical medication context | Existing prescriptions grants/module |
| Existing visit invoice/billing state | Retained invoice status and explicit billing route | Existing billing permissions |

Optional asynchronous context has distinct loading, success and failure states. Success may contain null coverage
(Cash). Failure/forbidden/unknown must not be converted into Cash. Responses for a previous patient/visit are ignored.

Company discount uses `file_type = discount`; `discount_pct` remains the existing number. There is no company/payer
identifier attached to this agreement in the current model. Do not store one in policy fields or manufacture a name.
