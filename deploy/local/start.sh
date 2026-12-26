#!/bin/sh
# T029-01 (079 WP-06): start the clinic installation on its own machine with HTTPS the machine trusts.
#
# Five steps, in this order, each one failing loudly instead of continuing into a half-working installation:
#
#   1. the clinic's name resolves on this machine - the API refuses a loopback CLIENT_URL, so the hosts entry is not optional
#   2. EDGE_MODE=local is recorded in deploy/.env, so Caddy certifies every site from its own local CA (deploy/modes/local.caddy)
#   3. the pilot stack comes up - `deploy/compose.yaml`, explicitly, because the repository root's docker-compose.yml is the
#      development stack (Postgres and Redis only) and a bare `docker compose up` from the root starts that one instead
#   4. the local root is trusted on this host (deploy/local/trust-root.sh - idempotent, and on Windows the two certutil commands)
#   5. Caddy serves HTTPS with a certificate that chains to its own root, proven from inside the web container
#
# Usage:
#   deploy/local/start.sh --init [clinic-name]   first run: create deploy/.env from deploy/env.local.example, generate its secrets,
#                                                generate the backup key pair onto the media named by AGE_KEY_OUT, write the master key
#                                                file, then run the five steps (T038-01: the private key is never left on this machine)
#   deploy/local/start.sh [clinic-name]          every run after that
#
#   deploy/local/start.sh --demo --init [name]   a DEMO installation: the same stack with no backups, no key and no backup disk, for a machine
#                                                that has neither. Refuses to touch a clinic installation, and says in its last line that it
#                                                makes no backups.
#   deploy/local/start.sh --demo [clinic-name]   every run of that installation after the first
#   deploy/local/start.sh --clinic --init [name]  the same as --init: the installation with backups. Accepted by name so a caller says which
#                                                one it wants, and --clinic --demo is refused rather than resolved
#
# Every run starts the bundled Postgres and Redis (`--profile local-services`): a clinic's own machine has no managed services.
#
#   deploy/local/start.sh --is-loopback <name>   print `loopback` and exit 0, or `name` and exit 1. The one definition of a name a clinic cannot
#                                                be served on, for anything that would otherwise keep a second copy of the rule.
#   deploy/local/start.sh --init --init-only     write deploy/.env and the master key, then stop. The secret generation without a stack: the
#                                                native Windows installation needs the same secrets and has no Docker to continue into.
set -eu

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }
# A directory and its parents, one component at a time. Not `mkdir -p`: in this shell, on an absolute `/c/...` path, `-p` walks up to the drive and fails
# there with `cannot create directory '/c/ProgramData/Kelancare': Permission denied` (#899) - the directory under it can be perfectly writable, and a
# plain `mkdir` of it succeeds. The installer runs this script on the clinic's own machine, and `CLINIC_MASTER_KEY_FILE` can be absolute, so this is the
# one directory here that could be asked for on a drive-rooted path. Do not copy it into a script that never runs there; `scripts.test.ts` refuses a
# new `mkdir -p` in the shipped shell scripts instead.
make_dir_for() {
  if [ -d "$1" ]; then return 0; fi
  _parent="$(dirname "$1")"
  if [ "$_parent" = "$1" ]; then return 1; fi
  make_dir_for "$_parent" || return 1
  mkdir "$1" 2>/dev/null
}

