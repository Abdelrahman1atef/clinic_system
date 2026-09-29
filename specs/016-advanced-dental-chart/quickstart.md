# Quickstart: Advanced Dental Chart (016)

A validation walk that shows the feature works end to end. It references [contracts/ui.md](./contracts/ui.md) and
[research.md](./research.md) and does not repeat them.

## Prerequisites

```powershell
docker compose up -d                        # postgres + redis
cd server; npm run prisma:deploy; npm run seed; npm run dev
cd client; npm run dev
```

**Test data (the reference chart)**: one adult patient, *Ref Chart*, with:
- an active caries on MO of 36 and monitored caries on 11;
- a completed root canal and crown on 46, a post and core on 21, and an implant on 14 (status implant);
- an open periapical lesion on 16, root caries on 33 and a retained root on 25;
- 45 missing with a bridge (abutments 44/46, pontic 45), and 38 impacted;
- a presented plan with a planned crown on 26 and an X-ray tagged 36.

Also one child patient (age 7) and one mixed chart (a child chart switched to adult).

**Generating the artwork once** (developers only; the output is committed):

```powershell
cd client; node scripts/extract-side-teeth.mjs     # prints per-template sizes, the milk-art report, total ≤ 160 KB
```

## Automated

```powershell
cd server; npm test -- users/preferences            # chart_style allowed / refused / in login payload
cd client; npm test                                 # contract suite (both styles), Advanced drawing, layout, artwork
                                                    # integrity, picker, dialog wiring, preferences, tokens, locales
cd client; npm run lint; npm run build              # the build lists a separate AnatomicalChart chunk
```

## Manual walk (EN, then AR)

1. **Default Basic.** Sign in as a doctor who has never chosen a style and open *Ref Chart* → *Chart*. The chart is
   the Basic arch, exactly as before, and the toolbar shows *Basic | Advanced* with *Basic* selected. (FR-001,
   FR-003, SC-005)
2. **Switch.** Choose *Advanced*. A placeholder shows briefly, then side views with roots and top views appear
   within 1 s. The upper roots point up, the lower roots point down, 18 is far left and 28 far right. (FR-004,
   FR-005, FR-027, SC-006)
3. **Parity, SC-001.** Check every item of the reference chart on Advanced:
   - **Conditions**: 36 is red on M and O (top view) and on the side-view M and O; 11 is amber.
   - **Canal, cap and post**: 46 shows the canal fill and the cap; 21 shows a post.
   - **Implant**: 14 shows a fixture instead of roots.
   - **Root-level findings**: 16 has a lesion at each root tip; 33 has a neck band; 25 is a root stump with a ghost
     crown.
   - **Bridge and statuses**: 45 is a crown without a root, bridged to 44/46; 38 is dashed and lower than its
     neighbours.
   - **Planned and marked**: under *Both*, 26 has a dashed planned cap; 36 has the documents marker.
   - **Legend**: it lists canal, post, implant fixture, apex lesion and retained root.
4. **Actions**:
   - **Single tooth**: click 36 and its panel opens. Click the **D** of 37's top view, then *Add condition*: the
     dialog opens with D ticked. (FR-015, FR-016)
   - **Several teeth**: Ctrl-click 31, 32 and 41, then *Set status*. Choose *Upper left* and *Add condition to
     selected*. The data saves, and the selection stays.
   - **Keyboard**: Tab to a tooth and press Enter; it is selected.
5. **Persisted.** Sign out, then sign in from another browser. The chart opens in Advanced. Open a visit and then
   its chart window; it is Advanced too. (FR-002, SC-003)
6. **Children and mixed.**
   - **Child chart**: 20 primary teeth, with 53 in the column where 13 would be. In Universal, 85 reads P and 81
     reads T.
   - **Mixed chart**: permanent and primary rows, aligned. (US4)
7. **Picker, one tooth.** In a visit, choose *Add procedure* and type a name. Press *Pick on chart*, then click 36
   (FDI). The form returns with 36 set, the name kept and the surface picker shown: 2 steps. Do the same from a
   plan's *Add planned procedure*. (US3, SC-004)
8. **Picker, several teeth.** Sign in as a **receptionist** and upload an X-ray for *Ref Chart*.
   - Press *Pick on chart*. A plain dentition appears, and the network tab shows no dental-chart request (SC-008).
   - Click 11, Shift-click 14 (11–14 selected), then *Use selection*. The teeth field shows 4 teeth.
   - Reopen the picker, clear everything and *Use selection*. The field is empty.
9. **No chart.** For a patient without a chart, *Pick on chart* shows the plain adult or child dentition by age, and
   no chart is created (MVP §21 *Dental Chart* 2).
10. **Arabic.** Switch to العربية. The toolbar, legend and picker controls mirror; the chart stays with the patient's
    right on the viewer's left, and every label is translated. (FR-005, FR-025)
11. **Narrow window.** At about 800 px wide, the Advanced chart scrolls sideways inside its card and the page does
    not. At 1280 px the adult chart fits. (FR-014)
12. **Notices.** Open `/licenses/THIRD_PARTY_NOTICES.txt`. It shows both MIT notices: react-odontogram and
    React-Advanced-Odontogram © 2026 Zoltán Dul. (FR-026)
