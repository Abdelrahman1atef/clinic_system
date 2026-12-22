import type { TFunction } from 'i18next';
import { isApiError } from '../api/client';

/**
 * 062 (FR-051): the toast text of a failed export, print or download — the translated `reports.menu.error` text, the reason
 * the API gave when it named one, and ` (<reference>)` so a user's report can be traced in the logs.
 */
export const exportErrorMessage = (err: unknown, t: TFunction): string => {
  const base = t('reports.menu.error');
  if (!isApiError(err)) return base;
  const reference = err.reference ? ` (${err.reference})` : '';
  // A refusal the API could name keeps its own sentence. It used to be thrown away for the generic text: a 404 that said
  // "the payment was not found" reached the desk as "could not produce the report" plus a code, which is nothing a person
  // can act on and sent whoever debugged it to the logs for a fact the screen already had. A 5xx is the exception - there
  // the message is the client's own "an unexpected error occurred" line, so the generic text and the reference stand.
  const reason = err.status < 500 ? err.message.trim() : '';
  const named = reason !== '' && reason !== t('errors.unexpected') && !(err.reference && reason.includes(err.reference));
  return named ? `${base}: ${reason}${reference}` : `${base}${reference}`;
};
