# Tasks: Tenant Data Lifecycle and Domains (034)

**Input**: spec.md, plan.md, research.md, data-model.md, contracts/api.md in `specs/034-tenant-lifecycle-domains/`

## Phase 1: Setup

- [X] T001 MVP spec **v1.30** in `docs/mvp-specification-v1.md`: header; §25 part 4 *Tenant Data Lifecycle and
  Domains* (entities TenantExport, TenantDeletion, DataSubjectRequest, TenantDomain, RestoreDrill; rules L1–L20:
  export contents and exclusions, Owner-only download by single-use link, archive expiry, operator exports, deletion
  conditions (cancelled only, retention end `TENANT_RETENTION_DAYS`, both confirmations, copy before deletion), order
  and tombstone, reminders, resume, data-subject requests and the PDPL deadline, address names and history, tenant
  hosts and branding, hand-over, allowed origins, per-clinic mail links, custom domains and verification, certificates
  only for verified hosts, restore drills; endpoints); §5 status `deleted`, `deleted_at`, `slug_changed_at`, rule 17;
  §6 rule 26 hand-over; §17 rule 11; §19 tables and indexes; §20 rows; App. B `TENANT_RETENTION_DAYS`,
  `TENANT_SUBDOMAINS`, `APP_BASE_DOMAIN`, `TLS_ASK_TOKEN`; `phases.md` Phase 10 notes; `specs/README.md` row 034
- [X] T002 Migrations `server/prisma/migrations/20261021090000_organization_status_deleted` (enum value) and
  `20261021100000_tenant_lifecycle` (organizations `deleted_at`, `slug_changed_at`; tables `organization_slug_history`,
  `tenant_exports` (partial unique active export), `tenant_deletions` (partial unique active deletion),
  `data_subject_requests`, `data_subject_request_events` (organisation filled by trigger), `tenant_domains` (unique
  host), `restore_drills` (RLS-exempt); enums; RLS policies; permission data step `tenant_data:export|delete_confirm`
  (Owner), `data_requests:read|write` (Owner, Admin), `domains:read` (Owner, Admin) / `domains:write` (Owner); module
  `org.custom_domains` added to the Enterprise placeholder plan) + `schema.prisma`; `config/permissions.ts`,
  `config/modules.ts` (core.admin resources, tool module `org.custom_domains`), `config/platform-permissions.ts`
  (`tenants:export`, `tenants:delete`, `tenants:domains` *(amended 2026-11-06, DOC-02: built as `tenants:data_export`, `config/platform-permissions.ts:55`)*), `config/env.ts` (four variables, validated), rls test exempt
  list (`restore_drills`), tenant-status `READ_LIKE_WRITES`

## Phase 2: Foundational

- [X] T003 [P] `server/src/shared/tar.ts` — streaming ustar writer (long names via the prefix field, else PAX header),
  `addFile(path, size, stream)`, `addBuffer(path, buffer)`, `finish()`; + `tests/shared/tar.test.ts` (round-trip with
  a minimal reader, long names, padding)
- [X] T004 [P] `server/src/shared/storage.ts` `putFile(key, path, contentType)` and `size(key)` for local and S3
  drivers (+ memory driver in tests); `tests/storage/put-file.test.ts`
- [X] T005 `server/src/shared/tenant-tables.ts` — every Prisma model with `organization_id` classified as
  *export* (with excluded columns), *delete-order* (explicit children-first list) or *keep* (organisation, users
  anonymised, audit logs, platform records); `tests/architecture/tenant-tables.test.ts` fails on an unclassified model
  or an excluded secret column missing from the list
- [X] T006 Tenant status `deleted`: `shared/tenant-status.ts` (no sign-in, no writes, no jobs, missing org reads as
  deleted), `tenant-status.middleware.ts` (403 `organization_deleted` for everyone), `auth.service.ts` sign-in /
  refresh / forgot / reset refusals, every organisation fan-out skips `deleted` (incl. `provisionAllOrganizations`,
  usage, communication triggers, message and import queues), `subscription.state.ts syncClinic` never moves a deleted
  clinic, console status lists + labels (`admin/src/api/tenants.ts`, Overview, Tenants, Tenant) + client refusal code;
  `tests/tenant-status/deleted.test.ts`
- [X] T007 `server/src/shared/tenant-hosts.ts` (host → organisation by slug / former slug / active custom domain,
  cached 60 s, `isTenantHost`, `hostOf(organization)`), `shared/app-url.ts appUrlFor(organizationId)`;
  `middleware/security.middleware.ts` origin predicate used by CORS and `requireSameSiteRequest`; mail links (forgot
  password, console reset and set-password links, invitations) through `appUrlFor`; `tests/domains/hosts.test.ts`
- [X] T008 `server/src/modules/lifecycle/{lifecycle.queue.ts, lifecycle.run.ts, lifecycle.notices.ts}` — queue
  `tenant-lifecycle` (registered), daily scheduler `platform:lifecycle` 01:40, `runLifecycle(now)` steps (filled by the
  stories), Owner/Admin notices (bell + e-mail, claimed once, reader language); `src/cli/lifecycle-tick.ts` + scripts
  wrapper; `server.ts` start/close; `tests/lifecycle/run.test.ts`

## Phase 3: US1 — the Owner exports everything (P1)

- [X] T009 [US1] `modules/tenant-export` — request (Owner, one active, 3 per 24 h, *read-like*), builder (stream every
  *export* table as JSON + CSV page by page in `runAsOrganization`, files from key columns, manifest, bilingual README,
  `.tar.gz` via `tar.ts` to a temp file → `putFile`), queue job (2 attempts, progress), ready notice to Owners,
  `download-link` (single-use 5-minute token in Redis) and token download through `fileResponse`, list; audit entries
  (`export` request, download); `tests/tenant-export/{request,builder,download,isolation}.test.ts` (two clinics: zero
  foreign rows or files)
