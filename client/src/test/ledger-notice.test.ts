import { describe, expect, it } from 'vitest';
import { ledgerNotice } from '../utils/ledger-notice';

/**
 * 079 (#129): an issued invoice the accounts did not record must not be announced like one they did.
 *
 * The server says what happened; these cases pin that the sentence the desk reads is a sentence - the number, and the reason in plain words -
 * and that a posted invoice still gets the ordinary success message, so the notice never becomes noise.
 */
const t = (key: string, options?: Record<string, unknown>) => `${key} ${JSON.stringify(options ?? {})}`;

describe('ledgerNotice (#129)', () => {
  it('says nothing when the accounts recorded the invoice', () => {
    expect(ledgerNotice({ ledger: { posted: true }, invoice_number: 'INV-2026-0001' }, t)).toBeNull();
    // An invoice from before this field existed is not a refusal either.
    expect(ledgerNotice({ invoice_number: 'INV-2026-0001' }, t)).toBeNull();
  });

  it('says the books are not set up yet, and names the invoice', () => {
    const notice = ledgerNotice({ ledger: { posted: false, reason: 'no_active_book' }, invoice_number: 'INV-2026-0001' }, t);
    expect(notice).toContain('not_in_accounts_no_book');
    expect(notice).toContain('INV-2026-0001');
  });

  it('says the invoice is dated before the books start, which is a different sentence on purpose', () => {
    const notice = ledgerNotice({ ledger: { posted: false, reason: 'before_cutover' }, invoice_number: 'INV-2026-0002' }, t);
    expect(notice).toContain('not_in_accounts_before_start');
    expect(notice).toContain('INV-2026-0002');
  });

  it('reads the same two sentences in the two languages, with the same number in them', () => {
    // The message keys exist in both files: a screen that explains itself in English and shows a code in Arabic has not explained itself.
    const en = JSON.parse(require('fs').readFileSync('public/locales/en/translation.json', 'utf8')) as { invoice: Record<string, string> };
    const ar = JSON.parse(require('fs').readFileSync('public/locales/ar/translation.json', 'utf8')) as { invoice: Record<string, string> };
    for (const key of ['not_in_accounts_no_book', 'not_in_accounts_before_start']) {
      expect(en.invoice[key]).toContain('{{number}}');
      expect(ar.invoice[key]).toContain('{{number}}');
      // Neither is a code dressed as a sentence.
      expect(en.invoice[key].length).toBeGreaterThan(40);
      expect(ar.invoice[key].length).toBeGreaterThan(40);
    }
  });
});
