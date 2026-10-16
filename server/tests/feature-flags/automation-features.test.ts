import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, bearer, loginAs, type SeededContext } from '../setup/auth';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { runTick } from '../../src/modules/communication/communication.triggers';
import { TRIGGERS, TRIGGER_FEATURE } from '../../src/modules/communication/communication.constants';
import * as entitlementService from '../../src/modules/entitlement/entitlement.service';
import { FEATURE_KEYS } from '../../src/config/modules';
import { fromMinutes, parseDate, toMinutes } from '../../src/shared/time';
import { resetChannels } from '../../src/shared/channels';

/**
 * 028 T057 (§25 P33, FR-024): the two automation sub-features. `core.communication.automations.basic` covers the confirmation
 * and the reminders, `.all` the invoice, overdue and follow-up messages (and the daily failed summary). A trigger whose
 * feature is off creates nothing and its settings cannot be changed; the other trigger group keeps working.
 */
const BASIC = 'core.communication.automations.basic';
const ALL = 'core.communication.automations.all';
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`);
const SEED_AT = at('2030-01-01', '00:00');
const ADMIN_ID = '00000000-0000-4000-8000-000000000001';

let ctx: SeededContext;
let owner: string;
let n = 0;
let planCode = 0;

const usePlanWithout = async (...missing: string[]) => {
  planCode += 1;
  const plan = await prisma.plan.create({
    data: { code: `auto_${planCode}`, name: 'Plan', name_ar: 'خطة', module_keys: FEATURE_KEYS.filter((k) => !missing.includes(k)) },
  });
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { plan_id: plan.id } });
  await entitlementService.bust(ctx.organizationId);
};

const newPatient = async () => {
  n += 1;
  return (
    await prisma.patient.create({
      data: {
        branch_id: ctx.branchId, patient_number: `P-AF-${n}`, first_name: 'Lina', last_name: 'Hassan', phone: `05${String(20_000_000 + n)}`,
        preferred_language: 'en', gender: 'female', date_of_birth: new Date('1990-05-01'),
      },
    })
  ).id;
};

const book = async (patient_id: string, day: string, start: string, bookedAt: Date) => {
  n += 1;
  await prisma.appointment.create({
    data: {
      branch_id: ctx.branchId, patient_id, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: `APT-AF-${n}`,
      date: parseDate(day), start_time: start, end_time: fromMinutes(toMinutes(start) + 30), duration: 30, status: 'scheduled', created_at: bookedAt,
    },
  });
};

const messagesOf = (patient_id: string) => prisma.message.findMany({ where: { patient_id, trigger: 'appointment_confirmation' } });

const put = (body: Record<string, unknown>) => request(app).put('/api/v1/communication-settings').set(bearer(owner)).send(body);

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  owner = await loginAs(app);
  await seedOrganization(ctx.organizationId, SEED_AT);
});
beforeEach(() => {
  resetChannels();
});
afterAll(disconnectDb);

describe('the trigger groups', () => {
  it('maps every trigger to exactly one of the two features', () => {
    expect(Object.keys(TRIGGER_FEATURE).sort()).toEqual([...TRIGGERS].sort());
    expect(TRIGGER_FEATURE.appointment_confirmation).toBe(BASIC);
    expect(TRIGGER_FEATURE.appointment_reminder_24h).toBe(BASIC);
    expect(TRIGGER_FEATURE.appointment_reminder_2h).toBe(BASIC);
    expect(TRIGGER_FEATURE.invoice_issued).toBe(ALL);
    expect(TRIGGER_FEATURE.invoice_overdue).toBe(ALL);
    expect(TRIGGER_FEATURE.follow_up_due).toBe(ALL);
  });
});

describe('the tick', () => {
  it('creates nothing for a trigger whose feature is off, and does once the feature is on', async () => {
    await usePlanWithout(BASIC);
    const patient = await newPatient();
    await book(patient, '2030-04-03', '10:00', at('2030-04-01', '09:00'));
    await runTick(at('2030-04-01', '09:01'));
    expect(await messagesOf(patient)).toHaveLength(0);

    await prisma.tenantFeatureOverride.create({
      data: { organization_id: ctx.organizationId, key: BASIC, enabled: true, reason: 'pilot', ends_at: new Date(Date.now() + 86_400_000), set_by: ADMIN_ID },
    });
    await entitlementService.bust(ctx.organizationId);
    await runTick(at('2030-04-01', '09:02'));
    expect(await messagesOf(patient)).toHaveLength(1);
  });

  it('a global off of the feature stops the confirmations for every clinic', async () => {
    await usePlanWithout();
    await prisma.tenantFeatureOverride.deleteMany({});
    await prisma.featureFlag.upsert({ where: { key: BASIC }, create: { key: BASIC, default_enabled: false }, update: { default_enabled: false } });
    await entitlementService.bustAll();
    const patient = await newPatient();
    await book(patient, '2030-05-03', '10:00', at('2030-05-01', '09:00'));
    await runTick(at('2030-05-01', '09:01'));
    expect(await messagesOf(patient)).toHaveLength(0);
    await prisma.featureFlag.update({ where: { key: BASIC }, data: { default_enabled: true } });
    await entitlementService.bustAll();
    await runTick(at('2030-05-01', '09:02'));
    expect(await messagesOf(patient)).toHaveLength(1);
  });
});

describe('the settings routes', () => {
  const change = (trigger: string, patch: Record<string, unknown>) => put({ automations: [{ trigger, ...patch }] });

  it('refuse a change to a trigger whose feature is off (403 feature_not_entitled) and accept the other group', async () => {
    await prisma.tenantFeatureOverride.deleteMany({});
    await prisma.featureFlag.updateMany({ data: { default_enabled: true } });
    await usePlanWithout(ALL);
    const refused = await change('invoice_issued', { is_enabled: true });
    expect(refused.status).toBe(403);
    expect(refused.body.message).toBeTruthy();
    expect((await change('appointment_reminder_2h', { is_enabled: true })).status).toBe(200);
  });

  it('let a page save that repeats an unchanged trigger of the missing group', async () => {
    await usePlanWithout(ALL);
    const current = await request(app).get('/api/v1/communication-settings').set(bearer(owner));
    const unchanged = (current.body.data.automations as Array<{ trigger: string; is_enabled: boolean; channels: string[]; offset_minutes: number }>).map(
      ({ trigger, is_enabled, channels, offset_minutes }) => ({ trigger, is_enabled, channels, offset_minutes })
    );
    expect((await put({ automations: unchanged })).status).toBe(200);
  });

  it('accept every trigger when both features are on', async () => {
    await usePlanWithout();
    expect((await change('invoice_issued', { is_enabled: true })).status).toBe(200);
  });
});
