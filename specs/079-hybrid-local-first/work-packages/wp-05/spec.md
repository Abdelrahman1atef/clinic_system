# WP-05 | Mandatory local backup and recovery

Draft downstream specification, 2026-12-17. Written against master `a989dfe3`. The [frozen master](../../master-plan-r3.md) §§19, 26, 28, 29, 32, 39 and 40, the [central register](../../progress-register.md) and the [package prompt](../../agent-prompts/WP-05-local-backup-and-recovery.md) govern this package. This file is the §39 template filled for WP-05. Nothing here authorizes a source change.

**Status: Proposed.** Authority: the owner's instruction that the plan is the work and its offline part comes first, treated by the coordinating agent as authorization to specify the offline packages. Specification only.

## 1. Objective and boundaries

**Business value.** A clinic that runs without internet has no cloud safety net. Its only recovery is the copy it holds itself, and a backup that has never been restored is a hope rather than a backup. This package makes the local copy complete (database, documents, keys, configuration, version), encrypted, restorable on a clean machine with no network, and visible to the clinic that depends on it.

**Master trace.** Tasks T036, T038, T039, T040, T071, T126. Gaps: G14 (backup and synchronization boundaries, P0), G21 (privileged local access and secrets, P1), G22 (complete database, attachment and key recovery, P1), G23 (independent recovery and ransomware resilience, P1), G78 (activation recovery and transfer, P0), G79 (live storage encryption, P0), G80 (signing and backup key lifecycle, P0), G09 (deployment and data-product boundaries, P0). Suites: DR-01 to DR-07, SEC-06, SEC-07. Requirements: FR-009, FR-010, FR-011, FR-015, FR-016, FR-019, FR-030, FR-032, FR-089, FR-090, FR-091, FR-092.

**Included.** The recovery point and its manifest; key hierarchy and custody; the local schedule and the independent-copy rule; encrypted attachments; clean-host restore; clinical and financial recovery rehearsals; live storage encryption by edition; the clinic-facing evidence that a backup happened.

**Excluded.** The optional encrypted cloud backup service (WP-11 T037, T072, T073). Signed installation and updates (WP-06). Offline licensing and activation (WP-08 T033). Migration rehearsal and the pilot (WP-22). No new pricing, retention period or regulatory claim.

**Release boundary.** WP-05 supplies evidence to WP-06, WP-11, WP-21 and WP-22. It ships nothing on its own, and its DR suite is a prerequisite of the recovery gate in §29.

## 2. Existing implementation

Verified in this repository at `a989dfe3`. This package extends a working backup path, it does not invent one.

| Fact | Where |
|---|---|
| A backup image, an hourly and a 02:00 daily schedule, and a manual entry point | `deploy/backup/Dockerfile`, `deploy/backup/crontab`, `backup.sh` |
| The dump and the manifest are taken from **one snapshot**: a repeatable-read transaction exports a snapshot, `pg_dump` runs inside it with `--snapshot`, and the counts are read in the same transaction | `deploy/backup/backup.sh:78-100` |
| The dump runs as the audited bypass role, and the run fails loudly unless that role really bypasses every policy | `backup.sh:26-52` |
| The manifest is exact per-table row counts plus the applied migrations | `backup.sh:86-100` |
| A dump that `pg_restore` cannot even list fails the run | `backup.sh:103` |
| The dump and the manifest are encrypted with the owner's age public key | `backup.sh:105-106` |
| Upload to `$BACKUP_REMOTE` hourly and daily, and a documents mirror | `backup.sh:108-114` |
| Retention (48h hourly, 35d daily) runs only after this run's own upload succeeded | `backup.sh:121-123` |
| Success pings `$BACKUP_HEARTBEAT_URL`; failure writes a structured alert line and exits non-zero without touching retention | `backup.sh:30-34`, `:125-127` |
| Restore refuses a non-empty target, refuses to target the live database, restores as the owner with `--no-owner --no-privileges`, re-creates the application roles, then runs `rls-check` as `clinic_app` and `verify-restore` as `clinic_bypass` against the manifest | `deploy/backup/restore.sh:7-18`, `:114-137` |
| A repeatable local rehearsal exists: real image, real scripts, synthetic data, a database written to during the backup, and a cluster that has never seen the application roles | `deploy/backup/rehearse-local.sh` |

**Contracts to preserve.** The manifest format is the restore contract. The empty-target rule, the live-database refusal, the RLS bypass assertion and the no-password-in-output rule are safety properties, not implementation details.

**Invariants.** A backup that cannot be verified is a failure, not a success with a warning. A restore never targets the database this server is running on. Nothing prints a password or a secret. The private key never lives on the clinic host.

## 3. Required changes

Each item below is a gap this package exists to close, with the evidence for it in the tree at `a989dfe3`.

**3.1 Documents are mirrored unencrypted, and §19.1 says that must close before distribution.** `backup.sh:112-114` copies `/uploads` to `$BACKUP_REMOTE/files/` with `rclone copy` and no encryption, while the dump and the manifest beside it are age-encrypted. On a clinic's own USB disk that is unencrypted patient documents next to an encrypted database, which is worse than either alone: it looks protected and is not. T071 closes it, and the check is that nothing lands in the target that is not age-encrypted.

**3.2 The only success signal leaves the building.** `backup.sh:125` pings an external monitor and `server/src/config/env.ts:539` makes `BACKUP_HEARTBEAT_URL` mandatory in production. A disconnected clinic has no monitor, and a clinic that never connects cannot learn from a remote dashboard that its backup stopped. There is **no clinic-facing surface at all**: nothing in `client/src` and no route in `server/src/app.ts` reports backup state. §19.2 requires a last-success timestamp; for an offline clinic it is the only signal that matters. T036/T071 add it, and the local equivalent of "a missing heartbeat is the alert" is the clinic's own screen plus a local file the health check can see.

