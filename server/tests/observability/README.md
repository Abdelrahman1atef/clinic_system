# tests/observability — which file covers which requirement

026 files (kept): `reference.test.ts` (request reference; 029 adds the trusted-proxy rule), `redact.test.ts`,
`redaction.test.ts`, `error-tracking.test.ts`, `client-errors.test.ts`, `health-ready.test.ts`, `shutdown.test.ts`.

029 (specs/029-production-observability):

| File | Requirement | What it proves |
|---|---|---|
| `schema.test.ts` | FR-002, FR-007 | `timestamp`/`level`/`message`/`service`/`env`/`version` on every line; reference, user, clinic, operator, support-session and origin reference from the context; 500-character strings; the 8 KB line cap |
| `events.test.ts` | FR-005 | catalogue shape; `logEvent` writes the name, fields, level, literal message; `synthetic`; unknown names and missing fields refused |
| `error-fields.test.ts` | FR-017, R10 | class, code, first line ≤ 200, frames only; Prisma arguments never echoed; HTTP-client errors by method/host/status |
| `audit-coverage.test.ts` | FR-001, SC-006 | the gap-audit appendix of `docs/operations/logging.md` lists every playbook item with a status |
| `access-line.test.ts` | FR-006, R11 | one `http.request` per request with the route pattern; `/health*` silent; one `http.error` without body/query/headers |
| `process-handlers.test.ts` | FR-008, R9 | crash / unhandled rejection logged once with frames; exit only after the flush (2 s cap) |
| `health-version.test.ts` | FR-003 | `GET /health` carries `version` |
| `masking.test.ts` | FR-012 | every R13 key, any case/depth; value patterns (e-mail, phone, national id, card with Luhn, JWT, URL token) |
| `patient-guard.test.ts` | FR-015 | a full patient record leaves only `id`; the `log` channel driver and the mail fallback write no content |
| `injection.test.ts` | FR-014 | a newline and fake JSON stay inside one escaped field |
| `dev-output.test.ts` | FR-015, SC-003 | forgot-password and a `log`-driver message through the app leave no address, phone or reset link |
| `jobs.test.ts` | FR-009, R6 | `job.started` / `job.succeeded` / `job.failed` (retry vs final) with one reference per run and `origin_reference` |
| `outbound.test.ts` | FR-010, R12 | `outbound.call` ok / error / timeout without URL query, body, recipient or key |
| `security-events.test.ts` | FR-011 | sign-in success/failure reasons, logout, reuse, factor change, reset, `access.denied`, `rate_limit.hit`, role change, support sessions, `platform.action` |
| `heartbeat.test.ts` | FR-024 | `app.heartbeat` every interval, `synthetic`, stops on shutdown |
| `drill.test.ts` | FR-027 | the platform log drill: owner + step-up only, rate limit, audit, `drill.error` synthetic |

Architecture scans live in `tests/architecture/logging.test.ts` (FR-014–FR-016: no `console.*`, literal messages, no
bodies/headers/patient objects in logger calls, catalogue names used ↔ listed) and, for the deployment files,
`caddy-logging.test.ts`, `observability-stack.test.ts`, `alert-rules.test.ts`.

Captured output: `tests/setup/log-capture.ts` (`captureLogs()`) attaches an in-memory transport to the real logger;
`tests/setup/log-sweep.ts` writes every line of a run to `LOG_SWEEP_FILE` for the SC-003 sweep.
