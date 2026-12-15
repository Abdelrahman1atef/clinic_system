# Clinic Management System — Project Rules & Standards

> **Coding standards** for the project. [Mandatory engineering rules](engineering-rules.md) govern all agent workflows and approval gates. `AGENTS.md` and `CLAUDE.md` are entry points. Historical no-PR and automatic-merge rules are superseded.

---

## 1. Agent Workflow Rules

1. **Never start a phase** without updating `phases.md`.
2. **Check off tasks** in `phases.md` as they are completed — honestly, not optimistically.
3. Keep the backend and frontend **in sync** (e.g., if an API response shape changes, update the frontend).
4. Always **refer back to `phases.md`** before starting a new task.
5. When generating schemas, refer to the **Database Design Overview** in `docs/mvp-specification-v1.md`.

---

## 2. Localization (i18n) — MANDATORY

1. **ALL** data shown in the frontend MUST be localized (English & Arabic).
2. **ALL** strings retrieved from the API (error messages, success messages, validation errors) MUST be localized based on the `Accept-Language` header.
3. The frontend MUST send the current language in the `Accept-Language` header for every API request.
4. Database entities that require translation (e.g., Organization names, Patient names) should have corresponding `_ar` fields where applicable (e.g., `name_ar`, `first_name_ar`).
5. **No hardcoded text** in any React component — use `t()` from `react-i18next`.
6. **No hardcoded messages** in any Express controller — use `req.t()` via the response wrapper.
7. Every new translation key added to `en/translation.json` MUST also be added to `ar/translation.json`.

---

## 3. Design System — MANDATORY

1. **ALL** form inputs MUST use `<Input>` from `components/ui/Input`.
2. **ALL** buttons MUST use `<Button>` from `components/ui/Button`.
3. New reusable UI components (Modal, Select, Card, Badge, etc.) should be added to `components/ui/` as needed.
   *(Owner 2026-10-23)* Every dialog is the kit `Modal`: a click outside never closes it, and once something was typed
   or changed in it, Escape and the close button warn first (*Keep editing* / *Discard changes*); a submitted form counts
   as saved. A search box (`type="search"`, `role="combobox"`, or inside `data-discard-safe`) never counts as a change.
   Never build a dialog that closes on a backdrop click.
4. **No raw HTML `<input>` or `<button>` tags** in page components.
5. *(030, MVP v1.25 §3 Theming Amendment)* **Two themes, one token set.** Every colour comes from the kit tokens
   (`packages/ui/styles/tokens.css` = light, `themes.css` = dark + the light set again for islands). A new colour token
   needs a dark value, or a place in `SAME_IN_BOTH_THEMES` (`packages/ui/test/themes.test.ts`) when it is drawn only
   inside a light island; the contrast pairs there must stay ≥ 4.5:1 (text) / 3:1 (focus ring, control border) in
   both themes. Never `text-white` / `border-black` and friends: text on a primary fill is `text-on-primary`, form
   control boundaries are `border-control-border`. No screen carries its own dark-mode styling.
6. *(030)* **Light islands.** A drawing whose colours carry clinical or printed meaning (tooth chart, perio graph and
   heat map, report and research charts, QR codes) spreads `LIGHT_ISLAND` with `lightIslandClassName` on its root and is
   listed in `client/src/test/light-islands.test.tsx`. Print is always light; images are never filtered or inverted.
7. *(030)* **The theme choice** is the kit's `ThemeChoiceControl`; the clinic app keeps it in the `theme` preference
   (`ThemeSync` applies it), the console on the operator's own row (`PUT /platform/auth/me/theme`); `theme-init.js`
   (copied by `copy-ui-assets.mjs`) paints the first frame.

---

## 4. API Response Format — MANDATORY

1. **ALL** API responses MUST use the standardized wrapper from `utils/response.ts`:
   - `successResponse(res, data, messageKey?)` for 200 OK
   - `createdResponse(res, data, messageKey?)` for 201 Created
   - `errorResponse(res, status, messageKey, errorDetails?)` for errors
2. The frontend Axios interceptor auto-unwraps the `{ status, data }` envelope.
3. **No raw `res.json()`** in controllers.
4. **026**: an unexpected (5xx) error's envelope carries a `reference` (short, e.g. `XXXX-XXXX`) alongside the
   message — the one place `errorResponse` adds it. The client shows it in the toast/crash screen so a user can
   quote it; the matching server log line (same reference) is the only place to find out what actually happened.

---

## 5. Backend Architecture (Node.js + Express)

1. **Controller-Service-Repository Pattern:**
   - **Controllers** handle HTTP requests, responses, and invoke services. No business logic.
   - **Services** contain core business logic and workflows.
   - **Repositories** handle database queries (Prisma calls).
