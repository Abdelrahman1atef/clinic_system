#!/bin/sh
# 079 (#749): the target guard, and the one case it accepts on purpose.
#
# Two facts, and the second is the one this test exists for:
#
#   - a target on the data's own device is refused (exit 3) on an installation that has not recorded an acknowledgement - the detached-disk
#     false success this script was written for;
#   - the same target is accepted (exit 0) with `backup_target_same_device_accepted` on stderr when the installation recorded
#     `BACKUP_TARGET_SAME_DEVICE=1` with `BACKUP_TARGET_SAME_DEVICE_PATH` matching the exact destination it approved.
#
# A target that is not there is still exit 2 with or without the acknowledgement: a missing folder is not a choice.
set -eu

GUARD="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)/target-guard.sh"
[ -f "$GUARD" ] || { echo "target-guard.test: no guard at $GUARD" >&2; exit 1; }

ROOT="$(mktemp -d)"
trap 'rm -rf "$ROOT"' EXIT INT TERM

# One directory for the clinic's data and one for the target, both under the same temporary root: the same device by construction, which is the
# case the guard compares. No second volume is needed to prove either branch.
DATA="$ROOT/data"
TARGET="$ROOT/backup"
mkdir -p "$DATA" "$TARGET"

fail=0
case_run=0

check() {
  case_run=$((case_run + 1))
  name="$1"
  expected_code="$2"
  expected_text="$3"
  shift 3
  out="$ROOT/case-$case_run.err"
  set +e
  env "$@" sh "$GUARD" "$TARGET" "$DATA" >"$ROOT/case-$case_run.out" 2>"$out"
  code=$?
  set -e
  if [ "$code" -ne "$expected_code" ]; then
    echo "FAIL  $name: expected exit $expected_code, got $code" >&2
    sed -n 1,5p "$out" >&2
    fail=1
    return
  fi
  if [ -n "$expected_text" ] && ! grep -q "$expected_text" "$out"; then
    echo "FAIL  $name: exit $code was right and stderr did not carry '$expected_text'" >&2
    sed -n 1,5p "$out" >&2
    fail=1
    return
  fi
  echo "ok    $name (exit $code)"
}

# 1. The case the script exists for: same device, nothing acknowledged.
check "same device, no acknowledgement is refused" 3 '"event":"backup_target_same_device"' BACKUP_TARGET_SAME_DEVICE=0

# 2. The value absent is the same answer as 0: an installation that never answered the question has not answered it.
check "same device, key absent is refused" 3 '"event":"backup_target_same_device"' -u BACKUP_TARGET_SAME_DEVICE

# 3. The installer's recorded choice, and the event that names it rather than passing silently.
A="$TARGET"
check "legacy flag without a bound path is refused" 3 '"event":"backup_target_same_device"' -u BACKUP_TARGET_SAME_DEVICE_PATH BACKUP_TARGET_SAME_DEVICE=1
check "same device, A acknowledged is accepted" 0 '"event":"backup_target_same_device_accepted"' BACKUP_TARGET_SAME_DEVICE=1 BACKUP_TARGET_SAME_DEVICE_PATH="$A"
TARGET="$ROOT/backup-b"
mkdir -p "$TARGET"
check "same device, consent for A does not authorise B" 3 '"event":"backup_target_same_device"' BACKUP_TARGET_SAME_DEVICE=1 BACKUP_TARGET_SAME_DEVICE_PATH="$A"
check "same device, fresh consent for B permits B" 0 '"event":"backup_target_same_device_accepted"' BACKUP_TARGET_SAME_DEVICE=1 BACKUP_TARGET_SAME_DEVICE_PATH="$TARGET"

# 4. A folder that is not there is still refused with the acknowledgement in place: even the approved path must exist.
TARGET="$ROOT/missing"
check "missing target is refused even when acknowledged" 2 '"event":"backup_target_missing"' BACKUP_TARGET_SAME_DEVICE=1 BACKUP_TARGET_SAME_DEVICE_PATH="$TARGET"
TARGET="$ROOT/backup"

# 5. And a target on another device is accepted with no event at all. Skipped rather than faked where the machine has one device: a pass invented
#    for a case that did not run is the thing this test is meant to prevent.
if [ -d /dev/shm ] && [ "$(stat -c %d /dev/shm)" != "$(stat -c %d "$DATA")" ]; then
  out="$ROOT/case-other.err"
  set +e
  sh "$GUARD" /dev/shm "$DATA" >"$ROOT/case-other.out" 2>"$out"
  code=$?
  set -e
  if [ "$code" -ne 0 ]; then
    echo "FAIL  other device is accepted: expected exit 0, got $code" >&2
    fail=1
  elif grep -q 'same_device_accepted' "$out"; then
    echo "FAIL  other device is accepted: the accepted-same-device event was emitted for a second disk" >&2
    fail=1
  else
    echo "ok    other device is accepted with no acknowledgement event (exit 0)"
  fi
else
  echo "skip  other device is accepted: this machine has one device for both paths"
fi

if [ "$fail" -ne 0 ]; then
  echo "target-guard.test: FAILED" >&2
  exit 1
fi
echo "target-guard.test: every case above passed"
