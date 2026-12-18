import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg, msgWith } from '../setup/i18n';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { messagesQueue } from '../../src/modules/message/message.queue';
import { userRateKey } from '../../src/modules/message/message.constants';
import { render } from '../../src/shared/message-placeholders';

/**
 * 023 US1 T020 (MVP v1.18 §13 rules 11–13 and 19, contracts/endpoints.md *Messages*): the preview renders every
 * placeholder from the patient, branch, organisation, doctor and the related appointment / invoice / visit (Arabic and
 * English formats) and reports unfilled placeholders, consent and the recipient; the send stores a queued message,
 * enqueues it, audits it without the text, and refuses everything the contract names.
 */

const FIXED_NOW = new Date('2026-10-08T06:00:00.000Z');
type Lang = 'en' | 'ar';

/** A `$t(message.<ns>.{{channel}})` message resolved the way i18next does. */
const channelText = (key: string, channel: string, lng: Lang = 'en') =>
  msg(key, lng).replace(/\$t\(message\.(channels|recipient_kinds)\.\{\{channel\}\}\)/, (_m, ns: string) => msg(`message.${ns}.${channel}`, lng));

const clearRateLimits = async () => {
  const keys = await redis.keys('rl:msg:*');
  if (keys.length) await redis.del(...keys);
};

