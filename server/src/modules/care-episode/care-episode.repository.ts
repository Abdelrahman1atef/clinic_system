import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export type CareEpisodeParent = { type: 'appointment' | 'encounter'; id: string };
export type CareTransferKind = 'provider' | 'receptionist';

export const transaction = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(work);

export const activeTakeoverVisits = (organizationId: string, branchId: string, actorId: string, tx: Prisma.TransactionClient) => tx.careEpisode.findMany({
  where: {
    organization_id: organizationId, branch_id: branchId, status: { not: 'closed' },
    responsible_provider_id: { not: actorId }, encounter: { status: 'in_progress' },
  },
  select: {
    encounter: { select: { id: true, encounter_number: true } },
    provider: { select: { first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
  },
  orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
  take: 50,
});

export const findParentEpisode = (parent: CareEpisodeParent, organizationId: string) => prisma.careEpisode.findFirst({
  where: { organization_id: organizationId, ...(parent.type === 'appointment' ? { appointment_id: parent.id } : { encounter_id: parent.id }) },
  include: {
    provider: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    receptionist: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    encounter: { select: { status: true, encounter_number: true } },
    appointment: { select: { status: true, start_time: true } },
  },
});

export const memberWorksInBranch = async (tx: Prisma.TransactionClient, userId: string, organizationId: string, branchId: string) =>
  Boolean(await tx.user.findFirst({
    where: {
      id: userId, organization_id: organizationId, status: 'active',
      OR: [{ branch_id: branchId }, { branches: { some: { organization_id: organizationId, branch_id: branchId } } }],
    },
    select: { id: true },
  }));

export const findActiveMember = (id: string, organizationId: string) => prisma.user.findFirst({
  where: { id, organization_id: organizationId, status: 'active' }, select: { id: true },
});

export const pendingOffers = (organizationId: string, episodeId: string) => prisma.careEpisodeTransferOffer.findMany({
  where: { organization_id: organizationId, episode_id: episodeId, status: 'pending' },
  select: { id: true, kind: true, status: true, initiated_by_id: true, from_user_id: true, target_user_id: true, reason: true, reason_category: true, expected_revision: true, expires_at: true },
  orderBy: { created_at: 'asc' },
});

export const assignmentHistory = (organizationId: string, episodeId: string) => prisma.careEpisodeAssignmentHistory.findMany({
  where: { organization_id: organizationId, episode_id: episodeId },
  select: {
    id: true, mode: true, responsibility_revision: true, reason_category: true, reason: true, evidence_reference: true, created_at: true,
    actor: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    provider_before: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    provider_after: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    receptionist_before: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    receptionist_after: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
  },
  orderBy: [{ responsibility_revision: 'desc' }, { id: 'desc' }], take: 50,
});

/** `includeActor` keeps the actor in the list when they may make themselves the responsible provider (a manager who is one). */
export const assignmentTargets = (input: { organizationId: string; branchId: string; actorId: string; kind: CareTransferKind; includeActor?: boolean }) => prisma.user.findMany({
  where: {
    organization_id: input.organizationId, status: 'active',
    ...(input.includeActor ? {} : { id: { not: input.actorId } }),
    OR: [{ branch_id: input.branchId }, { branches: { some: { branch_id: input.branchId } } }],
    ...(input.kind === 'provider' ? { is_provider: true } : { user_roles: { some: { role: { slug: 'receptionist' } } } }),
  },
  select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, employee_number: true },
  orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }, { id: 'asc' }], take: 100,
});

export const transferOffersForUser = (
  actor: { id: string; organization_id: string },
  branchIds: readonly string[] | undefined,
  scope: { resolutionOnly: boolean; accept: boolean; resolve: boolean; transfer: boolean; handover: boolean },
) => prisma.careEpisodeTransferOffer.findMany({
  where: {
    organization_id: actor.organization_id,
    ...(scope.resolutionOnly && { kind: 'receptionist' as const, reason_category: 'missing_assignment', evidence_reference: { not: null } }),
    ...(branchIds && { episode: { branch_id: { in: [...branchIds] } } }),
    OR: [
      ...(scope.accept ? [{ target_user_id: actor.id }] : []),
      ...(scope.resolve ? [{ initiated_by_id: actor.id, reason_category: 'missing_assignment' }] : []),
      ...(scope.transfer ? [{ initiated_by_id: actor.id, kind: 'provider' as const }] : []),
      ...(scope.handover ? [{ initiated_by_id: actor.id, kind: 'receptionist' as const, reason_category: { not: 'missing_assignment' } }] : []),
    ],
    created_at: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
  },
  include: {
    episode: { select: { id: true, revision: true, status: true, encounter: { select: { id: true, encounter_number: true, status: true } }, appointment: { select: { id: true, start_time: true, status: true } } } },
    from_user: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    target_user: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    initiator: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
  },
  orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 100,
});

export const episodeAuthority = async (
  field: 'appointment_id' | 'encounter_id', id: string, organizationId: string, tx?: Prisma.TransactionClient,
) => {
  const db = tx ?? prisma;
  const rows = field === 'appointment_id'
    ? await db.$queryRaw<{ status: 'active' | 'assignment_required' | 'closed'; responsible_provider_id: string; responsible_receptionist_id: string | null }[]>`
      SELECT status::text AS status, responsible_provider_id, responsible_receptionist_id FROM care_episodes
      WHERE organization_id = ${organizationId}::uuid AND appointment_id = ${id}::uuid LIMIT 1`
    : await db.$queryRaw<{ status: 'active' | 'assignment_required' | 'closed'; responsible_provider_id: string; responsible_receptionist_id: string | null }[]>`
      SELECT status::text AS status, responsible_provider_id, responsible_receptionist_id FROM care_episodes
      WHERE organization_id = ${organizationId}::uuid AND encounter_id = ${id}::uuid LIMIT 1`;
  return rows[0] ?? null;
};

export const episodeAuthorityById = async (id: string, organizationId: string, tx?: Prisma.TransactionClient) => {
  const db = tx ?? prisma;
  const rows = await db.$queryRaw<{ id: string; revision: number; status: 'active' | 'assignment_required' | 'closed'; responsible_provider_id: string; responsible_receptionist_id: string | null }[]>`
    SELECT id, revision, status::text AS status, responsible_provider_id, responsible_receptionist_id
    FROM care_episodes WHERE id = ${id}::uuid AND organization_id = ${organizationId}::uuid LIMIT 1`;
  return rows[0] ?? null;
};
