import type { $Enums, Prisma } from '@prisma/client';
import { logger } from '../config/logger';

/** Spec research R1 — plugin seam between the 009 clinical engine and feature modules (e.g. dental,
 * treatment-plan) without either importing the other. Before-hooks may reject the write (nothing
 * persisted yet); after-hooks run against already-committed state and must never fail the parent
 * request. Extended by 011 (research R2) without breaking 010: every new field is optional for
 * existing handlers. */

export interface ActorContext {
  id: string;
  organization_id: string;
  branch_id: string;
}

export interface EncounterContext {
  id: string;
  patient_id: string;
  branch_id: string;
  status: string;
  /** 011: the completion date passed to a linked planned item (spec US3-1). */
  encounter_date: Date;
}

export interface ProcedureContext {
  id: string;
  service_id: string | null;
  status: string;
  tooth_number: number | null;
  tooth_surface: string[];
  performed_at: Date;
  /** As stored on the procedure — the doctor's requested link (011 research R3). */
  planned_procedure_id: string | null;
  /** As derived — never client-supplied (011 research R2). */
  treatment_plan_id: string | null;
}

export interface EncounterOpenedContext {
  actor: ActorContext;
  encounter: EncounterContext;
}

export interface BeforeProcedureSaveContext {
  actor: ActorContext;
  encounter: EncounterContext;
  dental?: Record<string, unknown> | null;
  tooth_number: number | null;
  tooth_surface: string[];
  existingProcedure?: ProcedureContext | null;
  /** 021 US6: the service after this write (unchanged -> the existing value) — the fallback of the work's kind. */
  service_id?: string | null;
  /** Requested value after this write (unchanged -> the existing value) — 011 research R2/R3. */
  planned_procedure_id: string | null;
  /** Status after this write — 011 research R3 (a cancelled encounter never completes an item). */
  status: 'completed' | 'cancelled';
}

/** What a `beforeProcedureSave` handler may return to steer the write (011 research R2). */
export interface ProcedureDerivations {
  /** Written to `procedures.treatment_plan_id`. */
  treatment_plan_id?: string | null;
  /** FR-018 fallback for the tooth-procedure kind. */
  planned_kind?: $Enums.DentalProcedureKind | null;
  /** 021 US6 (MVP v1.16 §10 rule 19): translation keys of contradictions the save goes through with — every
   * handler's are kept, in registration order. */
  warnings?: string[];
}

export interface ProcedureSavedContext {
  actor: ActorContext;
  encounter: EncounterContext;
  procedure: ProcedureContext;
  dental?: Record<string, unknown> | null;
  /** Row before an update (011 research R2); null on create. */
  previous?: ProcedureContext | null;
  /** Merged result of every `beforeProcedureSave` handler (011 research R2); `{}` when none returned one. */
  derived: ProcedureDerivations;
}

export interface EncounterCancelledContext {
  actor: ActorContext;
  encounter: EncounterContext;
}

/**
 * 052 (MVP v1.50 §12 rule 19): the visit is about to be cancelled — inside the cancel's own transaction (`tx`), so a handler that
 * refuses (an `AppError`) rolls the cancel back, and the rows it locks stay locked until the cancel commits.
 */
export interface BeforeEncounterCancelContext {
  actor: ActorContext;
  encounter: EncounterContext;
  tx: Prisma.TransactionClient;
}

/** 022 research R4: the visit was just completed (saved, appointment moved). */
export interface EncounterCompletedContext {
  actor: ActorContext;
  encounter: EncounterContext;
}

/**
 * v1.63.8 (spec §12 rule 44): a procedure save that changes a locked field or cancels the procedure, asked inside the save's own transaction (`tx`) so billing can lock the
 * procedure's invoices and refuse the change while the procedure is billed. `changes` names what the write touches among: service, tooth, surfaces, quantity, price,
 * discount, cancel (never empty here - a save that touches none of them does not ask).
 */
export interface GuardProcedureChangeContext {
  tx: Prisma.TransactionClient;
  actor: ActorContext;
  procedure: { id: string; planned_procedure_id: string | null; status: string };
  changes: string[];
}

