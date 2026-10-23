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
| Automated suites | (filled at the gate) |
