/** Research R14 (012-documents) — registers documents as a patient-timeline source, gated on
 * `documents:read` (FR-023): a caller without the grant sees neither items nor the type filter. */
import * as repo from './document.repository';
import * as permissionService from '../permission/permission.service';
import { registerTimelineSource, type TimelineViewer } from '../patient/patient.timeline';

/** The document module's viewer (privacy, §16 rule 8) for a timeline or summary caller. */
export const viewerFor = async (organizationId: string, viewer?: TimelineViewer) => {
  if (!viewer) return { id: '', organization_id: organizationId, branch_id: '', isApprover: false, canSeePrivate: false };
  const [dbUser, isApprover] = await Promise.all([
    repo.findViewerUser(viewer.id, organizationId),
    permissionService.isApprover(viewer.id),
  ]);
  return {
    id: viewer.id,
    organization_id: organizationId,
    branch_id: '',
    isApprover,
    canSeePrivate: !!dbUser?.is_provider || isApprover,
  };
};

registerTimelineSource({
  type: 'document',
  permission: 'documents:read',
  load: async (patientId, organizationId, viewer, page) => {
    const docViewer = await viewerFor(organizationId, viewer);
    const rows = await repo.findForTimeline(patientId, organizationId, docViewer, page);
    return rows.map((d) => ({
      id: d.id,
      type: 'document',
      date: d.created_at.toISOString(),
      title_key: 'timeline.document',
      title_params: { title: d.title ?? d.file_name },
      status: d.category,
      actor: d.uploader
        ? { id: d.uploaded_by, name: `${d.uploader.first_name} ${d.uploader.last_name}` }
        : null,
      ref: { entity_type: 'document', id: d.id },
    }));
  },
});
