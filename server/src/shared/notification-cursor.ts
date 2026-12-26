/**
 * #825: the cursor `GET /notifications` pages by.
 *
 * The order is `created_at` descending, then `id` descending, and **only those two columns**. That is the whole point: the list used to be
 * ordered unread-first, and `is_read` is the one field a reader changes by reading. A cursor that named `is_read` would be invalidated by the very
 * act of reading a row - the boundary would jump and the page after it would skip a notification - so the cursor deliberately names neither the
 * flag nor anything else that a request can change. `unread` is a filter, not an ordering, and the unread-first presentation is the client's, over
 * the page it already holds.
 *
 * Encoded as base64url of `created_at|id` so a client treats it as opaque and cannot build one by hand from a field it thinks it knows.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface NotificationCursor {
  /** ISO timestamp of the last row of the previous page (`toISOString()` form). */
  at: string;
  id: string;
}

export const encodeNotificationCursor = (row: { created_at: Date; id: string }): string =>
  Buffer.from(`${row.created_at.toISOString()}|${row.id}`, 'utf8').toString('base64url');

/** The cursor in `raw`, or `null` when it is not one this API produced. A malformed cursor is answered 400 with `field: cursor` by the service, never
 * treated as a request for the first page. */
export const decodeNotificationCursor = (raw: unknown): NotificationCursor | null => {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 200 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  const parts = Buffer.from(raw, 'base64url').toString('utf8').split('|');
  if (parts.length !== 2) return null;
  const [at, id] = parts;
  const time = new Date(at);
  if (Number.isNaN(time.getTime()) || time.toISOString() !== at || !UUID.test(id)) return null;
  return { at, id };
};
