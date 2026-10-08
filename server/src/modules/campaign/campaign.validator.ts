import { body, checkExact, query } from 'express-validator';
import { CAMPAIGN_STATUSES, RECIPIENT_STATUSES } from '../../shared/campaign-status';
import { BODY_LIMITS, SUBJECT_LIMIT } from '../../shared/message-placeholders';
import { msg, pagination, uuidParam } from '../../shared/validation';
import { MESSAGE_CHANNELS } from '../message/message.constants';
import { CAMPAIGN_LANGUAGES, CAMPAIGN_LIMITS, NAME_MAX, type CampaignLanguage } from './campaign.constants';

/**
 * 024 contracts/endpoints.md `CampaignInput` (MVP v1.19 §14 rule 12): the shapes of a dry run or a creation — the 422
 * group of the contract's refusal order. What depends on stored records or on the moment (the channel set up on the
 * server, the template's state, type, channel and language, the placeholders, the e-mail subject, the start window, the
 * length with the opt-out line, the audience) is checked by the service after these.
 */

const LONGEST_BODY = Math.max(...Object.values(BODY_LIMITS));

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const hasText = (value: unknown) => typeof value === 'string' && value.trim() !== '';

/** Not trimmed: line breaks are part of the message. */
const textField = (path: string, label: string, max: number) =>
  body(path)
    .optional({ values: 'null' })
    .isString()
    .withMessage(msg('validation.invalid_value', label))
    .bail()
    .isLength({ max })
    .withMessage(msg('validation.max_length', label, { max }));

/** One language: a template **or** a text (`campaign.part_required` on `content.<language>`), each field's shape. */
const part = (language: CampaignLanguage) => {
  const path = `content.${language}`;
  return [
    body(path)
      .optional({ values: 'null' })
      .custom((value: unknown) => isObject(value) && (hasText(value.template_id) || hasText(value.body)))
      .withMessage(msg('campaign.part_required', 'content')),
    body(`${path}.template_id`).optional({ values: 'falsy' }).isUUID().withMessage(msg('validation.invalid_uuid', 'template_id')),
    textField(`${path}.body`, 'body', LONGEST_BODY),
    textField(`${path}.subject`, 'subject', SUBJECT_LIMIT),
    // The limit is read when the request comes (CAMPAIGN_LIMITS — a test may lower it).
    body(`${path}.custom_message`)
      .optional({ values: 'null' })
      .isString()
      .withMessage(msg('validation.invalid_value', 'custom_message'))
      .bail()
      .custom((value: string) => value.length <= CAMPAIGN_LIMITS.CUSTOM_MESSAGE_MAX)
      .withMessage(() => msg('validation.max_length', 'custom_message', { max: CAMPAIGN_LIMITS.CUSTOM_MESSAGE_MAX })),
  ];
};

/** `POST /segments/:id/send-message[/preview]`: the segment id (checked before the body — a 404 answers first). */
export const validateSegmentParam = [uuidParam('id')];

/** `CampaignInput`: `{ name?, channel, content: { ar?, en? }, start_at? }`. */
export const validateCampaignInput = [
  body('name')
    .optional({ values: 'null' })
    .isString()
    .withMessage(msg('validation.invalid_value', 'name'))
    .bail()
    .trim()
    .isLength({ max: NAME_MAX })
    .withMessage(msg('validation.max_length', 'name', { max: NAME_MAX })),
  body('channel')
    .exists({ values: 'falsy' })
    .withMessage(msg('validation.required', 'channel'))
    .bail()
    .isIn(MESSAGE_CHANNELS as string[])
    .withMessage(msg('validation.invalid_value', 'channel', { values: MESSAGE_CHANNELS.join(', ') })),
  body('content')
    .custom((value: unknown) => isObject(value) && CAMPAIGN_LANGUAGES.some((language) => isObject(value[language])))
    .withMessage(msg('campaign.content_required', 'content')),
  ...CAMPAIGN_LANGUAGES.flatMap(part),
  body('start_at').optional({ values: 'falsy' }).isISO8601().withMessage(msg('validation.invalid_date', 'start_at')),
];

// ---- US5: following and stopping (contracts/endpoints.md *Campaigns*) -------------------------------------------------

const statusQuery = (values: readonly string[]) =>
  query('status')
    .optional({ values: 'falsy' })
    .isIn(values as string[])
    .withMessage(msg('validation.invalid_value', 'status', { values: values.join(', ') }));

/** `GET /campaigns`: `status`, `skip`, `take` (25 by default, at most 100). */
export const validateListCampaigns = [statusQuery(CAMPAIGN_STATUSES), ...pagination()];

/** `GET /campaigns/:id`. */
export const validateCampaignId = [uuidParam('id')];

/** `GET /campaigns/:id/recipients`: `status` (`pending` / `released` / `excluded`), `skip`, `take`. */
export const validateListRecipients = [uuidParam('id'), statusQuery(RECIPIENT_STATUSES), ...pagination()];

/** `POST /campaigns/:id/cancel`: no body — any field sent is refused on `body` (`validation.no_body`), never ignored. */
export const validateCancel = [uuidParam('id'), checkExact([], { locations: ['body'], message: msg('validation.no_body', 'body') })];
