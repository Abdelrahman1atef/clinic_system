import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';

/**
 * Audit 2026-10-19 (AUD-20; MVP v1.29 §7 rule 8, §20 note (a)): on one patient's hub a doctor reads all of that
 * patient's visits and appointments (clinical continuity), and appointment items there need Appointments Read — the
 * patient's appointment list was open to anyone with Patients Read (an Accountant saw every appointment), and the
 * timeline's appointment items had no permission at all.
 */
describe('patient hub continuity and appointment gates (audit AUD-20)', () => {
  let ctx: SeededContext;
  let doctor: { token: string; userId: string };
  let colleague: { token: string; userId: string };
  let accountant: { token: string; userId: string };
  let patientId: string;
  let theirVisitId: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    doctor = await createUserWithRoles(app, ctx, ['doctor']);
    colleague = await createUserWithRoles(app, ctx, ['doctor']);
    accountant = await createUserWithRoles(app, ctx, ['accountant']);
    patientId = (await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-HUB-C1', first_name: 'Noor', last_name: 'Adel', phone: '+966500004444' } })).id;
    await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: colleague.userId, appointment_number: 'APT-C-1', date: new Date('2099-01-05T00:00:00.000Z'),
        start_time: '09:00', end_time: '09:30', duration: 30, status: 'scheduled', created_by: ctx.userId,
      },
    });
    theirVisitId = (
      await prisma.encounter.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, provider_id: colleague.userId, encounter_number: 'ENC-C-1', encounter_date: new Date('2026-03-01T00:00:00.000Z'),
          status: 'completed', chief_complaint: 'Sensitivity', created_by: colleague.userId,
        },
      })
    ).id;
  });
  afterAll(disconnectDb);

  const get = (path: string, token: string) => request(app).get(`/api/v1/patients/${patientId}${path}`).set(bearer(token));

  it('shows a doctor a colleague\'s appointment and visit of the patient on the hub, the visit naming its provider', async () => {
    const appointments = await get('/appointments', doctor.token);
    expect(appointments.status).toBe(200);
    expect(appointments.body.data.items).toHaveLength(1);
    const timeline = await get('/timeline', doctor.token);
    expect(timeline.status).toBe(200);
    const items = timeline.body.data.items as { type: string; ref?: { id: string }; actor?: { id: string } }[];
    expect(items.some((i) => i.type === 'appointment')).toBe(true);
    expect(items.find((i) => i.type === 'encounter' && i.ref?.id === theirVisitId)?.actor?.id).toBe(colleague.userId);
  });

  it('refuses the patient\'s appointment list to an accountant and leaves appointment items out of their timeline', async () => {
    expect((await get('/appointments', accountant.token)).status).toBe(403);
    const timeline = await get('/timeline', accountant.token);
    expect(timeline.status).toBe(200);
    expect((timeline.body.data.items as { type: string }[]).some((i) => i.type === 'appointment')).toBe(false);
  });

  it('records opening the patient\'s hub as a read of the patient (audit A3-3, §17)', async () => {
    expect((await get('/summary', doctor.token)).status).toBe(200);
    expect(await waitForAudit({ entity_type: 'patient', entity_id: patientId, action: 'read', user_id: doctor.userId })).toBeTruthy();
  });
});
