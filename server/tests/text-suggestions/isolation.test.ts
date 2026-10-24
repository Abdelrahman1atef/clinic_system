import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, type SeededContext } from '../setup/auth';
import { createClinic } from '../setup/identity';

const API = '/api/v1/text-suggestions';

/** 040 (MVP v1.36 §3 S9, §25 P57–P60): two clinics never see, change or delete each other's suggestions. */
describe('text suggestions: two clinics', () => {
  let a: SeededContext;
  let tokenA: string;
  let tokenB: string;
  let clinicRowA: string;
  let personalRowA: string;
  const appClient = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });

  beforeAll(async () => {
    await resetDb();
    a = await seedOrgBranchAdmin();
    tokenA = await loginAs(app);
    const b = await createClinic('Clinic B');
    tokenB = (await createUserWithRoles(app, { ...b, roleId: b.roles.owner, userId: '' }, ['owner'])).token;

    const base = { context: 'chief_complaint', language: 'en', body: 'Pain on chewing on the lower left for one week.' };
    clinicRowA = (await request(app).post(API).set(bearer(tokenA)).send({ ...base, title: 'A clinic row', scope: 'clinic' })).body.data.id;
    personalRowA = (await request(app).post(API).set(bearer(tokenA)).send({ ...base, title: 'A personal row', scope: 'mine' })).body.data.id;
    await request(app).post(API).set(bearer(tokenB)).send({ ...base, title: 'B clinic row', scope: 'clinic' });
  });
  afterAll(async () => {
    await appClient.$disconnect();
    await disconnectDb();
  });

  it("lists only the caller's clinic", async () => {
    const listed = await request(app).get(`${API}?context=chief_complaint`).set(bearer(tokenB));
    expect((listed.body.data.items as Array<{ title: string }>).map((i) => i.title)).toEqual(['B clinic row']);
    const managed = await request(app).get(`${API}/manage`).set(bearer(tokenB));
    expect((managed.body.data.items as Array<{ title: string }>).map((i) => i.title)).toEqual(['B clinic row']);
  });

  it("answers not found for another clinic's rows and leaves them unchanged", async () => {
    for (const id of [clinicRowA, personalRowA]) {
      expect((await request(app).put(`${API}/${id}`).set(bearer(tokenB)).send({ title: 'Taken' })).status).toBe(404);
      expect((await request(app).delete(`${API}/${id}`).set(bearer(tokenB))).status).toBe(404);
    }
    const rows = await prisma.textSuggestion.findMany({ where: { id: { in: [clinicRowA, personalRowA] } } });
    expect(rows.map((r) => [r.title, r.deleted_at])).toEqual(expect.arrayContaining([['A clinic row', null], ['A personal row', null]]));
  });

  it('is under forced row-level security: the application role reads only the organisation of its transaction', async () => {
    const seen = await appClient.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.organization_id', ${a.organizationId}, true)`;
      return tx.textSuggestion.findMany({ select: { title: true } });
    });
    expect(seen.map((r) => r.title).sort()).toEqual(['A clinic row', 'A personal row']);
    expect(await appClient.$transaction((tx) => tx.textSuggestion.count())).toBe(0);
  });
});