2. **Validation:** All incoming requests must be validated before reaching the controller.
3. **Database:** Use Prisma for database interactions. Use `prisma migrate dev` for schema changes (not `db push`).
4. **RESTful API:** Follow REST principles. Return correct HTTP status codes.
5. **Modularity:** Follow the module structure from the MVP spec. Each module is self-contained.
6. **Single Source of Truth:** Shared logic belongs in `src/shared/`. No duplication.
7. **026 — cache keys, client IP, rollback-safe migrations:**
   - Every Redis cache key MUST carry the organisation first (`shared/cache.ts` `cacheKey(orgId, ...parts)` →
     `org:<org>:…`) — never a bare key that could be read across tenants. New cache-key builders live next to the
     module that owns the data (e.g. `appointment`, `invoice`, `insurer-payment`, `notification`) and are called,
     never re-derived inline.
   - A route that needs the caller's real address (rate limiting, audit, abuse logs) reads it through the shared
     client-IP helper (`shared/request-meta.ts`, per-module `clientIp` re-exports) — it trusts `X-Forwarded-For`
     only up to `TRUST_PROXY` hops, never blindly, so a client cannot spoof the IP an audit entry or a rate-limit
     bucket is keyed on.
   - A migration that could lose data on a running system (`DROP COLUMN`, `DROP TABLE`, a destructive type change)
     needs a `-- rollback-safe: <reason>` comment or it fails CI's migration-safety check
     (`server/scripts/check-migration-safety.mjs`) — an additive migration always passes.

---

## 6. Frontend Architecture (React)

1. **Component Structure:** Keep components small and focused.
2. **State Management:** Use the Context API for global state (small `useSyncExternalStore` stores such as `preferences/store.ts` where a context would re-render too much; Zustand is not a dependency). Use local state for component-specific data.
3. **Hooks:** Extract reusable logic into custom hooks.
4. **Styling:** Use Tailwind CSS. Keep styles consistent.

---

## 6a. Minimize Steps — MANDATORY

Every user story and every action in the product MUST be reachable in as few steps as the task honestly
allows. A "step" is any click, keystroke, screen, dialog, or field the user must get through before the
system does what they asked. This is not a style preference — it is a correctness requirement, same tier
as RBAC or i18n: a feature that is built but takes an unreasonable number of steps, or that is built but
has no reachable entry point at all (a component that exists and is tested but is never mounted on a
page), is **not done**.

1. **A built feature needs a one-or-two-click way in.** When a spec task produces a component, dialog, or
   API, the very next thing to verify is: can a user in the target role actually reach it from the screen
   where they'd expect it, in one or two clicks? If not, that is a bug to fix immediately, not a follow-up
   to leave for later — a feature nobody can reach is equivalent to a feature that does not exist.
2. **Count the clicks when you design or review a flow.** For any multi-step action (booking, registering,
   recording a value, exporting, importing), write down the step count before building it. If a flow takes
   more steps than the equivalent in a comparable screen of this app, or more than a front-desk/clinical
   user would tolerate mid-visit, redesign it — don't ship it and note it as a "nice to have."
