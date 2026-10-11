# Pilot exit

Whether the pilot clinic graduates to full rollout, per decision D23 (`specs/026-pilot-readiness/spec.md`):

> The pilot ends when one clinic has run five consecutive working days in production with real staff doing every
> critical-path step, backups verified every day, one restore drill done, and no Critical or High defect open.

Fill in the table below at the end of the pilot week (or whenever the owner reviews it). Tick each criterion or
record why not — this is the sign-off spec US10 acceptance scenario 4 describes, and the last item of
`docs/operations/go-live-checklist.md` points here.

## Sign-off table

| # | Criterion | Evidence | ☑ / why not | Recorded by | Date |
|---|---|---|---|---|---|
| 1 | Five **consecutive working days** in production | Dates of the five days (e.g. Sun–Thu or Mon–Fri, per the clinic's own week); note any day that broke the streak and why | ☐ | | |
| 2 | Real staff did **every critical-path step** (§22 of `docs/mvp-specification-v1.md`: register, book, confirm/remind, check in, open the visit, chart a finding, update the chart, create/record a plan or procedure, upload a document, complete the visit, issue an invoice, take a payment, read the dashboard/reports) during those five days — not a test account, not a demo | List which role performed which step and on which day (or point at the audit log query that shows it) | ☐ | | |
| 3 | **Backups verified every day** of the five | For each day: the heartbeat received, or a daily spot-check that `$BACKUP_REMOTE/hourly/` (and, on the 02:00 UTC run, `/daily/`) actually has a fresh encrypted dump | ☐ | | |
| 4 | **One restore drill done** during the pilot (in addition to the pre-go-live drill in `docs/operations/go-live-checklist.md` section C, if that was more than a quarter earlier) | A row in `docs/operations/backup-restore.md`'s drill log, `verify-restore: OK` | ☐ | | |
| 5 | **No Critical or High defect open** (severity scale: `docs/operations/support.md`) at the moment of sign-off | List of any Critical/High reports raised during the pilot and their resolution, or "none raised" | ☐ | | |

## If a criterion is not met

Record why under "why not," what is being done about it, and the new target date. A single broken day (criterion
1) or an open Critical/High defect (criterion 5) restarts the five-day clock from the day it is resolved — the
pilot is meant to prove five *clean* consecutive days, not five days somewhere in a longer, bumpier window.

## Owner decision

Once every criterion above is ticked:

**Decision**: ☐ Pilot graduates to full rollout &nbsp;&nbsp; ☐ Pilot extended (reason: ____________________)

Signed: ____________________  Role: ____________________  Date: ____________________

## After graduation

The next planned work (027 and beyond) can assume this clinic is a live, trusted tenant; onboarding a **second**
organisation is explicitly out of scope for 026 (the security baseline — organisation-scoped cache keys,
per-tenant isolation checks — is built so a second clinic is safe once 027's multi-tenancy items land, but that
work has not happened yet). Do not onboard a second clinic on this codebase before 027 is implemented, regardless
of how clean this pilot's five days were.
