# The Production Logging Playbook — Structured Extraction

## Source information

- **Document title:** The Production Logging Playbook
- **Series / type:** Free Field Guide · Blue Team Series
- **Author:** Adham Hisham
- **Author role:** Security Operations & DFIR Engineer
- **Website:** https://adhamhisham.com
- **Length:** 10 pages
- **Document theme:** Building production logging infrastructure so developers can determine what failed, when it failed, which user/request was affected, and why.

---

## 1. Executive overview

The guide argues that applications often fail without enough diagnostic information. Structured logging, appropriate log levels, centralized storage, safe logging practices, alerting, retention policies, and a production-readiness checklist make failures easier to investigate.

### The diagnostic questions logs should answer

1. **When?** The exact time the failure started and whether it is still occurring.
2. **Doing what?** Which user, request, endpoint, and input were involved.
3. **What error?** The exception, stack trace, and dependency that failed.

The guide warns that without logs, developers are debugging blind—guessing, redeploying, and hoping.

### Cover-page example: before and after

**Before:**
```bash
kubectl logs api-7f9c --since=1h
# nothing.
```

**After implementing the playbook:**
```json
{
  "ts": "2026-10-13T15:27:04.118Z",
  "level": "error",
  "request_id": "req_9f2a1c",
  "user_id": "u_4821",
  "route": "POST /api/checkout",
  "status": 500,
  "error": "PaymentGatewayTimeout",
  "duration_ms": 30012
}
```
The guide's cover says this failure was found in 40 seconds.

### Contents / pillars

1. Structured logs: timestamps, user IDs, request IDs, searchable JSON.
2. Log levels: Debug, Info, Warn, Error—and when to use each.
3. Centralized logging: one searchable location for logs from every server.
4. What to log and what never to log: coverage, secrets, PII, security events.
5. Alerting, retention, and cost: turning logs into signals while controlling cost.
6. Production-readiness checklist.
7. Copy-paste AI-agent prompt to audit and implement logging.

---

## 2. Pillar 01 — Structured logs

### 2.1 What structured logging means

A log line should be data, not prose. Structured logs are JSON key–value objects that machines can index, filter, and aggregate and that people can search. For example, one query should be able to find every error for user `u_4821` in the last hour.

**Unstructured examples shown in the guide:**
```text
Error processing payment
something went wrong!!
user checkout failed: undefined
```

**Structured example shown in the guide:**
```json
{
  "timestamp": "2026-10-13T15:27:04.118Z",
  "level": "error",
  "service": "checkout-api",
  "request_id": "req_9f2a1c",
  "user_id": "u_4821",
  "event": "payment.failed",
  "error": "GatewayTimeout",
  "duration_ms": 30012
}
```

### 2.2 Standard fields every log line should carry

| Field | Purpose | Example / requirement |
|---|---|---|
| `timestamp` | Exact time for correlation and ordering | ISO-8601 UTC with milliseconds; never local time. Example: `2026-10-13T15:27:04.118Z` |
| `level` | Severity filtering | `error` |
| `service` / `env` | Identifies the producing app and environment | `checkout-api` / `prod` |
| `version` | Connects problems to a deployment | Git SHA or release; example `a3f91c2` |
| `request_id` | Groups every log line for a single request | `req_9f2a1c` |
| `trace_id` | Follows a request across services | Example begins `4bf92f35…`; associated with OpenTelemetry |
| `user_id` / `tenant_id` | Identifies who was affected | Use an ID, never an email; example `u_4821` |
| `event` | Stable machine-readable name for what happened | `payment.failed` |
| `route`, `status`, `duration_ms` | HTTP/request context | `POST /checkout`, `500`, duration in milliseconds |
| `error.type`, `error.stack` | Exception class and full stack trace for failures | Example type: `TimeoutError` |

The AI-agent prompt later in the guide also calls for `message` on every log line, in addition to the fields listed above.

### 2.3 Request IDs

The guide calls request IDs the single highest-value logging improvement.

- Generate the ID in middleware at the edge, or accept an incoming `X-Request-ID`.
- Attach it automatically to every log line through request context.
- Return it in the response header.
- When a user reports a problem, they can provide the ID and the team can inspect the complete request story.

### 2.4 Choose a real logger, not `console.log`

