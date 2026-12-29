# Incident response

Runbook steps for the incidents this deployment can actually have. Every incident follows the same four phases —
**contain, assess, restore, notify** — plus a post-mortem; the scenario sections below are the contain/restore
detail per failure, not a different process each time.

## Recognising an incident

- `GET /health/ready` (polled by your uptime monitor and by Caddy's own active health check in `deploy/Caddyfile`)
  answers `{"status":"error", "error": {"failing": ["database"|"redis"|"storage"|"queue"|"installation_state"]}}` with HTTP 503, naming only
  which dependency is unreachable or slow (> 2 s) — never a version, host name or raw error text. `installation_state` alone means every
  dependency answers and the clinic still refuses to save: it is a recovered installation waiting for its activation
  (`docs/operations/recovery.md`), or it cannot read its own recovery state.
- Caddy shows the bilingual maintenance page (`deploy/maintenance/index.html`) to a browser navigating straight to
  the site while the API cannot be reached, and the JSON 503 envelope to the running application's own API calls
  (it shows *Service restarting* and retries reads automatically — D17 — never repeating a save on its own).
- `docker compose -f deploy/compose.yaml ps` shows a container `unhealthy`, restarting in a loop, or exited.
- A support report with a reference (`docs/operations/support.md`) that the log line behind it (`docker compose
  logs api | grep <reference>`) shows as a genuine server error, not user error. **With the observability stack on**
  (feature 029), paste the reference into Grafana → *Request by reference* instead — every service's lines, in
  order, in under a minute; see `docs/operations/logging.md#finding-a-request-60-seconds`.
- One of the day-one alerts fires (`docs/operations/logging.md#alerts`): `obs-error-spike`, `obs-5xx-ratio` and
  `obs-process-crash` are incidents; `obs-signin-burst` is a security event (Phase 1 below still applies);
  `obs-logs-stopped` and `obs-dependency-failing` may be the pipeline itself rather than the application.

## Phase 1 — Contain

Do this first, before diagnosing the root cause, whenever the incident could involve someone else's session or
data (not every incident needs every step):

1. **Take the affected part offline if staying up risks worse harm** — e.g. `docker compose -f deploy/compose.yaml
   stop api` shows every signed-in user the maintenance page/*Service restarting* instead of a half-working
   application; it does not drop any already-queued write (BullMQ jobs resume on restart).
2. **Revoke sessions** if a specific account's credentials may be compromised: as an Owner/Admin, deactivate the
   user (**Administration → Users**) or set them a new password — both revoke every one of that user's sessions
   immediately (decision D4 of `specs/026-pilot-readiness/spec.md`). For a suspected server-wide token compromise, rotate `JWT_SECRET`
   in `deploy/.env` and redeploy (§3) — this invalidates **every** session at once (everyone signs in again), so
   reserve it for a real secret leak, not routine triage.
3. **Rotate secrets** that may have leaked (`JWT_SECRET`, `REDIS_PASSWORD`, `DATABASE_URL`'s password, `S3_*`
   credentials, the backup `age` key pair if the private key itself leaked — see `docs/operations/
   backup-restore.md`): update `deploy/.env` (and the backup/storage provider's own credential), redeploy
   (`docs/operations/release-rollback.md`).

## Phase 2 — Assess

- Read the server log around the incident's time window (`docker compose logs api --since <time>`); every line
  carries a `reference` and, where authenticated, the organisation and user — never personal data (redacted at
  source).
- Query the audit log for what changed: **Administration → Audit log** in the application (filterable by user,
  action, entity, date) for routine review, or, for a wider sweep across clinics, read it **as the owner or the bypass
  role** — never `DATABASE_URL`: that is `clinic_app`, and `audit_logs` has a forced tenant policy, so a session with no
  clinic set returns **0 rows, which does not mean "no changes"** (audit 2026-10-25 DOC-OPS-07):
  `docker compose -f deploy/compose.yaml exec api sh -c 'psql "$DATABASE_BYPASS_URL" -c "select * from audit_logs where
  created_at > now() - interval '"'"'1 day'"'"' order by created_at desc;"'` runs it inside the stack with the stack's
  own value (the host shell has no `DATABASE_*` variables; with the bundled database you can also use
  `docker compose exec postgres psql -U <POSTGRES_USER> <POSTGRES_DB>`; with a managed database, its console as the
  owner). The
  audit log is immutable (a database trigger refuses `UPDATE`/`DELETE` outright) — it is always the authoritative
  record of who did what, even during an incident.
- Check `GET /health/ready` again and `docker compose ps` to see which dependency recovered and which is still
  down.
- Decide the scope: one clinic (there is only one in the pilot), one user, one feature, or genuinely
  organisation-wide data exposure (cross-tenant — would indicate a cache-isolation or access-control defect, which
  is Critical by definition — see `docs/operations/support.md`).

## Phase 3 — Restore, by scenario

### API container down / crash-looping

`docker compose -f deploy/compose.yaml logs api --tail 200` for the cause. If it is a bad release, roll back
immediately (`docs/operations/release-rollback.md`):

```sh
deploy/scripts/rollback.sh
```

Rolling back across a release with a **rollback script** (today: 035, the identity migration) needs that script first —
see `docs/operations/release-rollback.md` *Releases that need a script before rolling back*.

If it is a dependency outage (database/Redis/storage), fix that dependency first (below) — the API usually
recovers on its own once `/health/ready` is satisfied again, no restart needed.

### Redis down

Sessions, rate limits, caching and every background job (communication/campaign ticks, patient-import apply) stop
working while Redis is unreachable; `authenticate` fails closed (503) rather than letting a request through
unchecked. Restart it:

```sh
docker compose -f deploy/compose.yaml restart redis          # bundled (local-services profile)
# or fix/restart the managed Redis instance per its provider's console
```

`/health/ready` recovers on its own within the next poll — no API restart needed. Because the general per-address
rate limit fails *open* when Redis is down (a deliberate availability trade-off — a Redis outage should not also
remove the last defence against a burst of traffic having no limit at all is accepted; auth buckets fail
*closed* instead, so sign-in/refresh/reset stay protected even during this outage), review traffic around the
outage window once it is back for anything unusual.

### Database down

Nothing works while Postgres is unreachable (`/health/ready` names `"database"`). Restart or fail over:

```sh
docker compose -f deploy/compose.yaml restart postgres        # bundled (local-services profile)
# or fail over / restart the managed instance per its provider's console
```

If the database itself is corrupted or lost rather than merely unreachable, this becomes a restore, not a
restart — follow `docs/operations/backup-restore.md`'s restore procedure against the most recent good backup, into
a fresh database, verified by `verify-restore` before pointing production traffic at it.

### Storage (documents) down

`/health/ready` names `"storage"`. For the local driver this usually means a disk/volume problem on the host
(check `df -h`, the `uploads` volume's mount); for S3 it means the bucket/endpoint is unreachable or the
credentials are wrong — check `S3_*` in `deploy/.env` and the provider's own status. Existing documents are
unaffected once storage is reachable again; nothing is lost by this outage alone.

### Failed deploy

`deploy/scripts/deploy.sh <tag>` stops and reverts `IMAGE_TAG` when **the image pull fails, the backup image does not build, the backup
service is not running, the pre-deploy backup fails, or the migration fails** — all before the new API is started, so the previous release
keeps serving. When the new API **does not become healthy within 120 s** (a crash loop, or a production setting the new release refuses —
`docker compose logs api` names it) the script starts the **previous release again** and exits 1 (finish plan D1; until then it reported
"complete" and the clinic saw the maintenance page). The database migration has already run at that point, so a release that cannot
run against the previous schema needs the rollback rehearsal of `release-rollback.md`. Check readiness after every deploy all the same:

```sh
curl -s https://<SITE_ADDRESS>/health/ready      # ready within a minute, or:
docker compose -f deploy/compose.yaml ps        # api "restarting"? → deploy/scripts/rollback.sh
```

Read the failure in `deploy.sh`'s own output (it prints which step failed) before retrying; a migration failure
specifically means the new release's schema change did not apply — fix the migration (or the data it is refusing
to run against) before deploying that tag again. See `docs/operations/release-rollback.md` for the rollback
mechanics.

## Phase 4 — Notify

- Tell the clinic's point of contact (usually the Owner) what happened, what was affected, and what was done —
  as soon as containment is in place, even before the root cause is fully known.
- **If the incident involved patient data being exposed to the wrong person (not just unavailable), verify legal
  notification timelines with counsel before deciding whether and how to notify** — Saudi PDPL and health-sector
  rules set specific breach-notification obligations (`docs/saas-docs/SECURITY_AND_COMPLIANCE.md`); this runbook
  does not substitute for that advice, it only tells you to seek it promptly.
- Record the incident (even a short one) so it feeds the post-mortem below and, during the pilot week, the
  Critical/High-defect count `docs/operations/pilot-exit.md` tracks.

## Operator console actions during an incident (feature 027)

- **Stop a clinic's activity at once**: console → Clinics → the clinic → *Suspend* (reason required, fresh authenticator code).
  The clinic turns read-only, no patient messages leave, queued messages are skipped and a banner tells its staff. *Reactivate*
  restores everything. *Cancel clinic* additionally ends every non-Owner session and cancels running campaigns.
- **A compromised clinic user**: Staff search → the person → *End sessions* (and *Send reset link* once safe). Both write an entry
  in the clinic's own audit log naming the administrator.
- **A compromised operator account**: another owner deactivates it in Administrators (sessions end at once); if the only owner is
  affected, use `platform-reset-factor` / `platform-bootstrap` from the server shell. Review the platform audit log for what it did.
- **Failed background jobs**: Health → the queue → *Retry failed* (up to 500 jobs). The webhook problems list shows reports for
  numbers no clinic owns.
- **A channel misbehaving for one clinic**: Clinic → Channels → *Disable* (nothing is sent on it, never through another sender).

## Emergency: switching row-level security off (feature 028)

Only if a policy defect locks every clinic out and cannot be fixed quickly — **a platform-owner decision, recorded in the
post-mortem**. While it is off the database no longer keeps clinics apart; only the application code does.

1. As the database owner: `psql "$DATABASE_MIGRATION_URL" -f deploy/scripts/rls-off.sql` (disables RLS on every table that has a policy; the policies stay).
2. Fix the defect (a migration or a role flag — `rls-check` shows what is wrong).
3. Switch it back on: `psql "$DATABASE_MIGRATION_URL" -f deploy/scripts/rls-on.sql`, then `node dist/cli/rls-check.js` must exit 0.

## Post-mortem template

Fill this in for every Critical or High incident (optional but recommended for Medium), within a day or two while
details are fresh:

```
## Incident: <short title>
Date / time (start — resolved):
Severity (Critical/High/Medium/Low, per docs/operations/support.md):
Who was affected (role(s), screen(s), how many):

### What happened
<timeline: first symptom, what was tried, what fixed it>

### Root cause
<the actual cause, not just the symptom>

### Contain / restore actions taken
<e.g. rolled back to tag <sha>, restarted redis, revoked user X's sessions>

### Notification
<who was told, when, and — if patient data was exposed — the counsel/legal-timeline decision>

### Follow-up (tracked separately, e.g. as a repository issue or a tasks.md entry)
- [ ] <prevents recurrence>
- [ ] <monitoring/alerting gap this exposed, if any>
```
