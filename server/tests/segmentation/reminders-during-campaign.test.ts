import { env } from '../../src/config/env';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { fromMinutes, parseDate, toMinutes } from '../../src/shared/time';
import { resetChannels, sentMessages } from '../../src/shared/channels';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { runTick } from '../../src/modules/communication/communication.triggers';
import { messagesQueue, processMessage } from '../../src/modules/message/message.queue';
import { runCampaignTick } from '../../src/modules/campaign/campaign.runner';

/**
 * 024 T042 (MVP v1.19 §14 rule 16, App. B `CAMPAIGN_RATE_PER_MINUTE`; SC-006 — 023 SC-003 keeps holding): with a
 * 5 000-recipient campaign `sending`, one minute's campaign tick releases at most `rate` messages, and the 023 tick of the
 * same minute still creates the 24-hour reminder that is due — for a patient who is also getting the campaign's message
 * that minute (the reminder's key `r24:` and the marketing key `mkt:` never meet). The send queue (one queue, one limiter
 * — 20 a second) then holds at most `rate` campaign jobs, so at most `rate` can stand ahead of the reminder: it is sent
 * within seconds, well inside 5 minutes of its due time.
 *
 * Seeded straight through Prisma for speed (createMany): the patients, their marketing consent, the campaign as its start
 * left it (`sending`, every patient a pending recipient) and one appointment for tomorrow.
 */

