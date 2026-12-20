# Local trusted HTTPS (T029-01)

The clinic's installation runs on its own machine, with no internet. It still needs HTTPS: `assertProductionSecretsAreSafe` refuses a
non-`https` `CLIENT_URL` and requires `COOKIE_SECURE=true`, so without a certificate the API does not start at all. Nothing public can
sign a certificate for a machine that is offline, so Caddy creates its own certificate authority, certifies every site from it, and the
machine is told to trust that root.

## Run it

```sh
sudo AGE_KEY_OUT=/media/clinic-key/clinic-age.key deploy/local/start.sh --init clinic.local   # first run: secrets, backup key, then starts
sudo deploy/local/start.sh clinic.local                                                      # every run after that
```

A **demo installation** is the same stack with no backups - no key, no backup disk, no backup service - for a machine that has neither:

```sh
deploy/local/start.sh --demo --init clinic.local    # first run: secrets, no key, then starts
deploy/local/start.sh --demo clinic.local           # every run after that
```

**Every run builds the images from this checkout** before starting them, `--init` or not: `up -d` builds an image that does not exist and
keeps one that does, so a run after `git pull` would otherwise restart the previous release's images and report success. A build with nothing
changed is a cache hit and takes seconds; the first one is the long part of the run.

Both modes take `--clinic` by name as well (`--clinic --init`, `--clinic`), and `--clinic --demo` is refused rather than resolved: a caller
should be able to say which installation it wants instead of relying on the default, and an unrecognised flag is refused rather than read as
the clinic's name.

It says so at every run and in its last line, it refuses `--demo` on an installation that holds a backup key, and it is not what a clinic
runs. On Windows, `deploy/windows/install-clinic.ps1` drives all of this - the machine checks, the hosts file, the certificate and the first
clinic and Owner - and its README is the one to read before running anything by hand.

**`AGE_KEY_OUT` is required by `--init`** (T038-01): it names the file on the clinic's key media where the backup private key is
written, and the script refuses a path on this machine's own disk. The machine keeps only the public recipient, in `deploy/.env`, so
it can write backups and cannot read them. Keep two copies in two places, and prove the key with `check-key.sh` before you need it —
`docs/operations/local-backup-keys.md`.

`--init` copies `deploy/env.local.example` to `deploy/.env` and replaces every `GENERATE_ME` with a value from the kernel, then writes
`deploy/secrets/platform_master_key.json`. It never overwrites an existing `deploy/.env`. **`deploy/.env` is where the pilot stack reads
its configuration** (`docker compose -f deploy/compose.yaml --env-file deploy/.env`); a `.env` at the repository root is read by neither,
and a bare `docker compose up` from the root starts `docker-compose.yml`, the development stack of Postgres and Redis only.

**On Linux the script needs root**, because step 4 installs the root into the system trust store (`update-ca-certificates`). Run it with
`sudo`; without it the trust step stops with the message that says so, after the stack has already started.

**On Windows** run it from Git Bash (it ships with Git for Windows): steps 1-3 run, step 4 prints the two `certutil` commands and stops
with "not trusted yet", because installing into the Windows Root store is a manual step this script will not pretend to do for you. Run
those two commands in an Administrator prompt, then run the same command again - step 4 now finds the root in the store and the run
continues to step 5, the proof that HTTPS answers:

```sh
deploy/local/start.sh clinic.local   # Git Bash: name, mode, stack, then the certutil commands
deploy/local/start.sh clinic.local   # again, after certutil: ... 5/6 trusted, 6/6 https answered
```

Five steps, each failing loudly rather than continuing into a half-working installation:

1. **The clinic's name resolves on this machine.** The API refuses a loopback address, so the hosts file is part of the installation,
   not a workaround. The script prints the exact line to add and where, on both platforms.
2. **`EDGE_MODE=local`** in `.env`, which selects `deploy/modes/local.caddy`. The script writes that line into `.env` when it is absent
   and refuses a different value, because a mode exported for one run would leave the next plain `docker compose up` serving the
   public-CA mode without anyone being told.
3. **The pilot stack comes up**, by file and with the bundled services: `docker compose -f deploy/compose.yaml --profile
   local-services --env-file deploy/.env up -d`, after `compose build` - the build is what makes a later run an update rather than a restart
   of the previous release's images. A clinic's own machine has no managed Postgres or Redis, so the profile is part of the installation;
   without it the API has no database to reach. The bare form starts the development stack from the repository root.
4. **The local root is trusted** (`deploy/local/trust-root.sh`, idempotent by fingerprint).
5. **HTTPS answers on the clinic's name** with a certificate this host trusts (`curl https://<name>/health`).

## What `EDGE_MODE=local` is, and what it deliberately is not

`deploy/modes/local.caddy` sets `local_certs` as a global option and defines an empty `(edge_sites)` snippet. It carries:

