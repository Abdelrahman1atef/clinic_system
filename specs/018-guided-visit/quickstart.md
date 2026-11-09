# Quickstart: Guided Visit (018)

This walks the guided visit end to end. See [contracts/ui.md](./contracts/ui.md) for the page layout and
components.

## Prerequisites

016 and 017 are implemented (branch chain). Start the stack:

```powershell
docker compose up -d
cd server; npm run dev
cd client; npm run dev
```

You need a checked-in appointment for a patient with a dental chart, an open caries condition on tooth 14 and an
accepted plan with an open item.

## Automated

```powershell
cd server; npx jest --runInBand --forceExit tests/treatment-plans/plans.test.ts
cd client; npm test; npm run lint; npm run build
```

## Manual walk (EN, then AR)

> **Amended 2026-11-06 (DOC-02):** Step 1 below (a sticky bar that follows the scroll and scrolls to a section) describes the original 018 behaviour, and the section names have changed (*Diagnosis*, *Services*, ...). Since 2026-10-19 the visit page shows one section at a time through the `VisitPanelBar` buttons (MVP §9 rule 16; `client/src/pages/Encounter.tsx:1106`): click a section button instead of scrolling; the completion ticks still show on the buttons.

1. **Steps.** Start the visit. Under the visit header the bar shows *Complaint · Findings · Chart · Procedures ·
   Plan · Summary*, with no ticks. Scroll down: the bar stays visible and the current step follows the scroll.
   Click *Plan*: the plans section sits just under the header, with focus on its heading. (US1)
2. **Ticks.**
   - Type a complaint without saving: *Complaint* has no tick. Save: it ticks.
   - Add a diagnosis (017): *Findings* ticks.
   (FR-005)
3. **Inline chart.**
   - In *Chart*, the chart is open in your style (016).
   - Select 14, then *Treat* the caries. The procedure form opens at once. Save.
   - Without a reload, 14 shows the filling and no open caries, and 14 is still selected.
   - *Chart* and *Procedures* tick.
   - Count the steps from the visit page: at most 5. (US2, SC-001, SC-004)
4. **Plan from the chart.** Select 36 and choose *Plan this tooth*: the plan dialog opens. Record the plan's open
   item from the *Plan* card: *Plan* ticks.
5. **Reviewed.** On a check-up visit with nothing new, press *Mark chart reviewed*: *Chart* ticks. After a reload it
   is unticked again (session only).
6. **Summary.**
   - Open *Summary*. It lists the complaint, findings, "Conditions added" (none if only procedures), procedures with
     the total, plans, documents and the follow-up card.
   - Remove the diagnosis: a warning "No diagnosis recorded" appears.
   - Tick *Follow-up needed* with a date and no booking: a warning with *Book follow-up* appears.
   - *Complete visit* from the summary works, and the unsaved-notes save still happens. (US3, SC-005)
7. **Completed visit.** Reopen the completed visit. The bar shows ticks, the summary is read-only with no warnings,
   and the chart is read-only.
8. **Assistant** (017). Open the same kind of visit as an assistant. The steps are read-only except *Findings*
   (symptoms and signs); there is no *Complete*, no *Mark chart reviewed* and no chart actions.
9. **Arabic and narrow screens.**
   - In العربية the bar mirrors and the labels are translated. The chart stays left-to-right.
   - At about 800 px wide the bar scrolls within itself and the page does not scroll sideways.
10. **Recount.** Recount the audit's typical visit (S009: complaint, 1 diagnosis, 2 procedures, complete). It takes
    at most 21 steps (SC-003). Record the counts in `docs/status-report.md`.
