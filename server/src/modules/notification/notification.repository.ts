import type { NotificationType, Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERSON_SELECT } from '../../shared/person';

/**
 * 023 US7 (MVP v1.18 §13 rule 23): the notification rows, and the few names a notification's text carries. Every read
 * and write of a user's notifications is keyed by that user — nobody reaches another user's rows through here.
 */

const NOTIFICATION_SELECT = {
  id: true,
  type: true,
  title_key: true,
  body_key: true,
  params: true,
  action_url: true,
  is_read: true,
  read_at: true,
  created_at: true,
} satisfies Prisma.NotificationSelect;

export type NotificationRow = Prisma.NotificationGetPayload<{ select: typeof NOTIFICATION_SELECT }>;

/** Several at once; a row whose `(user_id, event_key)` exists already is skipped (the partial UNIQUE — rule 23 (c)). */
export const createMany = async (data: Prisma.NotificationCreateManyInput[], client: Prisma.TransactionClient = prisma): Promise<number> =>
  data.length ? (await client.notification.createMany({ data, skipDuplicates: true })).count : 0;

/** Which of these users are active members of the organisation (only they are notified). */
export const findActiveUserIds = async (organization_id: string, ids: readonly string[]): Promise<string[]> =>
  ids.length
    ? (await prisma.user.findMany({ where: { id: { in: [...ids] }, organization_id, status: 'active' }, select: { id: true } })).map((u) => u.id)
    : [];

/** Every preference row this user has (absent rows are the default: enabled). */
export const findPreferences = async (organization_id: string, user_id: string) =>
  prisma.notificationPreference.findMany({ where: { organization_id, user_id }, select: { type: true, channel: true, enabled: true } });

/** The users among these who have silenced this type on this channel. One query, so a listener pays for it once per notification, not per person. */
export const findSilencedUserIds = async (organization_id: string, type: NotificationType, channel: string, ids: readonly string[]): Promise<Set<string>> =>
  ids.length === 0
    ? new Set<string>()
    : new Set((await prisma.notificationPreference.findMany({
        where: { organization_id, type, channel: channel as never, enabled: false, user_id: { in: [...ids] } },
        select: { user_id: true },
      })).map((row) => row.user_id));

/** The row a person's choice becomes; `enabled: true` is written rather than deleted so the audit trail shows they chose it back. */
export const upsertPreference = async (organization_id: string, user_id: string, type: NotificationType, channel: string, enabled: boolean) =>
  prisma.notificationPreference.upsert({
    where: { organization_id_user_id_type_channel: { organization_id, user_id, type, channel: channel as never } },
    create: { organization_id, user_id, type, channel: channel as never, enabled },
    update: { enabled },
    select: { type: true, channel: true, enabled: true },
  });

/** A user's names (the one who changed an appointment). */
export const findUser = (id: string) => prisma.user.findUnique({ where: { id }, select: PERSON_SELECT });

/** Managers allowed to review this branch's admission exceptions. */
export const findAdmissionReviewers = (organization_id: string, branch_id: string) =>
  prisma.user.findMany({
    where: {
      organization_id, status: 'active',
      user_roles: { some: { role: { is_system: true, slug: { in: ['owner', 'admin'] } } } },
      OR: [
        { branch_id }, { branches: { some: { branch_id } } },
        { user_roles: { some: { role: { role_permissions: { some: { permission: { resource: 'branches', action: 'access_all' } } } } } } },
      ],
    },
    select: { id: true },
  });

/** A patient's names (the one an appointment is for). */
export const findPatient = (id: string) => prisma.patient.findUnique({ where: { id }, select: PERSON_SELECT });

export interface ListFilter {
  user_id: string;
  /** `true` = unread only, `false` = read only, absent = both. */
  unread?: boolean;
}

const whereOf = (f: ListFilter): Prisma.NotificationWhereInput => ({ user_id: f.user_id, ...(f.unread === undefined ? {} : { is_read: !f.unread }) });

export const count = (f: ListFilter) => prisma.notification.count({ where: whereOf(f) });

export const countUnread = (user_id: string) => prisma.notification.count({ where: { user_id, is_read: false } });

/**
 * FR-030, #825: newest first by `(created_at, id)` - and only those two, because the cursor names them and a cursor over a column a request can
 * change is a cursor that moves under the reader. The unread-first ordering the bell used to rely on is gone from the API: `unread=true` is a
 * filter, and sorting a page unread-first is the client's business. `skip` is the deprecated offset path, kept for one release for an installed
 * client; it is lossy over a list that reorders, which is what #825 is about.
 */
export const findPage = (f: ListFilter, take: number, options: { cursor?: { at: string; id: string }; skip?: number } = {}) =>
  prisma.notification.findMany({
    where: { ...whereOf(f), ...(options.cursor ? afterCursor(options.cursor) : {}) },
    select: NOTIFICATION_SELECT,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    ...(options.cursor ? {} : { skip: options.skip ?? 0 }),
    take,
  });

/** Rows strictly after the cursor in `(created_at desc, id desc)` order: older, or the same instant and a smaller id. */
const afterCursor = (cursor: { at: string; id: string }): Prisma.NotificationWhereInput => ({
  OR: [{ created_at: { lt: new Date(cursor.at) } }, { created_at: new Date(cursor.at), id: { lt: cursor.id } }],
});

/** The user's own notification, or null (another user's looks absent). */
export const findOwn = (id: string, user_id: string) => prisma.notification.findFirst({ where: { id, user_id }, select: NOTIFICATION_SELECT });

/** Marks one unread notification of the user read; `false` when it was read already (or is not theirs). */
export const markRead = async (id: string, user_id: string, now: Date): Promise<boolean> =>
  (await prisma.notification.updateMany({ where: { id, user_id, is_read: false }, data: { is_read: true, read_at: now } })).count === 1;

/** Marks every unread notification of the user read; how many changed. */
export const markAllRead = async (user_id: string, now: Date): Promise<number> =>
  (await prisma.notification.updateMany({ where: { user_id, is_read: false }, data: { is_read: true, read_at: now } })).count;

/** FR-033: deletes the read notifications created before `before`; how many went. Unread ones are kept, however old. */
export const deleteReadBefore = async (before: Date): Promise<number> =>
  (await prisma.notification.deleteMany({ where: { is_read: true, created_at: { lt: before } } })).count;