export interface ClinicalHooks {
  onEncounterOpened?: (ctx: EncounterOpenedContext) => Promise<void>;
  beforeProcedureSave?: (ctx: BeforeProcedureSaveContext) => Promise<void | ProcedureDerivations>;
  /** v1.63.8 (spec §12 rule 44) - inside the procedure write's transaction; an AppError thrown here rolls the write back. */
  guardProcedureChange?: (ctx: GuardProcedureChangeContext) => Promise<void>;
  onProcedureRemoved?: (ctx: GuardProcedureChangeContext) => Promise<void>;
  onProcedureSaved?: (ctx: ProcedureSavedContext) => Promise<void>;
  /** 011 research R2 — reverts planned-item links on cancel (spec US3-6, M3). */
  onEncounterCancelled?: (ctx: EncounterCancelledContext) => Promise<void>;
  /** 052 (MVP v1.50 §12 rule 19) — may refuse a visit's cancel (billing: an issued invoice not fully credited). */
  beforeEncounterCancel?: (ctx: BeforeEncounterCancelContext) => Promise<void>;
  /** 022 research R4 — runs after a visit is completed; the returned object (e.g. `{ invoice_id }`) is merged into the
   * completion response. A failure is logged and never undoes the completion. */
  onEncounterCompleted?: (ctx: EncounterCompletedContext) => Promise<void | Record<string, unknown>>;
}

const registered: ClinicalHooks[] = [];

export const registerClinicalHooks = (hooks: ClinicalHooks): void => {
  registered.push(hooks);
};

/** Before-hook: awaits each handler in order; an AppError thrown here propagates (nothing written yet). */
export const runEncounterOpened = async (ctx: EncounterOpenedContext): Promise<void> => {
  for (const hooks of registered) {
    if (hooks.onEncounterOpened) {
      try {
        await hooks.onEncounterOpened(ctx);
      } catch (error) {
        logger.error('clinical-hook:onEncounterOpened failed', { encounter_id: ctx.encounter.id, error });
      }
    }
  }
};

/** Before-hook: an AppError thrown here propagates and aborts the procedure write. Returns the merged
 * derivations of every handler (later keys win, `warnings` add up; none registered -> `{}`) — 011 research R2. */
export const runBeforeProcedureSave = async (ctx: BeforeProcedureSaveContext): Promise<ProcedureDerivations> => {
  let derived: ProcedureDerivations = {};
  for (const hooks of registered) {
    if (hooks.beforeProcedureSave) {
      const result = await hooks.beforeProcedureSave(ctx);
      if (result) {
        const warnings = [...(derived.warnings ?? []), ...(result.warnings ?? [])];
        derived = { ...derived, ...result, ...(warnings.length ? { warnings } : {}) };
      }
    }
  }
  return derived;
};

/** v1.63.8 - guard inside the write's transaction: awaits each handler in order; an AppError thrown here propagates and nothing is written. */
export const runGuardProcedureChange = async (ctx: GuardProcedureChangeContext): Promise<void> => {
  for (const hooks of registered) {
    if (hooks.guardProcedureChange) await hooks.guardProcedureChange(ctx);
  }
};

export const runProcedureRemoved = async (ctx: GuardProcedureChangeContext): Promise<void> => {
  for (const hooks of registered) await hooks.onProcedureRemoved?.(ctx);
};

/** After-hook: runs against already-committed state; never rethrows (self-healing on next write). */
export const runProcedureSaved = async (ctx: ProcedureSavedContext): Promise<void> => {
  for (const hooks of registered) {
    if (hooks.onProcedureSaved) {
      try {
        await hooks.onProcedureSaved(ctx);
      } catch (error) {
        logger.error('clinical-hook:onProcedureSaved failed', { procedure_id: ctx.procedure.id, error });
      }
    }
  }
};

/** 052 — before-hook inside the cancel's transaction: awaits each handler in order; an AppError thrown here propagates (rolls back). */
export const runBeforeEncounterCancel = async (ctx: BeforeEncounterCancelContext): Promise<void> => {
  for (const hooks of registered) {
    if (hooks.beforeEncounterCancel) await hooks.beforeEncounterCancel(ctx);
  }
};

