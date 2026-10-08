# PROJECT_CONTEXT — Clinic Management System → Healthcare SaaS

> **Read this file first.** It explains what the project is, which document answers which question, which source wins
> when two disagree, and how the four input documents were reconciled into this set.
>
> **As of**: 2026-10-08 · **Base commit**: `39b154a` (`master`) · **MVP spec**: v1.18 · **Constitution**: 1.1.0
> **Status**: Draft for owner review. Nothing here changes code; every *Proposed* item needs the owner's approval and,
> for implementation, an MVP-spec amendment (see [ROADMAP_AND_IMPLEMENTATION.md](ROADMAP_AND_IMPLEMENTATION.md) §3).

---

## 1. The project in one paragraph

A bilingual (Arabic-first / English) clinic management system for **dental clinics in Saudi Arabia and the Gulf**,
built as a React SPA (`client/`) over an Express + Prisma + PostgreSQL + Redis API (`server/`). Features 001–023 are
shipped: patients and the patient hub, scheduling and the Today board, guided visits and intake, a two-style dental
chart, full periodontal charting, treatment plans, documents and imaging, FHIR/CSV exchange, insurance-aware billing
with VAT, a WhatsApp/SMS/e-mail communication center, RBAC with scopes, and an immutable audit log. The code is already
organisation-scoped (`organization_id`), but it is **not yet a SaaS**: there is no platform operator realm, no tenant
lifecycle, no plans or billing of clinics, no self-sign-up, and some isolation and numbering gaps. The goal is to evolve
it — without rewriting it — into a **secure multi-tenant healthcare SaaS** that starts with dentistry and grows into
multi-specialty clinics, medical centers and eventually hospitals.

## 2. Document map

| File | Answers | Primary audience |
|---|---|---|
| `Project_overview.txt` | The exhaustive product overview: every shipped capability, roles matrix, architecture, data model, gaps G1–G21, decisions D1–D16, code-review findings. **Detail lives there.** | Everyone |
| **PROJECT_CONTEXT.md** (this file) | What the project is, how the docs fit together, precedence rules, reconciliation of the inputs. | Everyone, AI agents first |
| [CURRENT_STATE.md](CURRENT_STATE.md) | What exists in code today, what is broken or risky, what is pending. | Engineers, AI agents |
| [PRODUCT_VISION.md](PRODUCT_VISION.md) | Where the product is going, for whom, why it wins, how specialties are added, the business model. | Owner, product, marketing |
| [SAAS_ARCHITECTURE.md](SAAS_ARCHITECTURE.md) | Target architecture: three layers, identity, tenancy, modules and specialties, storage, messaging, integrations, deployment. | Engineers, AI agents |
| [SUPER_ADMIN_SPEC.md](SUPER_ADMIN_SPEC.md) | The platform operator console: roles, screens, data model, API, security, phases. | Engineers, owner |
| [LANDING_PAGE_SPEC.md](LANDING_PAGE_SPEC.md) | The public site: the interactive "Hi, Doc" specialty journey, content, copy (EN/AR), demand capture, SEO, sign-up and onboarding. | Product, design, engineers |
| [SECURITY_AND_COMPLIANCE.md](SECURITY_AND_COMPLIANCE.md) | Threat model, required controls, known vulnerabilities, regulatory landscape and what must not be claimed. | Engineers, owner, legal |
| [ROADMAP_AND_IMPLEMENTATION.md](ROADMAP_AND_IMPLEMENTATION.md) | Sequence of features 024–032+, exit criteria, prerequisite refactors, Spec Kit preparation, ready prompts, **the single decision register**, risks. | Owner, engineers |
| [AI_BUILD_RULES.md](AI_BUILD_RULES.md) | How an AI agent must work in this repository: process, guardrails, patterns, tests, output format. | AI agents, reviewers |

