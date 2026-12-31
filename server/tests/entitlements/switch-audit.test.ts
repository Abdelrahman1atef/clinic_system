import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { MODULES } from '../../src/config/modules';
import * as entitlementRepository from '../../src/modules/entitlement/entitlement.repository';

/**
 * T139 (#1161): the switch is written, and so is its trail.
 *
 * The first version of this feature passed a module key (`core.reports`) into `AuditLog.entity_id`, which is a uuid column, and the audit write was
 * fire-and-forget - so the switch took effect, the route answered 200, and no row was ever stored. Every case here goes through the route the Owner's
 * screen calls and then reads the audit table itself: a unit case that spies on the call would have passed on the broken version too.
 *
 * It joins `tests/entitlements` and needs `TEST_DATABASE_URL`, like the rest of the suite.
 */
describe('entitlements: a switch and the audit row it writes (#1161)', () => {
  let ctx: SeededContext;
  let token: string;

  const switchModule = (key: string, enabled: boolean) =>
    request(app).post(`/api/v1/entitlements/modules/${key}`).set(bearer(token)).send({ enabled });

  const auditRows = () =>
    prisma.auditLog.findMany({
      where: { organization_id: ctx.organizationId, entity_type: 'feature_override' },
      orderBy: { created_at: 'asc' },
    });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
  });

  afterAll(async () => {
    await disconnectDb();
  });

  it('stores the audit row for a switch, naming the override row itself', async () => {
    const off = await switchModule('core.reports', false);
    expect(off.status).toBe(200);

    const override = await prisma.tenantFeatureOverride.findFirstOrThrow({
      where: { organization_id: ctx.organizationId, key: 'core.reports' },
    });
    const rows = await auditRows();
    expect(rows).toHaveLength(1);
    // The defect this file exists for: a uuid column, a uuid in it, and the id of the row the switch wrote.
    expect(rows[0].entity_id).toBe(override.id);
    expect(rows[0].entity_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(rows[0].user_id).toBe(ctx.userId);
    expect(rows[0].action).toBe('update');
    expect(rows[0].changes).toEqual({ enabled: { before: true, after: false } });
  });

  it('stores a second row when the switch goes back on, with both states', async () => {
    const on = await switchModule('core.reports', true);
    expect(on.status).toBe(200);

    const rows = await auditRows();
    expect(rows).toHaveLength(2);
    expect(rows[1].changes).toEqual({ enabled: { before: false, after: true } });
    // One override row per key, replaced in place - the trail is where the history lives.
    expect(await prisma.tenantFeatureOverride.count({ where: { organization_id: ctx.organizationId, key: 'core.reports' } })).toBe(1);
  });

  it('writes nothing for a key the clinic cannot switch', async () => {
    // An essential module: `TOGGLEABLE_MODULE_KEYS` is derived as everything that is not essential, so a records module such as `core.billing` is
    // switchable and answers 200 - the first version of this case asserted 400 on one and was wrong about the product, not the other way round.
    const essential = MODULES.find((m) => m.kind === 'essential');
    expect(essential).toBeDefined();
    const before = (await auditRows()).length;
    const refused = await switchModule(essential!.key, false);
    expect(refused.status).toBe(400);
    expect((await auditRows()).length).toBe(before);
  });

  it('moves the staleness stamp when a switch is written with no end date', async () => {
    // The stamp is what makes a change made behind the API's back (SQL, a script, a support action) visible on the next request rather than after the TTL.
    // `ends_at` is nullable and every switch here writes null, so the aggregate that concatenated `ends_at::text` was NULL for exactly these rows and
    // `string_agg` skipped them: a clinic whose only overrides were switches stamped like a clinic with none.
    const before = await entitlementRepository.findStamp(ctx.organizationId);
    expect((await switchModule('core.reports', false)).status).toBe(200);
    const after = await entitlementRepository.findStamp(ctx.organizationId);
    expect(after).not.toBe(before);
    expect((await switchModule('core.reports', true)).status).toBe(200);
  });

  it('keeps the platform as the author when the clinic narrows a row the platform set, and names the person who acted', async () => {
    // #1178: the row's author and the person who acted are two facts. A narrowing that rewrote `set_by` would leave a record saying the clinic chose a
    // limit it never chose - and the next person reading it would have no way to tell a restriction we imposed from one they asked for.
    const admin = await prisma.platformAdmin.create({
      data: { name: 'lane admin', email: `lane-narrow-${Date.now()}@example.test`, role: 'platform_owner' },
      select: { id: true },
    });
    await prisma.tenantFeatureOverride.upsert({
      where: { organization_id_key: { organization_id: ctx.organizationId, key: 'core.reports' } },
      create: { organization_id: ctx.organizationId, key: 'core.reports', enabled: true, reason: 'platform pilot', set_by: admin.id, ends_at: null },
      update: { organization_id: ctx.organizationId, key: 'core.reports', enabled: true, reason: 'platform pilot', set_by: admin.id, ends_at: null, narrowed_by: null },
    });
    const before = (await auditRows()).length;

    expect((await switchModule('core.reports', false)).status).toBe(200);

    const row = await prisma.tenantFeatureOverride.findFirstOrThrow({ where: { organization_id: ctx.organizationId, key: 'core.reports' } });
    expect(row.set_by).toBe(admin.id);
    expect(row.narrowed_by).toBe(ctx.userId);
    expect(row.enabled).toBe(false);
    expect(row.reason).toContain('narrowed');

    const rows = await auditRows();
    expect(rows).toHaveLength(before + 1);
    expect(rows[rows.length - 1].user_id).toBe(ctx.userId);
    expect(String(rows[rows.length - 1].description)).toContain('narrowed');

    // And the clinic can put back what it narrowed: that is undoing its own decision, not overruling a restriction.
    expect((await switchModule('core.reports', true)).status).toBe(200);
    const back = await prisma.tenantFeatureOverride.findFirstOrThrow({ where: { organization_id: ctx.organizationId, key: 'core.reports' } });
    expect(back.enabled).toBe(true);
    expect(back.narrowed_by).toBeNull();
    expect(back.set_by).toBe(admin.id);
    await prisma.tenantFeatureOverride.delete({ where: { id: back.id } });
  });

  it('clears the clinic\'s narrowing when the row is re-written by its author, so the restriction is a restriction again', async () => {
    // #1178: the mark means "the clinic narrowed a row the platform wrote". A row the platform writes again is the platform's own row once more, and a
    // stale mark would let the clinic switch on a restriction it had never touched - the hole the column exists to close. `narrowed_by = null` means
    // "never narrowed", which is also what every row written before the column existed reads as.
    const admin = await prisma.platformAdmin.create({
      data: { name: 'lane admin', email: `lane-rewrite-${Date.now()}@example.test`, role: 'platform_owner' },
      select: { id: true },
    });
    const row = { organization_id: ctx.organizationId, key: 'core.reports' };
    await entitlementRepository.upsertOverride({ ...row, enabled: true, reason: 'platform pilot', set_by: admin.id });
    expect((await switchModule('core.reports', false)).status).toBe(200);
    expect((await prisma.tenantFeatureOverride.findFirstOrThrow({ where: row })).narrowed_by).toBe(ctx.userId);

    // The platform writes the row again - a restriction this time.
    await entitlementRepository.upsertOverride({ ...row, enabled: false, reason: 'platform restriction', set_by: admin.id });

    const rewritten = await prisma.tenantFeatureOverride.findFirstOrThrow({ where: row });
    expect(rewritten.set_by).toBe(admin.id);
    expect(rewritten.narrowed_by).toBeNull();

    // And the clinic may not switch on a restriction it has not narrowed.
    expect((await switchModule('core.reports', true)).status).toBe(400);
    const after = await prisma.tenantFeatureOverride.findFirstOrThrow({ where: row });
    expect(after.enabled).toBe(false);
    expect(after.set_by).toBe(admin.id);
    await prisma.tenantFeatureOverride.delete({ where: { id: after.id } });
  });

  it('leaves a platform restriction untouched when the clinic switches off what is already off', async () => {
    // #1178: agreeing with a restriction is not narrowing it. The platform set this off, the clinic switches it off again, and the row must read exactly
    // as the platform wrote it - same author, same reason, no mark - while the trail records that the clinic confirmed it. A mark here would say the
    // clinic had chosen the restriction, which is the same misattribution from the other direction.
    const admin = await prisma.platformAdmin.create({
      data: { name: 'lane admin', email: `lane-confirm-${Date.now()}@example.test`, role: 'platform_owner' },
      select: { id: true },
    });
    const row = { organization_id: ctx.organizationId, key: 'core.reports' };
    await entitlementRepository.upsertOverride({ ...row, enabled: false, reason: 'platform restriction', set_by: admin.id });
    const before = (await auditRows()).length;

    expect((await switchModule('core.reports', false)).status).toBe(200);

    const confirmed = await prisma.tenantFeatureOverride.findFirstOrThrow({ where: row });
    expect(confirmed.enabled).toBe(false);
    expect(confirmed.set_by).toBe(admin.id);
    expect(confirmed.narrowed_by).toBeNull();
    expect(confirmed.reason).toBe('platform restriction');
    // The trail names the clinic, because the clinic is what acted - even though the row it acted on did not change hands.
    const rows = await auditRows();
    expect(rows).toHaveLength(before + 1);
    expect(rows[rows.length - 1].user_id).toBe(ctx.userId);
    // And the restriction still refuses a switch-on.
    expect((await switchModule('core.reports', true)).status).toBe(400);
    await prisma.tenantFeatureOverride.delete({ where: { id: confirmed.id } });
  });

  it('refuses to switch on a module the platform switched off', async () => {
    // Two writers, one row: the platform's restriction and the clinic's switch are the same `tenant_feature_overrides` row, so without a rule the last
    // writer wins. The rule is that the platform's off is not overruled from inside the clinic.
    const admin = await prisma.platformAdmin.create({
      data: { name: 'lane admin', email: `lane-admin-${Date.now()}@example.test`, role: 'platform_owner' },
      select: { id: true },
    });
    await prisma.tenantFeatureOverride.upsert({
      where: { organization_id_key: { organization_id: ctx.organizationId, key: 'core.reports' } },
      create: { organization_id: ctx.organizationId, key: 'core.reports', enabled: false, reason: 'platform restriction', set_by: admin.id, ends_at: null },
      update: { enabled: false, reason: 'platform restriction', set_by: admin.id, ends_at: null },
    });
    const refused = await switchModule('core.reports', true);
    expect(refused.status).toBe(400);
    // The body carries the sentence the screen shows, not the key: the refusal is only useful to a person if the catalogue resolved it, so the
    // assertion is on the sentence. The key is what the server passed to `badRequest`; the API answers with the translation.
    expect(String(refused.body.message)).toBe('The platform has switched this module off for your clinic');
    // And the platform's row is still the platform's: the refusal did not rewrite `set_by`.
    const row = await prisma.tenantFeatureOverride.findFirstOrThrow({ where: { organization_id: ctx.organizationId, key: 'core.reports' } });
    expect(row.set_by).toBe(admin.id);
    expect(row.enabled).toBe(false);
    // And the module is still off where it is read: one row, the platform's, and the resolver reads exactly this row (`findInputs`). A second row would
    // mean the switch wrote its own override and the clinic's answer had changed under the refusal.
    expect(await prisma.tenantFeatureOverride.count({ where: { organization_id: ctx.organizationId, key: 'core.reports' } })).toBe(1);
    await prisma.tenantFeatureOverride.delete({ where: { id: row.id } });
  });
});
