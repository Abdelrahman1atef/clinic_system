# The backup key, on a clinic's own machine

T038-01 (079 WP-05). This is the custody and recovery procedure for the `age` key pair that protects a **local** installation's
backups. The hosted procedure is in `docs/operations/backup-restore.md` ("Keys — who holds what"); this page is the one a clinic
follows, because on its own machine the temptation is to keep the key next to the database.

Scope, stated plainly: one key pair in use at a time, held off the host, with this recovery step and a written rotation procedure
(the last section). There is no key hierarchy — no data key per archive and no re-wrap — so rotating means re-encrypting archives
yourself, and the procedure says exactly how and what it costs.

## What the key does

Every backup is encrypted to one `age` **recipient** (a public key):

| What | Where it goes | Encrypted |
| --- | --- | --- |
| The database dump | `<target>/hourly/<ts>.dump.age`, `daily/` | yes, `age` |
| The recovery-point manifest | `<target>/hourly/<ts>.manifest.json.age` | yes, `age` |
| Every document in `uploads/` | `<target>/files/<path>.age` | yes, `age`, one file at a time |

The **private** key is the only thing that opens any of them. It is not on the clinic's machine, not in the repository, and not in
`deploy/.env` — `.env` holds the public recipient only, so the machine can write backups and cannot read them.

## A demo installation has no key at all

`deploy/local/start.sh --demo` creates an installation with no backup key, no backup target and no backup service, for a machine that has no
removable media and no second disk. It is not a clinic installation: it makes no backups, it says so in its last line on every run, and it
refuses `--demo` on an installation that already holds a recipient. Nothing in this page applies to it, and converting one into a clinic
installation is a fresh `--init` on a fresh database, not a flag.

## Creating the pair: `AGE_KEY_OUT` is required

`deploy/local/start.sh --init` refuses to run without `AGE_KEY_OUT`, and refuses a path on the same device as the installation:

```sh
AGE_KEY_OUT=E:/clinic-key/clinic-age.key deploy/local/start.sh --init
```

- Plug the clinic's key media in first. `start.sh` generates the pair inside the backup image, writes the private key straight to
  that path, sets it to `600`, and records the public recipient in `deploy/.env`. Nothing under `deploy/secrets/` keeps a copy.
- **The media must be removable, and the script asks the disk rather than comparing paths.** `df` compares *filesystems*, so `/home` on
  its own partition or logical volume of the machine's single SSD compared unequal and the key landed on the disk the backups exist to
  survive. `--init` now asks `lsblk` for the disk behind the destination and requires `RM=1` (removable), and keeps the same-filesystem
  refusal as a second check. Where it cannot identify the disk it refuses rather than guessing — a guard that cannot examine its subject
  says so. Windows (Git Bash) has no `lsblk`: there the script says it cannot prove removability, refuses the system drive, and the
  checklist line C2 carries the rest.
- **An installation that already keeps a private key on this machine is refused, not warned about.** If `deploy/secrets/` holds an
  `AGE-SECRET-KEY-…` file — the pre-T038-01 layout — `--init` stops and names it. Move it to the key media, delete it here, run
  `--init` again. It is refused rather than tolerated because the day the machine dies is the only day a backup is for, and that is
  the day the surviving backups turn out to be unreadable on the replacement hardware. The same check runs again at the end of
  `--init`: if a copy appeared on the host during the run, the run fails.
- **The script says what it cannot prove.** After writing the key it prints that the media now holds the *only* copy and that a
  second stick in another place is the operator's job — no program can check a drawer. That confirmation is a checklist line:
  `docs/operations/go-live-checklist.md` C2, two copies and two places, with the date `check-key.sh` last returned `OK`.
- **A stick's permissions are not a protection.** `--init` sets the key to `600`, and on exFAT — the usual Windows stick — that call does
  nothing, so the file stays readable to anyone who plugs the stick in. The script says so in its output instead of failing silently. The
  protection there is physical custody: the stick in a locked drawer, the second copy in another building, and the backup disk somewhere
  else again. Do not read the `600` as a guarantee; on exFAT there is none.

## How this was decided

Recorded because the decision moved twice, and an operator reading this procedure should see that rather than only the outcome.

1. **17 Dec** - the custody question was put to the owner and set aside at his instruction. The product then took the decision itself, with the
   owner informed: the clinic holds the key, two copies in two places, a recovery performed once at installation, and two named people for any
   change of custody.
