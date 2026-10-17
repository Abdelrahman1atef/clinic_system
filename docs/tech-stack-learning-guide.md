# Tech Stack — Learning Guide

A study guide to every technology in the Clinic Management System: what it is, **why this project uses it**, and
**where to look in the code**. Versions are those in the `package.json` files (October 2026).

The project is a **TypeScript monorepo**: one language end to end, several apps.

```
clinic_system/
├── server/        Express API + Prisma + PostgreSQL + Redis
├── client/        Clinic app (React + Vite)
├── admin/         Operator console (React + Vite)
├── packages/ui/   Shared design-system kit (@clinic/ui)
├── e2e/           Playwright end-to-end tests
├── deploy/        Docker Compose, Caddy, backup scripts
└── specs/, docs/  Spec-driven development documents
```

---

## 1. Big picture

```
Browser (React SPA)  ──HTTPS──▶  Caddy (reverse proxy, TLS)
                                    │
                                    ▼
                              Express API (Node 24)
                               │        │         │
                     PostgreSQL 15   Redis 7    File storage
                     (Prisma ORM)   (cache,     (local disk or
                      + row-level    queues,     S3-compatible)
                      security)      sessions)
```

Request path: **route → controller → service → repository → Prisma → PostgreSQL**. Every layer has one job
(see "Backend layering" below).

---

## 2. Language & runtime

| Tech | Version | What it is | Why here |
|---|---|---|---|
| **TypeScript** | 5.9 (server), 6.0 (client/admin) | JavaScript plus a static type system | One language for API and UI; the compiler catches wrong field names, missing cases, bad API shapes before runtime |
| **Node.js** | 24 | JavaScript runtime on the server | Non-blocking I/O suits an API that waits on a database most of the time |
| **npm workspaces** | — | Several packages in one repo sharing one `node_modules` | `client`, `admin`, `packages/ui` share code; `server` and `e2e` stay standalone |

**Learn:** TypeScript handbook (types, generics, narrowing, `unknown` vs `any`), Node's event loop, async/await.

---

## 3. Backend (`server/`)

### Web framework & HTTP
| Tech | Role |
|---|---|
| **Express 5** | HTTP routing and middleware. v5 handles rejected promises in async handlers natively |
| **express-validator** | Declarative request validation (`body('email').isEmail().withMessage('errors.…')`) — every write route has a validator |
| **helmet** | Sets secure HTTP headers (CSP, HSTS, etc.) |
| **cors** | Allow-list of browser origins (`CORS_ORIGINS`) |
| **multer** | `multipart/form-data` uploads (patient documents) |

**Key idea — middleware chain.** A request flows through functions in order: request-context → helmet → CORS → i18n →
rate limits → body parsers → access log → audit → routes. Each can answer or call `next()`.
See `server/src/app.ts`.

### Database
| Tech | Role |
|---|---|
| **PostgreSQL 15** | The system of record (≈70 tables, ≈100 enums) |
| **Prisma 5** | ORM + migrations. Schema in `server/prisma/schema.prisma`; typed client generated from it |
| **Row-level security (RLS)** | *Feature 028.* PostgreSQL itself refuses to show one clinic's rows to another — see §8 |

Concepts worth studying:
- **Migrations** are versioned SQL files in `prisma/migrations/`. Never `db push` here; always `prisma migrate`.
- **Soft delete** (a `deleted_at` column) instead of removing rows.
- **UUID primary keys**, `created_at` / `updated_at` on every table.
- **Multi-tenancy by `organization_id`** on every row.
- Hand-written SQL in migrations: `CHECK` constraints, partial unique indexes, data steps.
- Roles: `clinic_app` (restricted), `clinic_bypass` (audited cross-tenant), owner (migrations only).

### Redis & background work
| Tech | Role |
|---|---|
| **Redis 7** + **ioredis** | Cache, refresh-token store, rate-limit counters, locks, hand-off codes |
| **BullMQ** | Job queues on Redis: audit writes, message sending, campaign ticks, daily trial/usage jobs, patient imports |

**Key idea.** Slow or retry-able work (sending a WhatsApp message, writing an audit entry) is queued, so the HTTP
response stays fast and failures retry with backoff.

