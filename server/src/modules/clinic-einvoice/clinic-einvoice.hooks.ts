import { registerEInvoiceHooks } from '../../shared/einvoice-hooks';
import { registerTodayCardField } from '../appointment/appointment.today';
import { einvoiceHooks } from './clinic-einvoice.documents';
import * as repo from './clinic-einvoice.repository';

/** 063: registered on import (`clinic-einvoice.routes.ts`), so billing reaches the module only through `shared/einvoice-hooks.ts`. */
registerEInvoiceHooks(einvoiceHooks);

/**
 * 063 (spec FR-032, US2 scenario 8): the desk is never surprised at the payment. In a clinic whose e-invoicing is on, a card whose patient is a citizen
 * without a citizen national ID on file carries `einvoice_blockers: ['buyer_id_missing']`, so the board and the payment dialog say so BEFORE the issue is refused.
 * Everyone else (and every clinic without the feature) gets `[]` - no new information about a patient, only a reason to fix the file.
 */
registerTodayCardField({
  key: 'einvoice_blockers',
  fallback: [],
  load: async (appointments, actor) => {
    const settings = await repo.findSettings(actor.organization_id);
    if (!settings?.enabled || !(await repo.findCitizenExemption(actor.organization_id))) return new Map();
    const blocked = new Set(await repo.findCitizensWithoutId(actor.organization_id, [...new Set(appointments.map((a) => a.patient_id))]));
    return new Map(appointments.filter((a) => blocked.has(a.patient_id)).map((a) => [a.id, ['buyer_id_missing']]));
  },
});
