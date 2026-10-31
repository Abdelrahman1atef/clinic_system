import { registerBillListener, type BillEvent } from '../../shared/billing-events';
import * as branchService from '../branch/branch.service';
import * as permissionService from '../permission/permission.service';
import * as notificationService from './notification.service';

/**
 * 060 (MVP v1.60 §13 rule 23 (d)): the desk's bill alerts. The desk of a branch = the active members who work in it
 * (§6 rule 35) and hold Payments Create — the doctor of the visit is not a recipient unless they hold it too (an Owner who
 * treats). Rendered in each reader's language; deduplicated per member by the event's key. Registered by the side-effect
 * import in `notification.routes.ts`, through the `shared/billing-events` seam (this module imports neither billing nor
 * appointments).
 */
export const deskOf = async (organization_id: string, branch_id: string): Promise<string[]> => {
  const holders = await permissionService.holdersOf(organization_id, 'payments', 'create');
  const members = new Set(await branchService.branchMemberIds(branch_id));
  return holders.filter((holder) => members.has(holder.id)).map((holder) => holder.id);
};

export const onBillEvent = async (event: BillEvent): Promise<void> => {
  const [desk, patient, doctor] = await Promise.all([
    deskOf(event.organization_id, event.branch_id),
    notificationService.patientNames(event.patient_id),
    event.provider_id ? notificationService.userNames(event.provider_id) : Promise.resolve(null),
  ]);
  if (desk.length === 0 || !patient) return;
  await notificationService.notifyBill(desk, event, patient, doctor);
};

registerBillListener(onBillEvent);
