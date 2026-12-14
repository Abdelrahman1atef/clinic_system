jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));

import { randomUUID } from 'node:crypto';
import * as messageRepository from '../../src/modules/message/message.repository';
import request from 'supertest';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { seedCycleContext, startVisit, type CycleContext } from '../cycle/fixtures';
import { seedOrganization } from '../../src/modules/communication/communication.service';
import { messagesQueue, processMessage } from '../../src/modules/message/message.queue';

describe('manual messages linked to a care episode', () => {
  let ctx: CycleContext;
  let visitId: string;

  beforeAll(async () => {
    await resetDb();
    await startAudit();
    ctx = await seedCycleContext(app);
    await seedOrganization(ctx.organizationId, new Date());
    const visit = await startVisit(app, ctx.doctor.token, { patient_id: ctx.patientId, chief_complaint: 'Message authority' });
    visitId = visit.id;
  }, 60_000);
  afterAll(disconnectDb);

  it('refuses unrelated send and resend before consuming limits and queues the assigned provider’s message', async () => {
    const original = await prisma.message.create({ data: {
      branch_id: ctx.branchId, patient_id: ctx.patientId, template_type: 'general', channel: 'sms', recipient: '+966500004001',
      body: 'Please contact the clinic', status: 'failed', related_entity_type: 'encounter', related_entity_id: visitId,
    } });
    const send = (token: string) => request(app).post('/api/v1/messages/send').set(bearer(token)).send({
      patient_id: ctx.patientId, channel: 'sms', body: 'Please contact the clinic', related: { type: 'encounter', id: visitId },
    });
    const resend = (token: string) => request(app).post(`/api/v1/messages/${original.id}/resend`).set(bearer(token));
    const count = () => prisma.message.count({ where: { related_entity_id: visitId } });
    const before = await count();
    const limits = await redis.keys('rl:msg:*');
    expect((await send(ctx.otherDoctor.token)).status).toBe(403);
    expect((await resend(ctx.ownerToken)).status).toBe(403);
    expect(await count()).toBe(before);
    expect((await redis.keys('rl:msg:*')).sort()).toEqual(limits.sort());
    const sent = await send(ctx.doctor.token);
    expect(sent.status).toBe(201);
    const retry = await resend(ctx.doctor.token);
    expect(retry.status).toBe(201);
    expect(retry.body.data.resend_of_id).toBe(original.id);
    expect((await messagesQueue().getJob(retry.body.data.id))?.data).toMatchObject({ id: retry.body.data.id });
    expect((await waitForAudit({ entity_type: 'message', entity_id: retry.body.data.id, action: 'create' })).user_id).toBe(ctx.doctor.id);
    expect(await count()).toBe(before + 2);
  });

  it('does not resend a prescription draft using the generic message URL', async () => {
    const draft = await prisma.prescription.create({ data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, patient_id: ctx.patientId, encounter_id: visitId,
      prescriber_id: ctx.doctor.id, created_by: ctx.doctor.id,
    } });
    const original = await prisma.message.create({ data: {
      branch_id: ctx.branchId, patient_id: ctx.patientId, template_type: 'prescription', channel: 'sms', recipient: '+966500004001',
      body: 'Original prescription', status: 'failed', related_entity_type: 'prescription', related_entity_id: draft.id,
    } });
    const retry = await request(app).post(`/api/v1/messages/${original.id}/resend`).set(bearer(ctx.doctor.token));
    expect(retry.status).toBe(404);
    expect(await prisma.message.count({ where: { resend_of_id: original.id } })).toBe(0);
  });

  it.each(['orphan', 'revision change'])('refuses delivery on %s without consuming an attempt', async (scenario) => {
    const pending = await prisma.message.create({ data: {
      branch_id: ctx.branchId, patient_id: ctx.patientId, template_type: 'general', channel: 'sms', recipient: '+966500004001',
      body: 'Pending dispatch', status: 'queued', related_entity_type: 'encounter',
      related_entity_id: scenario === 'orphan' ? randomUUID() : visitId, sent_by: ctx.doctor.id,
    } });
    const claim = messageRepository.claimAttempt;
    const spy = jest.spyOn(messageRepository, 'claimAttempt').mockImplementationOnce(async (id, guard) => {
      // Simulate a competing commit after discovery and before the worker acquires the episode lock.
      await prisma.careEpisode.update({ where: { encounter_id: visitId }, data: { revision: { increment: 1 } } });
      return claim(id, guard);
    });
    try {
      expect(await processMessage(pending.id)).toBe('skipped');
      expect(spy).toHaveBeenCalledTimes(scenario === 'orphan' ? 0 : 1);
      expect(await prisma.message.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({
        status: 'skipped', attempts: 0, sent_at: null, error_message: 'message.skip.responsibility_changed',
      });
    } finally {
      spy.mockRestore();
    }
  });
  it('rechecks the send grant after waiting for a competing episode lock', async () => {
    const grant = await prisma.rolePermission.findFirstOrThrow({
      where: { role_id: ctx.roles.doctor, permission: { resource: 'messages', action: 'send' } },
    });
    const pending = await prisma.message.create({ data: {
      branch_id: ctx.branchId, patient_id: ctx.patientId, template_type: 'general', channel: 'sms', recipient: '+966500004001',
      body: 'Queued before revocation', status: 'queued', related_entity_type: 'encounter', related_entity_id: visitId, sent_by: ctx.doctor.id,
    } });
    let delivery: ReturnType<typeof processMessage> | undefined;
    const key = { role_id: grant.role_id, permission_id: grant.permission_id };
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM care_episodes WHERE encounter_id = ${visitId}::uuid FOR UPDATE`;
        delivery = processMessage(pending.id);
        void delivery.catch(() => undefined);
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline) {
          const waiters = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pid FROM pg_stat_get_activity(NULL)
            WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))
          `;
          if (waiters.length) {
            await tx.rolePermission.delete({ where: { role_id_permission_id: key } });
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        throw new Error('Dispatch did not block on the held episode row');
      }, { timeout: 20_000 });
      expect(await delivery).toBe('skipped');
      expect(await prisma.message.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({
        status: 'skipped', attempts: 0, sent_at: null, error_message: 'message.skip.responsibility_changed',
      });
    } finally {
      await Promise.allSettled([delivery]);
      await prisma.rolePermission.upsert({ where: { role_id_permission_id: key }, create: grant, update: {} });
    }
  }, 30_000);

  it('skips a queued clinical message when the sender loses responsibility before delivery', async () => {
    const pending = await prisma.message.create({ data: {
      branch_id: ctx.branchId, patient_id: ctx.patientId, template_type: 'general', channel: 'sms', recipient: '+966500004001',
      body: 'Queued before transfer', status: 'queued', related_entity_type: 'encounter', related_entity_id: visitId, sent_by: ctx.doctor.id,
    } });
    await prisma.careEpisode.update({ where: { encounter_id: visitId }, data: {
      responsible_provider_id: ctx.otherDoctor.id, revision: { increment: 1 },
    } });
    expect(await processMessage(pending.id)).toBe('skipped');
    expect(await prisma.message.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({
      status: 'skipped', attempts: 0, sent_at: null, error_message: 'message.skip.responsibility_changed',
    });
  });
});
