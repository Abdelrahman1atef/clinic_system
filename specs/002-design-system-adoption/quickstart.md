# Quickstart: Validating Design System Adoption

## Prerequisites

```powershell
docker compose up -d
cd server; npm run dev          # API on :5000 (seeded admin@clinic.com / password123)
cd client; npm run dev          # Vite on :5173
```

## 1. Tokens, typeface, shell (SC-001, SC-005, SC-006, SC-007 — User Stories 1, 2, 5)

1. Open `http://localhost:5173/login`. DevTools → Network → filter "font": exactly **4** requests
   (`Cairo-Regular/Medium/SemiBold/Bold.ttf`) from `localhost:5173`. Elements → `body` computed
   `font-family` starts with `Cairo`.
2. Block network in DevTools, hard reload: the page renders with the fallback stack, no layout break.
3. Sign in. Measure: sidebar 264 px, header 64 px, content padding 30 px, card radius 14 px, table
   row 46 px (±2 px vs reference).
4. Switch to العربية: sidebar on the right, active-item bar on its inner edge, chevrons mirrored,
   patient numbers/phones left-to-right. Switch back.
5. Resize to 1024 px: dashboard stats grid shows 2 per row; patients table scrolls inside its card.
6. Tab through the sidebar, header and a form: every control shows the blue focus ring.
7. Windows Settings → Accessibility → turn off animation effects → reload: no ticket "print"
   animation, no transitions.

## 2. Primitive kit & gallery (SC-002, SC-004 — User Story 3)

1. Open `http://localhost:5173/dev/gallery` (signed in). Every component from
   `contracts/components.md` is present with all variants labelled; repeat in Arabic.
2. Modal: open → Tab cycles inside; Escape closes; click backdrop closes; focus returns to the
   opener; page behind does not scroll while open.
3. Toast: trigger 7 toasts — at most 5 visible, oldest dismissed first; click one to dismiss; they
   sit at the bottom-**end** corner (bottom-right in English, bottom-left in Arabic).
4. `cd client; npm test` → all suites green, including `gallery.test.ts`, `tokens.test.ts`,
   `design-system.test.ts`, and the unchanged page tests. Negative checks:
   - remove `Badge` from `Gallery.tsx` → `gallery.test.ts` fails naming `Badge`;
   - add `className="bg-blue-600"` to a page → `tokens.test.ts` fails naming the file;
   - add a raw `<button>` to a page → `design-system.test.ts` fails.

## 3. Existing screens (SC-001, SC-004 — User Story 4)

Walk in both languages: Login (ticket card; wrong password → banner; empty → inline errors),
Dashboard (4 stat cards), Patients (filter bar search, table card, empty state, view profile),
Add patient (inline field errors + banner; success navigates), Patient profile (detail card +
timeline / empty state), Admin users (Add user → modal; weak password → inline error inside modal;
success → toast + table refresh), Admin organisation (save → success alert).
`npm test` in `client/` passes with **zero edits** to `Login/AddPatient/PatientsList/PatientProfile`
test assertions (git diff on `src/test/pages/` shows no changed `expect(` lines).

## 4. Regression & hygiene

- `cd server; npm test` still green (no server changes expected — `git diff --stat -- server/` empty).
- `cd client; npm run build; npm run lint` clean (advisory warnings only).
- Bundle sanity: `dist/assets/*.css` contains `--color-primary` and `@font-face` for Cairo; no
  `IBM Plex`, no `bootstrap`.

## 5. Close-out

- Tick `phases.md` "Design system components" (remove the ⚠ about missing primitives).
- Update `CLAUDE.md` project structure (styles/, layout files, gallery route, new primitives).
- PR `002-design-system-adoption → master` (after PR #1 merges, or stacked).
