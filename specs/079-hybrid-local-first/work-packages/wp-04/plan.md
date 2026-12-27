# WP-04 | Plan for T031

Companion to [`spec.md`](spec.md), [`tasks.md`](tasks.md) and [`acceptance.md`](acceptance.md). Five local tasks in three stages. The order is not a preference: the identity record and its key storage are worth nothing before the audit says what an installation already is, and registration cannot be designed before the record it registers exists.

| Stage | Task | Produces | Depends on |
|---|---|---|---|
| Audit | WP-04-T031-01 | this document set | — |
| Identity | WP-04-T031-02 | the `Installation` record, the key pair and its storage | T031-01 |
| Registration | WP-04-T031-03 | the activation-time registration and the platform's record of it | T031-02 |
| Offline recognition | WP-04-T031-04 | the local verification primitive and its manifest entry | T031-02 |
| Proof | WP-04-T031-05 | the OPS-05 installation cases and the G12 identity case | T031-03, T031-04 |
| Registry | WP-04-T031-06 | the platform's own registry of installations, one row per registered installation | T031-03, T132 |

## 1. Shape

**The record.** One table, one row per installation, no tenant column and no RLS policy - the same shape `InstallationState` already has and for the same reason: an installation exists before any organisation does, and a policy keyed on a tenant would refuse the row that says which installation this is. It holds the identifier, the public key, the organisation once registered, the registration state, and the timestamps. The private key is not in it (§spec 5).

**The mint.** Generation happens once, at install, on the host: the identity file is written where the application role reads it, the public half goes into the row, and the backup manifest records the identifier beside the queue id it already records. Re-running the mint refuses rather than replacing - a replaced identity is an installation that has lost the licences it was granted.

**The registration.** A platform route that takes the installation's identifier and its proof, and records it against a clinic. It is the only new platform route in this package, it is audited like every other, and it is idempotent: a second registration from the same identity updates the row rather than creating a second one. The route takes the identifier in the body, never in the path (SEC-06).

**Where the registration lives.** Corrected 27 December 2026, while writing OPS-05 §2's cases: the clinic's identity table holds one row per database by design (`CHECK id = 'installation'`), so it is the clinic's own record and not a registry that many installations are read from. The platform side gets its own table, one row per registered installation, and that is WP-04-T031-06 below - recorded here, not built.

**The offline primitive.** A function that answers "is this statement signed by the key this installation holds?" - no network, no platform, no clock trust beyond the local one. T033 builds the entitlement on it. T031 ships the primitive and its test, not the entitlement.

## 2. Affected paths, as expected before the work starts

| Path | What changes |
|---|---|
| `server/prisma/schema.prisma` | the `Installation` model, its migration, and no change to `InstallationState` |
| `server/src/modules/installation/` | the mint, the read, the registration service and its route if the route lands here |
| `server/src/config/env.ts` | `installationId` keeps its queue meaning; the identity is a second, independent value and does not replace it |
| `server/src/recovery/config.ts`, `server/src/cli/verify-restore.ts` | the manifest carries the identity beside the queue id it already carries |
| `deploy/windows/native/native-stack.ps1` | the mint step in the installer, after the database exists |
| `server/tests/installation/` | the cases in [`acceptance.md`](acceptance.md) |
| `docs/api/openapi.json` | the registration route, regenerated on the final tree |

## 3. Risks and how they are held

| Risk | Held by |
|---|---|
| A second identity minted over the first, orphaning licences | the mint refuses when the file or the row exists; the case is in T031-05 |
| The private key reaching the database or the dump | the key is a file outside the schema; the restore case asserts a dump without the key cannot prove itself |
| `installationId` (queue) and the identity drifting apart | they are two values with two jobs; the spec says so and the registration records both, so a mismatch is visible rather than silent |
| A registration route that lets an unauthenticated caller claim a clinic | the route requires the installation's proof, not only its identifier; the refusal is a named case |
| OD-42 answered as option 3 later | §spec 6 records the additive path; no control route exists under T031 |

## 4. Rollback

- **T031-02:** drop the table and the mint step. Nothing else reads it until T031-03 lands.
- **T031-03:** remove the route; the registration rows stay as a record of what was claimed and become inert.
- **T031-04:** the primitive is additive; removing it removes the only caller (none on master yet).

## 5. What this plan does not schedule

OD-33's transfer work (T132), the signed entitlement (T033, WP-08), the platform's device view (T085, WP-09), and pairing (WP-06). Each is named here so that a later reader does not find it missing by accident.
