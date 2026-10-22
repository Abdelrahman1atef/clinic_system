# Quickstart: Landing Body Figure (036)

Validation guide — run from the 036 worktree; one test runner at a time on this machine.

## Automated

```bash
cd landing
npm test            # anatomy, explorer, scene, journey, i18n, architecture … all green
npm run lint
npm run typecheck
npm run build       # snapshot → astro build → check-claims → check-budget
```

Expected `check-budget` lines (record the real numbers in `docs/status-report.md`):

- `home JS ≤ 90 KB gzip` — about 83 KB, unchanged (the explorer loads on demand)
- `on demand …BodyExplorer… ≤ 15 KB` — was 6.2 KB before 036
- no on-demand chunk over 35 KB

Test map (details in [contracts/anatomy-renderer.md](contracts/anatomy-renderer.md) and [data-model.md](data-model.md)):

| Spec | Test |
|---|---|
| FR-001–FR-003, FR-015, SC-001 | `test/anatomy.test.ts` — organs per anchor, inside the outline, targets ≥ 033, anchor keys unchanged |
| FR-004, FR-005, FR-014 | `test/explorer.test.tsx` — quiet organs without specialties, lit organ full strength, drawing `aria-hidden` |
| FR-006–FR-009, FR-011 | `test/explorer.test.tsx` — radio group, Organs default, arrows, hidden at head/mouth and back with the same choice, no `track`, Arabic labels, drawing LTR |
| FR-010, SC-003 | `test/scene.test.ts` — keyframes only under `no-preference`, heart 1 s × ≤ 5, lungs 4 s × 1, lit = infinite; `test/explorer.test.tsx` — heart/lung classes and `is-lit` |
| FR-012, SC-004 | `test/scene.test.ts` — bone and organ tokens ≥ 3:1 on the stage; `architecture.test.ts` tokens only |
| FR-013, SC-002 | `npm run build` (check-budget) |

## Live look (local Windows browser only)

```bash
cd landing && npm run build && npx astro preview --port 4321 --host 127.0.0.1
```

Open `http://127.0.0.1:4321/en/` and `http://127.0.0.1:4321/` (Arabic):

1. *Explore the body* → the figure shows outline, faint skeleton, coloured organs; heart and lungs move, then rest
   within 5 s.
2. Hover the heart → it lights and beats until the pointer leaves; the label card shows *Cardiology · Not yet*.
3. Click the kidneys / abdomen / joints → their specialties are listed.
4. Choose *Skeleton*, then *Skin*, then *Organs* → the layer in front changes; the region list stays.
5. Tab to the choice → arrow keys move it (mirrored in Arabic); tab on to the region buttons → the organs light.
6. Head and neck → zoom; the choice disappears; Zoom out → it returns with the same choice; the opening motion replays.
7. Width ~390 px (device toolbar): the choice fits on one line; kidneys are easy to tap.
8. OS *reduce motion* on (Windows: Settings → Accessibility → Visual effects → Animation effects off) → nothing moves.
9. Site theme light and dark → the stage and figure look the same.