- [X] T010 [US1] Client `pages/ClinicData.tsx` (*Administration → Clinic data*, Owner): export card (status, progress,
  history, *Export everything*, *Download*), deletion card placeholder for US3; `api/lifecycle.ts`; nav entry; locales
  en/ar; `test/pages/ClinicData.test.tsx`

## Phase 4: US2 — the operator requests an export (P1)

- [X] T011 [US2] `modules/platform-lifecycle` — `GET /tenants/:id/data`, `POST /tenants/:id/exports` (step-up); routes
  fixture + platform audit registry; console `components/tenant/DataTab.tsx` (*Data* tab: exports without download,
  *Request export*), `api/lifecycle.ts`, locales; `tests/platform/lifecycle-exports.test.ts`, `admin/src/test/DataTab.test.tsx`

## Phase 5: US3 — deletion (P1)

- [X] T012 [US3] `modules/tenant-deletion` — schedule (cancelled only, ≥ retention end, step-up, reason), cancel
  (step-up; also on reactivation in `platform-tenant.service`), Owner confirm (slug + copy: a recorded download or
  *kept elsewhere*) / withdraw, reminders 30/7/1 days with a final-export link, runner (files first, then the
  delete-order tables in batches with `step` checkpoints, users anonymised and revoked, organisation tombstoned with
  status `deleted`, archives and domains removed, counts recorded, resume after failure), lifecycle step; audit in both
  logs; `tests/tenant-deletion/{schedule,confirm,runner,resume,isolation}.test.ts` (audit history intact, other clinic
  untouched, no sign-in afterwards)
- [X] T013 [US3] Console *Data* tab deletion card (schedule with the earliest date, cancel, history with counts);
  client *Clinic data* deletion card (confirm with the slug and the copy choice, withdraw); locales; tests

## Phase 6: US4 — data-subject requests (P2)

- [X] T014 [US4] `modules/data-request` — CRUD with events, due date, one extension, refused needs a reason, erasure
  wording, reminders 7 days before and overdue flags (lifecycle step), audit; `tests/data-requests/*.test.ts`
- [X] T015 [US4] Client `pages/DataRequests.tsx` (*Administration → Data requests*: list with filters and overdue
  badge, new request dialog with patient picker, detail with history, extend, decide); `api/data-requests.ts`; nav;
  locales; test

## Phase 7: US5 — the clinic's own address (P2)

- [X] T016 [US5] Address: `GET/PUT /organization/address` (format, reserved words, history, once per 24 h, cache
  refresh), public `GET /api/public/tenant-host` and `/tenant-logo/:slug`; hand-over `auth.handoff.ts` (login answers
  a hand-over on a wrong tenant origin, `POST /auth/handoff/redeem`, refresh `wrong_host`); `tests/domains/{address,
  public-host,handoff}.test.ts`
- [X] T017 [US5] Client `tenant/host.ts` (current host → branding read, redirect for former names, neutral page for
  unknown), sign-in page shows the clinic name/logo, hand-over redirect after sign-in, `pages/AuthHandoff.tsx`
  (`/auth/handoff`), `pages/AddressDomains.tsx` address card; locales; tests

## Phase 8: US6 — custom domains (P3)

- [X] T018 [US6] `modules/tenant-domain` — add (module `org.custom_domains`, unique host, token), verify (TXT through a
  resolver seam, test resolver in tests), remove, daily re-check (3 failures → disabled + notice), console disable
  (step-up); `src/internal.router.ts GET /internal/tls-ask` (200 only for active custom domains of sign-in-allowed
  clinics and current slugs of non-deleted clinics; optional `TLS_ASK_TOKEN`); `tests/domains/{custom,tls-ask}.test.ts`
- [X] T019 [US6] Client *Address and domains* domains card (records to create, verify, remove, not-in-plan notice);
  console *Data* tab domains (disable); `deploy/Caddyfile` (`on_demand_tls { ask … interval … burst … }`, tenant site
  for `*.{$APP_BASE_DOMAIN}` and on-demand hosts serving the clinic app, `/internal/*` 404 on public sites),
  `deploy/env.production.example`; `tests/architecture/caddy-tenant-hosts.test.ts`

## Phase 9: US7 — restore drills (P3)

- [X] T020 [US7] `restore_drills` routes (`GET` health:read, `POST` health:drill + step-up), console *Health* card
  (record, last successful drill, warning after 90 days); routes fixture; tests

## Phase 10: Polish

- [X] T021 Docs: `docs/operations/tenant-lifecycle.md` (export, deletion, data requests, addresses, custom domains,
  backups and the quarterly drill), CLAUDE.md 034 block, `docs/status-report.md` hand-off + feature log,
  `docs/todo-later.md` owner items (D10, D9, D12, legal review of the PDPL deadline), user-stories guide
- [X] T022 Gate: server per folder on the session's own test database, client / console / kit / site suites, lint,
  typecheck, builds, migration safety and drift
- [X] T023 Headless walk (export → download; console export; deletion end to end with the lifecycle CLI; data request;
  address change and hand-over on `<slug>.localhost`; custom domain + tls-ask; restore drill) recorded in quickstart.md
- [X] T024 Commit, `git merge --no-ff` into `master`, push both branches; memory note

## Dependencies

T001–T002 → T003–T008 → US1 (T009–T010) → US2 (T011) → US3 (T012–T013, needs T005, T006, T008) → US4 (T014–T015) →
US5 (T016–T017, needs T007) → US6 (T018–T019) → US7 (T020) → polish.