2. **17 Dec** - the owner said the encryption was not worth it for now, and the work was paused on that instruction.
3. **17 Dec** - he reversed that as well: as long as it is built, finish it. The custody record, the two-approver rule and the lost-key drill are
   being completed at his instruction.

The encryption itself was never in question in any of the three steps: per-file encryption of documents, the key on removable media, and `--init`
refusing to run without `AGE_KEY_OUT` all stay as they are.

## Recording custody: what the installation proves, and what you tell it

T038-02 (079 WP-05). The product cannot see a drawer, a safe, or a second building, so the record keeps the two kinds of fact apart and so does the
screen (*Clinic data* → **Backup key custody**):

| Heading on the screen | Where the fact comes from |
| --- | --- |
| **What this installation can prove** | The recipient this installation encrypts to, whether that matches its own configuration, and when a recovery was last performed with the key |
| **What your clinic is telling it** | A second copy exists, where it is held, who holds each copy, and when it was last checked |

A blank in either list reads **not checked** or **not said**. It never reads "no": the product not having checked is not the same answer as the
clinic having none, and the difference is the point.

Recording is an operator action, not a button in the app. That is deliberate: an application that could write a custody record could authorize a
change of custody, and two named people are the whole safeguard. `cli/custody-record.ts` runs on the installation's owner connection, and the
application role cannot write the table at all.

```sh
# At installation, once the key media exist and the drill below has been run:
node dist/cli/custody-record.js --kind established --recipient "<the age recipient in deploy/.env>" --by "<your name>" \
  --second-copy --second-copy-place "sealed envelope, off site" --holder-primary "<name>" --holder-second "<name>" \
  --checked-at "<date you last verified both copies>" --drill-at "<date of the drill below>"

# Changing custody (a new key, a rewrapped history, a destroyed copy) needs two named people who are not the same person:
node dist/cli/custody-record.js --kind change --recipient "<new recipient>" --change-from "<old recipient>" \
  --approver-one "<name>" --approver-two "<other name>" --reason "<why>" --by "<your name>"
```

The database refuses a change with one approver, the same approver twice, or no record of the key it replaced; the CLI refuses before that, with a
code rather than a sentence.

## The lost-key drill: performing the recovery once, and recording it

A backup nobody has opened is a hope. The drill is the same restore as *Drill K1* in `docs/operations/backup-restore.md`, run on the clinic's own
installation with the real key media, and it is what turns **unverified** into **held** on the screen:

1. Take the newest hourly dump from the backup target and the key from its media.
2. Restore it into a scratch database with `restore.sh --key <private key> --target <scratch url>`; `check-key.sh` must return `OK` first.
3. `verify-restore` must print `OK` for every table, migration and storage key.
4. Record it: `node dist/cli/custody-record.js --kind drill --recipient "<recipient>" --drill-at "<when>" --by "<your name>"`.
5. Destroy the scratch database and put the key media back where it is kept.

If every copy of the key is lost, say so rather than leaving the last good state on the screen:

```sh
node dist/cli/custody-record.js --kind lost --recipient "<recipient>" --reason "<what happened>" --by "<your name>"
```

The screen then says, in the owner's words, that the backups on this installation cannot be opened and that the last export is the newest data
that can still be read. That is the truthful failure DR-05 asks for: not an empty screen, and not a green one.

## Custody: two copies, two places

