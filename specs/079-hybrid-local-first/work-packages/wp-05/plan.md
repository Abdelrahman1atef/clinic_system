# WP-05 | Execution plan

Follow [tasks.md](tasks.md). The existing scripts are the base: `deploy/backup/backup.sh`, `restore.sh`, `rehearse-local.sh`. Nothing in this package replaces them; each child adds to them, and the rehearsal script is the harness every change is proved with.

## Before any child

Run `bash deploy/backup/rehearse-local.sh` on the current tree and keep its output. It is the baseline: a backup taken while the database is being written to, restored into a cluster that has never seen the application roles. Every change in this package re-runs it, and a change that makes the rehearsal slower than the four-hour reference or leaves a missing file has failed before it reaches a clinic.

## T126-01: what the platform can protect

Read the edition evidence from WP-03 `builds.md` and answer per edition: what protects the database files, WAL, Redis persistence, attachments, temporary exports, caches and logs, and what does not. That file is on master: PR #140 merged on 2026-12-16 as `fb6b2520`, so the input this child was waiting for exists, and the earlier note here that it was not on master is corrected. The deliverable is [storage-protection.md](storage-protection.md). The owner decided the product runs on Windows 10 and 11 in any edition, so this child has to state the Home case honestly: no administrator-controlled encryption recovery, encryption at rest dependent on a Microsoft account holding the recovery key, no policy surface. The output is a matrix of achievable protection per edition plus a test on removed media, and it feeds T038-01 directly.

Do not solve Home by pretending it is Pro. The deliverable is the truth per edition plus what the clinic is told.

**SEC-06 on Home was settled by OD-34 on 2026-12-18, by superseding the requirement rather than meeting it.** Master `master-plan-r3.md:1819` allows two outcomes where full-volume encryption is unavailable: qualify an approved equivalent, or exclude the configuration. The owner chose neither - he set the minimum protection himself, at a level that does not include encryption at rest on the disk - so §19.6 is superseded for the disk and the frozen master needs an amendment, recorded as an open item rather than as done. The deliverable writes the condition in the clinic's own sentence and keeps the encrypted backup unchanged.

## T036-01: the recovery point

The manifest today is per-table counts plus migrations. §19.3 requires the recovery point to establish a relationship between the database snapshot, referenced patient documents, clinical images, configuration, required application keys, migration history, application version and pending external operation evidence.

Two properties make this a design task rather than a list: the documents must be captured **as they were at the snapshot**, not as they are when the mirror runs minutes later, and the existing image replacement behaviour removes superseded files, so the capture must protect a file from deletion or replacement until the capture completes. The manifest records a hash per file so `verify-restore` can prove parity rather than count files.

## T038-01 and T038-02: keys

Separate three things that are easy to conflate: the data key that encrypts a backup, the wrapping key that protects the data key, and the machine-local protection that stops a stolen disk from being a stolen clinic. Version the key history, so an archive taken before a rotation still opens after it, and prove that with an archive taken before the rotation rather than after.

Custody is the part with a product consequence: the private key must not live on the clinic host, a lost key must fail truthfully rather than appear to succeed, and a custody change needs two people. OD-13 is the owner's decision and the plan carries a recommendation rather than a default.

## T071-01 and T071-02: the local copy

Encrypt the documents mirror. The check is a scan of the target that fails when any file is not age-encrypted, because the failure this closes is a target that looks protected and is not.

Then the guard that matters more than the path. `BACKUP_REMOTE` is already a plain path as far as rclone is concerned, so pointing it at a mounted USB disk needs no code. What needs code is the case where the media is detached and the mount point still exists: rclone writes to a directory on the primary disk, exits 0, and the run reports success while the only copy sits on the disk the backup exists to survive. The child adds a device comparison between the target and the data directory and fails the run loudly when they are the same device, which is the same-disk warning §19.2 asks for turned into a check rather than a sentence in a manual.

Then the two offline behaviours. An absent target: today it fails the run, so nothing is backed up and retention never runs, and the reason goes to the backup container's log where no clinic will ever see it. The clinic needs the reason on a screen it opens, with the last good copy's time. Retention: keep the existing rule that retention follows a successful write of the copy being retained, and separate it from "an upload to a remote succeeded", so a target that is present but full does not silently stop retention. Note which disk fills: an absent target receives nothing, so what grows is `/uploads` and WAL on the primary disk.

## T039-01 and T040-01: restore and rehearsal

Restore already refuses a non-empty target and the live database. What is missing is the rest of §19.5: invalidate previous sessions, fence or physically retire the previous host, and reauthorize the replacement. Fencing without WP-04 and WP-08 is not available, so the honest position is that a restore produces a **read-only recovered installation** until rebinding is approved, and the plan says so rather than implying the restored host may take writes immediately.

T040-01 then rehearses against the §19.4 numbers: one hour of data loss at most, four hours to recover, zero missing files, zero unreconciled financial totals, zero duplicate external submissions. Every rehearsal is recorded with its duration and its failures, and a failed rehearsal is kept.

## Decisions with recommendations

**OD-13, recovery-key custody.** Recommend: the age private key is held by the clinic in a form the product never stores, with a second copy in a separate physical location, and a documented recovery procedure the clinic has performed once during installation. The alternative, product-held keys, makes the vendor a custodian of patient data and turns a lost key into a support ticket instead of a clinic procedure. I would change this recommendation only if the owner accepts that a lost key means the data is gone, because that is what customer-controlled custody means.

**OD-34, minimum protection by edition.** Decided 2026-12-18: Home is supported, the product requires no volume-encryption state, the disk may be unencrypted, and enabling encryption is a step the clinic may take on its own. The encrypted backup is unchanged and is the layer the product guarantees. The recommendation this line used to carry - require the strongest protection available per edition - was not taken, and the record says so rather than reading as if it had been.

## Risks

| Risk | Handling |
|---|---|
| An unencrypted file reaches the clinic's own media | The target scan fails the run, and the check is part of acceptance rather than a review note |
| A backup that has never been restored is treated as a backup | The rehearsal runs in CI-adjacent form and every release repeats it |
| A rotation makes old archives unreadable | The drill restores an archive taken before the rotation, and that is the only evidence accepted |
| A restored host takes writes while the old one still runs | The restored installation stays read-only until rebinding is approved |
| The clinic never learns its backup stopped | The last-success time is on a screen the clinic opens, not only in an external monitor |

## Stop and rollback

Stop on any rehearsal that loses a file, duplicates a posting or exceeds the reference time without an explanation. Restore the previous script from the image tag that last passed the rehearsal; the scripts are versioned with the release, so a rollback is a tag change and not a code edit. Never delete a rehearsal record, including a failed one.
