# 069 — Client data cache

Owner request (2026-11-24, verbatim): "prepare the system for full cacheing to rediuce the time , make helper to select from
it what it the best method to featch the data for view if cach frist or network frist or any other cacheing methods can use".
Lane 2: one workspace (`client/`), no server, migration, permission, money rule, session rule or security control changes.
No MVP behaviour changes: the API decides every answer as before; the client only stops asking again for an answer it already
holds while the answer's policy says it is still good. Roadmap: phases.md Phase 18.

## User stories

1. EN: As a receptionist, dialogs that need the price list, the doctors, the rooms or the catalogues open at once after the
   first time, instead of waiting for the same list again. AR: بصفتي موظف استقبال، تُفتح النوافذ التي تحتاج قائمة الخدمات
   أو الأطباء أو الغرف فوراً بعد أول مرة بدلاً من انتظار القائمة نفسها كل مرة.
2. EN: As a doctor going back from a patient's file to the patients list, the list I left is on screen at once and refreshes
   itself behind. AR: عند الرجوع من ملف المريض إلى قائمة المرضى تظهر القائمة فوراً وتتحدث في الخلفية.
3. EN: As a developer, I pick the fetching method for a view by naming a preset or describing the data, and a helper tells me
   which method fits and why. AR: بصفتي مطوراً، أختار طريقة جلب البيانات للشاشة باسم جاهز أو بوصف البيانات، وتختار الأداة
   الطريقة المناسبة مع السبب.

## Functional requirements

- FR-001: Five fetching methods — `network-only`, `network-first` (the last answer only when the service is unreachable),
  `cache-first`, `stale-while-revalidate`, `cache-only` — shared by the API client and the view hook (`api/cache/strategies.ts`).
- FR-002: Named presets `reference`, `settings`, `record`, `list`, `live`, `money`, `oneOff`, and `choosePolicy(traits)` that
  picks one from how often the data changes, what a stale answer costs and whether it is a one-off read, with a reason
  (`api/cache/policy.ts`). Money and anything a decision is taken on are never kept (`network-only`).
- FR-003: The API client keeps, by itself, only the reads listed in `api/cache/routes.ts` — catalogues and clinic set-up.
  Patient records, appointments, visits, money, reports, files, notifications and sign-in are never kept by default; a test
  fails if one is listed. Any read may opt in or out per call (`cache: <preset | policy | traits | false>`); `fresh=true`
  and non-JSON reads (files) always go to the network.
- FR-004: Kept answers live in memory only, per tab — never in page storage. Every key carries the clinic, the person and the
  support session (from the access token's claims), the active branch and the language; a change of clinic or person forgets
  everything; sign-out, an ended session or support session forgets everything.
- FR-005: A successful write (or one whose outcome is unknown because the service was unreachable) marks stale the answers of
  its resource and of resources built from it (users → providers, branches → providers, ...); a non-background write also marks
  every volatile answer (lists, records) stale. Background saves (preferences, read marks, crash reports, print records, chat,
  sign-in) mark only their own resource. The development clock forgets everything. The change reaches the person's other tabs
  of the same clinic (tags only, never data).
- FR-006: An answer that was on its way while a change touched it is stored as already stale; requests for the same key at the
  same time share one network call; at most 300 answers / about 8 MB are kept (least recently used first) and none longer than
  its policy's `keepFor`.
- FR-007: Only a network answer clears the connection banner; a kept answer says nothing about the service; an answer shown
  because the service was unreachable keeps the banner up. Refusals (401, 403, 404, 409, 422 ...) are never hidden behind a kept
  answer.
- FR-008: `useCachedQuery(key, fetcher, { policy, tags, enabled })` gives `data`, `error`, `loading` (nothing to show yet),
  `refreshing`, `source`, `stale`, `refresh()`; shows a kept answer on its first render when the policy allows; asks again when
  a change touches its tags (or any change for a volatile policy), when it comes back into view past freshness, and on
  `refresh()`. `prefetchQuery` warms a key. The patients list uses it with the `list` preset.

## Success criteria

- SC-001: Opening a dialog that reads a listed catalogue a second time within its freshness makes no request.
- SC-002: Returning to the patients list within 15 s shows it without a request and without a loading row.
- SC-003: Two clinics, two people, two branches or two languages never share an answer (test).
- SC-004: The full client gate is green and the first download stays within its budget.
