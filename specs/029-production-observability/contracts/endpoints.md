# Contract — API changes

## `GET /health` (public, unchanged auth)

Adds `version` (the `APP_VERSION` of the running image). No other field changes.

```json
{ "status": "success", "data": { "status": "ok", "timestamp": "2026-10-18T09:00:00.000Z", "version": "4bc7173a91f2" } }
```

## `POST /api/v1/platform/health/log-drill` (new)

| | |
|---|---|
| Realm | platform (allowed-address check → platform token → matrix → step-up → controller → platform audit) |
| Permission | `health:drill` — **platform owner only** (new key in `config/platform-permissions.ts`, platform matrix fixture row) |
| Step-up | required (`requireStepUp`, 428/403 `step_up_required` as other step-up routes) |
| Body | none |
| Effect | writes one `drill.error` line (level error, `synthetic: true`, `requested_by: <operator id>`) inside the request's context |
| Answer | `200 { reference }` — the request's reference; also in `X-Request-Id` |
| Audit | platform audit action `health.log_drill` |
| Rate limit | the general platform limits; plus at most 5 drills per operator per 10 minutes (`log-drill` bucket) |

Refusals: missing permission 403 `errors.platform_forbidden`; no step-up 403 `errors.step_up_required`; limit 429.

## Development / staging drill path

`scripts/log-drill.ts` (and the compiled `dist/cli/log-drill.js`): calls the platform drill with an operator token when
`LOG_DRILL_TOKEN` is given, otherwise — only when `NODE_ENV=development` or `APP_ENV=staging` — writes the `drill.error` line
itself through the logger in a fresh context; then polls `LOKI_QUERY_URL` (`/loki/api/v1/query_range`, query
`{service="api"} | json | reference="<ref>"`) every 2 s for up to 60 s and prints `found in <n> s` or fails with the reason.
Refused with exit 1 in production without `LOG_DRILL_TOKEN`.

## Request reference header (all routes)

`X-Request-Id` (response): unchanged. Incoming `X-Request-Id` is honoured only when `TRUST_PROXY > 0` and it matches
`^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$`; Caddy strips any browser-sent value before proxying.

## Operator console

`admin/src/pages/Health.tsx`: a *Run logging drill* button (platform owner only, opens the step-up dialog) that calls the
drill and shows the reference with a copy action; strings in `en` and `ar` (console i18n). No other console or clinic-app change.
