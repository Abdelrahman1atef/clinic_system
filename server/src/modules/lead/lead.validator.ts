import { body, param, query } from 'express-validator';
import { msg, reasonText, uuidBody, uuidParam } from '../../shared/validation';
import { DEMO_STATUSES, LEAD_STATUSES } from '../../shared/lead-status';

const invalid = (field: string) => msg('validation.invalid_value', field);

const SOURCES = ['demo_request', 'specialty_request', 'trial', 'manual', 'referral'];
const BASES = ['consent', 'own_request', 'legitimate_interest'];
const CHANNELS = ['call', 'whatsapp', 'video'];
const CONSENTS = ['contact', 'marketing', 'progress'];

const text = (field: string, max: number) => body(field).optional({ values: 'null' }).isString().withMessage(invalid(field)).bail().trim().isLength({ max }).withMessage(invalid(field));
const country = (field: string) => body(field).optional({ values: 'null' }).isString().matches(/^[A-Za-z]{2}$/).withMessage(invalid(field));
const language = (field: string) => body(field).optional({ values: 'null' }).isIn(['ar', 'en', 'AR', 'EN']).withMessage(invalid(field));
const email = (field: string) => body(field).optional({ values: 'null' }).trim().isEmail().withMessage(msg('validation.invalid_email', field)).bail().isLength({ max: 255 }).withMessage(invalid(field));
const phone = (field: string) => body(field).optional({ values: 'null' }).isString().withMessage(invalid(field)).bail().trim().isLength({ min: 5, max: 40 }).withMessage(invalid(field));
const smallInt = (field: string, max: number) => body(field).optional({ values: 'null' }).isInt({ min: 0, max }).withMessage(invalid(field)).toInt();
const bool = (field: string) => body(field).optional().isBoolean({ strict: true }).withMessage(invalid(field));
const object = (field: string) => body(field).optional({ values: 'null' }).isObject().withMessage(invalid(field));

const request = (prefix: string) => [
  uuidBody(`${prefix}specialty_id`, true),
  text(`${prefix}free_text`, 200),
  uuidBody(`${prefix}body_region_id`, true),
  bool(`${prefix}design_partner_interest`),
  bool(`${prefix}notify_on_progress`),
];

/** `POST /leads`: a manual or console entry (the public site will call the service with the same shape). */
export const validateCreateLead = [
  body('source').isIn(SOURCES).withMessage(invalid('source')),
  text('contact.name', 160),
  text('contact.clinic_name', 160),
  text('contact.role', 80),
  text('contact.city', 80),
  country('contact.country'),
  phone('contact.phone'),
  email('contact.email'),
  language('contact.language'),
  uuidBody('interest.specialty_id', true),
  text('interest.requested_specialty_text', 200),
  text('interest.plan_interest', 40),
  smallInt('interest.branches', 1000),
  smallInt('interest.staff_size', 10000),
  bool('consents.contact'),
  bool('consents.marketing'),
  bool('consents.progress'),
  text('consents.text_version', 40),
  body('lawful_basis').isIn(BASES).withMessage(invalid('lawful_basis')),
  text('contact_origin', 200),
  object('attribution.utm'),
  object('attribution.first_touch'),
  ...request('request.'),
];

export const validateMatch = [
  query('email').optional({ values: 'falsy' }).isEmail().withMessage(msg('validation.invalid_email', 'email')),
  query('phone').optional({ values: 'falsy' }).isString().isLength({ max: 40 }).withMessage(invalid('phone')),
  query('country').optional({ values: 'falsy' }).matches(/^[A-Za-z]{2}$/).withMessage(invalid('country')),
];

export const validateListLeads = [
  query('q').optional().isString().isLength({ max: 120 }).withMessage(invalid('q')),
  query('status').optional().isIn([...LEAD_STATUSES]).withMessage(invalid('status')),
  query('source').optional().isIn(SOURCES).withMessage(invalid('source')),
  query('specialty').optional().isUUID().withMessage(invalid('specialty')),
  query('assigned').optional().custom((value: string) => value === 'me' || value === 'unassigned' || /^[0-9a-f-]{36}$/i.test(value)).withMessage(invalid('assigned')),
  query('country').optional().matches(/^[A-Za-z]{2}$/).withMessage(invalid('country')),
  query('review').optional().isBoolean().withMessage(invalid('review')).toBoolean(),
  query('page').optional().isInt({ min: 1 }).withMessage(invalid('page')).toInt(),
  query('page_size').optional().isInt({ min: 1, max: 100 }).withMessage(invalid('page_size')).toInt(),
  query('format').optional().isIn(['csv', 'json']).withMessage(invalid('format')),
];

export const validateLeadId = [uuidParam('id')];

export const validateUpdateLead = [
  uuidParam('id'),
  text('name', 160),
  text('clinic_name', 160),
  text('role', 80),
  text('city', 80),
  country('country'),
  phone('phone'),
  email('email'),
  language('language'),
  uuidBody('specialty_id', true),
  text('requested_specialty_text', 200),
  text('plan_interest', 40),
  smallInt('branches', 1000),
  smallInt('staff_size', 10000),
  text('notes', 4000),
  uuidBody('assigned_to', true),
  body('status').optional().isIn([...LEAD_STATUSES]).withMessage(invalid('status')),
  text('lost_reason', 200),
  body('withdraw_consent').optional().isArray({ max: 3 }).withMessage(invalid('withdraw_consent')).bail().custom((v: unknown[]) => v.every((x) => CONSENTS.includes(x as string))).withMessage(invalid('withdraw_consent')),
];

export const validateEvent = [
  uuidParam('id'),
  body('kind').isIn(['note', 'call']).withMessage(invalid('kind')),
  body('text').isString().trim().isLength({ min: 1, max: 2000 }).withMessage(invalid('text')),
];

export const validateSpecialtyRequest = [uuidParam('id'), ...request('')];

export const validateDemoRequest = [
  uuidParam('id'),
  text('preferred_slot', 120),
  body('channel').isIn(CHANNELS).withMessage(invalid('channel')),
  body('scheduled_at').optional({ values: 'null' }).isISO8601().withMessage(invalid('scheduled_at')).toDate(),
];

export const validateDemoUpdate = [
  uuidParam('id'),
  body('status').isIn([...DEMO_STATUSES]).withMessage(invalid('status')),
  body('scheduled_at').optional({ values: 'null' }).isISO8601().withMessage(invalid('scheduled_at')).toDate(),
];

export const validateMerge = [uuidParam('id'), uuidBody('other_id')];

export const validateErase = [uuidParam('id'), reasonText('reason', 3, 500)];

const period = [
  query('from').optional().isISO8601().withMessage(invalid('from')).toDate(),
  query('to').optional().isISO8601().withMessage(invalid('to')).toDate(),
  query('country').optional().isString().matches(/^[A-Za-z]{2}$/).withMessage(invalid('country')),
];

/** `GET /specialty-demand`. */
export const validateDemand = period;

/** `GET /funnel`. */
export const validateFunnel = [
  ...period,
  query('specialty').optional().isUUID().withMessage(invalid('specialty')),
  query('source').optional().isIn(SOURCES).withMessage(invalid('source')),
  query('campaign').optional().isString().trim().isLength({ min: 1, max: 120 }).withMessage(invalid('campaign')),
  query('language').optional().isIn(['ar', 'en', 'AR', 'EN']).withMessage(invalid('language')),
];

/** `POST /specialty-requests/:id/map`. */
export const validateMapRequest = [uuidParam('id'), uuidBody('specialty_id')];
