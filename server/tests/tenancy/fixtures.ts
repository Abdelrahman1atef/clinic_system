import bcrypt from 'bcryptjs';
import type { Express } from 'express';
import { prisma } from '../setup/db';
import { ADMIN_PASSWORD, loginAs, provisionRoles, setUpBilling, type SeededContext } from '../setup/auth';

export interface Tenant extends SeededContext {
  /** The owner's bearer token (the owner is a provider too). */
  token: string;
}

/**
 * One organisation with one main branch, the six system roles and an active owner who is also a provider —
 * `seedOrgBranchAdmin` for any number of tenants (its fixed e-mail allows only one) — 049: set up for billing as it is.
 */
export const seedTenant = async (app: Express, label: string): Promise<Tenant> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `${label} Clinic`, ...setUpBilling() } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: `${label} Main`, code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  const email = `owner-${label.toLowerCase()}@test.clinic`;
  const user = await prisma.user.create({
    data: {
      organization_id: organization.id,
      branch_id: branch.id,
      email,
      password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: label,
      last_name: 'Owner',
      is_provider: true,
      user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  return { organizationId: organization.id, branchId: branch.id, roleId: roles.owner, userId: user.id, roles, token: await loginAs(app, email) };
};
