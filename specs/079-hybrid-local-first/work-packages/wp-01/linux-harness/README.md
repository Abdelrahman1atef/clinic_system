# WP-01 · the Linux half of the acceptance run

The cases in [`../acceptance.md`](../acceptance.md) are executed against a real API on a real PostgreSQL and Redis. This
folder is the Linux execution of the ones that were run by hand on 2026-12-16, rewritten so a run leaves nothing behind
and every case writes evidence in the same shape the PowerShell runner writes it.

**Nothing here has been executed since it was committed.** The 2026-12-16 run was manual, against the source entry point,
and its results are what this harness was written from. A case is not verified until a run's evidence comes back.

## What it covers, and what it does not

| Cases | Here |
| --- | --- |
| POC-001 to POC-011, POC-014, POC-015 | Run by this harness. |
| POC-012, POC-013, POC-016, POC-018 to POC-023 | Not ported. They exist in the PowerShell runner and have no Linux execution yet. |
| POC-017 | Not here at all: the boundary half needs root instrumentation and the owner's machine. |
| POC-024 | Not here at all: a physical-x64 baseline only. |

POC-001 reports `partial`: this harness starts the API, not a queue consumer, so the worker half of the case is not run
and says so in its `parts`. POC-014 reports `partial` unless the job supplies the two commands that stop and start the
API; without them the restart half is not run.

## How to run it

Against a stack of your own (the API listening on 127.0.0.1:5000):

```bash
export RUN_DIR=/tmp/poc-linux
export DEMO_PASSWORD='…'            # the password the demo clinic was seeded with
node specs/079-hybrid-local-first/work-packages/wp-01/linux-harness/run-all.mjs
```

The database has to hold the demo clinic (`owner@`, `reception@`, `doctor1@`, `doctor2@demo.clinic.test`). Seed it with:

```bash
cd server && DEMO_PASSWORD='…' npx tsx src/cli/demo-clinic.ts --size small
```

Environment:

| Variable | Default | What it does |
| --- | --- | --- |
| `RUN_DIR` | `./poc-evidence` | Where the evidence and the fixtures between cases are written. |
| `API_BASE` | `http://127.0.0.1:5000` | The API under test. |
| `DEMO_PASSWORD` | `WalkDemo2026!x` | The demo clinic's password. |
| `WEB_ORIGIN` | `http://localhost:5173` | The browser origin the cookie and logout routes are called with. |
| `API_STOP_CMD` / `API_START_CMD` | unset | The two shell commands POC-014 needs to restart the API. With either missing, the restart half is `not_run`. |

## What a run leaves behind

```
$RUN_DIR/
  fixtures/                       the chain between cases: owner.secret, patient-id.txt, encounter-id.txt, invoice-id.txt …
  cases/POC-004/result.json       the assertions, their expected and actual values, the facts the case established
  cases/POC-004/artifacts/        the response bodies the case read
  summary.md                      one line per case with its status
```

`result.json` is the PowerShell runner's shape, field for field, so a Windows run and a Linux run can be compared case by
case instead of by eye:

```json
{
  "case": "POC-004",
  "status": "pass",
  "note": "",
  "parts": [],
  "assertions": [{ "name": "the patient is created", "ok": true, "expected": 201, "actual": 201 }],
  "facts": { "patient_id": "…", "file_number": "P-000123" },
  "at": "2026-12-16T21:00:00.000Z",
  "evidence_dir": "…/cases/POC-004"
}
```

`status` is one of `pass`, `partial`, `fail`, `inconclusive`, `not_implemented`, `skipped`. The same rules the runner
enforces apply here: a `pass` has to rest on an assertion, a `partial` needs a passing assertion and a part marked
`not_run`, and any failed assertion turns a `pass` or a `partial` into a `fail`. Exit status: 0 all passed, 2 a case is
partial and none failed, 1 a case failed. The driver stops at the first failure.

## How this differs from the Windows run, and why it matters

1. **Source entry point, not the built image.** `npm run build` does not complete on the 2026-12-16 Linux machine (node
   aborts, exit 134, at 2 GB), so the API runs with `TS_NODE_TRANSPILE_ONLY=true`. Every result here is a source-entry-point
   result and says nothing about the compiled artefact. The Windows run builds.
2. **The demo clinic is the fixture, not a synthetic owner.** The Windows runner creates its own owner (`owner@proof.local`)
   and its own stack. Here the staff are the demo clinic's, seeded by `src/cli/demo-clinic.ts`, and the owner's second
   factor is enrolled by the harness on first sign-in.
3. **No worker, no web.** Only the API is started. POC-001 and POC-014 are partial for that reason.
4. **The restart is a command, not a compose action.** POC-014 needs the job to say how to stop and start the API.

## What was adjusted from the manual run

The eight scripts of the 2026-12-16 run are the source of this harness. What changed, and why:

| In the manual run | Here |
| --- | --- |
| State in `/tmp/poc/*.txt`, `/tmp/poc/*.secret` | Every path under `RUN_DIR/fixtures`, so two runs never read each other's state. |
| `import { totp } from '/tmp/pw/lib.mjs'` | `lib.mjs` in this folder, which also carries the API client and the result shape. |
| One hardcoded encounter id (`eb7ccc53-…`) and a guessed provider token | The encounter POC-007 creates in this run, signed in as the person who created it. |
| POC-008 present twice, the first version failing | Only the working version: `cases-d.mjs`. |
| The restart done by hand in a shell | A callback the driver supplies, and `not_run` when it cannot. |
| POC-015 read a patient id out of `/tmp/poc/audit-part1.json` | Creates its own patient. |
| A `verdict` of `PASS`/`FAIL` and ad-hoc keys | The runner's `status`, `parts`, `assertions`, `facts`. |
| POC-002 assumed the owner was already enrolled | Accepts enrolment on a fresh database; the assertions are unchanged. |
