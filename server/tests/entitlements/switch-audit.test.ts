import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { MODULES } from '../../src/config/modules';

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
});
