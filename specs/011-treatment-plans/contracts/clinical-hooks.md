# Contract: clinical plugin seam v2 (`server/src/shared/clinical-hooks.ts`)

Research [R2–R4](../research.md). Extends the 010 seam without breaking dental: every new field is
optional for existing handlers; dental's handlers keep their behaviour except the kind fallback (FR-018).

## Context types (additions in **bold**)

```ts
interface EncounterContext { id; patient_id; branch_id; status; **encounter_date: Date** }

interface ProcedureContext {
  id; service_id; status; tooth_number; tooth_surface; performed_at;
  **planned_procedure_id: string | null;**   // as stored on the procedure (the doctor's request)
  **treatment_plan_id: string | null;**      // as derived (never client-supplied)
}

interface BeforeProcedureSaveContext {
  actor; encounter; dental?; tooth_number; tooth_surface; existingProcedure?;
  **planned_procedure_id: string | null;**   // requested value after this write (unchanged → existing)
  **status: 'completed' | 'cancelled';**     // status after this write
}

**interface ProcedureDerivations {**
**  treatment_plan_id?: string | null;**       // written to procedures.treatment_plan_id
**  planned_kind?: DentalProcedureKind | null;** // FR-018 fallback for the tooth-procedure kind
**}**

interface ProcedureSavedContext {
  actor; encounter; procedure; dental?;
  **previous?: ProcedureContext | null;**    // row before an update (null on create)
  **derived: ProcedureDerivations;**
}

**interface EncounterCancelledContext { actor; encounter }**

interface ClinicalHooks {
  onEncounterOpened?(ctx): Promise<void>;
  beforeProcedureSave?(ctx): Promise<void | ProcedureDerivations>;   // may now return derivations
  onProcedureSaved?(ctx): Promise<void>;
  **onEncounterCancelled?(ctx: EncounterCancelledContext): Promise<void>;**
}
```

## Runners

| Runner | Behaviour |
|---|---|
| `runBeforeProcedureSave(ctx)` | awaits every handler in registration order; an `AppError` aborts the write; **returns** the merged derivations (later keys win; none registered → `{}`) |
| `runProcedureSaved(ctx)` | unchanged: catch + log per handler |
| **`runEncounterCancelled(ctx)`** | catch + log per handler (`clinical-hook:onEncounterCancelled failed`) |

## Encounter service changes (`encounter.service.ts`)

1. `addProcedure` / `updateProcedure` pass `planned_procedure_id` (body value, or the existing one when
   absent on update) and the resulting `status` to `runBeforeProcedureSave`, then write
   `treatment_plan_id: derived.treatment_plan_id ?? null` (the body's `treatment_plan_id` is dropped from
   `PROCEDURE_CREATE_FIELDS` / update picks).
2. After the write, `runProcedureSaved({ …, previous: <before-state on update>, derived })`.
3. `cancelEncounter` calls `runEncounterCancelled({ actor, encounter })` after the status write and
   cache invalidation.
4. Encounter contexts carry `encounter_date`.

## Treatment-plan handlers (`treatment-plan.hooks.ts`)

| Hook | Does |
|---|---|
| `beforeProcedureSave` | `validatePlannedLink(ctx)` — four branches evaluated **in this order**, first match wins (`previousLink` = `existingProcedure?.planned_procedure_id ?? null`, `requested` = `ctx.planned_procedure_id`):<br>1. `encounter.status === 'cancelled'` → no checks; `{ treatment_plan_id: existing value }` (a cancelled visit never completes an item).<br>2. `requested` is null: if `previousLink` was non-null (the link is being **cleared**) the caller needs `treatment_plans:write` (else 403 `errors.plan_link_forbidden`); → `{ treatment_plan_id: null }`. A procedure that never had a link needs no permission (standalone — FR-031).<br>3. `requested === previousLink` (the link is **unchanged** — a notes edit on a linked procedure, a cancel, or a re-completion `cancelled → completed`) → **no permission check and no refusal**; `{ treatment_plan_id: item's plan id, planned_kind: item.dental_kind }` when the item exists in the org, else `{ treatment_plan_id: null }`. Whether anything completes is decided by the reconcile (below): an item that is no longer linkable (plan not accepted/in_progress, or item not open) leaves the link **inert** — the save succeeds and nothing completes.<br>4. Otherwise (a **new or different** link, whatever the procedure's status): caller holds `treatment_plans:write` (`permissionService.effectivePermissions`) else 403 `errors.plan_link_forbidden`; item exists in the org (else 404 `errors.planned_procedure_not_found`); then, in order, it belongs to `encounter.patient_id`, its plan is accepted/in_progress, and it is open (planned/scheduled — a completed item is already linked) → else 409 `errors.planned_procedure_not_linkable` with `details.reason` = `other_patient` / `plan_state` / `not_open`; returns `{ treatment_plan_id, planned_kind: item.dental_kind }`. A cancelled procedure given a new link is validated the same way but completes nothing. |
| `onProcedureSaved` | `reconcileProcedureLink(procedure, previous, encounter)` (R4): revert any item whose `procedure_id` is this procedure when it is cancelled or points elsewhere (reopen, or → `cancelled` in a closed plan — FR-015 exception); complete the named item only when the procedure is completed, the encounter is not cancelled, **the item is open and its plan is accepted/in_progress** (otherwise the link stays inert — nothing completes, nothing is refused). One locked transaction per affected plan; automatic changes audited (R11); `invalidatePatient` when anything changed. |
| `onEncounterCancelled` | Reverts every item whose `procedure_id` belongs to a procedure of the encounter — reopened, or cancelled in a closed plan (FR-015 exception) — in a locked transaction per plan, audited, `invalidatePatient`. |

## Dental handler change (`dental.service.ts reconcileProcedure`)

Kind = `dental.kind` → stored kind → **`derived.planned_kind`** → service `dental_kind` → `other`.
No other dental behaviour changes (extraction/implant rule, conditions, soft removal).
