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
# The destination is named when it cannot be made. It was not, and a restore died on `mkdir: cannot create directory
# '/c/ProgramData/Kelancare': Permission denied` with nothing to say which path had been handed to it - so the reader could not tell a wrong
# destination from a right one the account cannot create.
mkdir -p "$DEST" || { echo "restore-documents: cannot create the destination $DEST" >&2; exit 1; }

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
  mkdir -p "$DEST/$(dirname "$OUT")" || { echo "restore-documents: cannot create the directory for $OUT under $DEST" >&2; exit 1; }
  age -d -i "$KEY" -o "$DEST/$OUT" "$SRC_FILE" || { echo "restore-documents: could not decrypt $REL" >&2; exit 1; }
  TOTAL=$((TOTAL + 1))
done < "$WORK/list"

echo "restore-documents: $TOTAL documents restored to $DEST"
