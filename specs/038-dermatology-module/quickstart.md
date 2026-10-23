# Quickstart: validate the dermatology module (038)

## Prerequisites

- `docker compose up -d` (Postgres 5433, Redis 6379); `cd server && npm run prisma:deploy && npm run db:roles`.
- API, clinic app and console running (or the headless walk's own stack, see *Recorded results*).
- A platform owner (`platform-bootstrap`) and two clinics: one dental (the demo clinic) and one test clinic.

## Check the data steps

1. `SELECT status, module_keys FROM specialties WHERE slug = 'dermatology'` → `beta`, `{derm.chart}`; coverage has the
   five lines.
2. `SELECT code FROM plans WHERE NOT ('derm.chart' = ANY(module_keys))` → no rows.
3. `node dist/cli/rls-check.js` → the six `derm_*` tables are covered by a forced policy.

## Scenarios

1. **Enable** — console → the test clinic → *Specialties* → add *Dermatology* (beta) → save. The clinic's catalogue gains
   the dermatology entries and every branch the `DERM-…` services, once (saving again adds nothing). The dental clinic
   gains nothing.
2. **Body map** — clinic app (doctor) → a patient → open a visit → *Skin* step → click the back of the trunk → type
   naevus, 7 mm, dark brown, irregular border → *Save*: lesion 1 marker on the back view. Add lesion 2 from the site list
   with the keyboard only. Arabic: labels Arabic, figure not mirrored.
3. **Observation and flag** — lesion 1 → *Add observation*: asymmetry yes → the lesion shows *warning signs* on the map,
   the list and the hub summary.
4. **Consent and photographs** — *Add photograph* with no consent → asked to record one (or confirm verbal) → record
   *clinical record yes, teaching no, publication no* → upload two photographs a month apart (change `observed_on`) →
   *Compare* shows them side by side with dates and sizes. As a receptionist the *Skin* tab is absent and the photographs
   are not in the documents list.
5. **Biopsy loop** — lesion 1 → *Record biopsy* (punch, lab, label) → the follow-up list shows it; move `taken_on` 15 days
   back (SQL) → the doctor's bell shows *biopsy overdue*; record the result (D22.5 melanocytic naevus of trunk, clear
   margins) → the alert goes, the warning flag clears, the follow-up row now says *patient to be told*; record *told by
   phone* → the row disappears; the timeline shows taken / resulted.
6. **Procedures and course** — plan a 6-session *Laser session* course on a treatment plan; in a visit record session 1
   with the laser service → *Settings*: device, 755 nm, 20 J/cm², 12 mm, 300 pulses → the plan shows 1/6, the invoice draft
   holds the session.
7. **Prints** — the *Skin* tab → *Print summary* (Arabic and English): letterhead, map with markers, lesion table, latest
   observation, chosen photograph, biopsy result; *Print consent form* with the three choices and the publication note.
8. **Removal** — console → remove *Dermatology* from the test clinic → the *Skin* tab still shows the lesions read-only
   with the *not in your plan* notice; any write answers 403.
9. **Public site** — `/en/` → explore → *Skin* → *Dermatology* shows *Early access*, not a trial; the sign-up specialty
   list does not offer it.

## Automated checks

- Server: `tests/derm/*`, `tests/rbac/matrix.test.ts`, `tests/architecture/{modules,auth-matrix,rls,tenant-tables}`,
  `tests/registry/*`, `tests/migrations/derm-grants.test.ts`, then the full chunked gate.
- Client / console / landing: Vitest suites; lint, typecheck, builds within budget; migration safety and drift.

## Recorded results

| Check | Result |
|---|---|
| Automated suites (2026-10-23) | server 440 files / 7 480 tests, 10 conditional skips (own test database, chunks with a recycled worker); clinic 277 files / 2 736 (1 existing skip); console 30 / 250; kit 30 / 210; site 13 / 91 — all green. Lint and typecheck clean everywhere; builds within budget (clinic 259.7 / 267 KB, dermatology in its own lazy chunk; console 194.8 / 200 KB); migration safety and drift clean; `rls-check` clean as `clinic_app` with the six `derm_*` tables under forced policies |
| Walk (2026-10-23, `clinic_app` / `clinic_bypass`, `scratchpad/038/walk038.mjs`) | 30/30 — scenarios 1–8: the console assigns Dermatology (16 services, 82 catalogue entries, a second save adds nothing, the dental clinic gets none); lesion #1 placed on the back of the trunk in **3 clicks, 0.6 s** (SC-001), lesion #2 from the keyboard path; an ABCDE *yes* flags warning signs (the dialog warns while answering); the photo-consent prompt, verbal consent recorded with the uploader, no prompt afterwards, two photographs compared in **1 click** (SC-002); the biopsy waits on Follow-ups, the result clears the flag, *patient told* removes the row; laser settings saved on a procedure; the visit's Skin step; the lesion summary PDF; Arabic labels with the drawing left to right in a right-to-left page; a dental clinic: writes refused, no Skin tab; removal keeps the record readable and refuses new lesions; enabling to first lesion well under 5 minutes (SC-007); no page errors. Found and fixed: the Skin tab would have shown in dental clinics (read-only records module), and the hub's skin chip did not follow changes |
