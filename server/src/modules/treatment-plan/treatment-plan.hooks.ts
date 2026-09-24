import { registerClinicalHooks } from '../../shared/clinical-hooks';

/** Spec research R2-R4 — filled in by User Story 3 (link procedures to planned procedures) and
 * User Story 5 (planned work on the odontogram, `registerPlannedWorkSource`). Registering an empty
 * object now keeps the side-effect import in `treatment-plan.routes.ts` valid before those stories land. */
registerClinicalHooks({});
