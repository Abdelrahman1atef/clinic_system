# WP-01 functional package · what to run, what you get back

This folder is the executable half of the [WP-01 acceptance matrix](../acceptance.md): the isolated proof of the existing
production build on a Windows host, cases **POC-001 to POC-023**. POC-024 (the performance baseline) is deliberately not
here - the owner measures that himself, later, on his own machine (register, *Run approval*).

Nothing in this folder has been executed. It cannot be: the proof target is a Windows machine, and the evidence is only
valid for the SHA it records. **No case is verified until a run's evidence comes back.**

## What you type

Prerequisites, once:

1. Windows 11 with **Docker Desktop** installed and running, using the **WSL 2 backend** (Settings → General → *Use the
   WSL 2 based engine*). Docker Desktop's first run asks to install WSL 2 and may ask for a reboot - do that once, before
   anything else. Docker **Compose 2.24 or newer** is required, because the generated override uses `!override` to keep the
   base compose files' `env_file: deploy/.env` out of the run; `preflight` checks the version and refuses if it is older.
2. **Git for Windows** (for `git rev-parse`), and the repository cloned somewhere you are happy to have a few GB.
3. Nothing else. PowerShell 5.1 ships with Windows; you do not need PowerShell 7, WSL Linux packages, or admin rights for
   the functional cases.

Then, from the repository root:

```powershell
# 1. Checks the machine and the repo, writes the run manifest, touches nothing else. No Docker, no database, no network.
.\specs\079-hybrid-local-first\work-packages\wp-01\runner\wp01.ps1 -Action preflight

# 2. One action: builds the images, starts an isolated stack (its own PostgreSQL, Redis, storage, ports and secrets),
#    runs migrations, creates the synthetic owner, and waits for readiness. Everything lives under the run directory.
.\specs\079-hybrid-local-first\work-packages\wp-01\runner\wp01.ps1 -Action start

# 3. Runs the cases in order and writes evidence per case. Stops at the first failure, as the design requires.
.\specs\079-hybrid-local-first\work-packages\wp-01\runner\wp01.ps1 -Action run

# 4. Tears the run down and checks for residue. The evidence stays.
.\specs\079-hybrid-local-first\work-packages\wp-01\runner\wp01.ps1 -Action stop

# 5. Zips the evidence folder and prints the summary.
.\specs\079-hybrid-local-first\work-packages\wp-01\runner\wp01.ps1 -Action report
```

`-Action all` does 1-5 in sequence and stops on the first failure. That is the one action, if you want one.

**How the run is configured, and what that costs the proof.** The services read exactly one env file: the run's own.
The generated override replaces the base `env_file: deploy/.env` with `!override`, so a `deploy/.env` already on the
machine - which may hold a real deployment's database and secrets - is never read. Every secret-shaped key is regenerated
for the run, and `stack/env-provenance.json` records which file each service actually reads.

The stack runs as `APP_ENV=staging` with `NODE_ENV=production`, `ALLOW_LOCAL_ORIGINS=true` and `COOKIE_SECURE=false`.
That is the same arrangement the end-to-end stack uses, and it is forced: a loopback host cannot carry the https origin
that production validation demands, and `ALLOW_LOCAL_ORIGINS` is refused when `APP_ENV=production`. The consequence is
stated in `manifest.json` under `tls`: **this run does not evidence private HTTPS, secure-cookie transport, or anything a
TLS terminator does.** Those belong to the T117 ISO evidence.

**What the run does not start.** Only `api`, `worker`, `web`, `postgres`, `redis` and `minio` are started, named
explicitly as the e2e stack does. The base file's `backup` sidecar is left out: it mounts a shared named volume and runs
on a schedule, and POC-023 takes its own dump instead.

**One behaviour that looks like a bug and is not.** The API refuses an authenticator code reused inside the same
30-second window. The runner waits for a fresh window before it asks for another code, so a run can pause for up to half
a minute between sign-ins. If you see that pause, it is the harness being correct, not the clinic hanging.

**Where elevation or a reboot may appear, and nowhere else:**

| Step | Needs | Why |
|---|---|---|
| Docker Desktop first install | A reboot, once | WSL 2 install. Do it before `preflight`. |
| `-Action start` on a machine that has never built the images | 10-20 minutes, no elevation | Image build. |
| **POC-017** (WAN isolation) | **Elevation**, and it asks first | It adds and removes Windows Firewall rules that block outbound traffic for the proof containers only. The runner prints the exact rules and refuses to continue without `-AllowFirewallChanges`. |
| Nothing else | - | The other cases run over loopback. |

## What is automated, and what you have to look at

Automated means the runner decides pass or fail from the response it got, and the evidence carries the assertion.

