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

## WP-04-T031-06 · The platform's registry of installations

- **Master task:** T031 (follow-on to T031-03) · **Suite:** OPS-05, the platform half · **Evidence:** `EV-T031-06-REGISTRY`
- **Lead:** platform
- **Order:** 5 · **Depends on:** T031-03 for the route, and on T132's transfer record for what a row must carry
- **Work:** a table on the platform side holding one row per registered installation. The clinic's own identity table holds exactly one row per database by design, so it can record which clinic this installation belongs to but cannot be the list many installations are read from. This unit moves the platform's record to a table that can hold them, takes `errors.organization_already_registered` with it and its entries in both locale catalogues, and gives T085 the read route its view is built on.
- **Tests:** a second clinic's registration adds a second row; the same installation registering twice updates one row; a clinic that already hosts an installation is refused with `organization_already_registered`; the read route answers for one installation by identifier and enumerates for the platform view.
- **Acceptance:** a registration recorded on the platform survives a restart of the clinic's own database untouched, and T085's view can list what the registry holds.
- **Not covered:** the registry's columns are an open question in this unit - what a row has to carry to be superseded depends on T132's transfer record, which is not written yet. The clinic's identity row keeps its registration columns as the clinic's own record of which clinic it belongs to.
- **Rollback:** additive; the clinic-side route keeps working until the registry route replaces its storage
- **Status:** Recorded, not started

## Ordering, in one line

`T031-01 → T031-02 → (T031-03 ∥ T031-04) → T031-05 → T031-06`. T031-03 builds to OD-42's recorded answer (option 2); T031-02 and T031-04 are buildable under any of the three, which is why they come first.
