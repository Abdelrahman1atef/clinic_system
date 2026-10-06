/**
 * 021 research R6 (MVP v1.16 §7 rule 10): the documents tagged with a tooth (or its primary / permanent counterpart),
 * registered as a tooth-history source. Documents Read; private ones only for providers and approvers (§16 rule 8);
 * archived ones are listed and marked (§21 hub edge case 5).
 */
import * as repo from './document.repository';
import { viewerFor } from './document.timeline';
import { toothSiteNumbers } from '../../shared/teeth';
import { registerToothHistorySource } from '../patient/patient.tooth-history';

registerToothHistorySource({
  key: 'documents',
  kinds: ['documents'],
  permission: 'documents:read',
  load: async (patientId, organizationId, toothNumber, viewer) => {
    const numbers = toothSiteNumbers(toothNumber);
    const rows = await repo.findTaggedWithTeeth(patientId, organizationId, await viewerFor(organizationId, viewer), numbers);
    return rows.map((d) => ({
      kind: 'documents',
      occurred_at: d.created_at.toISOString(),
      source: { type: 'document', id: d.id },
      data: {
        tooth_number: numbers.find((n) => d.tooth_numbers.includes(n)) ?? toothNumber,
        title: d.title, file_name: d.file_name, category: d.category, mime_type: d.mime_type, is_private: d.is_private, archived: d.archived_at !== null,
        tooth_numbers: d.tooth_numbers,
      },
    }));
  },
});
