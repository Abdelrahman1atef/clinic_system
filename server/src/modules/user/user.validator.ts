import { body, param, query } from 'express-validator';
import {
  enumIn, msg, optionalBoolean, optionalString, optionalUserEmail, requiredString, requiredUserEmail, strongPassword, uuidBody, uuidParam,
  uuidArray,
} from '../../shared/validation';
import { EMPLOYEE_NUMBER_MAX, SETTABLE_USER_STATUSES, isAllowedPreference, isPreferenceKey } from './user.constants';

export const validateUserId = [uuidParam('id')];

/**
 * 021 US18 (MVP v1.16 §6 rule 13): the staff details' shape. Uniqueness of the number and the room's branch are the
 * service's (409 / 422); a free-text `avatar` is refused by the service too (the photo is uploaded).
 */
const STAFF_DETAILS = [optionalString('employee_number', EMPLOYEE_NUMBER_MAX), uuidBody('default_room_id', true)];

/** The multipart `file` of a photo upload (read by `uploadImage` before this chain runs). */
const photoFile = body('file').custom((_value, { req }) => !!req.file).withMessage(msg('image.file_required', 'file'));

export const validateAvatarUpload = [uuidParam('id'), photoFile];
export const validateMyAvatarUpload = [photoFile];

export const validateCreateUser = [
  uuidBody('organization_id', true), // ignored: the actor's organisation is used (tenant isolation)
  uuidBody('branch_id'),
  // 047 (MVP v1.45 §6 rule 35): the branches the member works in (the default alone when absent).
  uuidArray('branch_ids', 1).optional(),
  uuidArray('role_ids', 1), // spec §6 rule 3: at least one role
  requiredUserEmail('email'),
  strongPassword('password'),
  requiredString('first_name', 100),
  requiredString('last_name', 100),
  optionalString('first_name_ar', 100),
  optionalString('last_name_ar', 100),
  optionalString('phone', 30),
  optionalBoolean('is_provider'),
  optionalString('specialty', 100),
  optionalString('license_number', 50),
  enumIn('status', SETTABLE_USER_STATUSES),
  ...STAFF_DETAILS,
];

export const validateUpdateUser = [
  uuidParam('id'),
  uuidBody('branch_id', true),
  // 047 (MVP v1.45 §6 rule 35): the branches the member works in.
  uuidArray('branch_ids', 1).optional(),
  optionalUserEmail('email'),
  strongPassword('password', true),
  body('first_name').optional().trim().isLength({ min: 1, max: 100 }).withMessage(msg('validation.max_length', 'first_name', { max: 100 })),
  body('last_name').optional().trim().isLength({ min: 1, max: 100 }).withMessage(msg('validation.max_length', 'last_name', { max: 100 })),
  optionalString('first_name_ar', 100),
  optionalString('last_name_ar', 100),
  optionalString('phone', 30),
  optionalBoolean('is_provider'),
  optionalString('specialty', 100),
  optionalString('license_number', 50),
  enumIn('status', SETTABLE_USER_STATUSES),
  ...STAFF_DETAILS,
];

export const validateAssignRoles = [uuidParam('id'), uuidArray('role_ids', 1)];

/** 031 (contracts/clinic-api.md *Staff invitations*): who is invited, with which roles. */
export const validateInvite = [
  requiredString('first_name', 100),
  requiredString('last_name', 100),
  requiredUserEmail('email'),
  uuidArray('role_ids', 1),
  optionalBoolean('is_provider'),
  uuidBody('branch_id', true),
];

export const validateResendInvitation = [uuidParam('id')];

/** `POST /api/public/invitations/accept` — the link's token and a strong, uncommon password. */
export const validateAcceptInvitation = [
  body('token').isString().withMessage(msg('validation.required', 'token')).bail().isLength({ min: 20, max: 100 }).withMessage(msg('errors.invitation_invalid', 'token')),
  // 035 (§6 rule 32): a person who already has an account types their existing password here — the strength and
  // common-password rules apply only when a new person chooses one (user.service acceptInvitation).
  body('password').isString().notEmpty().withMessage(msg('validation.required', 'password')).bail().isLength({ max: 200 }).withMessage(msg('validation.invalid_value', 'password')),
];

/** 035 (§6 rule 32): the invitation link's token in the address (the same shape the accept body checks). */
export const validateInvitationToken = [
  // D2 (audit SEC-06): in the query string, not the path - the access log masks the query and would have kept the path.
  query('token').isString().isLength({ min: 20, max: 100 }).withMessage(msg('errors.invitation_invalid', 'token')),
];

/** 035 (§6 rule 33): the new sign-in e-mail and the current password. */
export const validateSignInEmail = [
  requiredUserEmail('email'),
  body('current_password').isString().notEmpty().withMessage(msg('validation.required', 'current_password')),
];

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * MVP v1.6 §6 rule 9: a partial preferences object — at least one key, every key known, every value allowed by the
 * key's rule (021: enum, boolean, subset list or the custom probing order) or `null` (removes it). One field error
 * per offending key: `*` matches the top-level keys only, so a list or an object is judged as one value.
 */
export const validatePreferences = [
  body('preferences')
    .custom((_value, { req }) => isPlainObject(req.body) && Object.keys(req.body).length > 0)
    .withMessage(msg('validation.required', 'preferences')),
  body('*')
    .custom((value, { path }) => isPreferenceKey(path) && (value === null || isAllowedPreference(path, value)))
    .withMessage((_value, { path }) => msg('validation.invalid_value', path)),
];
