import type { MessageTemplate } from '../../api/message-templates';
import type { ChannelState } from '../../api/messages';
import { CHANNELS } from './channels';
import { extractPlaceholders, type MessageChannelName, type MessageLanguage, type TemplateType } from './placeholders';

/**
 * 023 contracts/ui.md *SendMessageDialog*: the dialog's choices as pure functions — which channels may be chosen (and
 * why not), which template is pre-selected, the order of the template list, and the unfilled placeholders to highlight.
 */

/** Why a channel cannot be chosen. */
export type ChannelBlock = 'not_set_up' | 'opted_out' | 'no_recipient' | 'invalid_recipient';

/** The short reason shown on a disabled channel. */
export const CHANNEL_BLOCK_KEYS: Readonly<Record<ChannelBlock, string>> = {
  not_set_up: 'messages.channel_not_set_up',
  opted_out: 'messages.channel_opted_out',
  no_recipient: 'messages.channel_no_recipient',
  invalid_recipient: 'messages.channel_invalid_recipient',
};

/** In the order the send refuses them (contracts/endpoints.md): not set up, opted out, no recipient, invalid recipient. */
export const channelBlock = (state: ChannelState | undefined): ChannelBlock | null => {
  if (!state) return null;
  if (!state.available) return 'not_set_up';
  if (!state.consent) return 'opted_out';
  if (!state.recipient) return 'no_recipient';
  if (!state.recipient_valid) return 'invalid_recipient';
  return null;
};

/** The first channel the patient can receive on, in the clinic's usual order (WhatsApp, SMS, e-mail); null when none. */
export const firstAllowedChannel = (channels: Partial<Record<MessageChannelName, ChannelState>>): MessageChannelName | null =>
  CHANNELS.find((channel) => channels[channel] !== undefined && channelBlock(channels[channel]) === null) ?? null;

/**
 * The active templates of a channel for the template list: the patient's language first; within a language the preset
 * type first, then the defaults, then by name.
 */
export const templatesFor = (templates: readonly MessageTemplate[], channel: MessageChannelName, language: MessageLanguage, type: TemplateType): MessageTemplate[] => {
  const rank = (t: MessageTemplate) => (t.language === language ? 0 : 4) + (t.type === type ? 0 : 2) + (t.is_default ? 0 : 1);
  return templates.filter((t) => t.channel === channel && t.is_active).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
};

/**
 * The template pre-selected for a type (US1 scenario 5): its default in the patient's language, else another of the
 * type in that language, else the other language's default, else any of the type; `''` (free text) when the channel
 * has none.
 */
export const pickTemplate = (templates: readonly MessageTemplate[], channel: MessageChannelName, type: TemplateType, language: MessageLanguage): string => {
  const ofType = templates.filter((t) => t.channel === channel && t.is_active && t.type === type);
  const preferences: ((t: MessageTemplate) => boolean)[] = [
    (t) => t.language === language && t.is_default,
    (t) => t.language === language,
    (t) => t.is_default,
    () => true,
  ];
  for (const prefers of preferences) {
    const found = ofType.find(prefers);
    if (found) return found.id;
  }
  return '';
};

/** Whether the template asks the sender for their own text (`{{custom_message}}` in its subject or body). */
export const usesCustomMessage = (template: Pick<MessageTemplate, 'subject' | 'body'>): boolean =>
  extractPlaceholders(`${template.subject ?? ''}\n${template.body}`).includes('custom_message');

export interface TextPart {
  text: string;
  /** A placeholder the preview could not fill — highlighted. */
  unfilled: boolean;
}

/** The rendered text cut around its unfilled placeholders (`{{name}}` left in the text by the server). */
export const splitUnfilled = (text: string, unfilled: readonly string[]): TextPart[] => {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(/\{\{([^{}]*)\}\}/g)) {
    if (!unfilled.includes(match[1].trim())) continue;
    const at = match.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at), unfilled: false });
    parts.push({ text: match[0], unfilled: true });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), unfilled: false });
  return parts;
};
