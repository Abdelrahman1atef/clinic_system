# PRODUCT_VISION — From a dental clinic system to a healthcare platform

> **As of**: 2026-10-08 · **Status**: design input (2026-10-23: features 027–038 are built; MVP spec §25–§27 govern).

---

## 1. Vision

> **Tell us what you practice. We'll show you your clinic.**

A clinic should not bend to its software. The product meets each practice through its specialty — the chart, the
workflow and the language its clinicians already think in — on one secure, Arabic-first platform that grows with the
organisation from a single chair to a hospital.

**Today's proof point:** dentistry, built in depth (Shipped 001–023).
**Promise to everyone else:** *Don't see your specialty? Let's build it together* — and the platform records that
demand so the roadmap follows real doctors, not guesses.

## 2. Mission for the next 12 months

1. Run real dental clinics in production, safely, in Saudi Arabia (pilot → first paying tenants).
2. Turn the product into a self-service SaaS: sign-up, trial, plans, subscription billing, operator console.
3. Launch the specialty-first public site that converts dentists and measures demand from other specialties.
4. Choose the **second specialty** from measured demand, and build it on the same core.

## 3. Evolution path

```
Dental clinic ──► Multi-branch dental group ──► Multi-specialty clinic ──► Medical center ──► Hospital ──► Healthcare platform
   (today)            (needs G20)                 (2nd specialty module)     (departments,       (inpatient,      (labs, pharmacies,
                                                                              lab/imaging orders)  OR, nursing)     radiology centers
                                                                                                                    as tenants/partners)
```

| Stage | What must exist | Status |
|---|---|---|
| Dental clinic | Everything in 001–026, production hosting, backups | Shipped / Planned |
| Dental group | Branch switcher, per-user branch access, cross-branch reports | Switcher and per-user branch access **shipped (047, MVP v1.45 §6 rule 35)**; cross-branch reports not verified here (R10) |
| Multi-specialty clinic | Specialty registry, organisation specialties, module entitlements, a second specialty module | Proposed |
| Medical center | Departments, care teams, lab and imaging orders, internal pharmacy, referral workflows | Proposed (later) |
| Hospital | Admission, beds, OR, nursing, emergency — **explicitly out of scope** of the MVP spec §23 | Not planned yet |
| Platform | External labs, pharmacies, radiology centers, insurers (NPHIES) as integrated parties | Not planned yet |

**Design rule:** each stage must be reachable **without a rewrite**. Decisions taken now are checked against the
question *"does this still make sense for hundreds of multi-specialty organisations and eventually hospitals?"*
— but features for later stages are **not built early**.

## 4. Market

| Market | Priority | Why | Notes |
|---|---|---|---|
| Saudi Arabia — private dental clinics | **1** | Product built for it: SAR, 15 % VAT with citizen exemption, Iqama, Gulf phones, Arabic first | Regulatory work: PDPL, ZATCA, data residency (SECURITY §6) |
| Other GCC (UAE, Kuwait, Qatar, Bahrain, Oman) | 2 | Phone handling already supports them; similar buyer | VAT rules and e-invoicing differ per country — **Uncertain** |
| Egypt and Jordan | 3 (**Decision D24**) | Phone formats supported (EG, JO); Arabic-first fits; large dental market; competitors exist (e.g. Practeca) | Lower price point, different tax/e-invoicing (ETA) — **Uncertain** |

## 5. Personas

| Persona | Wants | What wins them |
|---|---|---|
| **Clinic owner** (often a dentist) | Revenue control, fewer no-shows, no chaos, data safety | Today board, WhatsApp reminders, insurance-aware billing, cash summary, audit log |
| **Dentist / specialist** | A chart that matches clinical reality; speed | Advanced chart, ICDAS, perio grid with staging, plans that track themselves |
| **Front-desk lead** | Few clicks, find anyone fast, take payment | Header search, 4-click payment, booking rules that prevent mistakes |
| **Accountant** | Clean numbering, receivables per insurer, VAT | Gap-free invoices, credit notes, ageing, cash summary |
| **Group / center manager** (later) | Branch comparison, central control | Multi-branch tier, reports (025), roles with scopes |
| **Specialist without a module yet** | To know if the product will serve them | Honest "not yet" + a way to shape the module |

## 6. Positioning and differentiators

**Category:** Arabic-first, specialty-first clinic management SaaS for the Gulf.

1. **Arabic first, truly bilingual** — data, search, digits, PDFs and messages; not a translated English product.
2. **Specialty depth** — dentistry today at a specialist level (ICDAS, 2018 perio staging, implants, prosthetics).
3. **Built around the front desk** — every flow is click-audited.
4. **Money that adds up** — VAT, citizen exemption, patient/insurer split, receivables.
5. **WhatsApp automation with consent.**
6. **Security and accountability** — roles with scopes, immutable audit log.
7. **Open data** — FHIR R4, CSV, Excel; the clinic owns its data.
8. **Demand-driven roadmap** — new specialties chosen by doctors' requests (Proposed).

**Not differentiators (do not lead with them):** price, AI, "all-in-one hospital system".

## 7. Specialty strategy

