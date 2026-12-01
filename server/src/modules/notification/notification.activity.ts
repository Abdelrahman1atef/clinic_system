import { registerVisitActivity, type VisitActivity } from '../../shared/visit-activity';
import { branchMemberIds } from '../branch/branch.service';
import { effectivePermissions, holdersOf } from '../permission/permission.service';
import { appointmentUrl } from './notification.constants';
import { createForUsers, patientNames } from './notification.service';

export const visitActivityRecipients = async (event: VisitActivity): Promise<string[]> => {
  const [branchMembers, deskCandidates] = await Promise.all([
    branchMemberIds(event.branch_id),
    holdersOf(event.organization_id, 'appointments', 'update'),
  ]);
  const members = new Set(branchMembers);
  const candidates = new Set(deskCandidates.map(({ id }) => id));
  if (event.provider_id) candidates.add(event.provider_id);
  const checked = await Promise.all([...candidates].filter((id) => id !== event.actor_id && members.has(id)).map(async (id) => {
    const grants = await effectivePermissions(id);
    const read = grants?.find((grant) => grant.resource === 'appointments' && grant.action === 'read');
    const update = grants?.some((grant) => grant.resource === 'appointments' && grant.action === 'update');
    return read && (id === event.provider_id || (read.scope === 'all' && update)) ? [id] : [];
  }));
  return checked.flat();
};

export const notifyVisitActivity = async (event: VisitActivity): Promise<void> => {
  const recipients = await visitActivityRecipients(event);
  if (recipients.length === 0) return;
  const patient = await patientNames(event.patient_id);
  if (!patient) return;
  await createForUsers(recipients, {
    organization_id: event.organization_id,
    type: event.kind === 'payment' || event.kind === 'refund' ? 'payment' : 'appointment',
    title_key: `notification.activity.${event.kind}`,
    body_key: 'notification.activity.body',
    params: { patient },
    action_url: event.day && event.appointment_id ? appointmentUrl(event.day, event.appointment_id) : null,
    event_key: event.event_key,
  });
};

registerVisitActivity(notifyVisitActivity);