### Authentication & security
| Tech | Role |
|---|---|
| **jsonwebtoken** | Signs short-lived access tokens (JWT). Platform realm uses a different secret and audience |
| **bcryptjs** | Password hashing |
| **HttpOnly cookie** | Holds the refresh token only; the access token lives in browser memory |
| **TOTP** (own implementation, RFC 6238) | Authenticator-app second factor |
| **@simplewebauthn/server** | *Feature 028.* Passkeys (WebAuthn) for operators |
| **Envelope encryption** (`shared/secret-box.ts`) | Stored credentials/TOTP secrets are sealed with a master key |
| **RBAC** | Role-based permissions: `requirePermission(resource, action)` checked against the DB each request |

Study: JWT pitfalls, refresh-token rotation + reuse detection, CSRF (why `X-Requested-With` + `Origin` checks),
OWASP Top 10, why RLS is defence in depth.

### Messaging & integrations
| Tech | Role |
|---|---|
| **nodemailer** | E-mail over SMTP |
| **WhatsApp Business Cloud API** (Meta Graph) | Patient reminders/messages through per-clinic channels |
| **@aws-sdk/client-s3** | S3-compatible object storage for documents |

### Internationalisation, logging, errors
| Tech | Role |
|---|---|
| **i18next** (+ fs-backend, http-middleware) | `req.t('errors.x')` — every API message has an English and an Arabic key |
| **winston** | Structured logging |
| **@sentry/node** | Optional error tracking (scrubbed) |

### Backend layering (a project rule)
```
routes      → URL + middleware chain only
controller  → read request, call service, answer with utils/response.ts
service     → business rules, transactions
repository  → the ONLY place that touches Prisma
validator   → express-validator chains
```
Architecture tests (`server/tests/architecture/`) **fail the build** if you break these rules (Prisma outside
repositories, raw `res.json`, unsafe SQL, …). A great example of enforcing design with tests.

### Testing the backend
| Tech | Role |
|---|---|
| **Jest 30** + **ts-jest** | Test runner |
| **Supertest** | Calls the Express app in-process without opening a port |
| Real Postgres + Redis | Tests hit a real `clinic_system_test` DB, not mocks |
| **oxlint** | Very fast linter (Rust) |
| **tsx / nodemon** | Run TypeScript directly in development |

---

## 4. Frontend (`client/`, `admin/`, `packages/ui/`)

| Tech | Version | Role |
|---|---|---|
| **React** | 19 | Component-based UI |
| **React Router** | 7 (data router) | Client-side routing, `useBlocker` to stop navigating away from unsaved forms |
| **Vite** | 8 | Dev server with hot reload; production bundler |
| **Tailwind CSS** | 4 | Utility classes — but **only design tokens** (`bg-primary`, `p-ds-5`), never raw colours |
| **axios** | 1.x | One configured instance (`api/client.ts`): token header, refresh-on-401, error envelope |
| **react-i18next** | 17 | Translation; Arabic mirrors the layout (RTL) using logical utilities (`ms-`, `pe-`, `start-`) |
| **lucide-react** | — | Icons |
| **@react-pdf/renderer** | — | PDF reports/invoices |
| **three.js** | 0.180 | 3-D periodontal view (lazy-loaded) |
| **qrcode-generator**, **read/write-excel-file** | — | QR codes, spreadsheet import/export |
| **@simplewebauthn/browser** | 14 | Passkey prompts in the operator console |

**Design system (`packages/ui`, imported as `@clinic/ui`).** Buttons, inputs, modals, tables, toasts, etc. Pages may
only use these components — a test fails on raw `<button>`/`<input>` in pages. Learn: component composition,
accessibility (ARIA, focus, keyboard), design tokens.

**State approach.** No Redux: React state + context (`AuthContext`), a small preference store with
`useSyncExternalStore`, and the server as the source of truth.

**Two apps, one kit.** `client/` = clinic staff; `admin/` = SaaS operator console. Both use `@clinic/ui`.

### Testing the frontend
| Tech | Role |
|---|---|
| **Vitest** | Jest-compatible runner built on Vite |
| **React Testing Library** | Test what the user sees/does, not implementation details |
| **jsdom** | Browser-like DOM in Node |
| **Playwright** (`e2e/`) | Real-browser end-to-end tests against the built images (the 23-step critical path, Arabic run) |

