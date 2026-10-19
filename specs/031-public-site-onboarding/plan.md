# Implementation Plan: Public Site, Specialty Journey and Self-Service Onboarding

**Branch**: `031-public-site-onboarding` | **Date**: 2026-10-19 | **Spec**: [spec.md](spec.md)

**Input**: `specs/031-public-site-onboarding/spec.md` — MVP v1.26 §26 G14–G26, §6 rule 25, §5 onboarding fields, App. B.

## Summary

A new `landing/` workspace (Astro 7.3 + React islands, shared tokens and Cairo) publishes the Arabic-first bilingual
site with the specialty journey, request and demo forms, classic page, pricing, legal pages and first-party analytics,
built from a snapshot of new public reads. A new `/api/public` router (outside both realms) serves the reads, a
self-hosted proof-of-work challenge, the request/demo/event/unsubscribe writes, self-service sign-up with an e-mailed
24-hour link, and invitation acceptance. Sign-up verification provisions a trial clinic through the existing
`provisionTenant` and signs the Owner in (or asks for the second factor). The clinic app gains the sign-up, verify and
invitation pages, staff invitations on Users, and an onboarding checklist on the dashboard; the console funnel gains the
visitor steps.

## Technical Context

**Language/Version**: TypeScript 6, Node 24; Astro 7.3 (static), React 19

**Primary Dependencies**: existing (Express, Prisma, ioredis, bcrypt, react-i18next, @clinic/ui); new for `landing/`:
`astro@~7.3.0`, `@astrojs/react@~7.0.1`, `@astrojs/sitemap@~3.7`, `@tailwindcss/vite` (same as the apps); dev:
`lighthouse@~13.5` (gate only)

**Storage**: PostgreSQL — `pending_signups`, `site_events`, three `organizations` columns, `UserStatus.invited`; Redis —
challenge use markers, invitation tokens

**Testing**: Jest + Supertest (server), Vitest + RTL (client, admin, landing islands), node scripts (claims, snapshot),
Lighthouse CLI

**Target Platform**: static site behind Caddy on its own address; API on the app address

**Project Type**: web monorepo — `server/`, `client/`, `admin/`, `packages/ui`, **new `landing/`**

**Performance Goals**: Lighthouse mobile ≥ 90 (performance, accessibility, SEO); initial JS ≤ 90 KB gzip; LCP < 2.5 s;
challenge solve ≈ 1 s on a mid-range phone

**Constraints**: no third-party scripts, cookies or form services (PDPL D22); CSP without unsafe-inline scripts on the
app; claims guardrail; every string en + ar; tokens only

**Scale/Scope**: ~20 site pages × 2 languages; 11 public endpoints; 3 clinic endpoints; 3 clinic pages + 2 dialogs

## Constitution Check

| Principle | Check | Status |
|---|---|---|
| I. Spec first | MVP v1.26 committed (`8faeb93`) before this plan | ✅ |
| II. Roadmap | phases.md Phase 8 (Public API, Public site) and Phase 9 (Self-service sign-up, Onboarding checklist, Staff invitations) | ✅ |
| III. Bilingual | site dictionaries with a parity test; clinic/admin keys en + ar; e-mails in the chosen language | ✅ |
| IV. Design system | the site consumes `@clinic/ui` styles and tokens (the token check runs on `landing/` too); app pages use the kit | ✅ |
| V. One envelope | `/api/public` answers through `utils/response.ts` | ✅ |
| VI. Layered backend | public router → validator → controller → service → repository; leads/provisioning reused through their services | ✅ |
| VII. Secure by default | bot check, address + contact limits, no echo, no tokens on public routes, CORS allow-list without credentials, hashed tokens, bcrypt at sign-up, invitations single-use; sign-in refuses `invited`; the new Owner still sets up the second factor | ✅ |
| VIII. Multi-tenant | pending sign-ups and site events are platform-level (no clinic data); provisioning runs each clinic's writes under its organisation (028) | ✅ |
| IX. Tests | contract tests per public route, provisioning-from-sign-up test, invitation flow, onboarding items, island and parity tests, claims check, Lighthouse | ✅ |

