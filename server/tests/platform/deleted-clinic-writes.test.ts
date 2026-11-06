import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { setLimitOverride } from '../../src/middleware/rate-limit.middleware';
import { bustStatus } from '../../src/shared/tenant-status';
import { PLATFORM_API, createAdmin, platformBearer, platformSignIn, stepUp, type PlatformSessionInfo } from '../setup/platform';

/**
 * 034 (section 25 L10), todo-later 666: nothing reaches a deleted organisation. The clinic side refuses every request (`tenantRefusal`); the console now does the same for
 * a change under `/tenants/:id/...` - 403 `organization_deleted` before any service runs - while reads of the tenant card and its history keep answering.
 */
let ctx: SeededContext;
let owner: PlatformSessionInfo;

const setStatus = async (status: 'active' | 'deleted') => {
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status } });
  await bustStatus(ctx.organizationId); // the 60-second status cache
};
const post = (action: string, id: string = ctx.organizationId) =>
  request(app).post(`${PLATFORM_API}/tenants/${id}/${action}`).set(platformBearer(owner.token)).send({ reason: 'A reason of some length' });
const get = (suffix: string, id: string = ctx.organizationId) => request(app).get(`${PLATFORM_API}/tenants/${id}${suffix}`).set(platformBearer(owner.token));

beforeAll(async () => {
  setLimitOverride('platform-signin', 10_000);
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  owner = await platformSignIn(app, await createAdmin({ role: 'platform_owner' }));
  await stepUp(app, owner);
});
beforeEach(() => setStatus('active'));
afterAll(async () => {
  await setStatus('active');
  setLimitOverride('platform-signin', undefined);
  await disconnectDb();
});

describe('a console change to a deleted clinic', () => {
  it('is refused with 403 organization_deleted, and nothing is written', async () => {
    await setStatus('deleted');
    for (const action of ['suspend', 'reactivate', 'cancel']) {
      const res = await post(action);
      expect({ action, status: res.status, code: res.body?.error?.code }).toEqual({ action, status: 403, code: 'organization_deleted' });
    }
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } })).status).toBe('deleted');
    expect(await prisma.organizationStatusChange.count({ where: { organization_id: ctx.organizationId } })).toBe(0);
  });

  it('still lets the console read the tenant card and its status history', async () => {
    await setStatus('deleted');
    expect((await get('')).status).toBe(200);
    expect((await get('/status-history')).status).toBe(200);
  });

  it('is not affected for a clinic that is not deleted (a suspend still works)', async () => {
    const res = await post('suspend');
    expect(res.status).toBe(200);
    expect(res.body.data.tenant).toMatchObject({ id: ctx.organizationId, status: 'suspended' });
  });

  it('does not tell a caller without a platform token which ids are deleted or missing: the route’s own 401', async () => {
    await setStatus('deleted');
    const anonymous = (id: string) => request(app).post(`${PLATFORM_API}/tenants/${id}/suspend`).send({ reason: 'A reason of some length' });
    expect((await anonymous(ctx.organizationId)).status).toBe(401);
    expect((await anonymous('00000000-0000-4000-8000-0000000000dd')).status).toBe(401);
    expect((await request(app).post(`${PLATFORM_API}/tenants/${ctx.organizationId}/suspend`).set(platformBearer('not-a-token')).send({ reason: 'A reason of some length' })).status).toBe(401);
  });

  it('leaves an id that was never a clinic to the routes own answer (not found), for a change and for a read', async () => {
    const missing = '00000000-0000-4000-8000-0000000000dd';
    const change = await post('suspend', missing);
    expect(change.status).toBe(404);
    expect(change.body?.error?.code).not.toBe('organization_deleted');
    expect((await get('', missing)).status).toBe(404);
  });
});
