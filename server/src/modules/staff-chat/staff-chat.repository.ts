import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

export const transaction = <T>(callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  prisma.$transaction(callback);

const memberFields = {
  id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, staff_chat_enabled: true,
} as const;
export type Member = Prisma.UserGetPayload<{ select: typeof memberFields }>;

export const findMembers = (organization_id: string, filters: Prisma.UserWhereInput = {}) =>
  prisma.user.findMany({
    where: { ...filters, organization_id, status: 'active' },
    select: memberFields,
    orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }, { id: 'asc' }],
  });

export const clinicEnabled = async (organization_id: string) =>
  (await prisma.organization.findUnique({ where: { id: organization_id }, select: { staff_chat_enabled: true } }))?.staff_chat_enabled === true;

export const setClinic = (organization_id: string, enabled: boolean) =>
  prisma.organization.updateMany({ where: { id: organization_id, staff_chat_enabled: !enabled }, data: { staff_chat_enabled: enabled } });

export const setMember = (organization_id: string, id: string, enabled: boolean) =>
  prisma.user.updateMany({
    where: { id, organization_id, status: 'active', staff_chat_enabled: !enabled },
    data: { staff_chat_enabled: enabled },
  });

// Serialize conversation actions with clinic and member revocation; consistent user order avoids cross-chat deadlocks.
export const lockEnabledClinic = async (tx: Prisma.TransactionClient, organizationId: string) =>
  (await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM organizations WHERE id = ${organizationId}::uuid AND staff_chat_enabled FOR SHARE
  `).length === 1;

export const lockEnabledMembers = async (tx: Prisma.TransactionClient, organizationId: string, first: string, second: string) =>
  (await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users
    WHERE organization_id = ${organizationId}::uuid AND id IN (${first}::uuid, ${second}::uuid)
      AND status = 'active' AND staff_chat_enabled
    ORDER BY id FOR SHARE
  `).length === 2;

export const findPair = (tx: Prisma.TransactionClient, organization_id: string, participant_a_id: string, participant_b_id: string) =>
  tx.staffConversation.findUnique({
    where: { organization_id_participant_a_id_participant_b_id: { organization_id, participant_a_id, participant_b_id } },
    select: { id: true },
  });

// A transaction lock on the canonical pair serializes two concurrent requests to create it.
export const lockPair = (tx: Prisma.TransactionClient, organizationId: string, first: string, second: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'staff-chat:' + organizationId + ':' + first + ':' + second}, 0))`;

export const createConversation = (tx: Prisma.TransactionClient, organization_id: string, participant_a_id: string, participant_b_id: string) =>
  tx.staffConversation.create({
    data: {
      organization_id, participant_a_id, participant_b_id,
      members: { create: [participant_a_id, participant_b_id].map((user_id) => ({ user_id, organization_id })) },
    },
    select: { id: true },
  });

export const findConversation = (tx: Prisma.TransactionClient, organization_id: string, id: string, user_id: string) =>
  tx.staffConversation.findFirst({
    where: { organization_id, id, members: { some: { organization_id, user_id } } },
    select: { participant_a_id: true, participant_b_id: true },
  });

export const lockConversation = (tx: Prisma.TransactionClient, organizationId: string, conversationId: string) =>
  tx.$queryRaw`SELECT id FROM staff_conversations WHERE organization_id = ${organizationId}::uuid AND id = ${conversationId}::uuid FOR UPDATE`;

interface Conversation {
  id: string;
  peer_id: string;
  first_name: string;
  last_name: string;
  first_name_ar: string | null;
  last_name_ar: string | null;
  updated_at: Date;
  unread: number;
}

export const listConversations = (organizationId: string, userId: string, skip: number, take: number) =>
  prisma.$queryRaw<Conversation[]>`
    SELECT c.id, peer.id AS peer_id, peer.first_name, peer.last_name, peer.first_name_ar, peer.last_name_ar,
           c.updated_at,
           (SELECT COUNT(*)::integer FROM staff_messages m
            WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id
              AND m.sequence > self.last_read_sequence AND m.sender_id <> self.user_id) AS unread
    FROM staff_conversations c
    JOIN staff_conversation_members self ON self.conversation_id = c.id AND self.organization_id = c.organization_id
    JOIN users peer ON peer.id = CASE WHEN c.participant_a_id = self.user_id THEN c.participant_b_id ELSE c.participant_a_id END
      AND peer.organization_id = c.organization_id
    WHERE c.organization_id = ${organizationId}::uuid AND self.user_id = ${userId}::uuid
      AND peer.status = 'active' AND peer.staff_chat_enabled
    ORDER BY c.updated_at DESC, c.id DESC OFFSET ${skip} LIMIT ${take}
  `;

const messageFields = { id: true, sender_id: true, body: true, created_at: true } as const;
export type Message = Prisma.StaffMessageGetPayload<{ select: typeof messageFields }>;

export const findSequence = (tx: Prisma.TransactionClient, organization_id: string, conversation_id: string, id: string) =>
  tx.staffMessage.findFirst({ where: { organization_id, conversation_id, id }, select: { sequence: true } });

export const listMessages = (tx: Prisma.TransactionClient, organization_id: string, conversation_id: string, take: number, before?: bigint) =>
  tx.staffMessage.findMany({
    where: { organization_id, conversation_id, sequence: before === undefined ? undefined : { lt: before } },
    select: messageFields,
    orderBy: { sequence: 'desc' },
    take,
  });

export const findRetry = (tx: Prisma.TransactionClient, organization_id: string, conversation_id: string, sender_id: string, client_id: string) =>
  tx.staffMessage.findFirst({ where: { organization_id, conversation_id, sender_id, client_id }, select: messageFields });

export const insertMessage = async (tx: Prisma.TransactionClient, data: {
  organization_id: string; conversation_id: string; sender_id: string; client_id: string; body: string;
}) => {
  const message = await tx.staffMessage.create({ data, select: messageFields });
  await tx.staffConversation.updateMany({
    where: { organization_id: data.organization_id, id: data.conversation_id },
    data: { updated_at: message.created_at },
  });
  return message;
};

export const markRead = (tx: Prisma.TransactionClient, organization_id: string, conversation_id: string, user_id: string, sequence: bigint) =>
  tx.staffConversationMember.updateMany({
    where: { organization_id, conversation_id, user_id, last_read_sequence: { lt: sequence } },
    data: { last_read_sequence: sequence },
  });