---

## 5. Infrastructure & delivery (`deploy/`)

| Tech | Role |
|---|---|
| **Docker / Docker Compose** | Local Postgres + Redis (`docker compose up -d`); production-like stack |
| **Caddy** | Reverse proxy with automatic HTTPS, security headers, SPA fallback, maintenance page |
| **MinIO** | S3-compatible storage for local/staging |
| **age + rclone + pg_dump** | Encrypted hourly backups shipped off-site |
| **GitHub Actions** (`.github/workflows/ci.yml`) | Lint, build, migration-safety check, `npm audit`, sharded tests, e2e |
| **Shell scripts** | `deploy.sh` (migrate first, then new image), `rollback.sh` |

Learn: containers vs VMs, multi-stage Dockerfiles, why migrations run **before** the new app version, expand/contract
migrations.

---

## 6. Process: spec-driven development

| Tool | Role |
|---|---|
| **GitHub Spec Kit** | `/speckit-specify → clarify → plan → tasks → analyze → implement` |
| `docs/mvp-specification-v1.md` | The authoritative product spec |
| `.specify/memory/constitution.md` | Non-negotiable principles (checked on every plan) |
| `specs/NNN-feature/` | Per-feature spec, plan, research, data model, contracts, tasks |
| **Conventional Commits** | `feat(028): …`, `fix: …`, `docs: …` |

Idea: write and review the *what* before the *how*; tests are required by the constitution.

---

## 7. Domain concepts the stack serves

- **Bilingual (Arabic/English)** with RTL layout and Arabic search folding (alef/ta-marbuta/diacritics).
- **Dental odontogram** (tooth charting), periodontal exams, treatment plans, billing with VAT, insurance.
- **Audit log** for every write (immutable), with a queue so writes never block requests.
- **Patient communication** (WhatsApp/SMS/e-mail), consent, segmentation, campaigns.
- **Reporting** with cached raw-SQL queries.

---

## 8. SaaS / multi-tenant track (features 027–033)

| Concept | Where |
|---|---|
| **Platform realm** — separate JWT secret, audience, cookie, allowed IPs, TOTP, step-up | `modules/platform-*` |
| **Tenant status** — active / suspended (read-only) / cancelled | `shared/tenant-status.ts` |
| **Row-level security** — `organization_id = current_setting('app.organization_id')`, set per transaction by a Prisma client extension; the app DB role cannot bypass it | feature 028, `config/db.ts` |
| **Entitlements** — which modules a plan/clinic may use | feature 028 |
| **Plans & limits**, **trials**, **feature flags** | feature 028 |
| **Support sessions** — time-boxed, read-only impersonation, audited in both logs | feature 028 |
| **Passkeys (WebAuthn)** for operators | feature 028 |

---

## 9. Suggested learning order

1. **TypeScript** + **Node/Express** basics → read `server/src/app.ts` and one module (`modules/room/`).
2. **SQL & PostgreSQL** (joins, indexes, transactions) → then **Prisma** (`schema.prisma`, one migration).
3. **REST design**, validation, error envelopes → `utils/response.ts`, a validator file.
4. **Auth**: passwords, JWT, refresh tokens, cookies → `modules/auth/`.
5. **Redis & queues** → `shared/cache.ts`, `modules/audit/audit.queue.ts`.
6. **React 19 + hooks**, **React Router**, **Tailwind 4** → `client/src/pages/`, `packages/ui`.
7. **i18n & RTL** → locale files, logical CSS utilities.
8. **Testing**: Jest + Supertest, then Vitest + RTL, then Playwright.
9. **Docker, Caddy, CI** → `deploy/`, `.github/workflows/ci.yml`.
10. **Multi-tenancy & RLS** → research R1 in `specs/028-platform-commerce-growth/research.md`.

## 10. Handy commands

```powershell
docker compose up -d                      # Postgres (host 5433) + Redis (6379)
cd server; npm run dev                    # API on :5000
cd server; npm test                       # Jest + Supertest (real DB)
cd client; npm run dev                    # SPA on :5173
cd admin;  npm run dev                    # operator console on :5174
cd server; npm run prisma:migrate -- --name <slug>   # new migration
cd e2e;    npx playwright test            # end-to-end
```
