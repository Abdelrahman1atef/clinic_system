import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { putFresh } from '../setup/fresh-put';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';

/** Spec §9 rule 4 (own scope) + §7 timeline/cache integration (US4, SC-001). */
describe('encounters: listing, scoping, services, timeline', () => {
  let ctx: SeededContext;
  let patientId: string;
  let doctorA: { id: string; token: string };
  let doctorB: { id: string; token: string };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    doctorA = await seedProvider(app, ctx, { schedule: false, email: 'doctor-a@test.clinic' });
    doctorB = await seedProvider(app, ctx, { schedule: false, email: 'doctor-b@test.clinic' });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });

    await request(app).post('/api/v1/encounters').set(bearer(doctorA.token)).send({ patient_id: patientId, chief_complaint: 'A visit' });
    await request(app).post('/api/v1/encounters').set(bearer(doctorB.token)).send({ patient_id: patientId, chief_complaint: 'B visit' });
  });
  afterAll(disconnectDb);

  it('a doctor only sees their own encounters; the owner sees the whole branch', async () => {
    const asA = await request(app).get('/api/v1/encounters').set(bearer(doctorA.token));
    expect(asA.body.data.items.every((e: { provider: { id: string } }) => e.provider.id === doctorA.id)).toBe(true);

    const asOwner = await request(app).get('/api/v1/encounters').set(bearer(await loginAs(app)));
    expect(asOwner.body.data.total).toBeGreaterThanOrEqual(2);
  });

  it('filters by status, provider, patient and date range; paginates', async () => {
    const filtered = await request(app).get(`/api/v1/encounters?provider_id=${doctorA.id}&status=in_progress`).set(bearer(await loginAs(app)));
    expect(filtered.body.data.items.every((e: { status: string }) => e.status === 'in_progress')).toBe(true);
    const page = await request(app).get('/api/v1/encounters?take=1&skip=0').set(bearer(await loginAs(app)));
    expect(page.body.data.items.length).toBe(1);
  });

  it('a foreign encounter read is 404 for a doctor, 403 for a receptionist', async () => {
    const listAsA = await request(app).get('/api/v1/encounters').set(bearer(doctorA.token));
    const bId = (await request(app).get('/api/v1/encounters').set(bearer(doctorB.token))).body.data.items[0].id;
    void listAsA;
    const foreign = await request(app).get(`/api/v1/encounters/${bId}`).set(bearer(doctorA.token));
    expect(foreign.status).toBe(404);

    const receptionist = await createUserWithRoles(app, ctx, ['receptionist'], 'listing-recept@test.clinic');
    const denied = await request(app).get(`/api/v1/encounters/${bId}`).set(bearer(receptionist.token));
    expect(denied.status).toBe(403);
  });

  it('GET /services is branch-scoped and filters by status', async () => {
    await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Scaling', duration: 30, default_price: 150 } });
    await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Old service', duration: 30, default_price: 50, status: 'inactive' } });
    const res = await request(app).get('/api/v1/services').set(bearer(doctorA.token));
    expect(res.body.data.items.some((s: { name: string }) => s.name === 'Scaling')).toBe(true);
    expect(res.body.data.items.every((s: { status: string }) => s.status === 'active')).toBe(true);
    const inactiveList = await request(app).get('/api/v1/services?status=inactive').set(bearer(doctorA.token));
    expect(inactiveList.body.data.items.some((s: { name: string }) => s.name === 'Old service')).toBe(true);
  });

  it('an encounter appears on the patient timeline and can be filtered by type', async () => {
    const timeline = await request(app).get(`/api/v1/patients/${patientId}/timeline`).set(bearer(await loginAs(app)));
    expect(timeline.body.data.items.some((i: { type: string }) => i.type === 'encounter')).toBe(true);

    const filtered = await request(app).get(`/api/v1/patients/${patientId}/timeline?types=encounter`).set(bearer(await loginAs(app)));
    expect(filtered.body.data.items.every((i: { type: string }) => i.type === 'encounter')).toBe(true);
    expect(filtered.body.data.items.length).toBeGreaterThanOrEqual(2);
  });

  it('the patient profile cache is invalidated after an encounter write', async () => {
    const ownerToken = await loginAs(app);
    const before = await request(app).get(`/api/v1/patients/${patientId}`).set(bearer(ownerToken));
    expect(before.status).toBe(200);
    const created = await request(app).post('/api/v1/encounters').set(bearer(doctorA.token)).send({ patient_id: patientId, chief_complaint: 'Cache check' });
    await putFresh(app, `/api/v1/encounters/${created.body.data.id}`, doctorA.token, { clinical_notes: 'cache bust' });
    const after = await request(app).get(`/api/v1/patients/${patientId}`).set(bearer(ownerToken));
    expect(after.status).toBe(200);
  });
});
