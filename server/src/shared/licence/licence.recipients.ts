import prisma from '../../config/db';
import { chooseRecipients, type LicenceRecipients } from './licence.recipients.rules';

/**
 * The rows behind the recipient decision, and this installation's one clinic.
 *
 * The decision itself is in `licence.recipients.rules.ts`, so the two paths and the fallback can be read without a database.
 */
export { chooseRecipients, type LicenceRecipients } from './licence.recipients.rules';

/** This installation's one clinic. A desktop install holds exactly one organisation; null means the database has none, which the caller reports. */
export const singleOrganizationId = async (): Promise<string | null> => {
  const organization = await prisma.organization.findFirst({ select: { id: true } });
  return organization?.id ?? null;
};

/** The rows: everyone who may write the organisation, with the owners marked. One query, so the two paths cannot see different sets of people. */
export const licenceRecipients = async (organization_id: string): Promise<LicenceRecipients> => {
  const rows = await prisma.userRole.findMany({
    where: {
      organization_id,
      user: { status: 'active' },
      OR: [
        { role: { slug: 'owner' } },
        { role: { role_permissions: { some: { permission: { resource: 'organization', action: 'write' } } } } },
      ],
    },
    select: { user_id: true, role: { select: { slug: true } } },
  });
  return chooseRecipients(rows.map((row) => ({ user_id: row.user_id, is_owner: row.role.slug === 'owner' })));
};
