import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, loginAs, bearer, type SeededContext } from '../setup/auth';
import { startAudit, waitForAudit } from '../setup/audit';
import { runAsOrganization } from '../../src/shared/request-context';
import { withRequestOrganization } from '../../src/config/db';
import * as notificationService from '../../src/modules/notification/notification.service';
import { NON_SWITCHABLE_TYPES, SWITCHABLE_TYPES } from '../../src/modules/notification/notification.constants';

/**
 * 079 WP-14 T092-03 (NOTIFY-04), owner decision of 2026-12-26: a person can say what they are told, and cannot stop the notifications the clinic
 * needs someone to act on.
 *
 * The default is the behaviour that exists today, and that is the first case: no rows means everything, so an upgrade loses nothing. A row exists
 * only to silence a type, and a type in the fixed set cannot have a row at all - the write refuses it with a field failure rather than a silent
 * no-op, because a no-op looks saved.
 *
 * Needs the database.
 */
let ctx: SeededContext;

/** The service reads with the application client, so every call runs inside the clinic's own request context or RLS answers nothing. */
const asOrg = <T>(organizationId: string, work: () => Promise<T>): Promise<T> =>
  runAsOrganization(organizationId, () => withRequestOrganization(organizationId, work));

const meta = { ip_address: '127.0.0.1', user_agent: 'test' };
const actorOf = (userId: string) => ({ id: userId, organization_id: ctx.organizationId, branch_id: ctx.branchId });

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  // Audit entries are written by the queue's worker (spec §17), so the test that reads one has to start it, as the server does.
  await startAudit();
});
afterAll(disconnectDb);

const notification = (organization_id: string, type: 'appointment' | 'alert' | 'payment' | 'system' = 'appointment') => ({
  organization_id,
  type,
  title_key: 'notification.appointment_created.title',
  body_key: 'notification.appointment_created.body',
  params: {},
  action_url: null,
} as const);

