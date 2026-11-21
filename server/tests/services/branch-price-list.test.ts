import request from 'supertest';
import app from '../../src/app';
import * as service from '../../src/modules/service/service.service';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';

/**
 * Owner note 2026-11-12: a branch has its own price list, and a branch made after the clinic was set up used to start with none.
 * A new branch now starts with the oldest branch's list; an already-empty branch can be filled from another one. Both are
 * insert-only by name, never copy the code, and never touch a service the branch already has.
 */
describe('a branch price list (owner note 2026-11-12)', () => {
  let ctx: SeededContext;
  let token: string;
  let categoryId: string;

  const namesOf = async (branchId: string) => (await prisma.service.findMany({ where: { branch_id: branchId }, select: { name: true } })).map((s) => s.name).sort();
  const newBranch = async (code: string) => (await request(app).post('/api/v1/branches').set(bearer(token)).send({ name: code, code, country: 'SA' })).body.data.id as string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    categoryId = (await prisma.serviceCategory.create({ data: { organization_id: ctx.organizationId, name: 'Surgery' } })).id;
    await prisma.service.createMany({
      data: [
        { organization_id: ctx.organizationId, branch_id: ctx.branchId, name: 'Wisdom tooth removal', name_ar: 'خلع ضرس العقل', default_price: 700, code: 'WT-1', category_id: categoryId },
        { organization_id: ctx.organizationId, branch_id: ctx.branchId, name: 'Old service', default_price: 50, status: 'inactive' },
      ],
    });
  });
  afterAll(disconnectDb);

  it('gives a new branch the price list of the first branch, with category and price, without the code', async () => {
    const branchId = await newBranch('NEW1');
    expect(await namesOf(branchId)).toEqual(['Old service', 'Wisdom tooth removal']);
    const copy = await prisma.service.findFirstOrThrow({ where: { branch_id: branchId, name: 'Wisdom tooth removal' } });
    expect(copy.category_id).toBe(categoryId);
    expect(Number(copy.default_price)).toBe(700);
    expect(copy.name_ar).toBe('خلع ضرس العقل');
    expect(copy.code).toBeNull();
    expect((await prisma.service.findFirstOrThrow({ where: { branch_id: branchId, name: 'Old service' } })).status).toBe('inactive');
  });

  it('rolls back a new main branch when its initial price list cannot be copied', async () => {
    const copy = jest.spyOn(service, 'copyPriceListToNewBranch').mockRejectedValueOnce(new Error('Forced copy failure'));
    try {
      const result = await request(app).post('/api/v1/branches').set(bearer(token))
        .send({ name: 'Failed main branch', code: 'FAIL-COPY', country: 'SA', is_main: true });
      expect(result.status).toBe(500);
      expect(await prisma.branch.findFirst({
        where: { organization_id: ctx.organizationId, code: 'FAIL-COPY' },
      })).toBeNull();
      expect(await prisma.branch.findUniqueOrThrow({ where: { id: ctx.branchId } })).toMatchObject({ is_main: true });
    } finally {
      copy.mockRestore();
    }
  });

  it('fills an empty active branch from another one, once, and leaves existing services alone', async () => {
    const empty = (await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Empty', code: 'EMPTY' } })).id;
    // The header makes the empty branch the active one, so the copy goes INTO it.
    const first = await request(app).post('/api/v1/services/copy-from-branch').set(bearer(token)).set('X-Branch-Id', empty).send({ from_branch_id: ctx.branchId });
    expect(first.status).toBe(201);
    expect(first.body.data.added).toBe(2);
    const again = await request(app).post('/api/v1/services/copy-from-branch').set(bearer(token)).set('X-Branch-Id', empty).send({ from_branch_id: ctx.branchId });
    expect(again.body.data.added).toBe(0);
    expect(await namesOf(empty)).toEqual(['Old service', 'Wisdom tooth removal']);
  });

  it('copies each service once when two requests target the same branch', async () => {
    const target = await prisma.branch.create({ data: {
      organization_id: ctx.organizationId, name: 'Concurrent copy', code: 'COPY-RACE',
    } });
    const copy = () => request(app).post('/api/v1/services/copy-from-branch')
      .set(bearer(token)).set('X-Branch-Id', target.id).send({ from_branch_id: ctx.branchId });

    const copies = await Promise.all([copy(), copy()]);

    expect(copies.map(({ status }) => status)).toEqual([201, 201]);
    expect(copies.map(({ body }) => body.data.added).sort()).toEqual([0, 2]);
    expect(await namesOf(target.id)).toEqual(['Old service', 'Wisdom tooth removal']);
  });

  it('refuses to copy a branch into itself and a branch of another clinic', async () => {
    const same = await request(app).post('/api/v1/services/copy-from-branch').set(bearer(token)).send({ from_branch_id: ctx.branchId });
    expect(same.status).toBe(409);
    const foreign = await request(app).post('/api/v1/services/copy-from-branch').set(bearer(token)).send({ from_branch_id: '00000000-0000-4000-8000-000000000000' });
    expect(foreign.status).toBe(404);
  });
});