/** After-hook: never rethrows — 011 research R2. */
export const runEncounterCancelled = async (ctx: EncounterCancelledContext): Promise<void> => {
  for (const hooks of registered) {
    if (hooks.onEncounterCancelled) {
      try {
        await hooks.onEncounterCancelled(ctx);
      } catch (error) {
        logger.error('clinical-hook:onEncounterCancelled failed', { encounter_id: ctx.encounter.id, error });
      }
    }
  }
};

/** After-hook (022 research R4): errors are logged and swallowed; the handlers' result objects are merged in
 * registration order (later keys win) and returned for the completion response. */
export const runEncounterCompleted = async (ctx: EncounterCompletedContext): Promise<Record<string, unknown>> => {
  let merged: Record<string, unknown> = {};
  for (const hooks of registered) {
    if (hooks.onEncounterCompleted) {
      try {
        const result = await hooks.onEncounterCompleted(ctx);
        if (result) merged = { ...merged, ...result };
      } catch (error) {
        logger.error('clinical-hook:onEncounterCompleted failed', { encounter_id: ctx.encounter.id, error });
      }
    }
  }
  return merged;
};

/* ---------------------------------------------------------------------------------------------------------------
 * 021 read seams. Unlike the hooks above these return data: a module asks, the modules that own the data answer,
 * and neither imports the other. A failing source is logged and contributes nothing.
 * ------------------------------------------------------------------------------------------------------------- */

/** 021 research R12 (MVP v1.16 §9 rule 22): the visit whose chart is searched for suggestions. */
export interface FindingSuggestionContext {
  organization_id: string;
  encounter: Pick<EncounterContext, 'id' | 'patient_id' | 'branch_id' | 'status'>;
}

/** One chart-derived suggestion: a rule of `shared/finding-rules.ts` matched on a tooth, naming a catalogue code. */
export interface FindingSuggestion {
  rule_key: string;
  tooth_number: number;
  /** Catalogue code (e.g. `K02.52`); the encounter module resolves it to the organisation's active item. */
  code: string;
}

export type FindingSuggestionSource = (ctx: FindingSuggestionContext) => Promise<FindingSuggestion[]>;

const suggestionSources: FindingSuggestionSource[] = [];

/** Dental registers here (the encounter module cannot import it). */
export const registerFindingSuggestionSource = (source: FindingSuggestionSource): void => {
  suggestionSources.push(source);
};

/** Every source's suggestions, in registration order, one per (rule key, tooth). */
export const runFindingSuggestionSources = async (ctx: FindingSuggestionContext): Promise<FindingSuggestion[]> => {
  const batches = await Promise.all(
    suggestionSources.map(async (source) => {
      try {
        return await source(ctx);
      } catch (error) {
        logger.error('clinical-hook:findingSuggestionSource failed', { encounter_id: ctx.encounter.id, error });
        return [];
      }
    })
  );
  const seen = new Set<string>();
  return batches.flat().filter((s) => {
    const id = `${s.rule_key}|${s.tooth_number}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
};

/** 021 research R15: the patient whose per-tooth readings are wanted. */
export interface ToothReadingContext {
  organization_id: string;
  patient_id: string;
}

/** A measurement of one tooth held outside the dental chart (today: mobility of the last completed perio exam). */
export interface ToothReading {
  tooth_number: number;
  mobility: number | null;
  /** When it was measured — the chart keeps whichever of its own value and this one is newer. */
  at: Date;
  source: 'perio';
  /** The record it comes from (the exam), for linking. */
  source_id: string;
  /** 021 US7: the calendar day it was measured on (YYYY-MM-DD) when the source is dated by day — shown instead of `at`. */
  day?: string;
}

export type ToothReadingSource = (ctx: ToothReadingContext) => Promise<ToothReading[]>;

const readingSources: ToothReadingSource[] = [];

/** Perio registers here (it already depends on dental, so dental cannot import it). */
export const registerToothReadingSource = (source: ToothReadingSource): void => {
  readingSources.push(source);
};

export const runToothReadingSources = async (ctx: ToothReadingContext): Promise<ToothReading[]> => {
  const batches = await Promise.all(
    readingSources.map(async (source) => {
      try {
        return await source(ctx);
      } catch (error) {
        logger.error('clinical-hook:toothReadingSource failed', { patient_id: ctx.patient_id, error });
        return [];
      }
    })
  );
  return batches.flat();
};
