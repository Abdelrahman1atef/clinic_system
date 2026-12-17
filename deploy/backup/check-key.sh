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
#   target-unreadable  the target exists but a file could not be fetched
#   key-wrong          the key does not match the recipient the backups were written to (age: no identity matched)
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

WORK="$(mktemp -d)"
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

NEWEST="$(rclone lsf --files-only "$TARGET/hourly/" 2>/dev/null | grep '\.dump\.age$' | sort | tail -1 || true)"
[ -n "$NEWEST" ] || refuse "target-empty: no *.dump.age under $TARGET/hourly/ — there is nothing here to open"

rclone copyto "$TARGET/hourly/$NEWEST" "$WORK/dump.age" 2>"$WORK/rclone.err" ||
  refuse "target-unreadable: could not fetch $TARGET/hourly/$NEWEST ($(head -1 "$WORK/rclone.err" 2>/dev/null))"

# age verifies the header MAC before any payload, so the first bytes prove the key without decrypting a dump that can be gigabytes.
age -d -i "$KEY" "$WORK/dump.age" 2>"$WORK/age.err" | head -c 5 >"$WORK/magic" || true
MAGIC="$(cat "$WORK/magic" 2>/dev/null || true)"
if [ "$MAGIC" != "PGDMP" ]; then
  if grep -qi 'no identity matched' "$WORK/age.err" 2>/dev/null; then
    refuse "key-wrong: $KEY does not open $NEWEST — age found no matching recipient. The backup is intact; this is not the key whose public half is BACKUP_AGE_RECIPIENT"
  fi
  refuse "not-a-dump: $NEWEST decrypted but does not start with the pg_dump magic $(head -1 "$WORK/age.err" 2>/dev/null)"
fi

# The manifest is not optional. `backup.sh` writes one beside every dump, so its absence is a defect in the target, and an OK line that
# claims a manifest it never opened is the sentence an operator quotes back on the worst day. Refused, not skipped.
MANIFEST="${NEWEST%.dump.age}.manifest.json.age"
rclone lsf --files-only "$TARGET/hourly/" 2>/dev/null | grep -qxF "$MANIFEST" ||
  refuse "manifest-missing: there is no $MANIFEST beside $NEWEST — backup.sh writes one with every dump, so this target is incomplete. The dump may still restore, but nothing can verify it"
rclone copyto "$TARGET/hourly/$MANIFEST" "$WORK/manifest.json.age" 2>"$WORK/rclone.err" ||
  refuse "target-unreadable: could not fetch $TARGET/hourly/$MANIFEST ($(head -1 "$WORK/rclone.err" 2>/dev/null))"
decrypt "$WORK/manifest.json.age" "$WORK/manifest.json" ||
  refuse "key-wrong: $KEY does not open $MANIFEST ($(head -1 "$WORK/age.err" 2>/dev/null))"
node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$WORK/manifest.json" 2>/dev/null ||
  refuse "manifest-unreadable: $MANIFEST decrypted but is not JSON — this backup cannot be verified, restore from an earlier one"

# An unreadable directory is not an empty one. `|| true` here read a permission failure (exit 6, the image runs as uid 1000 and a `files/`
# written by a root-run copy is unlistable) as "no documents" and reported OK — the failure and the absence looked the same, which is #206.
# A target that has never had a documents directory is still fine: it is absent from the parent listing, not unreadable.
if DOCUMENTS="$(rclone lsf -R --files-only "$TARGET/files/" 2>"$WORK/rclone.err")"; then
  :
elif rclone lsf --dirs-only "$TARGET/" 2>/dev/null | grep -qxF 'files/'; then
  refuse "target-unreadable: could not list $TARGET/files/ ($(head -1 "$WORK/rclone.err" 2>/dev/null)) — the directory is there and this run cannot read it, which is not the same as an empty one"
else
  DOCUMENTS=""
fi
PLAINTEXT="$(printf '%s\n' "$DOCUMENTS" | grep -v '\.age$' | grep -v '^$' || true)"
if [ -n "$PLAINTEXT" ]; then
  refuse "files-unencrypted: $(printf '%s\n' "$PLAINTEXT" | grep -c .) file(s) under $TARGET/files/ are not .age — the target is not encrypted, so a key check proves nothing about them"
fi
FIRST="$(printf '%s\n' "$DOCUMENTS" | grep '\.age$' | head -1 || true)"
DOCUMENT_COUNT=0
if [ -n "$FIRST" ]; then
  rclone copyto "$TARGET/files/$FIRST" "$WORK/document.age" 2>"$WORK/rclone.err" ||
    refuse "target-unreadable: could not fetch $TARGET/files/$FIRST ($(head -1 "$WORK/rclone.err" 2>/dev/null))"
  decrypt "$WORK/document.age" "$WORK/document" ||
    refuse "key-wrong: $KEY does not open $TARGET/files/$FIRST ($(head -1 "$WORK/age.err" 2>/dev/null))"
  DOCUMENT_COUNT="$(printf '%s\n' "$DOCUMENTS" | grep -c '\.age$' || true)"
fi

echo "check-key: OK — $KEY opens $NEWEST, its manifest and $DOCUMENT_COUNT document(s) in $TARGET"
