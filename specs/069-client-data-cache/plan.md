# Plan — 069 client data cache

## Design

```
view ── useCachedQuery(key, fetcher, policy) ─┐
                                              ├─ strategies.ts (5 methods) ── store.ts (memory, per tab)
API helper ── api.get ── interceptors ── cachedAdapter (http.ts) ─┘                ▲
                                          │ routes.ts: listed reads → preset       │ changes.ts: writes → invalidate,
                                          └ network adapter (xhr/fetch)            └ BroadcastChannel to other tabs
```

- The cached adapter replaces the network adapter of the clinic `api` instance (`api/client.ts`), so the request and
  response interceptors (token refresh, branch / language headers, read retries, error envelope, events) run unchanged.
- Kept HTTP answers are the raw response text: each caller's `transformResponse` parses its own copy, so no screen can
  change another's data and the envelope is unwrapped once per caller.
- Key = `http|<org:user:support>|<branch>|<language>|<path>|<sorted params>`; the hook's key = `query|<same scope>|<key>`.
- No new dependency (a query library would add ~13 KB gzip to a first download that has a fixed budget).

## Constitution Check

- I/II (spec-driven, bilingual): no user-visible text added; the spec here cites the owner's request; no MVP rule changes.
- III (design system): no UI change.
- IV (API envelope, layering): unchanged; the cache sits under the one API client (`architecture.test.ts` still passes —
  no axios import outside `api/client.ts`).
- V (security): memory only, nothing in page storage (constitution: tokens and data never in page storage); tenancy by key and
  by forgetting on identity change; refusals never hidden; money never kept.
- VI (migrations): none. VII (tests first): store, strategies, routes, adapter, hook, page tests. VIII/IX: no server change.

## Risks

- Another user's edit of a catalogue reaches an open tab after at most 10 minutes (settings: 1 minute); the editor's own tabs
  see it at once. Acceptable for pick lists; money and records are not kept by default.
- Cached reads do not send `X-User-Active`; only catalogue reads are kept, so real input still renews the idle marker through
  every other request.
