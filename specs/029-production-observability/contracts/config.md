# Contract — Settings (MVP App. B amendment)

## API (`server/.env`, `deploy/env.production.example`)

| Variable | Default | Values | Meaning |
|---|---|---|---|
| `SERVICE_NAME` | `api` | `[a-z][a-z0-9-]{1,30}` | `service` field on every line |
| `APP_VERSION` | image build arg; `dev` locally (development may fill it from `git rev-parse`) | string ≤ 40 | `version` field, `/health`, error-tracking release |
| `LOG_LEVEL` | `debug` in development, `error` under test, `info` otherwise | `error`, `warn`, `info`, `http`, `debug` (validated; anything else refuses to start) | minimum level written. Under test `error` is deliberate: the logger used to be silenced there, so an unexpected 500 arrived with no class, route or stack (#19) |
| `LOG_FORMAT` | `pretty` in development, `json` otherwise | `json`, `pretty` | output layout (same fields) |
| `LOG_DRILL_TOKEN` | — | platform access token | drill script only, never in the API's own environment |
| `LOKI_QUERY_URL` | `http://localhost:3100` (development) | URL | drill script's store query address |

Unchanged and reused: `APP_ENV` (→ `env`), `TRUST_PROXY` (incoming reference trust, `ip`), `PLATFORM_ALLOWED_IPS` (log screen
allow-list), `SMTP_*` (alert e-mail).

## Observability profile (`deploy/.env*`, read by `compose.observability.yaml`)

| Variable | Default | Meaning |
|---|---|---|
| `LOGS_HOST` | `logs.localhost` | the log screen's host behind Caddy |
| `LOG_RETENTION_DAYS` | `30` | hot retention, 7–90 (Loki compactor) |
| `GRAFANA_ADMIN_PASSWORD_FILE` | `./secrets/grafana_admin_password` | first administrator's password (file; the stack refuses to start without it) |
| `GRAFANA_ALERT_EMAILS` | empty | comma-separated alert recipients; empty = no contact point |
| `LOG_DAILY_BUDGET_MB` | `500` | per-service daily volume alert threshold |
| `LOG_MAX_SIZE` / `LOG_MAX_FILE` | `50m` / `5` | Docker json-file rotation per container (the disk buffer) — in the base `compose.yaml` |

## Build

`server/Dockerfile` and `deploy/web.Dockerfile`: `ARG APP_VERSION=dev` → `ENV APP_VERSION`; `deploy/scripts/deploy.sh` and
the CI publish job pass `--build-arg APP_VERSION=$(git rev-parse --short=12 HEAD)`.
