import type { CampaignCancelReason, CampaignExclusion, CampaignRecipientStatus, CampaignStatus, MessageChannel, MessageStatus, Prisma } from '@prisma/client';
import { AppError } from '../../shared/errors';
import { CANCELLABLE_STATUSES, isCancellable } from '../../shared/campaign-status';
import { isChannelAvailable } from '../channel/channel.driver';
import { SUBJECT_LIMIT, bodyLimit, extractPlaceholders, invalidPlaceholders } from '../../shared/message-placeholders';
import { personRef, type PersonRef } from '../../shared/person';
import { pick } from '../../shared/validation';
import type { SegmentFilter } from '../../shared/segment-filters';
import * as auditService from '../audit/audit.service';
import * as messageService from '../message/message.service';
import * as segmentService from '../segment/segment.service';
import * as templateService from '../message-template/message-template.service';
import * as campaignRepository from './campaign.repository';
import {
  CAMPAIGN_ENTITY_TYPE, CAMPAIGN_INPUT_FIELDS, CAMPAIGN_LANGUAGES, CAMPAIGN_LIMITS, CAMPAIGN_PAGE_SIZE, EXCLUSION_ORDER, MESSAGE_STATUS_ORDER, NAME_MAX, PART_FIELDS,
  type CampaignLanguage,
} from './campaign.constants';

export { CAMPAIGN_LIMITS } from './campaign.constants';

/**
 * 024 US4 (MVP v1.19 §14 rules 12–14, research R7–R8; contracts/endpoints.md *Campaigns*): a campaign is one send of a
 * saved segment on one channel. `planCampaign` is the dry run — content, channel, start and audience checked in the
 * contract's order, the audience counted with the segment module's `eligibility` (the preview's numbers for the same
 * moment, SC-008) and each language's text written for a sample patient by the message module (with the opt-out line).
 * `createCampaign` stores it `scheduled` with copies of the segment's conditions and the text (§21 #8) and records a
 * `campaign` create without the text; `campaign.runner.ts` starts and sends it.
 */

export interface Actor {
  id: string;
  organization_id: string;
  branch_id: string;
}

export interface RequestMeta {
  ip_address: string | null;
  user_agent: string | null;
}

/** contracts/endpoints.md `CampaignInput` `Part`: a template **or** the sender's own text (+ subject for e-mail). */
export interface PartInput {
  template_id?: string | null;
  body?: string | null;
  subject?: string | null;
  custom_message?: string | null;
}

/** contracts/endpoints.md `CampaignInput`. */
export interface CampaignInput {
  name?: string | null;
  channel: MessageChannel;
  content: Partial<Record<CampaignLanguage, PartInput>>;
  /** ISO date-time; absent = now. */
  start_at?: string | null;
}

type CampaignText = messageService.CampaignText;
type CampaignContent = messageService.CampaignContent;
type Exclusions = Partial<Record<CampaignExclusion, number>>;

/** contracts/endpoints.md `Plan.audience`. */
export interface Audience {
  matched: number;
  eligible: number;
  excluded: Exclusions;
}

/** contracts/endpoints.md `Rendered`. */
export interface RenderedSample {
  subject: string | null;
  body: string;
  length: number;
  limit: number;
  unfilled: string[];
  sample_patient: PersonRef | null;
}

/** contracts/endpoints.md `Plan` (+ the name the campaign would get). */
export interface Plan {
  name: string;
  channel: MessageChannel;
  start_at: string;
  audience: Audience;
  texts: Partial<Record<CampaignLanguage, RenderedSample>>;
}

const DAY_MS = 86_400_000;

const refuse = (status: number, key: string, field: string, params?: Record<string, string | number>) =>
  new AppError(status, key, [{ field, key, ...(params ? { params } : {}) }], params);

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const filled = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/** Exclusion counts in the most telling order, zero counts left out. */
const ordered = (counts: Exclusions): Exclusions =>
  Object.fromEntries(EXCLUSION_ORDER.filter((reason) => (counts[reason] ?? 0) > 0).map((reason) => [reason, counts[reason] as number]));

/** The parts a request sent (`ar` then `en`; an unknown language is ignored), each reduced to its four fields. */
const partsOf = (input: CampaignInput): [CampaignLanguage, PartInput][] =>
  CAMPAIGN_LANGUAGES.flatMap((language) => {
    const part = isObject(input.content) ? input.content[language] : undefined;
    return isObject(part) ? [[language, pick(part, PART_FIELDS) as PartInput] as [CampaignLanguage, PartInput]] : [];
  });

