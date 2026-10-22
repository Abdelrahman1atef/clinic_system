/**
 * 038 (MVP v1.34 §27.3 DM9) — the patient hub's `skin` summary: how many lesions are active, how many carry warning
 * signs or the doctor's concern, and how many biopsies are still open. Omitted for a patient with no lesion.
 */
import * as repo from './derm.repository';
import { registerSummarySource } from '../patient/patient.summary';

registerSummarySource({
  key: 'skin',
  permission: 'derm_chart:read',
  load: async (patientId, organizationId) => {
    const lesions = await repo.skinCounts(patientId, organizationId);
    if (lesions.length === 0) return null;
    const active = lesions.filter((l) => l.status === 'active');
    const open = await repo.openBiopsyLesions(lesions.map((l) => l.id), organizationId);
    return {
      active: active.length,
      flagged: active.filter((l) => l.warning_abcde || l.clinical_concern).length,
      open_biopsies: open.size,
    };
  },
});