# One definition of "a name a clinic cannot be served on", because two of them diverged and cost a real run: the Windows installer carried its
# own pattern, accepted `127.1`, and handed it to this script, which refused it. `--is-loopback` is how anything else asks this script instead of
# keeping a second rule: exit 0 and print `loopback`, or exit 1 and print `name`.
#
# Lower-cased first, so `LOCALHOST` gets the same answer as `localhost`. `127.*` covers `127.1` and `127.0.0.1.` as well as the dotted quad;
# `localhost.` is the same host in its absolute form; `::ffff:127.0.0.1` is the same address mapped into IPv6; `0.0.0.0` is not an address a
# browser can reach a clinic at. A bracketed `[::1]` only arrives from a shell - the installer strips the brackets before it asks.
# One key in the .env, rewritten in place. `sed -i` writes its temporary file in the current directory and renames it over the target, which fails
# across volumes with "Invalid cross-device link" - and a .env in C:\ProgramData with the checkout on D:\ is exactly that, which is how the native
# Windows installation failed its first run: the file was created, the rewrite was refused, and the line after it still said it had been written.
# So: the temporary file goes beside the target, the value is passed through awk (a path with an & or a | is a value, not a pattern), and the
# result is read back before anything claims it.
set_env_value() {
  key="$1"
  value="$2"
  # The value goes through the environment, not `awk -v`: `-v` processes escape sequences in its argument, so `-v v='D:\clinic-backup'` writes
  # `D:clinic-backup` and `-v v='\\nas\share'` writes something else again. The read-back below would then blame the write for what the
  # assignment did, which is how this helper spent a run accusing itself. `ENVIRON` is a value, byte for byte.
  # A .env line is one line: a value that spans two would be read back by the next line of the file, and `grep -qxF` below would find both lines
  # and report success. Refused here, before anything is written.
  if [ "$(printf '%s\n' "$value" | wc -l | tr -d ' ')" != "1" ]; then
    die "${key} cannot be written to $ENV_FILE: its value spans more than one line, and one .env line is one line"
  fi
  lines_before="$(wc -l <"$ENV_FILE" | tr -d ' ')"
  ENV_KEY="$key" ENV_VALUE="$value" awk 'BEGIN { FS = OFS = "="; k = ENVIRON["ENV_KEY"]; v = ENVIRON["ENV_VALUE"] }
    $1 == k { print k "=" v; done = 1; next } { print } END { if (!done) print k "=" v }' \
    "$ENV_FILE" >"$ENV_FILE.tmp" || die "could not rewrite ${key} in $ENV_FILE"
  # The file survived the rewrite, not just the line: a rewrite that truncated it and then appended this one key would pass the read-back below
  # with the rest of the installation gone. A replacement keeps the count, an addition adds exactly one line, and a value carrying a newline
  # adds more - which is refused here rather than written into a file a shell sources.
  lines_after="$(wc -l <"$ENV_FILE.tmp" | tr -d ' ')"
  case "$lines_after" in
    "$lines_before" | "$((lines_before + 1))") ;;
    *)
      rm -f "$ENV_FILE.tmp"
      die "rewriting ${key} in $ENV_FILE left ${lines_after} lines where ${lines_before} was expected: the value may carry a newline, or the rewrite lost the file"
      ;;
  esac
  mv "$ENV_FILE.tmp" "$ENV_FILE" || die "could not replace $ENV_FILE after rewriting ${key}"
  grep -qxF "${key}=${value}" "$ENV_FILE" || die "${key} is not what this run just wrote to $ENV_FILE"
}

is_loopback_name() {
  normalized="$(printf '%s' "$1" | LC_ALL=C tr 'A-Z' 'a-z')"
  case "$normalized" in
    localhost | localhost. | 127.* | 0.0.0.0 | ::1 | "[::1]" | "::ffff:127."*) return 0 ;;
  esac
  return 1
}

ROOT="${CLINIC_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
cd "$ROOT"

# `--init` creates the installation and refuses to touch one that exists. `--demo` says this installation has no backups: no key, no backup
# disk, no backup service - what the Windows installer's first milestone runs, so a machine with no USB stick and no second disk can still be
# a working installation. `--clinic` is the installation with backups, and it is what no flag means: it is accepted by name so a caller can say
# which one it wants instead of relying on a default, and so that `--clinic --demo` is refused rather than resolved silently.
#
# Every flag is parsed here, and an unrecognised one is refused: a caller that invents a flag would otherwise have it read as the clinic's
# name, and the failure would read as a name that does not resolve.
INIT=0
DEMO=0
CLINIC=0
while [ $# -gt 0 ]; do
  case "$1" in
    --init) INIT=1; shift ;;
    --demo) DEMO=1; shift ;;
    --clinic) CLINIC=1; shift ;;
    --init-only) INIT_ONLY=1; shift ;;
    --is-loopback)
      # Answers the one question and exits: nothing is read, written or started.
      shift
      if is_loopback_name "${1:-}"; then
        echo loopback
        exit 0
      fi
      echo name
      exit 1
      ;;
    --) shift; break ;;
    -*) die "$1 is not a flag this script knows: use --init, --demo or --clinic (and the clinic name, without a dash)" ;;
    *) break ;;
  esac
done
[ "$DEMO" = "1" ] && [ "$CLINIC" = "1" ] && die "--demo and --clinic are two different installations: --demo makes no backups, --clinic needs a backup key on removable media and a backup disk. Choose one"


