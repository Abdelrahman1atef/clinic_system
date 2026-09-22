/**
 * Application error carrying an HTTP status and a translation key.
 * Services throw these; the global error handler renders them through the
 * standard response envelope (see specs/001-foundation-hardening/contracts/api-envelope.md).
 */
export class AppError extends Error {
  public readonly status: number;
  public readonly messageKey: string;
  public readonly details?: unknown;
  /** Interpolation values for the translated message (e.g. remaining lock minutes). */
  public readonly params?: Record<string, string | number>;

  constructor(status: number, messageKey: string, details?: unknown, params?: Record<string, string | number>) {
    super(messageKey);
    this.name = 'AppError';
    this.status = status;
    this.messageKey = messageKey;
    this.details = details;
    this.params = params;
  }
}

export const badRequest = (messageKey: string, details?: unknown) => new AppError(400, messageKey, details);
export const unauthorized = (messageKey = 'errors.unauthorized') => new AppError(401, messageKey);
export const forbidden = (messageKey = 'errors.forbidden') => new AppError(403, messageKey);
export const notFound = (messageKey = 'errors.not_found') => new AppError(404, messageKey);
export const conflict = (messageKey = 'errors.conflict') => new AppError(409, messageKey);

/** A field-level failure detected in a service (after express-validator ran); localised by the error handler. */
export interface FieldFailure {
  field: string;
  key: string;
  params?: Record<string, string | number>;
}

export const validationError = (fields: FieldFailure[]) => new AppError(400, 'errors.validation_error', fields);

export const isFieldFailureList = (details: unknown): details is FieldFailure[] =>
  Array.isArray(details) && details.every((d) => d && typeof d === 'object' && 'field' in d && 'key' in d);

export const isAppError = (err: unknown): err is AppError => err instanceof AppError;
