# Identity and memberships — operations (035)

One person, one sign-in, several clinics. Authoritative rules: MVP spec §6 *Identity* entity and rules 28–33 (v1.31).
Feature folder: `specs/035-identity-memberships/`.

## The model

- **Identity** (`identities`, platform-level): the person's sign-in e-mail (unique, lower case), password, second factor
  and recovery codes, lock-out, last sign-in and last-used membership. The application database role (`clinic_app`) has
  **no access** to this table at all; only the sign-in and identity code read it, through the audited bypass role.
- **Membership** (`users`, one row per person per clinic): roles, branch, status, staff fields, preferences, plan seat,
  sessions and audit trail. `users.email` is a copy of the person's e-mail, unique within the clinic. The old sign-in
  columns on `users` (`password_hash`, `totp_*`, `recovery_codes`, `mfa_enrolled_at`) are **no longer read**; a later
  clean-up migration drops them.
- A staff row created without a person (seed, CLIs, old code paths) gets one automatically: the database trigger
  `users_identity_fill` creates the identity with the row's id. A row that names an existing identity is a further
  membership of that person.

## Deploying the migration (`20261022100000_identity_memberships`)

Not applicable to a fresh install (every database created from 035 on already has `identities`) — this section is for
a database that ran a release before 035.

`identity-check` reads through `DATABASE_BYPASS_URL` (else the owner's `DATABASE_MIGRATION_URL`), never `DATABASE_URL`:
in production that is `clinic_app`, which sees no staff under row-level security — before 043 the check ran there and
reported "No problem found" over an empty table (a false all-clear), and after 035 it was refused (audit 2026-10-25
DOC-OPS-08). The release before 035 has no such CLI, so the *before* run uses the **new** image:

1. **Before**: build or pull the new `<tag>`, then, without deploying it,
   `IMAGE_TAG=<tag> docker compose -f deploy/compose.yaml --env-file deploy/.env run --rm --no-deps api node dist/cli/identity-check.js`.
   It must report no *e-mails that differ only by case* — the migration stops rather than merge two people. Fix any it
   lists (change one of the two e-mails) and run it again. Check that its *Staff rows* figure matches the number of
   staff you expect — `0` means it did not read through the bypass connection.
2. Back up (the hourly backup, or `docker compose exec backup /backup.sh` by hand).
3. Deploy as usual (`deploy/scripts/deploy.sh <tag>` — migrate first, then the new image).
4. **After**: `docker compose -f deploy/compose.yaml exec api node dist/cli/identity-check.js` — one person per staff
   row, no orphan, no e-mail drift. `--json` for a machine-readable report.
5. Nothing changes for staff: everyone has one clinic, signs in as before; sessions open before the deploy keep working.

## Rolling back

Only while no person has been added to a second clinic (the previous release allows one person per e-mail):

```sh
psql "$DATABASE_MIGRATION_URL" -v ON_ERROR_STOP=1 -1 -f prisma/rollback/20261022100000_identity_memberships.sql
deploy/scripts/rollback.sh                      # takes no argument: it starts the release recorded in deploy/.release-previous
```

The script refuses (no change) while an e-mail belongs to several clinics — remove the extra memberships first
(deactivate and delete them in the second clinic, then delete the rows). It copies each person's password and second
factor back onto their staff row, restores the global e-mail unique index, and removes `identities`.
`tests/migrations/identity-rollback.test.ts` replays it on every test run.

**The script removes only its own `_prisma_migrations` row.** A later migration that changes `identities`,
`20261024100000_identity_password_change` (adds `identities.must_change_password`; in every database deployed from
2026-10-24 on), stays recorded as applied after the table is dropped. So, in the same maintenance window and before any
deploy of 035 or later again, also run:

```sh
psql "$DATABASE_MIGRATION_URL" -v ON_ERROR_STOP=1 -c "DELETE FROM \"_prisma_migrations\" WHERE \"migration_name\" = '20261024100000_identity_password_change';"
```

Without that, rolling forward again re-creates `identities` from the 035 migration but never re-runs the later one, so the
`must_change_password` column is missing. The test above does not replay a roll-forward and this extra step has not been
run against a real database; if in doubt, restore from the backup taken in step 2 instead (`backup-restore.md`).

## Day to day

| Situation | What happens / what to do |
|---|---|
| A clinic invites someone who already works in another clinic | A pending membership; the e-mail says *sign in to accept*; the person accepts with their own password (and second factor). |
| A clinic tries to create such a person directly | Refused (`identity_exists`) — use *Invite*. |
| A clinic edits the e-mail or password of a person in several clinics | Refused (`email_shared` / `account_shared`) — the person changes them from *My profile* / *Change password*. |
| A person in several clinics lost their authenticator | A clinic's Owner cannot reset it (`factor_shared`). Platform support: console *Staff search* → the person → *Reset second factor* (identity check per `docs/operations/support.md`, reason, fresh code). Every clinic of the person records it. |
| A person is locked out | The lock is the person's (all clinics). Console *Staff search* → *Unlock* on any of their rows. |
| A clinic is deleted (034) | Its memberships are anonymised; the person is anonymised too only when that was their last clinic. |

## Sign-in behaviour (for support)

After the password: the only clinic; else the clinic whose address is in use; else the only one that can open; else the
last-used one; else the person chooses (the choice lasts 5 minutes). *Switch clinic* in the account menu ends the session
on that device and opens the other clinic (a clinic that requires a second factor asks for it unless the person proved
it in this sign-in).
