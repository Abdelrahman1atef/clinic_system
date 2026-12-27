import { afterEach, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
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
it('keeps the shelf and the movements visible when the supplier bills need a book', async () => {
  vi.mocked(accounting.listAccountingStockBalances).mockResolvedValue([balance] as unknown as accounting.AccountingStockBalance[]);
  vi.mocked(accounting.listAccountingStockMovements).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSupplierBills).mockRejectedValue(new Error('accounting.book_not_activated'));
  await switchLanguage('en');
  renderPage(<InventoryPurchasing />, { user });

  // The shelf is on screen: the item and the branch it sits in.
  expect(await screen.findByText(/GLOVE-M/)).toBeInTheDocument();
  expect(screen.getByText('Main')).toBeInTheDocument();
  // The notice is there, and it is the bills card's - the page is not blank and the balances are not hidden behind it.
  expect(screen.getByText(/not activated|مُفعّلة/i)).toBeInTheDocument();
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
