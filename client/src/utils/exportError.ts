import type { TFunction } from 'i18next';
import { isApiError } from '../api/client';

/**
 * 062 (FR-051): the toast text of a failed export, print or download — the translated `reports.menu.error` text plus
 * ` (<reference>)` when the API answered with a reference, so a user's report can be traced in the logs.
 */
export const exportErrorMessage = (err: unknown, t: TFunction): string => {
  const base = t('reports.menu.error');
  return isApiError(err) && err.reference ? `${base} (${err.reference})` : base;
};