The decision IDs (**D1–D26**), gap IDs (**G1–G21**) and refactor IDs (**R1–R16**) are shared by every file. The full
decision register is in [ROADMAP_AND_IMPLEMENTATION.md §6](ROADMAP_AND_IMPLEMENTATION.md#6-decision-register).

## 3. Status labels (used in every document)

| Label | Meaning |
|---|---|
| **Shipped** | Implemented, tested, merged into `master` (feature number given). |
| **Planned** | In the backlog with a ready prompt in `specs/README.md` (024, 025, 026). |
| **Proposed** | Suggested by these documents; nothing exists in code or in the MVP spec. |
| **Uncertain** | Not verified in code, or depends on outside facts (law, prices, provider terms). Verify before relying on it. |
| **Decision Dn** | A choice the owner must make (register in ROADMAP §6). |

## 4. Source-of-truth precedence

When two sources disagree, the higher one wins **for the question it governs**:

| Question | Precedence (highest first) |
|---|---|
| *What does the system do today?* | 1. The code and its tests on `master` → 2. `docs/mvp-specification-v1.md` → 3. `Project_overview.txt` / CURRENT_STATE.md → 4. anything else |
| *What must the system do (contract)?* | 1. `.specify/memory/constitution.md` → 2. MVP spec (current version) → 3. `specs/NNN-*/spec.md` of the feature → 4. these documents |
| *What should we build next and how?* | 1. Owner decisions recorded in ROADMAP §6 → 2. these documents → 3. the idea notes (landing idea, SaaS plan) |
| *How must an AI agent work?* | 1. Constitution → 2. `docs/rules.md` → 3. AI_BUILD_RULES.md → 4. the master prompt |

Two consequences:

- These documents **do not authorise implementation on their own.** The constitution requires every `/speckit-specify`
  prompt to cite the MVP spec and `phases.md`; SaaS work therefore starts with the spec amendment v1.19 and a new
  Phase 7 in `phases.md` (ROADMAP §3).
- If code and these documents disagree about the present, **the code is right** and CURRENT_STATE.md must be fixed.

## 5. How the four inputs were reconciled

The set was produced from four inputs: the product overview (`Project_overview.txt`), the interactive landing-page
idea ("Hi, Doc"), the SaaS architecture plan (three layers, hybrid domains, modules), and the master prompt. Where they
conflicted, this is what the documents say and why.

| Topic | Overview said | Idea notes said | These documents say | Why |
|---|---|---|---|---|
| Landing page shape | Classic sections: hero → features → pricing → FAQ | An interactive, specialty-first journey ("Hi, Doc" → anatomy → specialty → demo / request) | **Both**: the journey is the top of the page and the conversion path; classic sections follow for visitors who scroll or skip. Every specialty also gets a static, indexable page. | The journey is the differentiator; the static sections and pages carry SEO, accessibility and impatient visitors. |
| Which specialties are "available" | Dental only; others "architecturally prepared" | Example showed *Orthodontics* as "available" with a full orthodontic module | Only **Dentistry** is available. Dental sub-specialties are shown honestly as *covered by the dental module*, *partly covered*, or *on request*. Orthodontics is **partly covered** (chart markers only — no cephalometrics, aligner tracking or ortho-specific plan). | The overview's claims guardrail (no claim the product cannot back). See LANDING §6.3. |
| Positioning | "The dental clinic system that speaks Arabic first" | "Healthcare Management Platform", "Built around your specialty" | Brand promise: **"Built around your specialty"** with the proof point **dentistry today**; "Don't see yours? Let's build it together." | Keeps the multi-specialty story without over-claiming. |
| Domains | D9: single `app.<domain>` first, subdomains later | Hybrid: central login + per-clinic subdomains from the start | **Central login at `app.` is the only authentication entry.** Tenant subdomains are a *routing and branding* layer added later (030), never an authentication mechanism. | Subdomains add DNS/TLS/CORS/cookie work with no security gain for v1. |
| One person in several clinics | D11: keep `users.email` globally unique for v1 | Identity → memberships → organisation chooser | v1 keeps global uniqueness; the target model is **identity + memberships** (Proposed feature 031) and new code must not make that migration harder. | Real need (doctors work in several clinics) but a deep auth change; schedule it, don't block on it. |
| Tenant modules | Plan entitlements + feature flags | Per-tenant module switches (Dental ✓, Pharmacy ✗ …) | **Module registry**: entitlement = plan features ∩ tenant overrides ∩ organisation specialties; enforced server-side and reflected in the existing permission-aware UI. | Same mechanism, one name. SAAS_ARCHITECTURE §6. |
| Database per tenant | D1: shared schema, fix gaps, RLS later | Shared DB first; dedicated DB/infrastructure tiers later | Shared schema now; **dedicated database for Enterprise is a later option**, not designed in now beyond keeping all access behind repositories. | Prisma with many databases is real operational cost; no customer needs it yet. |
| Frontend stack | Keep React + Vite; landing as a separate static workspace (Astro or multi-page Vite) | React / Next.js | **Keep the existing stack.** The landing is a separate static-first workspace with interactive islands; **no Next.js** without a constitution-level justification. | Constitution "Technology Constraints"; static HTML is enough for SEO. |
| Pricing names | Starter / Clinic / Multi-branch / Enterprise (SAR, illustrative) | Starter / Professional / Business / Enterprise | Overview names kept as the working set; final names and prices are **Decision D4**. | Placeholders only until market research. |
| Organisation types | Organisation = one clinic business | Organisation can be clinic, medical center, hospital, lab, pharmacy, group | Add `organizations.type` and organisation specialties now (cheap); **departments** and non-clinic organisation types (lab, pharmacy) are later. | Avoids a rename later without building hospital features now. |
| Specialty demand | Not covered | Specialty requests → leads → demand analytics → product pipeline | Adopted: **specialty registry, specialty requests, leads, funnel analytics** in the platform console. | Turns the landing page into market validation. |
| Visual direction | Share the app's calm design tokens and Cairo font | Dark, premium medical-technology look | The landing may use a dark hero scene but shares tokens, type and components with the app (**Decision D23**). | One brand; the app itself stays light and calm. |

## 6. Non-negotiables (summary)

1. **Never rewrite what works.** Extend modules through the existing seams (`clinical-hooks.ts`, `register*Source`).
2. **Tenant isolation is server-side.** No `organization_id` or `branch_id` from a client is trusted without an
   ownership check; foreign ids answer **404**.
3. **Platform ≠ tenant.** Platform administrators are a separate realm and see no patient data by default.
4. **No claim without code.** Marketing copy, sales and docs never promise ZATCA, NPHIES, HIPAA, unbuilt specialties,
   mobile apps, Hijri calendar or a hosting country before they exist and are verified.
5. **Every string in English and Arabic**, RTL-correct, with parity tests.
6. **Analyse, design, get approval, then implement** for anything architectural, security-sensitive or touching data.

## 7. Key numbers (2026-10-08)

| Item | Value |
|---|---|
| Shipped features | 001–023 (+ bug fixes) |
| Tests | Server 187 suites / 3,670 · Client 211 files / 2,057 |
| Schema | 51 models · 76 enums · 28 migrations |
| RBAC | 57 permission pairs · 24 resources · 6 system roles + custom roles · 4 scopes |
| Code | 40 server modules · 38 client pages |
| Deployment | Local development only — no Dockerfile, CI or production environment |
| Next in backlog | 024 segmentation-consent → 025 reporting-dashboard → 026 pilot-readiness |

## 8. Glossary pointer

The full glossary is `Project_overview.txt` §10.1. Terms introduced by these documents:

| Term | Meaning |
|---|---|
| **Platform** | The SaaS operator's side: console, plans, subscriptions, public site. |
| **Tenant** | An organisation using the product (synonym of *organisation* in the code). |
| **Specialty** | A medical discipline in the registry (e.g. Dentistry, Periodontics, Dermatology) with a lifecycle status. |
| **Module** | A unit of product capability with a key (e.g. `dental.perio`) that plans, overrides and specialties enable. |
| **Entitlement** | What a tenant may use = plan features ∩ overrides ∩ specialties, intersected with role grants. |
| **Specialty request** | A visitor's request for a specialty the product does not serve yet; feeds demand analytics. |
| **Lead** | A prospect record (demo request, specialty request, trial without conversion) in the console. |
| **Membership** | (Proposed, 031) A link between one identity and one organisation, carrying roles. |
