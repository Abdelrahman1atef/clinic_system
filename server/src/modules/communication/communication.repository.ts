import type { MessageChannel, MessageTrigger, Prisma } from '@prisma/client';
import prisma from '../../config/db';

const WINDOW_SELECT = { message_window_start: true, message_window_end: true } as const;
const AUTOMATION_SELECT = { trigger: true, is_enabled: true, channels: true, offset_minutes: true, enabled_at: true } as const;

export type AutomationRow = Prisma.MessageAutomationGetPayload<{ select: typeof AUTOMATION_SELECT }>;

/** 023 (MVP v1.18 §13 rule 16): the organisation's send window. */
export const findWindow = (organization_id: string) => prisma.organization.findUnique({ where: { id: organization_id }, select: WINDOW_SELECT });

/** Rule 14: the automation rows of the organisation (a trigger without a row is off). */
export const findAutomations = (organization_id: string) =>
  prisma.messageAutomation.findMany({ where: { organization_id }, select: AUTOMATION_SELECT });

export const findAutomation = (organization_id: string, trigger: MessageTrigger) =>
  prisma.messageAutomation.findUnique({ where: { organization_id_trigger: { organization_id, trigger } }, select: AUTOMATION_SELECT });

export interface AutomationWrite {
  trigger: MessageTrigger;
  is_enabled: boolean;
  channels: MessageChannel[];
  offset_minutes: number;
  enabled_at: Date | null;
}

/** `PUT /communication-settings`: the window and the named automations in one transaction (a missing row is created). */
export const saveSettings = (
  organization_id: string,
  window: { message_window_start?: string; message_window_end?: string },
  automations: AutomationWrite[]
) =>
  prisma.$transaction(async (tx) => {
    if (Object.keys(window).length > 0) await tx.organization.update({ where: { id: organization_id }, data: window });
    for (const a of automations) {
      await tx.messageAutomation.upsert({
        where: { organization_id_trigger: { organization_id, trigger: a.trigger } },
        create: { organization_id, ...a },
        update: { is_enabled: a.is_enabled, channels: a.channels, offset_minutes: a.offset_minutes, enabled_at: a.enabled_at },
      });
    }
  });

/** Research R9: insert-only; a concurrent seed is absorbed by the unique `(organization_id, trigger)`. */
export const createAutomations = (data: Prisma.MessageAutomationCreateManyInput[]) => prisma.messageAutomation.createMany({ data, skipDuplicates: true });
