import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { createOrganization } from '../../src/modules/organization/organization.service';
import { seedOrgBranchAdmin, bearer, loginAs, type SeededContext } from '../setup/auth';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { provisionAllOrganizations } from '../../src/modules/permission/permission.service';
import { ALLOWED_BY_TYPE, extractPlaceholders, invalidPlaceholders, type TemplateType } from '../../src/shared/message-placeholders';

/** data-model.md *Seeds*: the default templates, `<type>.<channel>.<language>`. */
const SEEDED: Record<string, string[]> = {
  appointment_confirmation: ['whatsapp', 'sms'],
  appointment_reminder: ['whatsapp', 'sms'],
  follow_up: ['whatsapp', 'sms'],
  payment_reminder: ['whatsapp', 'sms', 'email'],
  general: ['whatsapp', 'sms', 'email'],
  // 024 T008 (MVP v1.19 §14 rule 13): six default marketing templates for campaigns.
  marketing: ['whatsapp', 'sms', 'email'],
  // 053 phase 1b (MVP v1.51 §28 RX17): six prescription templates (sent from an issued prescription).
  prescription: ['whatsapp', 'sms', 'email'],
};
const SEED_KEYS = Object.entries(SEEDED).flatMap(([type, channels]) => channels.flatMap((channel) => ['ar', 'en'].map((language) => `${type}.${channel}.${language}`))).sort();

/** MVP v1.18 §13 rule 14 (decision D4). */
const AUTOMATIONS = {
  appointment_confirmation: { is_enabled: true, channels: ['whatsapp', 'sms'], offset_minutes: 0 },
  appointment_reminder_24h: { is_enabled: true, channels: ['whatsapp', 'sms'], offset_minutes: 1440 },
  appointment_reminder_2h: { is_enabled: false, channels: ['whatsapp', 'sms'], offset_minutes: 120 },
  invoice_issued: { is_enabled: false, channels: ['whatsapp', 'email'], offset_minutes: 60 },
  invoice_overdue: { is_enabled: true, channels: ['whatsapp', 'sms'], offset_minutes: 7 * 1440 },
  follow_up_due: { is_enabled: true, channels: ['whatsapp', 'sms'], offset_minutes: 0 },
};

/**
 * 023 US4 T015 (research R9, MVP v1.18 §13 rules 10 and 14, FR-003): every organisation starts with active Arabic and
 * English default templates and the six automations; seeding is insert-only and runs at organisation creation and boot.
 */
