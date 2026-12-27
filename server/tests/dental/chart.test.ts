import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider } from '../setup/scheduling';
import { putFresh } from '../setup/fresh-put';
import { msg } from '../setup/i18n';
import { startAudit, waitForAudit } from '../setup/audit';

/** Spec §10 US1/US4 — chart auto-creation, manual init, settings (SC-001, SC-005). */
describe('dental: chart', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patient: { id: string };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patient = seeded.patient;
    provider = await seedProvider(app, ctx, { schedule: false });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
  });
  afterAll(disconnectDb);

  const openEncounter = (patientId: string, providerToken: string) =>
    request(app).post('/api/v1/encounters').set(bearer(providerToken)).send({ patient_id: patientId });

  it('creates an adult chart with 32 present teeth on the first encounter', async () => {
    const res = await openEncounter(patient.id, provider.token);
    expect(res.status).toBe(201);

    const chart = await request(app).get(`/api/v1/patients/${patient.id}/dental-chart`).set(bearer(token));
    expect(chart.status).toBe(200);
    expect(chart.body.data.chart_type).toBe('adult');
    expect(chart.body.data.counts.teeth).toBe(32);

    const teeth = await request(app).get(`/api/v1/dental-charts/${chart.body.data.id}/teeth`).set(bearer(token));
    expect(teeth.body.data).toHaveLength(32);
    expect(teeth.body.data.every((t: { status: string }) => t.status === 'present')).toBe(true);
  });

  it('creates a child chart (20 deciduous teeth) for a patient under 12', async () => {
    const child = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'P-CHILD-1', first_name: 'Kid', last_name: 'Small', phone: '+966500009000',
        date_of_birth: new Date(new Date().setFullYear(new Date().getFullYear() - 8)),
      },
    });
    await openEncounter(child.id, provider.token);
    const chart = await request(app).get(`/api/v1/patients/${child.id}/dental-chart`).set(bearer(token));
    expect(chart.body.data.chart_type).toBe('child');
    expect(chart.body.data.counts.teeth).toBe(20);
  });

  it('does not create a second chart on a second encounter for the same patient', async () => {
    const before = await request(app).get(`/api/v1/patients/${patient.id}/dental-chart`).set(bearer(token));
    await openEncounter(patient.id, provider.token);
    const after = await request(app).get(`/api/v1/patients/${patient.id}/dental-chart`).set(bearer(token));
    expect(after.body.data.id).toBe(before.body.data.id);
  });

  it('manual POST creates a chart, 409s on a second attempt, GET 404s without one', async () => {
    const fresh = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-MANUAL-1', first_name: 'M', last_name: 'A', phone: '+966500009100' } });

    const missing = await request(app).get(`/api/v1/patients/${fresh.id}/dental-chart`).set(bearer(token));
    expect(missing.status).toBe(404);
    expect(missing.body.message).toBe(msg('errors.dental_chart_not_found'));

    const created = await request(app).post(`/api/v1/patients/${fresh.id}/dental-chart`).set(bearer(token)).send({ chart_type: 'adult' });
    expect(created.status).toBe(201);

    const again = await request(app).post(`/api/v1/patients/${fresh.id}/dental-chart`).set(bearer(token)).send({});
    expect(again.status).toBe(409);
    expect(again.body.message).toBe(msg('errors.dental_chart_exists'));
    expect(again.body.error.dental_chart_id).toBe(created.body.data.id);
  });

  it('404s for a patient in a foreign organisation', async () => {
    const foreignOrg = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Foreign Clinic' } });
    const foreignBranch = await prisma.branch.create({ data: { organization_id: foreignOrg.id, name: 'Main', code: 'MAIN', is_main: true } });
    const foreignPatient = await prisma.patient.create({ data: { branch_id: foreignBranch.id, patient_number: 'P-FOREIGN-1', first_name: 'F', last_name: 'O', phone: '+966500009900' } });

    const res = await request(app).get(`/api/v1/patients/${foreignPatient.id}/dental-chart`).set(bearer(token));
    expect(res.status).toBe(404);
    expect(res.body.message).toBe(msg('errors.patient_not_found'));
  });

  it('409s creating a chart for an inactive patient', async () => {
    const inactive = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-INACT-1', first_name: 'In', last_name: 'Active', phone: '+966500009200', status: 'inactive' } });
    const res = await request(app).post(`/api/v1/patients/${inactive.id}/dental-chart`).set(bearer(token)).send({});
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(msg('errors.patient_inactive'));
  });

  it('ten concurrent walk-in encounters for one chart-less patient create exactly one chart with 32 teeth (SC-001)', async () => {
    const walkIn = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-RACE-1', first_name: 'R', last_name: 'Ace', phone: '+966500009300' } });
    await Promise.all(Array.from({ length: 10 }, () => openEncounter(walkIn.id, provider.token)));

    const charts = await prisma.dentalChart.findMany({ where: { patient_id: walkIn.id } });
    expect(charts).toHaveLength(1);
    const teeth = await prisma.toothRecord.findMany({ where: { dental_chart_id: charts[0].id } });
    expect(teeth).toHaveLength(32);
  });

  it('writes exactly one audit entry per chart creation on both the hook and manual paths', async () => {
    const hookPatient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-AUDIT-1', first_name: 'A', last_name: 'U', phone: '+966500009400' } });
    await openEncounter(hookPatient.id, provider.token);
    const chart = await prisma.dentalChart.findUniqueOrThrow({ where: { patient_id: hookPatient.id } });
    await waitForAudit({ entity_type: 'dental_chart', entity_id: chart.id });
    const hookLogs = await prisma.auditLog.findMany({ where: { entity_type: 'dental_chart', entity_id: chart.id } });
    expect(hookLogs).toHaveLength(1);

    const manualPatient = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-AUDIT-2', first_name: 'A', last_name: 'M', phone: '+966500009500' } });
    const created = await request(app).post(`/api/v1/patients/${manualPatient.id}/dental-chart`).set(bearer(token)).send({});
    await waitForAudit({ entity_type: 'dental_chart', entity_id: created.body.data.id });
    const manualLogs = await prisma.auditLog.findMany({ where: { entity_type: 'dental_chart', entity_id: created.body.data.id } });
    expect(manualLogs).toHaveLength(1);
  });

  it('a chart-creation hook failure does not fail the encounter; the next encounter self-heals it', async () => {
    const failing = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-FAIL-1', first_name: 'F', last_name: 'L', phone: '+966500009600' } });
    const dentalService = await import('../../src/modules/dental/dental.service');
    const spy = jest.spyOn(dentalService, 'ensureChart').mockRejectedValueOnce(new Error('boom'));

    const res = await openEncounter(failing.id, provider.token);
    expect(res.status).toBe(201);
    const afterFail = await prisma.dentalChart.findUnique({ where: { patient_id: failing.id } });
    expect(afterFail).toBeNull();

    spy.mockRestore();
    await openEncounter(failing.id, provider.token);
    const afterRetry = await prisma.dentalChart.findUnique({ where: { patient_id: failing.id } });
    expect(afterRetry).not.toBeNull();
  });

  it('rejects an unauthorised role and allows a doctor to write chart settings', async () => {
    const assistant = await createUserWithRoles(app, ctx, ['assistant'], 'assistant-dental@test.clinic');
    const chart = await request(app).get(`/api/v1/patients/${patient.id}/dental-chart`).set(bearer(token));
    const res = await putFresh(app, `/api/v1/dental-charts/${chart.body.data.id}`, assistant.token, { notes: 'x' }, `/api/v1/patients/${patient.id}/dental-chart`);
    expect(res.status).toBe(403);

    const update = await putFresh(app, `/api/v1/dental-charts/${chart.body.data.id}`, token, { notes: 'Bruxism noted' }, `/api/v1/patients/${patient.id}/dental-chart`);
    expect(update.status).toBe(200);
    expect(update.body.data.notes).toBe('Bruxism noted');
  });

  it('switching child → adult adds the 32 permanent teeth and keeps the 20 deciduous', async () => {
    const child = await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: 'P-SWITCH-1', first_name: 'S', last_name: 'W', phone: '+966500009700',
        date_of_birth: new Date(new Date().setFullYear(new Date().getFullYear() - 6)),
      },
    });
    await openEncounter(child.id, provider.token);
    const chart = await request(app).get(`/api/v1/patients/${child.id}/dental-chart`).set(bearer(token));
    expect(chart.body.data.counts.teeth).toBe(20);

    const switched = await putFresh(app, `/api/v1/dental-charts/${chart.body.data.id}`, token, { chart_type: 'adult' }, `/api/v1/patients/${child.id}/dental-chart`);
    expect(switched.status).toBe(200);
    const teeth = await prisma.toothRecord.findMany({ where: { dental_chart_id: chart.body.data.id } });
    expect(teeth).toHaveLength(52);
  });

  /**
   * 079 (stale writes): chart settings are the one clinical surface where a second save destroys the first outright - the write replaces the notes
   * and the chart type rather than adding to them. The version is checked before the work and again inside the write, so two people holding the
   * same version cannot both win: the second gets 409 and reloads.
   */
  describe('a second save does not destroy the first', () => {
    it('refuses a save made at a version somebody else has already replaced', async () => {
      await openEncounter(patient.id, provider.token);
      const chart = await request(app).get(`/api/v1/patients/${patient.id}/dental-chart`).set(bearer(token));
      const id = chart.body.data.id;
      const first = await putFresh(app, `/api/v1/dental-charts/${id}`, token, { notes: 'first writer' }, `/api/v1/patients/${patient.id}/dental-chart`);
      expect(first.status).toBe(200);

      // Deliberately the version read before the first save: the row has moved, so this is the stale one.
      const stale = await request(app).put(`/api/v1/dental-charts/${id}`).set(bearer(token))
        .send({ notes: 'second writer', expected_updated_at: chart.body.data.last_updated_at });
      expect(stale.status).toBe(409);
      expect(stale.body.message).toBe(msg('errors.stale_write'));

      const row = await prisma.dentalChart.findUniqueOrThrow({ where: { id } });
      expect(row.notes).toBe('first writer');
    });

    it('accepts a save that names the version it read', async () => {
      await openEncounter(patient.id, provider.token);
      const chart = await request(app).get(`/api/v1/patients/${patient.id}/dental-chart`).set(bearer(token));
      const id = chart.body.data.id;
      const saved = await request(app).put(`/api/v1/dental-charts/${id}`).set(bearer(token))
        .send({ notes: 'current writer', expected_updated_at: chart.body.data.last_updated_at });
      expect(saved.status).toBe(200);
      expect(saved.body.data.notes).toBe('current writer');
    });
  });
});
