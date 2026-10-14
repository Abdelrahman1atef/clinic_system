import type { LucideIcon } from 'lucide-react';
import { Mail, MessageCircle, Smartphone } from 'lucide-react';
import type { BadgeVariant } from '../ui';
import type { MessageChannelName } from './placeholders';

/**
 * 023 contracts/ui.md `components/messages/channels.ts`: what every message view shows about a channel and a status —
 * icons, label keys, badge variants, the server's channel modes and its skip / failure reason keys.
 */

/** The fallback order the clinic usually wants (WhatsApp first — the Saudi market, spec *Assumptions*). */
export const CHANNELS: readonly MessageChannelName[] = ['whatsapp', 'sms', 'email'];

export const CHANNEL_ICONS: Readonly<Record<MessageChannelName, LucideIcon>> = { whatsapp: MessageCircle, sms: Smartphone, email: Mail };

export const channelLabelKey = (channel: MessageChannelName) => `messages.channels.${channel}`;

export type MessageStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'skipped';

/** contracts/ui.md *MessageHistory*: queued info, sent primary, delivered/read success, failed danger, skipped neutral. */
export const STATUS_VARIANTS: Readonly<Record<MessageStatus, BadgeVariant>> = {
  queued: 'info',
  sent: 'primary',
  delivered: 'success',
  read: 'success',
  failed: 'danger',
  skipped: 'neutral',
};

export const statusLabelKey = (status: MessageStatus) => `messages.statuses.${status}`;

/** The statuses in their lifecycle order (the *Messages* page filter). */
export const MESSAGE_STATUSES: readonly MessageStatus[] = ['queued', 'sent', 'delivered', 'read', 'failed', 'skipped'];

/**
 * contracts/endpoints.md `POST /messages/:id/resend`: only a failed or skipped message is sent again (409
 * `message.not_resendable` otherwise) — and never a campaign message (024 FR-033: a resend would bypass the marketing
 * consent, daily-limit, window and cancel rules; 409 `message.campaign_not_resendable`).
 */
export const isResendable = (message: { status: MessageStatus; campaign?: { id: string } | null }) =>
  (message.status === 'failed' || message.status === 'skipped') && !message.campaign;

/** The server's channel modes (rule 21): a provider, the development log, or not set up. */
export type ChannelMode = 'meta' | 'http' | 'smtp' | 'log' | 'none';

export const modeLabelKey = (mode: ChannelMode) => `communication.modes.${mode}`;

/** 027: a clinic channel's own status (the clinic's *Channels* card and the console's tab). */
export const CHANNEL_STATUS_VARIANTS: Readonly<Record<'not_connected' | 'connected' | 'error' | 'disabled' | 'platform_default', BadgeVariant>> = {
  not_connected: 'neutral', connected: 'success', error: 'danger', disabled: 'neutral', platform_default: 'info',
};

export const MODE_VARIANTS: Readonly<Record<ChannelMode, BadgeVariant>> = { meta: 'success', http: 'success', smtp: 'success', log: 'warning', none: 'neutral' };

/**
 * data-model.md *Skip reason keys* / *Failure keys*: the server stores `message.skip.<reason>` or `message.fail.<reason>`
 * in `error_message`, a provider failure followed by the provider's own text. Returns the client text key and that
 * text, or `null` for an empty or unrecognised value (shown as it is by the caller).
 */
export const reasonOf = (errorMessage: string | null | undefined): { key: string; detail: string | null } | null => {
  const match = /^message\.(?:skip|fail)\.([a-z_]+)(?:[\s:—-]+([\s\S]*))?$/.exec((errorMessage ?? '').trim());
  if (!match) return null;
  return { key: `messages.reasons.${match[1]}`, detail: match[2]?.trim() || null };
};
