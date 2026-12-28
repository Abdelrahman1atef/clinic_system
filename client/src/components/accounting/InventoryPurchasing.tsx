import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Input, PageHeader, Select, Skeleton, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import * as accounting from '../../api/accounting';
import { isApiError } from '../../api/client';
import * as branchesApi from '../../api/branches';
import { NotInPlanNotice } from '../plan/NotInPlanNotice';
import { useCurrency } from '../../hooks/useCurrency';
import { usePermissions } from '../../hooks/usePermissions';
import { formatMoney, formatPlainAmount } from '../../utils/money';
import { fromMinor, toMinor } from '../../utils/currencyUnits';
import { QUANTITY_DIGITS, formatQuantity, lineValueMinor, toMilli } from '../../utils/quantityUnits';
import { parseDecimal, parsePositiveDecimal } from '../../utils/numberInput';
import { localToday } from '../../utils/date';

/**
 * Owner ruling of 2026-12-23: the accountant reads inventory and purchasing and changes neither. This page is the read: what is
 * on the shelf, what moved, who the suppliers are and what they billed.
 *
 * #990: and it is also where stock is written. The receive and movement forms used to live inside العمليات المحاسبية, which told a
 * clinic that its stock was bookkeeping: a receptionist with `inventory:prepare` and no accounting grant had the permission to make
 * both calls and no screen to make them from. The forms moved here unchanged - same fields, same calls, same strings - and they
 * appear only for a viewer who may write. The supplier bill stayed behind: a bill is a payable, and it needs an activated book.
 *
 * #997: the shelf is not behind the ledger. Stock is stored against the clinic's book, but the server serves balances, movements
 * and suppliers before a book is activated (`server/tests/accounting/stock-without-book.test.ts` drives exactly that), so the
 * page shows them. What a clinic without a book cannot have is a *supplier bill*, and that refusal is the bills card's own
 * answer - it used to be the whole page's, because one `try` around four calls meant the first refusal blanked the screen into
 * «فمفيش مخزون يظهر» for a clinic that had stock on the shelf.
 */
