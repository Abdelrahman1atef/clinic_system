# LANDING_PAGE_SPEC — Public site, specialty journey, sign-up and onboarding

> **As of**: 2026-10-23 · **Status**: **built** — the public site and self-service sign-up (031), the landing experience
> (033) and the layered body figure (036) are merged; MVP spec §26 (G1–G34) governs where this file differs. Written
> 2026-10-08 as a proposal (then "feature 028, two increments" in the old numbering). Merges `Project_overview.txt` §8 (content plan, copy, SEO, guardrails, sign-up) with the interactive "Hi, Doc"
> specialty journey. The brand name is a placeholder until **D12**.

---

> **Delivery status (2026-10-20, feature 033, MVP v1.28 §26 G27–G32)**: S0–S2 as specified on a dark stage; S3 as a
> layered 2.5D SVG explorer (label cards, body → head → mouth zoom, *Whole person*, Escape / *Zoom out*, renderer seam
> for a later three.js scene); S4/S5a as the workspace scene (dental arch for the Dentistry family, a generic scene
> otherwise) whose cards are the specialty's included coverage lines; S5b lists what is not included yet after the scene;
> S5c unchanged copy on the stage; S7 on real screenshots of the fictional demo clinic with the drawn screen as fallback;
> the registry is read live with the build snapshot as fallback; analytics events of §8 extended (G30). Budgets of §12
> are enforced at build time. Open: the three.js renderer (owner decision), the five-tester timing.

## 1. Goal, audience, conversions

**Concept:** *Meet your clinic before you create it.* The site does not list what the system is; it lets a doctor
discover how the system fits **their** specialty — and when it doesn't yet, turns that into a request we can act on.

| | |
|---|---|
| Primary audience | Owners and dentists of private dental clinics in Saudi Arabia (then GCC; D24) |
| Secondary audience | Doctors of other specialties (demand capture), group/center managers (sales) |
| Primary conversion | **Start free trial** → sign-up (increment B; until then **Book a demo**) |
| Secondary conversions | **Book a demo** · **Request my specialty** · **Join the design-partner programme** |
| Measured outcome | Funnel in §8; specialty demand in the console (console *Demand*, MVP §26) |

## 2. Experience architecture

The page has two layers that share one URL:

```
┌──────────── THE JOURNEY (first screen, full height) ────────────┐
│ 1 Emotion      "Hi, Doc."                                        │
│ 2 Discovery    What do you practice?  [Explore the body] / list  │
│ 3 Personalise  Specialty selected → "This is your clinic"        │
│ 4 Proof        Guided product tour for that specialty            │
│ 5 Convert      Trial · Demo · or Request my specialty            │
└──────────────────────────────────────────────────────────────────┘
        ↓ scroll at any time (the journey never traps the visitor)
┌──────────── THE CLASSIC PAGE ───────────────────────────────────┐
│ Value props · Feature blocks · Security · Integrations/exports  │
│ Pricing · Testimonials · FAQ · Final CTA · Footer               │
└──────────────────────────────────────────────────────────────────┘
```

Rules:

1. **Skippable.** A visible *Skip intro* and normal scrolling are always available; returning visitors start at step 2.
2. **Two ways to choose.** *Explore the body* (primary, visual) and *Browse all specialties* (list, fast, accessible).
3. **Honest statuses.** Every specialty card shows its real status from the registry (§6.2).
4. **State in the URL.** Selecting a specialty updates the URL (`/?s=periodontics` → shareable, back button works).
5. **Static twins.** Every specialty with status `available`, `partial` or `beta` also has a pre-rendered page
   (`/dentistry/`, `/dentistry/periodontics/`, `/en/dentistry/…`) for SEO and sharing; the journey links to them.

## 3. Sitemap and URLs

| Path (Arabic at root, English under `/en/`) | Content |
|---|---|
| `/` · `/en/` | Journey + classic page |
| `/specialties/` | Full specialty list (also the no-JS fallback of the explorer) |
| `/dentistry/` and `/dentistry/<sub>/` | Static specialty pages (available / partial / beta) |
| `/specialties/request/` | Specialty request form (deep-linkable, pre-filled by `?s=`) |
| `/pricing/` | Pricing (also a section of `/`) |
| `/demo/` | Demo request |
| `/security/` | Security overview |
| `/legal/privacy/`, `/legal/terms/`, `/legal/dpa/`, `/legal/cookies/`, `/legal/subprocessors/` | Legal pages |
| `app.<domain>/signup` | Sign-up (increment B) — lives in the app origin |

