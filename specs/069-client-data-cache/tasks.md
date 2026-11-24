# Tasks — 069

- [X] T001 Read rules, size the task (Lane 2: one workspace, no H-items), fetch, conflict check, branch `069-client-data-cache`.
- [X] T002 `client/src/api/cache/policy.ts` — strategies, presets, `choosePolicy`, `resolvePolicy`.
- [X] T003 `client/src/api/cache/store.ts` — memory store, scope, tags, volatile, LRU, keepFor, watchers, dedupe, change log.
- [X] T004 `client/src/api/cache/strategies.ts` — the five methods, connection-failure fallback, prefetch, stable keys.
- [X] T005 `client/src/api/cache/routes.ts` + `changes.ts` — listed reads, write tags, background writes, cross-tab changes.
- [X] T006 `client/src/api/cache/http.ts` + `client/src/api/client.ts` — cached adapter, token-claim identity, banner rule,
  forget on `clearSession`; `api/cache/index.ts` public face.
- [X] T007 `client/src/hooks/useCachedQuery.ts` — hook + `prefetchQuery`.
- [X] T008 `client/src/context/AuthContext.tsx` forgets on sign-out / expiry / support end; `client/src/test/setup.ts` resets per test.
- [X] T009 Tests: `src/test/api/cache/{policy,strategies,http}.test.ts`, `src/test/hooks/useCachedQuery.test.tsx`.
- [X] T010 `client/src/pages/PatientsList.tsx` on `useCachedQuery` (`list`) + test of the instant return.
- [X] T011 Client gate (typecheck, lint, 4 shards, build:check) recorded in quickstart.md.
- [X] T012 Docs: `docs/agents/recipes.md`, `phases.md` Phase 18, `specs/README.md`, `CLAUDE.md`, claude-queue-done entry.
- [ ] T013 Merge `--no-ff` into master and push both.
