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
  /**
   * 079 WP-24 T138-02: a stable name for the refusal, when the client has to branch on it rather than show it. A translated message is for a person; a
   * code is for the screen that has to offer the way back, and the two must not be the same string.
   */
  code?: string;
  /** The chart tooth the refusal is about, when it names one (`dental.*` rule refusals) — the client labels it. */
  tooth_number?: number;
}

export const validationError = (fields: FieldFailure[]) => new AppError(400, 'errors.validation_error', fields);

export const isFieldFailureList = (details: unknown): details is FieldFailure[] =>
  Array.isArray(details) && details.every((d) => d && typeof d === 'object' && 'field' in d && 'key' in d);

export const isAppError = (err: unknown): err is AppError => err instanceof AppError;

/** 049 (MVP v1.47 §5 SR1, SR4): the setup steps an action can wait for. */
export type SetupItem = 'consultation_fees' | 'billing';

/** What a `setup_required` refusal carries: the step, the provider it is about and the screen that fixes it. */
export interface SetupRefusal {
  code: 'setup_required';
  item: SetupItem;
  provider_id?: string;
  path: string;
}

/** The provider a fee refusal names (the Arabic message uses the Arabic name when there is one). */
export interface SetupProvider {
  id: string;
  first_name: string;
  last_name: string;
  first_name_ar?: string | null;
  last_name_ar?: string | null;
}

const fullName = (first: string | null | undefined, last: string | null | undefined) => [first, last].filter((part) => !!part && !!part.trim()).join(' ');

/**
 * 049 (MVP v1.47 §5 SR4): 409 for an action that needs a setting the clinic has not chosen yet — a provider's consultation fee
 * (`consultation_fees`, naming the provider and opening *Billing settings* on their row) or the billing settings' first save
 * (`billing`). Only the actions of §5 SR5 throw it; it is not a permission refusal (every role gets the same answer), and
 * `utils/response.ts` logs each one as `setup.action_refused`.
 */
export const setupRequired = (item: SetupItem, provider?: SetupProvider): AppError => {
  const details: SetupRefusal = {
    code: 'setup_required',
    item,
    ...(provider ? { provider_id: provider.id } : {}),
    path: provider ? `/admin/billing?provider=${provider.id}` : '/admin/billing',
  };
  if (item === 'billing') return new AppError(409, 'setup.billing_not_confirmed', details);
  const name = provider ? fullName(provider.first_name, provider.last_name) : '';
  const name_ar = provider ? fullName(provider.first_name_ar, provider.last_name_ar) || name : '';
  return new AppError(409, 'setup.consultation_fee_not_set', details, { name, name_ar });
};

export const isSetupRefusal = (details: unknown): details is SetupRefusal =>
  !!details && typeof details === 'object' && (details as { code?: unknown }).code === 'setup_required';
