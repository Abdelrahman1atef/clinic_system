import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { msg } from '../setup/i18n';

/** Spec §9 rule 6 + §21 (US2, SC-001). */
describe('encounters: procedures', () => {
  let ctx: SeededContext;
  let provider: { id: string; token: string };
  let patientId: string;
  let encounterId: string;
  let serviceId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { schedule: false });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    const service = await prisma.service.create({ data: { branch_id: ctx.branchId, organization_id: ctx.organizationId, name: 'Composite filling', duration: 45, default_price: 350 } });
    serviceId = service.id;
    const created = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ patient_id: patientId, chief_complaint: 'Filling day' });
    encounterId = created.body.data.id;
  });
  afterAll(disconnectDb);

  it('snapshots name/price from the service, computes the total, and survives a later price change', async () => {
    // 051 (MVP v1.49 §9 rule 27): a service on a tooth is quantity 1 — the quantity × price total is checked on a toothless row.
    const res = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ service_id: serviceId, tooth_number: 14, tooth_surface: ['M', 'O'], discount: '50.00' });
    expect(res.status).toBe(201);
    expect(res.body.data.name).toBe('Composite filling');
    expect(res.body.data.unit_price).toBe('350.00');
    expect(res.body.data.total_price).toBe('300.00');
    const twice = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ service_id: serviceId, quantity: 2, discount: '50.00' });
    expect(twice.status).toBe(201);
    expect(twice.body.data.total_price).toBe('650.00');

    await prisma.service.update({ where: { id: serviceId }, data: { default_price: 999 } });
    const list = await request(app).get(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token));
    const row = list.body.data.find((p: { id: string }) => p.id === res.body.data.id);
    expect(row.unit_price).toBe('350.00');
  });

  it('allows different teeth but rejects concurrent copies of the same active service on a tooth', async () => {
    const add = (tooth: number) => request(app).post(`/api/v1/encounters/${encounterId}/procedures`)
      .set(bearer(provider.token)).send({ service_id: serviceId, tooth_number: tooth });
    const results = await Promise.all([add(15), add(15), add(16)]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 201, 409]);
    const conflict = results.find((result) => result.status === 409);
    expect(conflict?.body.message).toBe(msg('errors.duplicate_tooth_service'));
    const other = results[2].body.data;
    const moved = await request(app).put(`/api/v1/procedures/${other.id}`).set(bearer(provider.token)).send({ tooth_number: 15 });
    expect(moved.status).toBe(409);
  });

  it('allows a standalone procedure without a service_id when name/unit_price are given', async () => {
    const res = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'Custom whitening', unit_price: '120.00' });
    expect(res.status).toBe(201);
    expect(res.body.data.total_price).toBe('120.00');

    const missing = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ description: 'no name/price' });
    expect(missing.status).toBe(400);
  });

  it('bounds the discount at the subtotal', async () => {
    const res = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'Cleaning', unit_price: '100.00', quantity: 1, discount: '150.00' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(msg('errors.discount_exceeds_total'));
  });

  it('validates tooth number and surface', async () => {
    const badTooth = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'X', unit_price: '10', tooth_number: 99 });
    expect(badTooth.status).toBe(400);
    const badSurface = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'X', unit_price: '10', tooth_surface: ['Z'] });
    expect(badSurface.status).toBe(400);
  });

  it('rejects deciduous tooth numbers outside the FDI 51-55/61-65/71-75/81-85 quadrants (010 tightened range)', async () => {
    for (const n of [56, 60, 86]) {
      const res = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'X', unit_price: '10', tooth_number: n });
      expect(res.status).toBe(400);
    }
  });

  it('accepts valid deciduous tooth numbers (010 tightened range)', async () => {
    for (const n of [55, 61, 85]) {
      const res = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'X', unit_price: '10', tooth_number: n });
      expect(res.status).toBe(201);
    }
  });

  it('rejects quantity below 1', async () => {
    const res = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'X', unit_price: '10', quantity: 0 });
    expect(res.status).toBe(400);
  });

  it('cancels a procedure (status update) instead of deleting it — the row stays listed', async () => {
    const created = await request(app).post(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token)).send({ name: 'To cancel', unit_price: '20.00' });
    const cancelled = await request(app).put(`/api/v1/procedures/${created.body.data.id}`).set(bearer(provider.token)).send({ status: 'cancelled' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('cancelled');

    const list = await request(app).get(`/api/v1/encounters/${encounterId}/procedures`).set(bearer(provider.token));
    expect(list.body.data.some((p: { id: string }) => p.id === created.body.data.id)).toBe(true);
  });
});
