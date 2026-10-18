# Contract — Day-one alert rules (Grafana-managed, provisioned)

All rules evaluate every minute against the Loki datasource for `env="${APP_ENV}"`; every query except `obs-logs-stopped`
filters `synthetic!="true"`. Notification: contact point `owner-email` (addresses in `GRAFANA_ALERT_EMAILS`, SMTP from the
existing `SMTP_*` settings). Alert text is English and carries no personal data; `runbook_url` points to
`docs/operations/logging.md#alert-<uid>`; `dashboard` links the matching saved-search dashboard.

| uid | Condition (LogQL sketch) | For | Severity |
|---|---|---|---|
| `obs-error-spike` | `sum(count_over_time({service="api",level="error"} \| json \| synthetic!="true" [5m]))` > 5 × (same over `[1h] offset 5m` ÷ 12) **and** ≥ 10 | 0 | critical |
| `obs-5xx-ratio` | `sum(count_over_time({service="api"} \| json \| event="http.request" \| status>=500 [5m]))` ÷ `sum(count_over_time({service="api"} \| json \| event="http.request" [5m]))` > 0.02 **and** total ≥ 50 | 0 | critical |
| `obs-signin-burst` | `sum by (ip) (count_over_time({service="api"} \| json \| event="auth.login.failed" [5m]))` > 10 | 0 | security |
| `obs-logs-stopped` | `absent_over_time({service="api"} \| json \| event="app.heartbeat" [10m])` | 0 | critical |
| `obs-dependency-failing` | `sum by (target) (count_over_time({service="api"} \| json \| event=~"outbound.call\|queue.unavailable\|message.dispatch.failed" \| outcome!="ok" [5m]))` ≥ 5 | 0 | warning |
| `obs-process-crash` | `count_over_time({service="api"} \| json \| event="process.crashed" [5m])` ≥ 1 | 0 | critical |
| `obs-volume-budget` | `sum by (service) (bytes_over_time({env="${APP_ENV}"}[24h]))` > `LOG_DAILY_BUDGET_MB` × 1 MiB | 0 | warning |

Notes:

- *New error type* (playbook, optional) is covered by the dashboard's "top error classes" panel, not an alert (low pilot volume).
- *Buffered lines dropped*: Docker json-file rotation drops silently; `obs-logs-stopped` fires after 10 minutes without a
  delivered heartbeat, long before 5 × 50 MB rotates (documented in the runbook as the loss guard).
- When `GRAFANA_ALERT_EMAILS` is empty the contact point is not provisioned; the *API overview* dashboard shows a banner
  text panel "No alert channel configured" and alerts stay visible under *Alerting → Alert rules*.
- The drill proves delivery with `drill.error`; rules ignore it (`synthetic`).
