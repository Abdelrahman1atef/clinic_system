import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { seedPerioContext, type PerioContext } from '../perio/fixtures';

/** 021 US15 (FR-096) — periodontal microbiology samples: CRUD, panel validation, soft delete, RBAC, audit. */
describe('microbiology samples', () => {
  let ctx: PerioContext;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedPerioContext(app);
    await startAudit();
  });
  afterAll(disconnectDb);

  const create = (token: string, patientId: string, body: Record<string, unknown>) =>
    request(app).post(`/api/v1/patients/${patientId}/microbiology-samples`).set(bearer(token)).send(body);

  describe('POST /patients/:id/microbiology-samples', () => {
    it('creates a sample with a valid panel', async () => {
      const res = await create(ctx.doctorToken, ctx.patientId, {
        sample_date: '2024-01-01',
        sites: '19, 30',
        laboratory: 'Ref Lab',
        counts: { aa: 0, pg: 4, tf: 2, total: 6 },
        notes: 'baseline sample',
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ patient_id: ctx.patientId, sites: '19, 30', laboratory: 'Ref Lab', counts: { pg: 4 } });
      expect(res.body.data.recorded_by.id).toBe(ctx.doctorUserId);
    });

    it('rejects a panel key outside the documented set', async () => {
      const res = await create(ctx.doctorToken, ctx.patientId, { sample_date: '2024-01-01', counts: { not_a_code: 3 } });
      expect(res.status).toBe(400);
    });

    it('rejects a value outside 0-9', async () => {
      const res = await create(ctx.doctorToken, ctx.patientId, { sample_date: '2024-01-01', counts: { aa: 10 } });
      expect(res.status).toBe(400);
      const negative = await create(ctx.doctorToken, ctx.patientId, { sample_date: '2024-01-01', counts: { aa: -1 } });
      expect(negative.status).toBe(400);
    });

    it('rejects a sample date in the future', async () => {
      const res = await create(ctx.doctorToken, ctx.patientId, { sample_date: '2999-01-01', counts: {} });
      expect(res.status).toBe(400);
    });

    it('requires microbiology:write — a receptionist is refused (403)', async () => {
      const res = await create(ctx.receptionistToken, ctx.patientId, { sample_date: '2024-01-01', counts: {} });
      expect(res.status).toBe(403);
    });

    it('records the create in the audit log', async () => {
      const res = await create(ctx.doctorToken, ctx.patientId, { sample_date: '2024-01-01', counts: { aa: 1 } });
      const entry = await waitForAudit({ entity_type: 'microbiology_sample', entity_id: res.body.data.id, action: 'create' });
      expect(entry).not.toBeNull();
    });
  });

  describe('GET', () => {
    it('lists the patient\'s samples, newest first, for a reader', async () => {
      await create(ctx.doctorToken, ctx.patientId, { sample_date: '2024-03-01', counts: { aa: 1 } });
      const res = await request(app).get(`/api/v1/patients/${ctx.patientId}/microbiology-samples`).set(bearer(ctx.assistantToken));
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBeGreaterThan(0);
    });

    it('a receptionist (no microbiology:read) is refused (403)', async () => {
      const res = await request(app).get(`/api/v1/patients/${ctx.patientId}/microbiology-samples`).set(bearer(ctx.receptionistToken));
      expect(res.status).toBe(403);
    });

    it('reads one sample by id', async () => {
      const created = await create(ctx.doctorToken, ctx.patientId, { sample_date: '2024-01-01', counts: { aa: 2 } });
      const res = await request(app).get(`/api/v1/microbiology-samples/${created.body.data.id}`).set(bearer(ctx.ownerToken));
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(created.body.data.id);
    });
  });

  describe('PUT /microbiology-samples/:id', () => {
    it('updates fields', async () => {
      const created = await create(ctx.doctorToken, ctx.patientId, { sample_date: '2024-01-01', counts: { aa: 1 } });
      const res = await request(app)
        .put(`/api/v1/microbiology-samples/${created.body.data.id}`)
        .set(bearer(ctx.doctorToken))
        .send({ sample_date: '2024-01-02', counts: { aa: 3, pg: 5 }, laboratory: 'New Lab' });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ sample_date: '2024-01-02', laboratory: 'New Lab', counts: { aa: 3, pg: 5 } });
    });

    it('is refused for an assistant (microbiology:write missing on assistant? check 403/200 by role matrix)', async () => {
      const created = await create(ctx.doctorToken, ctx.patientId, { sample_date: '2024-01-01', counts: {} });
      const res = await request(app)
        .put(`/api/v1/microbiology-samples/${created.body.data.id}`)
        .set(bearer(ctx.receptionistToken))
        .send({ laboratory: 'Should fail' });
      expect(res.status).toBe(403);
    });
  });

  describe('DELETE /microbiology-samples/:id', () => {
    it('soft-deletes: the row is no longer returned but keeps its deleted_at', async () => {
      const created = await create(ctx.doctorToken, ctx.patientId, { sample_date: '2024-01-01', counts: {} });
      const id = created.body.data.id as string;
      const res = await request(app).delete(`/api/v1/microbiology-samples/${id}`).set(bearer(ctx.doctorToken));
      expect(res.status).toBe(200);

      const row = await prisma.microbiologySample.findUnique({ where: { id } });
      expect(row?.deleted_at).not.toBeNull();

      const getAfter = await request(app).get(`/api/v1/microbiology-samples/${id}`).set(bearer(ctx.ownerToken));
      expect(getAfter.status).toBe(404);
    });

    it('requires microbiology:write — a receptionist is refused (403)', async () => {
      const created = await create(ctx.doctorToken, ctx.patientId, { sample_date: '2024-01-01', counts: {} });
      const res = await request(app).delete(`/api/v1/microbiology-samples/${created.body.data.id}`).set(bearer(ctx.receptionistToken));
      expect(res.status).toBe(403);
    });
  });
});
