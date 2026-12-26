import type { Prisma } from '@prisma/client';
import * as repo from './notification.repository';

/**
 * 079 WP-14 T096 (NOTIFY-09): what a surface outside the session was handed, and what a surface that comes back is allowed to see.
 *
 * The row says a handover happened; it is not a read flag, because showing something is not reading it. Three questions this answers, each with a case:
 *
 * - **A key across a restart.** The handover is a row, so a surface that restarts re-reads it and shows nothing again. Nothing is held in memory.
 * - **The same key twice in one poll.** One row, because `(notification_id, surface)` is unique and the write skips a duplicate; and one item in the
 *   envelope, because the envelope is built from the rows this call actually recorded.
 * - **A row written and the delivery then failing.** Nothing is recorded until the envelope is built, so a handover that never happened is not marked
 *   as if it had; the row stays unread and the count keeps saying something is waiting.
 *
 * **A handover that was missed by hours is recorded and not shown** - the owner's answer of 26 December 2026, and the reason a reception screen does not
 * toast an appointment that has already happened. It is a condition on this function rather than a filter a caller can drop: `stale_after_minutes` is
 * applied where the envelope is built, and a case proves a stale item is absent from it while its row exists and its notification is still unread.
 */
export interface DeliveryInput {
  organization_id: string;
  user_id: string;
  /** The installation asking. One person reads on a phone and at a desk; each is its own handover. */
  surface: string;
  /** How far back a surface may be handed something. Older rows are recorded and counted, never shown. */
  stale_after_minutes: number;
  /** The page size, from the same constant the list route uses. */
  take: number;
  now?: Date;
}

export interface DeliveryResult {
  /** The notifications this call handed over, newest first - the envelope a surface shows. */
  items: Array<{ id: string; created_at: Date }>;
  /**
   * Handovers recorded but not shown because they were older than the window: counted, not toasts. It is staleness and only staleness - an item left out
   * because the page was full is not stale, it is waiting, and counting it here would report a full page as an old one.
   */
  counted: number;
}

/**
 * Hand the given notifications to a surface: record every handover that has not happened yet, and return only the ones that are recent enough to show.
 *
 * A row whose notification was already handed to this surface is not returned again, which is what makes a restart and a repeated poll idempotent - and the
 * unique index is the guard, not this function's read, so two polls racing each other still produce one row.
 */
export const deliverToSurface = async (db: Prisma.TransactionClient, input: DeliveryInput, notification_ids: readonly string[]): Promise<DeliveryResult> => {
  if (notification_ids.length === 0) return { items: [], counted: 0 };
  const now = input.now ?? new Date();
  const staleBefore = new Date(now.getTime() - input.stale_after_minutes * 60_000);

  const rows = await db.notification.findMany({
    where: { organization_id: input.organization_id, user_id: input.user_id, id: { in: [...notification_ids] } },
    select: { id: true, created_at: true },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
  });
  // A duplicate in `rows` - the same key arriving twice in one poll - is one notification, so it is one item and one handover.
  const candidates = [...new Map(rows.map((row) => [row.id, row])).values()];

  // What this surface already had: a restart, or a second poll, finds these and shows nothing again.
  const had = new Set((await db.notificationDelivery.findMany({
    where: { surface: input.surface, notification_id: { in: candidates.map((row) => row.id) } },
    select: { notification_id: true },
  })).map((row) => row.notification_id));
  const fresh = candidates.filter((row) => !had.has(row.id));

  // The owner's answer, as a condition: a handover older than the window is counted and never shown. It is not a filter over the answer, and a caller
  // cannot drop it and still get the notification.
  const stale = fresh.filter((row) => row.created_at < staleBefore);
  const showable = fresh.filter((row) => row.created_at >= staleBefore);
  const items = showable.slice(0, input.take);

  // What gets recorded: the stale handovers - the surface has now been told, it just is not toasted - and the ones actually in the envelope. An item left
  // out because the page was full is NOT recorded, because a row is what makes the next poll skip it: recording it would mark a notification delivered that
  // was never shown, and the surface would never see it at all. It stays unrecorded and the next poll hands it over.
  const recording = [...stale, ...items];
  // The unique index makes the record a fact rather than a decision: a poll racing this one inserts the same rows and is skipped.
  if (recording.length > 0) {
    await db.notificationDelivery.createMany({
      data: recording.map((row) => ({ organization_id: input.organization_id, notification_id: row.id, surface: input.surface, delivered_at: now })),
      skipDuplicates: true,
    });
  }

  return { items, counted: stale.length };
};

/** The handovers this surface has had, for a caller that wants to check rather than trust the envelope. */
export const deliveredTo = (db: Prisma.TransactionClient, surface: string, notification_ids: readonly string[]) =>
  db.notificationDelivery.findMany({ where: { surface, notification_id: { in: [...notification_ids] } }, select: { notification_id: true, delivered_at: true } });

export type { Prisma };