describe('communication seeding', () => {
  let ctx: SeededContext;
  /** Sorted in JS (code-point order), as SEED_KEYS is — the database collation may order `_` and `.` otherwise. */
  const templatesOf = async (organization_id: string) =>
    (await prisma.messageTemplate.findMany({ where: { organization_id } })).sort((a, b) => ((a.seed_key ?? '') < (b.seed_key ?? '') ? -1 : 1));
  const automationsOf = (organization_id: string) => prisma.messageAutomation.findMany({ where: { organization_id } });

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
  });
  afterAll(disconnectDb);

  it('creates the default templates: every seeded type, channel and both languages, active, default, with derived variables', async () => {
    const now = new Date('2026-10-08T07:00:00.000Z');
    expect(await seedOrganization(ctx.organizationId, now)).toEqual({ templates: SEED_KEYS.length, automations: 6 });
    const templates = await templatesOf(ctx.organizationId);
    expect(templates.map((t) => t.seed_key)).toEqual(SEED_KEYS);
    for (const t of templates) {
      expect(t.seed_key).toBe(`${t.type}.${t.channel}.${t.language}`);
      expect(t).toMatchObject({ is_default: true, is_active: true, whatsapp_template_name: null });
      expect(t.variables).toEqual(extractPlaceholders(t.body));
      expect(t.body.length).toBeLessThanOrEqual(t.channel === 'sms' ? 1000 : 4096);
      // Rule 10: only placeholders the type can fill (subjects included).
      expect(invalidPlaceholders(t.body, t.type as TemplateType)).toEqual({ unknown: [], notAllowed: [] });
      if (t.channel === 'email') {
        expect(t.subject).toBeTruthy();
        expect(invalidPlaceholders(t.subject as string, t.type as TemplateType)).toEqual({ unknown: [], notAllowed: [] });
      } else {
        expect(t.subject).toBeNull();
      }
    }
    // T016 wording: what each type's default says.
    const body = (key: string) => templates.find((t) => t.seed_key === key)?.body ?? '';
    for (const key of ['appointment_confirmation.whatsapp.ar', 'appointment_reminder.sms.en']) {
      for (const p of ['patient_first_name', 'appointment_date', 'appointment_time', 'doctor_name', 'clinic_name', 'branch_phone']) expect(body(key)).toContain(`{{${p}}}`);
    }
    expect(body('follow_up.whatsapp.en')).toContain('{{follow_up_date}}');
    for (const key of ['payment_reminder.whatsapp.ar', 'payment_reminder.email.en']) {
      expect(body(key)).toContain('{{invoice_amount}}');
      expect(body(key)).toContain('{{outstanding_balance}}');
    }
    for (const channel of SEEDED.general) for (const lang of ['ar', 'en']) expect(body(`general.${channel}.${lang}`)).toContain('{{custom_message}}');
    // 024 T008: the marketing defaults carry the offer and name the clinic; the e-mail's subject is the clinic.
    expect(templates.filter((t) => t.type === 'marketing')).toHaveLength(6);
    for (const channel of SEEDED.marketing) {
      for (const lang of ['ar', 'en']) {
        for (const p of ['custom_message', 'clinic_name']) expect(body(`marketing.${channel}.${lang}`)).toContain(`{{${p}}}`);
        expect(body(`marketing.${channel}.${lang}`)).toContain(channel === 'email' ? '{{patient_name}}' : '{{patient_first_name}}');
      }
    }
    for (const lang of ['ar', 'en']) expect(templates.find((t) => t.seed_key === `marketing.email.${lang}`)?.subject).toBe('{{clinic_name}}');
    expect(body('marketing.sms.ar')).toMatch(/[؀-ۿ]/);
    // 053 phase 1b (RX17): the prescription defaults carry its number, lines, code and prescriber — one line each (the lines
    // value itself never holds a line break; the WhatsApp and SMS bodies hold none either).
    for (const channel of SEEDED.prescription) {
      for (const lang of ['ar', 'en']) {
        for (const p of ['prescription_number', 'prescription_lines', 'verify_code', 'doctor_name']) expect(body(`prescription.${channel}.${lang}`)).toContain(`{{${p}}}`);
        if (channel !== 'email') expect(body(`prescription.${channel}.${lang}`)).not.toMatch(/\n/);
      }
    }
    expect(body('prescription.whatsapp.ar')).toMatch(/[؀-ۿ]/);
    // The Arabic wording is Arabic.
    expect(body('appointment_reminder.whatsapp.ar')).toMatch(/[؀-ۿ]/);
    expect(body('appointment_reminder.whatsapp.en')).not.toMatch(/[؀-ۿ]/);
    expect(Object.keys(ALLOWED_BY_TYPE)).toEqual(expect.arrayContaining(Object.keys(SEEDED)));
  });

  it('creates the six automations with the rule 14 defaults; on-by-default triggers are enabled from the seeding moment', async () => {
    const rows = await automationsOf(ctx.organizationId);
    expect(rows).toHaveLength(6);
    for (const row of rows) {
      const expected = AUTOMATIONS[row.trigger];
      expect({ is_enabled: row.is_enabled, channels: row.channels, offset_minutes: row.offset_minutes }).toEqual(expected);
      expect(row.enabled_at?.toISOString() ?? null).toBe(expected.is_enabled ? '2026-10-08T07:00:00.000Z' : null);
    }
  });

  it('is insert-only: an edited, deactivated or replaced template and a changed automation are not overwritten; a second run adds nothing', async () => {
    const edited = await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'appointment_reminder.whatsapp.ar' } });
    await prisma.messageTemplate.update({ where: { id: edited.id }, data: { body: 'نص العيادة {{doctor_name}}', variables: ['doctor_name'] } });
    await prisma.messageTemplate.updateMany({ where: { organization_id: ctx.organizationId, seed_key: 'general.sms.en' }, data: { is_active: false, is_default: false } });
    await prisma.messageAutomation.update({
      where: { organization_id_trigger: { organization_id: ctx.organizationId, trigger: 'appointment_confirmation' } },
      data: { is_enabled: false, channels: ['sms'] },
    });
    const before = await templatesOf(ctx.organizationId);

    expect(await seedOrganization(ctx.organizationId)).toEqual({ templates: 0, automations: 0 });
    expect(await templatesOf(ctx.organizationId)).toEqual(before);
    expect((await prisma.messageTemplate.findUniqueOrThrow({ where: { id: edited.id } })).body).toBe('نص العيادة {{doctor_name}}');
    const confirmation = await prisma.messageAutomation.findFirstOrThrow({ where: { organization_id: ctx.organizationId, trigger: 'appointment_confirmation' } });
    expect(confirmation).toMatchObject({ is_enabled: false, channels: ['sms'] });
  });

  it('adds a seed that is missing (a later release), as a non-default template when the clinic already chose its own default', async () => {
    // The clinic's own default for the English SMS reminder, then the seeded one disappears (as if not yet released).
    await prisma.messageTemplate.deleteMany({ where: { organization_id: ctx.organizationId, seed_key: { in: ['appointment_reminder.sms.en', 'follow_up.sms.ar'] } } });
    await prisma.messageTemplate.create({
      data: { organization_id: ctx.organizationId, name: 'Our reminder', type: 'appointment_reminder', channel: 'sms', language: 'en', body: 'See you {{appointment_date}}', is_default: true },
    });
    await prisma.messageAutomation.deleteMany({ where: { organization_id: ctx.organizationId, trigger: 'invoice_issued' } });

    expect(await seedOrganization(ctx.organizationId)).toEqual({ templates: 2, automations: 1 });
    const reminder = await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'appointment_reminder.sms.en' } });
    expect(reminder).toMatchObject({ is_default: false, is_active: true });
    expect(await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, name: 'Our reminder' } })).toMatchObject({ is_default: true });
    expect(await prisma.messageTemplate.findFirstOrThrow({ where: { organization_id: ctx.organizationId, seed_key: 'follow_up.sms.ar' } })).toMatchObject({ is_default: true });
    expect(await prisma.messageAutomation.findFirstOrThrow({ where: { organization_id: ctx.organizationId, trigger: 'invoice_issued' } })).toMatchObject({ is_enabled: false, enabled_at: null });
  });

  it('gives an organisation seeded before 024 the six marketing templates, touching nothing else (insert-only)', async () => {
    await prisma.messageTemplate.deleteMany({ where: { organization_id: ctx.organizationId, type: 'marketing' } });
    const before = await templatesOf(ctx.organizationId);

    expect(await seedOrganization(ctx.organizationId)).toEqual({ templates: 6, automations: 0 });
    const after = await templatesOf(ctx.organizationId);
    expect(after.filter((t) => t.type !== 'marketing')).toEqual(before);
    expect(after.filter((t) => t.type === 'marketing').map((t) => t.seed_key)).toEqual(SEED_KEYS.filter((k) => k.startsWith('marketing.')));
    expect(after.filter((t) => t.type === 'marketing').every((t) => t.is_default && t.is_active)).toBe(true);
    expect(await seedOrganization(ctx.organizationId)).toEqual({ templates: 0, automations: 0 });
  });

  it('runs when an organisation is created (organizationService.createOrganization)', async () => {
    const created = await createOrganization({ name: 'Seeded Clinic', currency: 'EGP', country: 'EG' });
    const templates = await templatesOf(created.id);
    expect(templates.map((t) => t.seed_key)).toEqual(SEED_KEYS);
    expect(await automationsOf(created.id)).toHaveLength(6);
  });

  it('runs for every existing organisation at boot (provisionAllOrganizations)', async () => {
    const existing = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'Before 023', email: 'before@test.clinic', phone: '+966500000055' } });
    expect(await prisma.messageTemplate.count({ where: { organization_id: existing.id } })).toBe(0);
    await provisionAllOrganizations();
    expect((await templatesOf(existing.id)).map((t) => t.seed_key)).toEqual(SEED_KEYS);
    expect(await automationsOf(existing.id)).toHaveLength(6);
  });
});
