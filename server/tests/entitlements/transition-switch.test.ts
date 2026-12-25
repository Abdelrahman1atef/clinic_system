import type { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, ADMIN_PASSWORD, SeededContext } from '../setup/auth';
import { withRequestOrganization } from '../../src/config/db';
import { runAsOrganization } from '../../src/shared/request-context';
import { accessRevision, applySwitch, previewSwitch } from '../../src/modules/entitlement/transition.service';
import { bust, resolve } from '../../src/modules/entitlement/entitlement.service';
import { bitsOf, stateOf } from '../../src/modules/entitlement/transition';

/**
 * 079 WP-15 T098-04 (spec §4): the twelve directed transitions, against real rows.
 *
 * The rules themselves are proven without a database in `transition.test.ts`. What is proven here is the composition: that the direction is derived from
 * where the clinic actually is, that a refusal names the check that refused and writes nothing, that a stale revision and a reused key are refused, and
 * that an applied switch is what the resolver reports on the next request.
 */
const seedOrg = async (email: string): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `Switch ${email}`, email, phone: '+966500000002' } });
  const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN', is_main: true } });
  const roles = await provisionRoles(organization.id);
  const user = await prisma.user.create({
    data: {
      organization_id: organization.id, branch_id: branch.id, email, password_hash: await bcrypt.hash(ADMIN_PASSWORD, 4),
      first_name: 'Owner', last_name: 'User', user_roles: { create: [{ role_id: roles.owner }] },
    },
  });
  return { organizationId: organization.id, branchId: branch.id, roleId: roles.owner, userId: user.id, roles };
};

const setBits = async (organizationId: string, actorId: string, bits: { inventory: boolean; accounting: boolean }) => {
  for (const [key, enabled] of [['core.inventory', bits.inventory], ['core.accounting', bits.accounting]] as const) {
    await prisma.tenantFeatureOverride.upsert({
      where: { organization_id_key: { organization_id: organizationId, key } },
      create: { organization_id: organizationId, key, enabled, reason: 'test', ends_at: new Date(Date.now() + 86_400_000), set_by: actorId },
      update: { enabled, ends_at: new Date(Date.now() + 86_400_000) },
    });
  }
  await bust(organizationId);
};

const stateOfOrg = async (organizationId: string) => stateOf(bitsOf(await resolve(organizationId)));