**3.3 Retention depends on a successful upload, and an absent target makes every run fail.** `backup.sh:121-123` runs retention only after this run's own upload succeeded, which is correct against a corrupt backup and wrong against a missing one: a USB disk that is not plugged in fails every run, so no backup is taken, no retention runs, and the local disk fills while nothing says why. The package specifies the behaviour for an absent target explicitly, including what the clinic sees and what happens to the local copy in the meantime.

**3.4 The target is a remote by construction.** `backup.sh:32` requires `BACKUP_REMOTE` and the whole path is built for `rclone`. For a disconnected clinic the target is local media, and §19.2 requires the same-disk case to carry an explicit warning that primary disk failure destroys both the application and its recovery copy. That is a profile decision with a visible consequence, not a path change.

**3.5 Key custody is the decision the whole package hangs on.** Restore needs the age private key (`restore.sh`), and a clinic that loses it has nothing. §19.6/T038 require a data key separated from a wrapping key and from machine-local protection, versioned key history, rewrapping, dual authorization for custody changes, and **a truthful failure when all recovery material is lost**. OD-13 (recovery-key custody) is the owner's decision here, and it is the one item in this package that can make a backup worthless by getting it wrong.

**3.6 Live storage at rest, and the edition decision sharpens it.** T126 must cover database files, WAL, Redis persistence, attachments, temporary exports, caches and logs on every supported edition, and §19.6 says backup encryption alone is insufficient. The owner decided on 2026-12-16 that the product runs on Windows 10 and 11 in any edition, Home included, and withdrew the Pro-or-above requirement. On Home there is no BitLocker with administrator-controlled recovery and no policy surface, so SEC-06 has to state, per edition, what protection is achievable, what is not, and what the clinic is told. OD-34 (minimum protection by edition, custodians, incident authority) is the owner's decision. This is where his edition decision costs the most, and the document should say so plainly rather than imply Home is equivalent.

## 4. Architecture and dependencies

**Upstream.** WP-02 T019 and T118 (diagnostics and tenant classification) precede T036. WP-03 T061 (supported builds and editions) precedes T126. WP-04 T132 (rebinding) precedes T039.

**Downstream.** WP-06 consumes the restore path and the runbooks. WP-11 builds the cloud layer on T036's manifest and T038's keys. WP-21 T048 executes controlled failure and recovery, WP-22 T040 feeds the pilot's recovery gate.

**Contracts and migrations.** No API contract change is intended; the manifest is an internal contract with `verify-restore`. No migration is intended. Adding a local backup-state record is the one place a table may be needed, and it is additive.

**Compatibility.** The hosted deployment's backup path must keep working unchanged: same script, same remote, same heartbeat. Anything added for the local profile is configuration plus additions, never a replacement of the hosted path.

## 5. Task register

See [tasks.md](tasks.md). Eight children, about 35 engineering days.

## 6. Acceptance

See [acceptance.md](acceptance.md). DR-01 to DR-07, SEC-06 and SEC-07, plus the four checks that only an offline clinic needs: an unplugged target, an unencrypted file in the target, retention with no upload, and a lost-key drill that must fail truthfully.

## 7. Rollout and rollback

**Activation.** Backup changes are additive and are activated by configuration. The one irreversible operation in this package is a restore over a live database, and `restore.sh` already refuses that; nothing here weakens the refusal.

**Ordering.** Keys before encryption, encryption before the local target, the local target before retention changes, and the clinic-facing surface last, because it is the only part a clinic can act on and it should not report a state the rest cannot yet produce.

**Data protection.** The private key never lives on the clinic host. Rewrapping keeps the old archives openable for the whole retention window, and the drill proves it on an archive taken before the rotation.

**Known limitations.** Cloud backup is WP-11. Home-edition encryption limits are real and are disclosed rather than solved. Fencing a previous host needs WP-04 and WP-08.

## 8. Progress evidence

Per child: implementation revision, edition and profile, the DR case and its result, restore duration against the four-hour reference, missing-file count, unreconciled financial total, and the review decision at the exact head. Evidence IDs follow `EV-Tnnn-nn-<case>-Rnnn`. No case is claimed here.

## 9. Assumptions, blockers and decisions

**Assumptions.** The clinic host is a single authoritative machine (§6.1). The backup target is media the clinic controls. The age recipient model stays; this package does not replace the cryptography, it completes the custody.

**Blockers.** T036 needs WP-02's diagnostics. T126 needs T061's edition evidence. T039 needs T132.

**Decisions for the owner.** OD-13 (recovery-key custody) and OD-34 (minimum protection by edition, key custodians, incident authority), both with recommendations in [plan.md](plan.md) §5. Neither is applied.

**Future items.** Ransomware resilience testing with throttling is WP-11 T073; this package only requires that the local copy survives the primary host.

## 10. Consistency check

- §19.1's mandatory gap (unencrypted attachment mirror) is the first required change, at the line.
- §19.2's table maps to the acceptance cases: schedule, encryption, manifest, key material, media, retention, quota, restore verification, last-success.
- §19.3's recovery point list is T036's manifest scope, including configuration, keys, version and pending external operation evidence.
- §19.4's objectives appear in the acceptance file as numbers, not adjectives.
- §29: no dependency invented; T036 keeps T019 and T118, T039 keeps T071 and T132, T126 keeps T019 and T061.
- Neighbouring packages: cloud backup, installer and licensing are explicitly out.
