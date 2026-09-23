import { logger } from '../config/logger';

/** Spec research R1 — plugin seam between the 009 clinical engine and feature modules (e.g. dental)
 * without either importing the other. Before-hooks may reject the write (nothing persisted yet);
 * after-hooks run against already-committed state and must never fail the parent request. */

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
}

export interface ProcedureContext {
  id: string;
  service_id: string | null;
  status: string;
  tooth_number: number | null;
  tooth_surface: string[];
  performed_at: Date;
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
}

export interface ProcedureSavedContext {
  actor: ActorContext;
  encounter: EncounterContext;
  procedure: ProcedureContext;
  dental?: Record<string, unknown> | null;
}

export interface ClinicalHooks {
  onEncounterOpened?: (ctx: EncounterOpenedContext) => Promise<void>;
  beforeProcedureSave?: (ctx: BeforeProcedureSaveContext) => Promise<void>;
  onProcedureSaved?: (ctx: ProcedureSavedContext) => Promise<void>;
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

/** Before-hook: an AppError thrown here propagates and aborts the procedure write. */
export const runBeforeProcedureSave = async (ctx: BeforeProcedureSaveContext): Promise<void> => {
  for (const hooks of registered) {
    if (hooks.beforeProcedureSave) {
      await hooks.beforeProcedureSave(ctx);
    }
  }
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
