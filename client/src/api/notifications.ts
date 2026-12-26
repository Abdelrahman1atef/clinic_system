import api from './client';

/** 023 data-model.md *notifications*: what a stored notification is about. */
export type NotificationType = 'appointment' | 'payment' | 'system' | 'alert';

/**
 * contracts/endpoints.md *Notifications (self-service)*: one of the caller's own notifications — `title` and `body` are
 * already written by the server in the request language; `action_url` is a client route (e.g.
 * `/appointments?date=…&appointment=…`, `/patients/:id?tab=messages`), null when there is nothing to open.
 */
export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  audible?: true;
  body: string;
  action_url: string | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface NotificationPage {
  items: NotificationItem[];
  total: number;
  skip: number;
  take: number;
  /** Every unread notification of the caller, not only those on this page. */
  unread_count: number;
  /**
   * Where the next page starts, or null when there is none. A full page always carries one, including the last full page - the request after it comes
   * back empty, and that empty answer is how a caller learns it reached the end.
   */
  next_cursor: string | null;
}

export interface NotificationQuery {
  unread?: boolean;
  /** The `next_cursor` of the previous page. Preferred over `skip`, which is deprecated. */
  cursor?: string;
  skip?: number;
  take?: number;
}

const clean = (query: NotificationQuery) => Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined));

/**
 * Any signed-in user: their own notifications, newest first by `(created_at, id)`.
 *
 * `unread` filters that order rather than sorting it - the server cannot sort by read state, because a cursor over `is_read` is invalidated the moment a
 * notification is read. The bell asks for `unread: true` (the attention view); a screen that wants the mixed list shows the newest-first stream.
 */
export const list = async (query: NotificationQuery = {}): Promise<NotificationPage> =>
  (await api.get<NotificationPage>('/notifications', { params: clean(query) })).data;

/** Marks one read (404 when it is not the caller's). */
export const markRead = async (id: string): Promise<NotificationItem> => (await api.put<NotificationItem>(`/notifications/${id}/read`)).data;

/** Marks every unread notification of the caller read. */
export const markAllRead = async (): Promise<{ updated: number; unread_count: number }> =>
  (await api.put<{ updated: number; unread_count: number }>('/notifications/read-all')).data;

export const notificationsApi = { list, markRead, markAllRead };
