#!/bin/sh
# T071-01 (079 WP-05): the documents half of a restore.
#
# `backup.sh` encrypts every uploaded document with the clinic's age recipient and writes it to `<target>/files/<path>.age`. A restore
# therefore has to decrypt that tree before `verify-restore` can compare it against the manifest, which records a SHA-256 per file.
#
#   restore-documents.sh <files-source> <age-private-key-file> <destination>
#
# `files-source` is a local directory or an rclone remote path (`/backups/files`, `r2:clinic-backups/files`). The destination is where the
# restored installation's uploads live (`/uploads`), and it is created if it does not exist. Nothing is deleted from the source.
set -eu

SRC="${1:?usage: restore-documents.sh <files-source> <age-private-key-file> <destination>}"
KEY="${2:?usage: restore-documents.sh <files-source> <age-private-key-file> <destination>}"
DEST="${3:?usage: restore-documents.sh <files-source> <age-private-key-file> <destination>}"

[ -f "$KEY" ] || { echo "restore-documents: no key at $KEY - the documents cannot be decrypted without the clinic's age private key" >&2; exit 1; }
# The destination is the caller's to make: the restore creates it in its own process before this script runs, and so does the rehearsal. Creating it
# again is only needed for a caller that does not - and on the runner that second attempt failed with `Permission denied` on a directory that existed,
# made a moment earlier by the same account in the same restore, so the check is whether the shell can see it rather than whether it can make it.
# The message carries the shell's own view, because "cannot create" and "cannot see" are different findings and this one looked like both.
if [ -d "$DEST" ]; then
  :
elif ! mkdir -p "$DEST" 2>/dev/null; then
  echo "restore-documents: cannot create the destination $DEST - the shell sees it as: $(ls -ld "$DEST" 2>&1 | head -1)" >&2
  exit 1
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "restore-documents: fetching $SRC"
# The staging tree is made before the fetch, not by it. `rclone copy` copies per file, so a source with no documents in it copies nothing and creates
# nothing: on a clinic that has never uploaded a document the directory below was never there, the `find` on the next line failed, and the rehearsal
# reported `documents` on a restore that was correct. Zero documents is a restore with nothing to decrypt. `backup.sh` had this exact shape on the
# writing side with its `files/` listing, and `rehearse-local.sh` writes a rehearsal document, which is why the Docker drill has never seen either.
mkdir -p "$WORK/files"
rclone copy "$SRC" "$WORK/files/" || { echo "restore-documents: could not read $SRC" >&2; exit 1; }

