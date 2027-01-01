# Release and rollback

How to cut a release and roll it back, using `deploy/scripts/{deploy.sh,rollback.sh}` (Phase 5, US3, decision
D11). See `docs/operations/incident-response.md` for a failed deploy specifically, and `docs/operations/
go-live-checklist.md`/`deployment.md` for the first deploy.

## How a release becomes available

**Today (CI switched off since 2026-10-18, direct pushes to `master`)** nothing proves a commit passed its checks
(audit 2026-10-25 REL-01). Until CI is re-enabled, a release is:

1. the commit `<sha>` — run the full local gate on it (`AGENTS.md` §3) plus `npm audit --omit=dev` in `server/`, and
   keep the logs;
2. the images built on the server from that commit (`docs/operations/deployment.md` §2), with
   `docker compose -f deploy/compose.yaml --env-file deploy/.env images` (the *IMAGE ID* column) recorded as their digests;
3. a row in the *Release record* at the end of this file: the SHA, the image digests, the gate log, the date and who
   deployed it.

When CI runs again, every push to `master` with every other CI job green (`lint-types`, `server-test`, `web-test`,
`migrations`, `build`, `e2e`) runs the `publish` job, which pushes a matching pair of images to GHCR:

```
ghcr.io/<owner>/clinic-api:<sha>
ghcr.io/<owner>/clinic-web:<sha>
```

`<sha>` is the commit's hash — that is the "tag" every command below means.

**Never run the end-to-end suite (`e2e/`, `npx playwright test`) on a production checkout**: its global setup writes
its own `deploy/.env` and `deploy/secrets/platform-master-key.json`, replacing the real ones (audit OPS-07). Run it on a
separate clone or a staging machine.

## Migrations: expand first, remove later

From this feature on, a migration must keep working with the **previous** release's code, so a rollback (starting
the previous images against the **same**, already-migrated database) needs no database restore — **except** a release
that ships a rollback script (below):

- **Add** a column/table in the release that starts using it. An **enum value** is different (audit REL-03): the previous release's
  Prisma client cannot read a row that holds a value it does not know, so a value added by one release may be **written only by
  the next one** — until then nothing may store it, and the migration says so in a `-- rollback-safe:` note (the safety check
  refuses `ALTER TYPE ... ADD VALUE` without one, and `node scripts/check-migration-safety.mjs --all` checks the whole history against
  the reviewed baseline). **Never drop or rename** a column a
  previous release still reads in the same migration that adds its replacement — do that in a later release, once
  nothing still running needs the old shape.