Use a battle-tested structured logging library, configure it centrally, and import it wherever logging is needed.

| Stack | Recommended library | Notes in the guide |
|---|---|---|
| Node.js / TypeScript | `pino` (or `winston`) | Fast JSON output; use `pino-http` for request logs |
| Python | `structlog` (or standard library plus JSON formatter) | Bind request context with `contextvars` |
| Go | `log/slog` (standard library), `zap`, `zerolog` | `slog.NewJSONHandler` |
| Java / Kotlin | Logback + `logstash-encoder`, or Log4j2 | Use MDC for request IDs |
| .NET | Serilog | Use enrichers for context |
| PHP / Laravel | Monolog | Use `JsonFormatter` |

### 2.5 Node.js example — Pino with request IDs

The following transcribes the example from the guide, with line breaks added for readability:

```typescript
import pino from 'pino';
import pinoHttp from 'pino-http';
import { randomUUID } from 'crypto';

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: {
    service: 'checkout-api',
    env: process.env.NODE_ENV,
    version: process.env.GIT_SHA,
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: [
    'req.headers.authorization',
    'req.headers.cookie',
    '*.password',
    '*.token',
  ],
});

app.use(pinoHttp({
  logger,
  genReqId: (req, res) => {
    const id = req.headers['x-request-id'] ?? randomUUID();
    res.setHeader('X-Request-ID', id);
    return id;
  },
}));

// Inside a handler — request_id is attached automatically.
req.log.error(
  { event: 'payment.failed', err, user_id: user.id },
  'payment gateway timeout',
);
```

### 2.6 Python example — structlog with context

```python
import structlog
import uuid

structlog.configure(processors=[
    structlog.contextvars.merge_contextvars,
    structlog.processors.add_log_level,
    structlog.processors.TimeStamper(fmt="iso", utc=True),
    structlog.processors.format_exc_info,
    structlog.processors.JSONRenderer(),
])

log = structlog.get_logger(service="checkout-api")

# Middleware: bind once per request; every log line inherits it.
structlog.contextvars.bind_contextvars(
    request_id=str(uuid.uuid4()),
    user_id=user.id,
)
log.error(
    "payment.failed",
    error="GatewayTimeout",
    duration_ms=30012,
)
```

---

## 3. Pillar 02 — Log levels that make sense

The guide says levels keep rich detail in development and a clean, high-signal stream in production; alerts can use severity.

### 3.1 Level definitions and production defaults

| Level | Use it for | Example | Production guidance |
|---|---|---|---|
| `TRACE` | Step-by-step internals and loop iterations | `entering calcTax()` | Off |
| `DEBUG` | Development diagnostics, variable values, query details | `cache miss for key cart:4821` | Off; enable on demand |
| `INFO` | Normal business events worth recording | `order.created`, `user.login.success` | On |
| `WARN` | Unexpected but handled situations that might become a problem | `retrying gateway (2/3)`, `rate limit 80%` | On |
| `ERROR` | A failed operation that affected a user | `payment.failed`, unhandled exception | On + alert |
| `FATAL` | The process cannot continue | `DB unreachable at startup` | On + page/on-call escalation |

### 3.2 Rules of thumb

- **Configure levels, don't hard-code them.** Read `LOG_LEVEL` from an environment variable so verbosity can be raised in production for 15 minutes without redeploying.
- **An `ERROR` should mean someone should look at it.** If an error fires 5,000 times a day and nobody cares, classify it as `WARN` or fix the underlying issue. Noisy errors train people to ignore alerts.
- **Log an exception once.** Log it at the boundary that handles it, with its full stack trace. Do not log and rethrow it at every layer, which duplicates the same error.
- **User validation failures are usually `INFO` or `WARN`, not `ERROR`.** Rejecting invalid input means the system did its job.
- **Separate streams by purpose.** Application logs, access/request logs, audit logs, and security events should be distinguishable by field or destination because they have different readers and retention needs.

### 3.3 Environment defaults

| Environment | Default guidance |
|---|---|
| Local / development | `DEBUG`; pretty-printed and colorized for humans, e.g. `pino-pretty` |
| Staging | `DEBUG` or `INFO`; JSON shipped to the central store so the real pipeline can be tested |
| Production | `INFO`; JSON to stdout and shipped centrally. Temporary `DEBUG` only with a time limit |

