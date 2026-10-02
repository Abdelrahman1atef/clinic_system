import type { AuthUser } from '../../middleware/auth.middleware';
import * as permissionService from '../permission/permission.service';
import * as auditService from '../audit/audit.service';
import * as repo from './clinical-exchange.repository';
import { notFound, forbidden } from '../../shared/errors';
import { REPORT_KIND_PERMISSION, type ReportKind, type ReportFormat } from './clinical-exchange.constants';

export interface ReportEventInput {
  kind: ReportKind;
  patient_id: string;
  subject_id?: string | null;
  format: ReportFormat;
}

/**
 * contracts/endpoints.md `POST /report-events` — any signed-in user who may read the subject.
 * Checks the read grant the kind needs (dental_chart/perio_chart/encounters:read), confirms the
 * patient is in the caller's organisation, then records the audit `print` entry (no persisted row:
 * printing/saving a report creates no entity of its own).
 */
export const recordReportEvent = async (user: AuthUser, input: ReportEventInput) => {
  const required = REPORT_KIND_PERMISSION[input.kind];
  const permissions = await permissionService.effectivePermissions(user.id);
  if (!permissions) throw forbidden('errors.account_inactive');
  const grant = permissions.find((p) => p.resource === required.resource && p.action === required.action);
  if (!grant) throw forbidden('errors.forbidden');

  const patient = await repo.findPatient(input.patient_id, user.organization_id);
  if (!patient) throw notFound('errors.patient_not_found');

  const entityId = input.subject_id ?? input.patient_id;
  await auditService.record({
    organization_id: user.organization_id,
    branch_id: user.branch_id,
    user_id: user.id,
    action: 'print',
    entity_type: 'report_event',
    entity_id: entityId,
    description: `print ${input.kind} report (${input.format}) for patient ${input.patient_id}`,
  });
};