describe('messages — preview and manual send', () => {
  let ctx: SeededContext;
  let receptionist: string;
  let receptionistId: string;
  let doctor: string;
  let doctorId: string;
  let assistant: string;
  let accountant: string;
  let patientId: string;
  let appointmentId: string;
  let encounterId: string;
  let invoiceId: string;
  let otherPatientId: string;
  let otherAppointmentId: string;

  const preview = (token: string, body: Record<string, unknown>) => request(app).post('/api/v1/messages/preview').set(bearer(token)).send(body);
  const send = (token: string, body: Record<string, unknown>) => request(app).post('/api/v1/messages/send').set(bearer(token)).send(body);
  const templateOf = (seed_key: string) => prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key } });

  const newPatient = (number: string, over: Record<string, unknown> = {}) =>
    prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: number, first_name: 'Omar', last_name: 'Saleh', first_name_ar: 'عمر', last_name_ar: 'صالح',
        phone: '0501234567', email: 'omar@example.com', preferred_language: 'ar', gender: 'male', date_of_birth: new Date('1985-02-01'), ...over,
      },
    });

  const VALUES: Record<Lang, Record<string, string>> = {
    en: {
      patient_name: 'Omar Saleh', patient_first_name: 'Omar', clinic_name: 'Test Clinic', branch_name: 'Main', branch_phone: '+966112345678',
      doctor_name: 'Sara Ali', appointment_date: 'Tuesday, 5 March 2030', appointment_time: '10:30 AM', follow_up_date: 'Wednesday, 10 April 2030',
    },
    ar: {
      patient_name: 'عمر صالح', patient_first_name: 'عمر', clinic_name: 'عيادة الاختبار', branch_name: 'الفرع الرئيسي', branch_phone: '+966112345678',
      doctor_name: 'سارة علي', appointment_date: 'الثلاثاء، 5 مارس 2030', appointment_time: '10:30 ص', follow_up_date: 'الأربعاء، 10 أبريل 2030',
    },
  };

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, FIXED_NOW);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { name_ar: 'عيادة الاختبار', currency: 'SAR' } });
    await prisma.branch.update({ where: { id: ctx.branchId }, data: { name_ar: 'الفرع الرئيسي', phone: '+966112345678' } });
    ({ token: receptionist, userId: receptionistId } = await createUserWithRoles(app, ctx, ['receptionist']));
    ({ token: doctor, userId: doctorId } = await createUserWithRoles(app, ctx, ['doctor']));
    await prisma.user.update({ where: { id: doctorId }, data: { first_name: 'Sara', last_name: 'Ali', first_name_ar: 'سارة', last_name_ar: 'علي', is_provider: true } });
    assistant = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    accountant = (await createUserWithRoles(app, ctx, ['accountant'])).token;

    patientId = (await newPatient('P-MSG-1')).id;
    appointmentId = (
      await prisma.appointment.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, provider_id: doctorId, created_by: ctx.userId, appointment_number: 'APT-MSG-1',
          date: new Date('2030-03-05T00:00:00.000Z'), start_time: '10:30', end_time: '11:00', duration: 30, status: 'scheduled',
        },
      })
    ).id;
    // A later appointment: the "next appointment" is the 5 March one.
    await prisma.appointment.create({
      data: {
        branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: 'APT-MSG-2',
        date: new Date('2030-06-01T00:00:00.000Z'), start_time: '09:00', end_time: '09:30', duration: 30, status: 'confirmed',
      },
    });
    encounterId = (
      await prisma.encounter.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, provider_id: doctorId, created_by: doctorId, encounter_number: 'ENC-MSG-1',
          encounter_date: new Date('2026-10-01T00:00:00.000Z'), status: 'completed', follow_up_needed: true, follow_up_date: new Date('2030-04-10T00:00:00.000Z'),
        },
      })
    ).id;
    invoiceId = (
      await prisma.invoice.create({
        data: {
          organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patientId, invoice_number: 'INV-2026-00001', invoice_date: new Date('2026-10-01T00:00:00.000Z'),
          status: 'issued', created_by: ctx.userId, total: 1250, patient_total: 1250, patient_balance: 1250, balance: 1250,
        },
      })
    ).id;
    await prisma.invoice.create({
      data: {
        organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: patientId, invoice_number: 'INV-2026-00002', invoice_date: new Date('2026-10-02T00:00:00.000Z'),
        status: 'partially_paid', created_by: ctx.userId, total: 500, patient_total: 500, patient_paid: 249.5, patient_balance: 250.5, balance: 250.5,
      },
    });

    otherPatientId = (await newPatient('P-MSG-2', { first_name: 'Huda', first_name_ar: 'هدى', phone: '0507654321' })).id;
    otherAppointmentId = (
      await prisma.appointment.create({
        data: {
          branch_id: ctx.branchId, patient_id: otherPatientId, provider_id: doctorId, created_by: ctx.userId, appointment_number: 'APT-MSG-3',
          date: new Date('2030-03-06T00:00:00.000Z'), start_time: '12:00', end_time: '12:30', duration: 30, status: 'scheduled',
        },
      })
    ).id;
  });
  beforeEach(clearRateLimits);
  afterAll(disconnectDb);

  describe('preview', () => {
    it.each(['ar', 'en'] as const)('renders the %s appointment reminder from the related appointment, patient, branch, organisation and doctor', async (lang) => {
      const template = await templateOf(`appointment_reminder.whatsapp.${lang}`);
      const res = await preview(receptionist, { patient_id: patientId, channel: 'whatsapp', template_id: template.id, related: { type: 'appointment', id: appointmentId } });
      expect(res.status).toBe(200);
      const expected = render(template.body, VALUES[lang]);
      expect(expected.unfilled).toEqual([]);
      expect(res.body.data).toMatchObject({
        channel: 'whatsapp',
        recipient: '+966501234567',
        recipient_valid: true,
        consent: { whatsapp: true, sms: true, email: true },
        subject: null,
        body: expected.text,
        unfilled: [],
        length: expected.text.length,
        limit: 4096,
        language: lang,
        template_type: 'appointment_reminder',
        template: { id: template.id, type: 'appointment_reminder', language: lang },
        patient_active: true,
      });
      expect(res.body.data.body).toContain(VALUES[lang].appointment_date);
      expect(res.body.data.channels).toEqual({
        whatsapp: { recipient: '+966501234567', recipient_valid: true, consent: true, available: true },
        sms: { recipient: '+966501234567', recipient_valid: true, consent: true, available: true },
        email: { recipient: 'omar@example.com', recipient_valid: true, consent: true, available: true },
      });
    });

    it("uses the patient's next scheduled or confirmed appointment when none is named", async () => {
      const template = await templateOf('appointment_reminder.sms.en');
      const res = await preview(receptionist, { patient_id: patientId, channel: 'sms', template_id: template.id });
      expect(res.status).toBe(200);
      expect(res.body.data.body).toBe(render(template.body, VALUES.en).text);
    });

    it.each(['ar', 'en'] as const)('renders the %s payment reminder: the invoice’s patient share and the outstanding balance; e-mail subject', async (lang) => {
      const currency = lang === 'ar' ? 'ريال' : 'SAR';
      const template = await templateOf(`payment_reminder.email.${lang}`);
      const res = await preview(receptionist, { patient_id: patientId, channel: 'email', template_id: template.id, related: { type: 'invoice', id: invoiceId } });
      expect(res.status).toBe(200);
      const values = { ...VALUES[lang], invoice_amount: `1,250.00 ${currency}`, outstanding_balance: `1,500.50 ${currency}` };
      expect(res.body.data.body).toBe(render(template.body, values).text);
      expect(res.body.data.subject).toBe(render(template.subject as string, values).text);
      expect(res.body.data).toMatchObject({ recipient: 'omar@example.com', recipient_valid: true, limit: 10000, unfilled: [] });

      // Without an invoice: the sum of the unpaid patient balances.
      const all = await preview(receptionist, { patient_id: patientId, channel: 'email', template_id: template.id });
      expect(all.body.data.body).toBe(render(template.body, { ...values, invoice_amount: `1,500.50 ${currency}` }).text);
    });

    it('renders the follow-up date and doctor of the related visit', async () => {
      const template = await templateOf('follow_up.whatsapp.ar');
      const res = await preview(receptionist, { patient_id: patientId, channel: 'whatsapp', template_id: template.id, related: { type: 'encounter', id: encounterId } });
      expect(res.status).toBe(200);
      expect(res.body.data.body).toBe(render(template.body, VALUES.ar).text);
      // Without a visit: the patient's next follow-up.
      const next = await preview(receptionist, { patient_id: patientId, channel: 'whatsapp', template_id: template.id });
      expect(next.body.data.body).toBe(render(template.body, VALUES.ar).text);
    });

    it('reports unfilled placeholders (no upcoming appointment; custom text not written) and free text in the patient’s language', async () => {
      const reminder = await templateOf('appointment_reminder.whatsapp.en');
      const res = await preview(receptionist, { patient_id: otherPatientId, channel: 'whatsapp', template_id: reminder.id, related: null });
      expect(res.status).toBe(200);
      // The other patient's appointment is the next one: filled. A patient without one is not.
      const lonely = (await newPatient('P-MSG-LONELY', { phone: '0509990000' })).id;
      const empty = await preview(receptionist, { patient_id: lonely, channel: 'whatsapp', template_id: reminder.id });
      expect(empty.body.data.unfilled).toEqual(['doctor_name', 'appointment_date', 'appointment_time']);
      expect(empty.body.data.body).toContain('{{appointment_date}}');

      const general = await templateOf('general.sms.en');
      const noText = await preview(receptionist, { patient_id: patientId, channel: 'sms', template_id: general.id });
      expect(noText.body.data.unfilled).toEqual(['custom_message']);
      const withText = await preview(receptionist, { patient_id: patientId, channel: 'sms', template_id: general.id, custom_message: 'Your lab results are ready.' });
      expect(withText.body.data.unfilled).toEqual([]);
      expect(withText.body.data.body).toBe(render(general.body, { ...VALUES.en, custom_message: 'Your lab results are ready.' }).text);

      const free = await preview(receptionist, { patient_id: patientId, channel: 'sms', body: 'مرحباً {{patient_name}}' });
      expect(free.body.data).toMatchObject({ body: 'مرحباً عمر صالح', template: null, template_type: 'general', language: 'ar', unfilled: [] });
      const nothing = await preview(receptionist, { patient_id: patientId, channel: 'sms' });
      expect(nothing.status).toBe(200);
      expect(nothing.body.data.body).toBe('');
    });

    it('shows the consent and the validity of every channel’s recipient', async () => {
      const id = (await newPatient('P-MSG-CONSENT', { phone: '12345', whatsapp_number: '0551112222', email: null })).id;
      await prisma.marketingConsent.create({ data: { patient_id: id, sms_opt_in: false, updated_by: receptionistId } });
      const res = await preview(receptionist, { patient_id: id, channel: 'sms', body: 'Hi' });
      expect(res.body.data).toMatchObject({ recipient: '12345', recipient_valid: false, consent: { whatsapp: true, sms: false, email: true } });
      expect(res.body.data.channels).toEqual({
        whatsapp: { recipient: '+966551112222', recipient_valid: true, consent: true, available: true },
        sms: { recipient: '12345', recipient_valid: false, consent: false, available: true },
        email: { recipient: null, recipient_valid: false, consent: true, available: true },
      });
    });
  });

  describe('send', () => {
    it('stores a queued message with the rendered text, canonical recipient, sender, template and related record; enqueues and audits it', async () => {
      const template = await templateOf('appointment_reminder.whatsapp.ar');
      const res = await send(receptionist, { patient_id: patientId, channel: 'whatsapp', template_id: template.id, related: { type: 'appointment', id: appointmentId } });
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(msg('message.queued'));
      const expected = render(template.body, VALUES.ar).text;
      expect(res.body.data).toMatchObject({
        patient: { id: patientId, name: 'Omar Saleh', name_ar: 'عمر صالح', patient_number: 'P-MSG-1' },
        channel: 'whatsapp',
        recipient: '+966501234567',
        subject: null,
        body: expected,
        body_withheld: false,
        status: 'queued',
        template: { id: template.id, name: template.name },
        template_type: 'appointment_reminder',
        trigger: null,
        automatic: false,
        sent_by: { id: receptionistId },
        attempts: 0,
        error_message: null,
        related: { type: 'appointment', id: appointmentId },
        resend_of_id: null,
        sent_at: null,
      });
      const id = res.body.data.id as string;
      const row = await prisma.message.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ branch_id: ctx.branchId, language: 'ar', dedup_key: null, sent_by: receptionistId });
      expect(row.template_params).toEqual(template.variables.map((v) => VALUES.ar[v]));

      const job = await messagesQueue().getJob(id);
      expect(job?.data).toMatchObject({ id });
      expect(job?.opts).toMatchObject({ jobId: id, attempts: 4, backoff: { type: 'exponential', delay: 60000 } });

      const entry = await waitForAudit({ entity_type: 'message', entity_id: id, action: 'create' });
      expect(entry.user_id).toBe(receptionistId);
      expect(entry.changes).toEqual({
        channel: { before: null, after: 'whatsapp' },
        recipient: { before: null, after: '+966501234567' },
        template_id: { before: null, after: template.id },
        template_type: { before: null, after: 'appointment_reminder' },
        related: { before: null, after: { type: 'appointment', id: appointmentId } },
        resend_of_id: { before: null, after: null },
      });
      expect(JSON.stringify(entry.changes)).not.toContain(VALUES.ar.appointment_date);
    });

    it('fills {{custom_message}} with the sender’s text, and sends free text as a general message', async () => {
      const general = await templateOf('general.sms.en');
      const res = await send(receptionist, { patient_id: patientId, channel: 'sms', template_id: general.id, custom_message: '  Your lab results are ready.  ' });
      expect(res.status).toBe(201);
      expect(res.body.data.body).toContain('\nYour lab results are ready.\n');

      const free = await send(doctor, { patient_id: patientId, channel: 'email', subject: 'Results for {{patient_first_name}}', body: 'Dear {{patient_name}}, all is well.' });
      expect(free.status).toBe(201);
      expect(free.body.data).toMatchObject({ template: null, template_type: 'general', subject: 'Results for عمر', body: 'Dear عمر صالح, all is well.', recipient: 'omar@example.com' });
      expect((await prisma.message.findUniqueOrThrow({ where: { id: free.body.data.id } })).template_params).toEqual([]);
    });

    it('needs a template or a text, and an e-mail subject', async () => {
      const res = await send(receptionist, { patient_id: patientId, channel: 'sms', body: '   ' });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msg('message.template_or_body_required'));
      const noSubject = await send(receptionist, { patient_id: patientId, channel: 'email', body: 'Hello' });
      expect(noSubject.status).toBe(422);
      expect(noSubject.body.message).toBe(msg('message.subject_required'));
    });

    it('refuses a channel the patient opted out of (409 message.opted_out)', async () => {
      const id = (await newPatient('P-MSG-OPT')).id;
      await request(app).put(`/api/v1/patients/${id}/consent`).set(bearer(receptionist)).send({ whatsapp_opt_in: false }).expect(200);
      const res = await send(receptionist, { patient_id: id, channel: 'whatsapp', body: 'Hello' });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(channelText('message.opted_out', 'whatsapp'));
      expect((await send(receptionist, { patient_id: id, channel: 'sms', body: 'Hello' })).status).toBe(201);
    });

    it('refuses a text that still contains a placeholder, naming it (422)', async () => {
      const lonely = (await newPatient('P-MSG-UNF', { phone: '0509990001' })).id;
      const reminder = await templateOf('appointment_reminder.sms.en');
      const res = await send(receptionist, { patient_id: lonely, channel: 'sms', template_id: reminder.id });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msgWith('message.placeholder_unfilled', { placeholders: '{{doctor_name}}, {{appointment_date}}, {{appointment_time}}' }));
      const general = await templateOf('general.whatsapp.en');
      const noCustom = await send(receptionist, { patient_id: patientId, channel: 'whatsapp', template_id: general.id, custom_message: '  ' });
      expect(noCustom.status).toBe(422);
      expect(noCustom.body.message).toBe(msgWith('message.placeholder_unfilled', { placeholders: '{{custom_message}}' }));
      expect(await prisma.message.count({ where: { patient_id: lonely } })).toBe(0);
    });

    it('refuses a body longer than the channel allows (SMS 1 000)', async () => {
      const res = await send(receptionist, { patient_id: patientId, channel: 'sms', body: 'x'.repeat(1001) });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msgWith('message.body_too_long', { limit: 1000 }));
      expect((await send(receptionist, { patient_id: patientId, channel: 'whatsapp', body: 'x'.repeat(1001) })).status).toBe(201);
    });

    it('refuses a missing or invalid recipient (422)', async () => {
      const id = (await newPatient('P-MSG-RCPT', { phone: '12345', email: null })).id;
      const missing = await send(receptionist, { patient_id: id, channel: 'email', subject: 'Hi', body: 'Hello' });
      expect(missing.status).toBe(422);
      expect(missing.body.message).toBe(channelText('message.recipient_missing', 'email'));
      const invalid = await send(receptionist, { patient_id: id, channel: 'sms', body: 'Hello' });
      expect(invalid.status).toBe(422);
      expect(invalid.body.message).toBe(channelText('message.recipient_invalid', 'sms'));
    });

    it('refuses an inactive template, a template of another channel, and another organisation’s template', async () => {
      const inactive = await prisma.messageTemplate.create({
        data: { organization_id: ctx.organizationId, name: 'Old', type: 'general', channel: 'sms', language: 'en', body: 'Hi {{patient_name}}', variables: ['patient_name'], is_active: false },
      });
      const res = await send(receptionist, { patient_id: patientId, channel: 'sms', template_id: inactive.id });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msg('message.template_inactive'));

      const sms = await templateOf('general.sms.en');
      const mismatch = await send(receptionist, { patient_id: patientId, channel: 'whatsapp', template_id: sms.id, custom_message: 'x' });
      expect(mismatch.status).toBe(422);
      expect(mismatch.body.message).toBe(msg('message.template_channel_mismatch'));

      const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other@test.clinic', phone: '+966500000077' } });
      const foreign = await prisma.messageTemplate.create({ data: { organization_id: other.id, name: 'Foreign', type: 'general', channel: 'sms', language: 'en', body: 'Hi' } });
      expect((await send(receptionist, { patient_id: patientId, channel: 'sms', template_id: foreign.id })).status).toBe(404);
    });

    it('refuses an inactive or deceased patient (409) and another organisation’s patient (404)', async () => {
      for (const status of ['inactive', 'deceased'] as const) {
        const id = (await newPatient(`P-MSG-${status}`, { status })).id;
        const res = await send(receptionist, { patient_id: id, channel: 'sms', body: 'Hello' });
        expect(res.status).toBe(409);
        expect(res.body.message).toBe(msg('message.patient_inactive'));
      }
      const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic 2', email: 'other2@test.clinic', phone: '+966500000078' } });
      const otherBranch = await prisma.branch.create({ data: { organization_id: other.id, name: 'Other', code: 'OTH2' } });
      const foreign = await prisma.patient.create({ data: { branch_id: otherBranch.id, patient_number: 'P-FOREIGN', first_name: 'X', last_name: 'Y', phone: '0501110000' } });
      expect((await send(receptionist, { patient_id: foreign.id, channel: 'sms', body: 'Hello' })).status).toBe(404);
      expect((await preview(receptionist, { patient_id: foreign.id, channel: 'sms', body: 'Hello' })).status).toBe(404);
    });

    it("refuses a related record of another patient (404 message.related_not_found)", async () => {
      for (const related of [
        { type: 'appointment', id: otherAppointmentId },
        { type: 'encounter', id: '00000000-0000-4000-8000-000000000001' },
        { type: 'invoice', id: '00000000-0000-4000-8000-000000000002' },
      ]) {
        const res = await send(receptionist, { patient_id: patientId, channel: 'sms', body: 'Hello', related });
        expect(res.status).toBe(404);
        expect(res.body.message).toBe(msg('message.related_not_found'));
      }
    });

    it('refuses a channel that is not set up on the server (409 message.channel_unavailable)', async () => {
      const saved = env.SMS_PROVIDER;
      Object.assign(env as unknown as Record<string, string>, { SMS_PROVIDER: 'none' });
      try {
        const res = await send(receptionist, { patient_id: patientId, channel: 'sms', body: 'Hello' });
        expect(res.status).toBe(409);
        expect(res.body.message).toBe(channelText('message.channel_unavailable', 'sms'));
        const shown = await preview(receptionist, { patient_id: patientId, channel: 'sms', body: 'Hello' });
        expect(shown.body.data.channels.sms.available).toBe(false);
      } finally {
        Object.assign(env as unknown as Record<string, string>, { SMS_PROVIDER: saved });
      }
    });

    it('allows 10 manual messages a day to one patient (429 message.rate_limited_patient)', async () => {
      const id = (await newPatient('P-MSG-RATE', { phone: '0508887777' })).id;
      for (let i = 0; i < 10; i += 1) {
        expect((await send(receptionist, { patient_id: id, channel: 'sms', body: `Hello ${i}` })).status).toBe(201);
      }
      const res = await send(receptionist, { patient_id: id, channel: 'sms', body: 'One more' });
      expect(res.status).toBe(429);
      expect(res.body.message).toBe(msg('message.rate_limited_patient'));
      expect(await prisma.message.count({ where: { patient_id: id } })).toBe(10);
    });

    it('allows 30 manual messages a minute per user (429 message.rate_limited_user)', async () => {
      const now = Date.now();
      for (const at of [now, now + 60_000]) await redis.set(userRateKey(receptionistId, new Date(at)), '30', 'EX', 120);
      const res = await send(receptionist, { patient_id: patientId, channel: 'sms', body: 'Hello' });
      expect(res.status).toBe(429);
      expect(res.body.message).toBe(msg('message.rate_limited_user'));
      // Another user is not affected.
      expect((await send(doctor, { patient_id: patientId, channel: 'sms', body: 'Hello' })).status).toBe(201);
    });

    it('refuses callers without Messages Send (assistant, accountant)', async () => {
      for (const token of [assistant, accountant]) {
        expect((await send(token, { patient_id: patientId, channel: 'sms', body: 'Hello' })).status).toBe(403);
        expect((await preview(token, { patient_id: patientId, channel: 'sms', body: 'Hello' })).status).toBe(403);
      }
    });

    it('validates the shape (422 field errors)', async () => {
      const fieldOf = (res: request.Response) => (res.body.error as { field: string }[]).map((e) => e.field);
      const res = await send(receptionist, { channel: 'fax', template_id: 'nope', related: { type: 'payment', id: 'x' } });
      expect(res.status).toBe(422);
      expect(fieldOf(res)).toEqual(expect.arrayContaining(['patient_id', 'channel', 'template_id', 'related.type', 'related.id']));
      const notObject = await preview(receptionist, { patient_id: patientId, channel: 'sms', related: 'appointment' });
      expect(notObject.status).toBe(422);
      expect(fieldOf(notObject)).toContain('related');
    });
  });
});
