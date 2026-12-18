import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg, msgWith } from '../setup/i18n';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { messagesQueue } from '../../src/modules/message/message.queue';
import { patientRateKey } from '../../src/modules/message/message.constants';
import { nowInZone } from '../../src/shared/time';

/**
 * 023 US3 T027 (MVP v1.18 §13 rules 18–20, FR-012, FR-025, research R10, contracts/endpoints.md *Messages*): the branch's
 * message log — newest first, paged, filtered by local days, status, channel, type, automatic / manual and patient; full
 * Messages Read only (the doctor's summary scope has no branch log). Resend — only a failed or skipped message, as a new
 * queued manual message with the same text to the patient's current recipient, linked by `resend_of_id`, under the send's
 * rules (consent, recipient, rate limits), audited without the text.
 */

const SEED_AT = new Date('2030-01-01T05:00:00.000Z');
const clearRateLimits = async () => {
  const keys = await redis.keys('rl:msg:*');
  if (keys.length) await redis.del(...keys);
};
const ids = (res: request.Response) => res.body.data.items.map((m: { id: string }) => m.id);

describe('messages — branch log and resend', () => {
  let ctx: SeededContext;
  let owner: string;
  let receptionist: string;
  let receptionistId: string;
  let doctor: string;
  let doctorId: string;
  let assistant: string;
  let accountant: string;
  let p1: string;
  let p2: string;
  let appointmentId: string;
  const log: Record<'m1' | 'm2' | 'm3' | 'm4' | 'other', string> = { m1: '', m2: '', m3: '', m4: '', other: '' };

  const list = (token: string, query = '') => request(app).get(`/api/v1/messages${query}`).set(bearer(token));
  const resend = (token: string, id: string) => request(app).post(`/api/v1/messages/${id}/resend`).set(bearer(token));

  const newPatient = (number: string, over: Record<string, unknown> = {}) =>
    prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: number, first_name: 'Omar', last_name: 'Saleh', phone: '0501234567', email: 'omar@example.com',
        preferred_language: 'en', gender: 'male', date_of_birth: new Date('1985-02-01'), ...over,
      },
    });

  /** One message row written directly (any status, any time). */
  const message = async (over: Record<string, unknown>) =>
    (
      await prisma.message.create({
        data: { branch_id: ctx.branchId, patient_id: p1, template_type: 'general', channel: 'sms', recipient: '+966501234567', body: 'Hello', status: 'sent', ...over },
      })
    ).id;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, SEED_AT);
    owner = await loginAs(app);
    ({ token: receptionist, userId: receptionistId } = await createUserWithRoles(app, ctx, ['receptionist']));
    ({ token: doctor, userId: doctorId } = await createUserWithRoles(app, ctx, ['doctor']));
    assistant = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    accountant = (await createUserWithRoles(app, ctx, ['accountant'])).token;

    p1 = (await newPatient('P-LOG-1')).id;
    p2 = (await newPatient('P-LOG-2', { first_name: 'Huda', phone: '0507654321' })).id;
    appointmentId = (
      await prisma.appointment.create({
        data: {
          branch_id: ctx.branchId, patient_id: p1, provider_id: doctorId, created_by: ctx.userId, appointment_number: 'APT-LOG-1',
          date: new Date('2030-03-05T00:00:00.000Z'), start_time: '10:30', end_time: '11:00', duration: 30, status: 'scheduled',
        },
      })
    ).id;

    // The log of the main branch (Asia/Riyadh, UTC+3): m2 is on 1 March in UTC but 2 March locally.
    log.m1 = await message({ created_at: new Date('2030-03-01T06:00:00.000Z'), sent_by: receptionistId, body: 'Manual one' });
    log.m2 = await message({
      created_at: new Date('2030-03-01T22:30:00.000Z'), channel: 'whatsapp', template_type: 'appointment_reminder', status: 'failed', trigger: 'appointment_reminder_24h',
      dedup_key: `r24:${p1}:2030-03-03`, failed_at: new Date('2030-03-01T22:31:00.000Z'), error_message: 'message.fail.provider: refused', body: 'Reminder',
    });
    log.m3 = await message({
      created_at: new Date('2030-03-02T10:00:00.000Z'), patient_id: p2, channel: 'email', template_type: 'payment_reminder', status: 'skipped', trigger: 'invoice_overdue',
      dedup_key: `od:${p2}:2030-03-02`, recipient: '', body: '', error_message: 'message.skip.opted_out',
    });
    log.m4 = await message({ created_at: new Date('2030-03-03T08:00:00.000Z'), patient_id: p2, status: 'queued', sent_by: receptionistId, body: 'Manual two' });
    // Another branch of the organisation: never in this branch's log.
    const branch2 = await prisma.branch.create({ data: { organization_id: ctx.organizationId, name: 'Second', code: 'SEC' } });
    const p3 = await prisma.patient.create({ data: { branch_id: branch2.id, patient_number: 'P-LOG-3', first_name: 'Sami', last_name: 'Nour', phone: '0501112222' } });
    log.other = await message({ branch_id: branch2.id, patient_id: p3.id, created_at: new Date('2030-03-02T09:00:00.000Z') });
  });
  beforeEach(clearRateLimits);
  afterAll(disconnectDb);

  describe('GET /messages', () => {
    it("lists the caller's branch newest first, with the contract's row shape", async () => {
      const res = await list(receptionist);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ total: 4, skip: 0, take: 25 });
      expect(ids(res)).toEqual([log.m4, log.m3, log.m2, log.m1]);
      const failed = res.body.data.items[2];
      expect(failed).toMatchObject({
        patient: { id: p1, name: 'Omar Saleh', patient_number: 'P-LOG-1' }, channel: 'whatsapp', status: 'failed', template_type: 'appointment_reminder',
        trigger: 'appointment_reminder_24h', automatic: true, sent_by: null, error_message: 'message.fail.provider: refused', body: 'Reminder', body_withheld: false,
      });
      expect(res.body.data.items[3]).toMatchObject({ automatic: false, sent_by: { id: receptionistId } });
      expect(Object.keys(failed).sort()).toEqual(
        ['id', 'patient', 'channel', 'recipient', 'subject', 'body', 'body_withheld', 'status', 'template', 'template_type', 'trigger', 'automatic', 'sent_by',
          'attempts', 'error_message', 'related', 'resend_of_id', 'campaign', 'sent_at', 'delivered_at', 'read_at', 'failed_at', 'created_at'].sort()
      );
      expect(ids(await list(owner))).not.toContain(log.other);
    });

    it('filters by local days (both inclusive), status, channel, type, automatic / manual and patient', async () => {
      const cases: [string, string[]][] = [
        ['?date_from=2030-03-02&date_to=2030-03-02', [log.m3, log.m2]],
        ['?date_from=2030-03-03', [log.m4]],
        ['?date_to=2030-03-01', [log.m1]],
        ['?status=failed', [log.m2]],
        ['?channel=email', [log.m3]],
        ['?type=payment_reminder', [log.m3]],
        ['?automatic=true', [log.m3, log.m2]],
        ['?automatic=false', [log.m4, log.m1]],
        [`?patient_id=${p2}`, [log.m4, log.m3]],
        [`?patient_id=${p1}&automatic=true&date_from=2030-03-01&date_to=2030-03-31`, [log.m2]],
        ['?status=&channel=&type=&automatic=&patient_id=&date_from=', [log.m4, log.m3, log.m2, log.m1]],
      ];
      for (const [query, expected] of cases) {
        const res = await list(receptionist, query);
        expect({ query, status: res.status, ids: ids(res), total: res.body.data?.total }).toEqual({ query, status: 200, ids: expected, total: expected.length });
      }
    });

    it('pages with skip and take', async () => {
      const res = await list(receptionist, '?skip=1&take=2');
      expect(res.body.data).toMatchObject({ total: 4, skip: 1, take: 2 });
      expect(ids(res)).toEqual([log.m3, log.m2]);
    });

    it('refuses malformed filters (422 field errors)', async () => {
      for (const query of [
        '?take=0', '?take=101', '?skip=-1', '?status=lost', '?channel=fax', '?type=promo', '?automatic=maybe', '?patient_id=abc',
        '?date_from=2030-02-30', '?date_from=02/03/2030',
      ]) {
        expect({ query, status: (await list(receptionist, query)).status }).toEqual({ query, status: 422 });
      }
      const order = await list(receptionist, '?date_from=2030-03-05&date_to=2030-03-04');
      expect(order.status).toBe(422);
      expect(order.body.error).toEqual([{ field: 'date_to', message: msgWith('validation.date_order', { field: msg('fields.date_to') }) }]);
    });

    it("refuses the doctor's summary scope (403 message.log_full_scope) and callers without Messages Read", async () => {
      const res = await list(doctor);
      expect(res.status).toBe(403);
      expect(res.body.message).toBe(msg('message.log_full_scope'));
      for (const token of [assistant, accountant]) expect((await list(token)).status).toBe(403);
    });
  });

  describe('POST /messages/:id/resend', () => {
    it('resends a failed message as a new queued manual message: same text, the current number, linked, enqueued and audited', async () => {
      const template = await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'general.sms.en' } });
      const original = await message({
        sent_by: doctorId, status: 'failed', failed_at: new Date('2030-03-04T08:00:00.000Z'), attempts: 1, error_message: 'message.fail.invalid_recipient',
        template_id: template.id, body: 'Hello Omar,\nYour results are ready.\nTest Clinic', language: 'en', template_params: ['Omar', 'Your results are ready.', 'Test Clinic'],
        related_entity_type: 'appointment', related_entity_id: appointmentId,
      });
      // The number on the file changed since: the resend goes to the new one.
      await prisma.patient.update({ where: { id: p1 }, data: { phone: '0559876543' } });
      try {
        const res = await resend(receptionist, original);
        expect(res.status).toBe(201);
        expect(res.body.message).toBe(msg('message.queued'));
        expect(res.body.data).toMatchObject({
          patient: { id: p1 }, channel: 'sms', recipient: '+966559876543', body: 'Hello Omar,\nYour results are ready.\nTest Clinic', status: 'queued',
          template: { id: template.id }, template_type: 'general', trigger: null, automatic: false, sent_by: { id: receptionistId }, attempts: 0,
          error_message: null, related: { type: 'appointment', id: appointmentId }, resend_of_id: original,
        });
        const id = res.body.data.id as string;
        expect(id).not.toBe(original);
        expect(await prisma.message.findUniqueOrThrow({ where: { id } })).toMatchObject({
          branch_id: ctx.branchId, language: 'en', template_params: ['Omar', 'Your results are ready.', 'Test Clinic'], dedup_key: null,
        });
        // The original is never moved.
        expect(await prisma.message.findUniqueOrThrow({ where: { id: original } })).toMatchObject({ status: 'failed', recipient: '+966501234567' });
        expect((await messagesQueue().getJob(id))?.data).toMatchObject({ id });

        const entry = await waitForAudit({ entity_type: 'message', entity_id: id, action: 'create' });
        expect(entry.user_id).toBe(receptionistId);
        expect(entry.changes).toMatchObject({
          channel: { before: null, after: 'sms' }, recipient: { before: null, after: '+966559876543' }, resend_of_id: { before: null, after: original },
          related: { before: null, after: { type: 'appointment', id: appointmentId } },
        });
        expect(JSON.stringify(entry.changes)).not.toContain('results are ready');

        // A failed message can be sent again more than once.
        expect((await resend(owner, original)).status).toBe(201);
      } finally {
        await prisma.patient.update({ where: { id: p1 }, data: { phone: '0501234567' } });
      }
    });

    it('writes the default template for an automatic message skipped before it had a text', async () => {
      const skipped = await message({
        status: 'skipped', channel: 'whatsapp', template_type: 'appointment_reminder', trigger: 'appointment_reminder_24h', dedup_key: `r24:${p1}:2030-03-05`,
        recipient: '', body: '', error_message: 'message.skip.opted_out', related_entity_type: 'appointment', related_entity_id: appointmentId,
      });
      const res = await resend(receptionist, skipped);
      expect(res.status).toBe(201);
      const template = await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'appointment_reminder.whatsapp.en' } });
      expect(res.body.data).toMatchObject({ channel: 'whatsapp', recipient: '+966501234567', template: { id: template.id }, template_type: 'appointment_reminder', trigger: null, resend_of_id: skipped });
      expect(res.body.data.body).toContain('Reminder: Omar');
      expect(res.body.data.body).toContain('Tuesday, 5 March 2030');
      expect(res.body.data.body).toContain('10:30 AM');
      expect(res.body.data.body).not.toContain('{{');
    });

    it('refuses to write a skipped message again without a default template or with a value missing', async () => {
      const noTemplate = await message({ status: 'skipped', channel: 'sms', template_type: 'report', trigger: 'follow_up_due', recipient: '', body: '', error_message: 'message.skip.no_template' });
      const res = await resend(receptionist, noTemplate);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(msg('message.resend_no_template'));

      // No follow-up and no related record: {{follow_up_date}} has no value.
      const unfilled = await message({ patient_id: p2, status: 'skipped', channel: 'sms', template_type: 'follow_up', trigger: 'follow_up_due', recipient: '', body: '' });
      const refused = await resend(receptionist, unfilled);
      expect(refused.status).toBe(422);
      expect(refused.body.message).toContain('{{follow_up_date}}');
    });

    it('resends only a failed or skipped message (409 message.not_resendable); 404 for an unknown or foreign message', async () => {
      for (const status of ['queued', 'sent', 'delivered', 'read'] as const) {
        const id = await message({ status });
        const res = await resend(receptionist, id);
        expect({ status, code: res.status, message: res.body.message }).toEqual({ status, code: 409, message: msg('message.not_resendable') });
      }
      const unknown = await resend(receptionist, '00000000-0000-4000-8000-000000000000');
      expect(unknown.status).toBe(404);
      expect(unknown.body.message).toBe(msg('message.not_found'));
      expect((await resend(receptionist, 'not-a-uuid')).status).toBe(422);

      const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Other Clinic', email: 'other@test.clinic', phone: '+966500000077' } });
      const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTH' } });
      const foreignPatient = await prisma.patient.create({ data: { branch_id: otherBranch.id, patient_number: 'P-LOG-X', first_name: 'X', last_name: 'Y', phone: '0501110000' } });
      const foreign = await message({ branch_id: otherBranch.id, patient_id: foreignPatient.id, status: 'failed' });
      expect((await resend(receptionist, foreign)).status).toBe(404);
    });

    it("applies the send's rules: consent, the patient's status, the recipient", async () => {
      const patient = (await newPatient('P-LOG-RULES', { phone: '0503334444' })).id;
      const failed = () => message({ patient_id: patient, status: 'failed', recipient: '+966503334444' });

      await prisma.marketingConsent.create({ data: { patient_id: patient, sms_opt_in: false } });
      const optedOut = await resend(receptionist, await failed());
      expect(optedOut.status).toBe(409);
      expect(optedOut.body.message).toBe(msg('message.opted_out').replace('$t(message.channels.{{channel}})', msg('message.channels.sms')));
      await prisma.marketingConsent.delete({ where: { patient_id: patient } });

      await prisma.patient.update({ where: { id: patient }, data: { phone: '12345' } });
      const invalid = await resend(receptionist, await failed());
      expect(invalid.status).toBe(422);
      expect(invalid.body.message).toBe(msg('message.recipient_invalid').replace('$t(message.recipient_kinds.{{channel}})', msg('message.recipient_kinds.sms')));

      await prisma.patient.update({ where: { id: patient }, data: { phone: '0503334444', status: 'inactive' } });
      const inactive = await resend(receptionist, await failed());
      expect(inactive.status).toBe(409);
      expect(inactive.body.message).toBe(msg('message.patient_inactive'));
      expect(await prisma.message.count({ where: { patient_id: patient, resend_of_id: { not: null } } })).toBe(0);
    });

    it('counts against the rate limits (429, nothing created)', async () => {
      const patient = (await newPatient('P-LOG-RATE', { phone: '0505556666' })).id;
      const failed = await message({ patient_id: patient, status: 'failed', recipient: '+966505556666' });
      const today = nowInZone('Asia/Riyadh').date;
      await redis.set(patientRateKey(patient, today), '10', 'EX', 86400);
      const res = await resend(receptionist, failed);
      expect(res.status).toBe(429);
      expect(res.body.message).toBe(msg('message.rate_limited_patient'));
      expect(await prisma.message.count({ where: { resend_of_id: failed } })).toBe(0);
    });

    it("hides a payment message's text from a doctor's summary scope; refuses callers without Messages Send", async () => {
      const payment = await message({ status: 'failed', template_type: 'payment_reminder', body: 'You owe 1,250.00 SAR', trigger: 'invoice_overdue', dedup_key: `od:${p1}:2030-03-04` });
      const res = await resend(doctor, payment);
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ body: null, subject: null, body_withheld: true, template_type: 'payment_reminder', sent_by: { id: doctorId } });
      expect((await prisma.message.findUniqueOrThrow({ where: { id: res.body.data.id } })).body).toBe('You owe 1,250.00 SAR');
      const shown = await resend(receptionist, payment);
      expect(shown.body.data).toMatchObject({ body: 'You owe 1,250.00 SAR', body_withheld: false });
      for (const token of [assistant, accountant]) expect((await resend(token, payment)).status).toBe(403);
    });
  });
});
