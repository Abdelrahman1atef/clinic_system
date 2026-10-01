/**
 * 021 research R4 (MVP v1.16 §7 rule 8, FR-004): the patient hub's documents part — the five most recent documents
 * the viewer may see (private ones per §16 rule 8, archived ones left out) — registered as a summary source.
 */
import * as repo from './document.repository';
import { viewerFor } from './document.timeline';
import { registerSummarySource } from '../patient/patient.summary';

const RECENT = 5;

registerSummarySource({
  key: 'recent_documents',
  permission: 'documents:read',
  load: async (patientId, organizationId, viewer) => repo.findRecent(patientId, organizationId, await viewerFor(organizationId, viewer), RECENT),
});