/** `withRequestOrganization` refuses outside a request, so the tenant context is set the way the other service suites set it. */
const withOrg = <T,>(organizationId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

describe('access transitions against real rows (T098-04)', () => {
  let org: SeededContext;

  beforeAll(async () => {
    await resetDb();
    org = await seedOrg('transition-switch@test.clinic');
  });
  afterAll(async () => { await disconnectDb(); });

  it('reads the clinic state from its entitlements, not from a parameter', async () => {
    await setBits(org.organizationId, org.userId, { inventory: true, accounting: false });
    expect(await stateOfOrg(org.organizationId)).toBe('10');
  });

  it('refuses 00 -> 01 on a clinic with no book, and names the check that refused', async () => {
    await setBits(org.organizationId, org.userId, { inventory: false, accounting: false });
    const preview = await withOrg(org.organizationId, (tx) =>
      previewSwitch(tx, { organizationId: org.organizationId, actorId: org.userId, to: '01' })
    );
    expect(preview.direction.id).toBe(1);
    expect(preview.allowed).toBe(false);
    expect(preview.blockers.map((b) => b.check)).toContain('book_reconciles');
  });

  it('refuses to apply what the preview refuses, and writes nothing', async () => {
    await expect(
      withOrg(org.organizationId, (tx) =>
        applySwitch(tx, { organizationId: org.organizationId, actorId: org.userId, to: '01', expectedRevision: 0, idempotencyKey: 'key-refused-01' })
      )
    ).rejects.toThrow();
    expect(await prisma.organizationAccessSwitch.count({ where: { organization_id: org.organizationId } })).toBe(0);
    expect(await stateOfOrg(org.organizationId)).toBe('00');
  });

  it('applies 10 -> 00, and the resolver reports the new state on the next request', async () => {
    await setBits(org.organizationId, org.userId, { inventory: true, accounting: false });
    const revision = await withOrg(org.organizationId, (tx) => accessRevision(tx, org.organizationId));
    const result = await withOrg(org.organizationId, (tx) =>
      applySwitch(tx, { organizationId: org.organizationId, actorId: org.userId, to: '00', expectedRevision: revision, idempotencyKey: 'key-apply-10-00' })
    );
    await bust(org.organizationId);
    expect(result.replayed).toBe(false);
    expect(result.directionId).toBe(4);
    expect(result.from).toBe('10');
    expect(result.revision).toBe(revision + 1);
    expect(await stateOfOrg(org.organizationId)).toBe('00');
    expect(await prisma.organizationAccessSwitch.count({ where: { organization_id: org.organizationId } })).toBe(1);
  });

  it('replays the same key with the same direction instead of applying twice', async () => {
    await setBits(org.organizationId, org.userId, { inventory: true, accounting: false });
    const revision = await withOrg(org.organizationId, (tx) => accessRevision(tx, org.organizationId));
    const first = await withOrg(org.organizationId, (tx) =>
      applySwitch(tx, { organizationId: org.organizationId, actorId: org.userId, to: '00', expectedRevision: revision, idempotencyKey: 'key-replay' })
    );
    const second = await withOrg(org.organizationId, (tx) =>
      applySwitch(tx, { organizationId: org.organizationId, actorId: org.userId, to: '00', expectedRevision: revision, idempotencyKey: 'key-replay' })
    );
    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.revision).toBe(first.revision);
    expect(await prisma.organizationAccessSwitch.count({ where: { organization_id: org.organizationId, idempotency_key: 'key-replay' } })).toBe(1);
  });

  it('applies one of two concurrent switches and refuses the other as stale', async () => {
    await setBits(org.organizationId, org.userId, { inventory: true, accounting: false });
    const revision = await withOrg(org.organizationId, (tx) => accessRevision(tx, org.organizationId));
    const attempt = (key: string) =>
      withOrg(org.organizationId, (tx) =>
        applySwitch(tx, { organizationId: org.organizationId, actorId: org.userId, to: '00', expectedRevision: revision, idempotencyKey: key })
      );
    // Two real transactions on two connections, not two awaited calls in a row: the advisory lock keyed on the clinic is what serialises them, and
    // the second must then read a revision it did not expect rather than applying a second switch from the same state.
    const results = await Promise.allSettled([attempt('key-race-a'), attempt('key-race-b')]);
    const applied = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof applySwitch>>> => r.status === 'fulfilled');
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(applied).toHaveLength(1);
    expect(refused).toHaveLength(1);
    const reason = refused[0].reason as { message?: string };
    expect(String(reason?.message ?? refused[0].reason)).toContain('transition_stale');
    const rows = await prisma.organizationAccessSwitch.findMany({ where: { organization_id: org.organizationId, revision: revision + 1 } });
    expect(rows).toHaveLength(1);
  });

  it('refuses a key reused for a different direction', async () => {
    await setBits(org.organizationId, org.userId, { inventory: false, accounting: false });
    const revision = await withOrg(org.organizationId, (tx) => accessRevision(tx, org.organizationId));
    await expect(
      withOrg(org.organizationId, (tx) =>
        applySwitch(tx, { organizationId: org.organizationId, actorId: org.userId, to: '10', expectedRevision: revision, idempotencyKey: 'key-replay' })
      )
    ).rejects.toThrow();
  });

  it('refuses a stale revision', async () => {
    await setBits(org.organizationId, org.userId, { inventory: true, accounting: false });
    const before = await prisma.organizationAccessSwitch.count({ where: { organization_id: org.organizationId } });
    await expect(
      withOrg(org.organizationId, (tx) =>
        applySwitch(tx, { organizationId: org.organizationId, actorId: org.userId, to: '00', expectedRevision: 99, idempotencyKey: 'key-stale' })
      )
    ).rejects.toThrow();
    expect(await prisma.organizationAccessSwitch.count({ where: { organization_id: org.organizationId } })).toBe(before);
  });

  it('refuses a direction that does not exist from where the clinic is', async () => {
    await setBits(org.organizationId, org.userId, { inventory: false, accounting: false });
    await expect(
      withOrg(org.organizationId, (tx) =>
        applySwitch(tx, { organizationId: org.organizationId, actorId: org.userId, to: '00', expectedRevision: 0, idempotencyKey: 'key-same-state' })
      )
    ).rejects.toThrow();
  });
});
