import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, createUserWithRoles, ADMIN_EMAIL, type SeededContext } from '../setup/auth';
import app from '../../src/app';
import redis from '../../src/config/redis';
import { outbox } from '../../src/shared/mailer';
import { registerLifecycleStep, runLifecycle } from '../../src/modules/lifecycle/lifecycle.service';
import { notifyClinic } from '../../src/modules/lifecycle/lifecycle.notices';

/** 034 (T008; MVP v1.30 §25 part 4): the daily run keeps going past a failing step; notices reach the right people once. */
let ctx: SeededContext;

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  await createUserWithRoles(app, ctx, ['admin']);
  await createUserWithRoles(app, ctx, ['doctor']);
});
afterAll(disconnectDb);

describe('runLifecycle', () => {
  it('runs every step and reports a failing one without stopping', async () => {
    registerLifecycleStep('test-ok', async () => ({ done: 2 }));
    registerLifecycleStep('test-broken', async () => { throw new Error('boom'); });
    registerLifecycleStep('test-after', async () => ({ done: 1 }));
    const result = await runLifecycle(new Date());
    expect(result['test-ok']).toEqual({ done: 2 });
    expect(result['test-broken']).toEqual({ error: 'boom' });
    expect(result['test-after']).toEqual({ done: 1 });
  });
});

describe('notifyClinic', () => {
  beforeEach(async () => {
    outbox.length = 0;
    const keys = await redis.keys('lifecycle:notice:*');
    if (keys.length) await redis.del(...keys);
  });

  it('tells the Owners in the bell and by e-mail with a link to the page', async () => {
    expect(await notifyClinic(ctx.organizationId, 'export_ready')).toBe(true);
    const rows = await prisma.notification.findMany({ where: { organization_id: ctx.organizationId, title_key: 'notification.lifecycle_export_ready.title' } });
    expect(rows).toHaveLength(1);
    expect(rows[0].action_url).toBe('/admin/clinic-data');
    const mail = outbox.find((m) => m.to === ADMIN_EMAIL);
    expect(mail?.text).toContain('/admin/clinic-data');
    expect(outbox.filter((m) => m.kind === 'lifecycle_export_ready')).toHaveLength(1);
  });

  it('adds Admins for data requests, never doctors', async () => {
    await notifyClinic(ctx.organizationId, 'data_request_due', { date: '2026-11-20' });
    expect(outbox.filter((m) => m.kind === 'lifecycle_data_request_due')).toHaveLength(2);
  });

  it('sends a claimed notice once', async () => {
    expect(await notifyClinic(ctx.organizationId, 'deletion_reminder', { days: 7, date: '2026-12-01' }, 'del-1:7')).toBe(true);
    expect(await notifyClinic(ctx.organizationId, 'deletion_reminder', { days: 7, date: '2026-12-01' }, 'del-1:7')).toBe(false);
    expect(outbox.filter((m) => m.kind === 'lifecycle_deletion_reminder')).toHaveLength(1);
  });
});