**Complexity Tracking**: one new framework (Astro) — mandated by constitution 1.3.0 and LANDING §15; no other entries.

## Project Structure

```text
landing/                                   # NEW workspace (root package.json workspaces += "landing")
├── astro.config.mjs, package.json, tsconfig.json, vitest.config.ts
├── scripts/{snapshot.mjs, check-claims.mjs}
├── public/{favicon.svg, robots.txt, og/*}
├── src/
│   ├── data/{snapshot.fallback.json, snapshot.json (generated, git-ignored), site.ts}
│   ├── i18n/{en.ts, ar.ts, index.ts}
│   ├── layouts/Base.astro
│   ├── components/{Header,Footer,Hero,ValueProps,Features,SpecialtiesGrid,Security,Pricing,Faq,FinalCta,PendingReview,SpecialtyPage}.astro
│   ├── islands/{Journey.tsx, BodyExplorer.tsx, SpecialtyList.tsx, StatusScreen.tsx, Tour.tsx, RequestForm.tsx, DemoForm.tsx, Unsubscribe.tsx, api.ts, track.ts}
│   ├── pages/{index,specialties/index,specialties/request,demo,pricing,security,unsubscribe,404}.astro, legal/[page].astro, dentistry/[...sub].astro
│   └── pages/en/… (same set)
└── test/…

packages/ui/src/pow.ts                     # NEW — proof-of-work solver (Web Crypto), shared by landing and client

server/
├── prisma/schema.prisma + migrations/{20261019110000_user_status_invited, 20261019120000_public_site_onboarding}
├── src/public.router.ts                   # NEW — /api/public, own CORS + JSON parser + limits
├── src/shared/pow.ts                      # NEW — issue / verify challenges
├── src/shared/countries.ts                # + currency and timezone per supported country
├── src/modules/public/{public.routes,controller,validator,service}.ts          # reads, requests, demo, events, unsubscribe
├── src/modules/signup/{signup.controller,validator,service,repository}.ts
├── src/modules/site-event/{site-event.service,repository}.ts
├── src/modules/onboarding/{onboarding.routes,controller,service,repository}.ts
├── src/modules/user/{user.invitation.ts, user.routes/controller/validator/service}   # invitations
├── src/modules/auth/auth.service.ts       # signInAfterPasswordSet extracted; invited refused at sign-in
├── src/modules/platform-tenant/platform-tenant.service.ts   # provisionTenant(actor | null, { ownerPasswordHash, source })
├── src/modules/lead/lead.service.ts       # unsubscribe token + link in requester e-mails; public submit helper
├── src/modules/appointment/appointment.service.ts           # first appointment mark
├── src/modules/platform-*/funnel           # visitor steps
└── tests/{public,signup,invitations,onboarding}/*.test.ts

client/src/
├── api/{client.ts (publicApi), public.ts, onboarding.ts, users.ts (invite)}
├── pages/{Signup,SignupVerify,AcceptInvitation}.tsx
├── components/dashboard/OnboardingChecklist.tsx
├── components/users/InviteUserDialog.tsx; pages/AdminUsers.tsx (Invite, Invited badge, Send again)
└── test/…

admin/src/pages/Funnel.tsx                 # visitor steps
deploy/{Caddyfile (public site), web.Dockerfile (landing build), env.production.example}
docs/operations/public-site.md             # NEW runbook (rebuild after registry changes, env, deploy)
```

**Structure Decision**: existing monorepo; `landing/` joins the root workspaces like `client/` and `admin/`.

## Complexity Tracking

| Addition | Why needed | Simpler alternative rejected because |
|---|---|---|
| Astro in `landing/` | Static, indexable bilingual pages with small interactive islands (LANDING §12 JS ≤ 90 KB) | A Vite SPA renders client-side (SEO, LCP); constitution 1.3.0 already chose Astro |
