import request from 'supertest';
import type { OrganizationStatus } from '@prisma/client';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { runTick } from '../../src/modules/communication/communication.triggers';
import { runCampaignTick } from '../../src/modules/campaign/campaign.runner';
import { processMessage } from '../../src/modules/message/message.queue';
import { markOverdueForJob } from '../../src/modules/billing/billing.service';
import { fromMinutes, parseDate, toMinutes } from '../../src/shared/time';
import { resetChannels, sentMessages } from '../../src/shared/channels';
import { bustStatus } from '../../src/shared/tenant-status';

/**
 * 027 T063 (FR-007, SC-002, MVP v1.22 §25 P11 and P13): jobs skip a clinic whose status forbids them — the automatic
 * messages, the campaign runner and the overdue sweep never touch a suspended or cancelled clinic; messages already
 * queued are marked skipped (never sent); a suspended clinic's campaign resumes on reactivation. Incoming receipts and
 * opt-outs are not jobs and keep working (tests/webhooks).
 */
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`);
const SEED_AT = at('2030-01-01', '00:00');
const NOW = at('2030-05-14', '10:00');
const RUNNING: OrganizationStatus[] = ['trialing', 'active', 'past_due'];
const STOPPED: OrganizationStatus[] = ['suspended', 'cancelled'];

let ctx: SeededContext;
let patientId: string;

const setStatus = async (status: OrganizationStatus) => {
  await prisma.organization.update({ where: { id: ctx.organizationId }, data: { status } });
  await bustStatus(ctx.organizationId); // the worker reads the cached status (at most a minute old in production)
};

const seedAppointmentDue = () =>
  prisma.appointment.create({
    data: {
      branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: `APT-${Math.random().toString(36).slice(2, 8)}`,
      date: parseDate('2030-05-15'), start_time: '10:00', end_time: fromMinutes(toMinutes('10:00') + 30), duration: 30, status: 'scheduled', created_at: at('2030-05-10', '12:00'),
    },
  });

const seedCampaign = async (status: 'sending' | 'scheduled' = 'sending') => {
  const filters = { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'bulk' }] };
  const segment = await prisma.savedSegment.create({ data: { organization_id: ctx.organizationId, name: `S-${Math.random()}`, filters, created_by: ctx.userId } });
  const part = (body: string) => ({ template_id: null, template_name: null, subject: null, body, variables: [], whatsapp_template_name: null, custom_message: null });
  const campaign = await prisma.campaign.create({
    data: {
      organization_id: ctx.organizationId, segment_id: segment.id, name: 'Offer', filters, channel: 'sms', content: { ar: part('عرض'), en: part('Offer') }, status,
      scheduled_at: at('2030-05-14', '09:00'), started_at: status === 'sending' ? at('2030-05-14', '09:00') : null, matched_count: 1, eligible_count: 1, created_by: ctx.userId,
    },
  });
  await prisma.marketingConsent.upsert({ where: { patient_id: patientId }, update: { marketing_opt_in: true }, create: { patient_id: patientId, marketing_opt_in: true } });
  await prisma.campaignRecipient.create({ data: { campaign_id: campaign.id, patient_id: patientId, status: 'pending' } });
  return campaign;
};

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  await seedOrganization(ctx.organizationId, SEED_AT);
  patientId = (
    await prisma.patient.create({
      data: { branch_id: ctx.branchId, patient_number: 'P-JOB-1', first_name: 'Omar', last_name: 'Saleh', phone: '0501234567', gender: 'male', date_of_birth: new Date('1985-02-01'), tags: ['bulk'] },
    })
  ).id;
  await prisma.marketingConsent.create({ data: { patient_id: patientId, sms_opt_in: true, whatsapp_opt_in: true, email_opt_in: true } });
});
beforeEach(async () => {
  resetChannels();
  await prisma.message.deleteMany({});
  await prisma.campaignRecipient.deleteMany({});
  await prisma.campaign.deleteMany({});
  await prisma.appointment.deleteMany({});
  await setStatus('active');
});
afterAll(disconnectDb);

describe.each([...RUNNING, ...STOPPED])('status %s', (status) => {
  const runs = RUNNING.includes(status);

  it('the automatic-message tick creates reminders only for a clinic whose jobs run', async () => {
    await setStatus(status);
    await seedAppointmentDue();
    const tick = await runTick(NOW);
    expect(tick.queued).toBe(runs ? 1 : 0);
    expect(await prisma.message.count({ where: { trigger: 'appointment_reminder_24h' } })).toBe(runs ? 1 : 0);
  });

  it('the campaign runner releases a sending campaign only for a clinic whose jobs run', async () => {
    await setStatus(status);
    const campaign = await seedCampaign();
    const result = await runCampaignTick(NOW, { rate: 50 });
    expect(result.released).toBe(runs ? 1 : 0);
    expect(await prisma.message.count({ where: { campaign_id: campaign.id } })).toBe(runs ? 1 : 0);
  });

  it('the overdue sweep leaves a stopped clinic\'s invoices alone', async () => {
    const token = await loginAs(app);
    const draft = await request(app).post('/api/v1/invoices').set(bearer(token)).send({ patient_id: patientId, items: [{ description: 'Filling', unit_price: 100 }] });
    expect(draft.status).toBe(201);
    expect((await request(app).post(`/api/v1/invoices/${draft.body.data.id}/issue`).set(bearer(token))).status).toBe(200);
    await prisma.invoice.update({ where: { id: draft.body.data.id }, data: { due_date: parseDate('2020-01-01') } });
    await setStatus(status);
    await markOverdueForJob();
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: draft.body.data.id } })).status).toBe(runs ? 'overdue' : 'issued');
    await prisma.invoice.deleteMany({});
  });
});

describe('queued messages and campaigns', () => {
  const queued = (overrides: Record<string, unknown> = {}) =>
    prisma.message.create({
      data: { branch_id: ctx.branchId, patient_id: patientId, template_type: 'general', channel: 'sms', recipient: '+966501234567', body: 'Hi', status: 'queued', created_at: NOW, ...overrides },
    });

  it('the worker marks a queued message of a suspended clinic as skipped and sends nothing', async () => {
    const message = await queued();
    await setStatus('suspended');
    expect(await processMessage(message.id, NOW)).toBe('skipped');
    const row = await prisma.message.findUniqueOrThrow({ where: { id: message.id } });
    expect(row).toMatchObject({ status: 'skipped', error_message: 'message.skip.organization_suspended' });
    expect(sentMessages).toHaveLength(0);
  });

  it('does the same for a cancelled clinic, and sends again once the clinic is active', async () => {
    const first = await queued();
    await setStatus('cancelled');
    expect(await processMessage(first.id, NOW)).toBe('skipped');
    await setStatus('active');
    const second = await queued();
    expect(await processMessage(second.id, NOW)).toBe('sent');
    expect(sentMessages.map((m) => m.id)).toEqual([second.id]);
  });

  it('a suspended clinic\'s campaign is paused and resumes after reactivation', async () => {
    const campaign = await seedCampaign();
    await setStatus('suspended');
    expect((await runCampaignTick(NOW, { rate: 50 })).released).toBe(0);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status).toBe('sending');
    await setStatus('active');
    expect((await runCampaignTick(NOW, { rate: 50 })).released).toBe(1);
  });
});