/** Rule 12: the default name — the segment's and the clinic's date, within 120 characters. */
const defaultName = (segmentName: string, today: string): string => {
  const suffix = ` — ${today}`;
  return `${segmentName.slice(0, NAME_MAX - suffix.length).trim()}${suffix}`;
};

/** The first placeholder a marketing text may not use (unknown, or not one of the common ones) — rule 13. */
const forbiddenPlaceholder = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const { unknown, notAllowed } = invalidPlaceholders(value, 'marketing');
  const all = [...unknown, ...notAllowed];
  return extractPlaceholders(value).find((name) => all.includes(name)) ?? null;
};

/**
 * Rule 12 / research R7: each language's text as the campaign keeps it — a template's subject, body, variables and
 * approved WhatsApp name (its language and channel must match, it must be an active `marketing` template), or the
 * sender's own text; then the placeholder and subject checks. Refusals in the contract's order across the parts: 404
 * template, 422 `template_invalid`, 422 `placeholder_not_allowed`, 422 `subject_required`.
 */
const contentOf = async (parts: [CampaignLanguage, PartInput][], channel: MessageChannel, organization_id: string): Promise<CampaignContent> => {
  const templates = new Map<CampaignLanguage, templateService.Template>();
  for (const [language, part] of parts) {
    if (filled(part.template_id)) templates.set(language, await templateService.getTemplate(part.template_id, organization_id));
  }
  for (const [language, template] of templates) {
    if (!template.is_active || template.type !== 'marketing' || template.channel !== channel || template.language !== language) {
      throw refuse(422, 'campaign.template_invalid', `content.${language}.template_id`);
    }
  }

  const content: CampaignContent = {};
  for (const [language, part] of parts) {
    const template = templates.get(language);
    const custom = text(part.custom_message)?.trim() || null;
    content[language] = template
      ? {
          template_id: template.id,
          template_name: template.name,
          subject: channel === 'email' ? template.subject : null,
          body: template.body,
          variables: [...template.variables],
          whatsapp_template_name: channel === 'whatsapp' ? template.whatsapp_template_name : null,
          custom_message: custom,
        }
      : {
          template_id: null,
          template_name: null,
          subject: channel === 'email' ? (text(part.subject)?.trim() || null) : null,
          body: text(part.body) ?? '',
          variables: extractPlaceholders(text(part.body) ?? ''),
          whatsapp_template_name: null,
          custom_message: custom,
        };
  }

  for (const [language, copy] of Object.entries(content) as [CampaignLanguage, CampaignText][]) {
    const own = copy.template_id === null;
    for (const [value, field] of [[copy.subject, 'subject'], [copy.body, 'body']] as const) {
      const name = forbiddenPlaceholder(value);
      if (name) throw refuse(422, 'campaign.placeholder_not_allowed', `content.${language}.${own ? field : 'template_id'}`, { placeholder: `{{${name}}}` });
    }
  }
  if (channel === 'email') {
    for (const [language, copy] of Object.entries(content) as [CampaignLanguage, CampaignText][]) {
      if (!filled(copy.subject)) throw refuse(422, 'campaign.subject_required', `content.${language}.${copy.template_id ? 'template_id' : 'subject'}`);
    }
  }
  return content;
};

/** Rule 12: now (absent), or a time after now and at most `MAX_START_DAYS` ahead. */
const startOf = (start_at: string | null | undefined, now: Date): Date => {
  if (!start_at) return now;
  const start = new Date(start_at);
  if (Number.isNaN(start.getTime()) || start.getTime() <= now.getTime() || start.getTime() > now.getTime() + CAMPAIGN_LIMITS.MAX_START_DAYS * DAY_MS) {
    throw refuse(422, 'campaign.start_invalid', 'start_at');
  }
  return start;
};

/**
 * Research R4 (rule 14): the matched patients and, on the channel, the eligible ones (by patient number) and why the
 * others are excluded — the segment module's own rule, so the dry run, the preview and the start agree for one moment.
 */
const audienceOf = (candidates: readonly segmentService.MarketingCandidate[], channel: MessageChannel) => {
  const eligible: segmentService.MarketingCandidate[] = [];
  const excluded: Exclusions = {};
  for (const candidate of candidates) {
    const verdict = segmentService.eligibility(candidate, channel);
    if (verdict.eligible) eligible.push(candidate);
    else excluded[verdict.exclusion] = (excluded[verdict.exclusion] ?? 0) + 1;
  }
  return { eligible, audience: { matched: candidates.length, eligible: eligible.length, excluded: ordered(excluded) } satisfies Audience };
};

