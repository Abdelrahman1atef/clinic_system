#!/bin/sh
# T038-01 (079 WP-05): does this private key open the backups in this target?
#
# The recovery step, made runnable. A clinic keeps the age private key off the machine (deploy/local/start.sh --init refuses to leave it
# on the host), and the one thing nobody can check by looking is whether the key in the drawer is the key the backups were written to.
# A key that does not match fails here in seconds, instead of on the day of a restore, after the database target has been chosen and the
# dump has been fetched.
#
#   check-key.sh <private-key-file> <target-dir-or-remote>
#
# It proves three things and writes nothing outside a temp directory: the newest hourly dump decrypts and starts with the pg_dump magic,
# its manifest decrypts and parses as JSON, and a document from the encrypted mirror decrypts. It also refuses a target that holds an
# unencrypted document, the same property backup.sh asserts, because a key check on a target that is not encrypted says nothing useful.
#
# Exit 1 with one of these reasons, and nothing restored or written:
#   key-missing        no key file at the path given
#   target-empty       no *.dump.age under <target>/hourly/
#   target-unreadable  the target exists but a directory could not be listed or a file could not be fetched
#   key-wrong          the key does not match the recipient the backups were written to (age: no identity matched)
#   decrypt-failed     the file could not be decrypted at all (damaged or unreadable), as opposed to the wrong key
#   not-a-dump         the dump decrypted but is not a pg_dump custom-format archive
#   manifest-missing   the dump has no manifest beside it (backup.sh writes one with every dump)
#   manifest-unreadable the manifest decrypted but is not JSON
#   files-unencrypted  <target>/files/ holds something that is not a .age file
set -eu

refuse() {
  echo "check-key.sh: $1" >&2
  exit 1
}

KEY="${1:-}"
TARGET="${2:-}"
if [ -z "$KEY" ] || [ -z "$TARGET" ]; then
  refuse "usage: check-key.sh <private-key-file> <target-dir-or-remote> — nothing was checked"
fi
[ -f "$KEY" ] || refuse "key-missing: no key file at $KEY — nothing was checked"
[ -r "$KEY" ] || refuse "key-missing: $KEY is not readable by this user — nothing was checked"

WORK="$(mktemp -d)" || refuse "could not create a temporary directory to work in — nothing was checked"
trap 'rm -rf "$WORK"' EXIT

# age writes its own message for a key that does not match, and the message is the evidence a clinic can act on ("the key is wrong", not
# "the backup is broken"), so it is carried through rather than replaced by a generic failure.
decrypt() {
  # $1 = ciphertext, $2 = plaintext destination. Returns 0, or 1 with age's message in $WORK/age.err.
  if age -d -i "$KEY" -o "$2" "$1" 2>"$WORK/age.err"; then
    return 0
  fi
  return 1
}

# The same distinction the dump's first block makes, for the files that are decrypted whole: a key that does not match is not a damaged file,
# and telling a clinic the wrong one sends it looking in the wrong place on the day it can least afford to.
decrypt_or_refuse() {
  # $1 = ciphertext, $2 = plaintext, $3 = what it is, for the message
  if decrypt "$1" "$2"; then
    return 0
  fi
  if grep -qi 'no identity matched' "$WORK/age.err" 2>/dev/null; then
    refuse "key-wrong: $KEY does not open $3 ($(head -1 "$WORK/age.err")) — the backup is intact; this is not the key whose public half is BACKUP_AGE_RECIPIENT"
  fi
  refuse "decrypt-failed: $3 could not be decrypted ($(head -1 "$WORK/age.err")) — damaged or unreadable, which is not a key mismatch"
}

# rclone's own message, and the line an operator can act on: its first line is often a configuration NOTICE ("Config file not found..."), which
# is exactly the line that would get quoted back instead of "permission denied".
rclone_message() {
  f="${1:-$WORK/rclone.err}"
  line="$(grep -vi 'notice' "$f" 2>/dev/null | grep -i 'error\|denied\|failed\|no such\|not found' | head -1)"
  [ -n "$line" ] || line="$(grep -vi 'notice' "$f" 2>/dev/null | head -1)"
  [ -n "$line" ] || line="rclone gave no message"
  printf '%s' "$line"
}

# A listing that cannot read its directory is not an empty listing. Every listing in this script goes through one of these two, so there is one
# place where "cannot see" is turned into a refusal instead of into a value (#206 - and it is the reason this file took four review rounds).
list_files() {
  # $1 = directory, $2 = "-R" for recursive (may be empty). Prints the listing, returns non-zero when rclone could not read the directory.
  OUT="$(rclone lsf ${2:-} --files-only "$1" 2>"$WORK/rclone.err")" || return 1
  printf '%s' "$OUT"
}

list_dirs() {
  OUT="$(rclone lsf --dirs-only "$1" 2>"$WORK/rclone.err")" || return 1
  printf '%s' "$OUT"
}

