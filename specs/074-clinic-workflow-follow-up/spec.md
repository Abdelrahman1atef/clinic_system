# Clinic workflow follow-up

Approved 2026-11-26. Implements MVP v1.72 §§8, 12, 13, 20, 28 and 29.

- Reception keeps the visit history compact and can open the scoped patient statement from the Visits heading.
- The queue follows new and follow-up arrivals under the same rules. An open visit stays in Waiting without presenting the patient as occupying a chair. The doctor hears authorized arrivals and payments without a page reload.
- The queue opens every check-in and visit invoice, including a later issue. An authorized reader can print the invoice and its existing collection ticket from the list.
- Review and medical documents open through their existing grants. Prescriptions remain readable when printed in a compact layout.
- A cancelled invoice is absent from the statement. A return credits an issued invoice and remains visible in the history.
- Sick-leave issuance is pending country and counsel approval.