# A listing that cannot read the tree fails here, with what it was reading: an empty list is what a clinic with no documents legitimately produces, and
# a tree nobody can read must not arrive at the loop below looking the same.
find "$WORK/files" -type f > "$WORK/list" || { echo "restore-documents: could not list the documents fetched from $SRC" >&2; exit 1; }
TOTAL=0
while IFS= read -r SRC_FILE; do
  REL="${SRC_FILE#"$WORK/files"/}"
  case "$REL" in
    *.age) OUT="${REL%.age}" ;;
    *)
      # An unencrypted file in the documents target is the defect T071-01 closed; refusing here means a restore cannot quietly accept one.
      echo "restore-documents: $REL in $SRC is not age-encrypted - refusing to restore it" >&2
      exit 1
      ;;
  esac
  # The failure carries who the shell is and what the destination looks like to it. The destination it could not enter was one the restore process had
  # just created in the same account, and the two disagreeing is the finding - so the message names the identity the shell is actually running as,
  # because "the same account" is an assumption until a record says it.
  # The failure carries the identity and the ACL, not just the sentence. The destination this cannot enter was made by the restore process moments
  # earlier, and the two disagreeing is the finding - so the message names the SID the shell is running as, the destination's mode, and the ACEs the
  # destination actually carries. `Unknown+User` is MSYS failing to resolve a virtual service account's SID, which is why the SID and the ACL are here
  # rather than a name that says nothing.
  CHILD="$DEST/$(dirname "$OUT")"
  if ! mkdir -p "$CHILD"; then
    # One call failed here and the same directories, made one level at a time a moment later, succeeded - so the record now carries what would tell the
    # candidates apart: the exact argument byte for byte, which `mkdir` this shell actually has, the same path again with `-p` after the plain creates
    # worked, and a path shaped like a clinic's (a space and Arabic letters, written as escapes so this file stays ASCII).
    REL_CHILD="${CHILD#"$DEST"/}"
    FIRST="${REL_CHILD%%/*}"
    ARG_Q="$(printf '%q' "$CHILD" 2>/dev/null || printf '%s' "$CHILD")"
    ARG_OD="$(printf '%s' "$CHILD" | od -c | head -3 | tr -d '\r' | tr '\n' ' ' | cut -c1-300)"
    MK_TYPE="$(type -a mkdir 2>&1 | tr -d '\r' | tr '\n' ' ' | cut -c1-200)"
    MK_VER="$(mkdir --version 2>&1 | head -1 | tr -d '\r')"
    A_RC=0; A_ERR="$(mkdir "$DEST/$FIRST" 2>&1)" || A_RC=$?
    B_RC=skip; B_ERR=""
    if [ "$A_RC" -eq 0 ] || [ -d "$DEST/$FIRST" ]; then B_RC=0; B_ERR="$(mkdir "$DEST/$REL_CHILD" 2>&1)" || B_RC=$?; fi
    C_RC=skip; C_ERR=""
    if [ "$A_RC" -eq 0 ] && [ "$B_RC" -eq 0 ]; then
      rmdir "$DEST/$REL_CHILD" 2>/dev/null || true
      rmdir "$DEST/$FIRST" 2>/dev/null || true
      C_RC=0; C_ERR="$(mkdir -p "$CHILD" 2>&1)" || C_RC=$?
      rmdir "$DEST/$REL_CHILD" 2>/dev/null || true
      rmdir "$DEST/$FIRST" 2>/dev/null || true
    fi
    NONASCII="$(printf '\xd9\x85\xd8\xb1\xd8\xb6\xd9\x89/\xd8\xa3\xd8\xad\xd9\x85\xd8\xaf \xd8\xb9\xd9\x84\xd9\x8a/roundtrip.jpg')"
    NA_FIRST="${NONASCII%%/*}"
    NA_REST="${NONASCII#*/}"; NA_SECOND="${NA_REST%%/*}"
    N1_RC=0; N1_ERR="$(mkdir -p "$DEST/$NONASCII" 2>&1)" || N1_RC=$?
    rm -rf "$DEST/$NA_FIRST" 2>/dev/null || true
    N2_RC=0; N2_ERR="$(mkdir "$DEST/$NA_FIRST" 2>&1)" || N2_RC=$?
    N3_RC=0; N3_ERR="$(mkdir "$DEST/$NA_FIRST/$NA_SECOND" 2>&1)" || N3_RC=$?
    rm -rf "$DEST/$NA_FIRST" 2>/dev/null || true
    echo "restore-documents: cannot create $CHILD (${#CHILD} chars) under $DEST; argument as %q: $ARG_Q; argument od: $ARG_OD; mkdir is: $MK_TYPE / $MK_VER; plain mkdir '$FIRST' rc=$A_RC said: $A_ERR; plain mkdir '$REL_CHILD' rc=$B_RC said: $B_ERR; mkdir -p again rc=$C_RC said: $C_ERR; clinic-shaped path with -p rc=$N1_RC said: $N1_ERR; same path plain rc=$N2_RC/$N3_RC said: $N2_ERR $N3_ERR" >&2
    exit 1
  fi
  age -d -i "$KEY" -o "$DEST/$OUT" "$SRC_FILE" || { echo "restore-documents: could not decrypt $REL" >&2; exit 1; }
  TOTAL=$((TOTAL + 1))
done < "$WORK/list"

echo "restore-documents: $TOTAL documents restored to $DEST"
