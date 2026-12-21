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
| POC-012, POC-013, POC-018 to POC-023 | Written as `not_implemented`. `runner/cases/POC-0NN.ps1` runs them on Windows; there is no Linux execution yet. |
| POC-016 | Written as `not_implemented`, and this is the one id where the two sides already agree: the Windows side is its own entry point, `runner/wp016.ps1`, and the functional runner reports it `not_implemented` too. |
| POC-017 | `not_implemented`: the Windows side runs the offline rows in `runner/cases/POC-017.ps1` and reports `partial`, because the boundary half needs root instrumentation and the owner's machine. |
| POC-024 | Not in the runner's case order at all: a physical-x64 baseline the owner measures himself. |

Every id in the runner's case order gets a result file, including the ten this harness does not run, which are written as
`not_implemented` - the runner's own word for a case with no implementation (`wp01.ps1` writes exactly that when
`cases/POC-0NN.ps1` is missing). That is what makes the two evidence sets a plain join: twenty-three rows on each side,
and no rule about reading a missing file as a missing result.

The declarations are held to the runner's own list rather than to each other, because two lists can agree with each other
while both disagree with Windows. `run-all.mjs` reads `$script:CaseOrder` out of `runner/wp01.ps1` at start-up and refuses
to run if its own order differs, and `server/tests/architecture/wp01-harness-parity.test.ts` checks the driver, the runner
and the workflow's two reader lists against that order, and that every case written as `not_implemented` names an
artefact that exists.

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

The database has to hold the demo clinic (`owner@`, `reception@`, `doctor1@`, `doctor2@demo.clinic.test`). Seed it with
`--showcase`, which is what books appointments onto *today's* board - the generic seed books tomorrow or later, and POC-006
has nothing to check in without it:

```bash
cd server && DEMO_PASSWORD='…' npx tsx src/cli/demo-clinic.ts --size small --showcase
```

Environment:

| Variable | Default | What it does |
| --- | --- | --- |
| `RUN_DIR` | `./poc-evidence` | Where the evidence and the fixtures between cases are written. |
| `API_BASE` | `http://127.0.0.1:5000` | The API under test. |
| `DEMO_PASSWORD` | `WalkDemo2026!x` | The demo clinic's password. |
| `WEB_ORIGIN` | `http://localhost:5173` | The browser origin the cookie and logout routes are called with. |
| `API_STOP_CMD` / `API_START_CMD` | unset | The two shell commands POC-014 needs to restart the API. With either missing, the restart half is `not_run`. |

## The CI job, and how to read it

`.github/workflows/ci.yml` carries a `poc-linux` job that runs this harness. Two things decide how a reader should read it.

- **It is switched on by hand, and it is not a gate.** Its `if:` is `github.event_name == 'workflow_dispatch'`, so it runs
  only when someone dispatches it and no pull request waits on it. That is deliberate: the job has never produced a run of
  evidence, and a required job nobody has seen pass would block work for a reason no reader could check. **A skipped
  `poc-linux` is not a passing `poc-linux`.** Once a dispatched run has uploaded its `poc-linux-evidence` artefact, change
  the `if:` to `github.event_name != 'schedule'` so it runs with the rest of the matrix, and decide from that evidence
  whether a `partial` case should fail the job.
- **The status reader owns the verdict, not this harness.** `run-all.mjs` exits 0 when every covered case passed, 2 when
  one is partial and 1 when one failed; the workflow prints that number and does not act on it, because the last step
  reads every `cases/POC-00N/result.json` and decides green from `status`. That step declares both lists - the thirteen
  covered ids and the ten that must say `not_implemented` - and fails when a file is missing, when a result declares a
  different case than its directory, when a covered case reports anything but `pass` (green) or `partial` (a warning),
  and when one of the ten reports anything but `not_implemented`. Only `pass` is green: nothing can opt out of running
  and keep the job green.

The job publishes Postgres on 5433 and Redis on 6379. Those are the ports `wp01.ps1` refuses when it finds something
already listening, and here they are right: the job brings its own containers and nothing else is on them. It also means
this run does not reproduce the Windows run's port isolation, and nothing in its evidence says anything about it.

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
partial and none failed, 1 a case failed, was inconclusive, or did not run. The driver does not stop at the first
failure: every case is attempted, so one run reports the shape of the whole set rather than the first thing that broke.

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
