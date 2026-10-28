import { body, query } from 'express-validator';
import { msg, pagination, uuidParam } from '../../shared/validation';
import { BODY_LIMITS, SUBJECT_LIMIT } from '../../shared/message-placeholders';
import { MANUAL_RELATED_TYPES, MESSAGE_CHANNELS, MESSAGE_STATUS_VALUES, TEMPLATE_TYPES } from './message.constants';

/**
 * 023 contracts/endpoints.md *Messages*: the shapes of a preview / send body. What depends on the stored records —
 * the template's state and channel, the related record's owner, consent, recipient, placeholders, the channel's length
 * limit — is checked by the service (422 / 409 / 404 with the contract's keys).
 */

const LONGEST_BODY = Math.max(...Object.values(BODY_LIMITS));

/** Not trimmed: line breaks are part of the message. */
const text = (field: string, max: number) =>
  body(field)
    .optional({ values: 'null' })
    .isString()
    .withMessage(msg('validation.invalid_value', field))
    .bail()
    .isLength({ max })
    .withMessage(msg('validation.max_length', field, { max }));

const relatedSent = () => body('related').exists({ values: 'null' });

export const validateComposeMessage = [
  body('patient_id')
    .exists({ values: 'falsy' })
    .withMessage(msg('validation.required', 'patient_id'))
    .bail()
    .isUUID()
    .withMessage(msg('validation.invalid_uuid', 'patient_id')),
  body('channel')
    .exists({ values: 'falsy' })
    .withMessage(msg('validation.required', 'channel'))
    .bail()
    .isIn(MESSAGE_CHANNELS as string[])
    .withMessage(msg('validation.invalid_value', 'channel', { values: MESSAGE_CHANNELS.join(', ') })),
  body('template_id').optional({ values: 'falsy' }).isUUID().withMessage(msg('validation.invalid_uuid', 'template_id')),
  text('body', LONGEST_BODY),
  text('subject', SUBJECT_LIMIT),
  text('custom_message', LONGEST_BODY),
  body('related')
    .optional({ values: 'null' })
    .custom((value) => !!value && typeof value === 'object' && !Array.isArray(value))
    .withMessage(msg('validation.invalid_value', 'related')),
  // 053 phase 1b (§28 RX17): a prescription is sent from the prescription only.
  body('related.type')
    .if(relatedSent())
    .isIn(MANUAL_RELATED_TYPES as string[])
    .withMessage(msg('validation.invalid_value', 'related_type', { values: MANUAL_RELATED_TYPES.join(', ') })),
  body('related.id').if(relatedSent()).isUUID().withMessage(msg('validation.invalid_uuid', 'related_id')),
];

export const validatePatientMessages = [uuidParam('id'), ...pagination()];

/** A calendar day `YYYY-MM-DD` that exists (an empty value is no filter). */
const dayQuery = (field: string) =>
  query(field)
    .optional({ values: 'falsy' })
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage(msg('validation.invalid_date', field))
    .bail()
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage(msg('validation.invalid_date', field));

const enumQuery = (field: string, values: readonly string[], label = field) =>
  query(field)
    .optional({ values: 'falsy' })
    .isIn(values as string[])
    .withMessage(msg('validation.invalid_value', label, { values: values.join(', ') }));

/** `GET /messages` (contracts/endpoints.md): every filter optional; `date_to` on or after `date_from`. */
export const validateListMessages = [
  dayQuery('date_from'),
  dayQuery('date_to')
    .bail()
    .custom((to: string, { req }) => {
      const from = (req.query as Record<string, unknown> | undefined)?.date_from;
      return typeof from !== 'string' || from === '' || to >= from;
    })
    .withMessage(msg('validation.date_order', 'date_to')),
  enumQuery('status', MESSAGE_STATUS_VALUES),
  enumQuery('channel', MESSAGE_CHANNELS),
  enumQuery('type', TEMPLATE_TYPES, 'template_type'),
  // Kept as text (`true` / `false` / `1` / `0`): a value sanitised to `false` would be dropped by matchedData as an empty optional.
  query('automatic').optional({ values: 'falsy' }).isBoolean().withMessage(msg('validation.invalid_value', 'automatic')),
  query('patient_id').optional({ values: 'falsy' }).isUUID().withMessage(msg('validation.invalid_uuid', 'patient_id')),
  ...pagination(),
];

/** `POST /messages/:id/resend` takes no body: the new message is the old one's text to the patient's current recipient. */
export const validateResend = [uuidParam('id')];
