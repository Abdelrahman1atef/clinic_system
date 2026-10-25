# 13 — Cross-platform API and compatibility contract

**Commit:** `75bdd10`. **Mobile clients: NOT PRESENT.** The only API clients at this commit are the clinic SPA
(`client/`), the operator console (`admin/`), the public site (`landing/`, build-time snapshot + a live read), CLIs and
webhook callers. Every mobile row below is **NOT PRESENT / NOT APPLICABLE TO CURRENT RELEASE**; the rest describes the
contract a future client would meet.

## 1. Current API surface

| Aspect | Today | Evidence |
|---|---|---|
| Base paths | `/api/v1` (clinic), `/api/v1/platform` (operator realm), `/api/public` (public site), `/api/v1/webhooks/*`, `/internal/*` (proxy only), `/health`, `/health/ready` | `server/src/app.ts` mounts (60 `app.use('/api…')` lines), `platform.router.ts`, `public.router.ts`, `internal.router.ts` |
| Size | 84 modules, ~490 route handlers | grep of `*.routes.ts` |
| Machine-readable contract | **None** — no OpenAPI/Swagger although spec §2 (line 184) lists it; per-feature `contracts/*.md` are prose and partly stale (`01`) | T1 §2-R1 |
| Envelope | success `{ status: 'success', message, data }`; error `{ status: 'error', message, error?, reference? }` (5xx carry a short `reference`) | `server/src/utils/response.ts:15-58`; guarded by `tests/architecture/envelope.test.ts` |
| Auth headers / cookies | `Authorization: Bearer <JWT HS256, 15 min>`; refresh only by cookie `clinic_rt` (HttpOnly, Secure, SameSite=Strict, path `/api/v1/auth`) + allowed `Origin`/`Referer` + `X-Requested-With: clinic-web`; operator cookie `clinic_prt` | CLAUDE.md *Session model*; `middleware/security.middleware.ts` |
| Errors | translation keys (`errors.*`, `validation.*`) rendered by `Accept-Language`; validation 400 (some routes 422 — `validate422`); 409 `errors.stale_update`; 403 `errors.module_not_entitled`, `plan_limit_reached`, `organization_deleted`; 429 rate limits; 503 when Redis/DB unavailable | `utils/response.ts`, module validators |
| Pagination | `skip`/`take` with `take ≤ 100` (no maximum on `skip`) | `shared/validation.ts:187-190` |
| Enums | snake_case strings (e.g. appointment statuses incl. `awaiting_payment`) | `prisma/schema.prisma` (146 enums) |
| Dates / time | ISO 8601 instants; clinic local day for day-based rules (`shared/time.ts`) | AGENTS.md §5 *Time* |
| Money | decimal **strings** with 2 decimals (`"350.00"`); platform billing in integer halalas | `shared/money.ts`, `subscription-math.ts` — 3-decimal currencies unsupported (FIN-04) |
| Uploads / downloads | multipart with content-type detection by magic bytes; downloads streamed through `fileResponse` (no pre-signed links) | `shared/file-signature.ts`, `utils/response.ts` |
| Localisation | `Accept-Language` (ar/en) → `req.t()`; every key in both locales | `config/i18n.ts`, `tests/locales` |
| Rate limits | per address / user / recipient buckets; `/api/v1` ceiling 1200/min/IP | `middleware/rate-limit.middleware.ts`, `app.ts:114` |
| Webhook payloads | Meta WhatsApp (HMAC-SHA256 `X-Hub-Signature-256`), payment gateway (provider signature, event id) | `modules/webhook`, `modules/billing-webhook` |
| Push notifications | **none** (in-app bell only) | `modules/notification` |
| Versioning / deprecation | **URL prefix `/v1` only; no version handshake, no deprecation policy, no `minimum_supported_version`** | grep: none |

URL-prefix versioning alone does not guarantee compatibility. Today compatibility is preserved only by convention (the
expand/contract rule for migrations, `docs/operations/release-rollback.md`) and by shipping the SPA with the API.

## 2. Compatibility matrix

| Client \ Backend | Current production | Candidate (`75bdd10`) | Notes |
|---|---|---|---|
| Web SPA, previous build (open tab during deploy) | ✔ | NOT VERIFIED | no handshake; breaks silently on removed/renamed fields until reload |
| Web SPA, candidate build | — | ✔ by construction (built together); client suite 2,888 tests green (`05`) | |
| Console, candidate | — | ✔ by construction; admin suite 253 tests green | |
| Public site snapshot (build-time) + live read | — | ✔ (shape check + snapshot fallback, 033) | landing suite 91 tests green |
| iOS app (oldest / current / candidate) | NOT PRESENT | NOT PRESENT | |
| Android app (oldest / current / candidate) | NOT PRESENT | NOT PRESENT | |

There is **no production deployment** of any version yet, so "current production" is empty; no supported-version floor
can be proven.

## 3. Rules a future mobile client would need (FUTURE)

1. **Contract:** generate an OpenAPI document from the validators/routes and test it in CI (schema diff per release:
   additive = minor, removal/rename/type change = breaking).
2. **Handshake:** `GET /api/v1/client-config?platform=&version=&build=` (pre-login and authenticated) returning
   `minimum_supported_version`, `recommended_version`, capability flags, deprecation dates; soft vs hard block rules;
   cached TTL; offline behaviour.
3. **Auth transport:** the cookie + `X-Requested-With: clinic-web` refresh cannot serve a native app; a separate
   OAuth 2.0 + PKCE (or device-bound refresh in Keychain/Keystore) flow is Lane-3 H2 work with its own revocation and
   abuse controls. Never rely on CORS or client identity: every control above stays server-side.
4. **Idempotency:** today only gateway calls and some jobs carry idempotency keys; patient payments (FIN-13), bookings
   and clinical writes do not. A client with retries/offline queues needs `Idempotency-Key` on every write and
   conflict handling (version checks — CLN-04) that never resolves clinical or financial conflicts by last-write-wins.
5. **Release ordering:** backend changes additive for at least the supported mobile window; enum additions are a
   breaking change for strict clients (REL-03); feature flags (`modules/feature-flag`) keyed by build for kill
   switches.
6. **Observability:** log `client_platform`, `client_version`, `client_build`, `api_version` per request (no PHI);
   per-version error-rate SLOs and a deprecation dashboard.
7. **Cross-platform integrity:** identity/role consistency (035 memberships), tenant isolation (RLS) and encounter
   authorization are already server-side and client-agnostic; duplicate appointment creation is prevented by the
   provider-day lock; payment double-submit is not (FIN-13).

## 4. Track A ↔ Track B release ordering (FUTURE)

New backend + old mobile must keep working for the supported window; old backend + new mobile is avoided by shipping
backend first and gating new mobile features by capability flags; old web + new backend is handled by additive
changes for one release; offline queues must be idempotent and replay-safe; staged mobile rollout must never require a
synchronized backend-and-device migration.