if ! HOURLY="$(list_files "$TARGET/hourly/")"; then
  HOURLY_MESSAGE="$(rclone_message)"
  # The distinction the documents listing below already makes: a machine that has never completed a backup has no `hourly/` directory, and "there is
  # nothing here to open" is the truth about it. `target-unreadable` sends an operator to look at permissions on a target that is only new - which is
  # what the first native run reported, on a machine whose only problem was that the backup had not succeeded yet.
  if PARENT="$(list_dirs "$TARGET/")" && ! printf '%s\n' "$PARENT" | grep -qxF 'hourly/'; then
    refuse "target-empty: no hourly/ directory under $TARGET yet — this machine has not completed a backup"
  fi
  refuse "target-unreadable: could not list $TARGET/hourly/ ($HOURLY_MESSAGE) — a directory that cannot be read is not an empty one"
fi
NEWEST="$(printf '%s\n' "$HOURLY" | grep '\.dump\.age$' | sort | tail -1 || true)"
[ -n "$NEWEST" ] || refuse "target-empty: no *.dump.age under $TARGET/hourly/ — there is nothing here to open"

rclone copyto "$TARGET/hourly/$NEWEST" "$WORK/dump.age" 2>"$WORK/rclone.err" ||
  refuse "target-unreadable: could not fetch $TARGET/hourly/$NEWEST ($(rclone_message))"

# age verifies the header MAC before any payload, so the first bytes prove the key without decrypting a dump that can be gigabytes.
age -d -i "$KEY" "$WORK/dump.age" 2>"$WORK/age.err" | head -c 5 >"$WORK/magic" || true
MAGIC="$(cat "$WORK/magic" 2>/dev/null || true)"
if [ "$MAGIC" != "PGDMP" ]; then
  if grep -qi 'no identity matched' "$WORK/age.err" 2>/dev/null; then
    refuse "key-wrong: $KEY does not open $NEWEST — age found no matching recipient. The backup is intact; this is not the key whose public half is BACKUP_AGE_RECIPIENT"
  fi
  if [ -s "$WORK/age.err" ]; then
    refuse "decrypt-failed: $NEWEST could not be decrypted ($(head -1 "$WORK/age.err")) — the file is damaged or unreadable, which is not a key mismatch"
  fi
  refuse "not-a-dump: $NEWEST decrypted but does not start with the pg_dump magic"
fi

# The manifest is not optional. `backup.sh` writes one beside every dump, so its absence is a defect in the target, and an OK line that
# claims a manifest it never opened is the sentence an operator quotes back on the worst day. Refused, not skipped.
MANIFEST="${NEWEST%.dump.age}.manifest.json.age"
printf '%s\n' "$HOURLY" | grep -qxF "$MANIFEST" ||
  refuse "manifest-missing: there is no $MANIFEST beside $NEWEST — backup.sh writes one with every dump, so this target is incomplete. The dump may still restore, but nothing can verify it"
rclone copyto "$TARGET/hourly/$MANIFEST" "$WORK/manifest.json.age" 2>"$WORK/rclone.err" ||
  refuse "target-unreadable: could not fetch $TARGET/hourly/$MANIFEST ($(rclone_message))"
decrypt_or_refuse "$WORK/manifest.json.age" "$WORK/manifest.json" "$MANIFEST"
node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$WORK/manifest.json" 2>/dev/null ||
  refuse "manifest-unreadable: $MANIFEST decrypted but is not JSON — this backup cannot be verified, restore from an earlier one"

# An unreadable directory is not an empty one. `|| true` here read a permission failure (exit 6, the image runs as uid 1000 and a `files/`
# written by a root-run copy is unlistable) as "no documents" and reported OK — the failure and the absence looked the same, which is #206.
# A target that has never had a documents directory is still fine: it is absent from the parent listing, not unreadable.
if DOCUMENTS="$(list_files "$TARGET/files/" -R)"; then
  :
else
  FILES_MESSAGE="$(rclone_message)"
  if PARENT="$(list_dirs "$TARGET/")"; then
    if printf '%s\n' "$PARENT" | grep -qxF 'files/'; then
      refuse "target-unreadable: could not list $TARGET/files/ ($FILES_MESSAGE) — the directory is there and this run cannot read it, which is not the same as an empty one"
    fi
    DOCUMENTS=""
  else
    refuse "target-unreadable: could not list $TARGET/ ($(rclone_message)) — the target cannot be read at all, which is not the same as a target with no documents"
  fi
fi
PLAINTEXT="$(printf '%s\n' "$DOCUMENTS" | grep -v '\.age$' | grep -v '^$' || true)"
if [ -n "$PLAINTEXT" ]; then
  refuse "files-unencrypted: $(printf '%s\n' "$PLAINTEXT" | grep -c .) file(s) under $TARGET/files/ are not .age — the target is not encrypted, so a key check proves nothing about them"
fi
FIRST="$(printf '%s\n' "$DOCUMENTS" | grep '\.age$' | head -1 || true)"
DOCUMENT_COUNT=0
if [ -n "$FIRST" ]; then
  rclone copyto "$TARGET/files/$FIRST" "$WORK/document.age" 2>"$WORK/rclone.err" ||
    refuse "target-unreadable: could not fetch $TARGET/files/$FIRST ($(rclone_message))"
  decrypt_or_refuse "$WORK/document.age" "$WORK/document" "$TARGET/files/$FIRST"
  DOCUMENT_COUNT="$(printf '%s\n' "$DOCUMENTS" | grep -c '\.age$' || true)"
fi

echo "check-key: OK — $KEY opens $NEWEST, its manifest and $DOCUMENT_COUNT document(s) in $TARGET"