## 4. Visual and motion direction (D23)

| Aspect | Direction |
|---|---|
| Mood | *Premium medical technology* — calm, precise, clinical; not sci-fi, not gaming |
| Journey scene | Dark stage (`#07090C` family) with soft gradients and a luminous, semi-transparent anatomical figure; glass-like cards |
| Classic page | Light, using the app's tokens — so the product screenshots look native |
| Type | Cairo (self-hosted, same files as the app — fix R9 first); Arabic sizes ≥ English sizes by one step |
| Tokens | Import `client/src/styles/tokens.css` (`@theme`) or a shared package; the dark stage adds scene-only tokens |
| Motion | 200–600 ms eases; one moving thing at a time; no parallax on text; everything disabled under `prefers-reduced-motion` (static figure, instant transitions) |
| Imagery | Real screenshots from a demo tenant with fictional patients, both languages, desktop and phone |
| Anatomy art | Original or properly licensed artwork/model (**Uncertain** — licence check); not a stock "hologram man" |

## 5. Screen-by-screen specification

Each screen lists: goal · copy (EN / AR) · motion · interaction · data · analytics event · edge cases.

### S0 — First paint
- **Goal:** fast, meaningful first frame.
- **Content:** header (logo, Specialties, Pricing, FAQ, language switch, *Sign in* → `app.`, *Book a demo*) and the
  S1 text already in the HTML (LCP element is text, not the 3D scene).
- **Data:** none. Specialty data is inlined at build time (§9.1) so the explorer works without a network call.
- **Event:** `landing_view` {lang, device, utm, referrer domain}.
- **Edge:** no JS → S1 text + links to `/specialties/` and the classic page; nothing is broken.

### S1 — Welcome (Emotion)
| Beat (time) | EN | AR | Motion |
|---|---|---|---|
| 0.0–1.8 s | **Hi, Doc.** | **أهلًا دكتور.** | fade + 8 px rise |
| 1.8–3.6 s | Let's dive into your practice. | لنتعرّف على عيادتك. | fade in, previous line dims |
| 3.6–5.5 s | One system. Built around the way you practice. | نظام واحد، مبني حول طريقة ممارستك. | fade in |
| 5.5 s → | CTA **Explore my specialty →** · link *Skip intro* | **استكشف تخصصي ←** · *تخطَّ المقدمة* | CTA rises; figure starts to appear behind |

- **Interaction:** any click/scroll/key completes the sequence instantly. Returning visitors (session flag) skip S1.
- **Event:** `journey_started` on CTA; `journey_skipped` on skip.
- **Note:** «أهلًا دكتور» is masculine in form; test a neutral variant («أهلًا بك») in an A/B (D-level copy decision).

### S2 — Choose how to explore (Discovery)
- **Copy:** **What do you practice?** / **ما تخصصك؟** — buttons **Explore the body** / **استكشف جسم الإنسان** (primary)
  and **Browse all specialties** / **تصفّح كل التخصصات** (secondary).
- **Event:** `explore_mode_selected` {mode: body | list}.

### S3 — Anatomy explorer
- **Scene:** front-facing figure; regions highlight on hover/focus with a label card: *Mouth & teeth — Dentistry ·
  available*.
- **Interaction:** pointer, touch (tap = focus, second tap = select), keyboard (Tab through regions in a logical
  head-to-toe order, Enter selects). A persistent *Whole person* chip covers specialties that aren't an organ
  (family medicine, pediatrics, internal medicine, psychiatry, radiology, laboratory).
- **Select region:** camera/zoom moves to the region (≤ 600 ms); a panel lists that region's specialties with status
  chips. Mouth & teeth zooms to a **dental arch** (S4).
- **Event:** `body_region_selected` {region}. (Hover is not tracked.)
- **Edge:** low-end device or reduced motion → 2D figure with the same regions; WebGL failure → list mode silently.

Region → specialty map (initial, editable in the console):