# Where the installation's files live. A checkout keeps them beside it; the native Windows installation keeps them in
# `C:\ProgramData\Kelancare\Configuration` and `...\Secrets`, which is the tree §7.5 names and the tree the ACLs protect, so a copy step would
# be a second file with a second set of permissions.
ENV_FILE="${CLINIC_ENV_FILE:-deploy/.env}"
MASTER_KEY_FILE="${CLINIC_MASTER_KEY_FILE:-deploy/secrets/platform-master-key.json}"
COMPOSE_FILE="deploy/compose.yaml"
# T071-01: the clinic's backup media is bound only for a local installation, so it lives in an override that this script adds and nothing
# else does. The base file is also what the backup-restore rehearsal runs in CI, where there is no clinic disk to bind.
COMPOSE_LOCAL="deploy/compose.local.yaml"
# 079 (WP-06): a clinic's own machine has no managed services, so the bundled Postgres and Redis are part of every local installation - the
# `local-services` profile. Without it `migrate` and the API have no database to reach on a fresh machine, and nothing said so: the stack came
# up and the API exited against a host that does not resolve.
#
# A demo installation (`--demo`) does not add the backup-media override: `deploy/compose.local.yaml` binds BACKUP_TARGET_DIR with `:?`, so an
# installation with no backup disk would have its whole stack refused over a service it does not run.
if [ "$DEMO" = "1" ]; then
  compose() { docker compose -f "$COMPOSE_FILE" --profile local-services --env-file "$ENV_FILE" "$@"; }
else
  compose() { docker compose -f "$COMPOSE_FILE" -f "$COMPOSE_LOCAL" --profile local-services --env-file "$ENV_FILE" "$@"; }
fi

# A value that is 48 hex characters from the kernel, without needing openssl (which a Windows Git Bash does not ship).
random_hex() { LC_ALL=C tr -dc 'a-f0-9' </dev/urandom | head -c 48; }