---

## 4. Pillar 03 — Centralized logging

### 4.1 Problem and target architecture

Logs scattered across servers, containers, and serverless functions are hard to use. Containers can disappear with their logs. The guide recommends sending every component's logs to one searchable destination.

**Pipeline:**

`Apps (JSON to stdout/stderr) → Collector → Central store → Search & alerts`

Examples named in the diagram:

- **Collectors:** Vector, Fluent Bit, OpenTelemetry Collector.
- **Central stores:** Loki, Elasticsearch, OpenSearch.
- **Search / dashboards:** Grafana, Kibana.

### 4.2 Architecture steps

1. **Applications write JSON to stdout/stderr.** Follow the 12-factor principle: the application should not manage log files or know where logs ultimately go.
2. **A collector/agent ships logs.** It tails container output, adds host/pod/container metadata, buffers to disk if the backend is unavailable, and forwards securely over TLS.
3. **A central store indexes logs.** It applies retention policies and access control.
4. **A UI searches and presents logs.** It provides searches, dashboards, and alerts on top of the central store.

### 4.3 Compare centralized logging options

| Option | Best for | Trade-off / limitation |
|---|---|---|
| Grafana Loki + Grafana + Promtail / Alloy / Vector | Small-to-mid teams, self-hosting, and cost sensitivity | Cheap and simple; indexes labels only, so full-text search is slower than Elasticsearch |
| ELK / OpenSearch + Filebeat / Fluent Bit | Powerful full-text search, security analytics, SIEM use | Heavier to run and tune; needs more RAM and disk |
| Managed SaaS: Better Stack, Axiom, Datadog, Grafana Cloud | Zero operations; fastest start | Cost grows with volume; data leaves your infrastructure |
| Cloud-native: CloudWatch, GCP Logging, Azure Monitor | Teams already committed to one cloud | Query experience varies and vendor lock-in may result |

### 4.4 Starter recommendation

For a solo developer or small team, the guide recommends either:

- A managed free tier, or
- A single-node Loki + Grafana setup using Docker Compose.

The guide says centralized logs can be searchable in under an hour with this approach. Move to OpenSearch/ELK when deep full-text search or security analytics becomes necessary.

### 4.5 Go further with traces

- Logs tell what happened.
- Traces show where time was spent across services.
- Instrument with OpenTelemetry.
- Include `trace_id` and `span_id` in every log line.
- This lets an engineer move from an error log directly to the complete distributed trace.

---

## 5. Section 04 — What to log and what never to log

### 5.1 Events to log

#### Requests and application behavior

- Every inbound request: method, route, status, duration, request ID.
- Every unhandled exception, with stack trace.
- Calls to external dependencies such as databases, payment services, email systems, and third-party APIs: target, duration, and outcome.
- Background jobs and queues: start, finish, retries, and failures.
- Application lifecycle: startup with version and configuration summary, and shutdown.
- Key business events: signup, order creation, payment success, and payment failure.

#### Security and audit events

- Login success and failure, logout, MFA events, and password resets.
- Authorization failures (`403`) and access to sensitive resources.
- Role/permission changes and administrative actions, recording who, what, and when.
- Rate-limit hits, input-validation rejections, and suspicious patterns.
- API-key creation/revocation and data exports.

### 5.2 Data never to log

- Passwords, including failed password attempts.
- Session tokens, JWTs, API keys, OAuth secrets, cookies, and `Authorization` headers.
- Full credit-card numbers, CVVs, and bank-account numbers.
- National ID and passport numbers.
- Raw request/response bodies by default.
- Health data or other sensitive personal data.
- Encryption keys or connection strings containing credentials.

### 5.3 Handling sensitive fields and preventing log injection

The guide emphasizes that logs can be a breach target because they are copied, shipped, and read by many people. Treat anything logged as if it could leak.

- Configure the logger's redaction feature for known-sensitive field paths.
- Mask emails and phone numbers when they must be referenced; the guide gives `a***@gmail.com` as an email-masking example.
- Never concatenate raw user input into log messages.
- Pass user input as a structured field so the JSON encoder escapes newline and control characters. This helps prevent an attacker from forging fake log lines.

