# Feature 075 — Visit clinical progress

Implements MVP v1.73 §§9–10, 12 and 20 and roadmap 24.1–24.2. The owner approved implementation on 2026-11-27.

## User stories

- As a clinician, I can select several teeth for one diagnosis or sign and extend that entry to additional teeth without duplicating it.
- As a clinician, I can scan the chief complaint, symptoms and signs, diagnosis, vital signs, chronic conditions, allergies, visit details and notes in that order.
- As the visit doctor, I can record whether a service is completed, partial or not started.
- As authorized clinic staff, I can scan the numbered service rows, see payment state separately and identify the collector by employee code and invoice number.

## Acceptance

- Duplicate entries for the same tooth-based finding are prevented even when the selected teeth differ, including concurrent requests.
- The clinical panel fits a single column on narrow screens and groups related fields on wide screens.
- The server checks who can change execution progress and records the change in the audit trail.
- Existing payment visibility and returns follow the current permission matrix and settlement workflow.
