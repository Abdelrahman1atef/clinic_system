# Quickstart: validate text suggestions (040)

## Prerequisites

- `docker compose up -d` (Postgres 5433, Redis 6379); `cd server && npm run prisma:deploy && npm run db:roles`.
- API and clinic app running; restart the API once so `provisionAllOrganizations` seeds the starter suggestions of the
  existing clinics.

## Check the data

1. `SELECT context, language, count(*) FROM text_suggestions WHERE user_id IS NULL GROUP BY 1, 2` → 14 contexts × 2
   languages, 6–8 each, for every clinic.
2. Restart the API again → the counts do not change.
3. `node dist/cli/rls-check.js` → `text_suggestions` is under a forced policy.

## Scenarios

1. **Insert (doctor)** — open a visit → *Suggestions* beside *Chief complaint* → click two suggestions → *Done*: the
   field holds both sentences on two lines (3 clicks, no typing — SC-001). Click inside the text, open again, pick one →
   it goes in at the cursor. Search `مضغ` → only matching suggestions remain.
2. **Inside a dialog** — *Add procedure* → *Suggestions* beside *Notes* → type in the search box and press Enter → the
   procedure form is not submitted; pick a suggestion → *Done* → the procedure dialog keeps all its values.
3. **Mine** — type a long examination note → *Suggestions* → *Save current text as my suggestion* → title = first
   line → *Save*: it shows under *Mine*. Sign in as another doctor → not listed. Edit its title, delete it.
4. **Admin** — as the Owner: *Administration → Text suggestions* → *Chief complaint*, *English* → *Add* → *Move up*
   to the top → deactivate another → the visit dialog shows the new one first and not the deactivated one. As a
   receptionist: no menu item; `/admin/text-suggestions` redirects.
5. **Arabic** — switch to Arabic: button *اقتراحات*, dialog and page right to left, Arabic suggestions first.
6. **Read-only** — in a support session (read-only): suggestions insert; *Save* is refused with the read-only message.

## Automated checks

- Server: `tests/text-suggestions/*`, `tests/migrations/text-suggestions-grants.test.ts`, `tests/rbac/matrix.test.ts`,
  `tests/architecture/*`, `tests/rls/contract.test.ts`, `tests/locales`, `tests/config`.
- Client: `src/test/components/text-suggestions/*`, `src/test/pages/AdminTextSuggestions.test.tsx`, wired pages /
  components, `locales`, `tokens`, `design-system`, `architecture`, `permission-labels`, `help`; kit `Textarea` test.

## Recorded results

| Check | Result |
|---|---|
| Automated suites (2026-10-23) | server 84 suites / 2 669 tests on `clinic_system_040_test` (Redis 11), one jest process at a time: `tests/text-suggestions` 4 / 22, migration grant replays (040 + derm, communication, discount, subscription, commerce) 6 / 15, architecture 23 files one by one / 481 (auth-matrix 340), rbac 5 / 1 620 (matrix 1 579), isolation 2 / 32, rls 1 / 10, tenancy 3 / 61, config 7 / 70, locales 1 / 5, audit 5 / 51, organizations 3 / 9, modules 11 / 115, entitlements 3 / 26, support-sessions 3 / 77, tenant-export 1 / 13, tenant-deletion 1 / 17, clinical-catalog + communication seed 2 / 12, platform provision 1 / 14, signup 2 / 19 — all green. Server typecheck and lint clean (two old warnings elsewhere), `check-migration-safety` OK, `prisma migrate diff` no difference. Clinic 288 files / 2 811 tests (1 existing skip) in two single-worker runs; kit 31 / 214; clinic typecheck clean, lint warnings only (the codebase's usual `set-state-in-effect`), `build:check` 265.5 / 267 KB (264.2 before 040; the dialog is a lazy chunk of 2.2 KB). Red runs: server and client failed at compile before the build |
| Browser walk | not run by the agent (the main tree's live walk was in use); scenarios 1–6 above are for the owner / main session |