# --- 0. --init: the environment file, with real secrets ---------------------------------------------------------
if [ "$INIT" = "1" ]; then
  [ -f "$ENV_FILE" ] && die "$ENV_FILE already exists; --init never overwrites an installation's secrets. Delete it yourself if that is what you mean"
  [ -f deploy/env.local.example ] || die "deploy/env.local.example is missing from this checkout"
  if [ "$DEMO" = "1" ]; then
    # Nothing to check: a demo installation has no backup key and no backup disk, and it says so at every run and in its last line.
    say "0/6  demo installation: no backup key and no backup disk (see the last line of this run)"
  else
    # T038-01: the backup private key must not live on the clinic's own machine. `AGE_KEY_OUT` names where it goes - media the clinic keeps
    # apart from the host - and both checks run before a single secret is written, so a refused --init leaves no half-installation behind.
    # The device comparison is the same test the backup target uses (deploy/backup/target-guard.sh): a path on this machine's own disk is
    # one disk failure away from taking the key with the database it is supposed to recover.
    [ -n "${AGE_KEY_OUT:-}" ] || die "AGE_KEY_OUT is required: the backup private key must not stay on this machine. Plug in the clinic's key media and name a file on it, e.g. AGE_KEY_OUT=E:/clinic-key/clinic-age.key deploy/local/start.sh --init"
    # T038-01: an installation that already keeps a private key on its own disk does not get a second one from here. That is the upgrade from
    # the pre-T038-01 layout, and --init refusing is the one moment anybody is looking at the file: a key on this disk is one disk failure away
    # from taking the backups with it, and the day it matters is the only day a backup is for. Checked before the destination, because it is a
    # fact about this machine rather than about the media.
    HOST_KEY="$(grep -rl '^AGE-SECRET-KEY-' deploy/secrets 2>/dev/null | head -1 || true)"
    if [ -n "$HOST_KEY" ]; then
      die "$HOST_KEY is a backup private key on this machine. Move it to the clinic's key media, delete it here, and run --init again — the key that opens the backups must not live on the disk the backups exist to survive"
    fi
    KEY_DIR="$(dirname "$AGE_KEY_OUT")"
    [ -d "$KEY_DIR" ] || die "AGE_KEY_OUT names $KEY_DIR, which does not exist — plug the clinic's key media in first, or create that folder on it"
    # T038-01 review: "a different filesystem on this machine" is not "off this machine". `df` compares filesystems, so `/home` on its own
    # partition or LV of the same SSD compared unequal and the key landed on the machine's only disk — the exact thing this step prevents. The
    # property that matters is removable media, and lsblk states it (RM=1) instead of approximating it.
    KEY_FS="$(df -P "$KEY_DIR" 2>/dev/null | awk 'NR==2 {print $1}')"
    if command -v lsblk >/dev/null 2>&1; then
      KEY_DISK="$(lsblk -no PKNAME "$KEY_FS" 2>/dev/null | head -1 | tr -d ' ' || true)"
      KEY_RM=""
      [ -n "$KEY_DISK" ] && KEY_RM="$(lsblk -no RM "/dev/$KEY_DISK" 2>/dev/null | head -1 | tr -d ' ' || true)"
      if [ -z "$KEY_DISK" ] || [ -z "$KEY_RM" ]; then
        die "AGE_KEY_OUT is on $KEY_FS and this script could not identify the disk behind it (lsblk answered nothing). It will not write the only copy of the backup key somewhere it cannot name — use a USB stick, and if $KEY_DIR already is one, this is the line to report"
      fi
      [ "$KEY_RM" = "1" ] || die "AGE_KEY_OUT is on $KEY_FS, which is disk $KEY_DISK and not removable (RM=$KEY_RM). The backup private key has to live on removable media kept away from this machine, because a disk failure must not take the key with the backups — use a USB stick"
    else
      # Windows (Git Bash) and macOS have no lsblk. Removability cannot be established here, and pretending otherwise is what this guard exists
      # to stop, so it says what it cannot see and the coarse check below still refuses the same drive.
      say "warning: no lsblk on this machine, so this script cannot prove $KEY_DIR is removable media. The run sheet's checklist line (C2) is the confirmation, and a key on the system disk is still refused below."
    fi
    # The coarse check stays as a second refusal: same filesystem as the installation is never acceptable, removable or not. And it refuses when
    # `df` names nothing, because an empty value made the comparison false and let the run through — the same defect one line down from the
    # warning that promises it will not.
    [ -n "$KEY_FS" ] || die "AGE_KEY_OUT is on a path this script cannot resolve to a filesystem (df answered nothing for $KEY_DIR), so it cannot tell whether the key would land on this machine's own disk. That is a refusal, not a pass"
    if [ "$KEY_FS" = "$(df -P "$ROOT" 2>/dev/null | awk 'NR==2 {print $1}')" ]; then
      die "AGE_KEY_OUT is on the same filesystem as the installation ($KEY_FS, the one behind $ROOT). The private key has to live on removable media kept away from this machine"
    fi
  fi
  umask 077
  make_dir_for "$(dirname "$MASTER_KEY_FILE")" || die "cannot create the directory for the master key, $MASTER_KEY_FILE"
  # One value per GENERATE_ME, so the database password in the URLs matches the one in DB_APP_PASSWORD. 079 (#270): the store role's password has two
  # placeholders of its own (`DB_STORE_PASSWORD` and the one inside `DATABASE_SESSION_STORE_URL`), and both are required - the API, the seed and every CLI
  # fail closed without the URL, so a placeholder left here is an installation that starts and then refuses every lock and claim.
  DB_APP="$(random_hex)"; DB_BYPASS="$(random_hex)"; DB_STORE="$(random_hex)"; DB_QUEUE="$(random_hex)"; POSTGRES="$(random_hex)"
  JWT="$(random_hex)"; CHALLENGE="$(random_hex)"; REDIS="$(random_hex)"
  sed -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${POSTGRES}|" \
      -e "s|^DB_APP_PASSWORD=.*|DB_APP_PASSWORD=${DB_APP}|" \
      -e "s|^DB_BYPASS_PASSWORD=.*|DB_BYPASS_PASSWORD=${DB_BYPASS}|" \
      -e "s|^DB_STORE_PASSWORD=.*|DB_STORE_PASSWORD=${DB_STORE}|" \
      -e "s|^DB_QUEUE_PASSWORD=.*|DB_QUEUE_PASSWORD=${DB_QUEUE}|" \
      -e "s|clinic_app:GENERATE_ME|clinic_app:${DB_APP}|" \
      -e "s|clinic_bypass:GENERATE_ME|clinic_bypass:${DB_BYPASS}|" \
      -e "s|app_session_store:GENERATE_ME|app_session_store:${DB_STORE}|" \
      -e "s|app_queue:GENERATE_ME|app_queue:${DB_QUEUE}|" \
      -e "s|postgres:GENERATE_ME|postgres:${POSTGRES}|" \
      -e "s|^REDIS_PASSWORD=.*|REDIS_PASSWORD=${REDIS}|" \
      -e "s|^JWT_SECRET=.*|JWT_SECRET=${JWT}|" \
      -e "s|^PUBLIC_CHALLENGE_SECRET=.*|PUBLIC_CHALLENGE_SECRET=${CHALLENGE}|" \
      deploy/env.local.example >"$ENV_FILE"
  # Assignments only: this file's own header comment names the placeholder, so a plain grep found GENERATE_ME in the file it had just
  # written, deleted a good installation and refused to continue.
  if grep -qE '^[A-Z0-9_]+=.*GENERATE_ME' "$ENV_FILE"; then
    rm -f "$ENV_FILE"
    die "an assignment in $ENV_FILE still holds a GENERATE_ME placeholder and this script has no rule for it; refusing to write an installation with a placeholder secret"
  fi
  if [ "$DEMO" = "1" ]; then
    # The example's BACKUP_AGE_RECIPIENT stays empty: the demo's backup service is not started and nothing is encrypted to a key.
    :
  else
    # T038-01: the age key pair the dump is encrypted to. Generated inside the backup image (the host has no `age`, and a Windows Git Bash
    # has neither `age` nor `openssl`), then the PRIVATE half is moved to AGE_KEY_OUT and the public half is written into .env. Nothing
    # under deploy/secrets/ keeps a copy: the machine that holds the database does not hold the key that opens its backups.
    key_existed=0
    if [ -f "$AGE_KEY_OUT" ]; then
      key_existed=1
      # The status of a pipeline is the status of its last command, so `RECIPIENT="$(docker ... | tail -1)" || die` never fires: `tail` exits 0
      # on an empty stream. The container's output is captured first, so its status survives, and the last line is taken here.
      key_output="$(docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" run --rm --no-deps -v "$KEY_DIR:/keydir:ro" \
        --entrypoint sh backup -c "age-keygen -y /keydir/$(basename "$AGE_KEY_OUT")")" \
        || die "could not read the recipient of the existing key at $AGE_KEY_OUT — is the backup image buildable? (docker compose -f $COMPOSE_FILE build backup)"
      RECIPIENT="$(printf '%s\n' "$key_output" | tail -1)"
      say "0/6  using the key already at $AGE_KEY_OUT"
    else
      # Generated into the mounted folder, then moved: `mv` across devices copies and unlinks, so no half-written key is left on the media
      # if the stick is pulled out mid-write.
      # Captured first, for the same reason as the branch above: `| tail -1` reports `tail`'s status, not the container's.
      key_output="$(docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" run --rm --no-deps -v "$KEY_DIR:/keydir" \
        --entrypoint sh backup -c "age-keygen -o /keydir/$(basename "$AGE_KEY_OUT") 2>/dev/null && age-keygen -y /keydir/$(basename "$AGE_KEY_OUT")")" \
        || die "could not generate the backup key pair - is the backup image buildable? (docker compose -f $COMPOSE_FILE build backup)"
      RECIPIENT="$(printf '%s\n' "$key_output" | tail -1)"
    fi
    # One check for both branches: a recipient is what this .env needs, and which branch produced it does not change what a good one looks like.
    case "$RECIPIENT" in
      age1*) ;;
      *)
        # Only a key this run generated is deleted. An existing key that will not yield a recipient is a broken backup image or the wrong file,
        # and deleting it would throw away the only thing that opens the backups already on the media.
        if [ "$key_existed" = "1" ]; then
          die "the existing key at $AGE_KEY_OUT did not yield an age recipient (got: ${RECIPIENT:-nothing}); the key is left where it is - check the backup image with: docker compose -f $COMPOSE_FILE build backup"
        fi
        rm -f "$AGE_KEY_OUT"
        die "the backup image did not return an age recipient (got: ${RECIPIENT:-nothing})"
        ;;
    esac
    if [ "$key_existed" = "0" ]; then
      # 600 where the filesystem has permissions. On exFAT (the usual Windows stick) chmod does nothing, so the key stays readable to anyone who
      # plugs the stick in — said here rather than swallowed, because a stick can be lost and the `|| true` used to leave no trace of that.
      if chmod 600 "$AGE_KEY_OUT" 2>/dev/null; then
        :
      else
        say "warning: could not set 600 on $AGE_KEY_OUT — this filesystem (exFAT, usually) keeps no permissions, so anyone holding the stick can read the key. Physical custody of the stick is the protection; say so on checklist line C2."
      fi
      say "0/6  backup key pair written to $AGE_KEY_OUT (off this machine), recipient recorded in $ENV_FILE"
      # Said plainly, and said as a limit: the script can prove the key is off this machine, and cannot prove a second copy exists. The run
      # sheet's checklist line is that confirmation, because a machine cannot check a drawer.
      say "      $AGE_KEY_OUT is now the ONLY copy of the key that opens these backups. Copy it to a second stick kept somewhere else, and"
      say "      keep the two apart: this script cannot prove you did, so the run sheet has a line for it (docs/operations/local-backup-keys.md)."
    fi
    set_env_value BACKUP_AGE_RECIPIENT "$RECIPIENT"
    # T038-01: and it stays off the machine. A key generated above landed on the media; anything that appeared under deploy/secrets during this
    # run is a copy on the host, which is the thing this whole step exists to prevent.
    HOST_KEY="$(grep -rl '^AGE-SECRET-KEY-' deploy/secrets 2>/dev/null | head -1 || true)"
    [ -z "$HOST_KEY" ] || die "$HOST_KEY holds a copy of the backup private key. Delete it and keep the key on the clinic's media only — this machine may not be able to read its own backups"
  fi
  # T071-01: the clinic's backup disk. Passed as `BACKUP_TARGET_DIR=D:/clinic-backup start.sh --init`, and checked before the stack comes up.
  if [ -n "${BACKUP_TARGET_DIR:-}" ]; then
    set_env_value BACKUP_TARGET_DIR "$BACKUP_TARGET_DIR"
  fi
  # 079 (WP-02 T016-02): this installation's identity, generated once and kept in the file. It names every queue in Redis, so two clinics
  # restored from one image must not share it. It is not a secret and it is not derivable: a restore onto new hardware brings the database and
  # not this file, which is why the backup manifest records the id the backup was written under and the run sheet says what to do when they differ.
  if ! grep -q '^INSTALLATION_ID=..*' "$ENV_FILE"; then
    INSTALLATION_ID="clinic-$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    set_env_value INSTALLATION_ID "$INSTALLATION_ID"
    say "0/6  installation id ${INSTALLATION_ID} written to $ENV_FILE (it names this installation's queue namespace)"
  fi
  printf '{"keys":{"k1":"%s"}}\n' "$(head -c 32 /dev/urandom | base64 | tr -d '\n')" >"$MASTER_KEY_FILE"
  chmod 600 "$ENV_FILE"
  # 644, not 600: the API runs as uid 1000 inside its container and a bind mount keeps the host file's owner, so 600 here is a file the API
  # cannot read. The directory is 700 (the umask above), so no other local user reaches it through the path.
  chmod 644 "$MASTER_KEY_FILE"
  say "0/6  $ENV_FILE created from deploy/env.local.example, secrets generated, master key written to $MASTER_KEY_FILE"
