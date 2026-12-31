# Restoring onto a replacement machine

T039-01 (079 WP-05). What happens when a clinic's machine dies and the data comes back on different hardware: what the product does, what a
person has to do, and what none of it protects against.

The plan's requirement is `master-plan-r3.md` §19.5, thirteen steps. `restore.sh` already covered steps 1-8 (credentials, a clean
destination, versions, the manifest, PostgreSQL and its roles, the documents, RLS and permissions, the reconciliation check). This page
covers what was missing — steps 9, 11 and 12 — and it is written to be read on the worst day, so it is a procedure and not a design note.

## The shape of a restore

A restore produces a **read-only recovered installation**. It serves reads and refuses every write, with a 503 that says what it is and when
it was armed. The refusal is mounted ahead of every router, so it covers the surfaces that never reach a signed-in clinic route as well: a
public signup, a provider webhook and a platform-console write are all writes into a copy nobody has reconciled yet. Three requests are
allowed through while it is frozen, and each one is on the list for a reason:

| Allowed while recovered | Why it has to be | What it writes |
| --- | --- | --- |
| `POST /api/v1/auth/login` | nothing can be read without a session | `users.last_login_at` and the membership's login stamp, and a `login` row in `audit_logs` |
| `POST /api/v1/auth/refresh` | the session sign-in opened is refreshed the same way | Redis only — no table, no audit row |
| `POST /api/v1/auth/logout` | refusing it would leave sessions alive on a frozen copy | a `logout` row in `audit_logs` |

The two audit rows are append-only and are part of the record of who looked at the recovered copy, which is why they are accepted rather than
treated as a hole in the freeze. Everything else is refused.

It stays that way until someone activates it, on that machine, with their name and a reason. Nothing about the old host is
trusted: every session minted before the restore is refused, and the old machine has to be retired by hand.

`GET /health/ready` says the same thing: 503 with `failing: ["installation_state"]` until the activation, and 200 only once a write is accepted. The hosted
container still counts as healthy meanwhile, because it is serving the reads. The first save after the activation is accepted: a running clinic does not
hold on to the refusal.

One case worth knowing about: if the installation **cannot read its own state** — a missing migration, an unreachable database — it refuses
writes too, and says so (`errors.recovery_state_unreadable`). A guard that cannot see its subject does not get to report that writing is fine.
Reads are still served, and a write could not have succeeded without the database anyway.

That is deliberate. Fencing a previous host — proving it cannot come back and write — needs a control plane the product does not have (WP-09,
deferred). Rather than claim a fence it cannot build, the product refuses to become a second writable authority on its own.

## What `restore.sh` does now

```sh
restore.sh <dump> --key /keys/<private key> --target "<owner database URL>" \
  --operator "Dr. Sami" --reason "machine replaced after disk failure" \
  --files /restored-uploads
```

`--operator` and `--reason` are required. After the data load and before the verification, the script arms the installation:

- `installation_states` is set to `recovered`, with `armed_at`, the operator and the reason;
- the **session epoch** moves to now, so every token issued before that instant is refused (15-minute access tokens included);
- every session in Redis is deleted — the refresh sessions and their idle markers. Redis is not part of a backup, so a clean host has none;
  this is for the case where a restore lands on a machine whose Redis survived.

The state lives in the restored database, so it travels with the copy it describes: a recovered installation cannot be made writable by
restarting it, restoring it again, or copying the data somewhere else. If the arming fails, the script refuses and says the data is restored
but the installation is **not** armed — start nothing until it is.

## Activating the replacement

The owner's decision of 2026-12-17 (recorded as OD-31 in `docs/feature079.md`, and here) is that activation is a **local procedure** on the
recovered machine. No vendor code, no control-plane dependency, no remote approval:

```sh
docker compose -f deploy/compose.yaml --env-file deploy/.env run --rm --no-deps --entrypoint sh migrate \
  -c 'DATABASE_URL="$DATABASE_MIGRATION_URL" node dist/cli/recovery-activate.js --operator "Dr. Sami" --reason "old machine retired, verified off the network"'
```

**Exit code 3 is not a failed activation.** `recovery-activate` exits 3 when the activation **committed** and the command could not finish
reporting it - the installation is live, and only the report failed. Do not restore again: read `installation_states` to see who activated it and
when. Exit 1 is the refusal, and the clinic is still read-only.

**Run it in `migrate`, on the owner connection, not in `api`.** The `api` service connects as `clinic_app`, and the grants take INSERT, UPDATE and
DELETE on the installation state away from that role - deliberately, because an application that can lift its own freeze has no freeze. The
`migrate` service is the one that holds `DATABASE_MIGRATION_URL`, the owner connection; `api` has it emptied on purpose (audit SEC-08). Both
recovery CLIs check the role they are connected as and refuse with a message naming the connection to use, so a recipe that gets this wrong
stops before it writes anything rather than failing with a permission error.

