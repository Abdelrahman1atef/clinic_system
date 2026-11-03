import type { MessageStatus } from '@prisma/client';
import * as messageRepository from '../message/message.repository';

/**
 * 023 US8 (rule 22): what a delivery report reads and changes — the message rows, through the message repository (the
 * webhook module never touches Prisma itself; messages stay owned by the message module).
 */

export type ReportedMessage = messageRepository.DeliveryRow;

/** The WhatsApp messages the provider knows by this id (none for an id that is not ours). */
export const findReportedMessages = (provider_message_id: string, organization_id: string): Promise<ReportedMessage[]> =>
  messageRepository.findWhatsAppByProviderId(provider_message_id, organization_id);

/** The candidate organisation that most recently messaged this number (a STOP on the shared platform number). */
export const lastMessagedBy = (e164: string, organizationIds: readonly string[]): Promise<string | null> =>
  messageRepository.findLastWhatsAppOrganizationForPhone(e164, organizationIds);

/** E1 (MSG-07, D8): the organisation whose message the patient replied to (`context.id`). */
export const organizationOfReplied = (provider_message_id: string, organizationIds: readonly string[]): Promise<string | null> =>
  messageRepository.findOrganizationOfWhatsAppMessage(provider_message_id, organizationIds);

/** E1 (MSG-07, D8): every candidate organisation that messaged this number from the shared number since `since`. */
export const messagedSince = (e164: string, organizationIds: readonly string[], since: Date): Promise<string[]> =>
  messageRepository.findWhatsAppOrganizationsForPhoneSince(e164, organizationIds, since);

/** Moves a message `from` → `to` while it is still `from`; `false` when another change came first. */
export const moveStatus = (id: string, from: MessageStatus, to: MessageStatus, data: Parameters<typeof messageRepository.moveDeliveryStatus>[3]) =>
  messageRepository.moveDeliveryStatus(id, from, to, data);

/** The message's status now (after losing a race to another report). */
export const currentStatus = (id: string): Promise<MessageStatus | null> => messageRepository.findStatus(id);
