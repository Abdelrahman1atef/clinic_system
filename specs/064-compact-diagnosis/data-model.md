# Data model — 064

No persisted model, enum, index, migration or API payload changes.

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
