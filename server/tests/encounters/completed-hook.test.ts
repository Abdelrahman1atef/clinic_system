import request from 'supertest';
import { putFresh } from '../setup/fresh-put';
import app from '../../src/app';
import { registerClinicalHooks, runEncounterCompleted } from '../../src/shared/clinical-hooks';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, SeededContext } from '../setup/auth';
import { seedBranchCalendar, seedProvider, nextDate } from '../setup/scheduling';

/** 022 research R4: `onEncounterCompleted` runs after the completion is saved and can never undo it. */
describe('encounters: onEncounterCompleted hook', () => {
  let ctx: SeededContext;
  let token: string;
  let provider: { id: string; token: string };
  let patientId: string;
  const day = nextDate(2, 5);
  const seen: string[] = [];

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    token = await loginAs(app);
    const seeded = await seedBranchCalendar(ctx);
    patientId = seeded.patient.id;
    provider = await seedProvider(app, ctx, { slot: 30 });
    await prisma.user.update({ where: { id: ctx.userId }, data: { is_provider: true } });
    registerClinicalHooks({
      onEncounterCompleted: async ({ encounter }) => {
        seen.push(encounter.id);
        throw new Error('billing is down');
      },
    });
    registerClinicalHooks({ onEncounterCompleted: async () => ({ invoice_id: 'inv-1', extra: 'kept' }) });
    registerClinicalHooks({ onEncounterCompleted: async () => ({ extra: 'last wins' }) });
  });
  afterAll(disconnectDb);

  const completeVisit = async (start_time: string) => {
    const appt = await request(app).post('/api/v1/appointments').set(bearer(token)).send({ patient_id: patientId, provider_id: provider.id, date: day, start_time });
    expect(appt.status).toBe(201);
    await putFresh(app, `/api/v1/appointments/${appt.body.data.id}`, token, { status: 'confirmed' });
    await request(app).post(`/api/v1/appointments/${appt.body.data.id}/check-in`).set(bearer(token)).send({ early: true }); // 046 (§8 rule 28): booked on a later day — the arrival moves it to today
    const created = await request(app).post('/api/v1/encounters').set(bearer(provider.token)).send({ appointment_id: appt.body.data.id, chief_complaint: 'Cavity' });
    const id = created.body.data.id as string;
    const done = await request(app).post(`/api/v1/encounters/${id}/complete`).set(bearer(provider.token)).send();
    return { id, done };
  };

  it('leaves the visit completed when a handler throws, and merges the other handlers results into the response', async () => {
    const { id, done } = await completeVisit('09:00');
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe('completed');
    expect(done.body.data.invoice_id).toBe('inv-1');
    expect(done.body.data.extra).toBe('last wins');
    expect(seen).toContain(id);
    expect((await prisma.encounter.findUniqueOrThrow({ where: { id } })).status).toBe('completed');
  });

  it('runEncounterCompleted returns the merged result even when the first handler fails', async () => {
    const merged = await runEncounterCompleted({
      actor: { id: ctx.userId, organization_id: ctx.organizationId, branch_id: ctx.branchId },
      encounter: { id: 'e1', patient_id: patientId, branch_id: ctx.branchId, status: 'completed', encounter_date: new Date() },
    });
    expect(merged).toEqual({ invoice_id: 'inv-1', extra: 'last wins' });
  });
});
