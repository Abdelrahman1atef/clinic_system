import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles, loginAs, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { zoneOffUtcDay } from '../setup/clinic-day';
import { dateInZone } from '../../src/shared/time';

/**
 * v1.63.16 (062 export quality, tranche 1: plumbing; MVP section 16 rule 17): the server half - the browser may read the file name (CORS exposes `Content-Disposition`), a CSV is served as
 * `text/csv` under a name that says whose file it is, what it holds and when, and the money documents and the 3D model record their report events.
 */
describe('export plumbing (062 tranche 1)', () => {
  let ctx: SeededContext;
  let ownerToken: string;
  let patientId: string;
  const zone = zoneOffUtcDay();
  const today = dateInZone(new Date(), zone);

  const send = (token: string, body: Record<string, unknown>) => request(app).post('/api/v1/report-events').set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { timezone: zone } });
    ownerToken = await loginAs(app);
    patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-PLUMB-1', first_name: 'Plumb', last_name: 'Patient', phone: '+966500009911' } })).id;
    const chart = await request(app).post(`/api/v1/patients/${patientId}/dental-chart`).set(bearer(ownerToken)).send({ chart_type: 'adult' });
    expect(chart.status).toBe(201);
  });
  afterAll(disconnectDb);

  describe('files', () => {
    it('exposes Content-Disposition to a cross-origin page, so the browser can read the file name', async () => {
      const res = await request(app).get(`/api/v1/patients/${patientId}/clinical-export?format=csv&parts=chart&anonymise=false`).set(bearer(ownerToken)).set('Origin', 'http://localhost:5173');
      expect(res.status).toBe(200);
      expect(res.headers['access-control-expose-headers']).toMatch(/content-disposition/i);
    });

    it('serves an identified CSV as text/csv under the file number, the parts and the day - never the patient id', async () => {
      const res = await request(app).get(`/api/v1/patients/${patientId}/clinical-export?format=csv&parts=chart&anonymise=false`).set(bearer(ownerToken));
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/^text\/csv; charset=utf-8/i);
      const disposition = String(res.headers['content-disposition']);
      expect(disposition).toContain(`clinical-export-P-PLUMB-1-chart-${today}.csv`);
      expect(disposition).not.toContain(patientId);
    });

    it('an anonymised CSV carries neither the file number nor the patient id in its name', async () => {
      const res = await request(app).get(`/api/v1/patients/${patientId}/clinical-export?format=csv&parts=chart,perio&anonymise=true`).set(bearer(ownerToken));
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/^text\/csv/i);
      const disposition = String(res.headers['content-disposition']);
      expect(disposition).toContain(`clinical-export-anonymised-chart+perio-${today}.csv`);
      expect(disposition).not.toContain('P-PLUMB-1');
      expect(disposition).not.toContain(patientId);
    });

    it('a cohort CSV is text/csv and named by its kind and the day', async () => {
      const res = await request(app).post('/api/v1/clinical-exports/cohort').set(bearer(ownerToken)).send({ from: '2026-01-01', to: '2026-12-31', format: 'csv', kind: 'perio' });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/^text\/csv/i);
      expect(String(res.headers['content-disposition'])).toContain(`cohort-export-perio-${today}.csv`);
    });
  });

  describe('report events', () => {
    it.each(['cash_summary', 'collections_slip'])('records the print of %s, which is about no patient, for a Payments Read holder', async (kind) => {
      const res = await send(ownerToken, { kind, format: 'pdf' });
      expect(res.status).toBe(204);
      const row = await waitForAudit({ action: 'print', entity_type: 'report', entity_id: ctx.organizationId });
      expect(row).toBeTruthy();
    });

    it('records cash count slips for Cash Counts Read holders; own Payments Read permits collection slips but not the clinic cash summary', async () => {
      const count = '7a1d2c3b-0000-4000-8000-0000000000c1';
      expect((await send(ownerToken, { kind: 'cash_count_slip', subject_id: count, format: 'pdf' })).status).toBe(204);
      const row = await waitForAudit({ action: 'print', entity_type: 'report', entity_id: count });
      expect(row.description).toContain('cash_count_slip');
      const doctor = await createUserWithRoles(app, ctx, ['doctor']);
      expect((await send(doctor.token, { kind: 'cash_summary', format: 'pdf' })).status).toBe(403);
      expect((await send(doctor.token, { kind: 'collections_slip', format: 'pdf' })).status).toBe(204);
      const assistant = await createUserWithRoles(app, ctx, ['assistant']);
      expect((await send(assistant.token, { kind: 'cash_summary', format: 'pdf' })).status).toBe(403);
    });

    it('the money documents print as a PDF only and a patient is optional but must be an id when given', async () => {
      expect((await send(ownerToken, { kind: 'cash_summary', format: 'png' })).status).toBe(400);
      expect((await send(ownerToken, { kind: 'collections_slip', format: 'pdf', patient_id: 'not-an-id' })).status).toBe(400);
    });

    it('records the 3D model as a GLB of a patient, and a patient is required', async () => {
      expect((await send(ownerToken, { kind: 'perio_model', patient_id: patientId, format: 'glb' })).status).toBe(204);
      expect((await send(ownerToken, { kind: 'perio_model', format: 'glb' })).status).toBe(400);
    });

    it('a business report is unchanged: it names its tab and prints as a PDF', async () => {
      expect((await send(ownerToken, { kind: 'business_report', report: 'revenue', format: 'pdf' })).status).toBe(204);
      expect((await send(ownerToken, { kind: 'business_report', format: 'pdf' })).status).toBe(422);
    });
  });
});
