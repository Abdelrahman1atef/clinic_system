# The payload, and the setup that carries it

079 (WP-06, #153). The installation is nine steps in `../native/native-stack.ps1`. This directory is what turns those steps into something a clinic
can be given: a payload that carries everything they need, and the one file that runs it.

| File | What it is |
|---|---|
| `build-payload.ps1` | assembles the payload: the pinned binaries (staged by `native-stack.ps1 -BinariesOnly`, so the payload's copies are the ones that script verifies), `node.exe`, a pruned portable Git, the built server with its production dependencies, the built app, the installation scripts, the EDB archive, and a manifest |
| `install-host.ps1` | the payload's entry point. It checks every piece is present and then runs the same nine steps with the payload's paths - the file the installer runs, and the file `.github/workflows/windows-setup.yml` runs on a machine that has nothing |
| `runtime-pin.ps1` | the Node runtime this repo ships, pinned by digest and by version, and the two checks that hold it: the build refuses a `node.exe` that is not the pinned release, and the installation refuses a runtime that disagrees with the one its payload recorded. It is copied into the payload beside `install-host.ps1`, which dot-sources it |

## Building it

On Windows, as an administrator, from a checkout where the server and the app are already built:

```powershell
cd server; npm ci; npm run build; cd ..
npm ci; npm run build -w client
powershell -ExecutionPolicy Bypass -File deploy\windows\setup\build-payload.ps1 `
  -PostgresZip C:\pg\postgresql-16.11-1-windows-x64-binaries.zip -OutputDir D:\payload
```

Then, on the machine that will run the clinic:

```powershell
powershell -ExecutionPolicy Bypass -File D:\payload\install-host.ps1 -PayloadRoot D:\payload
```

## What it carries, and why each piece is here

- **the binaries** - age, age-keygen, rclone, WinSW and caddy, at the releases `native-stack.ps1` pins. Staged by that script rather than downloaded
  here, so there is one list of releases and one set of digests in the tree.
- **node.exe** - the services run `node dist/server.js`; a clinic's machine has no Node.js and is not going to get one. It is the one binary a clinic's
  services actually execute, so it is pinned by digest and by version like the rest (#497): the build refuses a different one, `manifest.json` records
  the version and the digest it shipped, and the installation compares what it is about to run against that record.
- **a portable Git** - `deploy/local/start.sh` writes the installation's secrets and is a shell script. The alternative is a second implementation of
  the secret generation, which is exactly the thing that would drift from the one the tests cover. Pruned to `usr` and `etc`: Git itself is never run
  by this installation.
- **the server and the app** - the built API with production dependencies only, the Prisma schema and migrations, and the built app the gateway serves.
  The install copies them into the installation (`Host\app` and `Host\web`, with the runtime in `Host\node`), so the payload is a download and not a
  place anything runs from: it can be deleted once the install has finished, and `windows-setup.yml` deletes it and restarts the services to prove it.
- **the installation scripts** - so the payload runs the files CI runs, not a copy of their behaviour.
- **the EDB archive** - 324 MB, verified by `native-stack.ps1` against its pinned digest before anything is unpacked.

What it costs: several hundred megabytes, and about that much again inside the installation once the program and the runtime are copied in. That is
the price of an installation that needs no internet, no Docker, no Node.js, no Git and no PostgreSQL on the clinic's machine, and it is the decision
recorded on #153.

## What is not here yet

The `.exe` that carries this payload inside the NSIS installer and runs `install-host.ps1` during the elevated install - `desktop/installer/` - and
with it the artifact a person downloads. Until that lands, the payload is a directory: `windows-setup.yml` proves it installs a clinic on a machine
that has nothing, and the desktop installer still ships the shell alone.