---

## 6. Section 05 — Alerting, retention, and cost

### 6.1 Alerts recommended on day one

| Alert | Example condition | Route to |
|---|---|---|
| Error-rate spike | `ERROR` count greater than 5× baseline over 5 minutes | Chat channel + on-call |
| 5xx ratio | More than 2% of requests over 5 minutes | On-call |
| New error type | An `error.type` never seen before | Chat channel |
| Dependency failing | Payment/database call failures greater than N per minute | On-call |
| Brute force | More than 10 failed logins per IP/user in 5 minutes | Security channel |
| Logs stopped | Zero logs from a service for 10 minutes | On-call; described as “the silent killer” |

### 6.2 Retention tiers

| Tier | Suggested retention | Storage / purpose |
|---|---|---|
| Hot | 7–30 days | Fast and searchable; debugging and incident response |
| Warm | 30–90 days | Cheaper storage and slower queries; trend analysis |
| Cold | 1 year or more | Compressed object storage such as S3/GCS for audit and compliance, with PCI DSS, SOC 2, and local regulations mentioned as examples |

### 6.3 Cost controls

- Do not ship `DEBUG` logs to production storage; the guide says they commonly account for 70–90% of volume.
- Sample high-volume successful logs—for example, retain 10% of healthy HTTP 200 health-check requests—but **never sample errors**.
- Drop noisy events at the collector, including health checks, static-asset requests, and load-balancer pings.
- In label-based stores such as Loki, avoid high-cardinality labels: do not use `user_id` or `request_id` as labels. Keep them as JSON fields.
- Set a daily volume budget and alert when a service exceeds it; a logging-loop bug is given as one possible cause.

### 6.4 Secure the logging pipeline

- Ship logs over TLS.
- Restrict production-log access by role.
- Make audit logs append-only/immutable.
- Keep logging infrastructure separate from the application it monitors so an attacker who compromises the app cannot quietly erase the evidence.

---

## 7. Section 06 — Production-readiness checklist

Use this checklist after building the project and before the first outage.

### Structure

- [ ] One shared logger module; no stray `console.log` / `print` calls.
- [ ] JSON output in staging and production.
- [ ] UTC ISO-8601 timestamps with milliseconds.
- [ ] `service`, `env`, and `version` on every line.
- [ ] Request ID generated/propagated and returned in `X-Request-ID`.
- [ ] `user_id` attached to logs for authenticated requests.
- [ ] Stable event names, e.g. `payment.failed`.

### Levels

- [ ] Level controlled by `LOG_LEVEL` environment variable.
- [ ] `INFO` in production and `DEBUG` locally.
- [ ] Global handler for unhandled exceptions and promise rejections.
- [ ] Exceptions logged once, with stack traces.

### Coverage

- [ ] Request/access-log middleware on every route.
- [ ] External calls logged with duration and outcome.
- [ ] Background jobs logged at start, end, and failure.
- [ ] Security and audit events logged.

### Safety

- [ ] Redaction for passwords, tokens, cookies, and authorization headers.
- [ ] No raw request bodies by default.
- [ ] User input logged as fields, never concatenated.
- [ ] Search the codebase for secrets exposed in logging calls.

### Centralization

- [ ] Applications log to stdout; a collector ships the logs.
- [ ] All services and environments feed one store.
- [ ] Transport uses TLS and the collector buffers during an outage.
- [ ] Access to production logs is role-restricted.
- [ ] Optional: OpenTelemetry traces with `trace_id` in logs.

### Operations

- [ ] Day-one alerts configured for errors, 5xx responses, and stopped logs.
- [ ] Retention policy set for hot / warm / cold tiers.
- [ ] Saved searches for “by request ID” and “errors last 1h”.
- [ ] Dashboard shows request rate, error rate, and latency.
- [ ] Test by triggering a fake error and finding it in under one minute.

### Final acceptance test

Choose a random request ID from a production response header. Verify that its full story—every log line, the user, timings, and any error—is visible in under 60 seconds. The guide says that if this works, the system is ready.

---

## 8. Section 07 — Copy-and-paste AI-agent prompt

The source says to paste this into Claude Code, Cursor, Copilot, or another coding agent from the project root. The agent should audit the repository and implement the playbook.

