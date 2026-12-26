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

# A workaround for a broken tool, not a better way to make a directory. In Git for Windows' bash, `mkdir -p` on an absolute `/c/...` path walks up to the
# drive, decides `/c` is missing and fails with `cannot create directory '/c/ProgramData/Kelancare': Permission denied` - whatever the directory under it
# is - while a plain `mkdir` of the same path succeeds. Run 52003937295: `mkdir 'images' rc=0`, `mkdir 'images/synthetic' rc=0`, `mkdir -p` of the same
# path rc=1 naming `/c/ProgramData/Kelancare`, and a clinic-shaped path (a space and Arabic letters) the same way round. Do not copy this into a script
# that does not have to run there; `scripts.test.ts` refuses a new `mkdir -p` in the shipped shell scripts instead.
make_dir() {
  [ -d "$1" ] && return 0
  PARENT="$(dirname "$1")"
  [ "$PARENT" = "$1" ] && return 1
  make_dir "$PARENT" || return 1
  mkdir "$1" 2>/dev/null
}

# What a directory failure records, and why each item is there. A restore that dies here on a clinic machine at 2am has nobody watching, so the line has to
# answer the questions the next person would otherwise guess at:
#   - the path, with its length, because a path that was silently truncated looks exactly like a permission problem;
#   - a write probe in the nearest directory that does exist, which separates "cannot write here" from "cannot write anywhere"; the probe file is removed;
#   - that directory's stat, so its mode and owner are in the record as the shell sees them;
#   - the SID the shell is running as, not a name. `USERNAME` is deliberately absent: it reports the account that launched the shell, which on the service
#     is not the one doing the write, and `Unknown+User` is MSYS failing to resolve a virtual service account's SID - the SID is the evidence;
#   - the owner of the tree the restore was told to write into, so a destination made by a different account than the shell is visible rather than assumed
#     away. That was the whole question this record closed on the Windows leg.
# Both PowerShell reads are guarded: this script also runs inside the Linux image, where there is no PowerShell and the line says so instead of failing.
dir_failure_record() {
  _path="$1"
  _probe_dir="$(dirname "$_path")"
  while [ ! -d "$_probe_dir" ]; do _probe_dir="$(dirname "$_probe_dir")"; done
  _dest_win="$(cygpath -w "$_probe_dir" 2>/dev/null || echo "$_probe_dir")"
  if command -v powershell >/dev/null 2>&1; then
    _sid="$(powershell -NoProfile -Command '[Security.Principal.WindowsIdentity]::GetCurrent().User.Value' 2>&1 | tr -d '\r' | tr '\n' ' ' | cut -c1-120)"
    _owner="$(powershell -NoProfile -Command "(Get-Acl '$_dest_win').Owner" 2>&1 | tr -d '\r' | tr '\n' ' ' | cut -c1-120)"
  else
    _sid="n/a (no powershell on this host)"
    _owner="n/a (no powershell on this host)"
  fi
  _probe_rc=0
  _probe_err="$( : > "$_probe_dir/.restore-write-probe" 2>&1 && rm -f "$_probe_dir/.restore-write-probe" )" || _probe_rc=$?
  _stat="$(stat "$_probe_dir" 2>&1 | tr -d '\r' | tr '\n' ' ' | cut -c1-200)"
  echo "restore-documents: cannot create $_path (${#_path} chars); write probe in $_probe_dir rc=$_probe_rc said: $_probe_err; $_probe_dir stat: $_stat; shell SID: $_sid; $_probe_dir owner: $_owner" >&2
}
# The destination is the caller's to make: the restore creates it in its own process before this script runs, and so does the rehearsal. Creating it
# again is only needed for a caller that does not, and it is made one component at a time for the reason above.
if [ ! -d "$DEST" ]; then
  make_dir "$DEST" || { dir_failure_record "$DEST"; exit 1; }
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "restore-documents: fetching $SRC"
# The staging tree is made before the fetch, not by it. `rclone copy` copies per file, so a source with no documents in it copies nothing and creates
# nothing: on a clinic that has never uploaded a document the directory below was never there, the `find` on the next line failed, and the rehearsal
# reported `documents` on a restore that was correct. Zero documents is a restore with nothing to decrypt. `backup.sh` had this exact shape on the
# writing side with its `files/` listing, and `rehearse-local.sh` writes a rehearsal document, which is why the Docker drill has never seen either.
make_dir "$WORK/files"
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
  CHILD="$DEST/$(dirname "$OUT")"
  if ! make_dir "$CHILD"; then
    dir_failure_record "$CHILD"
    exit 1
  fi
  age -d -i "$KEY" -o "$DEST/$OUT" "$SRC_FILE" || { echo "restore-documents: could not decrypt $REL" >&2; exit 1; }
  TOTAL=$((TOTAL + 1))
done < "$WORK/list"

echo "restore-documents: $TOTAL documents restored to $DEST"
