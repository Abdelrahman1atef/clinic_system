/**
 * Audit CLN-04 / C4-27 (MVP v1.61 §9, §21): clinical writes at the version the writer saw. A write may carry `expected_updated_at` - the
 * `updated_at` of the record as the client read it. A record changed by someone else since then is not overwritten: the write answers
 * 409 `errors.stale_write` and the client reloads. A write without the field (an older client, a script) is accepted as before. The
 * comparison is also made in the update itself (`where updated_at = expected`), so two writers holding the same version cannot both win.
 */
import { AppError } from './errors';

export const STALE_WRITE_KEY = 'errors.stale_write';

/**
 * The version a write names: an ISO instant in `expected_updated_at`.
 *
 * A write that names none is refused with 428 - the record has to say which version it was read at, because a write that names nothing cannot be
 * told apart from one that was made on a screen left open since yesterday. The refusal carries a sentence a receptionist can act on: reload, then
 * save again. Derm is the one surface that uses the version to report rather than refuse, and it still requires it.
 */
export const expectedVersion = (body: Record<string, unknown>): Date | null => {
  const value = body.expected_updated_at;
  if (typeof value !== 'string' || value === '') return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
};

/**
 * The version on a route that edits a record which already exists: a save that names none is refused with 428, because a write that names nothing
 * cannot be told apart from one made on a screen left open since yesterday.
 *
 * Routes that create-or-replace (the intake, whose first save has no row to have read) keep `expectedVersion`: there is no version to name the first
 * time, and refusing the first save would refuse the feature.
 */
export const requiredVersion = (body: Record<string, unknown>): Date => {
  const expected = expectedVersion(body);
  if (!expected) throw missingVersion();
  return expected;
};

/** 428 Precondition Required: the request must say which version of the record it was made at. */
export const missingVersion = () =>
  new AppError(428, 'errors.expected_version_required', { code: 'expected_version_required' });

/** 409 with `details.code = 'stale_write'`, so a client can tell it from other conflicts and offer a reload of the record. */
export const staleWrite = () => new AppError(409, STALE_WRITE_KEY, { code: 'stale_write' });

/** True when the stored version is the one the writer saw (or the writer named none). */
export const isCurrent = (stored: Date, expected: Date | null): boolean => !expected || stored.getTime() === expected.getTime();

/** Throws 409 when the record moved on since the writer read it. */
export const assertCurrent = (stored: Date, expected: Date | null): void => {
  if (!isCurrent(stored, expected)) throw staleWrite();
};
