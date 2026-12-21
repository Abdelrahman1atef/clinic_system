// #387: the monthly plan-limit notices are claimed with `SET NX` in Redis. A clinic's own machine has no Redis, the claim
// throws, the catch answers "already claimed", and the notice is never sent - while the limit itself keeps applying from the
// database, so the person who finds out is whoever's message was refused, not the Owner.
//
// This file is the installation the clinic actually runs: `SESSION_STORE=postgres` (the durable store the local profile sets) and
// `CACHE_STORE=none`, which is the switch that makes `config/redis.ts` refuse every command rather than reach for a server that
// is not there. Both are set before anything imports `config/env`, because env is parsed once at import, and the test asserts
// that the module really is refusing instead of taking the comment's word for it - a refusal the test writes itself would prove
// the test's own stub.
//
// Both directions are asserted, because a once-per-forever bug reads exactly like a working one in a single-month test: one
// notice per month per tag, again in a new month, and again after a re-arm.
process.env.SESSION_STORE = 'postgres';
process.env.CACHE_STORE = 'none';

import { env } from '../../src/config/env';
import { redisConfigured } from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { outbox, resetOutbox } from '../../src/shared/mailer';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import * as limitService from '../../src/modules/limit/limit.service';
import { useLimits } from './helpers';

/** October 2026 in Riyadh: a fixed month, so "next month" is a second call rather than a clock. */
const OCTOBER = new Date('2026-10-08T07:00:00.000Z');
const NOVEMBER = new Date('2026-11-08T07:00:00.000Z');

describe('the monthly limit notices on a machine with no Redis (#387)', () => {
  let ctx: SeededContext;
  let patientId: string;

  const notices = (level: string) =>
    prisma.notification.count({ where: { organization_id: ctx.organizationId, body_key: `notification.limit_${level}.body` } });
  const mails = () => outbox.filter((mail) => /reminders stopped/i.test(mail.subject));

  /** `count` messages already sent inside the month of `at`, so the allowance is used up. */
  const useUp = async (at: Date, count: number) => {
    await prisma.message.deleteMany({ where: { branch_id: ctx.branchId } });
    for (let i = 0; i < count; i += 1) {
      await prisma.message.create({
        data: {
          branch_id: ctx.branchId,
          patient_id: patientId,
          template_type: 'general',
          channel: 'sms',
          recipient: '+966501234567',
          body: 'Hi',
          status: 'sent',
          created_at: at,
        },
      });
    }
  };

  beforeAll(async () => {
    // The installation this file is about, asserted rather than assumed: a case that ran on the hosted store, or on a
    // machine that does have a Redis, would prove nothing about the machine the bug was found on.
    expect(env.SESSION_STORE).toBe('postgres');
    expect(env.CACHE_STORE).toBe('none');
    expect(redisConfigured()).toBe(false);
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, OCTOBER);
    await prisma.organization.update({ where: { id: ctx.organizationId }, data: { locale: 'en' } });
    patientId = (
      await prisma.patient.create({
        data: {
          branch_id: ctx.branchId,
          patient_number: 'P-OFFLINE-1',
          first_name: 'Omar',
          last_name: 'Saleh',
          phone: '0501234567',
          preferred_language: 'en',
          gender: 'male',
          date_of_birth: new Date('1985-02-01'),
        },
      })
    ).id;
  });

  beforeEach(async () => {
    resetOutbox();
    await prisma.notification.deleteMany({ where: { organization_id: ctx.organizationId } });
  });

  afterAll(disconnectDb);

  it('tells the clinic once a month, again in a new month, and again after a re-arm', async () => {
    await useLimits(ctx.organizationId, { messages_per_month: 4 });
    await useUp(OCTOBER, 5);

    await limitService.noteStopped(ctx.organizationId, OCTOBER);
    expect(await notices('stopped')).toBe(1);
    expect(mails()).toHaveLength(1);

    // A second look in the same month must not send a second e-mail.
    await limitService.noteStopped(ctx.organizationId, OCTOBER);
    expect(await notices('stopped')).toBe(1);
    expect(mails()).toHaveLength(1);

    // A new month is a new claim - a once-per-forever claim would hold this at 1 and look identical from inside October.
    await useUp(NOVEMBER, 5);
    await limitService.noteStopped(ctx.organizationId, NOVEMBER);
    expect(await notices('stopped')).toBe(2);

    // And a re-arm (a plan or override change) gives the same month a fresh start.
    await limitService.rearmNotices(ctx.organizationId, OCTOBER);
    await useUp(OCTOBER, 5);
    await limitService.noteStopped(ctx.organizationId, OCTOBER);
    expect(await notices('stopped')).toBe(3);
  });
});
