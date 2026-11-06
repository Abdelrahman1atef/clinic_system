# Contracts — Tenant Data Lifecycle and Domains (034)

Every answer uses the standard envelope; every write is validated and audited; clinic routes run under the tenant
status rules (§25 P11) — rows marked *read-like* are allowed while suspended or (for Owners) cancelled.

## Clinic API (`/api/v1`)

| Method & path | Permission | Notes |
|---|---|---|
| `GET /tenant-exports` | tenant_data:export | the clinic's exports, newest first |
| `POST /tenant-exports` | tenant_data:export | 202 queued; 409 `tenant_export_in_progress`; 429 after 3 in 24 h; *read-like* |
| `POST /tenant-exports/:id/download-link` | tenant_data:export | `{ url, expires_in: 300 }` single-use; 410 when expired; *read-like* |
| `GET /tenant-exports/download/:token` | none (token) | streams the archive once per token; 404 unknown/used/expired |
| `GET /tenant-deletion` | tenant_data:delete_confirm | the current schedule, retention end, whether an export was downloaded |
| `POST /tenant-deletion/confirm` | tenant_data:delete_confirm | `{ slug, copy: 'export_downloaded' \| 'kept_elsewhere' }`; 422 wrong slug / no download; *read-like* |
| `POST /tenant-deletion/withdraw` | tenant_data:delete_confirm | back to scheduled; *read-like* |
| `GET /data-requests?status&type&overdue` | data_requests:read | |
| `POST /data-requests` | data_requests:write | `{ patient_id? , requester_name?, type, channel, received_at, notes? }`; *read-like* |
| `GET /data-requests/:id` | data_requests:read | with events |
| `PATCH /data-requests/:id` | data_requests:write | `{ status?, decision_reason?, notes? }`; refused needs a reason; *read-like* |
| `POST /data-requests/:id/extend` | data_requests:write | `{ reason }`; once; *read-like* |
| `GET /organization/address` | domains:read | `{ slug, host, former: [...], can_change_at, subdomains_enabled }` |
| `PUT /organization/address` | domains:write | `{ slug }`; 422 format/reserved/taken; 429 once per 24 h |
| `GET /domains` | domains:read | custom domains with status and the DNS records to create |
| `POST /domains` | domains:write + module `org.custom_domains` | `{ host }`; 409 taken; 403 `module_not_entitled` |
| `POST /domains/:id/verify` | domains:write | checks the TXT record now |
| `DELETE /domains/:id` | domains:write | disables (`removed`) |

## Auth (`/api/v1/auth`)

- `POST /login` — unchanged body; when the request's `Origin` is a tenant host of another clinic the answer is
  `{ handoff: { url } }` with no cookie and no tokens.
- `POST /handoff/redeem` — `{ code }`, same-site guard + `X-Requested-With: clinic-web`; consumes the code (bound to the
  calling origin, 60 s) and answers like a login (cookie + access token).
- `POST /refresh` — additionally 401 `wrong_host` when the origin is a tenant host of another clinic.

## Public (`/api/public`)

- `GET /tenant-host?host=` → `{ slug, name, name_ar, has_logo, redirect_to? }`, `{ main: true }` for the main address, or
  404 `{ code: "unknown_address", main_url }` (unknown / deleted); `Cache-Control: public, max-age=60`.
- `GET /tenant-logo/:slug` → the logo image (public), `Cache-Control: public, max-age=300`.

## Internal

- `GET /internal/tls-ask?domain=` (reached by Caddy on the private network only; the public sites answer 404 for
  `/internal/*`) → 200 for an active custom domain of a clinic allowed to sign in, or `<slug>.<APP_BASE_DOMAIN>` of a
  non-deleted clinic; 404 otherwise. No envelope (Caddy reads the status only).

## Platform API (`/api/v1/platform`)

| Method & path | Permission | Step-up | Notes |
|---|---|---|---|
| `GET /tenants/:id/data` | tenants:read | — | exports (no download), deletion schedule and history, domains, slug |
| `POST /tenants/:id/exports` | tenants:export *(amended 2026-11-06, DOC-02: built as `tenants:data_export`, platform owner only, with step-up - `server/src/modules/platform-lifecycle/platform-lifecycle.routes.ts:16`, `server/src/config/platform-permissions.ts:55`; `tenants:export` is the older 027 key that platform_support and platform_finance hold, `platform-permissions.ts:65,71`)* | ✓ | queued; the clinic's Owners get the link |
| `POST /tenants/:id/deletion` | tenants:delete | ✓ | `{ scheduled_for, reason }`; 409 not cancelled; 422 before retention end |
| `DELETE /tenants/:id/deletion` | tenants:delete | ✓ | `{ reason }` cancels |
| `POST /tenants/:id/domains/:domainId/disable` | tenants:domains | ✓ | `{ reason }` |
| `GET /restore-drills` | health:read | — | |
| `POST /restore-drills` | health:drill | ✓ | `{ performed_on, duration_minutes, result, notes? }` |

Every platform route is added to `tests/platform/routes.fixture.ts` and `platform-audit.registry.ts`.

## Jobs

- Queue `tenant-lifecycle`: `export` (per export) and scheduler `platform:lifecycle` daily at 01:40 — due deletions,
  reminders (30 / 7 / 1 days), archive cleanup and expiry, data-request reminders and overdue flags, domain re-checks.
- CLI: `node dist/cli/lifecycle-tick.js [--at <ISO>]`.

## Errors (new keys, en + ar)

`tenant_export_in_progress`, `tenant_export_expired`, `tenant_export_limit`, `deletion_not_cancelled`,
`deletion_before_retention`, `deletion_slug_mismatch`, `deletion_needs_copy`, `deletion_exists`, `organization_deleted`,
`address_invalid`, `address_reserved`, `address_taken`, `address_too_soon`, `domain_taken`, `domain_invalid`,
`domain_not_verified`, `data_request_reason_required`, `data_request_already_extended`, `wrong_host`, `handoff_invalid`.
