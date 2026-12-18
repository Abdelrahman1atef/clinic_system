import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, bearer, loginAs, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { msg } from '../setup/i18n';
import { env } from '../../src/config/env';
import { seedOrganization } from '../../src/modules/communication/communication.service';

const TRIGGERS = ['appointment_confirmation', 'appointment_reminder_24h', 'appointment_reminder_2h', 'invoice_issued', 'invoice_overdue', 'follow_up_due'];

type Automation = {
  trigger: string;
  is_enabled: boolean;
  channels: string[];
  offset_minutes: number;
  enabled_at: string | null;
  template_status: Record<string, { ar: boolean; en: boolean }>;
};

/**
 * 023 US4 T014 (MVP v1.18 §13 rules 14 and 16, contracts/endpoints.md *Communication settings*): the send window and the
 * automation per trigger — Owner and Admin only; validated; switching on sets `enabled_at`; a self-recorded audit diff.
 */
describe('communication settings', () => {
  let ctx: SeededContext;
  let owner: string;
  let admin: string;
  let adminId: string;

  const get = (token: string) => request(app).get('/api/v1/communication-settings').set(bearer(token));
  const put = (token: string, body: Record<string, unknown>) => request(app).put('/api/v1/communication-settings').set(bearer(token)).send(body);
  const automation = (res: request.Response, trigger: string) => (res.body.data.automations as Automation[]).find((a) => a.trigger === trigger) as Automation;
  const fieldError = (res: request.Response, field: string) => (res.body.error as { field: string; message: string }[] | undefined)?.find((e) => e.field === field)?.message;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedOrgBranchAdmin();
    owner = await loginAs(app);
    ({ token: admin, userId: adminId } = await createUserWithRoles(app, ctx, ['admin']));
  });
  afterAll(disconnectDb);

  it('shows the window, every trigger (off without a row, with the rule 14 channels and offsets) and the channel modes', async () => {
    const res = await get(owner);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ window_start: '08:00', window_end: '21:00', channels: { whatsapp: 'log', sms: 'log', email: 'log' } });
    // 024 (MVP v1.19 §14 rule 21): the marketing window, 09:00–21:00 by default.
    expect(res.body.data).toMatchObject({ marketing_window_start: '09:00', marketing_window_end: '21:00' });
    expect((res.body.data.automations as Automation[]).map((a) => a.trigger)).toEqual(TRIGGERS);
    expect(res.body.data.automations.every((a: Automation) => a.is_enabled === false && a.enabled_at === null)).toBe(true);
    expect(automation(res, 'appointment_reminder_24h')).toMatchObject({ channels: ['whatsapp', 'sms'], offset_minutes: 1440 });
    expect(automation(res, 'invoice_issued')).toMatchObject({ channels: ['whatsapp', 'email'], offset_minutes: 60 });
    expect(automation(res, 'invoice_overdue')).toMatchObject({ offset_minutes: 7 * 1440 });
    // No templates yet: every default is missing.
    expect(automation(res, 'appointment_confirmation').template_status).toEqual({
      whatsapp: { ar: false, en: false }, sms: { ar: false, en: false }, email: { ar: false, en: false },
    });
  });

  it('tells which default templates exist per channel and language, and which channel is not set up', async () => {
    await seedOrganization(ctx.organizationId);
    // The clinic deactivates the Arabic SMS reminder: the reminders now miss it.
    await prisma.messageTemplate.updateMany({ where: { organization_id: ctx.organizationId, seed_key: 'appointment_reminder.sms.ar' }, data: { is_active: false, is_default: false } });
    const saved = env.EMAIL_PROVIDER;
    Object.assign(env as unknown as Record<string, string>, { EMAIL_PROVIDER: 'none' });
    try {
      const res = await get(owner);
      expect(res.body.data.channels).toEqual({ whatsapp: 'log', sms: 'log', email: 'none' });
      expect(automation(res, 'appointment_confirmation').template_status).toEqual({
        whatsapp: { ar: true, en: true }, sms: { ar: true, en: true }, email: { ar: false, en: false },
      });
      expect(automation(res, 'appointment_reminder_2h').template_status.sms).toEqual({ ar: false, en: true });
      expect(automation(res, 'invoice_issued').template_status.email).toEqual({ ar: true, en: true });
      expect(automation(res, 'follow_up_due').template_status.whatsapp).toEqual({ ar: true, en: true });
      // Seeded: the rule 14 defaults, on-by-default triggers enabled.
      expect(automation(res, 'appointment_confirmation')).toMatchObject({ is_enabled: true });
      expect(automation(res, 'appointment_reminder_2h')).toMatchObject({ is_enabled: false, enabled_at: null });
    } finally {
      Object.assign(env as unknown as Record<string, string>, { EMAIL_PROVIDER: saved });
    }
  });

  describe('validation (422)', () => {
    it.each([
      [{ window_start: '8:00' }, 'window_start'],
      [{ window_start: '24:00' }, 'window_start'],
      [{ window_end: '21:60' }, 'window_end'],
      [{ window_end: 2100 }, 'window_end'],
      [{ marketing_window_start: '9:00' }, 'marketing_window_start'],
      [{ marketing_window_end: '25:00' }, 'marketing_window_end'],
    ])('refuses a time that is not HH:mm (%j)', async (body, field) => {
      const res = await put(owner, body);
      expect(res.status).toBe(422);
      expect(fieldError(res, field)).toBeTruthy();
    });

    it('refuses a window that does not start before it ends, checked against the stored half', async () => {
      const res = await put(owner, { window_start: '21:00', window_end: '08:00' });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msg('communication.window_order'));
      expect(fieldError(res, 'window_end')).toBe(msg('communication.window_order'));
      expect((await put(owner, { window_start: '21:00' })).status).toBe(422); // stored end 21:00
      expect((await put(owner, { window_end: '07:59' })).status).toBe(422); // stored start 08:00
    });

    it('refuses a marketing window that does not start before it ends, checked against the stored half (024 rule 21)', async () => {
      const res = await put(owner, { marketing_window_start: '21:00', marketing_window_end: '09:00' });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe(msg('communication.marketing_window_order'));
      expect(fieldError(res, 'marketing_window_end')).toBe(msg('communication.marketing_window_order'));
      expect((await put(owner, { marketing_window_start: '21:00' })).status).toBe(422); // stored end 21:00
      expect((await put(owner, { marketing_window_end: '09:00' })).status).toBe(422); // stored start 09:00
      // Nothing was saved.
      expect(await prisma.organization.findUnique({ where: { id: ctx.organizationId }, select: { marketing_window_start: true, marketing_window_end: true } })).toEqual({
        marketing_window_start: '09:00', marketing_window_end: '21:00',
      });
    });

    it.each([[[]], [['whatsapp', 'whatsapp']], [['fax']], [['whatsapp', 'sms', 'email', 'sms']], ['whatsapp']])(
      'refuses a channel list that is not 1-3 distinct channels (%j)',
      async (channels) => {
        const res = await put(owner, { automations: [{ trigger: 'appointment_confirmation', channels }] });
        expect(res.status).toBe(422);
        expect(fieldError(res, 'automations[0].channels')).toBe(msg('communication.channels_invalid'));
      }
    );

    it('keeps the reminder, confirmation and follow-up timing fixed', async () => {
      for (const [trigger, offset] of [['appointment_reminder_24h', 60], ['appointment_reminder_2h', 30], ['appointment_confirmation', 10], ['follow_up_due', 1440]] as const) {
        const res = await put(owner, { automations: [{ trigger, offset_minutes: offset }] });
        expect(res.status).toBe(422);
        expect(fieldError(res, 'automations[0].offset_minutes')).toBe(msg('communication.offset_fixed'));
      }
      // Sending the fixed value back is no change.
      expect((await put(owner, { automations: [{ trigger: 'appointment_reminder_24h', offset_minutes: 1440 }] })).status).toBe(200);
    });

    it('limits the invoice-issued delay to 0-1 440 minutes and the overdue delay to 1-90 whole days', async () => {
      const offset = (trigger: string, offset_minutes: unknown) => put(owner, { automations: [{ trigger, offset_minutes }] });
      for (const bad of [-1, 1441, 12.5, 'soon']) expect((await offset('invoice_issued', bad)).status).toBe(422);
      expect(fieldError(await offset('invoice_issued', 1441), 'automations[0].offset_minutes')).toBe(msg('communication.offset_minutes_range'));
      for (const good of [0, 30, 1440]) expect((await offset('invoice_issued', good)).status).toBe(200);
      for (const bad of [0, 1000, 1441, 91 * 1440]) expect((await offset('invoice_overdue', bad)).status).toBe(422);
      expect(fieldError(await offset('invoice_overdue', 1000), 'automations[0].offset_minutes')).toBe(msg('communication.offset_days_range'));
      for (const good of [1440, 3 * 1440, 90 * 1440]) expect((await offset('invoice_overdue', good)).status).toBe(200);
    });

    it('refuses an unknown trigger, a trigger listed twice and a non-boolean switch', async () => {
      expect(fieldError(await put(owner, { automations: [{ trigger: 'birthday' }] }), 'automations[0].trigger')).toBeTruthy();
      const twice = await put(owner, { automations: [{ trigger: 'invoice_issued' }, { trigger: 'invoice_issued', is_enabled: true }] });
      expect(twice.status).toBe(422);
      expect(fieldError(twice, 'automations')).toBe(msg('communication.duplicate_trigger'));
      expect((await put(owner, { automations: [{ trigger: 'invoice_issued', is_enabled: 'yes' }] })).status).toBe(422);
      expect((await put(owner, { automations: 'all' })).status).toBe(422);
    });
  });

  describe('saving', () => {
    it('saves the window and named triggers only; switching on sets enabled_at, switching off keeps it', async () => {
      const before = await get(owner);
      const res = await put(owner, {
        window_start: '09:00',
        window_end: '20:30',
        automations: [{ trigger: 'appointment_reminder_2h', is_enabled: true, channels: ['sms', 'whatsapp'] }, { trigger: 'invoice_issued', offset_minutes: 90 }],
      });
      expect(res.status).toBe(200);
      expect(res.body.message).toBe(msg('messages.communication_settings_saved'));
      expect(res.body.data).toMatchObject({ window_start: '09:00', window_end: '20:30' });
      const twoHour = automation(res, 'appointment_reminder_2h');
      expect(twoHour).toMatchObject({ is_enabled: true, channels: ['sms', 'whatsapp'], offset_minutes: 120 });
      expect(twoHour.enabled_at).not.toBeNull();
      expect(automation(res, 'invoice_issued')).toMatchObject({ is_enabled: false, offset_minutes: 90, enabled_at: null });
      // Untouched triggers keep what they had.
      expect(automation(res, 'appointment_confirmation')).toEqual(automation(before, 'appointment_confirmation'));

      const off = await put(owner, { automations: [{ trigger: 'appointment_reminder_2h', is_enabled: false }] });
      expect(automation(off, 'appointment_reminder_2h')).toMatchObject({ is_enabled: false, enabled_at: twoHour.enabled_at });

      await new Promise((r) => setTimeout(r, 20));
      const on = await put(owner, { automations: [{ trigger: 'appointment_reminder_2h', is_enabled: true }] });
      const again = automation(on, 'appointment_reminder_2h');
      expect(new Date(again.enabled_at as string).getTime()).toBeGreaterThan(new Date(twoHour.enabled_at as string).getTime());
      // Staying on does not move it.
      const still = await put(owner, { automations: [{ trigger: 'appointment_reminder_2h', is_enabled: true }] });
      expect(automation(still, 'appointment_reminder_2h').enabled_at).toBe(again.enabled_at);

      const row = await prisma.organization.findUnique({ where: { id: ctx.organizationId }, select: { message_window_start: true, message_window_end: true } });
      expect(row).toEqual({ message_window_start: '09:00', message_window_end: '20:30' });
    });

    it('saves the marketing window on its own and records it in the diff (024 rule 21 — Ramadan hours)', async () => {
      const res = await put(owner, { marketing_window_start: '13:00', marketing_window_end: '23:30' });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ marketing_window_start: '13:00', marketing_window_end: '23:30' });
      expect(await prisma.organization.findUnique({ where: { id: ctx.organizationId }, select: { marketing_window_start: true, marketing_window_end: true } })).toEqual({
        marketing_window_start: '13:00', marketing_window_end: '23:30',
      });
      const row = await waitForAudit({
        action: 'update', entity_type: 'communication_settings', entity_id: ctx.organizationId, changes: { path: ['marketing_window_start', 'after'], equals: '13:00' },
      });
      expect(row.user_id).toBe(ctx.userId);
      expect(row.changes).toEqual({
        marketing_window_start: { before: '09:00', after: '13:00' },
        marketing_window_end: { before: '21:00', after: '23:30' },
      });
      // Back to the default for the tests that follow; the send window was not touched.
      const back = await put(owner, { marketing_window_start: '09:00', marketing_window_end: '21:00' });
      expect(back.body.data).toMatchObject({ marketing_window_start: '09:00', marketing_window_end: '21:00', window_start: '09:00', window_end: '20:30' });
    });

    it('creates the row of a trigger that had none (missing = off)', async () => {
      const other = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', name: 'No rows', email: 'norows@test.clinic', phone: '+966500000066' } });
      const branch = await prisma.branch.create({ data: { organization_id: other.id, name: 'B', code: 'NR' } });
      const ownerRole = await prisma.role.create({ data: { organization_id: other.id, name: 'Owner', slug: 'owner', is_system: true } });
      const perm = await prisma.permission.findUniqueOrThrow({ where: { resource_action: { resource: 'message_templates', action: 'write' } } });
      await prisma.rolePermission.create({ data: { role_id: ownerRole.id, permission_id: perm.id, scope: 'all' } });
      const user = await createUserWithRoles(app, { ...ctx, organizationId: other.id, branchId: branch.id, roles: { ...ctx.roles, owner: ownerRole.id } }, ['owner']);
      expect(await prisma.messageAutomation.count({ where: { organization_id: other.id } })).toBe(0);
      const res = await put(user.token, { automations: [{ trigger: 'follow_up_due', is_enabled: true }] });
      expect(res.status).toBe(200);
      expect(await prisma.messageAutomation.findMany({ where: { organization_id: other.id }, select: { trigger: true, is_enabled: true, channels: true } })).toEqual([
        { trigger: 'follow_up_due', is_enabled: true, channels: ['whatsapp', 'sms'] },
      ]);
    });

    it('records the change as a communication_settings update with a diff (the request with no change records nothing new)', async () => {
      const overdue = automation(await get(admin), 'invoice_overdue');
      const res = await put(admin, { window_end: '21:00', automations: [{ trigger: 'invoice_overdue', offset_minutes: 10 * 1440 }] });
      expect(res.status).toBe(200);
      const row = await waitForAudit({ action: 'update', entity_type: 'communication_settings', entity_id: ctx.organizationId, user_id: adminId });
      const changes = row.changes as Record<string, { before: unknown; after: unknown }>;
      expect(changes.window_end).toEqual({ before: '20:30', after: '21:00' });
      expect(changes.invoice_overdue).toEqual({
        before: { is_enabled: overdue.is_enabled, channels: overdue.channels, offset_minutes: overdue.offset_minutes },
        after: { is_enabled: overdue.is_enabled, channels: overdue.channels, offset_minutes: 10 * 1440 },
      });
      expect(changes.window_start).toBeUndefined();
      expect(Object.keys(changes).sort()).toEqual(['invoice_overdue', 'window_end']);
      await new Promise((r) => setTimeout(r, 300));
      const count = await prisma.auditLog.count({ where: { entity_type: 'communication_settings' } });
      expect((await put(admin, { window_end: '21:00' })).status).toBe(200);
      await new Promise((r) => setTimeout(r, 400));
      expect(await prisma.auditLog.count({ where: { entity_type: 'communication_settings' } })).toBe(count);
    });
  });

  it('is for Owner and Admin only (§20 Message Templates Write)', async () => {
    expect((await get(admin)).status).toBe(200);
    for (const slug of ['doctor', 'assistant', 'receptionist', 'accountant'] as const) {
      const { token } = await createUserWithRoles(app, ctx, [slug]);
      expect((await get(token)).status).toBe(403);
      expect((await put(token, { window_start: '08:00' })).status).toBe(403);
    }
  });
});
