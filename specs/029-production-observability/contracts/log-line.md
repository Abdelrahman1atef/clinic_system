# Contract — Operational log line

Applies to every service's standard output in staging and production (`LOG_FORMAT=json`). Development may use
`LOG_FORMAT=pretty` (same fields, human layout). Field table and types: [../data-model.md](../data-model.md) §1.

## Shape

```json
{
  "timestamp": "2026-10-18T09:14:03.512Z",
  "level": "error",
  "message": "Unhandled request error",
  "service": "api",
  "env": "production",
  "version": "4bc7173a91f2",
  "reference": "7K2M9Q4X",
  "event": "http.error",
  "user_id": "0d400053-e556-47e0-a37a-9beae45d011a",
  "organization_id": "878198a6-9043-42c7-aa82-a019eca1ac8a",
  "method": "POST",
  "route": "/api/v1/patients/:id/perio-exams",
  "status": 500,
  "error_class": "PrismaClientKnownRequestError",
  "error_code": "P2034",
  "error_message": "Transaction failed due to a write conflict or a deadlock",
  "stack": "    at …"
}
```

## Rules

1. **One object per line**, UTF-8, newline-terminated; JSON escaping keeps any user-supplied newline or quote inside its
   value (log injection impossible by construction).
2. **`message` is a string literal** at the call site (architecture test). Variable data goes into fields.
3. **Never present**: request or response bodies, query values, request headers, cookies, tokens, passwords, one-time codes,
   recovery codes, hand-off codes, authenticator secrets, provider credentials, card data, e-mail addresses, phone numbers,
   national ids, patient names, dates of birth, clinical text, message subjects / bodies / recipients, file names or storage keys.
4. **Patient data**: only `patient_id` (uuid) may appear.
5. **Network address**: `ip` may appear on `http.request`, `auth.*`, `rate_limit.hit` and proxy lines (Clarification 2); it
   lives only as long as the hot retention window.
6. **Size**: string leaves ≤ 500 characters, line ≤ 8 KB (`truncated: true` when cut).
7. **Labels** in the store: only `service`, `env`, `level` (and `container` for infrastructure). Everything else is a field.
8. **Synthetic lines** (`app.heartbeat`, `drill.error`) carry `synthetic: true`.

## Masking

Applied in this order, last before output (`config/logger.ts` `redaction()` format and the Caddy `format filter`):

1. Sensitive keys (any depth, any case) → `[redacted]` — research R13 list.
2. Value patterns on every string leaf and on `message` → `[redacted:<kind>]` — e-mail, phone, national id, card (Luhn), JWT,
   URL token parameter.
3. `url` / `path` / `uri` fields → query part removed (API) or replaced by `?…` (Caddy `regexp` filter).
4. Truncation.

## Reverse-proxy line (Caddy)

```json
{
  "timestamp": "2026-10-18T09:14:03.520Z",
  "level": "info",
  "logger": "http.log.access",
  "message": "handled request",
  "service": "web",
  "reference": "7K2M9Q4X",
  "request": { "remote_ip": "203.0.113.7", "method": "POST", "host": "app.example.sa", "uri": "/api/v1/patients/…/perio-exams?…" },
  "status": 500,
  "duration": 0.084,
  "size": 132
}
```

The client-sent `X-Request-Id` request header is removed before proxying; `reference` is the API's response header copied by
`log_append`. Static-file and `/health*` lines are dropped by the collector.
