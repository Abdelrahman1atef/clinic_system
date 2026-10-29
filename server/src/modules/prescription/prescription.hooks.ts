import { registerClinicalHooks } from '../../shared/clinical-hooks';
import * as service from './prescription.service';

/**
 * 053 (MVP v1.51 §21 Prescriptions 2): when a visit is cancelled its drafts are discarded; its issued prescriptions stay (shown
 * "visit cancelled"). One-way seam — the encounter module never imports this one.
 */
registerClinicalHooks({
  onEncounterCancelled: (ctx) => service.discardForCancelledVisit(ctx),
});