### 7.1 Core + specialty modules

```
                    ┌──────────────────── Specialty modules ────────────────────┐
                    │  dental.chart   dental.perio   (derm.*)   (ophth.*)   …     │
                    └───────────────▲───────────────────────────────────────────┘
                                    │ clinical-hooks, register*Source seams
┌───────────────────────────────────┴─────────────────────────────────────────────┐
│ Core: patients · scheduling · Today · encounters · findings catalogue · plans ·    │
│ documents · intake · follow-ups · billing · communication · RBAC · audit · export  │
└─────────────────────────────────────────────────────────────────────────────────┘
```

The core is specialty-agnostic (already true of encounters, findings, procedures). A specialty module adds its own
charts, measurements, catalogues, plan item kinds and report templates through the existing seams.

### 7.2 Specialty lifecycle (drives the public site and the console)

```
requested ──► planned ──► in_development ──► beta ──► available
     └────────────── declined (kept for analytics) ◄──┘
```

| Status | Public site shows | Visitor can |
|---|---|---|
| `available` | "Built for <specialty>" + demo | Start trial, book demo |
| `partial` (covered by a parent module) | "Covered by our dental module" + what is and is not included | Start trial, request the missing parts |
| `beta` | "Early access" | Apply to the beta programme |
| `planned` / `in_development` | "Coming — help shape it" | Join the design-partner list |
| `requested` / unknown | "We're not there yet — but we want to be" | Request the specialty |

### 7.3 Choosing the next specialty

Score candidates monthly from the console's demand view (console *Demand*, MVP §26):

| Factor | Weight (initial) |
|---|---|
| Qualified requests (verified e-mail/phone, clinic owners) in target markets | 35 % |
| Fit with the core (how much is reusable) | 25 % |
| Willingness to be a design partner (clinics committing to a beta) | 20 % |
| Market size and price point | 10 % |
| Regulatory/clinical risk (lower is better) | 10 % |

Likely early candidates by core fit (to be confirmed by demand): **dermatology** (photos, lesions, before/after),
**ophthalmology** (structured measurements), **pediatrics** (growth charts, vaccinations). This is a hypothesis, not a
commitment.

## 8. Business model

| Element | Proposal | Status |
|---|---|---|
| Revenue | Monthly/yearly subscription per organisation, tiered by branches, staff users, messages and storage | Proposed (D4) |
| Tiers (working names) | Starter · Clinic · Multi-branch · Enterprise — illustrative SAR 249 / 549 / 1,199 / custom | Proposed (D4) |
| Trial | 14 days, no card, Clinic-tier features | Built (028, 031): `TRIAL_DAYS` defaults to 14; which plan a trial gets is a console setting - D5 packaging still to confirm |
| Messaging | Included quota per tier; own WhatsApp number on paid tiers | Per-clinic WhatsApp numbers and a monthly message limit are built (027, 028); which tiers include them is undecided (D4, D6) |
| Sales motion | Self-service for single clinics; sales-assisted for groups and centers; design-partner deals for new specialties | Proposed |
| Add-ons (later) | Extra branches, message packs, storage, specialty modules, integrations | Proposed |
| Enterprise | Custom domain, dedicated onboarding, data-residency options, SLA, possibly dedicated database | Custom domains built (034, module `org.custom_domains`); the rest Proposed (D1, D9) |

**Pricing is not wired into business modules.** Plans live in the platform layer; modules only ask "is this feature
entitled?" (SAAS_ARCHITECTURE §6).

## 9. Product principles

1. **Fewer clicks beats more features.** Every flow keeps a click count (`docs/rules.md` §6a).
2. **Guide, never block.** Warnings, not walls (guided visit pattern).
3. **Nothing is lost.** Soft delete, autosave where typing, audit everything.
4. **Arabic is not a translation.** Copy is written in Arabic, not translated at the end.
5. **Honest product, honest marketing.** No claim without code; "not yet" is an invitation.
6. **The clinic owns its data.** Open export formats; export before deletion.
7. **Security is a feature the clinic can see** — roles, audit, sessions, support access the owner controls.

## 10. Success metrics

| Stage | Metric | Target (initial, to calibrate) |
|---|---|---|
| Acquisition | Visitor → specialty selected | ≥ 40 % |
| | Visitor → trial or demo request | ≥ 3 % |
| Activation | Sign-up → first appointment booked | ≥ 60 % within 24 h; median ≤ 15 min |
| Engagement | Weekly active staff / seats | ≥ 70 % |
| Value | No-show rate change after reminders on | −25 % vs clinic's baseline |
| | Visits completed without an invoice or no-charge reason | 0 |
| Revenue | Trial → paid | ≥ 20 % |
| | Logo churn / month | ≤ 2 % |
| Trust | Cross-tenant incidents | 0 |
| | Restore drill success | 100 %, quarterly |
| Discovery | Qualified requests per non-available specialty / month | tracked, no target |

## 11. Non-goals (now)

Hospital modules (beds, OR, nursing) · patient mobile app · AI diagnosis · marketplace of third-party apps ·
our own payment processing · on-premise installs · white-label resale.
