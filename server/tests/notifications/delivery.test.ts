import { prisma, resetDb, disconnectDb } from '../setup/db';
import { seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { deliverToSurface } from '../../src/modules/notification/notification.delivery';

/**
 * 079 WP-14 T096 (NOTIFY-09): the handover record - what a surface was handed, and what it may be shown when it comes back.
 *
 * The three questions the owner's lane named, each a case here: a key survives a restart because the handover is a row; the same key twice in one poll is one
 * item and one row; a row written whose delivery failed is still unread and still counted. Plus the decided answer: a handover older than the window is
 * recorded and **not** shown - a case that reds if a stale item reaches the envelope.
 */
describe('notification delivery (T096)', () => {
  let ctx: SeededContext;
  let userId: string;
  const SURFACE = 'install-0001';
  const make = async (created_at?: Date) =>
    prisma.notification.create({
      data: { organization_id: ctx.organizationId, user_id: userId, type: 'system', title_key: 't', body_key: 'b', ...(created_at ? { created_at } : {}) },
      select: { id: true, created_at: true },
    });
  const handovers = (ids: string[]) => prisma.notificationDelivery.count({ where: { surface: SURFACE, notification_id: { in: ids } } });
  const run = (ids: string[], staleAfterMinutes = 60, now = new Date(), take = 50) =>
    prisma.$transaction((tx) => deliverToSurface(tx, { organization_id: ctx.organizationId, user_id: userId, surface: SURFACE, stale_after_minutes: staleAfterMinutes, take, now }, ids));

  beforeAll(async () => {
    await resetDb();
    ctx = await seedOrgBranchAdmin();
    const user = await prisma.user.findFirstOrThrow({ where: { organization_id: ctx.organizationId }, select: { id: true } });
    userId = user.id;
  });
  afterAll(disconnectDb);

  it('hands a notification over once, and the same key twice in one poll is one item and one row', async () => {
    const n = await make();

    const first = await run([n.id, n.id]);

    expect(first.items.map((row) => row.id)).toEqual([n.id]);
    expect(first.counted).toBe(0);
    expect(await handovers([n.id])).toBe(1);
  });

  it('shows nothing again after a restart, because the handover is a row and not memory', async () => {
    const n = await make();
    await run([n.id]);

    const afterRestart = await run([n.id]);

    expect(afterRestart.items).toEqual([]);
    expect(afterRestart.counted).toBe(0);
    expect(await handovers([n.id])).toBe(1);
  });

  it('records a handover that was missed by hours, counts it, and does not put it in the envelope', async () => {
    // Older than the window: the row is written - the surface has now been told - but a reception screen is not toasted about an appointment that has
    // already happened. This is the case that reds if a stale item reaches the envelope.
    const old = await make(new Date(Date.now() - 5 * 60 * 60 * 1000));

    const result = await run([old.id]);

    expect(result.items).toEqual([]);
    expect(result.counted).toBe(1);
    expect(await handovers([old.id])).toBe(1);
    // Still unread: counted is not read, and the bell's number keeps saying something is waiting.
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: old.id }, select: { is_read: true } })).is_read).toBe(false);
  });

  it("leaves a full page's overflow waiting rather than counted, so the next poll hands it over", async () => {
    // `counted` is staleness and only staleness. An item left out because the page was full is waiting, not stale: it is not recorded, so the next poll
    // shows it instead of skipping it as already delivered. This case reds if `counted` goes back to being the complement of what came back, and it reds
    // if the overflow is recorded - a row is exactly what makes the next poll skip it.
    const older = await make(new Date(Date.now() - 60_000));
    const newer = await make();

    const first = await run([older.id, newer.id], 60, new Date(), 1);
    expect(first.items.map((row) => row.id)).toEqual([newer.id]);
    expect(first.counted).toBe(0);

    const second = await run([older.id, newer.id], 60, new Date(), 1);
    expect(second.items.map((row) => row.id)).toEqual([older.id]);
    expect(second.counted).toBe(0);

    // Both were handed over once, and only once.
    expect(await handovers([older.id, newer.id])).toBe(2);
  });

  it('takes its handovers with the notification when the notification is deleted', async () => {
    // The classification says "expires with its parent"; this is the behaviour that makes it true.
    const n = await make();
    await run([n.id]);
    expect(await handovers([n.id])).toBe(1);

    await prisma.notification.delete({ where: { id: n.id } });

    expect(await handovers([n.id])).toBe(0);
  });
});
