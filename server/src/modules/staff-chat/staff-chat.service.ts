import type { Prisma } from '@prisma/client';
import { badRequest, conflict, forbidden, notFound } from '../../shared/errors';
import * as audit from '../audit/audit.service';
import { createForLockedUser, invalidateCounts } from '../notification/notification.service';
import * as repo from './staff-chat.repository';

interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
  ip_address: string | null;
  user_agent: string | null;
}

const record = (actor: Actor, action: audit.AuditEntry['action'], id: string, description: string) =>
  audit.record({
    organization_id: actor.organization_id, user_id: actor.id, branch_id: actor.branch_id,
    ip_address: actor.ip_address, user_agent: actor.user_agent, action, entity_type: 'staff_chat', entity_id: id, description,
  });

export const settings = async (actor: Actor) => {
  const [enabled, members] = await Promise.all([repo.clinicEnabled(actor.organization_id), repo.findMembers(actor.organization_id)]);
  return { enabled, members };
};

export const setClinic = async (actor: Actor, enabled: boolean) => {
  const { count } = await repo.setClinic(actor.organization_id, enabled);
  if (count) await record(actor, 'update', actor.organization_id, enabled ? 'Enabled staff chat' : 'Disabled staff chat');
  return { enabled };
};

export const setMember = async (actor: Actor, id: string, enabled: boolean) => {
  const { count } = await repo.setMember(actor.organization_id, id, enabled);
  if (!count && !(await repo.findMembers(actor.organization_id, { id })).length) throw notFound();
  if (count) await record(actor, 'update', id, enabled ? 'Granted staff chat access' : 'Revoked staff chat access');
  return { id, enabled };
};

export const contacts = async (actor: Actor) => ({
  items: (await repo.findMembers(actor.organization_id, { id: { not: actor.id }, staff_chat_enabled: true })).map((member) => ({
    id: member.id, first_name: member.first_name, last_name: member.last_name,
    first_name_ar: member.first_name_ar, last_name_ar: member.last_name_ar,
  })),
});

export const conversations = async (actor: Actor, skip: number, take: number) => ({
  items: await repo.listConversations(actor.organization_id, actor.id, skip, take),
});

const assertClinicEnabled = async (tx: Prisma.TransactionClient, actor: Actor) => {
  if (!(await repo.lockEnabledClinic(tx, actor.organization_id))) throw forbidden();
};

export const open = async (actor: Actor, memberId: string) => {
  if (memberId === actor.id) throw badRequest('staff_chat.self_conversation');
  const [first, second] = [actor.id, memberId].sort();
  const result = await repo.transaction(async (tx) => {
    await assertClinicEnabled(tx, actor);
    if (!(await repo.lockEnabledMembers(tx, actor.organization_id, first, second))) throw notFound();
    await repo.lockPair(tx, actor.organization_id, first, second);
    const existing = await repo.findPair(tx, actor.organization_id, first, second);
    if (existing) return { conversation: existing, created: false };
    return { conversation: await repo.createConversation(tx, actor.organization_id, first, second), created: true };
  });
  if (result.created) await record(actor, 'create', result.conversation.id, 'Opened a staff conversation');
  return result.conversation;
};

const participant = async (tx: Prisma.TransactionClient, actor: Actor, id: string) => {
  const conversation = await repo.findConversation(tx, actor.organization_id, id, actor.id);
  if (!conversation) throw notFound();
  await assertClinicEnabled(tx, actor);
  const { participant_a_id: first, participant_b_id: second } = conversation;
  if (!(await repo.lockEnabledMembers(tx, actor.organization_id, first, second))) throw notFound();
  return actor.id === first ? second : first;
};

export const messages = async (actor: Actor, id: string, take: number, before?: string) => {
  const data = await repo.transaction(async (tx) => {
    await participant(tx, actor, id);
    const marker = before ? await repo.findSequence(tx, actor.organization_id, id, before) : undefined;
    if (marker === null) throw notFound();
    return repo.listMessages(tx, actor.organization_id, id, take + 1, marker?.sequence);
  });
  await record(actor, 'read', id, 'Read staff conversation messages');
  const items = data.slice(0, take);
  const next_cursor = data.length > take ? items.at(-1)?.id ?? null : null;
  return { items: items.reverse(), next_cursor };
};

export interface SendInput {
  client_id: string;
  body: string;
}

export const send = async (actor: Actor, id: string, input: SendInput) => {
  const result = await repo.transaction(async (tx) => {
    const peer = await participant(tx, actor, id);
    await repo.lockConversation(tx, actor.organization_id, id);
    const existing = await repo.findRetry(tx, actor.organization_id, id, actor.id, input.client_id);
    if (existing && existing.body !== input.body) throw conflict('staff_chat.retry_conflict');
    if (existing) return { message: existing, peer, created: false };
    const message = await repo.insertMessage(tx, {
      organization_id: actor.organization_id, conversation_id: id, sender_id: actor.id,
      client_id: input.client_id, body: input.body,
    });
    await createForLockedUser(tx, peer, {
      organization_id: actor.organization_id, type: 'system',
      title_key: 'notification.staff_chat.title', body_key: 'notification.staff_chat.body', params: {},
      action_url: `/staff-chat?conversation=${id}`, event_key: `staff-chat:${message.id}`,
    });
    return { message, peer, created: true };
  });
  if (result.created) {
    await record(actor, 'create', result.message.id, 'Sent a staff message');
    await invalidateCounts(actor.organization_id, [result.peer]);
  }
  return result.message;
};

export const markRead = async (actor: Actor, id: string, messageId: string) => {
  const { count } = await repo.transaction(async (tx) => {
    await participant(tx, actor, id);
    const message = await repo.findSequence(tx, actor.organization_id, id, messageId);
    if (!message) throw notFound();
    return repo.markRead(tx, actor.organization_id, id, actor.id, message.sequence);
  });
  if (count) await record(actor, 'update', id, 'Marked staff conversation messages as read');
  return { message_id: messageId };
};
