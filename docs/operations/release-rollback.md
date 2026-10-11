# Release and rollback

How to cut a release and roll it back, using `deploy/scripts/{deploy.sh,rollback.sh}` (Phase 5, US3, decision
D11). See `docs/operations/incident-response.md` for a failed deploy specifically, and `docs/operations/
go-live-checklist.md`/`deployment.md` for the first deploy.

## How a release becomes available

Every push to `master` with every other CI job green (`lint-types`, `server-test`, `client-test`, `migrations`,
`audit`, `build`, `e2e`) runs the `publish` job, which pushes a matching pair of images to GHCR:

```
ghcr.io/<owner>/clinic-api:<sha>
ghcr.io/<owner>/clinic-web:<sha>
```

`<sha>` is the commit's hash — that is the "tag" every command below means. `master` only receives commits whose
checks passed (decision D12) — there should be no `<sha>` on `master` whose `publish` run failed.

## Migrations: expand first, remove later

From this feature on, a migration must keep working with the **previous** release's code, so a rollback (starting
the previous images against the **same**, already-migrated database) never needs a database restore:

- **Add** a column/table/enum value in the release that starts using it; **never drop or rename** a column a
  previous release still reads in the same migration that adds its replacement — do that in a later release, once
  nothing still running needs the old shape.
- `scripts/check-migration-safety.mjs` (CI's `migrations` job) fails a new migration that contains destructive SQL
  (`DROP COLUMN`, `DROP TABLE`, a column type change that loses data, etc.) unless it carries a `-- rollback-safe:
  <reason>` comment explaining why it is safe anyway (e.g. the column was added and never read in the very same
  release, so no previous release depends on it).

## Deploying a release

```sh
deploy/scripts/deploy.sh <tag>
```

What it does, in order:

1. Records the **currently running** tag in `deploy/.release-previous` (only if it differs from `<tag>`).
2. Sets `IMAGE_TAG=<tag>` in `deploy/.env`.
3. Pulls the `migrate`/`api`/`web` images for that tag (skipped quietly if the tag is local-only, e.g. a smoke
   test — the already-tagged local images are used instead).
4. Runs the migration **as its own step** (`docker compose run --rm --no-deps migrate`) — checked *before* `api`
   is ever named. If it fails, the script reverts `IMAGE_TAG` back to the previous value and exits 1; the
   previous release's `api`/`web` containers are **never recreated** by this script, so they keep running
   unaffected (`docker compose up -d` would otherwise recreate a named service's container up front, before
   honouring any `depends_on` condition — this is why the migration is its own explicit gate rather than relying
   on Compose's dependency ordering).
5. Starts the new `api`, then `web`.
6. Starts/restarts `backup` (a failure here is logged as a warning, not treated as a failed deploy — the backup
   service is supplementary to the release itself).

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

Because migrations are additive-only (see above), rolling back never needs a database restore — the previous
release's code simply ignores whatever the newer release's migration added. If a rollback is needed because the
database itself was corrupted (not just the new code being bad), that is a restore, not a rollback — follow
`docs/operations/backup-restore.md` instead.

## After either one

```sh
curl -s https://<SITE_ADDRESS>/health/ready
docker compose -f deploy/compose.yaml ps
```

Confirm `api`/`web` are healthy and the version behaving as expected (walk one or two screens). Keep
`deploy/.release-previous` and `deploy/.env`'s `IMAGE_TAG` as the source of truth for "what is running now" — do
not hand-edit `IMAGE_TAG` outside these two scripts, or the next rollback will record the wrong previous tag.