| Region | Specialties shown |
|---|---|
| Mouth & teeth | **Dentistry** and its sub-specialties (§6.3) |
| Eyes | Ophthalmology |
| Ears, nose, throat | ENT |
| Head & brain | Neurology, Neurosurgery |
| Skin (overlay toggle) | Dermatology, Aesthetic medicine |
| Heart | Cardiology |
| Lungs | Pulmonology |
| Abdomen | Gastroenterology, General surgery |
| Kidneys & urinary tract | Nephrology, Urology |
| Pelvis | Obstetrics & gynecology |
| Bones & joints | Orthopedics, Rheumatology, Physiotherapy |
| Whole person (chip) | Family medicine, Internal medicine, Pediatrics, Psychiatry, Nutrition, Radiology, Laboratory |

### S4 — Specialty and sub-specialty choice
- **Dentistry:** the arch appears with sub-specialty cards around it; each card shows status and one line of
  coverage. Selecting *Dentistry (general)* or any sub-specialty goes to S5a/S5b/S5c by status.
- **Other specialties:** one card per specialty with its status → S5c in v1 (all non-dental are `requested` until
  the owner changes them).
- **Event:** `specialty_selected` {specialty, status, via: body | list}.

### S5a — Available: "This is your clinic" (Personalise)
- **Copy:** **Built for dentists.** / **مصمَّم لأطباء الأسنان.** — *This is your clinic.* / *هذه عيادتك.*
- **Motion:** the arch shrinks to the centre; workspace cards assemble around it one by one (Today board, Patient hub,
  Dental chart, Periodontal chart, Treatment plans, WhatsApp reminders, Invoices & insurance) — "the interface builds
  itself". Total ≤ 2.5 s, skippable.
- **CTAs:** **Take the 2-minute tour** / **جولة في دقيقتين** (primary) · *Start free trial* · *Book a demo*.
- **Event:** `workspace_preview_viewed` {specialty}.

### S5b — Partly covered (honest version of "available")
- **Copy:** **Covered by our dental module.** / **يغطيه نظام الأسنان لدينا.** Two columns: **Included today** /
  **متوفر اليوم** and **Not yet** / **لم يتوفر بعد** (from `specialties.coverage`).
- **CTAs:** *Take the tour* · *Start free trial* · **Tell us what's missing** / **أخبرنا بما ينقصك** (opens S6 with
  the sub-specialty pre-filled; counts as a specialty request).
- **Event:** `workspace_preview_viewed` {specialty, status: partial}.

### S5c — Not available yet (Demand)
| Beat | EN | AR |
|---|---|---|
| 1 | **We're not there yet.** | **لم نصل إلى تخصصك بعد.** |
| 2 | But we want to be. | لكننا نريد ذلك. |
| 3 | Your specialty could be the next one we build — with doctors like you. | قد يكون تخصصك هو التالي الذي نبنيه — مع أطباء مثلك. |
| Social proof (D21) | *{n} doctors have asked for {specialty}.* — shown only when `n ≥ 10` and real | *طلب {n} طبيبًا تخصص {specialty}.* |
| CTA | **Request my specialty** · *Join as a design partner* · *See what we already do* (→ dental) | **اطلب تخصصي** · *انضم كشريك تصميم* · *شاهد ما نقدّمه حاليًا* |

- **Motion:** the figure dims except the selected region, which keeps a soft pulse; no "error" styling.
- **Event:** `specialty_request_opened` {specialty}.
- **Edge:** *My specialty isn't listed* → free-text specialty in S6.

### S6 — Specialty request form (demand capture)
Fields (minimal; progressive):

| Field | Required | Notes |
|---|---|---|
| Specialty | ✓ | Pre-filled; editable; free text allowed |
| Full name | ✓ | |
| Role | ✓ | Clinic owner / Doctor / Manager / Other |
| Clinic or organisation name | — | |
| Country, city | ✓ / — | Country preselected from language + IP country (not stored as IP) |
| Mobile (WhatsApp) or e-mail | one of them ✓ | Phone normalised with `shared/phone.ts` rules |
| What would you need most? | — | 280 chars, optional |
| I'd like to be a design partner | — | checkbox |
| Contact consent | ✓ | "You may contact me about this request." — versioned text |
| Marketing consent | — | separate, unticked |
| CAPTCHA | invisible / managed | |

