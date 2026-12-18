import { prisma } from './db';
import { provisionRoles, setUpBilling } from './auth';
import type { SystemRoleSlug } from '../../src/config/permissions';

/** 035: a second clinic (organisation, main branch, system roles) for one person's further membership (049: set up for billing). */
export const createClinic = async (name: string) => {
  const organization = await prisma.organization.create({
    data: { currency: 'EGP', country: 'EG', name, email: `${name.toLowerCase().replace(/\W+/g, '')}@clinic.test`, phone: '+966500000001', ...setUpBilling() },
  });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  return { organizationId: organization.id, branchId: branch.id, roles };
};

/** 035 (§6 rule 28): a further membership of an existing person in a clinic, with these roles and status. */
export const addMembership = async (
  identityId: string,
  clinic: { organizationId: string; branchId: string; roles: Record<SystemRoleSlug, string> },
  slugs: SystemRoleSlug[],
  status: 'active' | 'invited' | 'inactive' = 'active'
) => {
  const identity = await prisma.identity.findUniqueOrThrow({ where: { id: identityId } });
  return prisma.user.create({
    data: {
      organization_id: clinic.organizationId,
      branch_id: clinic.branchId,
      identity_id: identityId,
      email: identity.email,
      password_hash: '!membership',
      first_name: 'Shared',
      last_name: 'Person',
      status,
      user_roles: { create: slugs.map((slug) => ({ role_id: clinic.roles[slug] })) },
    },
  });
};
