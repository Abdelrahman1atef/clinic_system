import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { createAppointment, seedCycleContext, type CycleContext } from '../cycle/fixtures';
import { apiOf, onboard } from './fixtures';

/**
 * 063 T059 (spec FR-032, US2 scenario 8): the desk is never surprised at the payment. In an onboarded clinic the Today card of a citizen whose file lacks a
 * citizen national ID carries `einvoice_blockers`; a refused issue names the blocker and the ways forward; a clinic without the feature gets no new information.
 */
describe('clinic e-invoicing: blockers at the desk (063)', () => {
  let ctx: CycleContext;
  const api = apiOf(app);
  const cardOf = async (appointmentId: string) => {
    const board = await request(app).get('/api/v1/appointments/today').set(bearer(ctx.receptionist.token));
    return (board.body.data.cards as { appointment: { id: string }; einvoice_blockers?: string[] }[]).find((c) => c.appointment.id === appointmentId);
  };

  beforeAll(async () => {
    await resetDb();
    ctx = await seedCycleContext(app);
  });
  afterAll(disconnectDb);

  it('a clinic without the feature gets an empty list', async () => {
    const citizen = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-DB-1', first_name: 'Sara', last_name: 'Citizen', phone: '+966500006411', nationality: 'SA' } });
    const apt = await createAppointment(ctx, { patientId: citizen.id, startTime: '09:00' });
    expect((await cardOf(apt.id))?.einvoice_blockers).toEqual([]);
  });

  it('an onboarded clinic flags a citizen without an ID, clears it when the ID is added, and the refused issue names the ways forward', async () => {
    await onboard(app, ctx);
    const citizen = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-DB-2', first_name: 'Noor', last_name: 'Citizen', phone: '+966500006412', nationality: 'SA' } });
    const foreigner = await prisma.patient.create({ data: { branch_id: ctx.branchId, patient_number: 'P-DB-3', first_name: 'Omar', last_name: 'Visitor', phone: '+966500006413', nationality: 'EG' } });
    const a = await createAppointment(ctx, { patientId: citizen.id, startTime: '10:00' });
    const b = await createAppointment(ctx, { patientId: foreigner.id, startTime: '10:30' });
    expect((await cardOf(a.id))?.einvoice_blockers).toEqual(['buyer_id_missing']);
    expect((await cardOf(b.id))?.einvoice_blockers).toEqual([]);

    const draft = await api('post', ctx.accountant.token, 'invoices', { patient_id: citizen.id, items: [{ description: 'Filling', unit_price: 100 }] });
    const refused = await api('post', ctx.accountant.token, `invoices/${draft.body.data.id}/issue`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.fix).toEqual(['patient_national_id', 'admit_unpaid']);

    await prisma.patient.update({ where: { id: citizen.id }, data: { national_id: '1234567890', national_id_type: 'national_id' } });
    expect((await cardOf(a.id))?.einvoice_blockers).toEqual([]);
    expect((await api('post', ctx.accountant.token, `invoices/${draft.body.data.id}/issue`)).status).toBe(200);
  });
});
