import type { Prisma } from '@prisma/client';
import * as notificationService from '../notification/notification.service';

export interface ResponsibilityNoticeOptions {
  /** People who must hear about the change beyond the episode's own team - the new provider on a manager reassignment. */
  recipients?: readonly string[];
  /** Wording for a change that is not a takeover; the takeover notice is the default. */
  keys?: { title: string; body: string };
}

export interface ResponsibilityNotificationEpisode {
  id: string;
  organization_id: string;
  branch_id: string;
  responsible_provider_id: string;
  responsible_receptionist_id: string | null;
}

/** Persist a responsibility-change notice in the same transaction as the assignment change. */
export const createResponsibilityChangedNotifications = async (
  tx: Prisma.TransactionClient,
  episode: ResponsibilityNotificationEpisode,
  actorId: string,
  encounterId: string | null,
  revision: number,
  options: ResponsibilityNoticeOptions = {},
) => {
  const reviewers = await tx.user.findMany({
    where: {
      organization_id: episode.organization_id,
      status: 'active',
      user_roles: { some: { organization_id: episode.organization_id, role: { is_system: true, slug: { in: ['owner', 'admin'] } } } },
      OR: [
        { branch_id: episode.branch_id },
        { branches: { some: { organization_id: episode.organization_id, branch_id: episode.branch_id } } },
        { user_roles: { some: { organization_id: episode.organization_id, role: { role_permissions: { some: { permission: { resource: 'branches', action: 'access_all' } } } } } } },
      ],
    },
    select: { id: true },
  });
  const recipients = [episode.responsible_provider_id, episode.responsible_receptionist_id, actorId, ...(options.recipients ?? []), ...reviewers.map(({ id }) => id)]
    .filter((id): id is string => id !== null);
  return notificationService.createForActiveUsersWithin(tx, recipients, {
    organization_id: episode.organization_id,
    type: 'system',
    title_key: options.keys?.title ?? 'notification.care_episode_takeover.title',
    body_key: options.keys?.body ?? 'notification.care_episode_takeover.body',
    params: {},
    action_url: encounterId ? `/encounters/${encounterId}` : null,
    event_key: `care-episode:${episode.id}:responsibility:${revision}`,
  });
};

/** Cache invalidation is post-commit convenience; durable notification rows must not be rolled back by Redis failure. */
export const invalidateResponsibilityNotificationCounts = async (organizationId: string, recipients: readonly string[]) => {
  if (recipients.length) await notificationService.invalidateCounts(organizationId, recipients).catch(() => undefined);
};