- **Submit:** `POST /api/public/specialty-requests` → creates or merges a **lead** and a **specialty request**
  (MVP §26). Duplicate (same contact + specialty within 30 days) → friendly "already on the list".
- **Thank-you copy:** **Thanks — you're on the list.** / **شكرًا — أُضيف طلبك.** + *We'll tell you when {specialty}
  enters beta.* + *Meanwhile, see how dentists use it →*.
- **Events:** `specialty_request_submitted` {specialty, design_partner: bool}. No personal data in analytics.
- **Edges:** rate limit hit → "Please try again in a few minutes"; validation errors inline, bilingual; offline →
  retain values.

### S7 — Guided product tour (Proof) (D19)
- **v1 format:** 5–7 steps per specialty over real screenshots, each with a hotspot and one sentence; keyboard and
  swipe navigation; progress dots; ends on the conversion card. Built as a static island; images responsive (AVIF/WebP).
- **Dental tour steps:** Today board → Patient hub (alerts, balance) → Guided visit with intake → Advanced chart
  (conditions, planned layer) → Perio grid and staging → Treatment plan acceptance → Invoice with insurer split and
  WhatsApp reminder.
- **Events:** `demo_started`, `demo_step_viewed` {step}, `demo_completed`.
- **Later (v2):** interactive sandbox tenant (separate organisation, fictional data, nightly reset, messaging on the
  `log` driver, no uploads, rate-limited, read-mostly).

### S8 — Conversion card
- **Copy:** **Ready to run your clinic in one place?** / **جاهز لإدارة عيادتك من مكان واحد؟**
- **CTAs:** **Start your free trial** / **ابدأ التجربة المجانية** (increment B) · **Book a demo** / **احجز عرضًا
  توضيحيًا** · WhatsApp click-to-chat.
- **Trust line (D5):** No credit card · Arabic support · Your data stays yours.
- **Events:** `cta_clicked` {cta}.

### S9 — Demo request
Fields: name, clinic, role, city, mobile/WhatsApp, e-mail (optional), preferred time window, channel (call / WhatsApp /
video), specialty (pre-filled), consent. → `POST /api/public/demo-requests` → lead `source=demo_request`.
Event `demo_request_submitted`.

## 6. Specialty content rules

### 6.1 Source of truth
All specialty names, statuses, coverage and region mapping come from the registry (SAAS_ARCHITECTURE §6.2), edited
in the console. The site is rebuilt (or revalidated) when the registry changes; the build inlines a snapshot.

### 6.2 Status → UI

| Status | Chip EN / AR | Screen | Primary CTA |
|---|---|---|---|
| available | Available / متوفر | S5a | Take the tour |
| partial | Partly covered / مغطى جزئيًا | S5b | Take the tour |
| beta | Early access / وصول مبكر | S5c variant | Apply for beta |
| planned, in_development | Coming / قريبًا | S5c variant | Join as design partner |
| requested (and unknown) | Not yet / ليس بعد | S5c | Request my specialty |
| declined | not shown on the site | — | — |

### 6.3 Dental sub-specialty coverage (initial — verify with a clinician before publishing)

| Sub-specialty | Status | Included today | Not yet |
|---|---|---|---|
| General dentistry | available | Chart, findings with ICD-10-CM, procedures, plans, billing, reminders | — |
| Periodontics | available | Six-site grid, indices, compare, 2018 staging/grading suggestion, recall, microbiology, stability report | — |
| Implantology | available | Implants, healing abutments, attachments, peri-implantitis, implant indices (mPI/mBI) | Surgical guide planning, implant inventory |
| Prosthodontics | available | Crowns, bridges, veneers, inlays, dentures, overdentures, materials | Lab orders and lab tracking |
| Endodontics | partial | Root canals, posts, pulpitis, periapical lesions, X-rays on teeth | Canal/working-length records, endo-specific chart |
| Pediatric dentistry | partial | Primary and mixed dentition, presets, guardian contact under 18 | Pediatric-specific records and programmes |
| Orthodontics | partial | Brackets, bands, drift and rotation markers, photos and X-rays | Cephalometric analysis, appliance/aligner tracking, ortho treatment plans |
| Oral & maxillofacial surgery | partial | Procedures, documents, X-rays, consent filing | Surgical note templates, theatre scheduling |

