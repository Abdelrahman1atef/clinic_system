/**
 * 021 research R6 (MVP v1.16 §7 rule 10): the findings that name a tooth (or its primary / permanent counterpart),
 * registered as a tooth-history source. Encounters Read with its own scope: a doctor sees the findings of their own
 * visits (§20 note a), as in the hub summary. Findings of a cancelled visit are kept, with the visit's status.
 */
import * as repo from './encounter.repository';
import { toothSiteNumbers } from '../../shared/teeth';
import { scopeOf } from '../patient/patient.summary';
import { registerToothHistorySource } from '../patient/patient.tooth-history';

const PERMISSION = 'encounters:read';

registerToothHistorySource({
  key: 'findings',
  kinds: ['findings'],
  permission: PERMISSION,
  load: async (patientId, organizationId, toothNumber, viewer) => {
    const numbers = toothSiteNumbers(toothNumber);
    const ownProvider = scopeOf(viewer, PERMISSION) === 'own' ? viewer.id : undefined;
    const rows = await repo.findToothFindings(patientId, organizationId, numbers, ownProvider);
    return rows.map((f) => ({
      kind: 'findings',
      occurred_at: f.created_at.toISOString(),
      source: { type: 'encounter', id: f.encounter.id, number: f.encounter.encounter_number },
      data: {
        tooth_number: numbers.find((n) => f.tooth_numbers.includes(n)) ?? toothNumber,
        finding_id: f.id, finding_kind: f.kind, name: f.name, name_ar: f.name_ar, code: f.code, certainty: f.certainty,
        tooth_numbers: f.tooth_numbers, encounter_status: f.encounter.status,
      },
    }));
  },
});
