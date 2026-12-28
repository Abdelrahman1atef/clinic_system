import { afterEach, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as branchesApi from '../../api/branches';
import * as accounting from '../../api/accounting';
import InventoryPurchasing from '../../components/accounting/InventoryPurchasing';
import { ApiError } from '../../api/client';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/accounting', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/accounting')>(),
  listAccountingStockBalances: vi.fn(), listAccountingStockMovements: vi.fn(),
  listAccountingSuppliers: vi.fn(), listAccountingSupplierBills: vi.fn(),
  listAccountingStockItems: vi.fn(), createAccountingStockItem: vi.fn(), receiveAccountingStock: vi.fn(), createAccountingStockMovement: vi.fn(),
}));
vi.mock('../../api/branches', async (importOriginal) => ({ ...await importOriginal<typeof import('../../api/branches')>(), list: vi.fn() }));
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

/**
 * #990: the receive and movement forms live here now, unchanged. These are the same cases the accounting page carried - the
 * point of moving a form is that its behaviour moves with it, not that it is rewritten.
 */
const writer = { ...adminUser, permissions: [...adminUser.permissions, 'core.inventory:read', 'inventory:prepare'] };
const shelf = () => {
  vi.mocked(accounting.listAccountingStockBalances).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingStockMovements).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingSuppliers).mockResolvedValue([{ id: 'supplier-1', code: 'SUP', name: 'Supplier', tax_reference: null }]);
  vi.mocked(accounting.listAccountingSupplierBills).mockResolvedValue([]);
  vi.mocked(accounting.listAccountingStockItems).mockResolvedValue([{ id: 'item-1', sku: 'GLOVE', name: 'Gloves', unit: 'box' }]);
  vi.mocked(branchesApi.list).mockResolvedValue([{ id: 'branch-1', organization_id: 'org-1', name: 'Main', name_ar: 'الرئيسي', code: 'MAIN', address: null,
    city: null, country: 'SA', phone: null, email: null, is_main: true, status: 'active' }]);
  vi.mocked(accounting.receiveAccountingStock).mockClear();
};

it('records a receipt from the shelf, sending thousandths and minor units for what the operator typed', async () => {
  shelf();
  vi.mocked(accounting.receiveAccountingStock).mockResolvedValue({ id: 'receipt-1', lines: [{ id: 'line-1', item_id: 'item-1', quantity_milli: '3000', unit_cost_minor: '200' }] });
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<InventoryPurchasing />, { user: writer });
  await screen.findByRole('heading', { name: 'Inventory and purchasing' });

  // #1027: the supplier is chosen, not defaulted. It used to arrive pre-selected, which is the silent purchase this change removes.
  await actor.selectOptions(document.querySelector<HTMLSelectElement>('select[name="receipt_supplier"]')!, 'supplier-1');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="receipt_number"]')!, 'GRN-42');
  // 3 boxes at 2.00 is what the shelf count says; the API takes 3000 and 200.
  await actor.type(document.querySelector<HTMLInputElement>('input[name="quantity_milli"]')!, '3');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="unit_cost_minor"]')!, '2.00');
  await actor.click(screen.getByRole('button', { name: 'Record stock receipt' }));
  await waitFor(() => expect(accounting.receiveAccountingStock).toHaveBeenCalledWith(expect.objectContaining({
    supplier_id: 'supplier-1', branch_id: 'branch-1', receipt_number: 'GRN-42',
    lines: [{ item_id: 'item-1', quantity_milli: '3000', unit_cost_minor: '200' }],
  }), expect.any(String)));
});

/**
 * #1027: the other half of the receipt form. A box of samples has no supplier and no invoice number, so the form must not ask
 * for them - and must not fill one in behind the operator's back. The two keys are absent from the body rather than empty:
 * the server refuses a supplier that is present on a non-purchase, and refuses the pair if either is sent.
 */
it('records a gift or a sample with no supplier and no number, and sends neither key', async () => {
  shelf();
  vi.mocked(accounting.receiveAccountingStock).mockResolvedValue({ id: 'receipt-2', lines: [{ id: 'line-2', item_id: 'item-1', quantity_milli: '5000', unit_cost_minor: '0' }] });
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<InventoryPurchasing />, { user: writer });
  await screen.findByRole('heading', { name: 'Inventory and purchasing' });

  await actor.selectOptions(document.querySelector<HTMLSelectElement>('select[name="receipt_source"]')!, 'gift_or_sample');
  // The purchase's own fields are gone, not merely optional.
  expect(document.querySelector('select[name="receipt_supplier"]')).toBeNull();
  expect(document.querySelector('input[name="receipt_number"]')).toBeNull();

  await actor.type(document.querySelector<HTMLInputElement>('input[name="quantity_milli"]')!, '5');
  await actor.click(screen.getByRole('button', { name: 'Record stock receipt' }));
  await waitFor(() => expect(accounting.receiveAccountingStock).toHaveBeenCalledWith({
    source: 'gift_or_sample', branch_id: 'branch-1', received_on: expect.any(String),
    // A blank price is a zero-value line: the wire field is required and a missing key is a 500 at `BigInt(line.unit_cost_minor)`.
    lines: [{ item_id: 'item-1', quantity_milli: '5000', unit_cost_minor: '0' }],
  }, expect.any(String)));
  const body = vi.mocked(accounting.receiveAccountingStock).mock.calls[0][0];
  expect('supplier_id' in body).toBe(false);
  expect('receipt_number' in body).toBe(false);
});

