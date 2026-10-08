import type { MessageChannel, MessageTemplateType, Prisma } from '@prisma/client';
import { AppError, conflict, notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import { SUBJECT_LIMIT, bodyLimit, extractPlaceholders, invalidPlaceholders } from '../../shared/message-placeholders';
import * as templateRepository from './message-template.repository';
import { MESSAGE_TEMPLATE_SEED } from './message-template.seed';
import { TEMPLATE_FIELDS, type ActiveFilter, type TemplateLanguage } from './message-template.constants';

/**
 * 023 US4 (MVP v1.18 §13 MessageTemplate, rules 10 and 19, research R8): the organisation's message templates. Message
 * Templates Write (Owner, Admin) keeps them; Messages Send holders pick active ones when sending. Templates are never
 * deleted; create and update are audited by the registry (`message-templates`).
 */

export interface Actor {
  id: string;
  organization_id: string;
}

export interface ListQuery {
  type?: MessageTemplateType;
  channel?: MessageChannel;
  language?: TemplateLanguage;
  active?: ActiveFilter;
}

export type Template = templateRepository.TemplateRow;

const comboKey = (type: string, channel: string, language: string) => `${type}.${channel}.${language}`;

/** `GET /message-templates`: a caller without Message Templates Write sees active templates only, whatever it asks. */
export const listTemplates = async (organization_id: string, query: ListQuery, canManage: boolean) => {
  const active: ActiveFilter = canManage ? (query.active ?? 'true') : 'true';
  const items = await templateRepository.list({
    organization_id,
    type: query.type,
    channel: query.channel,
    language: query.language,
    is_active: active === 'all' ? undefined : active === 'true',
  });
  return { items };
};

/** A template of the caller's organisation (404 otherwise — foreign ids look absent). */
export const getTemplate = async (id: string, organization_id: string): Promise<Template> => {
  const template = await templateRepository.findById(id, organization_id);
  if (!template) throw notFound('message_template.not_found');
  return template;
};

/**
 * Rule 17 / FR-023: the template automation uses for a type and channel — the active default in `language`, else the
 * active default in the other language, else `null` (*skipped — no template*).
 */
export const findDefault = async (
  organization_id: string, type: MessageTemplateType, channel: MessageChannel, language: TemplateLanguage
): Promise<Template | null> => {
  const other: TemplateLanguage = language === 'ar' ? 'en' : 'ar';
  return (
    (await templateRepository.findDefault({ organization_id, type, channel, language })) ??
    (await templateRepository.findDefault({ organization_id, type, channel, language: other }))
  );
};

/** `<type>.<channel>.<language>` of every active default of the organisation (the settings page's `template_status`). */
export const activeDefaultKeys = async (organization_id: string): Promise<Set<string>> =>
  new Set((await templateRepository.findDefaults(organization_id)).filter((d) => d.is_active).map((d) => comboKey(d.type, d.channel, d.language)));

const refuse = (status: number, key: string, field: string, params?: Record<string, string>) =>
  new AppError(status, key, [{ field, key, ...(params ? { params } : {}) }], params);

/** Rule 10: an unknown placeholder, then one this type cannot fill — refused naming the first one, written as typed. */
const assertPlaceholders = (text: string | null, type: MessageTemplateType, field: 'body' | 'subject') => {
  if (!text) return;
  const { unknown, notAllowed } = invalidPlaceholders(text, type);
  if (unknown.length) throw refuse(422, 'message_template.placeholder_unknown', field, { placeholder: `{{${unknown[0]}}}` });
  if (notAllowed.length) throw refuse(422, 'message_template.placeholder_not_allowed', field, { placeholder: `{{${notAllowed[0]}}}` });
};

interface Candidate {
  name: string;
  type: MessageTemplateType;
  channel: MessageChannel;
  language: string;
  subject: string | null;
  body: string;
  whatsapp_template_name: string | null;
  is_default: boolean;
  is_active: boolean;
}

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : (value as string | null));

/**
 * The template as it will be stored, checked as a whole (contracts/endpoints.md *Templates* validation): a subject only
 * for e-mail (required there), the body within the channel's limit, placeholders the type can fill, an approved
 * WhatsApp name only for WhatsApp, and a default that is active (deactivating clears the default).
 */
