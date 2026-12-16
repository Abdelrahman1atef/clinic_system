# WP-05 | Acceptance

Every check below can fail. A check that passes when the script is deleted, or that measures a count rather than a property, is replaced.

## The recovery-point cases

| Case | What must be shown |
|---|---|
| DR-01 complete replacement-host recovery | A backup restored onto a machine that has never run the application, with the clinic's data, documents, configuration and keys, and the application serving reads afterwards |
| DR-02 corrupt backup rejected | A truncated dump, a manifest with a wrong count and a manifest for a different snapshot are each refused, with the reason, and none is reported as a success |
| DR-03 missing attachment detected | A document referenced by a record but absent from the manifest fails verification; a document present with the wrong hash fails too |
| DR-04 cloud outage preserves local backups | With no route off the host, the local backup still runs, still rotates and still reports last success |
| DR-05 lost-key recovery follows the approved custody process | The approved recovery path restores an archive; and with all recovery material destroyed, the tool fails truthfully instead of producing a partial restore |
| DR-06 previous installation is fenced during replacement | The restored installation serves reads and refuses writes until rebinding is approved |
| DR-07 restored pending operations are reconciled | Pending external operations in the restored copy are reconciled by operation identity, with no duplicate submission |

## The storage cases

| Case | What must be shown |
|---|---|
| SEC-06 storage coverage and key recovery by edition, including removed media | Per supported edition, what is encrypted at rest, proven by removing the disk and attempting to read it outside the installation. Home's gap is recorded as a gap, not as a pass |
| SEC-07 rotate and retire trust, reject compromised signing material, restore older archives | A rotation completes; an archive taken before it restores after it; a revoked key is refused |

## The checks only an offline clinic needs

1. **Target absent.** With the backup media unplugged, the clinic sees a stated last-success time and a stated reason, the run fails loudly, and nothing claims a backup was taken.
2. **Mount point present, media detached.** The target path exists but resolves to the same device as the clinic's data. The run must fail by name and must not report success, because the alternative is a backup that lands on the disk it exists to survive.

   The comparison is coreutils, not rclone and not hardware: `stat -c %d` on the target against `stat -c %d` on each of the two directories that hold the clinic's data, `/var/lib/postgresql/data` (the `postgres_data` volume, `deploy/compose.yaml:229`) and `/uploads` (the read-only mount the backup container sees, `:216`). A mount point whose media is absent resolves to the parent filesystem, so the devices are equal and the guard fires. Run it where both paths are visible, which is the host or a backup container with the data directory mounted read-only. A test proves it by pointing the target at a directory on the primary disk and asserting the failure, then at a separate device and asserting success.

   **It is a local-target check, and it defines what local means.** A target is local when there is no colon before the first slash (`/mnt/usb/clinic`, `backups`, `./backups`, `usb/clinic`), or when it is a Windows drive letter followed by a backslash (`^[A-Za-z]:\\`) or a UNC path (`^\\\\`). Anything else is an rclone remote, including a single-letter remote: `s:/path` with a forward slash is remote `s` to rclone rather than a drive, so a Windows target is written `C:\\backup` and the installer normalises it. **A drive letter counts as local deliberately**, because written the other way round - "a colon means a remote" - the rule would skip the check on the clinic's own Windows machine, which is the one place it must never skip. On a remote target the guard records itself as skipped with that reason; it is never skipped silently, because a guard that quietly does nothing is the failure it was written to catch.
3. **Unencrypted file in the target.** A single plaintext file placed in the target fails the check by name, and the run does not report success.
4. **Retention without an upload.** A full local target does not silently stop retention; the rule that retention follows a successful write is exercised with no remote in play at all.
5. **A backup nobody restored.** The rehearsal runs against a database being written to, restores into a cluster that has never seen the application roles, and reports the four §19.4 numbers: data loss at most one hour, recovery within four hours, zero missing referenced files, zero unreconciled financial totals.
6. **A heartbeat two containers cannot share.** The backup writes `BACKUP_HEARTBEAT_FILE` and the API reads it, so a relative path resolves to two different places and the dead-man switch reports on a file nothing reads. A run configured with a relative path fails by name, and the path the package ships is absolute.

## Exit criteria

The package closes when DR-01 to DR-07 and SEC-06/SEC-07 have evidence against a recorded revision and edition, the edition matrix states what each edition can and cannot protect, the clinic-facing last-success surface reports a real state, and the rehearsal record for the release is attached. Until then the status is Proposed or Specified.
