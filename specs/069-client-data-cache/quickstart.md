# Quickstart — 069 client data cache

## Use it

- A view: `useCachedQuery(['patient', id], () => patientsApi.get(id), { policy: 'record', tags: ['patients'] })`.
- Not sure which method? `choosePolicy({ changes: 'often', staleRisk: 'low' })` → `{ preset: 'list', policy, reason }`, or pass
  the traits straight as `policy`.
- One call: `api.get(url, { cache: 'list' })`; never keep: `cache: false`.
- A read every screen repeats (catalogue / set-up only): add it to `CACHED_ROUTES` in `client/src/api/cache/routes.ts`.
- Developer console: `cacheStats()` from `api/cache` shows entries, size and requests on their way.

## Gate (2026-11-24, branch `069-client-data-cache`)

| Command | Result |
|---|---|
| `npm run typecheck` (client) | exit 0 |
| `npm run lint` (client) | 0 errors; only warnings that were already there, none in the new files |
| `npx vitest run --maxWorkers=1 --shard=1/4` | 105 files, 884 passed, 1 skipped |
| `--shard=2/4` | 105 files, 1,015 passed |
| `--shard=3/4` | 104 files, 1,155 passed |
| `--shard=4/4` | 104 files, 837 passed |
| `npm run build:check` | first download 240.4 KB gzip of the 267 KB budget; initial-contents check passed |
| After the last two fixes: `src/test/api`, `src/test/hooks`, `PatientsList`, `context`, `architecture` | 19 files, 139 passed; typecheck, lint and build:check again green |

New tests: `src/test/api/cache/{policy,strategies,http}.test.ts`, `src/test/hooks/useCachedQuery.test.tsx`, the instant return in
`src/test/pages/PatientsList.test.tsx`. Not touched: server, admin, landing, packages/ui (no gate rows for them).

Not checked in a browser (dev servers not started in this session).
