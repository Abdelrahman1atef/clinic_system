import api from './client';
import type { MessageChannelName, MessageLanguage } from '../components/messages/placeholders';

/** MVP v1.18 §13 rule 15: what creates an automatic message. */
export type MessageTrigger =
  | 'appointment_confirmation'
  | 'appointment_reminder_24h'
  | 'appointment_reminder_2h'
  | 'invoice_issued'
  | 'invoice_overdue'
  | 'follow_up_due';

/** How each channel is set up on the server (rule 21): `none` = not set up, skipped by automation. */
export type ChannelModes = { whatsapp: 'meta' | 'log' | 'none'; sms: 'http' | 'log' | 'none'; email: 'smtp' | 'log' | 'none' };
export type ChannelMode = ChannelModes[MessageChannelName];

export interface Automation {
  trigger: MessageTrigger;
  is_enabled: boolean;
  /** Ordered fallback list, 1–3 distinct channels. */
  channels: MessageChannelName[];
  /** The invoice-issued delay (minutes) or the overdue delay (whole days in minutes); fixed for the other triggers. */
  offset_minutes: number;
  enabled_at: string | null;
  /** Which active default templates of the trigger's type exist, per channel and language. */
  template_status: Record<MessageChannelName, Record<MessageLanguage, boolean>>;
}

/** 023 contracts/endpoints.md `Settings`. */
export interface CommunicationSettings {
  window_start: string;
  window_end: string;
  /** 024 (MVP v1.19 §14 rule 21): campaign messages are released only in this period (HH:mm, the clinic's time). */
  marketing_window_start: string;
  marketing_window_end: string;
  automations: Automation[];
  channels: ChannelModes;
}

export interface AutomationInput {
  trigger: MessageTrigger;
  is_enabled?: boolean;
  channels?: MessageChannelName[];
  offset_minutes?: number;
}

export interface CommunicationSettingsInput {
  window_start?: string;
  window_end?: string;
  /** 024: start before end (422 `communication.marketing_window_order` on `marketing_window_end` otherwise). */
  marketing_window_start?: string;
  marketing_window_end?: string;
  automations?: AutomationInput[];
}

/** Message Templates Write (Owner, Admin). */
export const getSettings = async (): Promise<CommunicationSettings> => (await api.get<CommunicationSettings>('/communication-settings')).data;

/** Named fields change; switching a trigger on starts it from now (rule 14). */
export const updateSettings = async (input: CommunicationSettingsInput): Promise<CommunicationSettings> =>
  (await api.put<CommunicationSettings>('/communication-settings', input)).data;

/** 027 (MVP v1.22 §25 P3): a clinic's own sender per channel — status and sender only, never a credential. */
export type ChannelStatus = 'not_connected' | 'connected' | 'error' | 'disabled' | 'platform_default';

export interface ClinicChannel {
  channel: MessageChannelName;
  status: ChannelStatus;
  sender: string | null;
  connection: 'embedded_signup' | 'manual' | null;
  last_error: string | null;
}

/** Offered only when the platform has Meta's Embedded Signup configured (otherwise `null`: ask support to connect). */
export interface EmbeddedSignupConfig {
  app_id: string;
  config_id: string;
  graph_version: string;
}

export interface ClinicChannels {
  items: ClinicChannel[];
  embedded_signup: EmbeddedSignupConfig | null;
}

export interface ConnectWhatsAppInput {
  code: string;
  waba_id: string;
  phone_number_id: string;
}

export const getChannels = async (): Promise<ClinicChannels> => (await api.get<ClinicChannels>('/communication/channels')).data;

export const connectWhatsApp = async (input: ConnectWhatsAppInput): Promise<ClinicChannel> =>
  (await api.post<ClinicChannel>('/communication/channels/whatsapp/connect', input)).data;