### Role and implementation steps

**ROLE**

> You are a senior SRE and security engineer. Implement production-grade logging and logging infrastructure for this project.

**STEP 0 — DISCOVER (do not skip)**

Inspect the repository. Identify:
- Language(s) and framework(s).
- Entry points and HTTP layer.
- Background jobs.
- External API/database calls.
- Deployment method: Docker, Kubernetes, serverless, VPS, etc.
- Existing logging.

Summarize findings and the plan before changing code.

**STEP 1 — STRUCTURED LOGGER**

Add one central logger module using the stack's standard/recommended library:
- Node: Pino.
- Python: structlog.
- Go: slog.
- .NET: Serilog.
- Java: Logback + logstash-encoder.
- PHP: Monolog.

Requirements:
- JSON output in staging/production and pretty logs in local development.
- Every line includes `timestamp` (UTC ISO-8601 with milliseconds), `level`, `service`, `env`, `version` (Git SHA from environment), `message`, and `event` (stable dot-name such as `payment.failed`).
- Replace every `console.log`, `print`, or ad-hoc logging call with the central logger.

**STEP 2 — REQUEST CONTEXT**

Add middleware that reads `X-Request-ID` or generates a UUID. Bind `request_id` and, once authenticated, `user_id`/`tenant_id` to the logging context so every log line in that request includes it automatically. Return `X-Request-ID` in the response.

Log one access line per request with:
- method
- route template
- status
- `duration_ms`
- `request_id`
- `user_id`
- client IP

**STEP 3 — LOG LEVELS**

Read `LOG_LEVEL` from environment; default to `info` in production and `debug` locally. Use:
- `DEBUG` for diagnostics.
- `INFO` for business events.
- `WARN` for handled anomalies and retries.
- `ERROR` for failed operations.
- `FATAL` for unrecoverable state.

Add global handlers for uncaught exceptions and unhandled promise rejections that log at `ERROR`/`FATAL` with full stack traces. Log each exception once at the boundary that handles it.

**STEP 4 — COVERAGE**

Log outbound database, payment, email, and third-party API calls with target, `duration_ms`, and outcome. Log background-job start/success/failure/retry; application startup (version and non-secret configuration) and shutdown; and security/audit events including login success/failure, logout, password reset, MFA, 403s, role changes, admin actions, API-key creation/revocation, and rate-limit hits.

**STEP 5 — SAFETY**

Configure redaction for:
- `password`
- `token`
- `secret`
- `apiKey`
- `authorization`
- `cookie`
- `set-cookie`
- card numbers
- CVV
- national IDs

Never log raw request/response bodies by default. Pass user input as structured fields, never as concatenated strings, to prevent log injection. Scan the codebase and remove existing log calls that leak secrets or personally identifiable information (PII); mask emails/phones if referenced.

**STEP 6 — CENTRALIZED LOGGING**

Apps should log to stdout only. Based on deployment method:
- **Docker/VPS:** add a Docker Compose stack with Grafana Loki + Grafana + a collector (Grafana Alloy or Vector) with disk buffering.
- **Kubernetes:** add a Fluent Bit or Alloy DaemonSet configuration.
- **Serverless/managed cloud:** connect to the native log service or an OTLP endpoint.

Make the backend configurable via environment variables. Use TLS for remote shipping. In Loki, use only low-cardinality labels (`service`, `env`, `level`); keep `request_id`/`user_id` as JSON fields.

**STEP 7 — TRACING (if feasible)**

Add OpenTelemetry auto-instrumentation and inject `trace_id`/`span_id` into every log line.

**STEP 8 — ALERTS, RETENTION, DASHBOARD**

Provide alert rules for:
- Error-rate spike.
- 5xx ratio above 2%.
- Bursts of failed logins per IP.
- No logs from a service for 10 minutes.

Set retention to 30 days hot by default, configurable. Provide a Grafana dashboard JSON with request rate, error rate, p95 latency, and top error types, plus saved queries for “all logs for request_id X” and “errors in last 1h”.

**STEP 9 — VERIFY & DOCUMENT**

Add a test or script that triggers a fake error and proves it reaches the central store with its `request_id`. Write `LOGGING.md` documenting:
- Log schema and levels.
- Environment variables.
- How to run the stack locally.
- How to search by request ID.
- The redaction list.

