import type { MessageTemplate } from '../../api/message-templates';
import type { CampaignInput, PartInput } from '../../api/campaigns';
import { localToday } from '../../utils/date';
import { usesCustomMessage } from '../messages/send';
import { extractPlaceholders, type MessageChannelName, type MessageLanguage } from '../messages/placeholders';

/**
 * 024 contracts/ui.md *CampaignDialog* (MVP v1.19 §14 rules 12–13): the dialog's choices as pure functions — the default
 * name, the marketing templates offered per channel and language (the default pre-selected), each language part as the
 * request sends it, whether it is complete, and the *Later* start window.
 */

/** Rule 12: a campaign's name. */
export const NAME_MAX = 120;
/** Rule 12: a part's custom message. */
export const CUSTOM_MESSAGE_MAX = 1_000;
/** Rule 12 (D13): how far ahead a campaign may start. */
export const MAX_START_DAYS = 30;

/** The languages a campaign is written in, in the order the dialog shows them. */
export const CAMPAIGN_LANGUAGES: readonly MessageLanguage[] = ['ar', 'en'];

/** A part's choice: a template id, the sender's own text, or not this language. */
export const OWN_TEXT = '__own__';
export const NOT_SENT = '__none__';

export interface PartDraft {
  /** A template id, `OWN_TEXT` or `NOT_SENT`. */
  choice: string;
  body: string;
  subject: string;
  custom: string;
}

export const emptyPart = (choice: string): PartDraft => ({ choice, body: '', subject: '', custom: '' });

/** Rule 12: the server's default name — the segment's and the date, within 120 characters. */
export const defaultCampaignName = (segmentName: string, today: string = localToday()): string => {
  const suffix = ` — ${today}`;
  return `${segmentName.slice(0, NAME_MAX - suffix.length).trim()}${suffix}`;
};

/** Rule 13: the active marketing templates of a channel and language — the default first, then by name. */
export const marketingTemplatesFor = (templates: readonly MessageTemplate[], channel: MessageChannelName, language: MessageLanguage): MessageTemplate[] =>
  templates
    .filter((t) => t.type === 'marketing' && t.is_active && t.channel === channel && t.language === language)
    .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name));

/** The choice pre-selected for a language on a channel: its default marketing template (else the first), else own text. */
export const defaultChoice = (templates: readonly MessageTemplate[], channel: MessageChannelName, language: MessageLanguage): string =>
  marketingTemplatesFor(templates, channel, language)[0]?.id ?? OWN_TEXT;

/** Whether the part asks the sender for their offer (`{{custom_message}}` in the template, or in their own text). */
export const partUsesCustom = (part: PartDraft, template: MessageTemplate | null, email: boolean): boolean =>
  template
    ? usesCustomMessage(template)
    : extractPlaceholders(`${email ? part.subject : ''}\n${part.body}`).includes('custom_message');

/** The part as the request sends it (`null` for a language not sent). */
export const partInputOf = (part: PartDraft, template: MessageTemplate | null, email: boolean): PartInput | null => {
  if (part.choice === NOT_SENT) return null;
  const custom = partUsesCustom(part, template, email) && part.custom.trim() !== '' ? { custom_message: part.custom } : {};
  if (template) return { template_id: template.id, ...custom };
  return { body: part.body, ...(email ? { subject: part.subject } : {}), ...custom };
};

/** Enough to ask for a dry run: a template, or own text with a body (and a subject for e-mail). */
export const partReady = (part: PartDraft, template: MessageTemplate | null, email: boolean): boolean => {
  if (part.choice === NOT_SENT) return true;
  if (template) return true;
  return part.body.trim() !== '' && (!email || part.subject.trim() !== '');
};

/** Ready to send: as above, and the offer typed when the text has a place for it. */
export const partComplete = (part: PartDraft, template: MessageTemplate | null, email: boolean): boolean =>
  partReady(part, template, email) && (part.choice === NOT_SENT || !partUsesCustom(part, template, email) || part.custom.trim() !== '');

const pad = (n: number) => String(n).padStart(2, '0');

/** A `datetime-local` value (`YYYY-MM-DDTHH:mm`, the device's time). */
export const toLocalInput = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** *Later*'s first suggestion: tomorrow at 10:00 (inside the default marketing window). */
export const suggestedStart = (now: Date = new Date()): string => {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(10, 0, 0, 0);
  return toLocalInput(d);
};

/** Rule 12: after now and at most 30 days ahead; the ISO instant, or `null` when the value is not usable. */
export const startIso = (value: string, now: Date = new Date()): string | null => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const at = new Date(value);
  const ms = at.getTime();
  if (Number.isNaN(ms) || ms <= now.getTime() || ms > now.getTime() + MAX_START_DAYS * 86_400_000) return null;
  return at.toISOString();
};

/** The dry run's body: channel, the parts sent and the start (no name — it changes only what the campaign is called). */
export const previewInputOf = (
  channel: MessageChannelName,
  parts: Partial<Record<MessageLanguage, PartInput | null>>,
  start_at: string | null
): CampaignInput => ({
  channel,
  content: Object.fromEntries(CAMPAIGN_LANGUAGES.flatMap((lang) => (parts[lang] ? [[lang, parts[lang]]] : []))) as CampaignInput['content'],
  ...(start_at ? { start_at } : {}),
});