fi

# --- 0b. an installation from before the queue namespace had an identity -----------------------------------------
# 079 (WP-02 T016-02): INSTALLATION_ID names every queue in Redis, and a local installation is refused without one. An installation created before
# this change has none - and `--init` is not the answer for it, because that rewrites the file with fresh secrets while the database volume keeps the
# old password. So the id is generated here, once, into the file the installation already has. A restored copy is a different case and is not handled
# here: it should carry the id the backup manifest records, and docs/operations/backup-restore.md says so.
if [ -f "$ENV_FILE" ] && ! grep -q '^INSTALLATION_ID=..*' "$ENV_FILE"; then
  NEW_ID="clinic-$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  if grep -q '^INSTALLATION_ID=' "$ENV_FILE"; then
    set_env_value INSTALLATION_ID "$NEW_ID"
  else
    printf 'INSTALLATION_ID=%s\n' "$NEW_ID" >>"$ENV_FILE"
  fi
  say "0/6  INSTALLATION_ID was not set: added ${NEW_ID} to $ENV_FILE (it names this installation's queue namespace)."
  say "      If this machine is a restore, use the id the backup manifest records instead - docs/operations/backup-restore.md."
fi

# --- 0c. --init-only: the secrets, and nothing that needs a stack -------------------------------------------------
# 079 WP-06: the native Windows installation generates the same secrets from the same example and has no Docker to continue into. Stopping here
# is what lets it use this script rather than a second implementation of the same file - and the four switches, the placeholders and the master
# key stay defined in one place.
if [ "${INIT_ONLY:-0}" = "1" ]; then
  [ "$INIT" = "1" ] || die "--init-only writes the installation's secrets; it means nothing without --init"
  say "0/6  --init-only: $ENV_FILE is written and nothing was started"
  exit 0
