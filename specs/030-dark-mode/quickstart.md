# Quickstart: Dark Mode (030)

How to prove the feature works. Contracts: [api](contracts/api.md), [ui](contracts/ui.md); values:
[data-model](data-model.md).

## Prerequisites

```powershell
docker compose up -d                      # postgres + redis
cd server; npm run prisma:deploy; npm run seed; npm run dev      # API on :5000 (DEV_QUICK_LOGIN=true for one-click sign-in)
cd client; npm run dev                    # clinic app on :5173
cd admin;  npm run dev                    # console on :5174
```

## Automated checks (the local CI gate, constitution 1.4.2)

```powershell
cd packages/ui; npm test                  # tokens both themes, island parity, contrast pairs, theme.ts, theme-init.js, ThemeChoiceControl
cd client; npm test -- --maxWorkers=3; npm run lint; npm run build:check
cd admin;  npm test; npm run lint; npm run build
cd server; npx jest tests/users tests/platform/theme.test.ts tests/platform/routes.fixture.test.ts --maxWorkers=1 --forceExit
           npm run lint; npm run typecheck; node scripts/check-migration-safety.mjs
```

Expected: all green; the token test reports every colour token as dark-valued or same-in-both.

## Scenarios

1. **Switch in two clicks (US2, SC-002)** — clinic app, signed in: open the user menu → *Dark*. The page turns dark at
   once, no reload. Open a second tab of the app — it is dark too.
2. **Follows the account (US2, SC-004)** — sign in as the same user in another browser (or a private window): it opens
   Dark. Pick *Light* there; reload the first browser → Light.
3. **System (US2)** — pick *System*; switch the operating system between light and dark: the app follows within a
   second.
4. **No flash (US3, SC-003)** — choose Dark; DevTools → Network → *Slow 4G*, reload with the cache disabled: no white
   frame. Sign out: the sign-in page stays dark. Sign in as a user whose theme is Light: one switch to Light, no reload.
5. **Every page readable (US1, SC-001)** — in Dark, walk the main pages: dashboard, calendar, patient hub (every tab),
   visit (every step), invoices, payments, messages, segments, campaigns, reports, settings, help, dialogs, toasts,
   banners, the connection banner, the crash screen (`/dev/gallery` → crash sample). Repeat in Arabic.
6. **Light islands (US5, SC-005)** — in Dark: the tooth chart (basic and advanced) and legend, the perio exam graph and
   heat map, the perio comparison, a report bar chart and a research chart show their light colours on a light panel.
   Export a chart image and print a visit: identical to the Light theme output.
7. **Images (FR-020a)** — in Dark, open an X-ray or photo in the document viewer: the image is unchanged; the frame is
   dark.
8. **Support session (FR-014)** — console → clinic → *Start session* → *Open*; in the clinic tab change the theme: the
   view changes, no request to `/users/me/preferences` is sent; the staff member's theme is unchanged afterwards.
9. **Console (US4)** — console header → theme button → *Dark*: every console page dark; sign in from another browser →
   Dark; the platform audit log shows `auth.theme`.
10. **Gallery (US6)** — `/dev/gallery`: each component appears in a Light column and a Dark column.

## Recorded results

| Check | Result |
|---|---|
| Automated suites (2026-10-19) | **Server** 364 suites / 6 553 passed, 10 skipped (S3/MinIO-only, segmentation perf), 0 failed — one Jest process per folder, platform by file. **Clinic** 258 files / 2 594 passed (1 existing skip). **Console** 27 files / 223 passed. **Kit** 29 files, all green (tokens both themes, island parity, WCAG pairs, theme module, pre-paint script, switch control). Lint: warnings only, all in files this feature did not touch; typecheck clean in all four; builds green (clinic bundle 252.2 KB of 267 KB). Migrations: safety check OK for `20261019100000_platform_admin_theme`, drift check "No difference detected" on a shadow database. |
| Fix found by the gate | `server/scripts/check-migration-safety.mjs` read repo-root paths relative to `server/` (and found nothing from the root) — now `git diff --relative`. |
| First paint (headless local Chromium, built app via `vite preview`, throttled reload) | Stored dark / device light → dark; stored light / device dark → light; System / device dark → dark; System / device light → light; nothing stored / device dark → dark. Every recorded first frame had the expected `data-theme`, `color-scheme` and page colour (`rgb(11, 18, 32)` dark, `rgb(245, 247, 250)` light). |
| Manual walk (Dark, en + ar) | **Not done by the agent** — the Chrome extension was connected only to a remote macOS browser (CLAUDE.md: local Windows browser only). Owner item in `docs/status-report.md`. |