const settle = (current: Candidate | null, input: Record<string, unknown>): Candidate => {
  const sent = (field: string) => input[field] !== undefined && input[field] !== null;
  const merged: Candidate = {
    name: sent('name') ? String(input.name).trim() : (current?.name as string),
    type: (sent('type') ? input.type : current?.type) as MessageTemplateType,
    channel: (sent('channel') ? input.channel : current?.channel) as MessageChannel,
    language: (sent('language') ? input.language : current?.language) as string,
    subject: input.subject !== undefined ? blankToNull(input.subject) : (current?.subject ?? null),
    body: sent('body') ? String(input.body) : (current?.body as string),
    whatsapp_template_name: input.whatsapp_template_name !== undefined ? blankToNull(input.whatsapp_template_name) : (current?.whatsapp_template_name ?? null),
    is_default: sent('is_default') ? Boolean(input.is_default) : (current?.is_default ?? false),
    is_active: sent('is_active') ? Boolean(input.is_active) : (current?.is_active ?? true),
  };

  if (merged.channel === 'email') {
    if (!merged.subject?.trim()) throw refuse(422, 'message_template.subject_required', 'subject');
    merged.subject = merged.subject.trim();
    if (merged.subject.length > SUBJECT_LIMIT) {
      throw new AppError(422, 'errors.validation_error', [{ field: 'subject', key: 'validation.max_length', params: { max: SUBJECT_LIMIT } }]);
    }
  } else {
    merged.subject = null;
  }

  const limit = bodyLimit(merged.channel);
  if (merged.body.length > limit) {
    throw new AppError(422, 'message.body_too_long', [{ field: 'body', key: 'message.body_too_long', params: { limit } }], { limit });
  }
  assertPlaceholders(merged.body, merged.type, 'body');
  assertPlaceholders(merged.subject, merged.type, 'subject');

  if (merged.channel !== 'whatsapp' && merged.whatsapp_template_name) {
    // A name sent with another channel is refused; one left over from a WhatsApp template whose channel changed is dropped.
    if (sent('whatsapp_template_name')) throw refuse(422, 'message_template.whatsapp_name_whatsapp_only', 'whatsapp_template_name');
    merged.whatsapp_template_name = null;
  }

  if (input.is_active === false && input.is_default !== true) merged.is_default = false;
  if (merged.is_default && !merged.is_active) throw refuse(422, 'message_template.default_requires_active', 'is_default');
  return merged;
};

const comboOf = (organization_id: string, t: Candidate): templateRepository.DefaultCombo => ({
  organization_id, type: t.type, channel: t.channel, language: t.language,
});

/** `POST /message-templates` (Message Templates Write). */
export const createTemplate = async (body: Record<string, unknown>, actor: Actor) => {
  const t = settle(null, pick(body, TEMPLATE_FIELDS));
  return templateRepository.create(
    { ...t, organization_id: actor.organization_id, variables: extractPlaceholders(t.body), created_by: actor.id, updated_by: actor.id },
    t.is_default ? comboOf(actor.organization_id, t) : null
  );
};

/** `PUT /message-templates/:id` (Message Templates Write): type and channel are fixed once a message used the template. */
export const updateTemplate = async (id: string, body: Record<string, unknown>, actor: Actor) => {
  const current = await getTemplate(id, actor.organization_id);
  const input = pick(body, TEMPLATE_FIELDS) as Record<string, unknown>;
  const changes = (field: 'type' | 'channel') => input[field] !== undefined && input[field] !== null && input[field] !== current[field];
  if ((changes('type') || changes('channel')) && (await templateRepository.countMessages(id)) > 0) throw conflict('message_template.in_use');
  const t = settle(current, input);
  const data: Prisma.MessageTemplateUncheckedUpdateInput = { ...t, variables: extractPlaceholders(t.body), updated_by: actor.id };
  return templateRepository.update(id, data, t.is_default ? comboOf(actor.organization_id, t) : null);
};

/**
 * Research R9: insert-only seeding of the default templates. A seed whose key the organisation already has is never
 * written again (the clinic's edits survive later releases); a seed is added as a non-default template when the clinic
 * already chose its own default for that type, channel and language. Returns how many templates were added.
 */
export const seedDefaultTemplates = async (organization_id: string): Promise<number> => {
  const [have, defaults] = await Promise.all([templateRepository.existingSeedKeys(organization_id), templateRepository.findDefaults(organization_id)]);
  const taken = new Set(defaults.map((d) => comboKey(d.type, d.channel, d.language)));
  const missing = MESSAGE_TEMPLATE_SEED.filter((s) => !have.has(s.seed_key));
  if (missing.length === 0) return 0;
  await templateRepository.createMany(
    missing.map((s) => ({
      organization_id,
      seed_key: s.seed_key,
      name: s.name,
      type: s.type,
      channel: s.channel,
      language: s.language,
      subject: s.subject,
      body: s.body,
      variables: extractPlaceholders(s.body),
      is_default: !taken.has(comboKey(s.type, s.channel, s.language)),
      is_active: true,
    }))
  );
  return missing.length;
};