| Cases | How |
|---|---|
| POC-001 to POC-015, POC-018 to POC-023 | Fully automated over the API, with separate cookie jars per synthetic identity. Each builds its own patient and, where it needs money, its own issued invoice and payment, so a case can be read on its own. POC-012 also sets up the accounting book **and activates it with a zero opening**, because the trial balance answers only against an activated book and activation is what posts the opening record (#133). |
| POC-017 | **Partial**: the functional rows run here with the stack moved onto an internal Docker network that has no gateway, so the application really is without a WAN; the boundary evidence (firewall, resolver, telemetry spool, NTP) is not run and needs your machine and elevation. The case reports `partial` and the run exits 2, never 0. |
| POC-016 | **Not automated yet** - registered and failing as `not_implemented`. It is being built as its own entry point (`wp016.ps1`) because it needs two organisations and a fixture per role; see below. |

Nothing in the current package asks you to judge a case by eye. The cases that would - the ones about what a doctor sees
on screen - are exactly the ones not yet automated, so they cannot be silently marked passed either.

## What the evidence folder looks like

```
wp01-runs\wp01-20261217T061500Z-a1b2\
  manifest.json                     run id, full SHA, source diff (must be empty), host inventory, ports, env model, TLS caveat
  preflight\iso-preflight.json      port refusals, free-port checks, path checks, refused-port challenges
  preflight\refusals.log            every refused reservation with its reason
  env\run.env                       ephemeral secrets for this run - never committed, never printed
  stack\compose.override.yaml       the generated per-run compose file (unique project name, loopback-only ports, env_file)
  stack\env-provenance.json         which env file each service reads, and the staging switches the run sets
  stack\logs\                       api, worker, web, postgres, redis, storage logs
  cases\POC-001\result.json         the assertions, their expected and actual values, the timings
  cases\POC-001\artifacts\          response bodies, headers, hashes for this case
  ...
  teardown\residue.json             containers, volumes, networks, firewall rules after cleanup (all must be empty)
  summary.md                        one page: every case, its status, the first failure if any
  EXCLUDED-FROM-ZIP.txt             what the zip leaves out, by path
  wp01-<runid>-evidence.zip         produced by `-Action report` - secrets and data roots are excluded and listed
```

**A passing case** looks like this - `cases\POC-004\result.json`:

```json
{
  "case": "POC-004",
  "status": "pass",
  "assertions": [
    { "name": "create returns 201", "ok": true, "expected": 201, "actual": 201 },
    { "name": "search by identifier returns exactly one record", "ok": true, "expected": 1, "actual": 1 },
    { "name": "the record reads back after reload with the Arabic name intact", "ok": true, "expected": "سلمى", "actual": "سلمى" }
  ],
  "facts": { "patient_id": "…", "patient_number": "P-000123" },
  "at": "2026-12-17T06:15:42.113Z"
}
```

**A failing case** is the same file with `"status": "fail"`, the failing assertion's `expected`/`actual` filled in, and the
response body kept in `artifacts\`. The runner stops there and prints the case id, the assertion name and the two values,
because that is what a person has to see first. Everything the case had already collected stays in the folder - failures
are kept, not cleaned up.

## Rules the runner enforces rather than trusts

- Refuses 5433, 5434, 6379 and 6381 outright, and never stops an existing service to free a port (`wp-01/plan.md`).
- Refuses to start if the working tree has any change, and records the full SHA the run executes against.
- One Docker Compose project per run, named after the run id, with volumes under the run directory.
- No published port except on `127.0.0.1`, and the generated override is kept as evidence.
- Stops at the first failed case and does not continue into the next one.
- Refuses to reuse a run directory, so two runs cannot write into one evidence set.
- Re-checks the SHA and the clean tree before it builds and again before the first case runs.
- Stops if the refused-port guard fails its own challenge, instead of logging it and carrying on.
- Exits non-zero when a case failed, when teardown found residue, or when the SHA moved - the exit status is the signal a
  machine reads, and a green exit over a failed run would be the worst thing this package could do.
- Leaves the run's secrets out of the evidence zip, and says which paths it left out.

## What is still missing, named

- **POC-016** (the 174-cell refusal matrix): a different kind of run, with its own entry point and its own evidence
  folder. It needs a second organisation, a member per system role with MFA enrolled, a fixture per action row, and a
  contract table transcribed from [refusals.md](../refusals.md) and checked against `server/src/config/permissions.ts`
  at the run's SHA. See `wp016.md`.
- **POC-017's boundary half** (firewall behaviour, resolver behaviour, telemetry spooling, NTP): not run here. It needs
  the Windows host, elevation and a person reading a log, which is exactly what your own run adds.
- **TLS**: this package talks to the API over loopback HTTP. The proof's private-HTTPS requirement is carried by the T117
  ISO evidence and by the browser work; it is not evidenced by this runner, and the manifest says so.

## Rules the runner enforces rather than trusts

- Refuses 5433, 5434, 6379 and 6381 outright, and never stops an existing service to free a port (`wp-01/plan.md`).
- Refuses to start if the working tree has any change, and records the full SHA the run executes against.
- One Docker Compose project per run, named after the run id, with volumes under the run directory.
- No published port except on `127.0.0.1`, and the generated override is kept as evidence.
- Stops at the first failed case and does not continue into the next one.
- Refuses to reuse a run directory, so two runs cannot write into one evidence set.
- Re-checks the SHA and the clean tree before it builds and again before the first case runs.
- Stops if the refused-port guard fails its own challenge, instead of logging it and carrying on.
- Exits non-zero when a case failed, when teardown found residue, or when the SHA moved - the exit status is the signal a
  machine reads, and a green exit over a failed run would be the worst thing this package could do.
- Leaves the run's secrets out of the evidence zip, and says which paths it left out.

## What is still missing, named

- **POC-013** (document upload and retrieval with SHA-256 parity): needs a multipart upload helper.
- **POC-015 and POC-016**: concurrency and the 174-cell refusal matrix. POC-016 has its full cell list in
  [refusals.md](../refusals.md); the runner needs a fixture per role and a per-cell expected contract before it can score
  them, and a partially scored matrix is worse than none.
- **POC-018 to POC-023**: client termination, restarts, reconciliation and the local backup/restore. Restarts are
  mechanical (compose restart plus readback) but they depend on the cases above having produced committed state to
  recover, so they cannot be built before those.
- **TLS**: this package talks to the API over loopback HTTP. The proof's private-HTTPS requirement is carried by the T117
  ISO evidence and by the browser work; it is not evidenced by this runner, and the manifest says so.
