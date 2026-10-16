import type { MessageChannel, MessageTrigger } from '@prisma/client';
import { AppError, notFound } from '../../shared/errors';
import { channelModes } from '../channel/channel.driver';
import * as auditService from '../audit/audit.service';
import * as templateService from '../message-template/message-template.service';
import * as communicationRepository from './communication.repository';
import * as entitlementService from '../entitlement/entitlement.service';
import { CHANNELS, TRIGGERS, TRIGGER_DEFAULTS, TRIGGER_FEATURE, TRIGGER_TEMPLATE_TYPE } from './communication.constants';

export { seedOrganization } from './communication.seed';

/**
 * 023 US4 (MVP v1.18 §13 rules 14 and 16, contracts/endpoints.md *Communication settings*): the organisation's send
 * window and its automation — per trigger on/off, channel order and the invoice delays. Message Templates Write (Owner,
 * Admin) changes them; the change is recorded here as a `communication_settings` update (no id in the path).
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

/** One trigger as it stands — a missing row is off, with the rule 14 channels and offset (research R9). */
export interface Automation {
  trigger: MessageTrigger;
  is_enabled: boolean;
  channels: MessageChannel[];
  offset_minutes: number;
  enabled_at: Date | null;
}

const LANGUAGES = ['ar', 'en'] as const;

/** Every trigger, in the page's order, from the stored rows. */
export const automationsOf = async (organization_id: string): Promise<Automation[]> => {
  const rows = new Map((await communicationRepository.findAutomations(organization_id)).map((r) => [r.trigger, r]));
  return TRIGGERS.map((trigger) => {
    const row = rows.get(trigger);
    if (row) return { trigger, is_enabled: row.is_enabled, channels: [...row.channels], offset_minutes: row.offset_minutes, enabled_at: row.enabled_at };
    const d = TRIGGER_DEFAULTS[trigger];
    return { trigger, is_enabled: false, channels: [...d.channels], offset_minutes: d.offset_minutes, enabled_at: null };
  });
};

/** One trigger's automation (off when there is no row) — for the scheduler. */
export const automationFor = async (organization_id: string, trigger: MessageTrigger): Promise<Automation> =>
  (await automationsOf(organization_id)).find((a) => a.trigger === trigger) as Automation;

/** The organisation's send window, `HH:mm` in the branch's time (rule 16). */
export const windowOf = async (organization_id: string) => {
  const org = await communicationRepository.findWindow(organization_id);
  if (!org) throw notFound('errors.organization_not_found');
  return { window_start: org.message_window_start, window_end: org.message_window_end };
};

/** 024 (MVP v1.19 §14 rules 16 and 21): the marketing window, `HH:mm` in the organisation's time — campaigns release inside it. */
export const marketingWindowOf = async (organization_id: string) => {
  const org = await communicationRepository.findMarketingWindow(organization_id);
  if (!org) throw notFound('errors.organization_not_found');
  return { marketing_window_start: org.marketing_window_start, marketing_window_end: org.marketing_window_end };
};

type MarketingWindow = Awaited<ReturnType<typeof marketingWindowOf>>;

/** Which active default templates exist for a trigger's type, per channel and language (the page warns about gaps). */
const templateStatus = (defaults: Set<string>, trigger: MessageTrigger) => {
  const type = TRIGGER_TEMPLATE_TYPE[trigger];
  return Object.fromEntries(
    CHANNELS.map((channel) => [channel, Object.fromEntries(LANGUAGES.map((language) => [language, defaults.has(`${type}.${channel}.${language}`)]))])
  ) as Record<MessageChannel, Record<(typeof LANGUAGES)[number], boolean>>;
};

/** `GET /communication-settings`. */
export const getSettings = async (organization_id: string) => {
  const [window, marketing, automations, defaults] = await Promise.all([
    windowOf(organization_id),
    marketingWindowOf(organization_id),
    automationsOf(organization_id),
    templateService.activeDefaultKeys(organization_id),
  ]);
  return {
    ...window,
    ...marketing,
    automations: automations.map((a) => ({ ...a, template_status: templateStatus(defaults, a.trigger) })),
    channels: await channelModes(organization_id),
  };
};

interface AutomationInput {
  trigger: MessageTrigger;
  is_enabled?: boolean;
  channels?: MessageChannel[];
  offset_minutes?: number;
}

/** The audit snapshot: the windows and each trigger's settings (not `enabled_at` — it follows `is_enabled`). */
const snapshotOf = (window: { window_start: string; window_end: string }, marketing: MarketingWindow, automations: Automation[]) => ({
  window_start: window.window_start,
  window_end: window.window_end,
  marketing_window_start: marketing.marketing_window_start,
  marketing_window_end: marketing.marketing_window_end,
  ...Object.fromEntries(automations.map((a) => [a.trigger, { is_enabled: a.is_enabled, channels: a.channels, offset_minutes: a.offset_minutes }])),
});

