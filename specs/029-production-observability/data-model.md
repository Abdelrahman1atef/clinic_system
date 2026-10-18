# Data Model — 029 Production Observability

No database table, migration or Prisma model is added. Operational logs live in the log store (Loki), outside the application
database; audit logs (§17, §25 P29) are unchanged. The "entities" below are shapes and configuration artefacts.

## 1. Log line (every service)

One JSON object per line on the process's standard output. Contract: [contracts/log-line.md](contracts/log-line.md).

| Field | Type | Required | Source | Notes |
|---|---|---|---|---|
| `timestamp` | string ISO-8601 UTC, ms | yes | winston `timestamp()` / Caddy `time_format iso8601` | |
| `level` | `error \| warn \| info \| http \| debug` | yes | logger | Loki label |
| `message` | string literal | yes | call site | never interpolated (FR-014) |
| `service` | `api \| web \| backup \| loki \| alloy \| grafana` | yes | `SERVICE_NAME` / `log_append` | Loki label |
| `env` | `production \| staging \| development` | yes | `APP_ENV` | Loki label |
| `version` | string (12-char revision or `dev`) | yes (api, web) | `APP_VERSION` build arg | |
| `reference` | string 8–64 `[A-Za-z0-9._-]` | when in a request or job | request context | the one request id (R4) |
| `origin_reference` | string | optional | job data | request that queued a job |
| `event` | dotted name from the catalogue | for events | `logEvent` | [contracts/events.md](contracts/events.md) |
| `user_id` | uuid | when a clinic user is signed in | request context | |
| `organization_id` | uuid | when known | request context / job | |
| `operator_id` | uuid | platform realm | request context | new (R5) |
| `support_session` | `true` | during a support session | request context | |
| `synthetic` | `true` | heartbeat, drill | `logEvent` | excluded from alerts/dashboards |
| `trace_id` | string | never (reserved) | — | later tracing increment |
| event fields | per event | per catalogue | call site | e.g. `ms`, `outcome`, `queue`, `target`, `status`, `route`, `ip` |
| error fields | `error_class`, `error_code`, `error_message`, `stack` | on errors | `errorFields()` | message first line ≤ 200 chars, stack frames only (R10) |

**Validation rules**: line ≤ 8 KB (longer → `truncated: true` and oversized fields cut); any string leaf ≤ 500 characters;
masking applied last (keys then value patterns, [contracts/log-line.md](contracts/log-line.md) §Masking).

## 2. Event catalogue entry

| Attribute | Type | Notes |
|---|---|---|
| `name` | dotted lower-case, `area.object.outcome` | unique |
| `level` | default level | the call may raise it (e.g. job failure without retry → error) |
| `fields` | list of required field names | checked by a unit test per event |
| `description` | English sentence | copied to the runbook table |
| `alert` | optional alert rule id | links an event to the rule that uses it |

Lives in `server/src/shared/log/events.ts` (`LOG_EVENTS`). Every name used in code is listed; every listed name is used.

## 3. Masking list

| Kind | Matches | Replacement |
|---|---|---|
| Sensitive key | key regex (R13), any case, any depth | `[redacted]` |
| E-mail value | RFC-ish `local@domain.tld` | `[redacted:email]` |
| Phone value | `+?` and ≥ 9 digits with separators | `[redacted:phone]` |
| National id / iqama | 10 digits starting `1` or `2` | `[redacted:national_id]` |
| Card number | 13–19 digits passing Luhn | `[redacted:card]` |
| JWT | `eyJ…\.…\.…` | `[redacted:jwt]` |
| URL token parameter | `(token|code|key|secret)=…` | `…=[redacted]` |

Ordered so the narrowest pattern wins; numbers that are ids (uuid) never match the digit patterns (uuids contain hex letters and dashes).

## 4. Alert rule

| Attribute | Notes |
|---|---|
| `uid` | stable id (`obs-error-spike`, …) |
| `title` | English, no personal data |
| `query` | LogQL over Loki, `synthetic!="true"` except the heartbeat rule |
| `for` | pending period |
| `severity` | `critical \| warning \| security` (label) |
| `annotations.summary` / `runbook_url` | link to the saved search dashboard and `docs/operations/logging.md#<anchor>` |

Provisioned from `deploy/observability/grafana/provisioning/alerting/*.yaml`. Full list: [contracts/alerts.md](contracts/alerts.md).

## 5. Dashboard / saved search

Grafana dashboards provisioned from `deploy/observability/grafana/dashboards/*.json`, read-only in the UI (changes go through
the repository): *API overview*, *Request by reference*, *Errors — last hour*, *By clinic*, *By user*, *Jobs & outbound*,
*Security events*. Variables: `reference`, `organization_id`, `user_id`, `env`.

## 6. Gap audit entry

`research.md` Part A — checklist item, status (Met / Partly / Missing / N/A), evidence, decision, linked requirement.

## 7. Configuration (new settings)

See [contracts/config.md](contracts/config.md): `SERVICE_NAME`, `APP_VERSION`, `LOG_FORMAT`, `LOG_LEVEL` (validated),
`LOG_RETENTION_DAYS`, `LOGS_HOST`, `GRAFANA_ADMIN_PASSWORD_FILE`, `GRAFANA_ALERT_EMAILS`, `LOG_DAILY_BUDGET_MB`,
`LOKI_QUERY_URL` (drill script), reuse of `PLATFORM_ALLOWED_IPS`, `TRUST_PROXY`, `APP_ENV`, SMTP settings.