interface Planned {
  plan: Plan;
  segment: { id: string; name: string; filter: SegmentFilter };
  content: CampaignContent;
  start: Date;
}

const plan = async (segment_id: string, input: CampaignInput, actor: Actor, now: Date): Promise<Planned> => {
  const segment = await segmentService.segmentForCampaign(segment_id, actor.organization_id);
  const channel = input.channel;
  if (!(await isChannelAvailable(actor.organization_id, channel))) throw new AppError(409, 'message.channel_unavailable', undefined, { channel });
  const content = await contentOf(partsOf(input), channel, actor.organization_id);
  const start = startOf(input.start_at, now);

  const ctx = await segmentService.contextOf(actor.organization_id, now);
  const { eligible, audience } = audienceOf(await segmentService.candidatesIn(ctx, segment.filter, { marketingOnly: false }), channel);

  // FR-011: each language written for the first eligible patient who would receive it (else the first eligible one).
  const texts: Plan['texts'] = {};
  const limit = bodyLimit(channel);
  for (const [language, part] of Object.entries(content) as [CampaignLanguage, CampaignText][]) {
    const sample = eligible.find((c) => messageService.partLanguageFor(c.preferred_language, content) === language) ?? eligible[0];
    if (!sample) continue;
    const rendered = await messageService.previewCampaignText({ organization_id: actor.organization_id, patient_id: sample.id, channel, part, language }, now);
    if (!rendered) continue;
    if (rendered.body.length > limit) {
      throw refuse(422, 'campaign.body_too_long', `content.${language}.${part.template_id ? 'custom_message' : 'body'}`, { language, limit });
    }
    texts[language] = {
      subject: rendered.subject?.slice(0, SUBJECT_LIMIT) ?? null,
      body: rendered.body,
      length: rendered.body.length,
      limit,
      unfilled: rendered.unfilled,
      sample_patient: rendered.patient,
    };
  }

  // Rules 12 and 14 (D14): the audience refusals carry the audience, so the dialog still shows who is excluded and why.
  if (audience.eligible === 0) throw new AppError(422, 'campaign.no_eligible_recipients', { audience });
  const max = CAMPAIGN_LIMITS.MAX_RECIPIENTS;
  if (audience.eligible > max) throw new AppError(422, 'campaign.audience_too_large', { audience }, { max });

  const name = text(input.name)?.trim() || defaultName(segment.name, ctx.today);
  return { plan: { name, channel, start_at: start.toISOString(), audience, texts }, segment, content, start };
};

/** The writable fields of a request (no mass assignment): name, channel, content, start. */
export const inputOf = (body: Record<string, unknown>): CampaignInput => pick(body, CAMPAIGN_INPUT_FIELDS) as unknown as CampaignInput;

/** `POST /segments/:id/send-message/preview` (Segmentation Write + Messages Send): the dry run; nothing is stored or recorded. */
export const planCampaign = async (segment_id: string, input: CampaignInput, actor: Actor, now: Date = new Date()): Promise<Plan> =>
  (await plan(segment_id, input, actor, now)).plan;

/** contracts/endpoints.md `Campaign`. */
export interface Campaign {
  id: string;
  name: string;
  segment: { id: string; name: string; deleted: boolean };
  channel: MessageChannel;
  languages: CampaignLanguage[];
  content: CampaignContent;
  status: CampaignStatus;
  scheduled_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  cancelled_by: PersonRef | null;
  cancel_reason: CampaignCancelReason | null;
  matched_count: number;
  eligible_count: number;
  excluded_counts: Exclusions;
  released_count: number;
  created_by: PersonRef;
  created_at: Date;
}

export const presentCampaign = (row: campaignRepository.CampaignRow): Campaign => {
  const content = (isObject(row.content) ? row.content : {}) as CampaignContent;
  return {
    id: row.id,
    name: row.name,
    segment: { id: row.segment.id, name: row.segment.name, deleted: row.segment.deleted_at !== null },
    channel: row.channel,
    languages: CAMPAIGN_LANGUAGES.filter((language) => content[language]),
    content,
    status: row.status,
    scheduled_at: row.scheduled_at,
    started_at: row.started_at,
    completed_at: row.completed_at,
    cancelled_at: row.cancelled_at,
    cancelled_by: row.canceller ? personRef(row.canceller) : null,
    cancel_reason: row.cancel_reason,
    matched_count: row.matched_count,
    eligible_count: row.eligible_count,
    excluded_counts: ordered((isObject(row.excluded_counts) ? row.excluded_counts : {}) as Exclusions),
    released_count: row._count.recipients,
    created_by: personRef(row.creator),
    created_at: row.created_at,
  };
};

