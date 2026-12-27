import { afterEach, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import * as accounting from '../../api/accounting';
import InventoryPurchasing from '../../components/accounting/InventoryPurchasing';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/accounting')>(),
  listAccountingStockBalances: vi.fn(), listAccountingStockMovements: vi.fn(),
  listAccountingSuppliers: vi.fn(), listAccountingSupplierBills: vi.fn(),
}));
afterEach(() => vi.restoreAllMocks());

const user = { ...adminUser, permissions: [...adminUser.permissions, 'core.inventory:read'] };
const balance = { id: 'balance-1', item: { sku: 'GLOVE-M', name: 'Gloves' }, branch: { name: 'Main' }, quantity_milli: '12000', value_minor: '48000' };

/**
 * #997: a clinic with stock and no activated book saw «فمفيش مخزون يظهر» over an empty page, because one `try` wrapped four
 * calls and the supplier-bills one refuses with `book_not_activated`. The shelf, the movements and the suppliers answer
 * before a book exists; only the bills card cannot.
 */
it('keeps the shelf and the movements visible when the supplier bills need a book, and says so on the bills card only', async () => {
  vi.mocked(accounting.listAccountingStockBalances).mockResolvedValue([balance] as unknown as accounting.AccountingStockBalance[]);
  vi.mocked(accounting.listAccountingStockMovements).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSupplierBills).mockRejectedValue(new Error('accounting.book_not_activated'));
  await switchLanguage('en');
  renderPage(<InventoryPurchasing />, { user });

  // The shelf is on screen: the item and the branch it sits in.
  expect(await screen.findByText(/GLOVE-M/)).toBeInTheDocument();
  expect(screen.getByText('Main')).toBeInTheDocument();

  // The notice is the bills card's, not the page's: it appears once, and it is inside the card headed Bills.
  const notice = screen.getByText(/not activated|مُفعّلة/i);
  const billsCard = screen.getByRole('heading', { name: /bills/i }).closest('div') as HTMLElement;
  expect(within(billsCard).getByText(/not activated|مُفعّلة/i)).toBe(notice);
  expect(screen.getAllByText(/not activated|مُفعّلة/i)).toHaveLength(1);
});

it('shows the bills when the book exists', async () => {
  vi.mocked(accounting.listAccountingStockBalances).mockResolvedValue([balance] as unknown as accounting.AccountingStockBalance[]);
  vi.mocked(accounting.listAccountingStockMovements).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSupplierBills).mockResolvedValue([]);
  await switchLanguage('en');
  renderPage(<InventoryPurchasing />, { user });

  expect(await screen.findByText(/GLOVE-M/)).toBeInTheDocument();
  expect(screen.queryByText(/not activated/i)).not.toBeInTheDocument();
});

/**
 * The other half of the split: when the SHELF is the call that fails, the page says so as an error - and the bills card is
 * still there, because a failure in one section is not a reason to hide the other.
 */
it('reports a shelf failure as an error without taking the bills card with it', async () => {
  vi.mocked(accounting.listAccountingStockBalances).mockRejectedValue(new Error('database is unreachable'));
  vi.mocked(accounting.listAccountingStockMovements).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSupplierBills).mockResolvedValue([]);
  await switchLanguage('en');
  renderPage(<InventoryPurchasing />, { user });

  expect(await screen.findByText(/database is unreachable/i)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /bills/i })).toBeInTheDocument();
});