fi

# --- 1. the name ------------------------------------------------------------------------------------------------
NAME="${1:-}"
if [ -z "$NAME" ]; then
  [ -f "$ENV_FILE" ] || die "no $ENV_FILE: run 'deploy/local/start.sh --init' first, or copy deploy/env.local.example and fill it in"

  # tr -d '\r': a .env saved by a Windows editor carries CRLF, and a name with a trailing ^M is refused as "already in the file".
  NAME="$(sed -n 's/^CLIENT_URL=//p' "$ENV_FILE" | head -1 | tr -d '\r' | sed -e 's#^https\?://##' -e 's#[:/].*$##')"
fi
[ -n "$NAME" ] || die "could not read the clinic name from CLIENT_URL in $ENV_FILE: pass it as the first argument"
if is_loopback_name "$NAME"; then
  die "$NAME is a loopback address and the API refuses it: use the clinic's own name (for example clinic.local)"
fi

# The hosts file is /etc/hosts on Linux and C:\Windows\System32\drivers\etc\hosts on Windows; the override is so a test can supply its
# own file instead of depending on the machine it runs on.
HOSTS_FILE="${CLINIC_HOSTS_FILE:-/etc/hosts}"
if ! grep -qiE "^[^#]*[[:space:]]${NAME}([[:space:]]|$)" "$HOSTS_FILE" 2>/dev/null; then
  say "The clinic's name does not resolve on this machine. Add this line to the hosts file and run this again:"
  say ""
  say "    127.0.0.1 ${NAME}"
  say ""
  say "  Linux:   /etc/hosts (root)"
  say "  Windows: C:\\Windows\\System32\\drivers\\etc\\hosts (Notepad as administrator)"
  say ""
  say "The API refuses a loopback address on purpose: a cookie, a passkey and a certificate are all bound to the name, and"
  say "localhost would silently give the clinic a different origin every time the port changes."
  exit 1
