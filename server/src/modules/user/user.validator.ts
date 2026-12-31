import { body, query } from 'express-validator';
import {
  enumIn, msg, optionalBoolean, optionalString, optionalUserEmail, requiredString, requiredUserEmail, strongPassword, uuidBody, uuidParam,
  uuidArray,
} from '../../shared/validation';
import { EMPLOYEE_NUMBER_MAX, SIGN_IN_NAME_MAX, STAFF_CODE_MAX, SETTABLE_USER_STATUSES, isAllowedPreference, isPreferenceKey } from './user.constants';

export const validateUserId = [uuidParam('id')];

/**
 * 021 US18 (MVP v1.16 §6 rule 13): the staff details' shape. Uniqueness of the number and the room's branch are the
 * service's (409 / 422); a free-text `avatar` is refused by the service too (the photo is uploaded).
 */
const STAFF_DETAILS = [optionalString('employee_number', EMPLOYEE_NUMBER_MAX), uuidBody('default_room_id', true)];

/** 064: a sign-in name — a letter or a digit first, then letters, digits, dot, dash and underscore, 3 to 40 characters. */
const SIGN_IN_NAME = /^[a-z0-9][a-z0-9._-]{2,39}$/i;

/**
 * 064: the screen always sends one. It stays optional on the wire because a caller that names none (an older client, an
 * import, a test) is given the address's local part by the service — the same rule the migration applied to the people
 * who existed before names did — so no existing path starts failing over a field it never had.
 */
const signInName = () => {
  const chain = body('username');
  return chain
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: SIGN_IN_NAME_MAX })
    .withMessage(msg('validation.max_length', 'username', { max: SIGN_IN_NAME_MAX }))
    .bail()
    .matches(SIGN_IN_NAME)
    .withMessage(msg('validation.invalid_sign_in_name', 'username'));
};

/**
 * 064 (owner 2026-12-30): the staff code of a branch. `staff_code` is the default branch's code (what the add-user form
 * sends); `staff_codes` names one code per branch. Uniqueness inside the branch is the service's (409).
 */
const STAFF_CODES = [
  body('staff_code').optional({ values: 'null' }).isString().trim().isLength({ max: STAFF_CODE_MAX }).withMessage(msg('validation.max_length', 'staff_code', { max: STAFF_CODE_MAX })),
  body('staff_codes')
    .optional({ values: 'null' })
    .isArray()
    .withMessage(msg('validation.invalid_value', 'staff_codes'))
    .bail()
    .custom((rows: unknown[]) => rows.every((r) => !!r && typeof r === 'object' && typeof (r as { branch_id?: unknown }).branch_id === 'string' && typeof (r as { code?: unknown }).code === 'string'))
    .withMessage(msg('validation.invalid_value', 'staff_codes'))
    .bail()
    .custom((rows: unknown[]) => rows.every((r) => (r as { code: string }).code.trim().length <= STAFF_CODE_MAX))
    .withMessage(msg('validation.max_length', 'staff_codes', { max: STAFF_CODE_MAX })),
];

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
  signInName(), // 064: the identifier — optional on the wire; the service derives one when a caller names none
  optionalUserEmail('email'), // 064: the e-mail is optional now (verification and invitations only)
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
  ...STAFF_CODES,
];

export const validateUpdateUser = [
  uuidParam('id'),
  uuidBody('branch_id', true),
  // 047 (MVP v1.45 §6 rule 35): the branches the member works in.
  uuidArray('branch_ids', 1).optional(),
  optionalUserEmail('email'),
  strongPassword('password', true),
  // 064: the sign-in name is not editable here — it belongs to the person, not to one clinic (see user.service).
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
  ...STAFF_CODES,
];

export const validateAssignRoles = [uuidParam('id'), uuidArray('role_ids', 1)];

/** 031 (contracts/clinic-api.md *Staff invitations*): who is invited, with which roles. */
export const validateInvite = [
  requiredString('first_name', 100),
  requiredString('last_name', 100),
  signInName(), // 064: the name the person will sign in with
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
