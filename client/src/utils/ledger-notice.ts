import type { LedgerOutcome } from '../api/invoices';

/**
 * 079 (#129): an issued invoice the accounts did not record must not be announced like one they did.
 *
 * The server says what happened - `posted`, or not and why - and this turns that into the sentence the desk reads. Plain words, no codes: a
 * receptionist reading "the clinic's books are not set up yet" knows who to ask, and one reading `accounting.book_not_activated` does not.
 *
 * Returns `null` when the invoice posted, so a caller shows its ordinary success message and only reaches for this when there is something to say.
 */
export const ledgerNotice = (
  issued: { ledger?: LedgerOutcome; invoice_number?: string | null } | null | undefined,
  t: (key: string, options?: Record<string, unknown>) => string,
): string | null => {
  const ledger = issued?.ledger;
  if (!ledger || ledger.posted) return null;
  const number = issued?.invoice_number ?? '';
  return ledger.reason === 'no_active_book'
    ? t('invoice.not_in_accounts_no_book', { number })
    : t('invoice.not_in_accounts_before_start', { number });
};