fi
say "1/6  ${NAME} resolves on this machine"

# `--demo` on an installation that holds a backup key would leave its backups unmounted and its key unused - a clinic installation told it is
# a demo. Refused rather than resolved silently, because the backups are the reason the key exists.
if [ "$DEMO" = "1" ] && grep -qE '^BACKUP_AGE_RECIPIENT=age1' "$ENV_FILE" 2>/dev/null; then
  die "$ENV_FILE holds a backup key recipient, so this is a clinic installation, not a demo: run this script without --demo"
fi

# --- 2. the edge mode, recorded in the installation's own file --------------------------------------------------
[ -f "$ENV_FILE" ] || die "no $ENV_FILE: run 'deploy/local/start.sh --init' first, or copy deploy/env.local.example and fill it in"
if grep -q '^EDGE_MODE=' "$ENV_FILE"; then
  grep -q '^EDGE_MODE=local' "$ENV_FILE" || die "$ENV_FILE sets a different EDGE_MODE; this script starts the clinic's own machine (EDGE_MODE=local). Change it, or use the hosted start"
  say "2/6  EDGE_MODE=local (from $ENV_FILE)"
else
  printf '\n# T029-01: the clinic\x27s own machine - Caddy serves HTTPS from its local CA.\nEDGE_MODE=local\n' >>"$ENV_FILE"
  say "2/6  EDGE_MODE=local written to $ENV_FILE, so a later 'docker compose' keeps it"
fi

# --- 3. the backup target, checked on the host before the stack comes up ------------------------------------------
# T071-01: the backup exists so that losing this machine does not lose the clinic, and a target on the disk the data lives on fails that
# silently. Checked here, before `up`, because `deploy/compose.local.yaml` binds it and `create_host_path: false` would otherwise refuse
# with a compose interpolation error instead of an instruction.
if [ "$DEMO" = "1" ]; then
  say "3/6  no backup target: a demo installation makes no backups (a clinic installation refuses to run without one)"