Finish with a summary of every changed file and anything that must be configured manually.

**CONSTRAINTS**

- Keep changes minimal and idiomatic.
- Do not break existing behavior.
- Do not add secrets to code.
- Ask before choosing a paid SaaS.

---

## 9. Numeric values and thresholds collected in one place

| Item | Value in the guide |
|---|---|
| Cover example failure duration | `30012 ms` |
| Cover example investigation time | 40 seconds |
| Temporary production DEBUG window | 15 minutes (example rule of thumb) |
| Noisy-error example | 5,000 errors/day may indicate `WARN` or a bug if nobody cares |
| Error-rate-spike alert | `ERROR` count > 5× baseline over 5 minutes |
| 5xx alert | > 2% of requests over 5 minutes |
| Brute-force alert | > 10 failed logins per IP/user in 5 minutes |
| Logs-stopped alert | No logs from a service for 10 minutes |
| Hot retention | 7–30 days |
| Warm retention | 30–90 days |
| Cold retention | 1 year+ |
| DEBUG share of log volume | Usually 70–90% |
| Example sampled healthy requests | Keep 10% of healthy HTTP 200 health-check requests; never sample errors |
| Final troubleshooting acceptance target | Find a request's full story in under 60 seconds |
| AI-prompt default hot retention | 30 days, configurable |

---

## 10. Terms and technologies mentioned

- **Structured logging / JSON logs:** Key–value logs intended for machine indexing and querying.
- **Request ID (`request_id`, `X-Request-ID`):** ID used to correlate all log events belonging to one request.
- **Trace ID / span ID:** Identifiers used to correlate logs with distributed traces.
- **OpenTelemetry (OTel):** Instrumentation and collection ecosystem named for trace correlation and log shipping.
- **MDC:** Context mechanism recommended for Java/Kotlin request IDs.
- **PII:** Personally identifiable information.
- **SIEM:** Security information and event management; cited as a use case for ELK/OpenSearch.
- **TLS:** Secure transport recommended for forwarding logs.
- **12-factor logging principle:** Applications write logs to stdout/stderr rather than managing their own log files or destinations.
- **Retention tiers:** Hot, warm, and cold storage with different cost/query-speed trade-offs.
- **Log injection:** Forging or corrupting log entries by placing newline/control characters in untrusted input.
- **High-cardinality labels:** Labels with many distinct values; avoid request/user IDs as Loki labels and keep them as fields.

---

## 11. Source notes and scope

This document is a structured extraction of the supplied PDF. It preserves the source's terminology, recommendations, examples, thresholds, code samples, and prompt. Code examples were reformatted for readability where needed; no external research was added.

## 12. Page-by-page map and visual elements

| PDF page | Main content | Visual/table elements captured in this extraction |
|---|---|---|
| 1 | Cover and problem illustration | Dark cover design; title; empty `kubectl logs` example contrasted with the structured JSON error example; author and role |
| 2 | “The dark side of vibe coding” and contents | Three diagnostic questions: When? Doing what? What error?; seven-part contents list |
| 3 | Structured logs | Unstructured-vs-structured comparison; standard-field table; highlighted request-ID recommendation |
| 4 | Logger implementation | Recommended library table; Pino/Node.js code sample; structlog/Python code sample |
| 5 | Log levels | Six-level severity table; rules of thumb; local/development, staging, and production defaults |
| 6 | Centralized logging | Apps → Collector → Central Store → Search & Alert diagram; stack comparison table; starter recommendation; tracing note |
| 7 | What to log / never log | Two-column logging coverage and prohibited-data lists; security/audit events; log-injection guidance |
| 8 | Alerting, retention, cost | Alert-condition table; hot/warm/cold retention tiers; cost controls; pipeline-security guidance |
| 9 | Production-readiness checklist | Checklists for structure, levels, coverage, safety, centralization, and operations; final under-60-second test |
| 10 | Copy-and-paste AI-agent prompt | Prompt steps 0–9 and constraints; closing invitation to tag the author |

### Closing line from the source

> Built something with this? Tag me — I'd love to see it.

Website shown in the footer: `adhamhisham.com`.