- **no ACME** - there is no certificate authority to reach, and a clinic whose internet is down must still serve HTTPS;
- **no `on_demand_tls` and no `ask`** - on-demand issuance exists to certify clinic addresses the API approves for a hosted
  installation; a disconnected one has none, and the ask endpoint would be a network surface with nothing behind it;
- **no `tls <address>` and no email** - a public certificate cannot be obtained without a public CA.

`server/tests/architecture/local-edge-mode.test.ts` asserts all of that against the Caddyfile with its comments stripped, because the
prose in that file names every one of those directives on purpose. `TLS_ASK_TOKEN` is not required in this mode, and a token supplied
anyway is simply unused.

A certificate that cannot be issued is a start-up failure. There is no fall back to an untrusted certificate, because the failure mode
that hides is a clinic that believes it is secure.

## The backup target is not the disk it protects

The backup exists so that losing the machine does not lose the clinic, and a target on the same disk as the data fails that silently: the
run reports success and the only copy sits on the disk that died. Two checks enforce it, one per side of the container boundary.

**On Windows, on the host**, before the first backup and whenever the target changes:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\local\backup-target-check.ps1 -Target D:\clinic-backup
```

It compares the target's disk with the data's disk (`Get-Partition`, then the disk number) and exits 3 when they are the same, 2 when the
target directory does not exist - which is what a detached USB disk looks like. This is the enforcing check on Windows, because Docker
Desktop reports synthetic device numbers and the container cannot tell two host disks apart.

The script is executed by CI (`.github/workflows/windows-backup-target.yml`) on a real Windows host, against a target on the data's disk
(exit 3), a target that does not exist (exit 2), a target on a disk of its own (exit 0) and a drive letter Windows exposes as no partition at
all (exit 4 - the answer a silently failed disk attach would get, which must refuse rather than guess). That proves the check answers
correctly when it is run; it does not run it on the clinic's own machine, which is still step 6 below and still a person.

**On a Linux host, inside the container**, the same rule is enforced by `deploy/backup/target-guard.sh`, which `backup.sh` runs before it
touches the database. There it is fatal. On Docker Desktop it prints `backup_target_same_device_unenforceable` and continues, naming the
PowerShell check as the one that counts.

The directory itself must be writable by the container's user (uid 1000): a bind mount keeps the host directory's owner, and the backup
image runs as `node`. On Windows Docker Desktop maps this for you; on Linux, `chown 1000:1000` the directory once, or the first upload fails
with `mkdir /backups/hourly: permission denied`.

`start.sh` runs one of them as **step 3 of 6**, before the stack comes up: the PowerShell check on Windows, `target-guard.sh` against the
Docker data root on Linux - and that data root is **asked for** (`docker info --format '{{.DockerRootDir}}'`), not assumed to be
`/var/lib/docker`, so rootless Docker or a moved data root does not produce a refusal that blames the backup disk for a check that never
ran. A refusal stops the installation with the reason, and an empty or missing `BACKUP_TARGET_DIR` is refused there
too - otherwise `create_host_path: false` would refuse later with a compose interpolation error instead of an instruction. Both cases are in
the run sheet's acceptance, because a check nobody has watched refuse is not a check.

## Trusting the root

The root lives in the web container's data volume at `/data/caddy/pki/authorities/local/root.crt`. It is created on first start and
replaced if the volume is ever recreated, so trusting it is an operation, not a file copy.

```sh
deploy/local/trust-root.sh              # Linux: /usr/local/share/ca-certificates + update-ca-certificates, idempotent
deploy/local/trust-root.sh --windows    # the two certutil commands, for the clinic's Windows machine
deploy/local/trust-root.sh --print-only # export the root and install nothing
```

**Windows** (the clinic's first platform) - in an Administrator command prompt, with the exported root beside you:

```
certutil -addstore -f Root clinic-local-ca.crt
certutil -addstore -f Root clinic-local-ca.crt
```

The second command is the idempotency check, not a mistake: the Root store replaces a certificate by thumbprint, so running it twice
changes nothing and prints the same success line. This script cannot run that for you from here, which is why it prints it instead of
pretending the platform is handled.

**Firefox** keeps its own certificate store on every platform: Settings, Privacy & Security, Certificates, View Certificates,
Authorities, Import, tick "Trust this CA to identify websites". Chrome and Edge read the system store and need nothing more.

## What "done" means for this task

1. `deploy/modes/local.caddy` contains no `on_demand`, no `ask`, no ACME - asserted by a test, not by a comment.
2. `EDGE_MODE=local` starts a production installation with no `TLS_ASK_TOKEN`, and a configuration that supplies one anyway still starts.
3. The root is trusted idempotently on Linux, and the Windows path is written down as a requirement of the installer.
4. The clinic's name is a line in the run script and in the acceptance: it must resolve on that machine, and the refusal says what to
   type instead.
5. A missing or unissuable certificate fails loudly. No silent fallback.