/**
 * `POST /segments/:id/send-message` (Segmentation Write + Messages Send): the dry run's checks, then the campaign stored
 * `scheduled` at its start with copies of the segment's conditions and of the text (rule 12 — later edits change neither).
 * Recorded here as a `campaign` create — name, segment, channel, languages, start and eligible count, never the text
 * (`send-message` is `selfAudited`). The runner picks it up within a minute of its start, inside the marketing window.
 */
export const createCampaign = async (segment_id: string, input: CampaignInput, actor: Actor, meta: RequestMeta, now: Date = new Date()): Promise<Campaign> => {
  const planned = await plan(segment_id, input, actor, now);
  const row = await campaignRepository.create({
    organization_id: actor.organization_id,
    segment_id: planned.segment.id,
    name: planned.plan.name,
    filters: planned.segment.filter as unknown as Prisma.InputJsonValue,
    channel: planned.plan.channel,
    content: planned.content as unknown as Prisma.InputJsonValue,
    scheduled_at: planned.start,
    created_by: actor.id,
  });
  const campaign = presentCampaign(row);
  const after = {
    name: campaign.name,
    segment_id: campaign.segment.id,
    channel: campaign.channel,
    languages: campaign.languages,
    scheduled_at: campaign.scheduled_at.toISOString(),
    eligible: planned.plan.audience.eligible,
  };
  await auditService.record({
    organization_id: actor.organization_id,
    branch_id: actor.branch_id,
    user_id: actor.id,
    action: 'create',
    entity_type: CAMPAIGN_ENTITY_TYPE,
    entity_id: campaign.id,
    description: auditService.describe('create', CAMPAIGN_ENTITY_TYPE, campaign.id),
    changes: Object.fromEntries(Object.entries(after).map(([key, value]) => [key, { before: null, after: value }])),
    ip_address: meta.ip_address,
    user_agent: meta.user_agent,
  });
  return campaign;
};

/** 404 before anything else (contracts/endpoints.md): the route checks the segment before the body's shapes. */
export const assertSegment = async (segment_id: string, organization_id: string): Promise<void> => {
  await segmentService.segmentForCampaign(segment_id, organization_id);
};

// ---- US5: following and stopping a campaign (FR-019, FR-020; research R13) ------------------------------------------

/** contracts/endpoints.md `GET /campaigns/:id` `messages`: the campaign's messages by status (every status, 0 when none). */
export type MessageCounts = Record<MessageStatus, number>;

/**
 * A campaign as the list and the detail give it: `Campaign` + the conditions it copied from the segment when it was
 * created (rule 12 — the campaign page words them; the segment may have been edited or deleted since) + its messages by
 * status.
 */
export interface CampaignSummary extends Campaign {
  filters: SegmentFilter;
  messages: MessageCounts;
}

const notFound = () => new AppError(404, 'campaign.not_found');

const emptyCounts = (): MessageCounts => Object.fromEntries(MESSAGE_STATUS_ORDER.map((status) => [status, 0])) as MessageCounts;

/** Each campaign's messages by status — one query for any number of campaigns. */
const countsOf = async (ids: readonly string[]): Promise<Map<string, MessageCounts>> => {
  const counts = new Map(ids.map((id) => [id, emptyCounts()]));
  for (const row of await campaignRepository.messageCounts(ids)) {
    const of = counts.get(row.campaign_id);
    if (of) of[row.status] = row.count;
  }
  return counts;
};

const summarise = async (rows: readonly campaignRepository.CampaignRow[]): Promise<CampaignSummary[]> => {
  const counts = await countsOf(rows.map((r) => r.id));
  return rows.map((row) => ({
    ...presentCampaign(row),
    filters: (isObject(row.filters) ? row.filters : { logic: 'AND', conditions: [] }) as unknown as SegmentFilter,
    messages: counts.get(row.id) ?? emptyCounts(),
  }));
};

