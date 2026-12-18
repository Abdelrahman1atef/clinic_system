# WP-05 | T126-01 live storage at rest, per edition

Draft deliverable for T126-01, 2026-12-18. Written against master `04730850`. Parent specification: [spec.md](spec.md) §3.6. Edition evidence: [WP-03 T061 builds.md](../wp-03/builds.md). Master §19.6 governs it. Status: **Proposed**. No source change, no configuration change, and nothing here qualifies an edition for SEC-06.

## 1. What this answers, and what it does not

T126 must answer, per supported edition, what protects the clinic's data at rest on that machine and what does not: database files, WAL, Redis persistence, attachments, temporary exports, caches, logs and crash artifacts (§19.6). The owner decided on 2026-12-16 that the product runs on Windows 10 and 11 in any edition, Home included, so Home is in scope and its gap is part of the answer rather than an edge case.

This document does not close SEC-06. It states the gap and raises the decision that would close it (§6). It also does not run the removed-media test it specifies (§7): that needs a physical machine and a disk that can be taken out of it, and neither is here.

## 2. The surfaces, as they exist in the tree

Every row below was read from the repository at `04730850`, not assumed from a deployment diagram. "Where it lives" is where the bytes are on the clinic host, which is what decides whether the operating system's volume encryption covers them.

| Surface | Where it lives | Evidence |
|---|---|---|
| Database files | named volume `postgres_data` at `/var/lib/postgresql/data` | `deploy/compose.yaml:236-237`, volume declared `:286` |
| WAL and crash state | inside the same `PGDATA` (`pg_wal`), so the same volume | same mount; no separate WAL volume is declared anywhere in `deploy/` |
| Redis persistence | named volume `redis_data` at `/data`, `appendonly yes` | `deploy/compose.yaml:249`, `:257`, volume `:287` |
| Attachments and patient documents | named volume `uploads`, mounted rw at `/app/uploads` in the API and ro at `/uploads` in the backup container | `:153`, `:219`; `UPLOAD_DIR` defaults to `./uploads` (`server/src/config/env.ts:182`) |
| Temporary exports and data-request folders | the API container's own `/tmp` (`os.tmpdir()`), not a named volume | `server/src/modules/tenant-export/tenant-export.builder.ts:133`, `server/src/modules/data-request/data-request.record.ts:78` |
| Caches | Redis (the read-through cache is Redis, not disk) | `server/src/shared/cache.ts:1-2` |
| Logs | Docker's `json-file` per container, capped at 5 × 50 MB per service | `deploy/compose.yaml:17-21` |
| Crash artifacts | no separate location is configured; whatever PostgreSQL and the container runtime write stays inside `PGDATA` and the container's writable layer | absence of any dump path in `deploy/compose.yaml` and `deploy/backup/` |
| The backup copy | the clinic's own target: USB media or a mounted disk, written by the backup container | `deploy/backup/backup.sh`; `BACKUP_REMOTE` |

Two consequences follow from that table and are worth stating before any matrix:

**Named volumes are not on the Windows volume directly.** Every row above except the backup target lives inside Docker's data root, which on Docker Desktop for Windows is a WSL2 distribution's virtual disk on the Windows volume unless an operator has moved it. So the operating system's volume encryption covers those bytes **if and only if** it covers the volume that holds that virtual disk, and the same is true of a Docker data root moved to another disk. That is the mechanism this document relies on, and it is the first thing the removed-media test must confirm rather than assume.

**The backup target is the one surface the product protects by itself.** It sits outside the machine's volume encryption by design - it is media the clinic carries - and it is protected by age encryption in `backup.sh` (T071-01), not by the operating system. Nothing in this document changes that, and a clinic should not read "encrypted at rest" as covering the USB disk by the same mechanism.

## 3. What each edition provides

Read from Microsoft's edition material through [builds.md](../wp-03/builds.md) §4, which cites its sources; this document adds no new vendor claim.

| Edition | Mechanism | What it gives | What it costs the clinic |
|---|---|---|---|
| Windows 11 Home | Device Encryption | Full-volume encryption of the OS volume, on by default where the hardware supports it | The recovery key is held by a Microsoft account. There is no administrator-controlled recovery material, no Group Policy, no domain or Entra join |
| Windows 11 Pro, Pro Education, Pro for Workstations | BitLocker | The same full-volume encryption with administrator-controlled recovery material | None for this purpose; this is the surface a managed clinic uses |
| Windows 11 Enterprise, Education, IoT Enterprise LTSC | BitLocker | As Pro, with a longer update window | None for this purpose |
| Windows 10, any edition | Device Encryption or BitLocker per edition, as above | As above | Windows 10 client updates ended 2025-10-14 (`builds.md` §3); the encryption surface is unchanged, the patch surface is not |