describe('notification preferences (079 WP-14 T092-03)', () => {
  it('tells a user with no preferences everything, which is what they were told before this table existed', async () => {
    const created = await asOrg(ctx.organizationId, () => notificationService.createForUsers([ctx.userId], notification(ctx.organizationId)));

    expect(created).toBe(1);
    expect(await prisma.notificationPreference.count({ where: { organization_id: ctx.organizationId, user_id: ctx.userId } })).toBe(0);
  });

  it('writes no row for a type the person silenced, and the bell does not gain one', async () => {
    const user = await prisma.user.create({ data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, email: `muted-${Math.random().toString(36).slice(2, 8)}@test.clinic`,
      password_hash: 'not-a-real-hash', first_name: 'Muted', last_name: 'User',
    } });
    await asOrg(ctx.organizationId, () => notificationService.setPreference(actorOf(user.id), meta, 'appointment', false));
    const before = await prisma.notification.count({ where: { organization_id: ctx.organizationId, user_id: user.id } });

    const created = await asOrg(ctx.organizationId, () => notificationService.createForUsers([user.id], notification(ctx.organizationId, 'appointment')));

    expect(created).toBe(0);
    expect(await prisma.notification.count({ where: { organization_id: ctx.organizationId, user_id: user.id } })).toBe(before);
  });

  it('refuses to silence a type in the fixed set, and says which one and why', async () => {
    await expect(asOrg(ctx.organizationId, () => notificationService.setPreference(actorOf(ctx.userId), meta, 'alert', false)))
      .rejects.toMatchObject({ status: 400, details: [{ field: 'type', key: 'notification.type_not_switchable' }] });
    // A refusal that wrote the row anyway would be the silent no-op this case exists to rule out.
    expect(await prisma.notificationPreference.count({ where: { organization_id: ctx.organizationId, user_id: ctx.userId, type: 'alert' } })).toBe(0);
  });

  it('lists every type with the fixed ones marked, so "is this on?" is never answered by absence', async () => {
    const listed = await asOrg(ctx.organizationId, () => notificationService.listPreferences(ctx.organizationId, ctx.userId));
    const byType = new Map(listed.items.map((item) => [item.type, item]));

    // Derived, not written down: the list is every type, and a type added tomorrow is covered without editing this line.
    expect(listed.items).toHaveLength(SWITCHABLE_TYPES.length + NON_SWITCHABLE_TYPES.length);
    for (const type of SWITCHABLE_TYPES) expect(byType.get(type)).toMatchObject({ enabled: true, switchable: true });
    for (const type of NON_SWITCHABLE_TYPES) expect(byType.get(type)).toMatchObject({ switchable: false });
  });

  it('keeps one clinic\'s choices out of another\'s', async () => {
    const organization = await prisma.organization.create({ data: { currency: 'EGP', country: 'EG', timezone: 'Africa/Cairo', name: 'Other preferences clinic' } });
    const branch = await prisma.branch.create({ data: { organization_id: organization.id, name: 'Main', code: 'MAIN' } });
    const other = await prisma.user.create({ data: {
      organization_id: organization.id, branch_id: branch.id, email: 'other-preferences@test.clinic',
      password_hash: 'not-a-real-hash', first_name: 'Other', last_name: 'User',
    } });
    await asOrg(ctx.organizationId, () => notificationService.setPreference(actorOf(ctx.userId), meta, 'system', false));

    const created = await asOrg(organization.id, () => notificationService.createForUsers([other.id], notification(organization.id, 'system')));

    expect(created).toBe(1);
    expect(await prisma.notificationPreference.count({ where: { organization_id: organization.id } })).toBe(0);
  });

  it('records who turned a type off, and records the turn back on, so the question has an answer', async () => {
    const user = await prisma.user.create({ data: {
      organization_id: ctx.organizationId, branch_id: ctx.branchId, email: 'audited-preference@test.clinic',
      password_hash: 'not-a-real-hash', first_name: 'Audited', last_name: 'User',
    } });
    const actor = actorOf(user.id);

    await asOrg(ctx.organizationId, () => notificationService.setPreference(actor, meta, 'appointment', false));
    const off = await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'notification_preference',
      entity_id: user.id, action: 'update' });
    expect(off.user_id).toBe(user.id);
    expect(off.changes).toMatchObject({ appointment: { before: 'on', after: 'off' } });
    expect(off.description).toContain('appointment');

    await asOrg(ctx.organizationId, () => notificationService.setPreference(actor, meta, 'appointment', true));
    const on = await waitForAudit({ organization_id: ctx.organizationId, entity_type: 'notification_preference',
      entity_id: user.id, action: 'update', changes: { path: ['appointment', 'after'], equals: 'on' } });
    expect(on.changes).toMatchObject({ appointment: { before: 'off', after: 'on' } });
    // Two writes, two entries: a reader can see the off and the on, not only the latest state.
    expect(await prisma.auditLog.count({ where: { organization_id: ctx.organizationId, entity_type: 'notification_preference',
      entity_id: user.id } })).toBe(2);
  });

  it('answers the two routes for the caller, and a fixed type through the route is the same refusal', async () => {
    const token = await loginAs(app);
    const listed = await request(app).get('/api/v1/notifications/preferences').set(bearer(token)).expect(200);
    expect(listed.body.data.items).toHaveLength(SWITCHABLE_TYPES.length + NON_SWITCHABLE_TYPES.length);

    const refused = await request(app).put('/api/v1/notifications/preferences/payment').set(bearer(token)).send({ enabled: false }).expect(400);
    expect(refused.body.error[0]).toMatchObject({ field: 'type' });
    expect(refused.body.error[0].message).toContain('cannot be switched off');

    const saved = await request(app).put('/api/v1/notifications/preferences/appointment').set(bearer(token)).send({ enabled: false }).expect(200);
    expect(saved.body.data).toMatchObject({ type: 'appointment', enabled: false, switchable: true });
  });
});