const summaryOrThrow = async (id: string, organization_id: string): Promise<CampaignSummary> => {
  const row = await campaignRepository.findById(id, organization_id);
  if (!row) throw notFound();
  return (await summarise([row]))[0];
};

export interface ListQuery {
  status?: CampaignStatus;
  skip?: number;
  take?: number;
}

/** `GET /campaigns` (Segmentation Read): the organisation's campaigns newest first, each with its messages by status. */
export const listCampaigns = async (organization_id: string, query: ListQuery = {}) => {
  const skip = query.skip ?? 0;
  const take = query.take ?? CAMPAIGN_PAGE_SIZE;
  const [rows, total] = await campaignRepository.list(organization_id, { status: query.status, skip, take });
  return { items: await summarise(rows), total, skip, take };
};

/** `GET /campaigns/:id` (Segmentation Read): the campaign, its counts and its messages by status (FR-020). */
export const getCampaign = (id: string, organization_id: string): Promise<CampaignSummary> => summaryOrThrow(id, organization_id);

/** contracts/endpoints.md `RecipientRow`. */
export interface RecipientRow {
  id: string;
  patient: { id: string; patient_number: string; name: string; name_ar: string | null };
  status: CampaignRecipientStatus;
  exclusion: CampaignExclusion | null;
  released_at: Date | null;
  message: {
    id: string;
    status: MessageStatus;
    sent_at: Date | null;
    delivered_at: Date | null;
    read_at: Date | null;
    failed_at: Date | null;
    error_message: string | null;
  } | null;
}

const joinName = (parts: readonly (string | null | undefined)[]) =>
  parts
    .map((p) => p?.trim())
    .filter(Boolean)
    .join(' ');

const presentRecipient = (r: campaignRepository.RecipientRow): RecipientRow => ({
  id: r.id,
  patient: {
    id: r.patient.id,
    patient_number: r.patient.patient_number,
    name: joinName([r.patient.first_name, r.patient.middle_name, r.patient.last_name]),
    name_ar: joinName([r.patient.first_name_ar, r.patient.middle_name_ar, r.patient.last_name_ar]) || null,
  },
  status: r.status,
  exclusion: r.exclusion,
  released_at: r.released_at,
  message: r.message
    ? {
        id: r.message.id,
        status: r.message.status,
        sent_at: r.message.sent_at,
        delivered_at: r.message.delivered_at,
        read_at: r.message.read_at,
        failed_at: r.message.failed_at,
        error_message: r.message.error_message,
      }
    : null,
});

export interface RecipientQuery {
  status?: CampaignRecipientStatus;
  skip?: number;
  take?: number;
}

/** `GET /campaigns/:id/recipients` (Segmentation Read): by patient number, optionally of one state, with their message. */
export const listRecipients = async (id: string, organization_id: string, query: RecipientQuery = {}) => {
  if (!(await campaignRepository.findById(id, organization_id))) throw notFound();
  const skip = query.skip ?? 0;
  const take = query.take ?? CAMPAIGN_PAGE_SIZE;
  const [rows, total] = await campaignRepository.recipients(id, { status: query.status, skip, take });
  return { items: rows.map(presentRecipient), total, skip, take };
};

/**
 * `POST /campaigns/:id/cancel` (Segmentation Write + Messages Send; rule 18, research R13): a scheduled or sending campaign
 * is cancelled by the user — one conditional update, so a runner starting or completing it at that moment cannot also
 * move it (409 then, as for a campaign already completed or cancelled). Its pending recipients stay pending (never
 * released — the runner releases only for sending campaigns) and its queued messages are skipped by the worker (§21 #9).
 * Recorded by the audit middleware (registry `campaigns`, an update with the diff).
 */
/** 027: the platform cancelled the clinic — every scheduled or sending campaign of the organisation ends. */
export const cancelAllForOrganization = (organization_id: string, now: Date = new Date()): Promise<number> =>
  campaignRepository.cancelAllForOrganization(organization_id, now);

export const cancelCampaign = async (id: string, actor: Actor, now: Date = new Date()): Promise<CampaignSummary> => {
  const row = await campaignRepository.findById(id, actor.organization_id);
  if (!row) throw notFound();
  if (!isCancellable(row.status) || !(await campaignRepository.cancelByUser(id, actor.organization_id, actor.id, now, CANCELLABLE_STATUSES))) {
    throw new AppError(409, 'campaign.not_cancellable');
  }
  return summaryOrThrow(id, actor.organization_id);
};