const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`);
const SEED_AT = at('2030-01-01', '00:00');
/** 10:00 in Riyadh: inside the send window (08:00–21:00) and the marketing window (09:00–21:00). */
const NOW = at('2030-05-14', '10:00');
const NEXT_MINUTE = at('2030-05-14', '10:01');
const RECIPIENTS = 5_000;
const BATCH = 1_000;

const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

describe('appointment reminders while a large campaign is sending (SC-006)', () => {
  let ctx: SeededContext;
  let campaignId: string;
  /** The first recipient by patient number — released in the first minute — and the patient with tomorrow's appointment. */
  let patientId: string;
  let appointmentId: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, SEED_AT);

    const patients = Array.from({ length: RECIPIENTS }, (_, i) => ({
      branch_id: ctx.branchId,
      patient_number: `MKT-${String(i + 1).padStart(5, '0')}`,
      first_name: `Patient${i + 1}`,
      last_name: 'Bulk',
      phone: `+9665${10_000_000 + i}`,
      preferred_language: i % 2 === 0 ? 'ar' : 'en',
      gender: 'female' as const,
      date_of_birth: parseDate('1985-03-03'),
      tags: ['bulk'],
    }));
    for (const batch of chunks(patients, BATCH)) await prisma.patient.createMany({ data: batch });
    const ids = (await prisma.patient.findMany({ where: { branch_id: ctx.branchId }, select: { id: true }, orderBy: { patient_number: 'asc' } })).map((p) => p.id);
    expect(ids).toHaveLength(RECIPIENTS);
    patientId = ids[0];
    for (const batch of chunks(ids, BATCH)) await prisma.marketingConsent.createMany({ data: batch.map((patient_id) => ({ patient_id, marketing_opt_in: true })) });

    const filters = { logic: 'AND', conditions: [{ field: 'tags', operator: 'contains', value: 'bulk' }] };
    const segment = await prisma.savedSegment.create({ data: { organization_id: ctx.organizationId, name: 'Everyone', filters, created_by: ctx.userId } });
    const part = (body: string) => ({ template_id: null, template_name: null, subject: null, body, variables: ['patient_first_name'], whatsapp_template_name: null, custom_message: null });
    const started = at('2030-05-14', '09:00');
    campaignId = (
      await prisma.campaign.create({
        data: {
          organization_id: ctx.organizationId, segment_id: segment.id, name: 'Spring offer', filters, channel: 'sms',
          content: { ar: part('عرض {{patient_first_name}}'), en: part('Offer {{patient_first_name}}') },
          status: 'sending', scheduled_at: started, started_at: started, matched_count: RECIPIENTS, eligible_count: RECIPIENTS, created_by: ctx.userId,
        },
      })
    ).id;
    for (const batch of chunks(ids, BATCH)) {
      await prisma.campaignRecipient.createMany({ data: batch.map((patient_id) => ({ campaign_id: campaignId, patient_id, status: 'pending' as const })) });
    }

    // Tomorrow 10:00, booked days before: its 24-hour reminder is due at NOW exactly.
    appointmentId = (
      await prisma.appointment.create({
        data: {
          branch_id: ctx.branchId, patient_id: patientId, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: 'APT-SC6-1',
          date: parseDate('2030-05-15'), start_time: '10:00', end_time: fromMinutes(toMinutes('10:00') + 30), duration: 30, status: 'scheduled',
          created_at: at('2030-05-10', '12:00'),
        },
      })
    ).id;
  }, 120_000);
  beforeEach(() => resetChannels());
  afterAll(disconnectDb);

  it('releases at most `rate` a minute, and the same minute’s tick still creates the due 24-hour reminder, at most `rate` jobs behind', async () => {
    const rate = env.CAMPAIGN_RATE_PER_MINUTE;
    expect(rate).toBeLessThan(RECIPIENTS);

    const campaignTick = await runCampaignTick(NOW, { rate });
    expect(campaignTick).toMatchObject({ released: rate, excluded: 0, completed: 0 });
    expect(await prisma.message.count({ where: { campaign_id: campaignId } })).toBe(rate);
    expect(await prisma.campaignRecipient.count({ where: { campaign_id: campaignId, status: 'pending' } })).toBe(RECIPIENTS - rate);
    // The patient with the appointment got the campaign's message this minute.
    expect(await prisma.message.count({ where: { campaign_id: campaignId, patient_id: patientId } })).toBe(1);

    const tick = await runTick(NOW);
    expect(tick.queued).toBe(1);
    const reminder = await prisma.message.findFirstOrThrow({ where: { patient_id: patientId, trigger: 'appointment_reminder_24h' } });
    expect(reminder).toMatchObject({
      status: 'queued', template_type: 'appointment_reminder', dedup_key: `r24:${patientId}:2030-05-15:10:00`, related_entity_id: appointmentId, campaign_id: null,
    });

    // The send queue: the reminder's job, and no more than `rate` campaign jobs that could stand ahead of it.
    const campaignMessages = new Set((await prisma.message.findMany({ where: { campaign_id: campaignId }, select: { id: true } })).map((m) => m.id));
    const jobs = await messagesQueue().getJobs(['waiting', 'prioritized', 'delayed', 'active']);
    expect(jobs.some((job) => job.id === reminder.id)).toBe(true);
    expect(jobs.filter((job) => job.id && campaignMessages.has(job.id))).toHaveLength(rate);
    expect(jobs).toHaveLength(rate + 1);

    // The worker sends it at once (no rate limit of its own stands in the way).
    // E1 (MSG-03): a message's age is measured from its creation; the tick wrote it at the real clock, the test lives at NOW.
    await prisma.message.update({ where: { id: reminder.id }, data: { created_at: NOW } });
    expect(await processMessage(reminder.id, NOW)).toBe('sent');
    expect(sentMessages.map((m) => m.id)).toEqual([reminder.id]);
  }, 120_000);

  it('the next minute releases `rate` more and the reminder is not created again', async () => {
    const rate = env.CAMPAIGN_RATE_PER_MINUTE;
    expect(await runCampaignTick(NEXT_MINUTE, { rate })).toMatchObject({ released: rate, completed: 0 });
    expect(await prisma.campaignRecipient.count({ where: { campaign_id: campaignId, status: 'pending' } })).toBe(RECIPIENTS - 2 * rate);
    expect(await runTick(NEXT_MINUTE)).toMatchObject({ queued: 0 });
    expect(await prisma.message.count({ where: { patient_id: patientId, trigger: 'appointment_reminder_24h' } })).toBe(1);
    // One marketing message per patient per day: the second minute reached new patients only.
    expect(await prisma.message.count({ where: { campaign_id: campaignId } })).toBe(2 * rate);
    expect(await prisma.message.count({ where: { campaign_id: campaignId, patient_id: patientId } })).toBe(1);
  }, 120_000);
});
