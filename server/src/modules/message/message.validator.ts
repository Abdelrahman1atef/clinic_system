import { body } from 'express-validator';
import { msg, pagination, uuidParam } from '../../shared/validation';
import { BODY_LIMITS, SUBJECT_LIMIT } from '../../shared/message-placeholders';
import { MESSAGE_CHANNELS, RELATED_TYPES } from './message.constants';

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
  body('related.type')
    .if(relatedSent())
    .isIn(RELATED_TYPES as string[])
    .withMessage(msg('validation.invalid_value', 'related_type', { values: RELATED_TYPES.join(', ') })),
  body('related.id').if(relatedSent()).isUUID().withMessage(msg('validation.invalid_uuid', 'related_id')),
];

export const validatePatientMessages = [uuidParam('id'), ...pagination()];
