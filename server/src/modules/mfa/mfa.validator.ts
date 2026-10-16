import { body } from 'express-validator';
import { msg, reasonText, uuidParam } from '../../shared/validation';

const codeField = (field: string, optional = false) => {
  const chain = body(field);
  return (optional ? chain.optional() : chain)
    .trim()
    .matches(/^\d{6}$/)
    .withMessage(msg('validation.invalid_value', field));
};

const challengeToken = (optional: boolean) => {
  const chain = body('challenge_token');
  return (optional ? chain.optional() : chain).isString().trim().notEmpty().isLength({ max: 200 }).withMessage(msg('validation.required', 'challenge_token'));
};

/** `POST /auth/factor/verify`: the challenge plus a code or a recovery code (one of them). */
export const validateVerify = [
  challengeToken(false),
  codeField('code', true),
  body('recovery_code').optional().isString().trim().isLength({ min: 8, max: 40 }).withMessage(msg('validation.invalid_value', 'recovery_code')),
  body('code').custom((_value, { req }) => Boolean(req.body?.code) !== Boolean(req.body?.recovery_code)).withMessage(msg('validation.required', 'code')),
];

/** `POST /auth/factor/setup`: a challenge token when the sign-in asks for set-up, none when already signed in. */
export const validateSetup = [challengeToken(true)];

export const validateConfirm = [challengeToken(true), codeField('code')];

/** A current authenticator code (new recovery codes, turning the factor off). */
export const validateCurrentCode = [codeField('code')];

export const validateReset = [uuidParam('id')];

/** The platform's reset: the clinic, the user and a reason. */
export const validatePlatformReset = [uuidParam('id'), uuidParam('userId'), reasonText('reason', 1, 500)];
