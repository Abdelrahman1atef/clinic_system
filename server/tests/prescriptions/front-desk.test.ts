import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { API, createAppointment, createVisit, dayPlus, draftWith, issuedWith, seedRxContext, today, type RxContext } from './fixtures';

/**
 * 053 phase 1b (MVP v1.51 §28 RX16–RX17, §21 Prescriptions 13, SC-006): the front desk hands over today's prescription — the
 * Receptionist (Prescriptions Print without Read) opens only issued prescriptions of today's visits in her branches (else 404);
 * the Today board shows *Prescription ready*; *Send* (Prescriptions Print + Messages Send) puts one line of text through the
 * clinic's channel — a message related to the prescription, audited; the Assistant prints but cannot send.
 */
describe('the front desk: today\'s prescriptions, printed and sent', () => {
  let ctx: RxContext;

  const open = (token: string, id: string) => request(app).get(`${API}/prescriptions/${id}`).set(bearer(token));
  const send = (token: string, id: string, body: Record<string, unknown> = { channel: 'sms' }) =>
    request(app).post(`${API}/prescriptions/${id}/send`).set(bearer(token)).send(body);

  beforeAll(async () => {
    await resetDb();
    ctx = await seedRxContext(app, 'desk');
    await seedOrganization(ctx.organizationId);
    await prisma.patient.update({ where: { id: ctx.patientId }, data: { allergy_status: 'none_known', first_name_ar: 'سارة', last_name_ar: 'علي' } });
    await startAudit();
    const keys = await redis.keys('rl:msg:*');
    if (keys.length) await redis.del(...keys);
  });
  afterAll(disconnectDb);

  it('lets the Receptionist open an issued prescription of today\'s visit in her branch, with its letterhead (a recorded read)', async () => {
    const { prescription } = await issuedWith(app, ctx);
    const res = await open(ctx.receptionistToken, prescription.id);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: prescription.id, status: 'issued', number: prescription.number });
    expect(res.body.data.letterhead.patient.id).toBe(ctx.patientId);
    expect(await waitForAudit({ entity_type: 'prescription', action: 'read', entity_id: prescription.id })).not.toBeNull();
  });

  it('answers the Receptionist 404 for a draft, a cancelled one, yesterday\'s visit or another branch\'s — never revealed', async () => {
    const { draft } = await draftWith(app, ctx);
    expect((await open(ctx.receptionistToken, draft.id)).status).toBe(404);

    const { prescription: cancelled } = await issuedWith(app, ctx, ['paracetamol-500-tablet']);
    await request(app).post(`${API}/prescriptions/${cancelled.id}/cancel`).set(bearer(ctx.doctorToken)).send({ reason: 'Wrong patient' });
    expect((await open(ctx.receptionistToken, cancelled.id)).status).toBe(404);

    const { prescription: yesterday, visit } = await issuedWith(app, ctx, ['ibuprofen-400-tablet']);
    await prisma.encounter.update({ where: { id: visit.id }, data: { encounter_date: new Date(`${dayPlus(today(), -1)}T00:00:00.000Z`) } });
    expect((await open(ctx.receptionistToken, yesterday.id)).status).toBe(404);
    // The clinical readers still read it (the patient file is clinic-wide).
    expect((await open(ctx.doctorToken, yesterday.id)).status).toBe(200);

    const other = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'North', code: 'NORTH-RX' } });
    const { prescription: elsewhere, visit: farVisit } = await issuedWith(app, ctx, ['metronidazole-400-tablet']);
    await prisma.encounter.update({ where: { id: farVisit.id }, data: { branch_id: other.id } });
    await prisma.prescription.update({ where: { id: elsewhere.id }, data: { branch_id: other.id } });
    expect((await open(ctx.receptionistToken, elsewhere.id)).status).toBe(404);
  });

  it('shows *Prescription ready* on the Today board to print holders — today\'s cards for the Receptionist', async () => {
    const appointment = await createAppointment(ctx, { status: 'completed' });
    const { prescription } = await issuedWith(app, ctx, ['chlorhexidine-012-mouthwash'], { appointment_id: appointment.id, status: 'in_progress' });
    const board = async (token: string) => {
      const res = await request(app).get(`${API}/appointments/today`).set(bearer(token));
      expect(res.status).toBe(200);
      return (res.body.data.cards as { appointment: { id: string }; prescriptions_ready: { id: string; number: string }[] | null }[]).find((c) => c.appointment.id === appointment.id);
    };
    expect((await board(ctx.receptionistToken))?.prescriptions_ready).toEqual([{ id: prescription.id, number: prescription.number }]);
    expect((await board(ctx.ownerToken))?.prescriptions_ready).toEqual([{ id: prescription.id, number: prescription.number }]);
    // The Accountant holds no Prescriptions Print: no chip.
    const accountant = await request(app).get(`${API}/appointments/today`).set(bearer(ctx.accountantToken));
    if (accountant.status === 200) {
      const card = (accountant.body.data.cards as { appointment: { id: string }; prescriptions_ready: unknown }[]).find((c) => c.appointment.id === appointment.id);
      expect(card?.prescriptions_ready ?? null).toBeNull();
    }
  });

  it('sends the issued prescription as one line of text through the clinic\'s channel, related to it and recorded (RX17)', async () => {
    const { prescription } = await issuedWith(app, ctx, ['amoxicillin-500-capsule', 'paracetamol-500-tablet']);
    const preview = await request(app).post(`${API}/prescriptions/${prescription.id}/send/preview`).set(bearer(ctx.receptionistToken)).send({ channel: 'sms' });
    expect(preview.status).toBe(200);
    expect(preview.body.data).toMatchObject({ template_missing: false, template_type: 'prescription', channel: 'sms', unfilled: [] });
    expect(preview.body.data.body).toContain(prescription.number);

    const res = await send(ctx.receptionistToken, prescription.id);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ channel: 'sms', template_type: 'prescription', related: { type: 'prescription', id: prescription.id }, status: 'queued' });
    const message = await prisma.message.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(message.body).toContain(prescription.number);
    expect(message.body).toContain(prescription.verification_code);
    expect(message.body).toContain(' ؛ ');
    expect(message.body).not.toMatch(/\n/);
    // The approved WhatsApp template's parameters: the lines are one parameter without a line break.
    for (const param of message.template_params) expect(param).not.toMatch(/[\n\t]/);
    const entry = await waitForAudit({ entity_type: 'message', action: 'create', entity_id: message.id });
    expect(JSON.stringify(entry.changes)).toContain(prescription.id);
    expect(JSON.stringify(entry.changes)).not.toContain(prescription.verification_code);
  });

  it('refuses: the Assistant (no Messages Send) 403; a cancelled prescription 409; no template on the channel 409', async () => {
    const { prescription } = await issuedWith(app, ctx, ['ibuprofen-400-tablet']);
    expect((await send(ctx.assistantToken, prescription.id)).status).toBe(403);
    expect((await open(ctx.assistantToken, prescription.id)).status).toBe(200);

    await request(app).post(`${API}/prescriptions/${prescription.id}/cancel`).set(bearer(ctx.doctorToken)).send({ reason: 'Changed my mind' });
    const cancelled = await send(ctx.doctorToken, prescription.id);
    expect(cancelled.status).toBe(409);
    expect(cancelled.body.message).toBe(msg('prescription.not_issued'));

    const { prescription: fresh } = await issuedWith(app, ctx, ['paracetamol-500-tablet']);
    await prisma.messageTemplate.updateMany({ where: { organization_id: ctx.organizationId, type: 'prescription', channel: 'email' }, data: { is_default: false, is_active: false } });
    const refused = await send(ctx.doctorToken, fresh.id, { channel: 'email' });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(msg('prescription.no_template'));
    const preview = await request(app).post(`${API}/prescriptions/${fresh.id}/send/preview`).set(bearer(ctx.doctorToken)).send({ channel: 'email' });
    expect(preview.body.data.template_missing).toBe(true);
  });

  it('keeps the manual message routes from naming a prescription (it goes out from the prescription only)', async () => {
    const { prescription } = await issuedWith(app, ctx, ['paracetamol-500-tablet']);
    const res = await request(app)
      .post(`${API}/messages/send`)
      .set(bearer(ctx.receptionistToken))
      .send({ patient_id: ctx.patientId, channel: 'sms', body: 'Your prescription', related: { type: 'prescription', id: prescription.id } });
    // The message routes answer a refused field with 422 (023 contract, validateRequestWith(422)).
    expect(res.status).toBe(422);
    expect(res.body.error).toEqual([expect.objectContaining({ field: 'related.type' })]);
  });

  it('answers 404 for a visit\'s prescription when the Receptionist opens an unknown id, and the visit list stays closed to her', async () => {
    const visit = await createVisit(ctx);
    expect((await request(app).get(`${API}/encounters/${visit.id}/prescriptions`).set(bearer(ctx.receptionistToken))).status).toBe(403);
    expect((await open(ctx.receptionistToken, '00000000-0000-4000-8000-0000000000cd')).status).toBe(404);
  });
});
