# Implementation plan

- Share the arrival filter between table and cards. Keep arrivals that are in progress visible in Waiting.
- Extend the checked-in call path to today's in-progress appointments using the existing conditional update and audit.
- Resolve paid visit and check-in invoices through existing read APIs on demand and print existing collection tickets.

## Constitution check

The MVP governs states and action grants. Existing appointment, invoice and payment endpoints enforce tenant, branch and role scope. Recall keeps the audit path and conditional update. Reprints reuse the original scoped payment ticket. Both languages and automated client and server checks are part of delivery. No schema change is required.
