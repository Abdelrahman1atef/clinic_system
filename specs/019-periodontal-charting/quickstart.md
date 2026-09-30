# Quickstart: Periodontal Charting (019)

This walk checks the feature end to end. The API is in [contracts/endpoints.md](./contracts/endpoints.md) and the
screens are in [contracts/ui.md](./contracts/ui.md).

## Prerequisites

016 (artwork) and 018 (visit *Chart* step) must be implemented, following the branch chain.

```powershell
docker compose up -d
cd server; npm run prisma:migrate; npm run dev    # applies <ts>_perio_charting (tables + permission data step)
cd client; npm run dev
```

You need an adult patient whose chart has 18 and 38 missing and 46 as an implant.

## Automated

```powershell
cd server; npx jest --runInBand --forceExit tests/perio tests/rbac tests/architecture
cd client; npm test; npm run lint; npm run build
```

Migration rehearsal: run it on a copy of the dev DB that has an existing organisation.
- The system roles hold `perio_chart` read and write for owner, admin, doctor and assistant.
- `perio_chart:reopen` is held by owner and admin only.

## Manual walk (EN, then AR)

1. **Start.** As a doctor, open the patient profile, go to *Periodontal*, and press *New exam*.
   - The exam opens as a draft for today, with you as examiner.
   - 18 and 38 are skipped. 46 is present and has no furcation cells.
   (US1, FR-002)
2. **Keyboard entry.** Using only the keyboard:
   - Type depths for the whole upper buccal side. The cursor moves 17 → 28, passes over 18, and within each tooth
     goes distal → mesial toward the midline, in the direction of travel.
   - Type `+2` on one site: it shows 12.
   - Press `b` after a site: it gets a bleeding mark. Press `s`: suppuration.
   - Switch to the margin pass with `g` and type `2` and `-1` on sites.
   - Type mobility `1` on 16 and furcation `2` on 16's buccal entrance.
   - Arabic-Indic digits work the same.
   (FR-007, SC-001)
3. **Saving.**
   - After moving past each tooth, it shows *saved*.
   - Close the tab mid-arch and reopen: every tooth you moved past is kept.
   - With the network offline, a tooth shows *save failed* with *Retry*, and the typed values stay.
   (FR-006, SC-002)
4. **Graph and summary.**
   - The graph draws gingival-margin and pocket lines. Sites ≥ 5 mm are highlighted, with bleeding and pus dots, the
     furcation mark on 16 and mobility 1.
   - The summary numbers match a hand count on 3–4 teeth.
   (US2, SC-003)
5. **Complete.**
   - Press *Complete*. The exam is read-only and the patient timeline shows "Perio exam — BOP x%, y sites ≥ 4 mm".
   - As a doctor, *Reopen* is not offered. As an admin, reopen it, fix one value and complete it again: the summary
     updates, and the audit log shows the reopen with the old summary.
   (US3, FR-012a)
6. **Compare.**
   - Record and complete a second exam with a few depths changed by 2 mm or more. Open *Compare*.
   - Those sites are flagged worse or better, 1 mm changes are not flagged, and the summary deltas are shown.
   - Start a third draft: the previous depths appear faintly in each cell. (SC-004, FR-008)
7. **Assistant.** Sign in as an assistant. You can start an exam, type values and complete it, but not reopen.
8. **From a visit.** In an open visit's *Chart* step, press *New perio exam*. The exam is linked to the visit (the
   header shows the visit).
9. **Arabic.** Switch to العربية.
   - Labels are translated. The grid and graph stay left-to-right with the patient's right on the left.
   - The Arabic keyboard layout's `b`/`s` keys (ذ/س) still toggle marks, because keys are read by position.