### 6.4 Social-proof numbers (D21)
Only real counts of **qualified** requests, rounded down, shown at ≥ 10; never seeded, never inflated; disabled per
specialty from the console.

## 7. Classic page content

Full copy tables for the hero alternative, problem→solution, value propositions, eleven feature blocks, pricing and
FAQ are in `Project_overview.txt` §8.3 and are **adopted as written**, with these changes:

| Section | Change |
|---|---|
| Hero (classic, shown below the journey and on static pages) | Headline becomes **Built around your specialty. Dentistry today.** / **مبني حول تخصصك. طب الأسنان اليوم.** — sub-headline unchanged |
| New block after features: *Specialties* | Grid of registry cards with statuses + **Don't see yours? Let's build it together.** / **لا تجد تخصصك؟ لنبنِه معًا.** |
| Pricing | Read from `GET /api/public/plans` (build-time); limits and prices are placeholders until D4 |
| FAQ additions | "Do you support my specialty?" → explains statuses and the request flow · "What is a design partner?" → early access, input into the module, launch discount (if D-approved) |
| Security block | Links to `/security/`; no compliance claims (§14) |

Feature-block headlines (EN / AR) for layout reference: Your whole day on one board / يومك كله في لوحة واحدة · A
calendar that prevents mistakes / تقويم يمنع الأخطاء · Everything about the patient, one click away / كل ما يخص
المريض على بُعد نقرة · A visit that guides, never blocks / زيارة ترشدك ولا تعيقك · Teeth that look like teeth / أسنان
تبدو كالأسنان · Chart a full mouth with the keyboard / مخطط لثة كامل بلوحة المفاتيح · Plans patients understand / خطط
علاج يفهمها المريض · Fewer no-shows, without lifting a finger / مواعيد فائتة أقل دون أي جهد · Insurance co-pay
worked out for you / حصة التأمين محسوبة تلقائيًا · Who did what, and when / من فعل ماذا ومتى · Your images and your
data, in their place / صورك وبياناتك في مكانها.

## 8. Analytics (D13)

Privacy-first: no third-party ad pixels by default; no personal data in events; anonymous session id in
`sessionStorage`; consent banner only if non-essential cookies are used.

| Event | Properties | Funnel step |
|---|---|---|
| `landing_view` | lang, device, utm_*, referrer_domain, path | 1 Visit |
| `journey_started` / `journey_skipped` | — | 2 Engaged |
| `explore_mode_selected` | mode | |
| `body_region_selected` | region | |
| `specialty_selected` | specialty, status, via | 3 Specialty chosen |
| `workspace_preview_viewed` | specialty, status | 4a Fit shown |
| `specialty_request_opened` / `_submitted` | specialty, design_partner | 4b Demand captured |
| `demo_started` / `demo_step_viewed` / `demo_completed` | specialty, step | 5 Proof |
| `cta_clicked` | cta, location | 6 Intent |
| `demo_request_submitted` | specialty | 7a Sales lead |
| `pricing_viewed`, `plan_selected` | plan | |
| `signup_started` / `signup_submitted` / `signup_verified` | plan, specialty | 7b Sign-up |
| `onboarding_step_completed` (app) | step | 8 Activation |
| `first_appointment_created` (server) | minutes_since_signup | 8 Activation |
| `trial_converted` (server) | plan, cycle | 9 Revenue |

Server-side events (8–9) join the funnel by `organization_id` and the lead's attribution, not by visitor id.

## 9. Data and API

### 9.1 Build-time data
`GET /api/public/specialties` and `GET /api/public/plans` are fetched at build; the result is inlined as JSON. A
console change triggers a rebuild webhook (or the site revalidates hourly).

