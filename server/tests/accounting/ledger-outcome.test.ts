/**
 * 079 (#129): issuing an invoice against no activated book said nothing.
 *
 * `captureIssuedInvoice` returned `null` for two different situations and the desk was told neither: the clinic has no activated book, so nothing
 * is being recorded at all, or the invoice's own day is before the book's cutover day, so the ledger starts later than this document. Both are
 * legitimate states; silence is not, because an invoice that posts nothing looks exactly like one that posted.
 *
 * These cases pin the two refusals by name. The third state - an active book and a document inside its cutover - is covered where it already
 * runs: `tests/accounting/revenue.test.ts` and `allocations.test.ts` capture a real invoice against a real book and assert the postings that
 * follow, so a regression there reds those suites rather than this one.
 */
export {};

const findActiveAccountingBook = jest.fn();

jest.mock('../../src/modules/accounting/accounting.repository', () => ({
  findActiveAccountingBook: (...args: unknown[]) => findActiveAccountingBook(...args),
  captureSourceEvent: jest.fn(),
  countPostingAccounts: jest.fn(),
  createAndSealJournal: jest.fn(),
  findAccountingPeriod: jest.fn(),
  findBookCutover: jest.fn(),
  findLatestSourceRevision: jest.fn(),
  findAccountingSourceEvent: jest.fn(),
  lockSourceEvent: jest.fn(),
  markSourceForReview: jest.fn(),
}));

import { captureIssuedInvoice } from '../../src/modules/accounting/accounting.service';

const tx = {} as never;

const invoice = {
  id: '11111111-1111-4111-8111-111111111111',
  organization_id: '22222222-2222-4222-8222-222222222222',
  invoice_date: new Date('2026-12-19T00:00:00.000Z'),
  subtotal: '100.00',
  vat_total: '15.00',
  total: '115.00',
  patient_share: '115.00',
  insurer_share: '0.00',
} as never;

describe('an invoice issued against no activated book (#129)', () => {
  it('says so, by name, instead of returning nothing', async () => {
    findActiveAccountingBook.mockResolvedValue(null);

    await expect(captureIssuedInvoice(tx, invoice, [], 'branch-1')).resolves.toEqual({ posted: false, reason: 'no_active_book' });
  });

  it('says a book exists but is not activated the same way, because to the desk it is the same situation', async () => {
    findActiveAccountingBook.mockResolvedValue({ id: 'book-1', activated_at: null, cutover_day: new Date('2026-12-01T00:00:00.000Z'), minor_digits: 2 });

    await expect(captureIssuedInvoice(tx, invoice, [], 'branch-1')).resolves.toEqual({ posted: false, reason: 'no_active_book' });
  });
});

describe('an invoice dated before the book starts (#129)', () => {
  it('is refused by the cutover, and says that is why rather than "not posted"', async () => {
    findActiveAccountingBook.mockResolvedValue({ id: 'book-1', activated_at: new Date('2026-12-20T00:00:00.000Z'), cutover_day: new Date('2026-12-20T00:00:00.000Z'), minor_digits: 2 });

    await expect(captureIssuedInvoice(tx, invoice, [], 'branch-1')).resolves.toEqual({ posted: false, reason: 'before_cutover' });
  });
});