export interface SettingsInput {
  window_start?: string;
  window_end?: string;
  /** 024 (MVP v1.19 §14 rule 21). */
  marketing_window_start?: string;
  marketing_window_end?: string;
  automations?: AutomationInput[];
}

/**
 * `PUT /communication-settings`: named fields change, the rest stay. Each window must start before it ends (checked on
 * the merged pair — the send window, then the marketing window, 024 rule 21); switching a trigger on sets `enabled_at`
 * (rule 14 — nothing is created for marks before it), switching it off keeps it. The validator has checked shapes,
 * channels and offset ranges.
 */
export const updateSettings = async (body: SettingsInput, actor: Actor, meta: RequestMeta, now: Date = new Date()) => {
  const [window, marketing, automations] = await Promise.all([
    windowOf(actor.organization_id),
    marketingWindowOf(actor.organization_id),
    automationsOf(actor.organization_id),
  ]);
  const nextWindow = { window_start: body.window_start ?? window.window_start, window_end: body.window_end ?? window.window_end };
  if (nextWindow.window_start >= nextWindow.window_end) {
    throw new AppError(422, 'communication.window_order', [{ field: 'window_end', key: 'communication.window_order' }]);
  }
  const nextMarketing: MarketingWindow = {
    marketing_window_start: body.marketing_window_start ?? marketing.marketing_window_start,
    marketing_window_end: body.marketing_window_end ?? marketing.marketing_window_end,
  };
  if (nextMarketing.marketing_window_start >= nextMarketing.marketing_window_end) {
    throw new AppError(422, 'communication.marketing_window_order', [{ field: 'marketing_window_end', key: 'communication.marketing_window_order' }]);
  }

  const current = new Map(automations.map((a) => [a.trigger, a]));
  // 028 (§25 P33): a trigger whose sub-feature is off cannot be changed (a page save repeating it unchanged is fine).
  const { features } = await entitlementService.resolve(actor.organization_id);
  for (const input of body.automations ?? []) {
    const before = current.get(input.trigger) as Automation;
    const changed =
      (input.is_enabled !== undefined && input.is_enabled !== before.is_enabled) ||
      (input.offset_minutes !== undefined && input.offset_minutes !== before.offset_minutes) ||
      (input.channels !== undefined && input.channels.join() !== before.channels.join());
    if (changed && !features.includes(TRIGGER_FEATURE[input.trigger])) {
      throw new AppError(403, 'errors.feature_not_entitled', { code: 'feature_not_entitled' });
    }
  }
  const writes = (body.automations ?? []).map((input): communicationRepository.AutomationWrite => {
    const before = current.get(input.trigger) as Automation;
    const is_enabled = input.is_enabled ?? before.is_enabled;
    return {
      trigger: input.trigger,
      is_enabled,
      channels: input.channels ? [...input.channels] : before.channels,
      offset_minutes: input.offset_minutes ?? before.offset_minutes,
      enabled_at: is_enabled && !before.is_enabled ? now : before.enabled_at,
    };
  });

  const windowChange = {
    ...(nextWindow.window_start !== window.window_start ? { message_window_start: nextWindow.window_start } : {}),
    ...(nextWindow.window_end !== window.window_end ? { message_window_end: nextWindow.window_end } : {}),
    ...(nextMarketing.marketing_window_start !== marketing.marketing_window_start ? { marketing_window_start: nextMarketing.marketing_window_start } : {}),
    ...(nextMarketing.marketing_window_end !== marketing.marketing_window_end ? { marketing_window_end: nextMarketing.marketing_window_end } : {}),
  };
  if (Object.keys(windowChange).length > 0 || writes.length > 0) {
    await communicationRepository.saveSettings(actor.organization_id, windowChange, writes);
  }

  const after = await automationsOf(actor.organization_id);
  const changes = auditService.diff(snapshotOf(window, marketing, automations), snapshotOf(nextWindow, nextMarketing, after));
  if (changes) {
    await auditService.record({
      organization_id: actor.organization_id,
      branch_id: actor.branch_id,
      user_id: actor.id,
      action: 'update',
      entity_type: 'communication_settings',
      entity_id: actor.organization_id,
      description: auditService.describe('update', 'communication_settings', actor.organization_id),
      changes,
      ip_address: meta.ip_address,
      user_agent: meta.user_agent,
    });
  }
  return getSettings(actor.organization_id);
};
