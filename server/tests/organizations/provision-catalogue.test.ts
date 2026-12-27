import { prisma, resetDb, disconnectDb } from '../setup/db';
import { DEFAULT_ROLE_GRANTS, PERMISSION_CATALOGUE, SYSTEM_ROLE_SLUGS } from '../../src/config/permissions';
import * as organizationService from '../../src/modules/organization/organization.service';
import * as permissionService from '../../src/modules/permission/permission.service';
import { runAsOrganization } from '../../src/shared/request-context';

/**
 * Walk 2026-10-22: a clinic created before the API's first start (bootstrap or demo-clinic on a fresh database) got
 * system roles holding only the grants whose permission rows existed yet — the receptionist 3 of its §20 grants — and
 * nothing ever repaired them (roles are insert-only; only the Owner's grants are re-synchronised at boot). The
 * catalogue is now written before any system role is created. After resetDb the catalogue is empty, as on a fresh
 * database before the first boot.
 */
beforeEach(resetDb);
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

describe('what every boot repeats, against the database (#943)', () => {
  it('the catalogue sync writes each pair once, and a second run writes nothing', async () => {
    expect(await permissionService.syncCatalogue()).toBe(PERMISSION_CATALOGUE.length);
    expect(await permissionService.syncCatalogue()).toBe(0);
    expect(await prisma.permission.count()).toBe(PERMISSION_CATALOGUE.length);
  });

  it('the owner holds every pair on the whole clinic except staff chat, and a second run repairs without adding', async () => {
    const { id } = await organizationService.createOrganization({ name: 'Owner Grants Clinic', timezone: 'Asia/Riyadh', currency: 'SAR', country: 'SA' });
    const pairs = PERMISSION_CATALOGUE.filter((p) => !(p.resource === 'staff_chat' && ['read', 'send'].includes(p.action))).map((p) => `${p.resource}:${p.action} all ${id}`).sort();
    const ownerGrants = async () =>
      (await prisma.rolePermission.findMany({ where: { role: { organization_id: id, slug: 'owner' } }, include: { permission: true } }))
        .map((g) => `${g.permission.resource}:${g.permission.action} ${g.scope} ${g.organization_id}`).sort();
    expect(pairs.length).toBe(PERMISSION_CATALOGUE.length - 2);
    expect(await ownerGrants()).toEqual(pairs);

    // One grant gone and one narrowed, which is what a catalogue change or a hand edit leaves for the next boot.
    const [gone, narrowed] = await prisma.rolePermission.findMany({ where: { role: { organization_id: id, slug: 'owner' } }, take: 2 });
    await prisma.rolePermission.delete({ where: { role_id_permission_id: { role_id: gone.role_id, permission_id: gone.permission_id } } });
    await prisma.rolePermission.update({ where: { role_id_permission_id: { role_id: narrowed.role_id, permission_id: narrowed.permission_id } }, data: { scope: 'own' } });
    await runAsOrganization(id, () => permissionService.provisionDefaultRoles(id));
    expect(await ownerGrants()).toEqual(pairs);
  });
});
