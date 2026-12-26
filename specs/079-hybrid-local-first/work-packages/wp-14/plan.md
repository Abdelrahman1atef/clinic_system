# WP-14 | T092 · Plan

Companion to [`spec.md`](spec.md) and [`tasks.md`](tasks.md). This plan covers the audit and the contract T092 owns; the Windows-native work it feeds is T093 to T097 and is planned with them.

## Approach

Four changes, in the order the risk runs: the page a client asks for, the text that may leave the app, the dimension that decides what a person is told, and the contract the native surface consumes. Each is small enough to review on its own and none of them requires a rewrite - the module is 819 lines and the schema row is right.

1. **Stable paging first**, because it is a defect in a shipped contract and the fix changes what a client may assume. A keyset cursor over `(created_at, id)`, `unread` demoted from ordering to filter, the offset kept for one release with its lossiness documented. The client's unread-first presentation is untouched: it sorts the page it already has.
2. **Redaction before delivery**, because a privacy rule that arrives after the native surface exists is a rule that was already broken once. A redaction function over the resolved values, and a test that fails when a natively deliverable event's `params` gain a patient-bearing key.
3. **The preference dimension**, defaulting to enabled, with the switchable set decided by the notification's type. Blocked on the owner's answer in `spec.md` §6 before the surface is built; the dimension itself is additive either way.
4. **The delivery contract**, as a document and a typed shape rather than code: what a native surface is handed, and what it is never handed.

## Order and dependencies

`T092-01` (cursor) and `T092-02` (redaction) are independent and can run together. `T092-03` (preferences) waits on the owner decision in `spec.md` §6. `T092-04` (the delivery contract) is documentation and waits on nothing. `T092-05` (the audit's own completeness) runs last, because it checks the other four against the requirements.

## What could go wrong

- **A client that pages by offset breaks.** Mitigated by keeping `skip` for one release and returning the cursor beside it; the installed app keeps working and the next release removes the lossy path with a note in the changelog.
- **A preference default flips what a user receives.** Mitigated by defaulting to enabled and by a test that a user with no preference rows receives exactly what they receive today.
- **Redaction removes something a clinician needed.** It removes it only from the native surface; the in-app text is unchanged, and the action URL still opens the record behind the session.
- **The owner decides the switchable set differently from the recommendation.** The type-based rule absorbs either answer without a redesign: the set is data, not code paths.

## Rollout and rollback

Additive migrations only, and each child is independently revertible: drop the cursor (the offset still works), drop the preference table (defaults are "enabled", which is the current behaviour), remove the redaction function (the in-app text never used it). The cursor's removal is the only one with a client-visible cost, which is why it ships last in the release note and not first.

## Evidence

Each child names its `EV-T092-nn-*` record in `tasks.md`. NOTIFY-01 to NOTIFY-03 are the suites this task contributes to; T093 to T097 carry NOTIFY-04 to NOTIFY-09. No execution is authorized by this plan: OD-40 approves the automated method only, and the native surfaces need hardware the plan does not assume.
