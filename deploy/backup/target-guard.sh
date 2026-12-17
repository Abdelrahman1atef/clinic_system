#!/bin/sh
# T071-01 (079 WP-05): a backup target on the same device as the data it protects is not a backup.
#
# The failure this exists for: the clinic's backup disk is detached and its mount point still exists, so rclone writes the dump into a
# directory on the primary disk, exits 0, and the run reports success - while the only copy sits on the disk the backup exists to survive.
# A false success is worse than a failure, because nobody goes looking.
#
#   target-guard.sh <target> [data-dir]
#
# The data directory defaults to the documents mount (`/uploads`, the api's files on the primary disk) when it exists, and to `/` when it
# does not, so a stack without local documents still compares against the primary disk.
#
# Exit codes, and the reason each one exists:
#   0  the target is usable, or it is an rclone remote (a remote is somewhere else by definition, and has no local device to compare)
#   2  the target directory does not exist - a detached disk leaves an empty mount point or nothing at all, and either way there is no copy
#   3  the target is on the data's device - the case this script was written for
#
# On Docker Desktop (WSL2) the device numbers are synthetic and two different host disks can share one, so a same-device answer there is
# not evidence of anything. The guard says so and does not fail the run: the enforcing check on Windows is the host's own
# (`deploy/local/backup-target-check.ps1`, which compares disks with Get-Partition, and the bind mount's create_host_path: false, which
# refuses to start when the disk is absent). A missing target is still fatal everywhere, because that case does not depend on device
# numbers at all.
set -eu

TARGET="${1:?usage: target-guard.sh <target> [data-dir]}"
if [ "$#" -ge 2 ] && [ -n "${2:-}" ]; then
  DATA="$2"
elif [ -d /uploads ]; then
  DATA=/uploads
else
  DATA=/
fi

# rclone remote syntax is `name:path` (`remote:bucket/x`, `:s3:bucket/x`); a local path never contains a colon.
case "$TARGET" in
  *:*)
    echo "target-guard: $TARGET is an rclone remote - no local device to compare"
    exit 0
    ;;
esac

if [ ! -d "$TARGET" ]; then
  echo "{\"event\":\"backup_target_missing\",\"target\":\"$TARGET\",\"reason\":\"the target directory does not exist: a detached disk leaves an empty mount point or nothing, and either way there is no copy to make\"}" >&2
  exit 2
fi

TARGET_DEV="$(stat -c %d "$TARGET")"
DATA_DEV="$(stat -c %d "$DATA")"
if [ "$TARGET_DEV" = "$DATA_DEV" ]; then
  # Docker Desktop runs a WSL2 kernel and reports synthetic device numbers, so the same number there is not evidence; the host check is the
  # enforcing one on Windows. On a real Linux kernel the same number is the failure this script exists for.
  if grep -qi microsoft /proc/version 2>/dev/null; then
    echo "{\"event\":\"backup_target_same_device_unenforceable\",\"target\":\"$TARGET\",\"data\":\"$DATA\",\"device\":\"$TARGET_DEV\",\"reason\":\"this container runs a WSL2 kernel, where device numbers are synthetic: the enforcing check on Windows is deploy/local/backup-target-check.ps1, which compares disks on the host\"}" >&2
    exit 0
  fi
  echo "{\"event\":\"backup_target_same_device\",\"target\":\"$TARGET\",\"data\":\"$DATA\",\"device\":\"$TARGET_DEV\",\"reason\":\"the target is on the same device as the data it exists to survive - mount the backup disk and run again\"}" >&2
  exit 3
fi

echo "target-guard: $TARGET on device $TARGET_DEV, data ($DATA) on $DATA_DEV"
