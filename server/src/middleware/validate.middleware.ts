import { Request, Response, NextFunction } from 'express';
import { validationResult, ValidationError } from 'express-validator';
import { errorResponse } from '../utils/response';
import { ValidationMessage } from '../shared/validation';

export interface FieldError {
  field: string;
  message: string;
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

const fieldOf = (error: ValidationError): string => {
  if (error.type === 'field') return error.path;
  return 'body';
};

const resolveMessage = (t: Translate | undefined, raw: unknown, fallbackField: string): string => {
  if (raw && typeof raw === 'object' && 'key' in (raw as ValidationMessage)) {
    const m = raw as ValidationMessage;
    if (!t) return m.key;
    const fieldLabel = t(`fields.${m.field}`, { defaultValue: m.field });
    return t(m.key, { field: fieldLabel, ...(m.params ?? {}), defaultValue: m.key });
  }
  // Legacy string messages (should not exist after this feature) — pass through as a key.
  const asString = String(raw);
  return t ? t(asString, { defaultValue: asString, field: fallbackField }) : asString;
};

/**
 * Terminates the request with a validation envelope (status `status`) listing every failing field with a localised
 * message. Must run after the express-validator chains.
 */
export const validateRequestWith = (status: number) => (req: Request, res: Response, next: NextFunction) => {
  const result = validationResult(req);
  if (result.isEmpty()) return next();

  const t = (req as Request & { t?: Translate }).t;
  const seen = new Set<string>();
  const fields: FieldError[] = [];

  for (const error of result.array()) {
    const field = fieldOf(error);
    // One message per field: keep the first rule that failed (chains use .bail()).
    if (seen.has(field)) continue;
    seen.add(field);
    fields.push({ field, message: resolveMessage(t, error.msg, field) });
  }

  return errorResponse(res, status, 'errors.validation_error', fields);
};

/** The usual 400 validation envelope. 021 routes whose contract names 422 (e.g. the tooth history) use `validateRequestWith(422)`. */
export const validateRequest = validateRequestWith(400);
