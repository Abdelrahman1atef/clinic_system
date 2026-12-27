# WP-04 | Acceptance and release gates for T031

Companion to [`spec.md`](spec.md) and [`tasks.md`](tasks.md). Everything here is automated except where it says otherwise, and nothing here authorizes a proof run, a deployment or a measurement.

## 1. OPS-05, the installation half · a clean install has an identity, and keeps it

**Setup.** A supported edition, a clean machine, the installer as shipped.

**Assertions.**

1. The install mints exactly one installation identity: one row, one key file, one identifier recorded in the backup manifest.
2. Running the mint again refuses and leaves the existing identity untouched - the identifier, the public key and the key file are byte-identical afterwards.
3. The private key is absent from the database and from a dump taken after the install, checked by searching the dump for the key's material rather than by trusting the code path.
4. A backup taken after the install, restored onto clean hardware, presents the restored identity: the identifier in the manifest is the identifier the application reports, and `InstallationState.mode` is `recovered` until activation.
5. A restore that carries the dump but not the key file is an installation that cannot prove itself, and says so rather than failing silently. **The two states are kept apart, because conflating them broke restores:** a key file that was **offered and is missing** is `no-key` and the run fails, with a message naming the key file; **no key file offered at all** is `not-checked` and the run passes, because an omission in the caller's arguments is not evidence about the machine - treating it as one ended every restore of a minted installation at its last step, with the copy intact. The registration is not part of either: it takes no proof (§2).
6. Two installations minted on two machines never share an identifier, checked over a batch of generated identities rather than by inspection.

## 2. OPS-05, the registration half · the platform knows which installation hosts which clinic

1. A registration records the installation, the clinic, the actor and the time, and the platform can read it back by its identifier - `GET /platform/installations/:id`. **There is no list route**, so nothing enumerates registrations today: the three routes are `POST`, `GET /:id` and `DELETE /:id` (`platform-installation.routes.ts`), and T085 builds the platform view that will.
2. A second registration from the same identity updates the row: one row, not two.
3. A registration naming an identifier that was never minted is refused, and the refusal is audited with its actor and action. **There is no proof of possession at registration** - see the note below.
4. A registration naming an identifier already registered to another clinic is refused.
5. The registration route takes the identifier in the body, never in the path (SEC-06), and its audit allow-list carries no key material, because the route is given none.

**Why there is no proof here, in one sentence:** recording where an installation lives is not the same act as proving it is that installation, and the proof of possession belongs to the licence path - [WP-08's acceptance](../wp-08/acceptance.md), T033 - which verifies a statement against the public key this registration stores. The spec asks for the record (§3.2) and hands verification to T033 (§4); an earlier draft of this file promised the proof here, which the code never took and the spec never asked for.

## 3. G12, the identity half · recognition with the network down

1. A statement signed by this installation's key verifies with no network reachable.
2. The same statement does not verify against a second installation's key.
3. The verification makes no outbound call, asserted by the module having no HTTP client in its import graph rather than by a comment.
4. An entitlement signed for installation A and presented on installation B is refused by T033's verifier - **this case is written here and implemented with T033 (WP-08)**, because the entitlement does not exist yet; until then it is recorded as blocked rather than passing.

## 4. Regression coverage this package must not break

| Area | Existing test that must stay green |
|---|---|
| The installation id as a queue namespace (T016-02) | `server/tests/config/installation-id.test.ts`, `server/tests/queue/installation-isolation.test.ts`, `server/tests/cli/queue-namespace-drain.test.ts`, `server/tests/deploy/local-installation-id.test.ts` |
| Recovery state and the restore path | `server/tests/cli/verify-restore.test.ts`, `server/tests/recovery/config.test.ts`, and the `server/tests/recovery/` cases |
| Backup manifest | `server/tests/architecture/backup-manifest.test.ts` |
| Tenant tables and RLS | `server/tests/architecture/tenant-tables.test.ts`, `tenant-scope.test.ts` |
| Platform audit coverage | `server/tests/platform/audit-registry.test.ts` (T090-02) and `audit.test.ts` |
| Organisation creation pin | `server/tests/architecture/organization-creation.test.ts` - a new suite that creates a clinic moves it |

## 5. What is not measured here

No performance budget is proposed for the mint or the registration: neither has a traced ceiling, and OD-40 approves the §32 method only. A run that measures them is a separate decision, and a missing measurement is named as missing rather than passing.

## 6. What waits on the owner

Nothing in §1-§4 waits on him: OD-42 is decided (option 2, a credential for identification only, `spec.md` §5, recorded 26 December 2026), so §2's registration lands with a credential that identifies the installation and with no route in the other direction.

What would need his word is option 3 - a route by which the platform commands a clinic's machine. OD-42 fences it, and nothing here or in T031's implementation is permission for it: a case that adds one fails §2's fifth assertion (the route takes its identifier in the body and its audit allow-list cannot carry the proof) only in part, so the guard is the spec's own sentence and the review that reads it, not a test that could pass by accident.

## 7. The platform registry · recorded, not in this slice (WP-04-T031-06)

§2's registration is recorded on the clinic's own identity row, which holds one row per database by design. The platform side needs a table that holds many installations - one row per registered installation - and that is WP-04-T031-06, recorded 27 December 2026 from what OPS-05 §2's cases found (issue #938). It is not measured here and not built in this slice.

- A second clinic's registration adds a second row; the same installation registering twice updates one row.
- A clinic that already hosts an installation is refused with `organization_already_registered` - the refusal §2.4 asks for, which the clinic-side service cannot reach and which moves to the registry with it.
- The registry's read route answers for one installation by identifier, and enumerates for T085's view.
- What a row must carry beyond the identifier, the clinic and the time is an open question in that unit: it depends on T132's transfer record, which is not written.
