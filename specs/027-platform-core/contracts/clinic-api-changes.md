# Contract: Clinic API and webhook changes (027)

## Removed

- `POST /api/v1/organizations` (MVP v1.22 §5 rule 12). The client never calls it.

## Changed

| Route | Change |
|---|---|
| `PUT /api/v1/organizations/:id` | `status`, `subscription_plan` no longer accepted (ignored by the validator's allow-list) |
| `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh` | Payload gains `organization: { id, status, banner: null \| 'past_due' \| 'suspended' \| 'cancelled' }`; a cancelled organisation's non-Owner → 403 `errors.organization_cancelled` |
| Every authenticated clinic route | Under `suspended` / `cancelled`, any non-GET/HEAD request not in `READ_LIKE_WRITES` → 403 `errors.organization_read_only` |
| `POST /api/v1/auth/forgot-password`, `/reset-password` | Allowed only when the user may sign in under the organisation's status (otherwise the same neutral answer as an unknown e-mail) |
| `GET /api/v1/communication-settings` | `channels` becomes the organisation's channel statuses (`connected`, `not_connected`, `error`, `disabled`, `platform_default`) instead of global provider modes |
| `GET /api/v1/audit-logs*` | Entries carry `impersonator: { id, name } \| null`; `user` may be null when `impersonator` is set |

## New

| Route | Answer |
|---|---|
| `GET /api/v1/auth/status` (any signed-in user, no grant; allowed under every status) | `{ organization: { id, status, banner } }` — polled by the client after a 403 `organization_read_only` and every 60 s while a banner shows |

## New (Message Templates Write)

| Route | Answer |
|---|---|
| `GET /api/v1/communication/channels` | `{ items: [{ channel, status, sender, connection, last_error }], embedded_signup: { app_id, config_id, graph_version } \| null }` — never a secret |
| `POST /api/v1/communication/channels/whatsapp/connect` | body `{ code, waba_id, phone_number_id }` → `{ channel: {…, status: 'connected'} }`; errors `errors.channel_connect_failed`, `errors.phone_number_id_taken`; Owner/Admin only by grant; refused under suspended/cancelled |

## Webhooks

| Route | Change |
|---|---|
| `POST /api/v1/webhooks/whatsapp` | Signature checked over the raw body with the platform's Meta app secret(s) **before** parsing; each `entry[].changes[].value` routed by `metadata.phone_number_id` to its organisation; statuses matched within that organisation; STOP opt-out within that organisation only; unknown number → logged, entry skipped (200 to Meta so it does not retry forever) |
| `POST /api/v1/webhooks/whatsapp/:endpointToken` (new) | Same, for a manually connected number with its own Meta app: the token selects the setting and its app secret; unknown token → 404 |
| `GET /api/v1/webhooks/whatsapp[/:endpointToken]` | Verification with the platform verify token (or the setting's) |

## Message reasons (new keys, `message.skip.*` / `message.fail.*`)

`message.skip.organization_suspended`, `message.fail.channel_not_connected`.