/**
 * #1027: the refusal belongs to the field that has to change. The server words it in the person's own language
 * (see the server's own locale files under `server/src/config/locales`), so the screen's job is only to put it on the right control.
 */
it('shows a purchase refusal against the field the server names, not over the whole page', async () => {
  shelf();
  vi.mocked(accounting.receiveAccountingStock).mockRejectedValue(new ApiError(400, 'errors.validation_error', {
    supplier_id: 'A purchase needs a supplier. Choose one, or record the stock as a gift or a sample.',
  }));
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<InventoryPurchasing />, { user: writer });
  await screen.findByRole('heading', { name: 'Inventory and purchasing' });

  await actor.type(document.querySelector<HTMLInputElement>('input[name="receipt_number"]')!, 'GRN-46');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="quantity_milli"]')!, '2');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="unit_cost_minor"]')!, '1.00');
  await actor.click(screen.getByRole('button', { name: 'Record stock receipt' }));

  const message = await screen.findByText(/A purchase needs a supplier/);
  // A cast, not a generic call: oxlint's TSX parser refuses `const x = document.querySelector<T>(...)!` at statement level, and
  // vitest parses through esbuild, which accepts it - so a green suite would not have caught this.
  const supplier = document.querySelector('select[name="receipt_supplier"]') as HTMLSelectElement;
  // The control carries the refusal: `aria-describedby` points at the element holding the words.
  expect(supplier.getAttribute('aria-describedby') ?? '').toContain(message.id);
  expect(supplier.getAttribute('aria-invalid')).toBe('true');
});

it('takes the digits an Arabic keyboard produces', async () => {
  shelf();
  vi.mocked(accounting.receiveAccountingStock).mockResolvedValue({ id: 'receipt-1', lines: [{ id: 'line-1', item_id: 'item-1', quantity_milli: '10000', unit_cost_minor: '8550' }] });
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<InventoryPurchasing />, { user: writer });
  await screen.findByRole('heading', { name: 'Inventory and purchasing' });

  await actor.type(document.querySelector<HTMLInputElement>('input[name="receipt_number"]')!, 'GRN-43');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="quantity_milli"]')!, '١٠');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="unit_cost_minor"]')!, '٨٥٫٥٠');
  await actor.click(screen.getByRole('button', { name: 'Record stock receipt' }));
  await waitFor(() => expect(accounting.receiveAccountingStock).toHaveBeenCalledWith(expect.objectContaining({
    lines: [{ item_id: 'item-1', quantity_milli: '10000', unit_cost_minor: '8550' }],
  }), expect.any(String)));
});

it('refuses more decimals than the quantity holds instead of rounding them away', async () => {
  shelf();
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<InventoryPurchasing />, { user: writer });
  await screen.findByRole('heading', { name: 'Inventory and purchasing' });

  await actor.type(document.querySelector<HTMLInputElement>('input[name="receipt_number"]')!, 'GRN-44');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="quantity_milli"]')!, '1.2345');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="unit_cost_minor"]')!, '2.00');
  await actor.click(screen.getByRole('button', { name: 'Record stock receipt' }));
  expect(await screen.findByText('The quantity takes numbers only, with at most 3 decimals.')).toBeInTheDocument();
  expect(accounting.receiveAccountingStock).not.toHaveBeenCalled();
});

it('refuses a receipt of zero, which parses and is not a quantity', async () => {
  shelf();
  await switchLanguage('en');
  const actor = userEvent.setup();
  renderPage(<InventoryPurchasing />, { user: writer });
  await screen.findByRole('heading', { name: 'Inventory and purchasing' });

  await actor.type(document.querySelector<HTMLInputElement>('input[name="receipt_number"]')!, 'GRN-45');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="quantity_milli"]')!, '0');
  await actor.type(document.querySelector<HTMLInputElement>('input[name="unit_cost_minor"]')!, '2.00');
  await actor.click(screen.getByRole('button', { name: 'Record stock receipt' }));
  expect(await screen.findByText('The quantity has to be more than zero.')).toBeInTheDocument();
  expect(accounting.receiveAccountingStock).not.toHaveBeenCalled();
});

it('hides every form from a viewer who may only read the shelf', async () => {
  shelf();
  await switchLanguage('en');
  renderPage(<InventoryPurchasing />, { user });
  await screen.findByRole('heading', { name: 'Inventory and purchasing' });
  expect(screen.queryByRole('button', { name: 'Record stock receipt' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Record movement' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Add stock item' })).not.toBeInTheDocument();
});
