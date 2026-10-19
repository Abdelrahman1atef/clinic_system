# Public site contract — `landing/` (031, MVP §26 G24, LANDING_PAGE_SPEC)

## Pages (Arabic at the root, English under `/en/`; trailing slash)

| Path | Content |
|---|---|
| `/` · `/en/` | Journey island (S0–S8) + classic page (value, features, specialties grid, security, pricing, FAQ, final CTA) |
| `/specialties/` | Full specialty list grouped by status (no-JS fallback of the explorer) |
| `/dentistry/` and `/dentistry/<sub>/` | One static page per *available* / *partial* / *beta* specialty: summary, coverage, tour, CTAs, FAQ |
| `/specialties/request/` | Request form island (`?s=` pre-fills; `noindex` on the thank-you state) |
| `/demo/` | Demo request island |
| `/pricing/` | Pricing from the plan snapshot |
| `/security/` | Security overview (no compliance claims) |
| `/legal/privacy/`, `/legal/terms/`, `/legal/dpa/`, `/legal/cookies/`, `/legal/subprocessors/` | Legal pages with the *pending legal review* notice |
| `/unsubscribe/` | Reads `?token=`, confirms with one button |
| `/404.html` | Bilingual not-found |

Every page: `<html lang dir>`, title + description per language, canonical, `hreflang` ar / en / x-default (Arabic),
Open Graph tags, the header (logo/brand, Specialties, Pricing, FAQ, language switch, *Sign in* → `PUBLIC_APP_URL/login`,
*Book a demo*) and footer (legal links, support contacts from configuration). `sitemap-index.xml` and `robots.txt`.
Structured data: `SoftwareApplication` with offers from public plans (home), `FAQPage` (FAQ blocks).

## Journey island state

URL `?s=<slug>` holds the selected specialty (history `replaceState`/`pushState`, back button works). States:
`intro` → `choose` → `body` | `list` → `specialty` (S5a available / S5b partial / S5c beta·planned·requested) → `tour`
(available/partial) → `convert`. *Skip intro* jumps to `choose`; returning visitors (sessionStorage flag) start at
`choose`. Reduced motion: no transitions.

## Status → screen (LANDING §6.2)

| Status | Chip EN / AR | Screen | Primary CTA |
|---|---|---|---|
| available | Available / متوفر | S5a | Take the tour |
| partial | Partly covered / مغطى جزئيًا | S5b | Take the tour; *Tell us what's missing* |
| beta | Early access / وصول مبكر | S5c variant | Apply for early access (request form) |
| planned, in_development | Coming / قريبًا | S5c variant | Join as design partner (request form, partner ticked) |
| requested | Not yet / ليس بعد | S5c | Request my specialty |

## Calls to action

*Start free trial* → `${PUBLIC_APP_URL}/signup?s=<slug>&lang=<ar|en>` (hidden when the build sets `PUBLIC_SIGNUP_ENABLED=false`);
*Book a demo* → `/demo/` (`/en/demo/`); WhatsApp click-to-chat from `PUBLIC_SUPPORT_WHATSAPP` when set.

## Analytics

`track(name, props)` → batched `POST ${PUBLIC_API_URL}/api/public/events` (sendBeacon on page hide). Session id in
`sessionStorage` (`clinic-site.session`). Events of data-model `site_events.name`; no personal data ever.

## Build

`npm run build -w landing` = `snapshot.mjs` → `astro build` → `check-claims.mjs`. Environment: `PUBLIC_BRAND_NAME`,
`PUBLIC_BRAND_NAME_AR`, `PUBLIC_SITE_URL`, `PUBLIC_APP_URL`, `PUBLIC_API_URL`, `PUBLIC_SUPPORT_PHONE`,
`PUBLIC_SUPPORT_WHATSAPP`, `PUBLIC_SUPPORT_EMAIL`, `PUBLIC_SIGNUP_ENABLED`.
