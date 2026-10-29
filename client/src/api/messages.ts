import api from './client';
import type { MessageTrigger } from './communication';
import type { MessageStatus } from '../components/messages/channels';
import type { MessageChannelName, MessageLanguage, TemplateType } from '../components/messages/placeholders';

/**
 * What a message is about (`related`): its placeholders are filled from that record. 053 phase 1b: a `prescription` is only ever
 * sent from the prescription itself (`prescriptionsApi.send`) — the manual routes refuse it.
 */
export type RelatedType = 'appointment' | 'invoice' | 'encounter' | 'prescription';

export interface RelatedRef {
  type: RelatedType;
  id: string;
}

/** 023 contracts/endpoints.md *Messages*: the body of a preview and of a send (a template **or** a body). */
export interface ComposeInput {
  patient_id: string;
  channel: MessageChannelName;
  template_id?: string;
  /** Free text (the template's text otherwise). */
  body?: string;
  /** Free-text e-mail subject. */
  subject?: string;
  /** Fills `{{custom_message}}`; blank = no value. */
  custom_message?: string;
  related?: RelatedRef;
}

/** One channel as the dialog offers it: its recipient, the patient's consent and whether the server can send on it. */
export interface ChannelState {
  recipient: string | null;
  recipient_valid: boolean;
  consent: boolean;
  /** A provider (or the development log) is set up on the server. */
  available: boolean;
}

/** `POST /messages/preview`: never refuses for consent or placeholders — the dialog shows them and the send refuses. */
export interface MessagePreview {
  channel: MessageChannelName;
  recipient: string | null;
  recipient_valid: boolean;
  consent: Record<MessageChannelName, boolean>;
  subject: string | null;
  body: string;
  /** Placeholder names (without braces) still in the text. */
  unfilled: string[];
  length: number;
  limit: number;
  /** The template's language, or the patient's for free text. */
  language: MessageLanguage;
  template_type: TemplateType;
  template: { id: string; name: string; type: TemplateType; language: MessageLanguage } | null;
  patient_active: boolean;
  channels: Record<MessageChannelName, ChannelState>;
}

interface PersonRef {
  id: string;
  name: string;
  name_ar: string | null;
}

/** contracts/endpoints.md `Message` / `MessageRow`; `subject` and `body` are null when withheld (a doctor reading a payment message). */
export interface Message {
  id: string;
  patient: PersonRef & { patient_number: string };
  channel: MessageChannelName;
  recipient: string;
  subject: string | null;
  body: string | null;
  body_withheld: boolean;
  status: MessageStatus;
  template: { id: string; name: string } | null;
  template_type: TemplateType;
  trigger: MessageTrigger | null;
  automatic: boolean;
  sent_by: PersonRef | null;
  attempts: number;
  /** `message.skip.<reason>` / `message.fail.<reason>` (+ the provider's text) — see `reasonOf`. */
  error_message: string | null;
  related: RelatedRef | null;
  resend_of_id: string | null;
  /** 024 (FR-022): the campaign a marketing message belongs to — `null` for every other message. */
  campaign: { id: string; name: string } | null;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  failed_at: string | null;
  created_at: string;
}

export interface MessagePage {
  items: Message[];
  total: number;
  skip: number;
  take: number;
}

/** Messages Send: the rendered text, its recipient and what would stop it, for every channel at once. */
export const preview = async (input: ComposeInput): Promise<MessagePreview> => (await api.post<MessagePreview>('/messages/preview', input)).data;

/** Messages Send: 201 queued. 409 opted out / channel not set up / inactive patient; 422 unfilled placeholder, recipient, length; 429 rate limits. */
export const send = async (input: ComposeInput): Promise<Message> => (await api.post<Message>('/messages/send', input)).data;

/** Messages Read, newest first. A doctor (summary) reads own patients only (403 `message.not_own_patient`). */
export const forPatient = async (patientId: string, query: { skip?: number; take?: number } = {}): Promise<MessagePage> =>
  (await api.get<MessagePage>(`/patients/${patientId}/messages`, { params: query })).data;

/** contracts/endpoints.md `GET /messages`: every filter optional, an empty one is no filter. */
export interface MessageListQuery {
  /** `YYYY-MM-DD`, local days of the organisation, both inclusive (`date_to` before `date_from` → 422 `validation.date_order`). */
  date_from?: string;
  date_to?: string;
  status?: MessageStatus;
  channel?: MessageChannelName;
  type?: TemplateType;
  /** `true` = sent by a trigger, `false` = sent by a person. */
  automatic?: boolean;
  patient_id?: string;
  skip?: number;
  /** 1–100, default 25. */
  take?: number;
}

const clean = (query: MessageListQuery) => Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== '' && v !== null));

/** The branch's message log, newest first — Messages Read at full scope (the doctor's summary scope gets 403 `message.log_full_scope`). */
export const list = async (query: MessageListQuery = {}): Promise<MessagePage> => (await api.get<MessagePage>('/messages', { params: clean(query) })).data;

/**
 * Messages Send: a failed or skipped message queued again as a new manual message to the patient's current recipient
 * (`resend_of_id` = the original). 409 not resendable / opted out / channel not set up / inactive patient /
 * no template; 422 recipient, unfilled placeholder, length; 429 rate limits.
 */
export const resend = async (id: string): Promise<Message> => (await api.post<Message>(`/messages/${id}/resend`)).data;
