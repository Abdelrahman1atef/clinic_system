import { Prisma } from '@prisma/client';
import type { MessageChannel, MessageTemplateType } from '@prisma/client';
import prisma from '../../config/db';

/** contracts/endpoints.md `Template` — no organisation, no seed key, no authors. */
const TEMPLATE_SELECT = {
  id: true, name: true, type: true, channel: true, language: true, subject: true, body: true, variables: true,
  whatsapp_template_name: true, is_default: true, is_active: true, created_at: true, updated_at: true,
} satisfies Prisma.MessageTemplateSelect;

export type TemplateRow = Prisma.MessageTemplateGetPayload<{ select: typeof TEMPLATE_SELECT }>;

/** The combination a default is unique in (MVP v1.18 §13 rule 10, partial UNIQUE `message_templates_default_key`). */
export interface DefaultCombo {
  organization_id: string;
  type: MessageTemplateType;
  channel: MessageChannel;
  language: string;
}

export interface ListFilter {
  organization_id: string;
  type?: MessageTemplateType;
  channel?: MessageChannel;
  language?: string;
  /** `undefined` = active and inactive. */
  is_active?: boolean;
}

export const list = (filter: ListFilter) =>
  prisma.messageTemplate.findMany({
    where: {
      organization_id: filter.organization_id,
      ...(filter.type ? { type: filter.type } : {}),
      ...(filter.channel ? { channel: filter.channel } : {}),
      ...(filter.language ? { language: filter.language } : {}),
      ...(filter.is_active === undefined ? {} : { is_active: filter.is_active }),
    },
    select: TEMPLATE_SELECT,
    orderBy: [{ type: 'asc' }, { channel: 'asc' }, { language: 'asc' }, { is_default: 'desc' }, { name: 'asc' }, { id: 'asc' }],
  });

/** Scoped by organisation, so another clinic's id looks like a 404. */
export const findById = (id: string, organization_id: string) =>
  prisma.messageTemplate.findFirst({ where: { id, organization_id }, select: TEMPLATE_SELECT });

/** Research R8: once a message used a template, its type and channel stay. */
export const countMessages = (template_id: string) => prisma.message.count({ where: { template_id } });

const clearDefault = (tx: Prisma.TransactionClient, combo: DefaultCombo, exceptId?: string) =>
  tx.messageTemplate.updateMany({
    where: { ...combo, is_default: true, ...(exceptId ? { id: { not: exceptId } } : {}) },
    data: { is_default: false },
  });

/** Rule 10: a new default replaces the previous default of its type, channel and language in the same transaction. */
export const create = (data: Prisma.MessageTemplateUncheckedCreateInput, defaultCombo: DefaultCombo | null) =>
  prisma.$transaction(async (tx) => {
    if (defaultCombo) await clearDefault(tx, defaultCombo);
    return tx.messageTemplate.create({ data, select: TEMPLATE_SELECT });
  });

export const update = (id: string, data: Prisma.MessageTemplateUncheckedUpdateInput, defaultCombo: DefaultCombo | null) =>
  prisma.$transaction(async (tx) => {
    if (defaultCombo) await clearDefault(tx, defaultCombo, id);
    return tx.messageTemplate.update({ where: { id }, data, select: TEMPLATE_SELECT });
  });

/** The organisation's active default of a type, channel and language (automation's template, rule 17). */
export const findDefault = (combo: DefaultCombo) =>
  prisma.messageTemplate.findFirst({ where: { ...combo, is_default: true, is_active: true }, select: TEMPLATE_SELECT });

/** Every default of the organisation (active or not) — which combinations already have one. */
export const findDefaults = (organization_id: string) =>
  prisma.messageTemplate.findMany({
    where: { organization_id, is_default: true },
    select: { type: true, channel: true, language: true, is_active: true },
  });

export const existingSeedKeys = async (organization_id: string): Promise<Set<string>> => {
  const rows = await prisma.messageTemplate.findMany({ where: { organization_id, seed_key: { not: null } }, select: { seed_key: true } });
  return new Set(rows.map((r) => r.seed_key as string));
};

/** Insert-only; a concurrent seed of the same organisation is absorbed by the partial UNIQUEs (seed key, default). */
export const createMany = (data: Prisma.MessageTemplateCreateManyInput[]) => prisma.messageTemplate.createMany({ data, skipDuplicates: true });