And the limits that apply to every edition, because they are properties of volume encryption rather than of Windows:

- **A second disk is not covered by the first disk's encryption.** A machine whose Docker data root sits on `D:` and whose Windows volume is `C:` is protected only as far as `D:` is. The installer's default keeps everything on the OS volume; an operator who moves it takes on that volume's protection.
- **Encryption suspended is encryption absent.** BitLocker and Device Encryption can both be suspended for a firmware update, and a suspended volume reads as plaintext to anyone with the disk.
- **A machine without the required hardware has no volume encryption at all**, and neither mechanism reports that as a failure the clinic sees.
- **Running machines are not covered.** Volume encryption protects data on media that has left the machine; it does not protect data from an account that is already logged in, which is why §19.6 also asks for least-privilege service access and protected boot and recovery credentials.

## 4. The matrix

"Protected" means the bytes are unreadable when the disk is removed and read outside the installation, which is the SEC-06 test. "Depends" means the protection exists on the edition but a stated condition has to hold. Nothing in this table is marked protected on the strength of a document; the column states what the mechanism covers, and §7 is how it gets proven.

Nothing in the table below is verified by the product today: no code reads the volume's encryption state, so "depends" means the mechanism covers the bytes when the stated condition holds, not that this installation has confirmed it does.

| Surface | Home | Pro and above | What makes it "depends" |
|---|---|---|---|
| Database files (`postgres_data`) | Depends | Depends | Covered when the volume holding Docker's data root is encrypted and the volume is not suspended |
| WAL and crash state (`pg_wal`) | Depends | Depends | Same volume as the database files, so the same answer |
| Redis persistence (`redis_data`) | Depends | Depends | Same volume; `appendonly yes` means the queue state is on disk, not only in memory |
| Attachments (`uploads`) | Depends | Depends | Same volume, unless an operator bind-mounts a host directory on another disk - then that disk's protection applies |
| Temporary exports (`/tmp` in the API container) | Depends | Depends | Container writable layer, inside Docker's data root. Live only while an export is being built; a crashed export leaves the file until the sweep removes it |
| Caches (Redis) | Depends | Depends | Same volume as Redis persistence. The cache holds no clinical record the database does not |
| Logs (`json-file`) | Depends | Depends | Docker's data root. Capped at 5 × 50 MB per service, so the exposure is bounded but real: log lines can carry patient identifiers |
| Crash artifacts | Depends | Depends | Inside `PGDATA` and the container layer, so as covered as the volume - and no more |
| The backup target | Protected by the product | Protected by the product | age encryption in `backup.sh`, independent of edition. The media itself may also carry its own encryption (BitLocker To Go on Pro and above, Device Encryption on Home only when it is the OS volume) |

## 5. What the clinic is told, per edition

The matrix above is for us. This is the sentence a clinic reads, and it is the sentence that gets read back at a sales call, so it says what is true rather than what is reassuring.

**Windows 11 Pro, Enterprise or Education:**

> Your clinic's data is stored on this machine's disk. On this edition Windows encrypts that disk, and the recovery key belongs to your clinic - so a disk taken out of the machine cannot be read, as long as the disk is encrypted and encryption has not been switched off. Nothing in the application checks that for you: confirm it once when the clinic is installed, in Settings under Privacy and security, and note where the recovery key is kept on your installation sheet. Your backups are encrypted separately with your clinic's own key, and that key is never stored on this machine.

**Windows 11 Home:**

> Your clinic's data is stored on this machine's disk. On this edition Windows encrypts that disk with Device Encryption where the machine supports it, and the recovery key belongs to your Microsoft account rather than to your clinic - so a disk taken out of the machine cannot be read, as long as the disk is encrypted and encryption has not been switched off, but if you lose that account and the disk fails, nobody can recover the data, including us. Confirm encryption once when the clinic is installed, in Settings under Privacy and security. Your backups are encrypted separately with your clinic's own key, and that key is never stored on this machine. If you need a recovery key your clinic holds itself, Windows Pro provides it.

**Any edition, more than one disk:**

