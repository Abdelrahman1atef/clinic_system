import type { InvoiceDiscountRequest } from '@prisma/client';
import { branchMemberIds } from '../branch/branch.service';
import { createForUsers } from '../notification/notification.service';
import { holdersOf } from '../permission/permission.service';

type Request = Pick<InvoiceDiscountRequest, 'id' | 'organization_id' | 'branch_id' | 'invoice_id' | 'requested_by'>;
type Notice = 'requested' | 'approved' | 'declined';

export const notifyDiscount = async (row: Request, status: Notice) => {
  try {
    let recipients = [row.requested_by];
    if (status === 'requested') {
      const [updates, discounts, services, allBranches, branchMembers] = await Promise.all([
        holdersOf(row.organization_id, 'invoices', 'update'),
        holdersOf(row.organization_id, 'invoices', 'discount'),
        holdersOf(row.organization_id, 'billing_settings', 'write'),
        holdersOf(row.organization_id, 'branches', 'access_all'),
        branchMemberIds(row.branch_id),
      ]);
      const eligible = new Set([...branchMembers, ...allBranches.map((member) => member.id)]);
      const discountIds = new Set(discounts.map((member) => member.id));
      const serviceIds = new Set(services.map((member) => member.id));
      recipients = updates.map((member) => member.id).filter((id) =>
        id !== row.requested_by && eligible.has(id) && discountIds.has(id) && serviceIds.has(id));
    }
    if (recipients.length) await createForUsers(recipients, {
      organization_id: row.organization_id, type: 'alert',
      title_key: `notification.invoice_discount_${status}.title`,
      body_key: `notification.invoice_discount_${status}.body`,
      params: {},
      action_url: status === 'requested' ? '/billing/returns?discounts=1' : `/billing/invoices/${row.invoice_id}`,
      event_key: `invoice-discount:${row.id}:${status}`,
    });
  } catch {
    // Notification delivery is independent of the committed accounting decision.
  }
};
