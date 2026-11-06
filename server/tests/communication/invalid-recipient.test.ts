import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { asOrg, seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { runTick } from '../../src/modules/communication/communication.triggers';
import { TRIGGERS, TRIGGER_DEFAULTS } from '../../src/modules/communication/communication.constants';
import { closeMessages, messagesQueue, processMessage } from '../../src/modules/message/message.queue';
import * as messageService from '../../src/modules/message/message.service';
import * as limitService from '../../src/modules/limit/limit.service';
import { resetChannels } from '../../src/shared/channels';
import { fromMinutes, parseDate, toMinutes } from '../../src/shared/time';

/**
 * Audit T2-5 (MVP §21 Comm-2): an invalid phone number must mark the message FAILED and log the error - it was stored as *skipped* (no_recipient), so the
 * daily failed summary and every report that counts failures missed it. A number or address that is on file but unusable is now a `failed` automatic
 * message (`message.fail.invalid_recipient`); none on file stays `skipped` (`no_recipient`). Nothing left the clinic and nothing transient can fix it, so it
 * is not retried and does not use the monthly allowance; it shows in the daily failed summary; a resend works once the number is corrected.
 */
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`);
const SEED_AT = at('2030-01-01', '00:00');

describe('an unusable number or address on an automatic message (audit T2-5)', () => {
  let ctx: SeededContext;
  let n = 0;

  const patient = async (over: Record<string, unknown> = {}) => {
    n += 1;
    return (
      await prisma.patient.create({
        data: {
          branch_id: ctx.branchId, patient_number: `P-IR-${n}`, first_name: 'Lina', last_name: 'Hassan', phone: `05${String(20_000_000 + n)}`,
          preferred_language: 'en', gender: 'female', date_of_birth: new Date('1990-05-01'), ...over,
        },
      })
    ).id;
  };
  const book = async (patient_id: string, day: string, start: string, bookedAt: Date) => {
    n += 1;
    return (
      await prisma.appointment.create({
        data: {
          branch_id: ctx.branchId, patient_id, provider_id: ctx.userId, created_by: ctx.userId, appointment_number: `APT-IR-${n}`,
          date: parseDate(day), start_time: start, end_time: fromMinutes(toMinutes(start) + 30), duration: 30, status: 'scheduled', created_at: bookedAt,
        },
      })
    ).id;
  };
  const messagesOf = (patient_id: string) => prisma.message.findMany({ where: { patient_id }, orderBy: { created_at: 'asc' } });

  let invalid: string;
  let missing: string;
  let valid: string;
  let token: string;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    await seedOrganization(ctx.organizationId, SEED_AT);
    token = await loginAs(app);
    resetChannels();
    for (const trigger of TRIGGERS) {
      const d = TRIGGER_DEFAULTS[trigger];
      await prisma.messageAutomation.update({
        where: { organization_id_trigger: { organization_id: ctx.organizationId, trigger } },
        data: { is_enabled: d.is_enabled, channels: [...d.channels], enabled_at: d.is_enabled ? SEED_AT : null },
      });
    }
    invalid = await patient({ phone: '12345' });
    missing = await patient({ phone: '' });
    valid = await patient();
    for (const id of [invalid, missing, valid]) await book(id, '2030-04-03', '10:00', at('2030-04-01', '09:00'));
  });
  afterAll(async () => {
    await closeMessages();
    await disconnectDb();
  });

  it('stores an unusable number as failed and a missing one as skipped; the valid patient is queued', async () => {
    const result = await runTick(at('2030-04-01', '09:01'));
    expect(result).toMatchObject({ queued: 1, skipped: 1, failed: 1 });
    const [bad] = await messagesOf(invalid);
    expect(bad).toMatchObject({
      status: 'failed', error_message: 'message.fail.invalid_recipient', recipient: '', body: '', attempts: 0, trigger: 'appointment_confirmation',
    });
    expect(bad.failed_at).not.toBeNull();
    const [none] = await messagesOf(missing);
    expect(none).toMatchObject({ status: 'skipped', error_message: 'message.skip.no_recipient' });
    expect((await messagesOf(valid))[0].status).toBe('queued');
    // a later tick does not make a second row (the dedup key holds)
    await runTick(at('2030-04-01', '09:05'));
    expect(await messagesOf(invalid)).toHaveLength(1);
  });

  it('is never retried by the send worker, and never queued', async () => {
    const [bad] = await messagesOf(invalid);
    expect(await processMessage(bad.id, at('2030-04-01', '09:10'))).toBe('noop');
    expect(await messagesQueue().getJob(bad.id)).toBeUndefined();
    expect((await prisma.message.findUniqueOrThrow({ where: { id: bad.id } })).attempts).toBe(0);
  });

  it('does not use the monthly allowance (only the message that was really queued counts)', async () => {
    // a message row's created_at is the real clock (only the tick's `now` is the pretend one), so the month asked about is the real month
    const used = await limitService.usage(ctx.organizationId, new Date());
    expect(used.messages_per_month).toBe(1);
  });

  it('appears in the daily failed summary', async () => {
    const day = 24 * 60 * 60 * 1000;
    // created_at is the real clock; the summary reads under the clinic's context (row-level security), as the daily job does
    const failed = await asOrg(ctx.organizationId, () => messageService.failedAutomaticByBranch(ctx.organizationId, new Date(Date.now() - day), new Date(Date.now() + day)));
    expect(failed.get(ctx.branchId)).toBe(1);
  });

  it('can be resent once the number is corrected, and is refused while it is still wrong', async () => {
    const [bad] = await messagesOf(invalid);
    const refused = await request(app).post(`/api/v1/messages/${bad.id}/resend`).set(bearer(token)).send();
    expect(refused.status).toBe(422);
    await prisma.patient.update({ where: { id: invalid }, data: { phone: '0512345678' } });
    const resent = await request(app).post(`/api/v1/messages/${bad.id}/resend`).set(bearer(token)).send();
    expect(resent.status).toBeLessThan(300);
    const rows = await messagesOf(invalid);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id !== bad.id)).toMatchObject({ status: 'queued', resend_of_id: bad.id });
  });
});
