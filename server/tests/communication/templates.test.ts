import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg, msgWith } from '../setup/i18n';

/**
 * 023 US4 T013 (MVP v1.18 §13 rule 10, §20 *Message Templates*, contracts/endpoints.md *Templates*): Messages Send holders
 * list active templates; Message Templates Write (Owner, Admin) keeps them — validation per channel and type, derived
 * variables, one default per type, channel and language, type and channel fixed once used, audited by the registry.
 */
describe('message templates', () => {
  let ctx: SeededContext;
  let owner: string;
  let admin: string;
  let receptionist: string;
  let doctor: string;
  let assistant: string;
  let accountant: string;
  let patientId: string;
  let foreignTemplateId: string;

  const list = (token: string, query = '') => request(app).get(`/api/v1/message-templates${query}`).set(bearer(token));
  const getOne = (token: string, id: string) => request(app).get(`/api/v1/message-templates/${id}`).set(bearer(token));
  const create = (token: string, body: Record<string, unknown>) => request(app).post('/api/v1/message-templates').set(bearer(token)).send(body);
  const update = (token: string, id: string, body: Record<string, unknown>) => request(app).put(`/api/v1/message-templates/${id}`).set(bearer(token)).send(body);

  const base = (over: Record<string, unknown> = {}) => ({
    name: 'Reminder',
    type: 'appointment_reminder',
    channel: 'whatsapp',
    language: 'en',
    body: 'Hello {{patient_first_name}}, see you on {{appointment_date}} at {{appointment_time}}.',
    ...over,
  });

  const fieldError = (res: request.Response, field: string) => (res.body.error as { field: string; message: string }[] | undefined)?.find((e) => e.field === field)?.message;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    owner = await loginAs(app);
    admin = (await createUserWithRoles(app, ctx, ['admin'])).token;
    receptionist = (await createUserWithRoles(app, ctx, ['receptionist'])).token;
    doctor = (await createUserWithRoles(app, ctx, ['doctor'])).token;
    assistant = (await createUserWithRoles(app, ctx, ['assistant'])).token;
    accountant = (await createUserWithRoles(app, ctx, ['accountant'])).token;
    patientId = (
      await prisma.patient.create({
        data: { branch_id: ctx.branchId, patient_number: 'P-TPL', first_name: 'Sara', last_name: 'Ahmed', phone: '+966500001111', gender: 'female', date_of_birth: new Date('1990-01-01') },
      })
    ).id;
    const other = await prisma.organization.create({ data: { currency: 'SAR', country: 'SA', name: 'Other Clinic', email: 'other@test.clinic', phone: '+966500000077' } });
    foreignTemplateId = (
      await prisma.messageTemplate.create({ data: { organization_id: other.id, name: 'Foreign', type: 'general', channel: 'sms', language: 'en', body: 'Hi {{patient_name}}' } })
    ).id;
  });
  afterAll(disconnectDb);

  describe('create', () => {
    it('stores the template with its variables in order of first appearance, each once, and audits the create', async () => {
      const res = await create(owner, base({ body: 'Hi {{ patient_first_name }}: {{appointment_date}}, {{appointment_time}} — {{patient_first_name}} with {{doctor_name}}' }));
      expect(res.status).toBe(201);
      expect(res.body.message).toBe(msg('messages.message_template_saved'));
      expect(res.body.data).toMatchObject({
        name: 'Reminder', type: 'appointment_reminder', channel: 'whatsapp', language: 'en', subject: null, whatsapp_template_name: null,
        variables: ['patient_first_name', 'appointment_date', 'appointment_time', 'doctor_name'], is_default: false, is_active: true,
      });
      expect(Object.keys(res.body.data).sort()).toEqual(
        ['id', 'name', 'type', 'channel', 'language', 'subject', 'body', 'variables', 'whatsapp_template_name', 'is_default', 'is_active', 'created_at', 'updated_at'].sort()
      );
      const row = await waitForAudit({ action: 'create', entity_type: 'message_template', entity_id: res.body.data.id });
      expect(row.user_id).toBe(ctx.userId);
    });

    it('refuses a name that is empty or longer than 120 characters', async () => {
      const empty = await create(owner, base({ name: '  ' }));
      expect(empty.status).toBe(422);
      expect(fieldError(empty, 'name')).toBeTruthy();
      const long = await create(owner, base({ name: 'x'.repeat(121) }));
      expect(long.status).toBe(422);
      expect(fieldError(long, 'name')).toBeTruthy();
      expect((await create(owner, base({ name: 'x'.repeat(120) }))).status).toBe(201);
    });

    it('refuses an unknown type, channel or language and a missing body', async () => {
      const res = await create(owner, base({ type: 'promo', channel: 'fax', language: 'fr', body: '' }));
      expect(res.status).toBe(422);
      for (const field of ['type', 'channel', 'language', 'body']) expect(fieldError(res, field)).toBeTruthy();
    });

    it('needs a subject for e-mail (at most 200 characters) and drops one sent for another channel', async () => {
      const missing = await create(owner, base({ type: 'general', channel: 'email', body: 'Hello {{patient_name}}' }));
      expect(missing.status).toBe(422);
      expect(missing.body.message).toBe(msg('message_template.subject_required'));
      expect(fieldError(missing, 'subject')).toBe(msg('message_template.subject_required'));
      const long = await create(owner, base({ type: 'general', channel: 'email', subject: 's'.repeat(201), body: 'Hello {{patient_name}}' }));
      expect(long.status).toBe(422);
      expect(fieldError(long, 'subject')).toBeTruthy();
      const ok = await create(owner, base({ type: 'general', channel: 'email', subject: 'From {{clinic_name}}', body: 'Hello {{patient_name}}' }));
      expect(ok.status).toBe(201);
      expect(ok.body.data.subject).toBe('From {{clinic_name}}');
      const sms = await create(owner, base({ type: 'general', channel: 'sms', subject: 'Ignored', body: 'Hello {{patient_name}}' }));
      expect(sms.status).toBe(201);
      expect(sms.body.data.subject).toBeNull();
    });

    it('limits the body per channel: SMS 1 000, WhatsApp 4 096, e-mail 10 000 characters', async () => {
      const body = (n: number) => 'a'.repeat(n);
      expect((await create(owner, base({ type: 'general', channel: 'sms', body: body(1000) }))).status).toBe(201);
      const sms = await create(owner, base({ type: 'general', channel: 'sms', body: body(1001) }));
      expect(sms.status).toBe(422);
      expect(sms.body.message).toBe(msgWith('message.body_too_long', { limit: 1000 }));
      expect(fieldError(sms, 'body')).toBe(msgWith('message.body_too_long', { limit: 1000 }));
      expect((await create(owner, base({ type: 'general', channel: 'whatsapp', body: body(4096) }))).status).toBe(201);
      expect((await create(owner, base({ type: 'general', channel: 'whatsapp', body: body(4097) }))).status).toBe(422);
      expect((await create(owner, base({ type: 'general', channel: 'email', subject: 'S', body: body(10000) }))).status).toBe(201);
      expect((await create(owner, base({ type: 'general', channel: 'email', subject: 'S', body: body(10001) }))).status).toBe(422);
    });

    it('refuses an unknown placeholder, naming it (in the body or the subject)', async () => {
      const res = await create(owner, base({ body: 'Hello {{patient_nmae}}, {{appointment_date}}' }));
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msgWith('message_template.placeholder_unknown', { placeholder: '{{patient_nmae}}' }));
      expect(fieldError(res, 'body')).toBe(msgWith('message_template.placeholder_unknown', { placeholder: '{{patient_nmae}}' }));
      const subject = await create(owner, base({ type: 'general', channel: 'email', subject: 'From {{clinic}}', body: 'Hello' }));
      expect(subject.status).toBe(422);
      expect(fieldError(subject, 'subject')).toBe(msgWith('message_template.placeholder_unknown', { placeholder: '{{clinic}}' }));
    });

    it('refuses a placeholder the type cannot fill, naming it', async () => {
      const res = await create(owner, base({ body: 'You owe {{invoice_amount}} — see you on {{appointment_date}}' }));
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msgWith('message_template.placeholder_not_allowed', { placeholder: '{{invoice_amount}}' }));
      const general = await create(owner, base({ type: 'general', body: 'See you on {{appointment_date}}' }));
      expect(general.status).toBe(422);
      expect(general.body.message).toBe(msgWith('message_template.placeholder_not_allowed', { placeholder: '{{appointment_date}}' }));
      expect((await create(owner, base({ type: 'payment_reminder', body: 'You owe {{invoice_amount}} of {{outstanding_balance}}' }))).status).toBe(201);
      expect((await create(owner, base({ type: 'follow_up', body: 'Time for {{follow_up_date}} with {{doctor_name}}' }))).status).toBe(201);
    });

    // 024 T008 (MVP v1.19 §14 rule 13): a marketing template (campaigns only) takes the common placeholders only.
    it('accepts a marketing template with the common placeholders and refuses any other, naming it', async () => {
      const amount = await create(owner, base({ type: 'marketing', body: 'Offer for {{patient_first_name}}: {{invoice_amount}} off' }));
      expect(amount.status).toBe(422);
      expect(amount.body.message).toBe(msgWith('message_template.placeholder_not_allowed', { placeholder: '{{invoice_amount}}' }));
      expect(fieldError(amount, 'body')).toBe(msgWith('message_template.placeholder_not_allowed', { placeholder: '{{invoice_amount}}' }));
      const ok = await create(owner, base({ type: 'marketing', name: 'Spring offer', body: 'Hello {{patient_first_name}}, {{custom_message}} — {{clinic_name}}, {{branch_name}} {{branch_phone}}' }));
      expect(ok.status).toBe(201);
      expect(ok.body.data).toMatchObject({ type: 'marketing', variables: ['patient_first_name', 'custom_message', 'clinic_name', 'branch_name', 'branch_phone'] });
    });

    it('accepts an approved WhatsApp template name for WhatsApp only, in lower case, digits and underscores', async () => {
      const ok = await create(owner, base({ whatsapp_template_name: 'appointment_reminder_v2' }));
      expect(ok.status).toBe(201);
      expect(ok.body.data.whatsapp_template_name).toBe('appointment_reminder_v2');
      const bad = await create(owner, base({ whatsapp_template_name: 'Reminder V2' }));
      expect(bad.status).toBe(422);
      expect(fieldError(bad, 'whatsapp_template_name')).toBeTruthy();
      const sms = await create(owner, base({ channel: 'sms', whatsapp_template_name: 'appointment_reminder_v2' }));
      expect(sms.status).toBe(422);
      expect(sms.body.message).toBe(msg('message_template.whatsapp_name_whatsapp_only'));
      expect((await create(owner, base({ whatsapp_template_name: '' }))).body.data.whatsapp_template_name).toBeNull();
    });

    it('refuses a default that is not active', async () => {
      const res = await create(owner, base({ is_default: true, is_active: false }));
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msg('message_template.default_requires_active'));
      expect(fieldError(res, 'is_default')).toBe(msg('message_template.default_requires_active'));
    });
  });

  describe('defaults', () => {
    const defaultsOf = async () =>
      prisma.messageTemplate.findMany({
        where: { organization_id: ctx.organizationId, type: 'appointment_confirmation', channel: 'sms', language: 'ar', is_default: true },
        select: { id: true },
      });

    it('keeps one default per type, channel and language: a new default clears the previous one', async () => {
      const first = await create(owner, base({ name: 'A', type: 'appointment_confirmation', channel: 'sms', language: 'ar', is_default: true }));
      expect(first.body.data.is_default).toBe(true);
      const second = await create(owner, base({ name: 'B', type: 'appointment_confirmation', channel: 'sms', language: 'ar', is_default: true }));
      expect(second.status).toBe(201);
      expect(await defaultsOf()).toEqual([{ id: second.body.data.id }]);
      // Another language or channel keeps its own default.
      const english = await create(owner, base({ name: 'C', type: 'appointment_confirmation', channel: 'sms', language: 'en', is_default: true }));
      expect(english.body.data.is_default).toBe(true);
      expect(await defaultsOf()).toEqual([{ id: second.body.data.id }]);

      // Making the first one the default again clears the second, in the same request.
      const back = await update(owner, first.body.data.id, { is_default: true });
      expect(back.status).toBe(200);
      expect(back.body.data.is_default).toBe(true);
      expect(await defaultsOf()).toEqual([{ id: first.body.data.id }]);

      // A default moved to another language replaces that language's default.
      const moved = await update(owner, first.body.data.id, { language: 'en' });
      expect(moved.body.data).toMatchObject({ language: 'en', is_default: true });
      expect((await prisma.messageTemplate.findUnique({ where: { id: english.body.data.id } }))?.is_default).toBe(false);
    });

    it('clears the default when the template is deactivated, and refuses making an inactive template the default', async () => {
      const t = await create(owner, base({ name: 'D', type: 'follow_up', channel: 'whatsapp', language: 'ar', body: 'Follow-up {{follow_up_date}}', is_default: true }));
      const off = await update(owner, t.body.data.id, { is_active: false });
      expect(off.status).toBe(200);
      expect(off.body.data).toMatchObject({ is_active: false, is_default: false });
      const refused = await update(owner, t.body.data.id, { is_default: true });
      expect(refused.status).toBe(422);
      expect(refused.body.message).toBe(msg('message_template.default_requires_active'));
      const both = await update(owner, t.body.data.id, { is_active: true, is_default: true });
      expect(both.body.data).toMatchObject({ is_active: true, is_default: true });
      expect((await update(owner, t.body.data.id, { is_active: false, is_default: true })).status).toBe(422);
    });
  });

  describe('update', () => {
    let templateId: string;

    beforeAll(async () => {
      templateId = (await create(owner, base({ name: 'Editable', whatsapp_template_name: 'reminder_v1' }))).body.data.id;
    });

    it('changes the named fields only, re-derives the variables and audits the change with a diff', async () => {
      const res = await update(owner, templateId, { body: 'Dear {{patient_name}}, {{appointment_time}} with {{doctor_name}}' });
      expect(res.status).toBe(200);
      expect(res.body.message).toBe(msg('messages.message_template_saved'));
      expect(res.body.data).toMatchObject({ name: 'Editable', whatsapp_template_name: 'reminder_v1', variables: ['patient_name', 'appointment_time', 'doctor_name'] });
      const row = await waitForAudit({ action: 'update', entity_type: 'message_template', entity_id: templateId });
      expect(Object.keys(row.changes as object)).toEqual(expect.arrayContaining(['body', 'variables']));
    });

    it('checks the placeholders against the stored type, and against a new type', async () => {
      const res = await update(owner, templateId, { body: 'Pay {{invoice_amount}}' });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msgWith('message_template.placeholder_not_allowed', { placeholder: '{{invoice_amount}}' }));
      const type = await update(owner, templateId, { type: 'general' });
      expect(type.status).toBe(422);
      expect(type.body.message).toBe(msgWith('message_template.placeholder_not_allowed', { placeholder: '{{appointment_time}}' }));
    });

    it('checks the body length against a new channel and drops the WhatsApp name when the channel changes', async () => {
      const long = await create(owner, base({ name: 'Long', type: 'general', body: 'a'.repeat(2000) }));
      expect((await update(owner, long.body.data.id, { channel: 'sms' })).status).toBe(422);
      const sms = await update(owner, templateId, { channel: 'sms' });
      expect(sms.status).toBe(200);
      expect(sms.body.data).toMatchObject({ channel: 'sms', whatsapp_template_name: null });
      const email = await update(owner, templateId, { channel: 'email' });
      expect(email.status).toBe(422);
      expect(email.body.message).toBe(msg('message_template.subject_required'));
      expect((await update(owner, templateId, { channel: 'email', subject: 'Your visit' })).body.data.subject).toBe('Your visit');
      expect((await update(owner, templateId, { channel: 'whatsapp' })).body.data.subject).toBeNull();
    });

    it('refuses a type or channel change once a message used the template (409), the rest stays editable', async () => {
      await prisma.message.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, template_id: templateId, template_type: 'appointment_reminder', channel: 'whatsapp',
          recipient: '+966500001111', body: 'Dear Sara', status: 'sent',
        },
      });
      const channel = await update(owner, templateId, { channel: 'sms' });
      expect(channel.status).toBe(409);
      expect(channel.body.message).toBe(msg('message_template.in_use'));
      const type = await update(owner, templateId, { type: 'appointment_confirmation' });
      expect(type.status).toBe(409);
      // Sending the same type and channel back is no change.
      expect((await update(owner, templateId, { type: 'appointment_reminder', channel: 'whatsapp', name: 'Still editable' })).status).toBe(200);
      const lang = await update(owner, templateId, { language: 'ar', body: 'مرحباً {{patient_first_name}}' });
      expect(lang.status).toBe(200);
      expect(lang.body.data).toMatchObject({ language: 'ar', name: 'Still editable' });
    });

    it('answers 404 for a template of another organisation', async () => {
      expect((await update(owner, foreignTemplateId, { name: 'Mine now' })).status).toBe(404);
      expect((await getOne(owner, foreignTemplateId)).status).toBe(404);
      expect((await prisma.messageTemplate.findUnique({ where: { id: foreignTemplateId } }))?.name).toBe('Foreign');
    });
  });

  describe('list and read', () => {
    let inactiveId: string;

    beforeAll(async () => {
      inactiveId = (await create(owner, base({ name: 'Retired', type: 'general', channel: 'sms', body: 'Old text', is_active: false }))).body.data.id;
    });

    it('gives Messages Send holders active templates only, whatever they ask for', async () => {
      for (const token of [receptionist, doctor]) {
        const res = await list(token, '?active=all');
        expect(res.status).toBe(200);
        expect(res.body.data.items.length).toBeGreaterThan(0);
        expect(res.body.data.items.every((t: { is_active: boolean }) => t.is_active)).toBe(true);
        expect(res.body.data.items.map((t: { id: string }) => t.id)).not.toContain(inactiveId);
      }
    });

    it('lets Message Templates Write holders list inactive ones (active=all or active=false); the default is active only', async () => {
      const all = await list(admin, '?active=all');
      expect(all.body.data.items.map((t: { id: string }) => t.id)).toContain(inactiveId);
      const inactive = await list(admin, '?active=false');
      expect(inactive.body.data.items.every((t: { is_active: boolean }) => !t.is_active)).toBe(true);
      expect((await list(owner)).body.data.items.map((t: { id: string }) => t.id)).not.toContain(inactiveId);
    });

    it('filters by type, channel and language, and never lists another organisation', async () => {
      const res = await list(owner, '?type=appointment_confirmation&channel=sms&language=ar');
      expect(res.body.data.items.length).toBeGreaterThan(0);
      expect(res.body.data.items.every((t: { type: string; channel: string; language: string }) => t.type === 'appointment_confirmation' && t.channel === 'sms' && t.language === 'ar')).toBe(true);
      expect((await list(owner, '?active=all')).body.data.items.map((t: { id: string }) => t.id)).not.toContain(foreignTemplateId);
      expect((await list(owner, '?channel=fax')).status).toBe(422);
    });

    it('reads one template for Send holders too', async () => {
      const res = await getOne(receptionist, inactiveId);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ id: inactiveId, name: 'Retired' });
    });
  });

  describe('permissions (§20 Message Templates)', () => {
    it('refuses writes to the front desk and doctors, reads to assistants and accountants', async () => {
      const any = (await list(owner)).body.data.items[0].id as string;
      for (const token of [receptionist, doctor, assistant, accountant]) {
        expect((await create(token, base())).status).toBe(403);
        expect((await update(token, any, { name: 'X' })).status).toBe(403);
      }
      for (const token of [assistant, accountant]) {
        expect((await list(token)).status).toBe(403);
        expect((await getOne(token, any)).status).toBe(403);
      }
      expect((await create(admin, base({ name: 'By admin' }))).status).toBe(201);
    });
  });
});
