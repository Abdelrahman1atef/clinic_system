import { body, query } from 'express-validator';
import { msg, uuidParam } from '../../shared/validation';

const invalid = (field: string) => msg('validation.invalid_value', field);
const SEVERITIES = ['info', 'warning', 'critical'];
const ROLES = ['everyone', 'owners_admins'];

const text = (field: string, max: number, required: boolean) => {
  const chain = body(field);
  return (required ? chain : chain.optional()).isString().withMessage(invalid(field)).bail().trim().isLength({ min: 1, max }).withMessage(invalid(field));
};

const ids = (field: string) =>
  body(field)
    .optional()
    .isArray({ max: 200 })
    .withMessage(invalid(field))
    .bail()
    .custom((v: unknown[]) => v.every((x) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))
    .withMessage(invalid(field));

const content = (required: boolean) => {
  const chain = (field: string) => (required ? body(field) : body(field).optional());
  return [
    text('title', 160, required),
    text('title_ar', 160, required),
    text('body', 2000, required),
    text('body_ar', 2000, required),
    chain('severity').isIn(SEVERITIES).withMessage(invalid('severity')),
    chain('audience').isObject().withMessage(invalid('audience')),
    body('audience.all').optional().isBoolean({ strict: true }).withMessage(invalid('audience.all')),
    ids('audience.plan_ids'),
    ids('audience.specialty_ids'),
    ids('audience.organization_ids'),
    body('roles').optional().isIn(ROLES).withMessage(invalid('roles')),
    chain('starts_at').isISO8601().withMessage(invalid('starts_at')).toDate(),
    chain('ends_at').isISO8601().withMessage(invalid('ends_at')).toDate(),
    body('dismissible').optional().isBoolean({ strict: true }).withMessage(invalid('dismissible')),
  ];
};

export const validateCreateAnnouncement = content(true);
export const validateUpdateAnnouncement = [uuidParam('id'), ...content(false)];
export const validateAnnouncementId = [uuidParam('id')];
export const validateListAnnouncements = [query('active').optional().isBoolean().withMessage(invalid('active')).toBoolean()];
