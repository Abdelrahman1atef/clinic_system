import request from 'supertest';
import app from '../../src/app';
import { prisma, resetDb, disconnectDb } from '../setup/db';
import { bearer, createUserWithRoles, seedOrgBranchAdmin, type SeededContext } from '../setup/auth';
import { encodeNotificationCursor } from '../../src/shared/notification-cursor';

/**
 * #825: `GET /notifications` used to page with `skip`/`take` over a list ordered unread-first, and `is_read` is the field a reader changes by
 * reading. Marking a notification read moved it out of the first group, every row after it shifted up by one, and the next offset landed one row
 * late - so a client catching up over more than one page silently lost a notification. These cases are the defect, its fix, and the two paths that
 * have to keep working beside it.
 */
let ctx: SeededContext;
let user: { userId: string; token: string };

const makeNotifications = async (count: number, from: Date) => {
  const rows = Array.from({ length: count }, (_, i) => ({
    organization_id: ctx.organizationId,
    user_id: user.userId,
    type: 'system' as const,
    title_key: 'notification.appointment_created.title',
    body_key: 'notification.appointment_created.body',
    params: {},
    // One second apart and named by their order, so a lost row is identifiable rather than merely counted.
    created_at: new Date(from.getTime() - i * 1000),
    event_key: `cursor-test-${i}-${from.getTime()}`,
  }));
  await prisma.notification.createMany({ data: rows });
};

const page = (query: string) => request(app).get(`/api/v1/notifications${query}`).set(bearer(user.token));

beforeAll(async () => {
  await resetDb();
  ctx = await seedOrgBranchAdmin();
  user = await createUserWithRoles(app, ctx, ['owner']);
});
afterAll(disconnectDb);

describe('notification paging (#825)', () => {
  it('the cursor returns every row across three pages while a read lands between page one and page two', async () => {
    await makeNotifications(5, new Date('2026-12-26T09:00:00Z'));

    const first = await page('?take=2');
    expect(first.status).toBe(200);
    expect(first.body.data.items).toHaveLength(2);
    const firstIds = first.body.data.items.map((n: { id: string }) => n.id);

    // The act that broke the offset path: reading the newest notification moves it out of the unread group, so the list reorders underneath a
    // client that is half way through it.
    const read = await request(app).put(`/api/v1/notifications/${firstIds[0]}/read`).set(bearer(user.token));
    expect(read.status).toBe(200);

    const second = await page(`?take=2&cursor=${first.body.data.next_cursor}`);
    const third = await page(`?take=2&cursor=${second.body.data.next_cursor}`);
    const seen = [...firstIds, ...second.body.data.items.map((n: { id: string }) => n.id), ...third.body.data.items.map((n: { id: string }) => n.id)];

    // Five rows, five distinct ids, nothing repeated and nothing missing - which is what the offset path could not do.
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect(third.body.data.next_cursor).toBeNull();
  });

  it('the offset path is the defect: with a read in between it loses a row', async () => {
    await prisma.notification.deleteMany({ where: { user_id: user.userId } });
    await makeNotifications(5, new Date('2026-12-26T10:00:00Z'));

    const first = await page('?take=2&skip=0');
    const firstIds = first.body.data.items.map((n: { id: string }) => n.id);
    await request(app).put(`/api/v1/notifications/${firstIds[0]}/read`).set(bearer(user.token));

    // Documented, not endorsed: the deprecated path answers, and this case exists to show what "deprecated" means in practice rather than to
    // assert the loss as correct. When the offset is removed, this case goes with it.
    const second = await page('?take=2&skip=2');
    const seen = [...firstIds, ...second.body.data.items.map((n: { id: string }) => n.id)];
    expect(new Set(seen).size).toBeLessThan(5);
  });

  it('refuses a cursor it did not produce instead of quietly starting from the first page', async () => {
    const forged = await page('?take=2&cursor=not-a-cursor-we-made');
    expect(forged.status).toBe(400);
    expect(forged.body.error[0].field).toBe('cursor');
  });

  it('pages the unread filter independently of the default list', async () => {
    await prisma.notification.deleteMany({ where: { user_id: user.userId } });
    await makeNotifications(3, new Date('2026-12-26T11:00:00Z'));

    const unread = await page('?take=1&unread=true');
    expect(unread.body.data.items).toHaveLength(1);
    const next = await page(`?take=1&unread=true&cursor=${unread.body.data.next_cursor}`);
    expect(next.body.data.items).toHaveLength(1);
    expect(next.body.data.items[0].id).not.toBe(unread.body.data.items[0].id);
    // The default list is its own stream over the same rows: its first page is the newest row, which is the one the unread list opened with - the
    // same row, reached without a filter, which is what "independently" has to mean if it means anything.
    const all = await page('?take=1');
    expect(all.body.data.items).toHaveLength(1);
    expect(all.body.data.items[0].id).toBe(unread.body.data.items[0].id);
  });
  it('refuses a cursor older than the retention window instead of resetting it, with the same code in both languages (T096)', async () => {
    // 90 days is the retention window: nothing older can be paged from, because the rows behind it are pruned. A silent reset would replay the window onto
    // the screen; the refusal names itself with a code, so the wording in either language cannot change what the client does. This case reds if the refusal
    // is removed - the request would then answer 200 with the first page.
    const expired = encodeNotificationCursor({ created_at: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000), id: '00000000-0000-0000-0000-000000000000' });

    const english = await page(`?cursor=${expired}`);
    expect(english.status).toBe(400);
    expect(english.body.error[0]).toMatchObject({ field: 'cursor', code: 'notification_cursor_expired' });
    expect(english.body.data).toBeUndefined();

    const arabic = await request(app).get(`/api/v1/notifications?cursor=${expired}`).set(bearer(user.token)).set('Accept-Language', 'ar');
    expect(arabic.status).toBe(400);
    expect(arabic.body.error[0].code).toBe('notification_cursor_expired');
    // Both catalogues carry the sentence and they are different sentences: the code is what a client branches on, not the wording.
    expect(arabic.body.error[0].message).not.toBe(english.body.error[0].message);
    expect(String(english.body.error[0].message).length).toBeGreaterThan(0);
  });
});