export default function InventoryPurchasing() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const clinic = useCurrency();
  const [balances, setBalances] = useState<accounting.AccountingStockBalance[]>([]);
  const [movements, setMovements] = useState<Array<{ id: string; movement_kind: string; effective_day: string; reason: string; total_minor: string }>>([]);
  const [suppliers, setSuppliers] = useState<accounting.AccountingSupplier[]>([]);
  const [bills, setBills] = useState<accounting.AccountingSupplierBill[]>([]);
  const [branches, setBranches] = useState<branchesApi.Branch[]>([]);
  const [items, setItems] = useState<accounting.AccountingStockItem[]>([]);
  const [error, setError] = useState('');
  const [billsNotice, setBillsNotice] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [itemForm, setItemForm] = useState({ sku: '', name: '', unit: '' });
  const [receipt, setReceipt] = useState({ source: 'purchase' as accounting.ReceiptSource, supplier_id: '', branch_id: '', item_id: '', receipt_number: '',
    received_on: localToday(), quantity_milli: '', unit_cost_minor: '' });
  /** #1027: the server names the field each receipt refusal belongs to, so the refusal lands on the control that has to change. */
  const [receiptErrors, setReceiptErrors] = useState<Record<string, string>>({});
  const [movement, setMovement] = useState({ branch_id: '', item_id: '', movement_kind: 'consumption' as 'consumption' | 'transfer' | 'write_down' | 'loss', target_branch_id: '', quantity_milli: '', effective_day: localToday(), reason: '' });
  const writable = can('inventory', 'prepare');

  const reload = useCallback(async () => {
    // #997: two loads, not one. The shelf, the movements and the suppliers answer on their own; the bills are the one section
    // that needs an activated book, so a refusal there belongs to that card and must not take the rest of the page with it.
    const [stock, billRows] = await Promise.allSettled([
      Promise.all([accounting.listAccountingStockBalances(), accounting.listAccountingStockMovements(), accounting.listAccountingSuppliers()]),
      accounting.listAccountingSupplierBills(),
    ]);
    if (stock.status === 'fulfilled') {
      const [balanceRows, movementRows, supplierRows] = stock.value;
      setBalances(balanceRows); setMovements(movementRows); setSuppliers(supplierRows); setError('');
      // #1027: no default supplier. This used to pre-select the first supplier in the list, which turned "a box of samples
      // arrived" into "we bought it from the first supplier on file" without anyone touching the field - a silent purchase
      // in a clinic's books. The source decides which fields exist now, and a purchase asks for the supplier it needs.
    } else {
      const message = stock.reason instanceof Error ? stock.reason.message : '';
      setError(message || t('accounting.inventory.load_error'));
    }
    if (billRows.status === 'fulfilled') {
      setBills(billRows.value); setBillsNotice('');
    } else {
      const message = billRows.reason instanceof Error ? billRows.reason.message : '';
      // No activated book yet: nothing has been billed to a book that does not exist. Said as a state with a next step, on the
      // card it belongs to, not as an error over a shelf that is full.
      setBills([]);
      setBillsNotice(/book_not_activated/.test(message) ? t('accounting.inventory.book_inactive') : message || t('accounting.inventory.load_error'));
    }
    setLoading(false);
  }, [t]);
  useEffect(() => { void reload(); }, [reload]);

  /**
   * #990: the form's own data - the branches to receive into and the items to receive - is loaded only for a viewer who may
   * write. A reader's page makes the same three calls it always made, so the read-only path cannot start failing on a list it
   * never needed.
   */
  const loadFormData = useCallback(async () => {
    if (!writable) return;
    try {
      const [branchRows, itemRows] = await Promise.all([branchesApi.list(), accounting.listAccountingStockItems()]);
      setBranches(branchRows); setItems(itemRows);
      const branchId = branchRows[0]?.id ?? '';
      setReceipt((value) => ({ ...value, branch_id: value.branch_id || branchId, item_id: value.item_id || itemRows[0]?.id || '' }));
      setMovement((value) => ({ ...value, branch_id: value.branch_id || branchId, item_id: value.item_id || itemRows[0]?.id || '' }));
    } catch (e) { setError(e instanceof Error ? e.message : t('accounting.inventory.load_error')); }
  }, [t, writable]);
  useEffect(() => { void loadFormData(); }, [loadFormData]);

  async function save(action: () => Promise<unknown>, success: string) {
    setSaving(true); setError(''); setNotice('');
    try { await action(); setNotice(t(success)); await reload(); await loadFormData(); }
    catch (e) { setError(e instanceof Error ? e.message : t('accounting.operations.save_error')); }
    finally { setSaving(false); }
  }

  const language = i18n.language;
  /** 079/#927: the clinic's own currency digits, not a hardcoded two - a Kuwaiti clinic's stock is valued in three. */
  const amount = (minor: string) => formatPlainAmount(fromMinor(Number(minor), clinic.digits), clinic.currency, language);
  const quantity = (milli: string) => formatQuantity(milli, language);
  const quantityError = t('accounting.operations.quantity_invalid', { digits: QUANTITY_DIGITS });
  const moneyError = t('accounting.operations.money_invalid', { digits: clinic.digits });
  /** Zero parses and is not a quantity: the server refuses it, so the control must not offer it. */
  const quantityMessage = (code: string) => (code === 'zero' ? t('accounting.operations.quantity_positive') : quantityError);
  const unitOf = (itemId: string) => items.find((item) => item.id === itemId)?.unit ?? '';
  const nameOf = (itemId: string) => items.find((item) => item.id === itemId)?.name ?? '';
  const branchOptions = [{ value: '', label: t('accounting.operations.choose_branch') }, ...branches.map((branch) => ({ value: branch.id, label: branch.name }))];
  const itemOptions = [{ value: '', label: t('accounting.operations.choose_item') }, ...items.map((item) => ({ value: item.id, label: `${item.sku} · ${item.name}` }))];
  const supplierOptions = [{ value: '', label: t('accounting.operations.choose_supplier') }, ...suppliers.map((row) => ({ value: row.id, label: `${row.code} · ${row.name}` }))];
  const choose = (label: string, name: string, value: string, onChange: (next: string) => void, options: Array<{ value: string; label: string }>) =>
    <Select name={name} label={label} value={value} onChange={(event) => onChange(event.target.value)} options={options} />;

  const receiptQuantity = parsePositiveDecimal(receipt.quantity_milli, QUANTITY_DIGITS);
  const receiptCost = parseDecimal(receipt.unit_cost_minor, clinic.digits);
  const purchasing = receipt.source === 'purchase';
  /**
   * #1002/#1027: a blank price on a gift, a sample, a return or a transfer is a zero-value line, not a missing one - the wire
   * field stays required because `BigInt(line.unit_cost_minor)` on a missing key is a 500, not a free line. A purchase still
   * has to name what it paid.
   */
  const receiptCostMinor = receiptCost.ok ? toMinor(receiptCost.value, clinic.digits) : purchasing ? null : 0;
  const receiptSummary = receiptQuantity.ok && receiptCostMinor !== null
    ? t('accounting.operations.receive_summary', {
      quantity: quantity(String(toMilli(receiptQuantity.value))), unit: unitOf(receipt.item_id),
      money: formatMoney(fromMinor(lineValueMinor(toMilli(receiptQuantity.value), receiptCostMinor), clinic.digits), clinic.currency, language),
    })
    : '';
  const movementQuantity = parsePositiveDecimal(movement.quantity_milli, QUANTITY_DIGITS);
  const movementSummary = movementQuantity.ok
    ? t('accounting.operations.movement_summary', {
      kind: t(`accounting.operations.${movement.movement_kind}`), quantity: quantity(String(toMilli(movementQuantity.value))),
      unit: unitOf(movement.item_id), item: nameOf(movement.item_id),
    })
    : '';

  async function receiveStock(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(''); setNotice(''); setReceiptErrors({});
    try {
      if (!receiptQuantity.ok) { setError(quantityMessage(receiptQuantity.code)); return; }
      if (receiptCostMinor === null) { setError(moneyError); return; }
      await accounting.receiveAccountingStock({
        source: receipt.source,
        // #1002: a supplier and a number belong to a purchase. Sent empty, the server refuses them; sent at all, it refuses the
        // pair - so a gift's body carries neither key rather than carrying an empty string.
        ...(purchasing ? { supplier_id: receipt.supplier_id, receipt_number: receipt.receipt_number } : {}),
        branch_id: receipt.branch_id, received_on: receipt.received_on,
        lines: [{ item_id: receipt.item_id, quantity_milli: String(toMilli(receiptQuantity.value)), unit_cost_minor: String(receiptCostMinor) }],
      }, crypto.randomUUID());
      setReceipt((value) => ({ ...value, receipt_number: '', quantity_milli: '', unit_cost_minor: '' }));
      setNotice(t('accounting.operations.received'));
      await reload();
    } catch (e) {
      // #1027: the four receipt refusals arrive with the field they belong to (`supplier_id`, `receipt_number`), already worded
      // in the person's language by the server's own locale files. Shown on that control, they say what to change; shown over the
      // page they are a sentence to re-read and guess at.
      const named = isApiError(e)
        ? Object.fromEntries(Object.entries(e.fieldErrors).filter(([field]) => field === 'supplier_id' || field === 'receipt_number'))
        : {};
      if (Object.keys(named).length > 0) { setReceiptErrors(named); return; }
      setError(e instanceof Error ? e.message : t('accounting.operations.save_error'));
    } finally { setSaving(false); }
  }
  async function recordMovement(event: FormEvent) {
    event.preventDefault();
    if (!movementQuantity.ok) { setError(quantityMessage(movementQuantity.code)); return; }
    await save(() => accounting.createAccountingStockMovement({ branch_id: movement.branch_id,
      ...(movement.movement_kind === 'transfer' ? { target_branch_id: movement.target_branch_id } : {}), movement_kind: movement.movement_kind,
      effective_day: movement.effective_day, reason: movement.reason,
      lines: [{ item_id: movement.item_id, quantity_milli: String(toMilli(movementQuantity.value)) }] }, crypto.randomUUID()), 'accounting.operations.moved');
    setMovement((value) => ({ ...value, quantity_milli: '', reason: '' }));
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('accounting.inventory.title')} subtitle={t('accounting.inventory.description')} />
      {/* 079 (WP-15 T098-03): an inventory capability the plan withholds keeps its records readable and turns every other action off. The API
          refuses those writes on its own; this says why the page has none, and names the capability rather than "a module". */}
      <NotInPlanNotice module="core.inventory" />
      {error ? <Alert variant="error">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {loading ? <Skeleton /> : (
        <>
          {/* #990: the writes belong to the shelf. Same fields, same calls, same strings as the accounting page carried. */}
          {writable && <div className="grid gap-4 xl:grid-cols-2">
            <Card className="space-y-3 p-4">
              <h2 className="font-semibold">{t('accounting.inventory.record_title')}</h2>
              {purchasing && suppliers.length === 0 && <Alert variant="warning">{t('accounting.inventory.no_suppliers')}</Alert>}
              <h3 className="font-medium">{t('accounting.inventory.item_title')}</h3>
              <form className="grid gap-3 sm:grid-cols-3" onSubmit={(event) => void (event.preventDefault(), void save(() => accounting.createAccountingStockItem(itemForm), 'accounting.operations.saved'))}>
                <Input name="stock_sku" label={t('accounting.operations.sku')} value={itemForm.sku} onChange={(event) => setItemForm({ ...itemForm, sku: event.target.value })} required />
                <Input name="stock_name" label={t('accounting.operations.name')} value={itemForm.name} onChange={(event) => setItemForm({ ...itemForm, name: event.target.value })} required />
                <Input name="stock_unit" label={t('accounting.operations.unit')} value={itemForm.unit} onChange={(event) => setItemForm({ ...itemForm, unit: event.target.value })} required />
                <div className="self-end"><Button type="submit" disabled={saving}>{t('accounting.operations.add_item')}</Button></div>
              </form>
            </Card>
            <Card className="space-y-3 p-4">
              <h2 className="font-semibold">{t('accounting.operations.receive_stock')}</h2>
              <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void receiveStock(event)}>
                {/* #1027: the source first, because it decides which of the fields below exist. A purchase is from a supplier with a
                    receipt number; a gift, a sample, a return or a transfer from another branch has neither, and the server numbers it. */}
                <Select name="receipt_source" label={t('accounting.operations.source')} value={receipt.source}
                  onChange={(event) => setReceipt({ ...receipt, source: event.target.value as accounting.ReceiptSource, supplier_id: '', receipt_number: '' })}
                  options={accounting.RECEIPT_SOURCES.map((value) => ({ value, label: t(`accounting.operations.source_${value}`) }))} />
                {purchasing && <Select name="receipt_supplier" label={t('accounting.operations.supplier')} value={receipt.supplier_id}
                  onChange={(event) => setReceipt({ ...receipt, supplier_id: event.target.value })} options={supplierOptions} error={receiptErrors.supplier_id} />}
                {choose(t('accounting.operations.item'), 'receipt_item', receipt.item_id, (v) => setReceipt({ ...receipt, item_id: v }), itemOptions)}
                {choose(t('accounting.operations.branch'), 'receipt_branch', receipt.branch_id, (v) => setReceipt({ ...receipt, branch_id: v }), branchOptions)}
                {/* A purchase keeps its own number, so it is asked for; a supplier-less receipt is numbered by the server, and the
                    field is not offered - sending one is the refusal `accounting.receipt_number_not_allowed`. */}
                {purchasing && <Input name="receipt_number" label={t('accounting.operations.receipt_number')} value={receipt.receipt_number}
                  onChange={(event) => setReceipt({ ...receipt, receipt_number: event.target.value })} error={receiptErrors.receipt_number} />}
                <Input name="received_on" label={t('accounting.operations.date')} type="date" value={receipt.received_on} onChange={(event) => setReceipt({ ...receipt, received_on: event.target.value })} required />
                <Input name="quantity_milli" label={t('accounting.operations.quantity_milli')} inputMode="decimal" hint={unitOf(receipt.item_id) ? t('accounting.operations.quantity_hint', { unit: unitOf(receipt.item_id) }) : undefined} value={receipt.quantity_milli} onChange={(event) => setReceipt({ ...receipt, quantity_milli: event.target.value })} required />
                <Input name="unit_cost_minor" label={t('accounting.operations.unit_cost_minor', { currency: clinic.currency })} inputMode="decimal"
                  hint={purchasing ? undefined : t('accounting.operations.unit_cost_optional')} value={receipt.unit_cost_minor}
                  onChange={(event) => setReceipt({ ...receipt, unit_cost_minor: event.target.value })} />
                {/* The button keys on the item alone: a purchase with no supplier must reach the server to be told which field is
                    missing, rather than sit behind a dead button the person cannot explain. */}
                <div className="self-end"><Button type="submit" disabled={saving || !receipt.item_id}>{t('accounting.operations.receive_stock')}</Button></div>
                {receiptSummary && <p className="text-sm text-text-secondary sm:col-span-2">{receiptSummary}</p>}
              </form>
            </Card>
          </div>}
          {writable && <Card className="space-y-3 p-4">
            <h2 className="font-semibold">{t('accounting.operations.record_movement')}</h2>
            <form className="grid gap-3 sm:grid-cols-3" onSubmit={(event) => void recordMovement(event)}>
              {choose(t('accounting.operations.item'), 'movement_item', movement.item_id, (v) => setMovement({ ...movement, item_id: v }), itemOptions)}
              {choose(t('accounting.operations.branch'), 'movement_branch', movement.branch_id, (v) => setMovement({ ...movement, branch_id: v }), branchOptions)}
              {choose(t('accounting.operations.movement_kind'), 'movement_kind', movement.movement_kind, (v) => setMovement({ ...movement, movement_kind: v as typeof movement.movement_kind }), ['consumption', 'transfer', 'write_down', 'loss'].map((v) => ({ value: v, label: t(`accounting.operations.${v}`) })))}
              {movement.movement_kind === 'transfer' && choose(t('accounting.operations.target_branch'), 'target_branch', movement.target_branch_id, (v) => setMovement({ ...movement, target_branch_id: v }), branchOptions.filter((row) => row.value !== movement.branch_id))}
              <Input name="movement_quantity" label={t('accounting.operations.quantity_milli')} inputMode="decimal" hint={unitOf(movement.item_id) ? t('accounting.operations.quantity_hint', { unit: unitOf(movement.item_id) }) : undefined} value={movement.quantity_milli} onChange={(event) => setMovement({ ...movement, quantity_milli: event.target.value })} required />
              <Input name="movement_date" label={t('accounting.operations.date')} type="date" value={movement.effective_day} onChange={(event) => setMovement({ ...movement, effective_day: event.target.value })} required />
              <Input name="movement_reason" label={t('accounting.operations.reason')} value={movement.reason} onChange={(event) => setMovement({ ...movement, reason: event.target.value })} required />
              <div className="self-end"><Button type="submit" disabled={saving || !movement.item_id || (movement.movement_kind === 'transfer' && !movement.target_branch_id)}>{t('accounting.operations.record_movement')}</Button></div>
              {movementSummary && <p className="text-sm text-text-secondary sm:col-span-3">{movementSummary}</p>}
            </form>
          </Card>}
          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">{t('accounting.inventory.on_hand')}</h2>
            <Table>
              <TableHead><TableRow>
                <TableHeaderCell>{t('accounting.operations.sku')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.operations.name')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.inventory.branch')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.inventory.quantity')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.inventory.value')}</TableHeaderCell>
              </TableRow></TableHead>
              <TableBody>
                {balances.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{row.item.sku}</TableCell>
                    <TableCell>{row.item.name}</TableCell>
                    <TableCell>{language.startsWith('ar') && row.branch.name_ar ? row.branch.name_ar : row.branch.name}</TableCell>
                    <TableCell>{quantity(row.quantity_milli)} {row.item.unit}</TableCell>
                    <TableCell>{amount(row.value_minor)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">{t('accounting.inventory.movements')}</h2>
            <Table>
              <TableHead><TableRow>
                <TableHeaderCell>{t('accounting.inventory.day')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.inventory.kind')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.operations.reason')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.inventory.value')}</TableHeaderCell>
              </TableRow></TableHead>
              <TableBody>
                {movements.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{row.effective_day}</TableCell>
                    <TableCell>{t(`accounting.inventory.kind_${row.movement_kind}`)}</TableCell>
                    <TableCell>{row.reason}</TableCell>
                    <TableCell>{amount(row.total_minor)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">{t('accounting.inventory.suppliers')}</h2>
            <Table>
              <TableHead><TableRow>
                <TableHeaderCell>{t('accounting.inventory.code')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.operations.name')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.inventory.tax_reference')}</TableHeaderCell>
              </TableRow></TableHead>
              <TableBody>
                {suppliers.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{row.code}</TableCell>
                    <TableCell>{row.name}</TableCell>
                    <TableCell>{row.tax_reference ?? ''}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">{t('accounting.inventory.bills')}</h2>
            {/* #997: the one section that needs an activated book says so here, and the shelf above it stays readable. */}
            {billsNotice ? <Alert variant="warning">{billsNotice}</Alert> : null}
            <Table>
              <TableHead><TableRow>
                <TableHeaderCell>{t('accounting.inventory.supplier_number')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.inventory.supplier')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.inventory.due')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.inventory.total')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.inventory.outstanding')}</TableHeaderCell>
              </TableRow></TableHead>
              <TableBody>
                {bills.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{row.supplier_number}</TableCell>
                    <TableCell>{row.supplier.name}</TableCell>
                    <TableCell>{row.due_day}</TableCell>
                    <TableCell>{amount(row.total_minor)}</TableCell>
                    <TableCell>{amount(row.outstanding_minor)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </>
      )}
    </div>
  );
}
