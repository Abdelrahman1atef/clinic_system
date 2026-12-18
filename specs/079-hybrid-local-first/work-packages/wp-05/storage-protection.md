# WP-05 | T126-01 live storage at rest, per edition

Draft deliverable for T126-01, 2026-12-18. Written against master `04730850`. Parent specification: [spec.md](spec.md) §3.6. Edition evidence: [WP-03 T061 builds.md](../wp-03/builds.md). Master §19.6 governs it. Status: **Proposed**. No source change, no configuration change, and nothing here qualifies an edition for SEC-06.

## 1. What this answers, and what it does not

T126 must answer, per supported edition, what protects the clinic's data at rest on that machine and what does not: database files, WAL, Redis persistence, attachments, temporary exports, caches, logs and crash artifacts (§19.6). The owner decided on 2026-12-16 that the product runs on Windows 10 and 11 in any edition, Home included, so Home is in scope and its gap is part of the answer rather than an edge case.

OD-34 was decided on 2026-12-18: Home is supported, the product requires no volume-encryption state, and the disk may be unencrypted. That **supersedes §19.6's encryption-at-rest requirement for the disk** rather than satisfying it, which leaves a master amendment open (§6). What this document still does not do is run the removed-media test it specifies (§7): that needs a physical machine and a disk that can be taken out of it, and neither is here.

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

**The product requires no encryption state of the disk.** OD-34 was decided on 2026-12-18: Windows Home is a supported edition, the application does not read whether the volume is encrypted, and a clinic may run on an unencrypted disk. So this table no longer asks whether an edition qualifies - the decision settled that by superseding the requirement rather than by meeting it - and answers the question that remains: what protects each surface on each edition, and what protects nothing.

Two things protect the data in every configuration and neither is the disk: physical custody of the machine, and the backup, which is encrypted with a key the clinic holds before it ever leaves the host. The disk encryption, where it is on, is a third layer that costs the clinic nothing to enable and that this product neither requires nor can see.

| Surface | Home | Pro and above | Why |
|---|---|---|---|
| Database files (`postgres_data`) | Encrypted only if the volume is encrypted | Encrypted only if the volume is encrypted | Inside Docker's data root, so it inherits that volume's state. The product does not check it |
| WAL and crash state (`pg_wal`) | As the database files | As the database files | Same volume |
| Redis persistence (`redis_data`) | As the database files | As the database files | Same volume; `appendonly yes` means queue state is on disk, not only in memory |
| Attachments (`uploads`) | As the database files | As the database files | Same volume, unless an operator bind-mounts a host directory on another disk - then that disk's state applies |
| Temporary exports (`/tmp` in the API container) | As the database files | As the database files | Container writable layer, inside Docker's data root. Live only while an export is being built; a crashed export leaves the file until the sweep removes it |
| Caches (Redis) | As the database files | As the database files | Same volume. The cache holds no clinical record the database does not |
| Logs (`json-file`) | As the database files | As the database files | Docker's data root. Capped at 5 x 50 MB per service, so the exposure is bounded but real: log lines can carry patient identifiers |
| Crash artifacts | As the database files | As the database files | Inside `PGDATA` and the container layer |
| The backup target | Encrypted by the product | Encrypted by the product | age encryption in `backup.sh`, independent of edition and of the disk. This is the one layer the product itself guarantees |

The removed-media consequence, stated once so it is not a surprise later: on a machine whose disk is not encrypted, a disk taken out of the machine and attached elsewhere is readable, and §7's test would record exactly that. That is the accepted configuration, not a defect - which is why the test now measures what is true rather than gating a qualification.

## 5. What the clinic is told, per edition

The matrix above is for us. This is the sentence a clinic reads, and it is the sentence that gets read back at a sales call, so it says what is true rather than what is reassuring - including that the disk is not encrypted unless they turn it on.

**Any edition, the disk:**

> Your clinic's data is stored on this machine's disk. This machine's disk is not encrypted by the clinic's installation, so anyone who takes the disk out and connects it to another computer can read the data on it. You can turn on Windows encryption yourself - Settings, Privacy and security, Device encryption, or BitLocker on Pro and above - and we recommend it for a machine that leaves the building; the application does not need it and does not check it. On Home the recovery key for that encryption is held by your Microsoft account; on Pro and above it is held by your clinic.

**Any edition, the backup:**

> Your backups are encrypted with your clinic's own key before they leave this machine, and that key is never stored on this machine. A backup disk that is lost or stolen cannot be read without that key, on any edition of Windows, whatever the state of the machine's own disk. Losing the key means the backups cannot be opened - that is what clinic-controlled custody means, and it is why the installation has you store it somewhere other than this machine.