else
  TARGET_DIR="$(sed -n 's/^BACKUP_TARGET_DIR=//p' "$ENV_FILE" | head -1 | tr -d '\r')"
  [ -n "$TARGET_DIR" ] || die "BACKUP_TARGET_DIR is empty in $ENV_FILE: set it to the clinic's backup disk and run again, for example: BACKUP_TARGET_DIR=D:/clinic-backup deploy/local/start.sh --init ${NAME} (forward slashes; a folder on the system disk is refused below)"
  [ -d "$TARGET_DIR" ] || die "$TARGET_DIR does not exist on this machine: attach the backup disk, or point BACKUP_TARGET_DIR at it. A detached disk leaves nothing to write to, and writing to the primary disk instead is the failure this check exists for"
  case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*)
      # Windows: Docker Desktop reports synthetic device numbers, so the comparison is made on the host, by disk number.
      powershell -NoProfile -ExecutionPolicy Bypass -File deploy/local/backup-target-check.ps1 -Target "$TARGET_DIR" \
        || die "the backup target was refused (see the line above): it is on the disk the backup exists to survive, or it cannot be identified"
      ;;
    *)
      # The data's device is the daemon's data root, because the clinic's data is the daemon's named volumes. Asked, not assumed:
      # /var/lib/docker is right only for a rootful Docker with an untouched daemon.json, and on a host where it does not exist - Docker not
      # installed yet, rootless Docker, a data-root moved to another disk - a guess would fail the check and blame the backup disk for a target
      # it never examined.
      DATA_ROOT="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)"
      [ -n "$DATA_ROOT" ] || die "could not ask Docker where its data lives (docker info failed): start Docker Desktop (or the daemon) and run this again. The backup target was not examined, so nothing is known about it yet"
      [ -d "$DATA_ROOT" ] || die "Docker reports its data root as $DATA_ROOT, which does not exist: the daemon and this shell disagree about the filesystem. Nothing has been checked about the backup target"
      sh deploy/backup/target-guard.sh "$TARGET_DIR" "$DATA_ROOT" \
        || die "the backup target was refused (see the line above): attach the backup disk, or point BACKUP_TARGET_DIR at it"
      ;;
  esac
  say "3/6  the backup target ($TARGET_DIR) is not the disk the data lives on"
fi

# --- 4. the pilot stack, named explicitly -----------------------------------------------------------------------
# 079 (WP-06): the images are built from this checkout on every run, not only when they are missing. `up -d` builds an image that does not
# exist and keeps one that does, so the update every document describes - pull, run this again - would have restarted the previous release's
# images and reported success. A build with nothing changed is a cache hit and takes seconds; the first one is the long part of the run.
if [ "$DEMO" = "1" ]; then
  # By name, and without `backup`: a demo has no key and no target, so the backup service would run with an empty remote. The three named are
  # the whole application; `migrate` shares the api image and the bundled Postgres is a dependency, and a test keeps this list and the base
  # file in step.
  compose build api web || die "the images did not build: read the output above (the first build needs the base images from the registry)"
  compose up -d migrate api web || die "the pilot stack did not come up: read the output above, then: docker compose -f $COMPOSE_FILE --env-file $ENV_FILE logs web"
else
  compose build api web backup || die "the images did not build: read the output above (the first build needs the base images from the registry)"
  compose up -d || die "the pilot stack did not come up: read the output above, then: docker compose -f $COMPOSE_FILE --env-file $ENV_FILE logs web"
fi
say "4/6  pilot stack up ($COMPOSE_FILE)"

# --- 4. the trust store -----------------------------------------------------------------------------------------
say "5/6  trusting the local root on this host"
if ! deploy/local/trust-root.sh; then
  say ""
  say "The root is exported but not trusted. On Windows (the clinic's first platform) run, in an Administrator prompt:"
  deploy/local/trust-root.sh --windows
  die "the installation is serving HTTPS from a CA this machine does not trust yet"
fi

# --- 5. prove the certificate chains to the local root ----------------------------------------------------------
# Inside the web container, with the root it created: this proves what Caddy serves, not what this host trusts. Host trust is the
# step above and the browser check in the run sheet - a host-side curl on Windows reads a CA bundle certutil never touches.
ROOT_IN_CONTAINER="/data/caddy/pki/authorities/local/root.crt"
for i in 1 2 3 4 5 6 7 8 9 10; do
  if compose exec -T web curl -fsS --cacert "$ROOT_IN_CONTAINER" --resolve "${NAME}:443:127.0.0.1" "https://${NAME}/health" >/dev/null 2>&1; then
    say "6/6  https://${NAME}/health answered, certificate chained to Caddy's local root"
    say ""
    say "The clinic is at https://${NAME}"
    if [ "$DEMO" = "1" ]; then
      say ""
      say "This is a DEMO installation: no backups, no backup key, and the backup service is not running. A clinic installation refuses to"
      say "run without a key on removable media and a backup disk. For a clinic installation, set AGE_KEY_OUT (a file on a USB stick) and"
      say "BACKUP_TARGET_DIR (a folder on a different disk) and run: deploy/local/start.sh --init ${NAME}"
    fi
    exit 0
  fi
  sleep 2
done
die "https://${NAME}/health did not answer from inside the web container. Check: docker compose -f $COMPOSE_FILE --env-file $ENV_FILE logs web api"
