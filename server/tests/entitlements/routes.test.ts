import bcrypt from 'bcryptjs';
import request from 'supertest';
import app from '../../src/app';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { provisionRoles, loginAs, bearer, SeededContext, ADMIN_PASSWORD } from '../setup/auth';

/**
 * 028 (§6 rule 23, §25 P33): a tool module that is off refuses every route (403 module_not_entitled); a record module
 * that is off keeps reads and refuses writes; the session payload says so; a change shows after the cache bust; a
 * second clinic is unaffected.
 */
const seedOrg = async (email: string): Promise<SeededContext> => {
  const organization = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: `Entitled ${email}`, email, phone: '+966500000001' } });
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

const turnOff = async (organizationId: string, key: string) => {
  await prisma.tenantFeatureOverride.upsert({
    where: { organization_id_key: { organization_id: organizationId, key } },
    create: { organization_id: organizationId, key, enabled: false, reason: 'test', ends_at: new Date(Date.now() + 86_400_000), set_by: '00000000-0000-4000-8000-000000000001' },
    update: { enabled: false, ends_at: new Date(Date.now() + 86_400_000) },
  });
  await entitlementService.bust(organizationId);
};
const turnOn = async (organizationId: string, key: string) => {
  await prisma.tenantFeatureOverride.deleteMany({ where: { organization_id: organizationId, key } });
  await entitlementService.bust(organizationId);
};

const UUID = '00000000-0000-4000-8000-0000000000aa';

