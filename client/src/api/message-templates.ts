import api from './client';
import type { MessageChannelName, MessageLanguage, TemplateType } from '../components/messages/placeholders';

/** 023 contracts/endpoints.md `Template` (MVP v1.18 §13 MessageTemplate). `variables` is derived from the body by the server. */
export interface MessageTemplate {
  id: string;
  name: string;
  type: TemplateType;
  channel: MessageChannelName;
  language: MessageLanguage;
  /** E-mail only. */
  subject: string | null;
  body: string;
  variables: string[];
  /** The provider-approved WhatsApp template (WhatsApp only, rule 21). */
  whatsapp_template_name: string | null;
  is_default: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MessageTemplateInput {
  name?: string;
  type?: TemplateType;
  channel?: MessageChannelName;
  language?: MessageLanguage;
  subject?: string | null;
  body?: string;
  whatsapp_template_name?: string | null;
  is_default?: boolean;
  is_active?: boolean;
}

export interface MessageTemplateQuery {
  type?: TemplateType;
  channel?: MessageChannelName;
  language?: MessageLanguage;
  /** Message Templates Write holders may ask for `all` or `false`; everyone else always gets active templates. */
  active?: 'true' | 'false' | 'all';
}

/** Messages Send or Message Templates Write. */
export const list = async (query: MessageTemplateQuery = {}): Promise<MessageTemplate[]> =>
  (await api.get<{ items: MessageTemplate[] }>('/message-templates', { params: query })).data.items;

export const get = async (id: string): Promise<MessageTemplate> => (await api.get<MessageTemplate>(`/message-templates/${id}`)).data;

/** Message Templates Write (Owner, Admin). 422 names a refused placeholder; making it the default replaces the previous one. */
export const create = async (input: MessageTemplateInput): Promise<MessageTemplate> => (await api.post<MessageTemplate>('/message-templates', input)).data;

/** 409 `message_template.in_use` when the type or channel changes after a message used the template. */
export const update = async (id: string, input: MessageTemplateInput): Promise<MessageTemplate> =>
  (await api.put<MessageTemplate>(`/message-templates/${id}`, input)).data;
