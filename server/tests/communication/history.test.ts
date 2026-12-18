import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, type SeededContext } from '../setup/auth';
import { msg } from '../setup/i18n';

/**
 * 023 US1 T024 (MVP v1.18 §13 rule 20, FR-024, research R10, contracts/endpoints.md `GET /patients/:id/messages`): a
 * patient's messages newest first, paged. A doctor (Messages Read, scope summary) reads only their own patients — an
 * appointment or a visit with them — and never the text of a payment message; assistants and accountants hold no grant.
 */
describe('patient message history', () => {
  let ctx: SeededContext;
  let owner: string;
  let receptionist: string;
  let receptionistId: string;
  let doctor: string;
  let doctorId: string;
  let assistant: string;
  let accountant: string;
  let patientId: string;
  let visitPatientId: string;
  let strangerId: string;
  const ids: string[] = [];

  const history = (token: string, id: string, query = '') => request(app).get(`/api/v1/patients/${id}/messages${query}`).set(bearer(token));

  const newPatient = async (number: string) =>
    (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: number, first_name: 'Nada', last_name: 'Fahad', first_name_ar: 'ندى', last_name_ar: 'فهد', phone: '0501234567', gender: 'female', date_of_birth: new Date('1992-03-01') },
      })
    ).id;

  /** One message row; `minutes` orders them (older first). */
  const message = async (patient: string, minutes: number, over: Record<string, unknown> = {}) =>
    (
      await prisma.message.create({
        data: {
          branch_id: ctx.branchId, patient_id: patient, template_type: 'general', channel: 'sms', recipient: '+966501234567', subject: null,
          body: `Message at ${minutes}`, status: 'sent', sent_at: new Date(Date.UTC(2026, 9, 1, 8, minutes)), created_at: new Date(Date.UTC(2026, 9, 1, 8, minutes)),
          ...over,
        },
      })
    ).id;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    owner = await loginAs(app);
    ({ token: receptionist, userId: receptionistId } = await createUserWithRoles(app, ctx, ['receptionist']));
    ({ token: doctor, userId: doctorId } = await createUserWithRoles(app, ctx, ['doctor']));
    assistant = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    accountant = (await createUserWithRoles(app, ctx, ['accountant'])).token;

    // The doctor's own patient by an appointment (any status counts).
    patientId = await newPatient('P-HIST-1');
    await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: doctorId, created_by: ctx.userId, appointment_number: 'APT-HIST-1',
        date: new Date('2026-09-01T00:00:00.000Z'), start_time: '09:00', end_time: '09:30', duration: 30, status: 'cancelled',
      },
    });
    // … by a visit only.
    visitPatientId = await newPatient('P-HIST-2');
    await prisma.encounter.create({
      data: {
        branch_id: ctx.branchId, patient_id: visitPatientId, provider_id: doctorId, created_by: doctorId, encounter_number: 'ENC-HIST-1',
        encounter_date: new Date('2026-09-02T00:00:00.000Z'),
      },
    });
    // Someone else's patient (an appointment with the owner).
    strangerId = await newPatient('P-HIST-3');
    await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: strangerId, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: 'APT-HIST-3',
        date: new Date('2026-09-03T00:00:00.000Z'), start_time: '09:00', end_time: '09:30', duration: 30, status: 'scheduled',
      },
    });

    const template = await prisma.messageTemplate.create({
      data: { organization_id: ctx.organizationId, name: 'Pay up', type: 'payment_reminder', channel: 'email', language: 'en', subject: 'Payment due', body: 'You owe {{invoice_amount}}' },
    });
    ids.push(await message(patientId, 1, { sent_by: receptionistId }));
    ids.push(
      await message(patientId, 2, {
        template_id: template.id, template_type: 'payment_reminder', channel: 'email', recipient: 'nada@example.com', subject: 'Payment due', body: 'You owe 1,250.00 SAR',
        trigger: 'invoice_overdue', dedup_key: `od:${patientId}:2026-10-01`, status: 'failed', sent_at: null, failed_at: new Date(Date.UTC(2026, 9, 1, 8, 2)),
        error_message: 'message.fail.provider: refused', attempts: 4,
      })
    );
    ids.push(await message(patientId, 3, { sent_by: receptionistId, template_type: 'appointment_reminder', related_entity_type: 'appointment', related_entity_id: '00000000-0000-4000-8000-000000000009' }));
    await message(visitPatientId, 1, { template_type: 'payment_reminder', body: 'Pay please' });
    await message(strangerId, 1, { body: 'Not yours' });
  });
  afterAll(disconnectDb);

  it('lists the patient’s messages newest first, with the contract’s row shape', async () => {
    const res = await history(receptionist, patientId);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ total: 3, skip: 0, take: 25 });
    expect(res.body.data.items.map((m: { id: string }) => m.id)).toEqual([...ids].reverse());
    const [reminder, payment, manual] = res.body.data.items;
    expect(manual).toMatchObject({
      patient: { id: patientId, name: 'Nada Fahad', name_ar: 'ندى فهد', patient_number: 'P-HIST-1' },
      channel: 'sms', recipient: '+966501234567', subject: null, body: 'Message at 1', body_withheld: false, status: 'sent', template: null,
      template_type: 'general', trigger: null, automatic: false, sent_by: { id: receptionistId }, attempts: 0, error_message: null, related: null,
      resend_of_id: null, campaign: null, delivered_at: null, read_at: null, failed_at: null,
    });
    expect(payment).toMatchObject({
      template: { name: 'Pay up' }, template_type: 'payment_reminder', trigger: 'invoice_overdue', automatic: true, sent_by: null, status: 'failed',
      subject: 'Payment due', body: 'You owe 1,250.00 SAR', body_withheld: false, error_message: 'message.fail.provider: refused', attempts: 4,
    });
    expect(reminder.related).toEqual({ type: 'appointment', id: '00000000-0000-4000-8000-000000000009' });
    expect(Object.keys(manual).sort()).toEqual(
      ['id', 'patient', 'channel', 'recipient', 'subject', 'body', 'body_withheld', 'status', 'template', 'template_type', 'trigger', 'automatic', 'sent_by',
        'attempts', 'error_message', 'related', 'resend_of_id', 'campaign', 'sent_at', 'delivered_at', 'read_at', 'failed_at', 'created_at'].sort()
    );
  });

  it('pages with skip and take (1–100)', async () => {
    const page = await history(owner, patientId, '?skip=1&take=1');
    expect(page.status).toBe(200);
    expect(page.body.data).toMatchObject({ total: 3, skip: 1, take: 1 });
    expect(page.body.data.items.map((m: { id: string }) => m.id)).toEqual([ids[1]]);
    for (const query of ['?take=0', '?take=101', '?skip=-1']) expect((await history(owner, patientId, query)).status).toBe(422);
  });

  it('shows a doctor their own patients (by an appointment or a visit) without the text of payment messages', async () => {
    const res = await history(doctor, patientId);
    expect(res.status).toBe(200);
    const payment = res.body.data.items.find((m: { template_type: string }) => m.template_type === 'payment_reminder');
    expect(payment).toMatchObject({ body: null, subject: null, body_withheld: true, status: 'failed', channel: 'email' });
    const other = res.body.data.items.find((m: { template_type: string }) => m.template_type === 'general');
    expect(other).toMatchObject({ body: 'Message at 1', body_withheld: false });

    const byVisit = await history(doctor, visitPatientId);
    expect(byVisit.status).toBe(200);
    expect(byVisit.body.data.items).toHaveLength(1);
    expect(byVisit.body.data.items[0]).toMatchObject({ body: null, body_withheld: true });
  });

  it("refuses a doctor another provider's patient (403 message.not_own_patient)", async () => {
    const res = await history(doctor, strangerId);
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(msg('message.not_own_patient'));
  });

  it('refuses callers without Messages Read (assistant, accountant) and answers 404 for an unknown patient', async () => {
    for (const token of [assistant, accountant]) expect((await history(token, patientId)).status).toBe(403);
    expect((await history(receptionist, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await history(receptionist, 'not-a-uuid')).status).toBe(422);
  });

  it("answers 404 for another organisation's patient", async () => {
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other@test.clinic', phone: '+966500000077' } });
    const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTH' } });
    const foreign = await prisma.patient.create({ data: { branch_id: otherBranch.id, patient_number: 'P-HIST-X', first_name: 'X', last_name: 'Y', phone: '0501110000' } });
    expect((await history(receptionist, foreign.id)).status).toBe(404);
  });
});
