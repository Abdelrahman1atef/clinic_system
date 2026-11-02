/**
 * Audit CLN-04 / C4-27 (MVP v1.61 §9, §21): clinical writes at the version the writer saw. A write may carry `expected_updated_at` - the
 * `updated_at` of the record as the client read it. A record changed by someone else since then is not overwritten: the write answers
 * 409 `errors.stale_write` and the client reloads. A write without the field (an older client, a script) is accepted as before. The
 * comparison is also made in the update itself (`where updated_at = expected`), so two writers holding the same version cannot both win.
 */
import { AppError } from './errors';

export const STALE_WRITE_KEY = 'errors.stale_write';

/** The version a write names: an ISO instant in `expected_updated_at`; none (or an unreadable one - the validators refuse those) = no check. */
export const expectedVersion = (body: Record<string, unknown>): Date | null => {
  const value = body.expected_updated_at;
  if (typeof value !== 'string' || value === '') return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
};

/** 409 with `details.code = 'stale_write'`, so a client can tell it from other conflicts and offer a reload of the record. */
export const staleWrite = () => new AppError(409, STALE_WRITE_KEY, { code: 'stale_write' });

/** True when the stored version is the one the writer saw (or the writer named none). */
export const isCurrent = (stored: Date, expected: Date | null): boolean => !expected || stored.getTime() === expected.getTime();

/** Throws 409 when the record moved on since the writer read it. */
export const assertCurrent = (stored: Date, expected: Date | null): void => {
  if (!isCurrent(stored, expected)) throw staleWrite();
};