> Encryption covers the disk Windows is installed on. If the clinic's data or its Docker storage is moved to a second disk, that disk needs its own encryption - the first disk's protection does not follow it.

**Any edition, the backup disk:**

> The backup disk is encrypted with your clinic's key, not with the machine's. Losing that key means the backups cannot be opened - that is what clinic-controlled custody means, and it is why the installation has you store the key somewhere other than this machine.

These sentences are the deliverable's product surface. They belong in the support statement and in the installation runbook (WP-06). Each carries its own condition, because the condition is the part that decides whether the sentence is true on a given machine: every surface in §4 is "depends" on the volume holding Docker's data root being encrypted and not suspended, and **nothing in the product verifies that today** - no code reads the volume's encryption state, and the installer step that would is WP-06's. A sentence that drops the condition is worse than no sentence, because the clinic would then believe a protection nobody checked.

## 6. SEC-06 and Home: the gap, and the decision it needs

**Home is not qualified, and this document does not qualify it.** The frozen master (`master-plan-r3.md:1819`) allows exactly two outcomes where full-volume encryption with administrator-controlled recovery is unavailable: **qualify an approved equivalent**, or **exclude the configuration**. Home has volume encryption but not the recovery half, and the owner's decision puts Home in the supported set. "Support Home and disclose the gap" is a third outcome that the frozen text does not contain, so recording Home as satisfied while neither condition holds would be the one thing this child must not do.

Two routes close it, and both are the owner's to choose:

1. **OD-34 records an approved equivalent.** The candidate is already true on Home and needs no code: the *backup* is encrypted with a key the clinic holds, independently of the machine, so a clinic whose disk is lost loses the machine and not the clinic. That is a real protection and it is not the same protection - it does not cover the live data on a stolen disk - so the question OD-34 has to answer is whether "the disk cannot be read without the Microsoft account, and the clinic's own encrypted backup is independent of the disk" counts as the approved equivalent for Home, with the account-loss case disclosed in the words above.
2. **A master amendment adds the third outcome**, making "supported with a disclosed and stated gap" a legitimate record for a configuration whose encryption lacks administrator-controlled recovery.

Until one of those exists, SEC-06 reads: *Pro and above - the mechanism is documented here, its evidence is pending the removed-media test in §7, so it is not a qualified edition either; Home - not qualified, gap stated, decision OD-34 open.* That is the honest row for both, and it is more useful to a clinic than a green tick it cannot rely on.

What this does **not** need: a product change. Nothing in the matrix asks the application to do anything it does not already do, and the one thing that would help Home - a recovery key the clinic holds - is an operating-system capability Home does not have.

## 7. The removed-media test, specified and unrun

The test SEC-06 asks for is physical: remove the disk, attach it to another machine, and try to read the database files, the Redis AOF, the documents and the logs. It proves the volume encryption covers the bytes we think it covers, which is exactly the assumption §2 flags.

What it would take, per edition:

1. Install the stack on the edition under test, with the clinic's data in place: a patient document in `uploads`, a backup run recorded, a Redis queue with work in it.
2. Shut the machine down cleanly. Remove the disk.
3. Attach it to a machine that is not the installation. Attempt to read `postgres_data` and `redis_data` through the WSL2 virtual disk, and `uploads` directly.
4. Record, per surface: unreadable, readable, or readable-after-a-stated-step. Attach the output, not a summary.

**Status: unrun.** No physical Windows host with a removable disk is available to this work, and the owner's Windows machine is a laptop that has not been provisioned as a proof target (`progress-register.md`, WP-01 readiness). Nothing in this document may be read as a measurement, and SEC-06's evidence row stays empty until the run happens.

The same test also settles the one assumption the matrix rests on: whether Docker Desktop's data root really sits on the encrypted volume in the configuration the installer produces, or whether it lands somewhere else. If it lands somewhere else, every "depends" row in §4 becomes "not protected" on that configuration, and that would be found by this test rather than by a clinic.

## 8. What this does not decide

- Which edition a clinic runs. That is the clinic's choice within the supported set (`builds.md` §8).
- Whether Home satisfies SEC-06. OD-34, above.
- ARM64. T063 owns it; the encryption surface would be the same, and nothing here may be read as qualifying it.
- The key hierarchy and custody (T038-01, T038-02), which this document feeds. It says what the platform can protect; it does not design the keys.
- Anything about the optional cloud backup (WP-11) or the installer (WP-06), which are separate packages.