**Any edition, more than one disk:**

> Encryption covers the disk it is turned on for. If the clinic's data or its Docker storage is moved to a second disk, that disk needs its own encryption - the first disk's protection does not follow it.

These sentences are the deliverable's product surface. They belong in the support statement and in the installation runbook (WP-06). The first one carries the fact that matters and is the one a support call will be about: on this product, at this decision, the disk may well be unencrypted, and the sentence says so before the clinic has to ask.

## 6. SEC-06: what the decision says, and the amendment it needs

**OD-34 set the minimum protection itself.** The owner decided on 2026-12-18 that Windows Home is a supported edition and that the product requires no volume-encryption state: the clinic may run on any Windows, encrypted or not. That is **not an approved equivalent protection** and this document does not claim one - §19.6 says in as many words that backup encryption alone is insufficient, and the encrypted backup is the only protection line the product guarantees here. What the decision does is set the protection floor at a level that does not include encryption at rest on the disk.

So the honest record is: **`master-plan-r3.md` §19.6 is superseded for the disk by OD-34, and the frozen master is out of step with the decision.** §19.6 requires verified encryption at rest and allows two ways to satisfy it where full-volume encryption is unavailable - an approved equivalent, or excluding the configuration. The owner chose a third: no encryption at rest on the disk, disclosed in the clinic's own sentence. The frozen text does not contain that outcome, so the decision needs a master amendment, and it is recorded here as an open item rather than counted as done. Until the amendment lands, no document may describe a supported edition as "qualified against §19.6" - that would be relabelling a decision the master does not yet carry.

**The open item, on its own line.** Amend `master-plan-r3.md` §19.6 and the T126 line at `:1819` to add the third outcome - a supported configuration whose disk is not encrypted, disclosed - and to record OD-34 as the decision that chose it. Owner: whoever holds change control for the frozen master. Until it lands, SEC-06 reads: decided by the owner, not yet reflected in the frozen master.

What this does not change, and must not be read as changing: **the backup encryption stays exactly as it is.** Every dump, manifest and document is age-encrypted to the clinic's key before it reaches the target (WP-05 T071-01), the private key is not on the host (T038-01), and nothing in this decision makes any of that optional. "Without encryption" was about the disk.

One honest consequence for the support statement: a clinic whose disk is stolen can be read, and a clinic that loses the machine without a backup has lost its data. The sentence in §5 says both, which is the point of writing it down.

## 7. The removed-media test, specified and unrun

The test SEC-06 asks for is physical: remove the disk, attach it to another machine, and try to read the database files, the Redis AOF, the documents and the logs. Since OD-34 it measures rather than gates - on a machine with encryption off it records "readable", which is the accepted configuration - but it is still the only thing that can say which surfaces an operator would actually be exposing, and §2's assumption about Docker's data root is still unproven without it.

What it would take, per edition:

1. Install the stack on the edition under test, with the clinic's data in place: a patient document in `uploads`, a backup run recorded, a Redis queue with work in it.
2. Shut the machine down cleanly. Remove the disk.
3. Attach it to a machine that is not the installation. Attempt to read `postgres_data` and `redis_data` through the WSL2 virtual disk, and `uploads` directly.
4. Record, per surface: unreadable, readable, or readable-after-a-stated-step. Attach the output, not a summary.

**Status: unrun.** No physical Windows host with a removable disk is available to this work, and the owner's Windows machine is a laptop that has not been provisioned as a proof target (`progress-register.md`, WP-01 readiness). Nothing in this document may be read as a measurement, and SEC-06's evidence row stays empty until the run happens.

The same test also settles the one assumption the matrix rests on: whether Docker Desktop's data root really sits on the encrypted volume in the configuration the installer produces, or whether it lands somewhere else. If it lands somewhere else, every "depends" row in §4 becomes "not protected" on that configuration, and that would be found by this test rather than by a clinic.

## 8. What this does not decide

- Which edition a clinic runs. That is the clinic's choice within the supported set (`builds.md` §8).
- Whether Home satisfies SEC-06. Not the question any more: OD-34 set the minimum protection itself, so §19.6 is superseded for the disk rather than satisfied, and the master amendment in §6 is what records it. The condition the clinic is told is in §5.
- ARM64. T063 owns it; the encryption surface would be the same, and nothing here may be read as qualifying it.
- The key hierarchy and custody (T038-01, T038-02), which this document feeds. It says what the platform can protect; it does not design the keys.
- Anything about the optional cloud backup (WP-11) or the installer (WP-06), which are separate packages.
