import { registerClinicalHooks } from '../../shared/clinical-hooks';
import { registerPlannedWorkSource } from '../../shared/planned-work';
import * as service from './treatment-plan.service';
import './treatment-plan.sessions';

/** Spec research R2-R4 — links visit procedures to planned items (US3). User Story 5 additionally
 * registers `registerPlannedWorkSource` here (odontogram planned layer), alongside these handlers. */
registerClinicalHooks({
  beforeProcedureSave: (ctx) => service.validatePlannedLink(ctx),
  onProcedureSaved: (ctx) => service.reconcileProcedureLink(ctx),
  onProcedureRemoved: (ctx) => service.reconcileRemovedProcedure(ctx),
  onEncounterCancelled: (ctx) => service.revertForEncounter(ctx),
});

/** 011 US5 (T051, research R12) — the odontogram planned layer's data source. */
registerPlannedWorkSource(service.loadPlannedWork);
