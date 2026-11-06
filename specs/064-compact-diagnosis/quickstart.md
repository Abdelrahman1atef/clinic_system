# Validation guide — 064

## Current evidence

- Prepared 2026-11-03 on branch `064-compact-diagnosis`, based on `origin/master` `29b1a413`.
- Owner clarified company subscription as «اتفاق خصم للشركة»; mapped to existing `discount` coverage.
- Old overlapping `bugfix/audit-c2-clinical` is merged. Remaining overlaps: 063 edits MVP/global feature docs/locales;
  audit-f2 edits locales. Application code has not been changed.
- New preliminary 064 regression cases written, not run. Existing 051 layout cases intentionally retain current
  expectations until the presentation amendment; update them during implementation after observing the new failures.
- Test window is closed at preparation time (11:10 Cairo). AGENTS.md §3 permits heavy checks again at 18:00 Cairo,
  19:00 Riyadh on 2026-11-03. No runner, typecheck, build, browser walk or dev server started.
- Red: not observed. Green: not observed. Typecheck/lint/shards/budget: not run. Browser: not checked.
- `git diff --check`: passed on the preparation diff, 2026-11-03. Four preliminary regression cases are present;
  no runtime result is claimed.

## Prerequisites

Resolve document/translation overlaps; apply the MVP presentation amendment and unchecked roadmap/index entry.
Confirm the test window is open before every heavy command. On Windows check existing runners:

```powershell
Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'jest|vitest|playwright' }
```

One test process at a time. Check the Cairo day/time independently of the host timezone. Never run the full gate
concurrently with another agent or the owner's test runner.

## Tests first

From `client/`, after the window opens:

```powershell
npx vitest run src/test/pages/Encounter.051.test.tsx --maxWorkers=1 -t '064 compact diagnosis'
```

Record failures against current application code before implementing. Add the remaining acceptance cases from
`tasks.md` T010–T011, observe their failures and then implement. Run affected page/context/intake/strip/image suites
to green, including current stale-write and assistant permission coverage.

## Full client gate

From `client/`, serially:

```powershell
npm run typecheck
npm run lint
npx vitest run --maxWorkers=1 --shard=1/4
npx vitest run --maxWorkers=1 --shard=2/4
npx vitest run --maxWorkers=1 --shard=3/4
npx vitest run --maxWorkers=1 --shard=4/4
npm run build:check
```

Record exact counts and command outcomes here before merge. No server gate is currently applicable; re-size if a server
change becomes necessary. No test result may be inferred from source inspection.

## Browser scenarios

Local development only; no port sharing and API connected as clinic_app. Check EN/AR, both themes and 390/1366 px.

1. Open a visit with a stored photo; confirm photo once, identity once, clinical alerts and running courses retained.
2. Repeat male/female/other/unknown fallback and unreadable photo. Long names/identifiers must not stretch the screen.
3. Null coverage = Cash; discount = recorded percentage, including company-negotiated discount, without invented company
   identity; insurance = recorded company/status. Confirm no policy action for Cash/Discount.
4. Open policy details (1 click), read identifiers/expiry/copays, close (1 click) and confirm focus returns. Expired
   insurance retains its warning. A separately cash-billed invoice retains its existing cash route/status.
5. With no Patients Read, confirm no extra patient/coverage requests. Simulate failed reads: no fabricated Cash value.
6. Compact intake retains values/units/BMI and record/edit; notes and recorder metadata are reachable. No duplicate
   intake summary or second editor. On desktop complaint/signs/diagnosis share a row; notes follow below.
7. Type notes, switch panel and language, return: text remains. Check assistant restrictions, completed/cancelled visits
   and existing stale-write recovery. No unexpected save/write is issued by reading context or opening policy details.

## Observed (2026-11-06)

- **Red:** on master the four new 064 cases of `client/src/test/pages/Encounter.051.test.tsx` failed (the feature was not built) and the other 15 passed (run by the planner, 2026-11-05).
- **Green, client:** typecheck 0; the affected files 37 / 456 tests; the four shards 787 (1 skipped) / 920 / 1081 / 747 passed; `build:check` 239.8 of 267 KB.
- **Green, server (User Story 4):** `tests/encounters/record-before-services.test.ts` 12/12 (the setting, each missing part, a blank complaint, a chronic condition, the seeded sign, creation-only, stacking with
  `services_need_diagnosis`, older services); `clinical-catalog` seed tests 11/11; the encounters, organizations, clinical-catalog, architecture, rbac-matrix and audit-registry files green.
- **Not checked:** the 390 / 1366 px, Arabic / English, light / dark browser walk (T020) - it belongs to the Phase 6 walk.

### User Story 4 (the required-entries rule) by hand

8. Turn on *Services need the consultation record* in Clinic settings (Owner). Open a visit with nothing recorded: *Add procedure* is disabled and the Services section lists the missing parts.
9. Write the complaint, add a sign (or *No signs or symptoms*), then a diagnosis: each part disappears from the list; *Add procedure* turns on after the third.
10. Turn the setting off: the reminder and the lock are gone; services recorded earlier are unchanged.