3. **Prefer one dialog over a chain of dialogs.** Prefer a direct action (a button that does the thing) over
   an action that opens a menu that opens a dialog that opens another dialog, unless the extra step is a
   genuine confirmation for a destructive or hard-to-reverse action (per the project's own risk rules).
4. **File pickers, not upload dialogs.** When the action is "give the system a file," the control MUST open
   the OS file picker directly (the kit's `FileTrigger`/`FilePicker`) — never an intermediate "Upload"
   dialog whose only job is to contain a file picker.
5. **Carry context forward.** Don't make the user re-type or re-select something the system already knows
   (the open patient, the current visit, the date they were just looking at, values from a dialog they came
   from). Pre-fill, default, and link instead of asking again.
6. **When you find a multi-step flow with no reason for the extra steps, shorten it — don't just flag it.**
   If fixing it is small (wiring an existing component to a page, adding a button, pre-filling a field), do
   it as part of the same pass, the same way a found bug gets fixed rather than filed for later. Only leave
   it as a documented follow-up when the fix is itself a real feature (new design work, a new permission, a
   schema change) that needs its own planning.
7. Record the step count for a new or changed flow's happy path in the feature's `quickstart.md` where one
   exists (the project already does this for several features, e.g. "SC-001: build and present within ~3
   minutes" or "count the clicks (SC-003: 3)") — a number the owner can check against is worth more than a
   vague "should be quick."

---

## 7. Error Handling — MANDATORY

1. Use centralized error handling middleware in the backend (`error.middleware.ts`).
2. Do NOT leak stack traces in production.
3. The frontend wraps the app with `<ErrorBoundary>` to catch React errors.
4. The global Axios interceptor handles network errors.
5. **No unhandled promise rejections** — `server.ts` catches them with `process.on('unhandledRejection')`.
6. **026 — logging and redaction:** every log line goes through `config/logger.ts` (structured JSON, a request id,
   organisation and user ids when known). **Never log** a token, password, phone number, national id, or other
   clinical free text — the logger's redaction format strips known-sensitive fields and keys by pattern; a new field
   that could carry personal data needs the redaction list extended in the same change, not logged first and fixed
   later. An unexpected error's log line carries the same `reference` the client was shown (rule 4 of §4) so the
   two can be matched without the body ever leaving the server.

---

## 8. Security

1. All endpoints (except login/register) MUST be protected by JWT authentication.
2. Apply Role-Based Access Control (RBAC) via middleware.
3. **026 — session transport:** the refresh token travels only in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie
   scoped to `/api/v1/auth` (`shared/cookies.ts`) — never in a response body, never in browser storage. The access
   token lives in memory only. `POST /auth/refresh` and `POST /auth/logout` additionally require the `Origin` (or
   `Referer`) to be an allowed origin **and** an `X-Requested-With: clinic-web` header (`requireSameSiteRequest`) —
   a plain cross-site form post or a bare `curl` cannot drive either route even with a stolen cookie.
4. **026 — rate limits on new public/expensive routes:** every public route and every route that is cheap to hammer
   (sign-in, forgot/reset-password, refresh, patient-import preview, client-error reports) MUST sit behind
   `middleware/rate-limit.middleware.ts`'s `rateLimit({ bucket, limit, window, key, failOpen })` — pick a bucket
   name, decide whether it fails open or closed, and add the pair to `config/env.ts`'s `RATE_LIMIT_*` defaults. The
   general `api` bucket (mounted after the webhook router) is the floor every authenticated route already gets; a
   new public route needs its own, tighter bucket on top, not just the floor.
5. **031 — `/api/public` (the public site and the sign-up / invitation pages):** no token and no session middleware —
   mounted in `app.ts` before the credentialed CORS policy, with its own (`PUBLIC_SITE_URL` + `CLIENT_URL`, never
   credentials). Every **write** carries the solved proof-of-work puzzle (`requirePow`, `pow` field) and passes
   `publicAddressLimit`; a write about a contact also passes `publicContactLimit(bucket, n, window)`. Exceptions: a
   write whose single-use token is the proof (unsubscribe, sign-up verification, invitation accept) skips the puzzle
   but keeps the address limit; site statistics (`POST /events`) have their own 300/hour bucket. Answers **never echo**
   what was submitted (field names only in validation errors; `received` / `already_listed` / `check_email` /
   `sign_in_instead` statuses that reveal nothing about other accounts). Tables written here without a clinic
   (`pending_signups`, `site_events`) are on the row-level-security exempt list with a reason.
6. **D3 P1 — the second door of every row-level-security table:** the audited `clinic_bypass` role and the migration owner reach every
   organisation through ONE permissive policy per table, `rls_bypass ... TO clinic_rls_bypass USING (true) WITH CHECK (true)`, not
   through the `BYPASSRLS` attribute (managed PostgreSQL does not give it out). Policies are schema: a migration that creates a tenant
   table creates `tenant_isolation` AND `rls_bypass` side by side (`tests/architecture/rls-bypass-migrations.test.ts` fails when a
   migration after `20261102400000_rls_bypass_policies` forgets the second; `rls-check` fails on a forced table without it). `db-roles`
   only creates the group role and the memberships; the application role is never a member of `clinic_rls_bypass` (start-up and
   `rls-check` refuse it).
   **C1-08 — a child never points at another clinic's parent:** a migration that adds, renames or drops a foreign key ends with
   `SELECT public.ensure_parent_tenant_guards();` (it adds the key's `ptg_*` guard trigger, drops the guards of keys that are gone, and
   stops the migration when old data already crosses organisations). `tests/rls/parent-tenant.test.ts` and `rls-check` fail on a foreign
   key without its guard or a guard without its key. Fix a fixture that builds a child under another organisation, never the guard
   (`staffOf(organizationId, branchId)` in `tests/setup/auth.ts` gives a second clinic its own `created_by`). A guard depends on its column,
   so a migration or rollback file that DROPs a foreign-key column first runs `SELECT public.drop_parent_tenant_guards('<table>', '<column>');`
   (in a rollback file inside `DO ... IF to_regprocedure('public.drop_parent_tenant_guards(text,text)') IS NOT NULL THEN ...`, on ONE line -
   the migration tests split a rollback file at a semicolon that ends a line). Never `CASCADE`.
7. **032 — payments:** card data never reaches our servers. Card details are typed only on the payment gateway's own
   page (`shared/payments/gateway.ts` — `createCheckout` / `createCardSetup` return its address); the system keeps a
   gateway token **sealed** (`shared/secret-box.ts`, `token_sealed`) and the brand, last four digits and expiry — no
   column, log line or response ever holds a card number or security code (`tests/security/card-data.test.ts`). The
   browser coming back is never proof of payment: only a gateway callback (`/api/v1/webhooks/payments/:provider`,
   signature checked over the raw bytes **before** the body is read, recorded once by event id in `gateway_events`)
   or a direct read from the gateway moves money state, and the payment is re-read from the gateway, never trusted from
   the callback body. Every money write is idempotent (conditional updates on the current status). Amounts are
   computed in integer halalas (`shared/subscription-math.ts`), VAT added on the VAT-exclusive price, half up. A shared
   e-invoice (cleared / reported) is never changed — corrections are credit notes.
   **Audit 2026-10-19 (AUD-11/12/16/17) — money moves once:** every gateway call that moves money carries an idempotency
   key (`ChargeInput.idempotencyKey` = our payment id; refunds `unapplied:<payment>` or
   `refund:<payment>:<refunded before>:<amount>`), so a repeat after a time-out replays the first answer. Renewals,
   retries, overdue marks, upgrades and an operator's payment, refund or plan change run under the clinic's billing lock
   (`billing:org:<id>:lock` via `withLock`, taken at the entry point only — it is not re-entrant; a person gets 409
   `errors.billing_busy`, the run counts `busy`); gateway callbacks never take it and reconcile instead — the payment
   that loses `markInvoicePaid` is refunded. A document is numbered and chained only after its own invoice row is locked
   and re-checked inside the numbering transaction (lock order invoice → counter → chain). A renewal finds its period's
   invoice before making one (unique `(subscription_id, period_start)` for live subscription invoices) and moves the
   period only once the charge is settled. Concurrency is tested with forced interleavings
   (`tests/subscriptions/races.test.ts`), not timing.

---

## 9. Git & Commits

1. **Conventional Commits:** Use `feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:` prefixes.
2. **Small Commits:** Commit often with descriptive messages.
3. **Branching:** Start from verified updated master on `feat/<feature>-<slice>` or approved equivalent. Preserve existing feature-spec directory names. Follow engineering rule 1 for stale branches and work preservation.
4. **Pull requests required:** Required CI, independent review and exact head-SHA owner approval precede integration. No direct master commits/pushes, automatic merge or check bypass. Follow engineering rules 7–9; a completed `phases.md` item requires evidence.

---

## 10. Spec-Driven Development (GitHub Spec Kit) — when authorized

1. `docs/mvp-specification-v1.md` is the **authoritative product spec**. Every feature spec MUST cite the section(s) it implements and MUST NOT contradict them; deviations require amending the MVP spec first (bump its Document Version).
2. `.specify/memory/constitution.md` holds the non-negotiable principles and the **Constitution Check** gates. It supersedes this file where they conflict.
3. Workflow for features using the owner-authorized Spec Kit process (Claude Code skills, hyphenated):
   `/speckit-specify` → `/speckit-clarify` (optional) → `/speckit-plan` → `/speckit-tasks` → `/speckit-analyze` → `/speckit-implement` → record verified `phases.md` status → commit on feature branch → PR → required CI and exact-SHA owner approval → authorized integration.
4. The `/speckit-specify` prompt MUST name the spec section(s) and the `phases.md` items covered. Ready-to-paste prompts live in `specs/README.md`.
5. `/speckit-analyze` MUST pass before `/speckit-implement`. Constitution violations MUST be justified in the plan's Complexity Tracking table.
6. Feature artifacts live in `specs/NNN-short-name/` (`spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/`, `quickstart.md`, `tasks.md`, `checklists/`) and are committed with the code.

---

## 11. Browser automation (Claude-in-Chrome) — MANDATORY

1. Drive the browser extension **only on this machine** (`isLocal: true`, `osPlatform: Windows`). Never use another machine's browser (macOS, a teammate's, or any non-local entry): it cannot reach `localhost`, and acting there would touch someone else's browser.
2. Call `list_connected_browsers` first and again after any reconnect — the active browser can switch mid-session. If a non-local browser is listed or in use, `select_browser` the local one before the next action; if the local one is not connected, stop and tell the owner instead of using another.
3. Never open a URL or click anything in a non-local browser, and never test the app against a non-local address. Keep to the local dev servers (`localhost:5173`, `5174`, `5000`).