describe('entitlements on the routes (P33)', () => {
  let a: SeededContext;
  let b: SeededContext;
  let tokenA: string;
  let tokenB: string;
  let patientA: string;
  let patientB: string;

  const makePatient = async (token: string, ctx: SeededContext, phone: string) => {
    const res = await request(app).post('/api/v1/patients').set(bearer(token))
      .send({ branch_id: ctx.branchId, first_name: 'Pat', last_name: 'Ient', phone, date_of_birth: '1990-01-01', gender: 'female' });
    return res.body.data.id as string;
  };

  beforeAll(async () => {
    await resetDb();
    a = await seedOrg('a@entitled.test');
    b = await seedOrg('b@entitled.test');
    tokenA = await loginAs(app, 'a@entitled.test', ADMIN_PASSWORD);
    tokenB = await loginAs(app, 'b@entitled.test', ADMIN_PASSWORD);
    patientA = await makePatient(tokenA, a, '+966500001111');
    patientB = await makePatient(tokenB, b, '+966500002222');
  });
  afterAll(disconnectDb);

  const as = (token: string) => ({
    get: (path: string) => request(app).get(`/api/v1${path}`).set(bearer(token)),
    post: (path: string, body: object = {}) => request(app).post(`/api/v1${path}`).set(bearer(token)).send(body),
    put: (path: string, body: object = {}) => request(app).put(`/api/v1${path}`).set(bearer(token)).send(body),
  });

  it('a clinic on the full plan sees every module and the Enterprise defaults', async () => {
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'a@entitled.test', password: ADMIN_PASSWORD });
    const user = login.body.data.user;
    expect(user.modules).toEqual(expect.arrayContaining(['core.segmentation', 'dental.perio', 'clinical.exchange', 'org.multibranch']));
    // 038: a records module of a specialty the clinic does not hold reads as read-only (its records would stay readable);
    // the clinic app shows its screens only with the module itself or existing records (SC-004).
    expect(user.read_only_modules).toEqual(['core.accounting', 'derm.chart']);
    // 079 WP-24 T140-01: the session also says *why* a read-only module is read-only, for the reasons a purchase cannot fix - so the refusal a clinic
    // meets on a locked section can name the specialty, an override or a switch instead of pointing at a plan that would grant nothing.
    expect(user.withheld_modules['derm.chart']).toEqual({ reason: 'specialty', flag_state: null, prerequisite: null });
    // A module the plan simply does not carry stays out of the map: a purchase would fix it, so its refusal keeps the plan wording.
    expect(user.withheld_modules['core.accounting']).toBeUndefined();
    expect(user.features).toContain('dental.perio');
    expect(user.organization.plan).toMatchObject({ code: 'enterprise' });
    expect(user.permissions).toContain('segmentation:read');
  });

  describe.each([
    ['core.segmentation', 'GET', '/segments/options'],
    ['core.segmentation', 'GET', '/segments'],
    ['dental.perio.research', 'GET', `/perio-analytics/calibration`],
    ['dental.perio.research', 'POST', '/clinical-exports/cohort'],
    ['clinical.exchange', 'GET', `/perio-exams/${UUID}/export`],
  ] as const)('tool module %s off — %s %s', (key, method, path) => {
    beforeAll(() => turnOff(a.organizationId, key));
    afterAll(() => turnOn(a.organizationId, key));

    it('answers 403 module_not_entitled; the other clinic is unaffected', async () => {
      const refused = method === 'GET' ? await as(tokenA).get(path) : await as(tokenA).post(path);
      expect(refused.status).toBe(403);
      // #115: an override switched the module off for this clinic; the sentence names that, not the plan.
      expect(refused.body.message).toMatch(/switched off for your clinic/i);
      const open = method === 'GET' ? await as(tokenB).get(path) : await as(tokenB).post(path);
      expect(open.status).not.toBe(403);
    });
  });

  /**
   * #115: these two cases edit the plan row every organisation points at (`tests/setup/db.ts` seeds one plan, `enterprise`, for
   * all of them), which is only safe because each CI shard runs `--maxWorkers=1` against its own database. If files ever run in
   * parallel, they become cross-file races: another suite resolving entitlements while the module is out of the plan would see a
   * clinic that is not real. The finally blocks restore the keys and call `bustAll`, which moves the global version key, so no
   * cache written inside the window survives it - that part holds under any worker count, the row edit itself does not.
   */
  // #115: the other half of the distinction - a module the plan does not carry at all says the plan, and the same route answers
  // the specialty sentence for a module the plan does carry. Both are `module_not_entitled`; `error.cause` is what differs.
  it('a module the plan does not carry names the plan', async () => {
    // The test database seeds one plan per clinic, so the module is taken out of this clinic's own plan for the length of the
    // case rather than switching plans (there is no 'starter' row here). `updated_at` is deliberately left to move: the stamp
    // then changes on both writes, so nothing cached while the module was missing can be served after the restore.
    const before = await prisma.organization.findUniqueOrThrow({ where: { id: a.organizationId }, select: { plan_id: true } });
    const plan = await prisma.plan.findUniqueOrThrow({ where: { id: before.plan_id }, select: { module_keys: true } });
    await prisma.plan.update({ where: { id: before.plan_id }, data: { module_keys: plan.module_keys.filter((k) => k !== 'core.segmentation') } });
    await entitlementService.bustAll();
    try {
      const refused = await as(tokenA).get('/segments/options');
      expect(refused.status).toBe(403);
      expect(refused.body.message).toMatch(/not included in your clinic plan/i);
      expect(refused.body.error).toMatchObject({ code: 'module_not_entitled', cause: 'plan' });
    } finally {
      await prisma.plan.update({ where: { id: before.plan_id }, data: { module_keys: plan.module_keys } });
      await entitlementService.bustAll();
    }
  });

  it('the single-patient clinical export stays open when clinical.exchange is off', async () => {
    await turnOff(a.organizationId, 'clinical.exchange');
    const res = await as(tokenA).get(`/patients/${patientA}/clinical-export`);
    expect(res.status).toBe(200);
    await turnOn(a.organizationId, 'clinical.exchange');
  });

  describe.each([
    ['dental.perio', 'GET', `/patients/${'$P'}/perio-exams`, 'POST', `/patients/${'$P'}/perio-exams`],
    ['dental.chart', 'GET', `/patients/${'$P'}/dental-chart`, 'POST', `/patients/${'$P'}/dental-chart`],
    ['core.billing.insurance', 'GET', '/insurance-companies', 'POST', '/insurance-companies'],
    ['core.intake', 'GET', `/encounters/${UUID}/intake`, 'PUT', `/encounters/${UUID}/intake`],
  ] as const)('record module %s off', (key, readMethod, readPath, writeMethod, writePath) => {
    beforeAll(() => turnOff(a.organizationId, key));
    afterAll(() => turnOn(a.organizationId, key));

    it('reads continue, writes answer 403 module_not_entitled', async () => {
      const read = await as(tokenA).get(readPath.replace('$P', patientA));
      expect(read.status).not.toBe(403);
      expect(readMethod).toBe('GET');
      const write = writeMethod === 'POST' ? await as(tokenA).post(writePath.replace('$P', patientA)) : await as(tokenA).put(writePath);
      expect(write.status).toBe(403);
      expect(JSON.stringify(write.body)).toMatch(/switched off for your clinic/i);
      const other = writeMethod === 'POST' ? await as(tokenB).post(writePath.replace('$P', patientB)) : await as(tokenB).put(writePath);
      expect(other.status).not.toBe(403);
    });
  });

  /**
   * 079 (WP-15 T098-03): the stock and supplier routes accept either pair - accounting's, or the capability's own - so a clinic that bought inventory
   * and not bookkeeping works its own screen (#624). What had no proof is the other half of that boundary: with the capability withheld, the clinic
   * keeps reading its stock and its suppliers and every write answers 403 `module_not_entitled`. `entitled` in `permission.service.ts` is what does
   * it - it strips every non-read pair of a withheld record module - and these are the pairs it has to strip for these two capabilities.
   */
  describe('a withheld inventory or procurement capability', () => {
    afterEach(async () => {
      await turnOn(a.organizationId, 'core.inventory');
      await turnOn(a.organizationId, 'core.procurement');
    });

    it('keeps the stock reads and refuses the stock writes', async () => {
      await turnOff(a.organizationId, 'core.inventory');
      expect((await as(tokenA).get('/accounting/stock-balances')).status).not.toBe(403);
      expect((await as(tokenA).get('/accounting/stock-items')).status).not.toBe(403);
      const write = await as(tokenA).post('/accounting/stock-items', { sku: 'SKU-1', name: 'Gloves' });
      expect(write.status).toBe(403);
      // The code, not the sentence: the sentence names *why* the module is gone (plan, specialty, override or flag), and this case withholds it
      // with an override - so pinning the wording would pin a reason the assertion is not about.
      expect(write.body.error).toMatchObject({ code: 'module_not_entitled' });
      expect((await as(tokenA).post('/accounting/stock-movements', { item_id: UUID, kind: 'receipt', quantity_milli: 1000 })).status).toBe(403);
      // The other clinic still writes its own stock.
      expect((await as(tokenB).post('/accounting/stock-items', { sku: 'SKU-2', name: 'Masks' })).status).not.toBe(403);
    });

    it('keeps the supplier reads and refuses the supplier write', async () => {
      await turnOff(a.organizationId, 'core.procurement');
      expect((await as(tokenA).get('/accounting/suppliers')).status).not.toBe(403);
      const write = await as(tokenA).post('/accounting/suppliers', { name: 'Supplier' });
      expect(write.status).toBe(403);
      // The code, not the sentence: the sentence names *why* the module is gone (plan, specialty, override or flag), and this case withholds it
      // with an override - so pinning the wording would pin a reason the assertion is not about.
      expect(write.body.error).toMatchObject({ code: 'module_not_entitled' });
      expect((await as(tokenB).post('/accounting/suppliers', { name: 'Other supplier' })).status).not.toBe(403);
    });
  });

  // #115: when the plan is missing the module *and* the clinic lacks the specialty, the plan is the blocker - a clinic sent to ask for
  // a specialty it would still be refused for has been misdirected again. Built here because no seeded plan can be both-missing: 038
  // gives derm.chart to every plan, so the module is taken out of the clinic's plan for the length of this case.
  it('names the plan, not the specialty, when both are missing', async () => {
    const before = await prisma.organization.findUniqueOrThrow({ where: { id: a.organizationId }, select: { plan_id: true } });
    const plan = await prisma.plan.findUniqueOrThrow({ where: { id: before.plan_id }, select: { module_keys: true } });
    await prisma.plan.update({ where: { id: before.plan_id }, data: { module_keys: plan.module_keys.filter((k) => k !== 'derm.chart') } });
    await entitlementService.bustAll();
    try {
      const refused = await as(tokenA).post(`/patients/${patientA}/lesions`, { body_site: 'face', kind: 'macule' });
      expect(refused.status).toBe(403);
      expect(refused.body.error).toMatchObject({ code: 'module_not_entitled', cause: 'plan' });
      expect(JSON.stringify(refused.body)).toMatch(/not included in your clinic plan/i);
      expect(JSON.stringify(refused.body)).not.toMatch(/specialty/i);
    } finally {
      await prisma.plan.update({ where: { id: before.plan_id }, data: { module_keys: plan.module_keys } });
      await entitlementService.bustAll();
    }
  });

  // #115: a live override is granted for this clinic, so the plan is not what is stopping it (`compute`: an override beats the plan and
  // the flag). With the module out of the plan *and* the specialty missing, the specialty is the only remaining blocker and the only
  // fixable one - so that is the sentence, and the both-missing case above cannot catch this because it sets no override.
  it('names the specialty when an override grants the module but the specialty is missing', async () => {
    const before = await prisma.organization.findUniqueOrThrow({ where: { id: a.organizationId }, select: { plan_id: true } });
    const plan = await prisma.plan.findUniqueOrThrow({ where: { id: before.plan_id }, select: { module_keys: true } });
    await prisma.plan.update({ where: { id: before.plan_id }, data: { module_keys: plan.module_keys.filter((k) => k !== 'derm.chart') } });
    await prisma.tenantFeatureOverride.upsert({
      where: { organization_id_key: { organization_id: a.organizationId, key: 'derm.chart' } },
      create: { organization_id: a.organizationId, key: 'derm.chart', enabled: true, reason: 'test', ends_at: new Date(Date.now() + 86_400_000), set_by: '00000000-0000-4000-8000-000000000001' },
      update: { enabled: true, ends_at: new Date(Date.now() + 86_400_000) },
    });
    await entitlementService.bustAll();
    try {
      const refused = await as(tokenA).post(`/patients/${patientA}/lesions`, { body_site: 'face', kind: 'macule' });
      expect(refused.status).toBe(403);
      expect(refused.body.error).toMatchObject({ code: 'module_not_entitled', cause: 'specialty' });
      expect(JSON.stringify(refused.body)).toMatch(/specialty/i);
      expect(JSON.stringify(refused.body)).not.toMatch(/not included in your clinic plan/i);
    } finally {
      await prisma.tenantFeatureOverride.deleteMany({ where: { organization_id: a.organizationId, key: 'derm.chart' } });
      await prisma.plan.update({ where: { id: before.plan_id }, data: { module_keys: plan.module_keys } });
      await entitlementService.bustAll();
    }
  });

  // F1 (audit C2-17): the dermatology records module belongs to a specialty these clinics do not hold (038), so its writes are refused - and
  // the refusal is the module gate (403 module_not_entitled), not a missing permission (the owner holds derm_chart write). The clinic that
  // holds the specialty is tests/derm/lesions.test.ts; an override alone does not entitle a specialty module (P32: the specialty must be held).
  describe('records module derm.chart (specialty dermatology) - C2-17', () => {
    it('a clinic without dermatology reads the skin record and is refused every write with module_not_entitled', async () => {
      const read = await as(tokenA).get(`/patients/${patientA}/skin`);
      expect(read.status).not.toBe(403);
      const write = await as(tokenA).post(`/patients/${patientA}/lesions`, { body_site: 'face', kind: 'macule' });
      expect(write.status).toBe(403);
      // #115: the plan lists derm.chart (038 gives it to every plan), so the sentence must name the specialty - otherwise a clinic
      // reads "not in your plan", finds the module in its plan, and has no next step.
      expect(JSON.stringify(write.body)).toMatch(/specialty/i);
      expect(JSON.stringify(write.body)).not.toMatch(/not included in your clinic plan/i);
      expect(write.body.error).toMatchObject({ code: 'module_not_entitled', cause: 'specialty' });
      const other = await as(tokenA).post(`/derm-lesions/${UUID}/observations`, {});
      expect(other.status).toBe(403);
      expect(JSON.stringify(other.body)).toMatch(/specialty/i);
    });
  });

  it('the session payload lists modules, read-only modules and features, and follows a change after the cache bust', async () => {
    await turnOff(a.organizationId, 'dental.perio');
    await turnOff(a.organizationId, 'core.segmentation');
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'a@entitled.test', password: ADMIN_PASSWORD });
    const user = login.body.data.user;
    expect(user.modules).not.toContain('dental.perio');
    expect(user.modules).not.toContain('core.segmentation');
    expect(user.read_only_modules).toContain('dental.perio');
    expect(user.read_only_modules).not.toContain('core.segmentation');
    expect(user.features).not.toContain('dental.perio');
    expect(user.permissions).not.toContain('segmentation:read');
    expect(user.permissions).toContain('perio_chart:read');
    expect(user.permissions).not.toContain('perio_chart:write');
    // #47: the pairs the plan removed are named in the payload, so the screen can say why a control is off instead of
    // leaving it out. The read pair of the same record module stays in `permissions` and is not withheld.
    expect(user.withheld_permissions).toEqual(expect.arrayContaining(['perio_chart:write', 'segmentation:read']));
    expect(user.withheld_permissions).not.toContain('perio_chart:read');

    const status = await as(tokenA).get('/auth/status');
    expect(status.body.data.read_only_modules).toContain('dental.perio');

    await turnOn(a.organizationId, 'dental.perio');
    await turnOn(a.organizationId, 'core.segmentation');
    const again = await as(tokenA).get('/auth/status');
    expect(again.body.data.modules).toEqual(expect.arrayContaining(['dental.perio', 'core.segmentation']));
  });

  it('requireFeature answers 403 feature_not_entitled when a sub-feature is off', async () => {
    const { requireFeature } = await import('../../src/middleware/feature.middleware');
    const run = async (orgId: string) => {
      let status = 200;
      let body: unknown;
      const res = { status: (s: number) => ({ json: (b: unknown) => { status = s; body = b; } }) } as never;
      let passed = false;
      await requireFeature('dental.perio.3d')({ user: { organization_id: orgId } } as never, res, () => { passed = true; });
      return { status, body, passed };
    };
    await prisma.plan.update({ where: { id: '00000000-0000-4000-8000-0000000000e1' }, data: { module_keys: { push: 'dental.perio.3d' } } });
    await entitlementService.bust(a.organizationId);
    await entitlementService.bust(b.organizationId);
    expect((await run(a.organizationId)).passed).toBe(true);
    await turnOff(a.organizationId, 'dental.perio.3d');
    const refused = await run(a.organizationId);
    expect(refused.passed).toBe(false);
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toMatch(/feature_not_entitled|not included/);
    expect((await run(b.organizationId)).passed).toBe(true);
  });
});
