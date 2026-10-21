# Implementation Plan: Tenant Data Lifecycle and Domains

**Branch**: `034-tenant-lifecycle-domains` | **Date**: 2026-10-20 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/034-tenant-lifecycle-domains/spec.md`

## Summary

Give clinics their data and an exit, and give each clinic its own address: a whole-clinic export prepared in the
background and downloaded only by a signed-in Owner; a scheduled deletion of a cancelled clinic that needs both the
platform owner (step-up) and the Owner, never runs before the retention end, removes content and files in a proven
order and keeps a *deleted* tombstone (audit logs are immutable); a register of patients' data-subject requests with
the PDPL deadline; an editable address name with `<slug>.<domain>` sign-in pages, a one-time hand-over when someone
signs in on the wrong clinic's address, per-clinic e-mail links and allowed origins; verified custom domains with
certificates issued on demand only for verified hosts; recorded restore drills. MVP spec amendment **v1.30** (§25
part 4, §5, §6, §17, §19, §20, App. B).

## Technical Context

**Language/Version**: TypeScript 5 (Node 24 server; React 19 + Vite client and console)
**Primary Dependencies**: existing only — Express, Prisma, BullMQ, ioredis, Node `zlib` / `dns` / `stream`; no new package
(R1: in-house tar writer)
**Storage**: PostgreSQL (new tables under row-level security), Redis (hand-over codes, download tokens, notice claims),
object storage (`FileStorage` gains `putFile` for streamed archives)
**Testing**: Jest + Supertest on an own test database per session; Vitest + RTL (client, console); headless walk
**Target Platform**: API container behind Caddy; clinic app on the main host, `<slug>.<domain>` and custom domains
**Performance Goals**: export of a pilot-size clinic (≈ 3,000 patients, ≈ 2 GB files) < 30 min with bounded memory
(stream, page by 1,000 rows); deletion resumable in batches; tenant-host read cached 60 s
**Constraints**: RLS applies to export and deletion (application client in `runAsOrganization`; bypass only in queue
files and platform modules already allow-listed); audit logs never touched; tokens never in logs; operators never
download exports; every string EN/AR
**Scale/Scope**: 2 migrations, ~6 new server modules, 4 clinic pages/sections, console *Data* tab and *Restore drills*,
Caddy on-demand TLS

## Constitution Check

| Principle | Status |
|---|---|
| Spec-driven (spec, clarify, plan, tasks, analyze; MVP spec v1.30) | ✅ |
| Bilingual (all strings EN/AR, RTL logical utilities) | ✅ |
| Design system (kit components only, tokens) | ✅ |
| API envelope (`utils/response.ts`; the archive stream through `fileResponse`; `tls-ask` answers status only, documented exception) | ✅ |
| Layering (validators on writes; Prisma only in repositories; bypass only where allow-listed) | ✅ |
| Security (step-up for operator actions, Owner-only export, single-use tokens, host never grants access, certificates only for verified hosts) | ✅ |
| Audit (clinic audit + platform audit for every lifecycle and domain action; audit logs immutable and kept) | ✅ |
| Tenancy (RLS on every new clinic table; two-organisation tests for export, deletion, hosts) | ✅ |
| Tests first-class (server, client, console, architecture classification tests, walk) | ✅ |

## Project Structure

```text
server/prisma/migrations/20261021090000_organization_status_deleted/   enum value
server/prisma/migrations/20261021100000_tenant_lifecycle/              tables, RLS, permissions, module data step
server/src/shared/{storage.ts (putFile, removeMany), tar.ts, tenant-tables.ts (export / delete / keep classification),
                   app-url.ts (appUrlFor), tenant-hosts.ts (host → organisation, allowed origins cache)}
server/src/modules/tenant-export/{routes,controller,service,repository,validator,builder,queue}.ts
server/src/modules/tenant-deletion/{routes,controller,service,repository,validator,runner}.ts
server/src/modules/data-request/{routes,controller,service,repository,validator,constants}.ts
server/src/modules/tenant-domain/{routes,controller,service,repository,validator,dns}.ts   (+ organization address)
server/src/modules/lifecycle/{lifecycle.queue.ts, lifecycle.run.ts, lifecycle.notices.ts}
server/src/modules/platform-lifecycle/{routes,controller,service,validator}.ts             (console Data tab, drills)
server/src/modules/auth/{auth.handoff.ts, auth.service.ts, auth.controller.ts, auth.routes.ts}
server/src/middleware/security.middleware.ts (origin predicate), server/src/public.router.ts (tenant host, logo),
server/src/internal.router.ts (tls-ask), server/src/shared/tenant-status.ts (+ deleted), server/src/cli/lifecycle-tick.ts
client/src/pages/{ClinicData.tsx, DataRequests.tsx, AddressDomains.tsx, AuthHandoff.tsx}, client/src/api/{lifecycle,
  data-requests,domains}.ts, client/src/tenant/host.ts (+ sign-in branding, hand-over redirect), navigation entries
admin/src/components/tenant/DataTab.tsx, admin/src/components/health/RestoreDrills.tsx, admin/src/api/lifecycle.ts
deploy/Caddyfile (on_demand_tls ask + limits, wildcard-less tenant site), deploy/env.production.example
docs/operations/tenant-lifecycle.md (export, deletion, data requests, domains, backups and the quarterly drill)
```

## Phases

See [tasks.md](tasks.md): setup (migrations, permissions, classification, spec v1.30) → foundational (storage, tar,
tenant status `deleted`, host resolution, allowed origins, app URLs, lifecycle queue) → US1 Owner export → US2 console
export → US3 deletion → US4 data requests → US5 address and hand-over → US6 custom domains and TLS → US7 restore drills →
polish (docs, gate, walk, merge).

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| In-house tar writer | No archive library on the server; streaming needed for GB-size exports | A dependency adds supply-chain surface for ~120 lines of well-specified format |
| `tls-ask` answers without the envelope | Caddy reads only the HTTP status | Wrapping it would not be read by anyone |
