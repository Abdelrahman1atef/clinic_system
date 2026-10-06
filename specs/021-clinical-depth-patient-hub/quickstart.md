# Quickstart: validating 021

## Prerequisites

- 020 (front-desk intake) implemented and merged first (research R2).
- `docker compose up -d` (postgres 5433, redis 6379); `cd server && npm run prisma:deploy && npm run seed`.
- Servers: `cd server && npm run dev`; `cd client && npm run dev`.
- Users: owner `admin@clinic.com`; create a doctor, an assistant, a receptionist (Admin → Users).
- Data: a patient with allergies, two completed visits, a chart with a few conditions and work, two completed perio
  exams (different dates), a plan, an X-ray tagged with tooth 3.

## Automated checks

```powershell
cd server; npm test; npm run lint; npm run build
cd ../client; npm test; npm run lint; npm run build
```

Must include: rules fixtures (`dental-rules-reference.json`, `perio-reference.json` exam_c,
`perio-assessment-reference.json`, statistics reference values) passing on server and client; the §20 replay with
every new route; migration grant tests for the four data steps; state-machine tests for the appointment
`in_progress → checked_in` move, the assessment and the import; en/ar parity; token and raw-tag guards; gallery
coverage for `Tabs` and `Popover`.

## Manual walk (English, then Arabic)

1. **Hub (US1)** — open the patient: header pinned while scrolling; each tab in one click; reload keeps the tab; old
   `#perio` link opens *Periodontal*; Overview items open their sources; as receptionist no clinical tabs, and
   `?tab=perio` lands on Overview.
2. **Tooth history (US2)** — tooth 3: open *History* from the chart and from the perio grid; filters; links to visit,
   plan, exam, X-ray; perio trend badges.
3. **Cycle (US3)** — sign in as receptionist → the dashboard's waiting list (also *Appointments → Today*). Check in, record intake, see *Waiting* with minutes.
   As doctor, *Start visit* from the card → *In chair*. Appointment dialog shows *Open visit*; *Complete* refused with
   a link. Cancel the visit → card back in *Waiting*. Start again and complete → *Done*. Doctor walk-in from the hub →
   appears on the calendar and the board as walk-in. Rebook last week's no-show → booking pre-filled at the next free
   time, linked.
4. **Visit page (US4)** — strip with alerts and intake stays visible; name and appointment links work; perio card in
   *Chart*; summary rows *None*; complete → *Next steps*; reload keeps it; *Book follow-up* carries the notes; perio
   exam page shows the strip; *Back to patient* lands on *Periodontal*.
5. **Chart detail (US5)** — caries on M (ICDAS 2) and O (ICDAS 5, D2): different fills in Basic and Advanced;
   secondary caries at a filling edge; irreversible pulpitis named; an ICDAS on a surface not chosen is refused.
6. **Work (US6)** — crown materials only for crowns; partial denture over 2 gaps drawn as a band and counted once;
   medicated dressing → later root filling replaces it; crown leakage drawn; root canal on a missing tooth saves with
   a warning; legacy free-text material still shown.
7. **Implants & ortho (US7)** — peri-implantitis moderate bone loss (Advanced); mobility 2 on the chart beats an
   older exam's 1; ortho layer hide/show; left-sided finding.
8. **Productivity (US8)** — arrows/Escape on the chart; tablet: tap menu, long press, pinch zoom, arch switch;
   filters; hide wisdom teeth (one with a record stays); edentulous upper preset with confirmation; suggestion
   accepted and another dismissed (stays dismissed after reload); written summary in both languages; *Planned
   changes*.
9. **Indices (US9)** — show every index row; plaque on 30 of 120 sites → 25 %; Cairo type computed; exam type
   *Re-evaluation* in lists; hidden rows keep values.
10. **Entry (US10)** — custom order and pairs mode; row fill and drag paint; copy depths from the last exam into a new
    draft (disabled once depths exist), undo; quick recall view; highlights; dictation off until the Owner enables it,
    then five values and "tooth 17 disto-buccal" (Chrome).
11. **Assessment (US11)** — complete a reference-case exam: stage/grade/extent and recall match the fixture; override
    needs a reason; *Add to findings* creates K05.3xx in a visit; recall appears in 020's follow-up list; stability
    report prints in both languages.
12. **History (US12)** — overlay two exams; closed pockets and needs-treatment list match the worked example;
    heatmap; three-in-a-row bleeding mark; time-lapse; *late* recall badge.
13. **Print (US13)** — chart, perio and visit PDFs in English and Arabic (Arabic shaped, chart not mirrored); *Save
    to documents* adds a *report* document linked to the visit; PNG and SVG images.
14. **Exchange (US14)** — FHIR export validates (HL7 FHIR validator, R4); anonymised Excel has no identifiers; doctor
    sees anonymise locked on; QR scans to digits; import into a second patient, accept 3 items → 3 imported records.
15. **Research (US15)** — surface areas match the worked example within 1 %; 3D view and glTF download; calibration
    of two examiners' exams (same examiner refused, > 7 days warned); change statistics; microbiology two samples,
    radar and compare.
16. **Dashboard (US16)** — a doctor with employee number, room and photo signs in: *My card*, own statistics, search
    box, waiting list below; refresh from the title (stop the API → error alert, last time kept); a follow-up row and
    a new-consultation row coloured differently, with labels; an accountant still sees the old dashboard.
17. **Top bar (US17)** — inside an open visit: open and close the waiting-list panel (same scroll place), the bell
    (expiring-card alert), the user menu (*Sign out of all devices*); collapse the menu and reload (stays collapsed);
    upload a logo (a 3 MB file is refused).
18. **Pre-visit (US18)** — select a waiting row: three cards, no visit created; *Start visit* as doctor; the
    receptionist sees no *Start visit*; a patient without a photo shows initials; upload a patient photo.
19. **Coverage (US19)** — add two insurance companies; give a patient insurance expiring yesterday (red), then change
    to cash; history lists both; co-pay 120 % refused; a deactivated company is not offered.
20. **Visit category (US20)** — complete a new consultation; book the same doctor at +5 days (follow-up, "1st"), +15
    days (new), another doctor (new); mark *Treatment finished* and book within the window (new); change the window
    setting — started visits keep their category.
21. **Search (US21)** — find one patient by WhatsApp local form, national ID, email, birth date and middle name;
    filter by insurance company + last visit in the past 6 months.

## Performance checks

- Hub header + Overview < 2 s for a patient with 5 years of records (SC-002) — seed script
  `server/scripts/seed-perf-patient.ts` (dev only).
- Each PDF < 10 s (SC-012); first-use lazy chunk load excluded from the budget but shown with a spinner.
- Main client bundle unchanged by `three`, `@react-pdf/renderer`, `qrcode-generator`, `write-excel-file` (all lazy;
  check `vite build` chunk report).
