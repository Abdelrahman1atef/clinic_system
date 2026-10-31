# Feature 059 — A doctor reopens their own finished visit

**Branch**: `059-doctor-reopen-visits` · **Lane**: 3 (H1 §9 rules 9 / 25 and the §20 note on reopening) — owner "go"
2026-10-30. **Status: decided by the owner in the chat; the implementer writes plan/tasks and builds it; merge only on
"merge".** MVP **v1.59** (version = feature number). Independent of 054–058 (touches `encounter.service` reopen only — merge conflicts
with 054 are small and textual).

## Owner request and decision (2026-10-30, verbatim)

> "is in plam if the visit finished the doc can reopen to change or update or add tretmint or sevice"
> Decision (asked: same day / 24 hours / always / keep as now): **"Always"**.

## Today (v1.53)

`POST /encounters/:id/reopen` needs Encounters Update with **full** scope (`encounter.service reopenEncounter`:
`if (scope !== 'all') throw forbidden`) — the Owner and the Admin only (§9 rules 9, 25; v1.50: "a doctor's *Closed* visits list
offers no reopen"). A reopened visit goes back to In progress, records `reopened_at` / `reopened_by`, shows *Edited after
completion*, leaves its appointment Completed, and work added after it is billed on a supplementary invoice (§12 rule 39).

## Where it is enforced today (checked in the code, master dcedeb9b)

- Server: `server/src/modules/encounter/encounter.service.ts` `reopenEncounter` — `if (scope !== 'all') throw forbidden('errors.forbidden')`;
  route `encounters.post('/:id/reopen', requirePermission('encounters', 'update'), …)` in `encounter.routes.ts`.
- Client: `client/src/pages/Encounter.tsx` — the *Reopen* button shows only when `encounter.status === 'completed' &&
  canFully('encounters', 'update')` (comment "013 B009-2: reopening needs the full-scope grant").
- Test that encodes today's rule: `server/tests/encounters/workflow.test.ts` "reopen is owner/admin only (full scope); a doctor
  with own scope gets 403…" — update it to the new rule (own visit allowed, another doctor's visit 404).

## Change

- **FR-001** A holder of Encounters Update with **own** scope (the Doctor) may reopen a **completed** visit **whose provider
  is themselves**, at any time ("Always"). Another doctor's visit → 404 as today's own-scope reads; a cancelled visit → 409 as
  today. Full-scope holders (Owner, Admin) keep reopening any visit. The Assistant (no Encounters Update) cannot.
- **FR-002** Everything else of §9 rule 25 is unchanged: In progress again, `reopened_at` / `reopened_by` = the doctor,
  *Edited after completion* on the visit page, the visit lists and the timeline; appointment stays Completed; every reopen
  audited (the audit log keeps each one); closing it again sets the end time; new services after the reopen go on the
  supplementary invoice (§12 rule 39) — an issued invoice is never edited silently.
- **FR-003** Client: *Reopen visit* on the doctor's own completed visit (visit page header actions, with the existing
  confirmation that names the supplementary-invoice effect) and on the doctor's *Closed visits* rows (Today board / waiting
  table *Closed visits* filter — §8 rule 27 v1.49): one click + confirm. Shown only when the API would allow it (own visit,
  Encounters Update). en + ar.
- **FR-004** Spec amendment: §9 rule 9 ("unless an Owner or Admin (full scope) reopens it" → "unless its own doctor, or an
  Owner or Admin, reopens it"), rule 25, the v1.50 sentence about the *Closed* list, §20 note for Encounters Update (a), §21
  Encounter 2.

## Success criteria

- **SC-001** Doctor A reopens their own completed visit from the visit page and from *Closed visits* → In progress, marked,
  audited; adds a service → after closing, it is on a supplementary invoice, the issued one unchanged.
- **SC-002** Doctor A on Doctor B's visit → 404; Assistant → 403; Owner/Admin unchanged; cancelled visit → 409.
- **SC-003** Existing reopen tests (`server/tests/encounters/reopen-keeps-appointment.test.ts` and the supplementary-invoice
  tests) stay green; the test that asserted a doctor gets 403 is updated to the new rule, named in the commit.

## Out of scope

A time limit (the owner chose "Always"); reopening another doctor's visit; editing a closed visit without reopening it.