- `scripts/check-migration-safety.mjs` (CI's `migrations` job) fails a new migration that contains destructive SQL
  (`DROP COLUMN`, `DROP TABLE`, a column type change that loses data, etc.) unless it carries a `-- rollback-safe:
  <reason>` comment explaining why it is safe anyway (e.g. the column was added and never read in the very same
  release, so no previous release depends on it).

## Visit responsibility cutover

Follow the [visit responsibility implementation plan](../agents/visit-responsibility-implementation-plan.md) and retain the endpoint matrix, regression logs, and database rehearsal results for the exact release revision.

1. Keep `CARE_EPISODE_POLICY_MODE=legacy` while the release gates are open. Back up the database and rehearse the upgrade and restore on disposable PostgreSQL. Deploy the additive migrations and compatible API before the client. Check application role safety and forced RLS after migration.
2. Establish the financial and assignment baseline with `node dist/cli/invoice-attribution-check.js --json` and `node dist/cli/care-episode-backfill-check.js --json` on the owner or bypass connection. Restrict access to reports containing identifiers. Run `backfill-invoice-attribution.js` and `backfill-care-episodes.js` first without `--apply` to review their planned changes. Apply in bounded batches with `--apply --maintenance-confirmed` only after the write restrictions in the implementation plan are in force. Rerun both checks before releasing the write restrictions. Investigate disagreements and identify active assignments that need audited resolution. Keep legacy mode during assignment review. For a missing or inactive desk assignment, a manager with `care_episodes.resolve_assignment` can submit an offer through the appointment or encounter `resolve-assignment` endpoint with the current revision, target, idempotency key, reason, `missing_assignment` category and evidence reference. The incoming eligible receptionist must accept the offer through `POST /care-episodes/transfers/:offerId/accept`. Verify the assignment history and rerun the inventory. An offer alone does not resolve an assignment. This path does not assign a missing clinician. Leave any roles that still lack evidence unresolved.
3. Require passing endpoint coverage, server and client regression, restore, parity, and release readiness checks before setting `CARE_EPISODE_POLICY_MODE=strict` on the release target. Exercise takeover, handover, old-assignee denial, assigned desk payment and independent approval in an isolated environment with synthetic episodes before activation on the release target. In legacy mode, the deployed smoke checks can verify readiness, schema compatibility and policy status. Repeat the automated API checks with isolated identities after activation and keep their results with the release record.
4. If an activation check fails, block affected writes or put the API behind a maintenance response while retaining strict authorization. Roll forward with a repaired API and compatible client. A client rollback is allowed if it remains compatible with the strict server. Keep the additive schema and preserve the audit history. An older permissive API or a return to `legacy` is unsafe after activation.

## Deploying a release

```sh
deploy/scripts/deploy.sh <tag>
```

What it does, in order:

1. Records the **currently running** tag in `deploy/.release-previous` (only if it differs from `<tag>`).
2. Sets `IMAGE_TAG=<tag>` in `deploy/.env`.
3. Pulls the `migrate`/`api`/`web` images for that tag. *D1*: a **failed pull stops the deploy** (it reverts `IMAGE_TAG` and exits 1) —
   Compose would otherwise build the "release" from this server's checkout. A local-only tag (a smoke test) sets
   `ALLOW_LOCAL_IMAGES=true` in the environment or `deploy/.env`; then the already-tagged images are used and Compose may build.
4. *043*: builds the `backup` image from this checkout — a build failure reverts `IMAGE_TAG` and exits 1 before anything
   changes (until 043 it was only a warning, and the backup image could not be built at all — audit BKP-01).
5. *D1*: takes a backup (`backup.sh` in the running `backup` service) **before** the migration — a failed one stops here.
6. Runs the migration **as its own step** (`docker compose run --rm --no-deps migrate`) — checked *before* `api`
   is ever named. If it fails, the script reverts `IMAGE_TAG` back to the previous value and exits 1; the
   previous release's `api`/`web` containers are **never recreated** up to this point (`docker compose up -d` would otherwise
   recreate a named service's container up front, before honouring any `depends_on` condition — this is why the migration is its
   own explicit gate rather than relying on Compose's dependency ordering).
   Its last step puts stock recorded before shelves existed on the branch's default shelf, and names each row it placed in the output.
   A failure there prints a warning and does not stop the release; the next deploy tries again.
7. *D1*: starts the new `api` and **waits for it to become healthy** (`up --wait`, up to 120 s — its own `/health/ready` check), then
   `web`. When the API does not become healthy the script **starts the previous release again** (`IMAGE_TAG` back, `api` and `web` up
   with `--no-build`) and exits 1. The migration has already run by then, so the previous release must work against the new schema —
   which is what the expand/contract rule below is for.

While `api` restarts, Caddy's active health check against `/health/ready` notices within a few seconds and shows
the bilingual maintenance page to a browser navigating to the site, and the JSON 503 envelope to the running
application's own API calls — which shows *Service restarting*, retries its reads automatically and never repeats
a save on its own (decision D17). This is expected during every deploy, not an incident.

## Rolling back

```sh
deploy/scripts/rollback.sh
```

Reads `deploy/.release-previous` (written by the last `deploy.sh` run that actually changed the tag) and runs
`deploy.sh <that tag>` — i.e. a rollback is just "deploy the previous release," including re-running `migrate`
(a no-op if the previous release's migrations are already applied, which they are, since nothing was ever rolled
back at the database level). If `.release-previous` is missing or empty, it refuses and tells you so — there is
nothing recorded to roll back to (e.g. this is the very first deploy, or the file was never committed/persisted
across hosts).

Because migrations are additive-only (see above), rolling back normally needs no database restore — the previous
release's code simply ignores whatever the newer release's migration added. If a rollback is needed because the
database itself was corrupted (not just the new code being bad), that is a restore, not a rollback — follow
`docs/operations/backup-restore.md` instead.

### Releases that need a script before rolling back

Rolling back **past** one of these releases runs its script first (audit 2026-10-25 DOC-OPS-09 — after 035 passwords
and second factors are written only to `identities`, so the previous release would bring back old passwords and
factors):

| Release | Script (as the owner, before `rollback.sh`) | Runbook |
|---|---|---|
| 035 identity and memberships | `psql "$DATABASE_MIGRATION_URL" -v ON_ERROR_STOP=1 -1 -f server/prisma/rollback/20261022100000_identity_memberships.sql` | `docs/operations/identity.md` *Rolling back* |
| 049 setup readiness (MVP v1.47) | `psql "$DATABASE_MIGRATION_URL" -v ON_ERROR_STOP=1 -1 -f server/prisma/rollback/20261029100000_setup_readiness.sql` — a default fee *not set* reads 0 again, the columns are NOT NULL / default 0, `billing_confirmed_at` and `pending_signups.owner_is_provider` are dropped (the previous release reads the fees as numbers) | `docs/operations/first-day-setup.md` |
| 050 reception money (MVP v1.48) — *optional* | `psql "$DATABASE_MIGRATION_URL" -v ON_ERROR_STOP=1 -1 -f server/prisma/rollback/20261029110000_reception_money.sql` — puts the system Receptionist's Payments Read back to `all` and removes the `income:read` grants, permission and collections index. Not required: the previous release ignores `income:read` and reads an `own` Payments Read as `all` (the front desk sees what it saw before, never a lock-out) | `specs/050-reception-money/quickstart.md` |

## After either one

```sh
curl -s https://<SITE_ADDRESS>/health/ready
docker compose -f deploy/compose.yaml ps
```

Confirm `api`/`web` are healthy and the version behaving as expected (walk one or two screens). Keep
`deploy/.release-previous` and `deploy/.env`'s `IMAGE_TAG` as the source of truth for "what is running now" — do
not hand-edit `IMAGE_TAG` outside these two scripts, or the next rollback will record the wrong previous tag.

## Moving a pinned image (D3 P10)

Every third-party image (the Dockerfiles' base images and the Compose services: Postgres, Redis, MinIO, Loki, Alloy, Grafana, the
Docker socket proxy, Caddy) is pinned by digest - `image: name:tag@sha256:...`. To move one on purpose: pull the new tag, read its
index digest with `docker buildx imagetools inspect <name>:<tag>`, replace the digest everywhere it appears
(`tests/architecture/image-pins.test.ts` lists the files), rebuild, run the gate, and release as usual. CI scans every image with a
digest-pinned Trivy (a fixable CRITICAL finding fails the build) and keeps a CycloneDX SBOM per image as the `sbom` artifact; the
published images carry SBOM and provenance attestations (`docker buildx imagetools inspect <image> --format '{{ json .SBOM }}'`).

### Two of these names sit behind a pull-through cache, and that is on purpose (2026-12-16)

On 2026-12-16 `ci-main` was red on master for two runs before a test ran: an anonymous Docker Hub pull from a shared runner IP
answered `429 Too Many Requests` from `auth.docker.io/token` on one run and `authentication required - incorrect username or
password` on another, which stopped `migrations`, `server-test`, `build` and `backup-restore` at container setup. The CI pulls -
the workflows' `services:`, the Trivy runs, the images `deploy/backup/rehearse-local.sh` starts, and the e2e stack - now name
`mirror.gcr.io` instead, at the same digest.

`mirror.gcr.io` is a **cache**, not a registry you own: it keeps the images it is asked for often and "periodically removes images
that are no longer requested", with no guarantee that a particular image stays. As a daemon mirror a miss falls back to Docker Hub;
in a `FROM` line or a compose `image:` there is no fallback, and one registry is all you get. That is why the Dockerfiles and the
production compose files were deliberately left on Docker Hub: production pulls node, Caddy, Postgres and the observability images
days apart, which is exactly the profile a cache evicts, and a Hub `429` names itself while an evicted digest does not.

**If a CI pull fails with `manifest unknown` or `not found` on a `mirror.gcr.io` reference, the mirror no longer has that digest -
the reference is not wrong.** Check the tag still exists upstream (`docker buildx imagetools inspect name:tag`) and that the digest
matches the one in the file; if it does, re-pin to the current index digest and run the gate. If the mirror is unreachable rather
than missing the image, the pull fails the same way for every job, and the reference can be pointed back at Docker Hub for that run
without changing the digest - the bytes are content-addressed either way.

## Release record (REL-01 — while CI is switched off; moved here from the archived status report on 2026-11-10)

One row per production deploy: the commit, the images built on the server from it, the gate log kept for that commit. What each release changes for the person running a clinic is in `docs/operations/pilot-notes.md`, in Arabic and English.

| Date | Commit | Images (IMAGE ID) | Gate | Deployed by | Notes |
|---|---|---|---|---|---|
| 2026-10-27 | `044-launch-blockers` (candidate, not deployed) | e2e images built from the branch for the browser run (api / web `:e2e`), not the release — rebuild on the server from the merged commit | full local gate green (feature-log row), e2e 10 / 10 | — | **rebuild the web image**: 043's candidate web image built the operator console against the clinic API (no operator could sign in) — fixed in 044 (0e66baf) |
| 2026-10-26 | `043-pilot-blockers` @ `67e219b` (candidate, not deployed) | local candidates — api `sha256:1ff7ce7d5d44`, backup `sha256:9199646bb870`, web `sha256:123e787b72a4` | full local gate green (`specs/043-pilot-blockers/quickstart.md`), `npm audit --omit=dev` 0 high, rehearsal passed | — | rebuild on the server after the merge with its `PUBLIC_*` values; one Playwright run on staging still owed (TST-01) |
