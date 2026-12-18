import { prisma, resetDb, disconnectDb } from '../setup/db';
import { DEFAULT_ROLE_GRANTS, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';
import * as organizationService from '../../src/modules/organization/organization.service';

/**
 * Walk 2026-10-22: a clinic created before the API's first start (bootstrap or demo-clinic on a fresh database) got
 * system roles holding only the grants whose permission rows existed yet — the receptionist 3 of its §20 grants — and
 * nothing ever repaired them (roles are insert-only; only the Owner's grants are re-synchronised at boot). The
 * catalogue is now written before any system role is created. After resetDb the catalogue is empty, as on a fresh
 * database before the first boot.
 */
beforeAll(resetDb);
afterAll(disconnectDb);

describe('system roles of a new clinic', () => {
  it('get every §20 grant even when the permission catalogue was never written', async () => {
    expect(await prisma.permission.count()).toBe(0);
    const organization = await organizationService.createOrganization({ name: 'Fresh Clinic', timezone: 'Asia/Riyadh', currency: 'SAR', country: 'SA' });
    const roles = await prisma.role.findMany({ where: { organization_id: organization.id }, include: { _count: { select: { role_permissions: true } } } });
    for (const slug of SYSTEM_ROLE_SLUGS.filter((s) => s !== 'owner')) {
      expect({ slug, grants: roles.find((r) => r.slug === slug)?._count.role_permissions }).toEqual({ slug, grants: DEFAULT_ROLE_GRANTS[slug].length });
    }
    expect(await prisma.rolePermission.count({
      where: { organization_id: organization.id, role: { slug: 'doctor' }, permission: { resource: 'patients', action: 'update' }, scope: 'all' },
    })).toBe(1);
  });
});