1. The key media from `--init` (a USB stick kept in the clinic's safe or with the owner).
2. A second copy in a **different physical place** — a second stick, or a sealed envelope off site. Make it by copying the file,
   never by generating a second pair: two pairs means two recipients, and only one of them is in `.env`.

Write down who holds each copy in `docs/operations/go-live-checklist.md` section C. If that person is unreachable, nobody can
restore a backup — that is the consequence of customer-held keys, and it is the reason the copies are two and the places are two.

The key alone opens nothing: it needs the backup target, which is a different piece of media in a different place. Keep them apart.

## The recovery step: prove the key before you need it

Run this after installation, after any media change, and every quarter with the restore drill:

```sh
docker compose -f deploy/compose.yaml run --rm --no-deps -v /media/clinic-key:/keys:ro -v /media/clinic-backup:/backups \
  --entrypoint sh backup -c 'sh /check-key.sh /keys/clinic-age.key /backups'
```

It decrypts the first block of the newest dump (age checks the key before any payload, so this costs a second, not a download),
checks the dump starts with the `pg_dump` magic, decrypts and parses that dump's manifest, and decrypts one document from the
mirror. It writes nothing outside a temp directory and touches no database. On success:

```
check-key: OK — /keys/clinic-age.key opens 20261217T020000Z.dump.age, its manifest and 412 document(s) in /backups
```

A failure names which of these it is, and the difference matters:

| Reason | What it means | What to do |
| --- | --- | --- |
| `key-missing` | no key file at the path given | plug the key media in, or you are holding the wrong stick |
| `target-empty` | no `*.dump.age` under `<target>/hourly/` | the target is not the one backups are written to (wrong disk, or an unmounted mount point) |
| `target-unreadable` | a directory could not be listed, or a file could not be fetched | check the media is mounted and readable; rclone's own message is carried through, and the line quoted is its error rather than its configuration notice. An unreadable directory is refused rather than counted as empty — a target that has never had a documents directory is still `OK` with `0 document(s)` |
| `key-wrong` | the key does not match the recipient the backups were written to | **the backup is intact, the key is wrong.** Find the copy from `--init`; if no copy opens it, the backups are unreadable and that is stated below |
| `decrypt-failed` | the file could not be decrypted at all | damaged or unreadable, which is **not** a key mismatch — check the media, then try the previous hour |
| `not-a-dump` | the file decrypted but is not a `pg_dump` archive | the file is damaged; try the previous hour |
| `manifest-missing` | the dump has no manifest beside it | the target is incomplete — `backup.sh` writes one with every dump. The dump may still restore, but nothing can verify it; find the run that lost it before trusting this target |
| `manifest-unreadable` | the manifest decrypted but is not JSON | restore from an earlier dump; `verify-restore` cannot compare this one |
| `files-unencrypted` | something under `<target>/files/` is not `.age` | the target is not encrypted, so no key check means anything — fix the run before trusting it |

## When the machine dies

1. Install on the new machine (`deploy/local/start.sh --init`) with the key media plugged in — a **new** installation, and note
   that `--init` will want to create a new key pair; pass the existing key path as `AGE_KEY_OUT` and `start.sh` reads its recipient
   instead of generating one, so the new installation writes backups the existing key opens. Older archives stay on the same key.
2. Prove the key against the target: `check-key.sh`, above. Stop here if it does not say `OK`.
3. Restore: decrypt the documents with `restore-documents.sh`, then `restore.sh <dump> --key /keys/<key> --target <owner URL> --files
   /restored-uploads --operator "<your name>" --reason "<why>"` — `docs/operations/backup-restore.md`, "Restoring on a new server". The
   installation comes up **read-only** until it is activated: `docs/operations/recovery.md`.
4. The restored installation is read-only until it is reauthorized (T039-01). It is a recovered copy, not the clinic's live
   system.

## If the key is lost

Nothing opens the archives. Not the vendor, not support, not the database — `age` has no back door, and a key that could be
recovered by someone else is a key that someone else can be made to hand over. The run keeps succeeding and keeps writing
archives nobody can read, which is exactly why `check-key.sh` is a step in the checklist rather than a paragraph here.

What is left in that case: the clinic's paper records, and whatever data survives on the machine itself.

## Rotating the key

The prototype ships one key pair in use at a time, and archives are encrypted straight to that pair — there is no data key per
archive and no re-wrap (WP-05 T038-01's full scope and T038-02's custody rules are deferred; #239 records the decision they need).
So a rotation is a procedure you carry out, not a command you run, and its cost is the archives already written.

**Consequence to state before you start.** An archive is openable by the key it was written to and by nothing else. Replacing the
key does not move old archives with it: until each one is re-encrypted, it needs the old private key, so **keep every key you have
ever used** until you have re-encrypted every archive that key wrote, and keep a log of which recipient wrote which archive
(`check-key.sh` and the manifest both print the recipient).

**The routine rotation** (a key that is simply being replaced: age, staff change, a lost stick that never left the building):

1. Make the new pair off the host: `age-keygen -o <new>.key`, copy the recipient line somewhere you will read it from, and put the
   private key on the new media under the same custody rules as the old one (never on the clinic's machine).
2. **Open the newest archive with the old key before you switch.** If it does not open now, it will not open afterwards either, and
   you want to find that out while the old key is still the only thing in play.
3. Switch the recipient: set `BACKUP_AGE_RECIPIENT` to the new public key and run one backup. Confirm the new run's archive opens
   with the new private key, and that `check-key.sh` returns `OK`.
4. Re-encrypt the old archives you intend to keep, one at a time, verifying each:
   `age -d -i <old>.key archive.tar.gz.age | age -r <new recipient> > archive.tar.gz.age.new`, then restore the result into a
   scratch directory with `restore.sh` before replacing the original. An archive that has not been re-encrypted is still bound to
   the old key.
5. Retire the old key only when every archive it wrote has been re-encrypted and verified, and the drill below passes. Until then it
   stays in custody.

**A compromised key** (the private key may be in someone else's hands) — the same steps, with two differences, and they matter:

- Every archive written **before** the compromise is readable by whoever holds the key, so treat its contents as disclosed. The dumps
  carry the database password, the JWT secret, the platform key and the clinic's channel credentials: rotate those secrets after the
  key rotation, in that order, because the new archives must not be written with values the old archives exposed.
- Re-encrypting is not enough on its own for archives written after the compromise was possible but before you rotated; the window is
  "everything written while the key was out of your control".

## The drill: a person, a command, and an answer that can be no

The drill is the only proof a rotation did not orphan history, so it is written as something a person runs and something that can
fail. A drill on a fresh archive proves the new key works; it proves nothing about the archives the rotation was supposed to keep.

1. **Pick the archive.** The oldest archive still on the disk that was written **before** the rotation. Note its name and the
   recipient its manifest records.
2. **Cheap check first.** `deploy/backup/check-key.sh <private-key-file> <target>` decrypts the newest dump's first block, its
   manifest and one document, and answers `OK` or refuses with a reason code. It is fast enough to run before anything else.
3. **Restore it for real, into a scratch database** - never over the clinic's:
   ```sh
   deploy/backup/restore.sh <dump> --key <private-key-file> --target <owner-database-url-of-a-scratch-database> \
     --operator "<your name>" --reason "key rotation drill, <date>"
   ```
4. **What success looks like.** It exits 0, prints the elapsed time, and `verify-restore` counts the rows and the documents and
   finds them equal to the manifest's counts. The recovered copy is left read-only (`installation_states = recovered`), which is
   itself the evidence that what you have is a restore and not a copy somebody made.
5. **What failure looks like, and what each one means.**
   - *`… was not encrypted to this key: <key> does not open it (age: no identity matched)`*, or `key-wrong` from
     `check-key.sh`: the current key does not open this archive. Either the archive was written to another recipient - the rotation
     orphaned it, and the old private key has to be found **before** it is lost - or the key file is not the one you think it is.
     It refuses before anything is loaded, so nothing was restored. Stop. Delete nothing.
   - *A run that loads the data, arms the recovered copy, and then stops in verification with the per-table counts short of the
     manifest*: the archive itself is incomplete. The key was right - a wrong key refuses before anything is loaded, which is how
     the two cases are told apart - so this is a failed backup rather than a failed drill, and it is worth knowing before the day
     it is needed.
   - *`files-unencrypted`, or documents missing after the restore*: the dump restored and the clinic's files did not. The documents
     half of the target is the one to look at.
   - *`… is not empty (N relations) — restore into an empty database, or pass --force to replace it`*: you pointed the restore at a
     database that has tables. That refusal is the script protecting a live installation; use a fresh scratch database and run it
     again.
6. **Record the answer**: the date, the archive, the recipient that wrote it, who ran it, and what it said. That record is what the
   go-live checklist's C2 points at, and `clinic-recovery status` says when it is more than 90 days old (#212).

A drill nobody can fail is not a drill. Run it on an archive from before the rotation, with the current key, and accept "no" as an
answer.

**What this procedure does not give you:** no automatic re-wrap, no per-archive data key, no key id inside the archive, and nothing in
the product that checks a rotation was done. Those are the hierarchy decisions #239 records; until they are built, the log and the
drill are the record, and a rotation nobody wrote down is indistinguishable from a key that was lost.

## What is not verified here

No Docker in the development environment, so the image build, a real `age` binary and a real USB stick are unexercised by the
tests that accompany this change; the tests run `age`/`rclone`/`docker` stubs and assert the scripts' arguments and effects. The
Windows path (`E:/clinic-key/...` through Git Bash) is unverified for the same reason and is covered by #204.