It records `activated_at`, `activated_by` and `activation_reason` on the installation, moves the session epoch again — so every session
opened while the installation was read-only is refused too — and writes `installation.activated` to the log. Then, and only then, does it
serve writes.

**Retire the old machine.** Unplug it, or wipe it, or take its disk out. Nothing in this procedure can check that you did, and an old host
that comes back up is a second writable clinic.

## Where the activation record lives

**Decision (2026-12-17):** the record of who activated a recovered installation, when and why, lives in `installation_states`
(`activated_at`, `activated_by`, `activation_reason`) and in the `installation.activated` log line — **not** in the clinic `audit_logs`
table.

Why, so nobody goes looking for it in the wrong place:

- `audit_logs` requires a tenant `organization_id` and an `AuditAction` value from an enum that has no entry for an installation-level
  event. A row there would mean a new enum value, a new registry entity and a migration of its own.
- A recovered installation has **no tenant and no request context before it is activated** — that is the state it is in. An audit row keyed
  to an organization would have to invent one.
- The property that matters for a recovered copy is that the record travels with the data it describes. `installation_states` is a row in the
  restored database, so it does, and it is the row the guard itself reads.

This is a decision, not a gap: if a later task needs installation events in the clinic audit trail, it should add them as a class (an action
value and a registry entity for installation-scope events), not by attaching this one to a tenant that does not exist yet.

## What this does not protect against

Say it plainly, because it is the limit of the decision:

- **An insider with the disk and the key.** Anyone who holds both can produce a "recovered" installation that looks authorised, because
  activation is local and the record names an operator it cannot verify. What the procedure buys is that the hand-over is deliberate, dated
  and written down — not that it is proven.
- **A previous host that is still alive.** The product refuses writes on the recovered copy; it cannot make the old one stop. Two writable
  authorities are prevented by retiring the old machine, which is a person's job.
- **A stolen key.** If the key and a backup copy leave the clinic together, the data is readable. That is why the key and the target are
  kept apart (`docs/operations/local-backup-keys.md`).

The owner chose this over holding activation until WP-09 exists. Holding would have meant a clinic that has lost its machine stays read-only
until the vendor is reachable — for an offline-first product, most of the time. The trade is recorded so that the next person knows it was
chosen, not overlooked.

## The rehearsal, and its record

The objectives in §19.4 are rehearsed by `deploy/backup/rehearse-local.sh` against disposable containers: the real backup image, the real
`backup.sh` and `restore.sh`, a database written to while the backup runs, and a restore into a brand-new cluster. It then proves the recovered
copy is read-only until it is activated, and writes a record with one row per objective - the target, the number, the verdict and where the
number came from - into `docs/operations/rehearsals/`. An objective the rehearsal could not measure is recorded as `NOT MEASURED` and fails
the record; a failed rehearsal is kept, because the failures are the evidence. `docs/operations/rehearsals/README.md` has the format.

## The recovered installation, step by step

| §19.5 step | Who | How |
| --- | --- | --- |
| 1. Authorized recovery credentials | person | the private key from the clinic's key media (`local-backup-keys.md`) |
| 2. Clean destination | `restore.sh` | refuses a non-empty target; `--force` replaces, never the live database |
| 3. Runtime and package versions | `restore.sh` | the image is built from the same release tag as the dump |
| 4. Authenticated manifests | `restore.sh`, `check-key.sh` | the manifest is decrypted and parsed; `check-key.sh` proves the key first |
| 5. PostgreSQL and roles | `restore.sh` | `pg_restore`, then `db-roles` for the application roles and grants |
| 6. Files and encryption material | `restore.sh`, `restore-documents.sh` | the encrypted mirror is decrypted back to its original paths |
| 7. RLS, permissions, tenant boundaries | `restore.sh` | `rls-check` as `clinic_app`, and `verify-restore` as `clinic_bypass` |
| 8. Clinical, financial, inventory history | `restore.sh`, person | `verify-restore` compares the counts and totals in the manifest; T040-01 rehearses it |
| 9. Invalidate previous sessions | `restore.sh` | the session epoch, plus the Redis purge |
| 10. Reconcile pending external operations | person | the manifest lists them; reconcile before activation |
| 11. Fence or retire the previous host | person | physically retire it — the product refuses writes on the recovered copy instead of claiming a fence |
| 12. Reauthorize the replacement | person | `recovery-activate` on the recovered machine, with a name and a reason |
| 13. Verify a new recovery point | person | run a backup from the recovered installation and `check-key.sh` it |