```json
{
  "version": "2026-10-08T12:00:00Z",
  "regions": [
    { "slug": "mouth-teeth", "name": "Mouth & teeth", "name_ar": "الفم والأسنان",
      "specialties": ["dentistry"] }
  ],
  "specialties": [
    { "slug": "dentistry", "name": "Dentistry", "name_ar": "طب الأسنان", "status": "available",
      "parent": null, "children": ["periodontics", "orthodontics", "…"] },
    { "slug": "orthodontics", "name": "Orthodontics", "name_ar": "تقويم الأسنان", "status": "partial",
      "parent": "dentistry",
      "coverage": { "included": ["…"], "included_ar": ["…"], "missing": ["…"], "missing_ar": ["…"] } },
    { "slug": "dermatology", "name": "Dermatology", "name_ar": "الأمراض الجلدية", "status": "requested",
      "parent": null, "request_count": null }
  ]
}
```

### 9.2 Write endpoints
`POST /api/public/specialty-requests`, `POST /api/public/demo-requests`, (B) `POST /api/public/signup`,
`POST /api/public/signup/verify`, `POST /api/public/invitations/accept`. Common rules: IP + contact rate limits,
CAPTCHA token verified server-side, validators, bilingual envelope messages, no echo of submitted data, lead dedup,
platform audit entry (no anonymous-read audit).

## 10. Sign-up and onboarding (increment B)

```mermaid
flowchart LR
    A[Journey / pricing] -->|Start free trial| B[Sign-up form]
    B --> C[Verify e-mail link and/or SMS OTP]
    C --> D[provisionTenant: organisation, main branch, owner, roles, catalogue, templates, services, plan=trial, specialties]
    D --> E[Onboarding checklist in the app]
    E --> E1[Clinic profile, logo, VAT number]
    E --> E2[Hours and rooms]
    E --> E3[Specialties and services]
    E --> E4[Invite staff]
    E --> E5[Billing settings]
    E --> E6[Messaging channel]
    E --> E7[First patient → first appointment]
```

| Step | Asks for | Reuses |
|---|---|---|
| Sign-up | Clinic name EN/AR, owner name, work e-mail, mobile, password (spec §6 rule 7), country, city, **specialty (pre-filled from the journey; only available/partial selectable)**, terms + privacy acceptance (versioned), CAPTCHA | validators, `shared/phone.ts`, bcrypt |
| Verify | E-mail link and/or SMS OTP (single-use, 10–60 min) | reset-token pattern in Redis, SMS driver |
| Provision | — | `provisionTenant` (MVP §25) |
| Checklist | Each item links an existing page: `/admin/org`, `/admin/branch`, specialties (new small page), `/admin/users` (invitations), `/admin/services` + `/admin/billing`, `/admin/communication`, Patients → Appointments | existing pages |
| Invitations | Name, e-mail, roles, provider flag → single-use set-password link that signs the user in | reset flow pattern |

**Target:** a new clinic books its first appointment within **15 minutes** of signing up; click count recorded in the
feature's `quickstart.md`. If the visitor's specialty is not available, the sign-up form offers *Request my specialty*
instead of creating a tenant for an unsupported practice.

## 11. SEO

| | English | Arabic |
|---|---|---|
| Title (home) | Dental Clinic Management Software in Arabic & English · [Brand] | برنامج إدارة عيادات الأسنان بالعربية والإنجليزية · [العلامة] |
| Meta description | Appointments, WhatsApp reminders, dental and periodontal charts, treatment plans and invoicing with VAT and insurance — one secure system for clinics in Saudi Arabia. | المواعيد وتذكيرات واتساب ومخطط الأسنان واللثة وخطط العلاج والفوترة مع التأمين وضريبة القيمة المضافة — نظام واحد آمن لعيادات المملكة. |

- Static HTML for every page; `hreflang` ar/en + `x-default` → Arabic; canonical per language.
- One static page per available/partial/beta specialty with its own title, description and FAQ (long-tail:
  "periodontal charting software", "برنامج مخطط اللثة").
- `schema.org/SoftwareApplication` with offers from public plans; `FAQPage` on FAQ blocks.
- Open Graph images per language and per specialty; sitemap; robots; no indexing of `/specialties/request/` thank-you
  states.
- Keyword set: `Project_overview.txt` §8.5.

## 12. Accessibility and performance budgets

