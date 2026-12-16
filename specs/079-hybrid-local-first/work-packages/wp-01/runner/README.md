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
   anything else.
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
| POC-001 to POC-012, POC-014, POC-019 to POC-023 | Fully automated over the API, with separate cookie jars per synthetic identity. Each builds its own patient and, where it needs money, its own issued invoice and payment, so a case can be read on its own. POC-012 also sets up the accounting book, because the trial balance answers only against one. |
| POC-013, POC-015, POC-016, POC-017, POC-018 | **Not automated yet** - they are registered and they fail as `not_implemented`, so a run cannot pass them by accident. See *What is still missing* below. |

Nothing in the current package asks you to judge a case by eye. The cases that would - the ones about what a doctor sees
on screen - are exactly the ones not yet automated, so they cannot be silently marked passed either.

## What the evidence folder looks like

```
wp01-runs\wp01-20261217T061500Z-a1b2\
  manifest.json                     run id, full SHA, source diff (must be empty), host inventory, ports, ownership
  preflight\iso-preflight.json      port refusals, free-port checks, path checks, refused-port challenges
  preflight\refusals.log            every refused reservation with its reason
  env\run.env                       ephemeral secrets for this run - never committed, never printed
  stack\compose.override.yaml       the generated per-run compose file (unique project name, loopback-only ports)
  stack\logs\                       api, worker, web, postgres, redis, storage logs
  cases\POC-001\result.json         the assertions, their expected and actual values, the timings
  cases\POC-001\artifacts\          response bodies, headers, hashes for this case
  ...
  teardown\residue.json             containers, volumes, networks, firewall rules after cleanup (all must be empty)
  summary.md                        one page: every case, its status, the first failure if any
  wp01-<runid>-evidence.zip         produced by `-Action report`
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

## What is still missing, named

- **POC-013** (document upload and retrieval with SHA-256 parity): needs a multipart upload helper, which the runner does
  not have yet.
- **POC-015** (concurrent staff activity) and **POC-016** (the 174-cell refusal matrix): both need a fixture per role and
  a per-cell expected contract. POC-016's cell list is in [refusals.md](../refusals.md), and a half-scored matrix is worse
  than none, so it is not started rather than partly scored.
- **POC-017** (WAN isolation): the case is about what the stack tries to reach when the outside world is gone. It needs a
  firewall rule the runner installs and removes (elevation), and the judgement that nothing was attempted is a log
  reading a person must confirm. Neither half is built.
- **POC-018** (client termination): needs a client killed mid-write, with the half-written request observed from the
  server side. The runner has no such client.
- **TLS**: this package talks to the API over loopback HTTP. The proof's private-HTTPS requirement is carried by the T117
  ISO evidence and by the browser work; it is not evidenced by this runner, and the manifest says so.

## Rules the runner enforces rather than trusts

- Refuses 5433, 5434, 6379 and 6381 outright, and never stops an existing service to free a port (`wp-01/plan.md`).
- Refuses to start if the working tree has any change, and records the full SHA the run executes against.
- One Docker Compose project per run, named after the run id, with volumes under the run directory.
- No published port except on `127.0.0.1`, and the generated override is kept as evidence.
- Stops at the first failed case and does not continue into the next one.
- Refuses to reuse a run directory, so two runs cannot write into one evidence set.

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
