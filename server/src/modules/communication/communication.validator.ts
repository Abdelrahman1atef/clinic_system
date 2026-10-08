import { body, type Meta } from 'express-validator';
import type { MessageTrigger } from '@prisma/client';
import { msg } from '../../shared/validation';
import { CHANNELS, OFFSET_RANGES, TRIGGERS, TRIGGER_DEFAULTS, WINDOW_TIME, isFixedOffset } from './communication.constants';

/**
 * 023 contracts/endpoints.md *Communication settings*: HH:mm window times (the order is checked by the service on the
 * merged window), at most one entry per trigger, 1–3 distinct channels, and each trigger's offset rule — the reminders',
 * the confirmation's and the follow-up's are fixed, the invoice-issued delay is 0–1 440 minutes, the overdue delay 1–90
 * whole days (in minutes).
 */

const windowTime = (field: string) =>
  body(field)
    .optional({ values: 'null' })
    .isString()
    .withMessage(msg('validation.invalid_time', field))
    .bail()
    .matches(WINDOW_TIME)
    .withMessage(msg('validation.invalid_time', field));

/** The trigger of the automation a wildcard path such as `automations[2].offset_minutes` belongs to. */
const triggerAt = (meta: Meta): MessageTrigger | undefined => {
  const index = /^automations\[(\d+)\]/.exec(meta.path)?.[1];
  const item = index === undefined ? undefined : (meta.req.body?.automations as unknown[] | undefined)?.[Number(index)];
  const trigger = item && typeof item === 'object' ? (item as { trigger?: unknown }).trigger : undefined;
  return typeof trigger === 'string' && (TRIGGERS as readonly string[]).includes(trigger) ? (trigger as MessageTrigger) : undefined;
};

const isChannelList = (value: unknown) =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= CHANNELS.length &&
  value.every((c) => typeof c === 'string' && (CHANNELS as readonly string[]).includes(c)) &&
  new Set(value).size === value.length;

const distinctTriggers = (items: unknown[]) => {
  const triggers = items.map((i) => (i && typeof i === 'object' ? (i as { trigger?: unknown }).trigger : undefined));
  return new Set(triggers).size === triggers.length;
};

export const validateUpdateSettings = [
  windowTime('window_start'),
  windowTime('window_end'),
  // 024 (MVP v1.19 §14 rule 21): the marketing window — the same HH:mm shape; its order is checked by the service.
  windowTime('marketing_window_start'),
  windowTime('marketing_window_end'),
  body('automations')
    .optional({ values: 'null' })
    .isArray({ max: TRIGGERS.length })
    .withMessage(msg('validation.invalid_value', 'automations'))
    .bail()
    .custom((items: unknown[]) => items.every((i) => i !== null && typeof i === 'object' && !Array.isArray(i)))
    .withMessage(msg('validation.invalid_value', 'automations'))
    .bail()
    .custom(distinctTriggers)
    .withMessage(msg('communication.duplicate_trigger', 'automations')),
  body('automations.*.trigger').isIn(TRIGGERS as string[]).withMessage(msg('validation.invalid_value', 'trigger', { values: TRIGGERS.join(', ') })),
  body('automations.*.is_enabled').optional().isBoolean({ strict: true }).withMessage(msg('validation.invalid_value', 'is_enabled')),
  body('automations.*.channels').optional().custom(isChannelList).withMessage(msg('communication.channels_invalid', 'channels')),
  body('automations.*.offset_minutes')
    .optional()
    .isInt({ min: 0 })
    .withMessage(msg('validation.invalid_value', 'offset_minutes'))
    .bail()
    .custom((value, meta) => {
      const trigger = triggerAt(meta);
      return !trigger || !isFixedOffset(trigger) || Number(value) === TRIGGER_DEFAULTS[trigger].offset_minutes;
    })
    .withMessage(msg('communication.offset_fixed', 'offset_minutes'))
    .bail()
    .custom((value, meta) => {
      const trigger = triggerAt(meta);
      const range = trigger ? OFFSET_RANGES[trigger] : undefined;
      const n = Number(value);
      return !range || (n >= range.min && n <= range.max && n % range.step === 0);
    })
    .withMessage((_value, meta) => msg(OFFSET_RANGES[triggerAt(meta) as MessageTrigger]?.key ?? 'validation.invalid_value', 'offset_minutes'))
    .toInt(),
];