| Area | Requirement |
|---|---|
| Keyboard | Every region, card, tour step and form reachable and operable; visible focus |
| Screen readers | Anatomy regions are labelled buttons in a list; status chips have text; motion has no meaning-only content |
| Alternatives | List mode always available; no-JS fallback pages |
| Motion | `prefers-reduced-motion` honoured; *Skip intro*; nothing auto-plays longer than 6 s without control |
| Contrast | WCAG 2.2 AA on the dark stage and the light page |
| RTL | Arabic default; mirrored layout via logical properties; arrows mirrored |
| LCP | < 2.5 s on 4G mid-range phone; LCP element is text |
| JS | Initial ≤ 90 KB gzip; explorer island loads after first paint; 3D (if D20) only on capable devices after interaction |
| CLS / INP | < 0.1 / < 200 ms |
| Images | AVIF/WebP, responsive sizes, lazy below the fold |

## 13. Legal pages and consent

Privacy policy (PDPL notice: controller/processor roles, purposes, retention, rights, transfers, breach handling) ·
terms of service · data processing agreement (clinic = controller of patient data; operator = processor) · cookie
notice · acceptable use · security overview · sub-processors list · SLA for paid plans. Lead forms record the consent
text version and timestamp. **All need Saudi legal review** (**Uncertain**). See SECURITY_AND_COMPLIANCE §6.

## 14. Claims guardrail

Never claim until it exists and is verified: ZATCA/Fatoora compliance or e-invoice QR · NPHIES · HIPAA · AI diagnosis
· mobile apps · offline use · Hijri calendar · online patient payments · lab/pharmacy/radiology integrations ·
"multi-branch" beyond G20 · a hosting country (D3) · "setup in minutes" before the checklist ships · any specialty as
*available* that the registry marks otherwise · invented testimonials or request counts. The citizen-VAT wording must
be checked by a tax adviser (**Uncertain**).

> **Status 2026-11-06 (audit DOC-OPS-24):** two guardrails are not yet enforced by the build. (1) The branch switcher and
> per-user branch access now exist (047), but the build-time fallback registry snapshot `landing/src/data/snapshot.fallback.json`
> still lists a *Multi-branch* plan (5 branches, SAR 1,199 - an illustrative D4 price) that the pricing table shows whenever the
> build cannot reach the API, and `landing/scripts/check-claims.mjs` has no rule for "multi-branch" wording. (2) Card payment is
> not live (`PAYMENT_GATEWAY` is `none` in production), while the checker's rule matches only the phrase "online payment(s)", not wording such as "pay by card". Which
> plans are public at launch is an owner decision (D4); until then treat the guardrail above as a review step, not a check.

## 15. Technology (D20, D23)

| Choice | Recommendation |
|---|---|
| Workspace | New `landing/` workspace, static-first multi-page build with interactive islands (Astro, or Vite multi-page if the owner prefers zero new framework) — justify in the plan's Complexity Tracking |
| Islands | React (same version as `client/`) for the explorer, tour, forms |
| Anatomy v1 | **Layered 2D/2.5D SVG** — fast, accessible, RTL-safe, small |
| Anatomy v2 | Optional `three` scene (already a client dependency) loaded on interaction, with the SVG as fallback |
| Animation | CSS + Web Animations API; no heavy animation library unless measured necessary |
| Hosting | CDN at apex/`www`; app at `app.` |
| Forms | Talk only to `/api/public/*`; no third-party form services (PDPL transfers, D22) |

## 16. Delivery increments and acceptance

| Increment | Depends on | Scope | Acceptance |
|---|---|---|---|
| **028-A Public site & demand capture** (can follow 026 + registry/leads from 027 P2–P3) | Specialty registry, leads, public API, rate limits | Journey S0–S9, classic page, static specialty pages, legal pages, analytics, demo requests | Lighthouse ≥ 90 (perf, a11y, SEO) on mobile in both languages; a specialty request appears in the console as a lead with consent and attribution; no claim violates §14 (review checklist) |
| **028-B Self-service sign-up & onboarding** | 027 P0–P2 (isolation, lifecycle, limits, per-tenant channels) | Sign-up, verification, `provisionTenant`, checklist, invitations, trial | New tenant books first appointment ≤ 15 min (median, 5 testers); sign-up endpoints rate-limited and bot-protected; trial tenant cannot exceed trial limits or send from another clinic's identity |
