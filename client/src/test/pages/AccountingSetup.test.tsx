import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import * as accounting from '../../api/accounting';
import AccountingSetup from '../../components/accounting/AccountingSetup';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../api/accounting')>(),
  getBook: vi.fn(),
  prepareBook: vi.fn(),
  activateZeroOpening: vi.fn(),
  saveReminders: vi.fn(),
}));

const book: accounting.AccountingBook = {
  id: 'book-1', stock_method: 'fifo', fiscal_start_month: 1, cutover_day: '2026-12-03',
  currency: 'KWD', minor_digits: 3, activated_at: null, pending_reminders: [],
  accounts: [{ id: 'ar', code: '1100', name_en: 'Receivables', name_ar: 'الذمم المدينة', type: 'asset',
    is_control: true, statement_key: 'receivables', balance_minor: '120000' }],
};

afterEach(() => vi.resetAllMocks());

it('sets up and activates a fresh clinic using the zero-opening action', async () => {
  await switchLanguage('en');
  vi.mocked(accounting.getBook).mockResolvedValueOnce(null).mockResolvedValueOnce({ ...book, activated_at: '2026-12-03' });
  vi.mocked(accounting.prepareBook).mockResolvedValue(book);
  const user = userEvent.setup();
  renderPage(<AccountingSetup />);
  fireEvent.change(await screen.findByLabelText('Opening date', { exact: false }), { target: { value: '2026-12-03' } });
  await user.click(screen.getByRole('button', { name: 'Create book with starter accounts' }));
  expect(accounting.prepareBook).toHaveBeenCalledWith(expect.objectContaining({ cutover_day: '2026-12-03' }));
  await user.click(await screen.findByRole('button', { name: 'Activate with zero opening balances' }));
  expect(accounting.activateZeroOpening).toHaveBeenCalledWith(book.id);
  expect(await screen.findByText('Book active')).toBeInTheDocument();
  expect(screen.getByText('120.000')).toBeInTheDocument();
});

it('shows and saves optional reminders with Arabic labels', async () => {
  await switchLanguage('ar');
  vi.mocked(accounting.getBook).mockResolvedValue({ ...book, pending_reminders: ['payer_terms'] });
  vi.mocked(accounting.saveReminders).mockResolvedValue({ pending_reminders: ['payer_terms', 'doctor_contracts'] });
  const user = userEvent.setup();
  renderPage(<AccountingSetup />);
  expect(await screen.findByText('1100 · الذمم المدينة')).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: 'شروط جهات الدفع' })).toBeChecked();
  await user.click(screen.getByRole('checkbox', { name: 'عقود الأطباء' }));
  await user.click(screen.getByRole('button', { name: 'حفظ التغييرات' }));
  expect(accounting.saveReminders).toHaveBeenCalledWith(['payer_terms', 'doctor_contracts']);
});
