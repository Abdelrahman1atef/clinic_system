# Medical rest recommendation availability in visit history

## Goal

Show the medical rest recommendation in the Documents action for each visit row in the encounter History panel, while keeping the visit header free of Documents actions. The row action indicates that a recommendation exists for that visit; issuance remains restricted to the assigned treating provider with provider and clinic licence numbers recorded.

## Performance approach

- Do not call `GET /encounters/:id/visit-documents` once per row. That creates an N+1 request pattern and makes the panel wait on multiple network round trips.
- Extend the existing paginated `GET /encounters?patient_id=…&take=…` response with one small boolean per row, included only when the caller can read visit documents.
- Use Prisma's nested relation projection with a filtered `visit_documents` relation, selecting only `id` and taking one row per encounter. This adds no network round trips and fetches at most one tiny relation row for each of the 20 paginated encounters.
- Do not load document bodies, letterheads, templates, or other patient data for this flag.
- The API returns at most the existing page size (20) and the current pagination model remains unchanged. “Show more” gets availability for only the next page.
- Hide the item when the caller lacks Visit Documents Read. Keep server-side issue checks authoritative; the menu flag is a presentation hint only.

## Implementation steps

1. Gate the additional projection from the existing route permission result rather than adding a client request flag.
2. Add a filtered Prisma relation selection for `medical_rest_recommendation`, selecting only `id` with `take: 1`; serialize its presence as `rest_available`.
3. Serialize the boolean as `rest_available` on each encounter list item, and extend the client type.
4. In `PatientVisitHistory`, pass each row’s own `rest_available` to `DocumentsMenu`. Do not special-case only the current visit. Keep the compact action in the table row and no Documents button in the visit header.
5. Remove page-level one-encounter availability state/request if it is no longer needed. Keep the single encounter visit-document request only for the open document dialog itself.
6. Add focused tests for mixed availability across rows, pagination/show-more, no per-row network requests, permission-hidden menu, and the treating provider issuing for their own historical visit while a different provider is refused.

## Verification and acceptance

- The History table shows the rest recommendation menu item for every visit row, including older visits, when the caller has Visit Documents Read. The server continues to enforce treating-provider and licence requirements at issue time.
- The visit header has no Documents menu button.
- Loading the History page makes no additional document-list requests per row; query count stays constant with page size.
- Existing encounter list latency and selected columns remain within their current budget; inspect `EXPLAIN (ANALYZE, BUFFERS)` on the disposable database with a populated patient history if query shape changes.
- Run focused encounter history and visit-document server/client suites, then client typecheck and server typecheck.

## Open policy detail

The product spec now makes the recommendation available in any clinic country. Do not label it statutory sick leave; its fixed wording remains explicit that it grants no statutory leave or sick pay.
