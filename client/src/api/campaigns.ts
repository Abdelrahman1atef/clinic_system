import api from './client';
import type { MessageStatus } from '../components/messages/channels';
import type { MessageChannelName, MessageLanguage } from '../components/messages/placeholders';
import type {
  CampaignCancelReason, CampaignExclusion, CampaignStatusName, RecipientStatusName,
} from '../components/campaigns/campaignStatus';
import type { Filter, Page, PersonRef } from './segments';

export type { Page };

/**
 * 024 contracts/endpoints.md *Campaigns* (MVP v1.19 §14 rules 12–18): a campaign is one send of a saved segment on one
 * channel. Segmentation Write **and** Messages Send (Owner, Admin) dry-run, create and cancel; Segmentation Read lists,
 * opens and pages the recipients.
 */

export type CampaignLanguage = MessageLanguage;

/** contracts/endpoints.md `CampaignInput` `Part`: a template **or** the sender's own text (+ subject for e-mail). */
export interface PartInput {
  template_id?: string;
  body?: string;
  subject?: string;
  custom_message?: string;
}

/** contracts/endpoints.md `CampaignInput`. */
export interface CampaignInput {
  name?: string;
  channel: MessageChannelName;
  content: Partial<Record<CampaignLanguage, PartInput>>;
  /** ISO date-time; absent = now. */
  start_at?: string;
}

/** `Plan.audience`: who the segment matches now, who would receive it on the channel, and why the others would not. */
export interface Audience {
  matched: number;
  eligible: number;
  /** Only the reasons with a count, most telling first. */
  excluded: Partial<Record<CampaignExclusion, number>>;
}

/** `Rendered`: one language's text written for a sample patient, with the opt-out line (unless an approved WhatsApp template). */
export interface RenderedSample {
  subject: string | null;
  body: string;
  length: number;
  limit: number;
  /** Placeholders that would be empty. */
  unfilled: string[];
  sample_patient: PersonRef | null;
}

/** `POST /segments/:id/send-message/preview`: the dry run (+ the name the campaign would get). */
export interface Plan {
  name: string;
  channel: MessageChannelName;
  start_at: string;
  audience: Audience;
  texts: Partial<Record<CampaignLanguage, RenderedSample>>;
}

/** What a campaign keeps of each language's text when it is created (rule 12 — later edits change nothing). */
export interface ContentPart {
  template_id: string | null;
  template_name: string | null;
  subject: string | null;
  body: string;
  variables: string[];
  whatsapp_template_name: string | null;
  custom_message: string | null;
}

/** contracts/endpoints.md `Campaign`. */
export interface Campaign {
  id: string;
  name: string;
  segment: { id: string; name: string; deleted: boolean };
  channel: MessageChannelName;
  languages: CampaignLanguage[];
  content: Partial<Record<CampaignLanguage, ContentPart>>;
  status: CampaignStatusName;
  scheduled_at: string;
  started_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancelled_by: PersonRef | null;
  cancel_reason: CampaignCancelReason | null;
  matched_count: number;
  eligible_count: number;
  excluded_counts: Partial<Record<CampaignExclusion, number>>;
  released_count: number;
  created_by: PersonRef;
  created_at: string;
}

/** `GET /campaigns/:id` (and each list item): the campaign with the conditions it copied and its messages by status. */
export interface CampaignSummary extends Campaign {
  /** The segment's conditions as copied at creation (rule 12 — the segment may have changed since). */
  filters: Filter;
  messages: Record<MessageStatus, number>;
}

/** contracts/endpoints.md `RecipientRow`. */
export interface RecipientRow {
  id: string;
  patient: { id: string; patient_number: string; name: string; name_ar: string | null };
  status: RecipientStatusName;
  exclusion: CampaignExclusion | null;
  released_at: string | null;
  message: {
    id: string;
    status: MessageStatus;
    sent_at: string | null;
    delivered_at: string | null;
    read_at: string | null;
    failed_at: string | null;
    /** `message.skip.<reason>` / `message.fail.<reason>` — see `channels.ts` `reasonOf`. */
    error_message: string | null;
  } | null;
}

/** The refusal of a dry run or a creation with nobody to send to, or too many (422 `error: { audience }`). */
export interface AudienceRefusal {
  audience: Audience;
}

/** The audience a 422 `campaign.no_eligible_recipients` / `campaign.audience_too_large` carries, if any. */
export const refusedAudience = (details: unknown): Audience | null => {
  const audience = (details as Partial<AudienceRefusal> | null | undefined)?.audience;
  return audience && typeof audience === 'object' && typeof audience.matched === 'number' ? audience : null;
};

/** Segmentation Write + Messages Send: the dry run — nothing is stored. */
export const preview = async (segmentId: string, input: CampaignInput): Promise<Plan> =>
  (await api.post<Plan>(`/segments/${segmentId}/send-message/preview`, input)).data;

/** Segmentation Write + Messages Send: 201 `scheduled` (the runner starts it within a minute of its start, inside the window). */
export const create = async (segmentId: string, input: CampaignInput): Promise<Campaign> =>
  (await api.post<Campaign>(`/segments/${segmentId}/send-message`, input)).data;

export interface CampaignListQuery {
  status?: CampaignStatusName;
  skip?: number;
  take?: number;
}

/** Segmentation Read: newest first. */
export const list = async (query: CampaignListQuery = {}): Promise<Page<CampaignSummary>> =>
  (await api.get<Page<CampaignSummary>>('/campaigns', { params: { ...query, status: query.status || undefined } })).data;

/** Segmentation Read. 404 `campaign.not_found`. */
export const get = async (id: string): Promise<CampaignSummary> => (await api.get<CampaignSummary>(`/campaigns/${id}`)).data;

export interface RecipientQuery {
  status?: RecipientStatusName;
  skip?: number;
  take?: number;
}

/** Segmentation Read: by patient number, optionally of one state. */
export const recipients = async (id: string, query: RecipientQuery = {}): Promise<Page<RecipientRow>> =>
  (await api.get<Page<RecipientRow>>(`/campaigns/${id}/recipients`, { params: { ...query, status: query.status || undefined } })).data;

/** Segmentation Write + Messages Send: a scheduled or sending campaign → cancelled. 409 `campaign.not_cancellable` otherwise. */
export const cancel = async (id: string): Promise<CampaignSummary> => (await api.post<CampaignSummary>(`/campaigns/${id}/cancel`)).data;
