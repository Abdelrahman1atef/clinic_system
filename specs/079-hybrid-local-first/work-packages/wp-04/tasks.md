# WP-04 | Local task register for T031

Children of T031 only. T132 belongs to the same package and is not specified here. Each child has one accountable lead, its own order, tests and evidence requirement. Evidence IDs follow the register's `EV-` convention; none has a run record yet, and this file does not create one.

## WP-04-T031-01 · Audit the installation surfaces and specify the identity

- **Master task:** T031 · **Suites:** OPS-05, G12 · **Evidence:** `EV-T031-01-SPEC`
- **Lead:** specification (this document set)
- **Order:** 1 · **Depends on:** T020 (code-complete; OPS-10 walk open, recorded as a blocker rather than a prerequisite met)
- **Produces:** `spec.md`, `plan.md`, `tasks.md`, `acceptance.md`
- **Acceptance:** every "confirmed" claim cites a path read at `97a31e64`; every "missing" claim says how it was checked; the one decision that is the owner's (OD-42) is put to him as options with a recommendation rather than settled here; the inherited T020 gap is recorded in the document rather than assumed away
- **Rollback:** not applicable (documentation)
- **Status:** Specified. Not implemented, not verified, not accepted.

## WP-04-T031-02 · The installation identity and where its key lives

- **Master task:** T031 · **Suites:** OPS-05, G12 · **Evidence:** `EV-T031-02-OPS-05`
- **Lead:** installation
- **Order:** 2 · **Depends on:** T031-01
- **Affected paths:** `server/prisma/schema.prisma` (`Installation`), a migration, `server/src/modules/installation/`, `deploy/windows/native/native-stack.ps1`
- **Work:** one row per installation holding the identifier, the public key, the registration state and the timestamps; the mint at install writing the private key to a file the application role reads and no other role can; the mint refusing when either already exists; the backup manifest carrying the identifier beside the queue id it already carries
- **Tests:** a fresh install mints exactly one identity and a second mint refuses; the private key is not in the database and not in the dump; a restored copy keeps the identity it was taken with and is `recovered` until activated; two installations never share an identifier
- **Acceptance:** an installation can be named, and the name survives a restore and refuses to be replaced
- **Rollback:** drop the table and the mint step

## WP-04-T031-03 · Registration with the platform

- **Master task:** T031 · **Suite:** OPS-05 · **Evidence:** `EV-T031-03-OPS-05`
- **Lead:** platform tenant
- **Order:** 3 · **Depends on:** T031-02. OD-42 is decided (option 2, a credential for identification only, recorded in `spec.md` §5), so this task builds to that shape: the credential identifies the installation and opens no control route
- **Affected paths:** `server/src/modules/platform-tenant/` or a new `platform-installation` module, `server/src/modules/platform-audit/platform-audit.registry.ts`, `docs/api/openapi.json`
- **Work:** a platform route taking the installation's identifier and its proof in the body, recording it against a clinic; idempotent on the identifier; audited with its own action and an allow-list that cannot carry the proof; a refusal when the proof does not verify
- **Tests:** a registration is recorded with its clinic, actor and time; a second registration from the same identity updates rather than duplicates; an identifier that was never minted is refused and the refusal is audited; an identifier already registered to another clinic is refused. No proof of possession is taken here: T033 (WP-08) verifies a statement against the public key this registration stores, and that guarantee is recorded in [WP-08's acceptance](../wp-08/acceptance.md)
- **Acceptance:** the platform can say which installation hosts which clinic, and cannot be made to say it twice or for a false proof
- **Rollback:** remove the route; the rows stay inert

## WP-04-T031-04 · Offline recognition of the installation's own key

- **Master task:** T031 · **Suite:** G12 · **Evidence:** `EV-T031-04-G12`
- **Lead:** entitlement
- **Order:** 3 (parallel with T031-03) · **Depends on:** T031-02
- **Affected paths:** `server/src/modules/installation/` (the verification primitive), the manifest reader in `server/src/cli/verify-restore.ts`
- **Work:** a function that verifies a statement against the installation's own key with no network; the manifest entry that names the identity a recovery point was written under, read back and compared
- **Tests:** a statement signed by this installation verifies; the same statement fails against another installation's key; the check makes no network call (asserted by the absence of a client, not by a comment)
- **Acceptance:** the identity can answer for itself with the network down, which is what T033 will build on
- **Rollback:** additive; no caller on master yet

## WP-04-T031-05 · The OPS-05 installation cases and the G12 identity case

- **Master task:** T031 · **Suites:** OPS-05, G12 · **Evidence:** `EV-T031-05-OPS-05`
- **Lead:** verification
- **Order:** 4 · **Depends on:** T031-03, T031-04
- **Work:** the OPS-05 installation half as cases - a clean install on a supported edition mints its identity and registers, the install is refused when the mint cannot write its key, and a restore onto clean hardware presents the restored identity rather than a new one - and the G12 identity case: an entitlement minted for one installation does not verify on another
- **Tests:** the cases themselves, each named for what it proves
- **Acceptance:** adding an install path that mints no identity, or a registration that accepts an unproven claim, fails the suite
- **Rollback:** additive

## Ordering, in one line

`T031-01 → T031-02 → (T031-03 ∥ T031-04) → T031-05`. T031-03 builds to OD-42's recorded answer (option 2); T031-02 and T031-04 are buildable under any of the three, which is why they come first.
