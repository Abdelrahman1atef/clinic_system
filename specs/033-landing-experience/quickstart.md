# Quickstart: Landing Experience (033)

## Run

```powershell
docker compose up -d
cd server; npm run dev                    # registry seed adds the not-yet catalogue at boot
cd landing; npm run dev                   # http://localhost:4321 (Arabic) and /en/
# screenshots (release step):
cd e2e; $env:DEMO_PASSWORD='<strong>'; npx playwright test -c screens/capture.config.ts
cd ../landing; npm run screens:encode
```

## Scenarios

1. Greeting → *Explore my specialty* → *Explore the body*.
2. Hover the heart → label card *Cardiology · Not yet*; hover the head → specialties of the head.
3. Click the head → zoom; click the mouth → dental arch; *Gums* → Periodontics.
4. Choose Dentistry → the arch shrinks, cards assemble (equal to included coverage); *Skip* works; *This is your clinic*.
5. *Explore your workflow* → 7 real screenshots in the page language; a missing image falls back to a drawn screen.
6. Choose Cardiology → *We're not there yet* → *Request my specialty* → the lead appears in the console's Demand.
7. Console: change Cardiology to *planned* → within a minute the site offers *Design partner*.
8. Keyboard only, then reduced motion, then API offline (snapshot, no errors), in Arabic and English.

## Recorded results

| Check | Result |
|---|---|
| Automated suites | Server 413 suites / 7 254 tests (10 skipped), one folder at a time on `clinic_system_033_test`; clinic 265 files / 2 640 (1 skipped); console 28 files / 233; kit 29 / 191; site 12 / 65 — all green. Lint, typecheck and builds clean; site build checks: claims clean, home JS 83.3 KB gzip (≤ 90), largest on-demand chunk 6.2 KB (≤ 35). |
| Lighthouse (mobile, `astro preview`, Playwright Chromium) | Arabic `/`: 97 / 100 / 100 / 100, FCP 1.5 s, LCP 2.4 s, CLS 0, TBT 0 ms; English `/en/`: 98 / 100 / 100 / 100, FCP 1.4 s, LCP 2.3 s, CLS 0. First run was 92 / 93 (LCP 3.2 s): the bigger registry in the journey's props and the TrueType fonts — fixed by WOFF2 Cairo (T003) and dropping the strings and plans the journey never reads. |
| Walk (headless Chromium, dev API) | 19 / 19: greeting first; hover the heart → *Cardiology · Not yet*; head zoom ≈ 50 ms; the mouth shows the arch, *Gums* → Periodontics; Dentistry assembles 13 cards = 13 included lines, *Skip*, "This is your clinic."; the tour shows the real screenshot; keyboard only in Arabic (Enter zooms in and focuses the heading, Escape out, drawing left-to-right); reduced motion starts at the end state; API blocked → snapshot, no page errors; *Request my specialty* for Cardiology → accepted, the lead is in the database. |
| Screenshots | 28 captures (7 steps × ar/en × desktop/phone) from the fictional demo clinic with its showcase story, 112 AVIF/WebP files, 2.6 MB. |
