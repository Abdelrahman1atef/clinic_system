import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Input, PageHeader, Select, Skeleton, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import * as accounting from '../../api/accounting';
import * as branchesApi from '../../api/branches';
import { usePermissions } from '../../hooks/usePermissions';
import { useConfirm } from '../../hooks/useConfirm';
import { useCurrency } from '../../hooks/useCurrency';
import { formatMoney, formatPlainAmount } from '../../utils/money';
import { fromMinor, toMinor } from '../../utils/currencyUnits';
import { QUANTITY_DIGITS, formatQuantity, lineValueMinor, toMilli } from '../../utils/quantityUnits';
import { parseDecimal, parsePositiveDecimal } from '../../utils/numberInput';
import AccountingReconciliation from './AccountingReconciliation';

const today = () => new Date().toISOString().slice(0, 10);
const month = () => today().slice(0, 7);
export default function AccountingOperations() {
  const { t, i18n } = useTranslation(); const { can } = usePermissions();
  const { confirm, confirmDialog } = useConfirm();
  const clinic = useCurrency();
  const [accounts, setAccounts] = useState<accounting.AccountingChartAccount[]>([]);
  const [branches, setBranches] = useState<branchesApi.Branch[]>([]);
  const [suppliers, setSuppliers] = useState<accounting.AccountingSupplier[]>([]);
  const [stockItems, setStockItems] = useState<accounting.AccountingStockItem[]>([]);
  const [balances, setBalances] = useState<accounting.AccountingStockBalance[]>([]);
  const [movements, setMovements] = useState<Array<{ id: string; movement_kind: string; effective_day: string; reason: string; total_minor: string }>>([]);
  const [bills, setBills] = useState<accounting.AccountingSupplierBill[]>([]);
  const [schedules, setSchedules] = useState<{ contracts: accounting.AccountingContractSchedule[]; assets: accounting.AccountingFixedAsset[] }>({ contracts: [], assets: [] });
  const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false);
  const [paymentAmounts, setPaymentAmounts] = useState<Record<string, string>>({});
  const [receiptForBill, setReceiptForBill] = useState<accounting.AccountingStockReceipt | null>(null);
  const [supplierForm, setSupplierForm] = useState({ code: '', name: '', tax_reference: '' });
  const [itemForm, setItemForm] = useState({ sku: '', name: '', unit: '' });
  const [receipt, setReceipt] = useState({ supplier_id: '', branch_id: '', item_id: '', receipt_number: '', received_on: today(), quantity_milli: '', unit_cost_minor: '' });
  const [supplierInvoice, setSupplierInvoice] = useState({ supplier_number: '', invoice_day: today(), due_day: today(), net_minor: '', tax_minor: '0' });
  const [movement, setMovement] = useState({ branch_id: '', item_id: '', movement_kind: 'consumption' as 'consumption' | 'transfer' | 'write_down' | 'loss', target_branch_id: '', quantity_milli: '', effective_day: today(), reason: '' });
  const [contract, setContract] = useState({ branch_id: '', name: '', mode: 'prepaid' as 'prepaid' | 'accrual', start_month: month(), end_month: month(), total_minor: '', expense_account_id: '', prepayment_account_id: '', funding_account_id: '' });
  const [asset, setAsset] = useState({ branch_id: '', asset_number: '', name: '', location: '', asset_account_id: '', funding_account_id: '', cost_minor: '', residual_minor: '0', acquired_on: today(), in_service_on: today(), useful_months: '36' });
  const writable = can('accounting', 'prepare');
  const reload = useCallback(async () => {
    try {
      const [accountRows, branchRows, supplierRows, stockItemRows, balanceRows, movementRows, billRows, schedulesRow] = await Promise.all([
        accounting.listAccountingChartAccounts(), branchesApi.list(), accounting.listAccountingSuppliers(), accounting.listAccountingStockItems(),
        accounting.listAccountingStockBalances(), accounting.listAccountingStockMovements(), accounting.listAccountingSupplierBills(), accounting.listAccountingCostSchedules(),
      ]);
      setAccounts(accountRows); setBranches(branchRows); setSuppliers(supplierRows); setStockItems(stockItemRows); setBalances(balanceRows); setMovements(movementRows); setBills(billRows); setSchedules(schedulesRow);
      const branchId = branchRows[0]?.id ?? '';
      setReceipt((value) => ({ ...value, supplier_id: value.supplier_id || supplierRows[0]?.id || '', item_id: value.item_id || stockItemRows[0]?.id || '', branch_id: value.branch_id || branchId }));
      setMovement((value) => ({ ...value, item_id: value.item_id || stockItemRows[0]?.id || '', branch_id: value.branch_id || branchId }));
      setContract((value) => ({ ...value, branch_id: value.branch_id || branchId,
        expense_account_id: value.expense_account_id || accountRows.find((account) => account.type === 'expense' && !account.is_control)?.id || '',
        prepayment_account_id: value.prepayment_account_id || accountRows.find((account) => account.source_mapping === 'prepaid_expense')?.id || '',
        funding_account_id: value.funding_account_id || accountRows.find((account) => account.type === 'asset' && account.source_mapping === 'bank')?.id || '' }));
      setAsset((value) => ({ ...value, branch_id: value.branch_id || branchId,
        asset_account_id: value.asset_account_id || accountRows.find((account) => account.type === 'asset' && !account.is_control && account.allows_posting && !account.source_mapping)?.id || '',
        funding_account_id: value.funding_account_id || accountRows.find((account) => account.type === 'asset' && account.source_mapping === 'bank')?.id || '' }));
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : t('accounting.operations.load_error')); }
    finally { setLoading(false); }
  }, [t]);
  useEffect(() => { void reload(); }, [reload]);
  async function save(action: () => Promise<unknown>, success: string) {
    setSaving(true); setError(''); setNotice('');
    try { await action(); setNotice(t(success)); await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : t('accounting.operations.save_error')); }
    finally { setSaving(false); }
  }
  const assetAccounts = accounts.filter((row) => row.type === 'asset' && !row.is_control && row.allows_posting).map((row) => ({ value: row.id, label: `${row.code} · ${row.name_en}` }));
  const expenseAccounts = accounts.filter((row) => row.type === 'expense' && !row.is_control && row.allows_posting).map((row) => ({ value: row.id, label: `${row.code} · ${row.name_en}` }));
  const cashAccounts = accounts.filter((row) => row.type === 'asset' && row.allows_posting && ['bank', 'cash_drawer'].includes(row.source_mapping ?? '')).map((row) => ({ value: row.id, label: `${row.code} · ${row.name_en}` }));
  const branchOptions = [{ value: '', label: t('accounting.operations.choose_branch') }, ...branches.map((branch) => ({ value: branch.id, label: branch.name }))];
  const itemOptions = [{ value: '', label: t('accounting.operations.choose_item') }, ...stockItems.map((item) => ({ value: item.id, label: `${item.sku} · ${item.name}` }))];
  const choose = (label: string, name: string, value: string, onChange: (next: string) => void, options: Array<{ value: string; label: string }>) =>
    <Select name={name} label={label} value={value} onChange={(event) => onChange(event.target.value)} options={options} />;
  async function onSubmit(event: FormEvent, action: () => Promise<unknown>, success: string) { event.preventDefault(); await save(action, success); }

  /**
   * 079/#927: what the operator typed, in the units the database keeps - and nothing at all when the field cannot hold it.
   *
   * The forms used to take the stored unit directly, so 10 boxes was stored as 0.01 and 85.50 was refused by the server's
   * integer validator. Both directions now go through `parseDecimal`: entry converts here, display converts back below, and
   * the two cannot drift because they are the same two helpers.
   */
  const language = i18n.language;
  const money = (minor: number | string) => formatPlainAmount(fromMinor(Number(minor), clinic.digits), clinic.currency, language);
  const quantity = (milli: number | string) => formatQuantity(milli, language);
  const quantityError = t('accounting.operations.quantity_invalid', { digits: QUANTITY_DIGITS });
  const moneyError = t('accounting.operations.money_invalid', { digits: clinic.digits });
  /** Zero parses and is not a quantity: the server refuses it, so the control must not offer it. */
  const quantityMessage = (code: string) => (code === 'zero' ? t('accounting.operations.quantity_positive') : quantityError);
  const moneyMessage = (code: string) => (code === 'zero' ? t('accounting.operations.money_positive') : moneyError);
  const unitOf = (itemId: string) => stockItems.find((item) => item.id === itemId)?.unit ?? '';
  const nameOf = (itemId: string) => stockItems.find((item) => item.id === itemId)?.name ?? '';

  const receiptQuantity = parsePositiveDecimal(receipt.quantity_milli, QUANTITY_DIGITS);
  const receiptCost = parseDecimal(receipt.unit_cost_minor, clinic.digits);
  const receiptSummary = receiptQuantity.ok && receiptCost.ok
    ? t('accounting.operations.receive_summary', {
      quantity: quantity(toMilli(receiptQuantity.value)), unit: unitOf(receipt.item_id),
      money: formatMoney(fromMinor(lineValueMinor(toMilli(receiptQuantity.value), toMinor(receiptCost.value, clinic.digits)), clinic.digits), clinic.currency, language),
    })
    : '';
  const movementQuantity = parsePositiveDecimal(movement.quantity_milli, QUANTITY_DIGITS);
  const movementSummary = movementQuantity.ok
    ? t('accounting.operations.movement_summary', {
      kind: t(`accounting.operations.${movement.movement_kind}`), quantity: quantity(toMilli(movementQuantity.value)),
      unit: unitOf(movement.item_id), item: nameOf(movement.item_id),
    })
    : '';
  const billNet = parseDecimal(supplierInvoice.net_minor, clinic.digits);
  const billTax = parseDecimal(supplierInvoice.tax_minor, clinic.digits);
  const billSummary = billNet.ok && billTax.ok
    ? t('accounting.operations.bill_summary', {
      net: formatMoney(fromMinor(toMinor(billNet.value, clinic.digits), clinic.digits), clinic.currency, language),
      tax: formatMoney(fromMinor(toMinor(billTax.value, clinic.digits), clinic.digits), clinic.currency, language),
      total: formatMoney(fromMinor(toMinor(billNet.value, clinic.digits) + toMinor(billTax.value, clinic.digits), clinic.digits), clinic.currency, language),
    })
    : '';

  async function receiveStock(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    try {
      if (!receiptQuantity.ok) { setError(quantityMessage(receiptQuantity.code)); return; }
      if (!receiptCost.ok) { setError(moneyError); return; }
      const created = await accounting.receiveAccountingStock({ supplier_id: receipt.supplier_id, branch_id: receipt.branch_id, receipt_number: receipt.receipt_number,
        received_on: receipt.received_on, lines: [{ item_id: receipt.item_id, quantity_milli: String(toMilli(receiptQuantity.value)),
          unit_cost_minor: String(toMinor(receiptCost.value, clinic.digits)) }] }, crypto.randomUUID());
      setReceiptForBill(created); setNotice(t('accounting.operations.received')); await reload();
    } catch (e) { setError(e instanceof Error ? e.message : t('accounting.operations.save_error')); }
    finally { setSaving(false); }
  }
  async function issueSupplierBill(event: FormEvent) {
    event.preventDefault(); if (!receiptForBill?.lines[0]) return;
    if (!billNet.ok || !billTax.ok) { setError(moneyError); return; }
    const net = String(toMinor(billNet.value, clinic.digits));
    const tax = String(toMinor(billTax.value, clinic.digits));
    await save(() => accounting.createAccountingSupplierBill({ receipt_id: receiptForBill.id, supplier_number: supplierInvoice.supplier_number,
      invoice_day: supplierInvoice.invoice_day, due_day: supplierInvoice.due_day, net_minor: net, tax_minor: tax,
      lines: [{ receipt_line_id: receiptForBill.lines[0].id, quantity_milli: receiptForBill.lines[0].quantity_milli,
        net_minor: net, tax_minor: tax }] }, crypto.randomUUID()), 'accounting.operations.bill_saved');
    setReceiptForBill(null); setSupplierInvoice({ supplier_number: '', invoice_day: today(), due_day: today(), net_minor: '', tax_minor: '0' });
  }
  async function recordMovement(event: FormEvent) {
    event.preventDefault();
    if (!movementQuantity.ok) { setError(quantityMessage(movementQuantity.code)); return; }
    await save(() => accounting.createAccountingStockMovement({ branch_id: movement.branch_id,
      ...(movement.movement_kind === 'transfer' ? { target_branch_id: movement.target_branch_id } : {}), movement_kind: movement.movement_kind,
      effective_day: movement.effective_day, reason: movement.reason,
      lines: [{ item_id: movement.item_id, quantity_milli: String(toMilli(movementQuantity.value)) }] }, crypto.randomUUID()), 'accounting.operations.moved');
  }
  async function payBill(billId: string) {
    const parsed = parsePositiveDecimal(paymentAmounts[billId] ?? '', clinic.digits);
    if (!parsed.ok) { setError(moneyMessage(parsed.code)); return; }
    await save(() => accounting.payAccountingSupplierBill(billId,
      { amount_minor: String(toMinor(parsed.value, clinic.digits)), payment_method: 'bank_transfer', paid_on: today() }, crypto.randomUUID()), 'accounting.operations.payment_saved');
  }
  return <div className="space-y-4"><PageHeader title={t('accounting.operations.title')} />
    {confirmDialog}
    {error && <Alert variant="error">{error}</Alert>}{notice && <Alert variant="success">{notice}</Alert>}
    {loading ? <Skeleton className="h-32" /> : <>
      <AccountingReconciliation accounts={accounts} branches={branches} />
      {writable && <div className="grid gap-4 xl:grid-cols-2">
        <Card className="space-y-3 p-4"><h2 className="font-semibold">{t('accounting.operations.suppliers')}</h2>
          <form className="grid gap-3 sm:grid-cols-3" onSubmit={(event) => void onSubmit(event, () => accounting.createAccountingSupplier(supplierForm), 'accounting.operations.saved')}>
            <Input name="supplier_code" label={t('accounting.operations.code')} value={supplierForm.code} onChange={(event) => setSupplierForm({ ...supplierForm, code: event.target.value })} required />
            <Input name="supplier_name" label={t('accounting.operations.name')} value={supplierForm.name} onChange={(event) => setSupplierForm({ ...supplierForm, name: event.target.value })} required />
            <Input name="supplier_tax" label={t('accounting.operations.tax_reference')} value={supplierForm.tax_reference} onChange={(event) => setSupplierForm({ ...supplierForm, tax_reference: event.target.value })} />
            <Button type="submit" disabled={saving}>{t('accounting.operations.add_supplier')}</Button>
          </form>
          <ul className="text-sm">{suppliers.map((supplier) => <li key={supplier.id}>{supplier.code} · {supplier.name}</li>)}</ul>
        </Card>
        <Card className="space-y-3 p-4"><h2 className="font-semibold">{t('accounting.operations.stock')}</h2>
          <form className="grid gap-3 sm:grid-cols-4" onSubmit={(event) => void onSubmit(event, () => accounting.createAccountingStockItem(itemForm), 'accounting.operations.saved')}>
            <Input name="stock_sku" label={t('accounting.operations.sku')} value={itemForm.sku} onChange={(event) => setItemForm({ ...itemForm, sku: event.target.value })} required />
            <Input name="stock_name" label={t('accounting.operations.name')} value={itemForm.name} onChange={(event) => setItemForm({ ...itemForm, name: event.target.value })} required />
            <Input name="stock_unit" label={t('accounting.operations.unit')} value={itemForm.unit} onChange={(event) => setItemForm({ ...itemForm, unit: event.target.value })} required />
            <div className="self-end"><Button type="submit" disabled={saving}>{t('accounting.operations.add_item')}</Button></div>
          </form>
          {/* 079/#927: the same balance the read-only inventory page prints as 10 is printed as 10 here. It used to print the
              stored thousandths (10000), so the two screens disagreed and the operator could not tell which was true. */}
          <div className="overflow-x-auto"><Table numbered={false}><TableHead><TableRow><TableHeaderCell>{t('accounting.operations.item')}</TableHeaderCell><TableHeaderCell>{t('accounting.operations.branch')}</TableHeaderCell><TableHeaderCell>{t('accounting.operations.quantity_milli')}</TableHeaderCell><TableHeaderCell>{t('accounting.operations.value_minor', { currency: clinic.currency })}</TableHeaderCell></TableRow></TableHead>
            <TableBody>{balances.map((row) => <TableRow key={row.id}><TableCell>{row.item.sku} · {row.item.name}</TableCell><TableCell>{row.branch.name}</TableCell><TableCell>{quantity(row.quantity_milli)}</TableCell><TableCell>{money(row.value_minor)}</TableCell></TableRow>)}</TableBody></Table></div>
          <h3 className="font-medium">{t('accounting.operations.movement_history')}</h3>
          <ul className="space-y-1 text-sm">{movements.map((row) => <li key={row.id}>{row.effective_day.slice(0, 10)} · {t(`accounting.operations.${row.movement_kind}`, { defaultValue: row.movement_kind })} · {money(row.total_minor)} · {row.reason}</li>)}</ul>
          <form className="grid gap-3 sm:grid-cols-3" onSubmit={(event) => void receiveStock(event)}>
            {choose(t('accounting.operations.supplier'), 'receipt_supplier', receipt.supplier_id, (v) => setReceipt({ ...receipt, supplier_id: v }), [{ value: '', label: t('accounting.operations.choose_supplier') }, ...suppliers.map((row) => ({ value: row.id, label: `${row.code} · ${row.name}` }))])}
            {choose(t('accounting.operations.item'), 'receipt_item', receipt.item_id, (v) => setReceipt({ ...receipt, item_id: v }), itemOptions)}
            {choose(t('accounting.operations.branch'), 'receipt_branch', receipt.branch_id, (v) => setReceipt({ ...receipt, branch_id: v }), branchOptions)}
            <Input name="receipt_number" label={t('accounting.operations.receipt_number')} value={receipt.receipt_number} onChange={(event) => setReceipt({ ...receipt, receipt_number: event.target.value })} required />
            <Input name="received_on" label={t('accounting.operations.date')} type="date" value={receipt.received_on} onChange={(event) => setReceipt({ ...receipt, received_on: event.target.value })} required />
            <Input name="quantity_milli" label={t('accounting.operations.quantity_milli')} inputMode="decimal" hint={unitOf(receipt.item_id) ? t('accounting.operations.quantity_hint', { unit: unitOf(receipt.item_id) }) : undefined} value={receipt.quantity_milli} onChange={(event) => setReceipt({ ...receipt, quantity_milli: event.target.value })} required />
            <Input name="unit_cost_minor" label={t('accounting.operations.unit_cost_minor', { currency: clinic.currency })} inputMode="decimal" value={receipt.unit_cost_minor} onChange={(event) => setReceipt({ ...receipt, unit_cost_minor: event.target.value })} required />
            <Button type="submit" disabled={saving || !receipt.supplier_id || !receipt.item_id}>{t('accounting.operations.receive_stock')}</Button>
            {receiptSummary && <p className="text-sm text-text-secondary sm:col-span-3">{receiptSummary}</p>}
          </form>
          {receiptForBill && <form className="grid gap-3 rounded border p-3 sm:grid-cols-3" onSubmit={(event) => void issueSupplierBill(event)}>
            <h3 className="font-medium sm:col-span-3">{t('accounting.operations.issue_bill_for', { receipt: receipt.receipt_number })}</h3>
            <Input name="supplier_invoice_number" label={t('accounting.operations.supplier_invoice_number')} value={supplierInvoice.supplier_number} onChange={(event) => setSupplierInvoice({ ...supplierInvoice, supplier_number: event.target.value })} required />
            <Input name="supplier_invoice_day" label={t('accounting.operations.invoice_date')} type="date" value={supplierInvoice.invoice_day} onChange={(event) => setSupplierInvoice({ ...supplierInvoice, invoice_day: event.target.value })} required />
            <Input name="supplier_due_day" label={t('accounting.operations.due_date')} type="date" value={supplierInvoice.due_day} onChange={(event) => setSupplierInvoice({ ...supplierInvoice, due_day: event.target.value })} required />
            <Input name="supplier_net_minor" label={t('accounting.operations.net_minor', { currency: clinic.currency })} inputMode="decimal" value={supplierInvoice.net_minor} onChange={(event) => setSupplierInvoice({ ...supplierInvoice, net_minor: event.target.value })} required />
            <Input name="supplier_tax_minor" label={t('accounting.operations.tax_minor', { currency: clinic.currency })} inputMode="decimal" value={supplierInvoice.tax_minor} onChange={(event) => setSupplierInvoice({ ...supplierInvoice, tax_minor: event.target.value })} required />
            <Button type="submit" disabled={saving}>{t('accounting.operations.issue_bill')}</Button>
            {billSummary && <p className="text-sm text-text-secondary sm:col-span-3">{billSummary}</p>}
          </form>}
          <form className="grid gap-3 sm:grid-cols-3" onSubmit={(event) => void recordMovement(event)}>
            {choose(t('accounting.operations.item'), 'movement_item', movement.item_id, (v) => setMovement({ ...movement, item_id: v }), itemOptions)}
            {choose(t('accounting.operations.branch'), 'movement_branch', movement.branch_id, (v) => setMovement({ ...movement, branch_id: v }), branchOptions)}
            {choose(t('accounting.operations.movement_kind'), 'movement_kind', movement.movement_kind, (v) => setMovement({ ...movement, movement_kind: v as typeof movement.movement_kind }), ['consumption', 'transfer', 'write_down', 'loss'].map((v) => ({ value: v, label: t(`accounting.operations.${v}`) })))}
            {movement.movement_kind === 'transfer' && choose(t('accounting.operations.target_branch'), 'target_branch', movement.target_branch_id, (v) => setMovement({ ...movement, target_branch_id: v }), branchOptions.filter((row) => row.value !== movement.branch_id))}
            <Input name="movement_quantity" label={t('accounting.operations.quantity_milli')} inputMode="decimal" hint={unitOf(movement.item_id) ? t('accounting.operations.quantity_hint', { unit: unitOf(movement.item_id) }) : undefined} value={movement.quantity_milli} onChange={(event) => setMovement({ ...movement, quantity_milli: event.target.value })} required />
            <Input name="movement_date" label={t('accounting.operations.date')} type="date" value={movement.effective_day} onChange={(event) => setMovement({ ...movement, effective_day: event.target.value })} required />
            <Input name="movement_reason" label={t('accounting.operations.reason')} value={movement.reason} onChange={(event) => setMovement({ ...movement, reason: event.target.value })} required />
            <Button type="submit" disabled={saving || !movement.item_id || (movement.movement_kind === 'transfer' && !movement.target_branch_id)}>{t('accounting.operations.record_movement')}</Button>
            {movementSummary && <p className="text-sm text-text-secondary sm:col-span-3">{movementSummary}</p>}
          </form>
        </Card>
      </div>}
      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="space-y-3 p-4"><h2 className="font-semibold">{t('accounting.operations.contracts')}</h2>
          {writable && <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void onSubmit(event, () => accounting.createAccountingContract({ ...contract,
            ...(contract.mode === 'prepaid' && contract.prepayment_account_id ? { prepayment_account_id: contract.prepayment_account_id } : { prepayment_account_id: undefined }),
            ...(contract.funding_account_id ? { funding_account_id: contract.funding_account_id } : { funding_account_id: undefined }),
          }, crypto.randomUUID()), 'accounting.operations.saved')}>
            {choose(t('accounting.operations.branch'), 'contract_branch', contract.branch_id, (v) => setContract({ ...contract, branch_id: v }), branchOptions)}
            <Input name="contract_name" label={t('accounting.operations.name')} value={contract.name} onChange={(event) => setContract({ ...contract, name: event.target.value })} required />
            {choose(t('accounting.operations.contract_mode'), 'contract_mode', contract.mode, (v) => setContract({ ...contract, mode: v as typeof contract.mode }), ['prepaid', 'accrual'].map((v) => ({ value: v, label: t(`accounting.operations.${v}`) })))}
            <Input name="contract_start" label={t('accounting.operations.start_month')} type="month" value={contract.start_month} onChange={(event) => setContract({ ...contract, start_month: event.target.value })} required />
            <Input name="contract_end" label={t('accounting.operations.end_month')} type="month" value={contract.end_month} onChange={(event) => setContract({ ...contract, end_month: event.target.value })} required />
            <Input name="contract_total" label={t('accounting.operations.total_minor')} value={contract.total_minor} onChange={(event) => setContract({ ...contract, total_minor: event.target.value })} required />
            {choose(t('accounting.operations.expense_account'), 'contract_expense', contract.expense_account_id, (v) => setContract({ ...contract, expense_account_id: v }), [{ value: '', label: t('accounting.operations.choose_account') }, ...expenseAccounts])}
            {contract.mode === 'prepaid' && choose(t('accounting.operations.prepayment_account'), 'contract_prepayment', contract.prepayment_account_id, (v) => setContract({ ...contract, prepayment_account_id: v }), [{ value: '', label: t('accounting.operations.choose_account') }, ...assetAccounts])}
            {choose(t('accounting.operations.funding_account'), 'contract_funding', contract.funding_account_id, (v) => setContract({ ...contract, funding_account_id: v }), [{ value: '', label: t('accounting.operations.choose_account') }, ...cashAccounts])}
            <Button type="submit" disabled={saving}>{t('accounting.operations.add_contract')}</Button>
          </form>}
          <ul className="text-sm">{schedules.contracts.map((row) => <li key={row.id}>{row.name} · {row.mode} · {row.total_minor} · {row.lines.length} {t('accounting.operations.schedule_lines')}</li>)}</ul>
        </Card>
        <Card className="space-y-3 p-4"><h2 className="font-semibold">{t('accounting.operations.assets')}</h2>
          {writable && <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void onSubmit(event, () => accounting.createAccountingAsset({ ...asset, useful_months: Number(asset.useful_months) }, crypto.randomUUID()), 'accounting.operations.saved')}>
            {choose(t('accounting.operations.branch'), 'asset_branch', asset.branch_id, (v) => setAsset({ ...asset, branch_id: v }), branchOptions)}
            <Input name="asset_number" label={t('accounting.operations.asset_number')} value={asset.asset_number} onChange={(event) => setAsset({ ...asset, asset_number: event.target.value })} required />
            <Input name="asset_name" label={t('accounting.operations.name')} value={asset.name} onChange={(event) => setAsset({ ...asset, name: event.target.value })} required />
            <Input name="asset_location" label={t('accounting.operations.location')} value={asset.location} onChange={(event) => setAsset({ ...asset, location: event.target.value })} />
            <Input name="asset_cost" label={t('accounting.operations.cost_minor')} value={asset.cost_minor} onChange={(event) => setAsset({ ...asset, cost_minor: event.target.value })} required />
            <Input name="asset_residual" label={t('accounting.operations.residual_minor')} value={asset.residual_minor} onChange={(event) => setAsset({ ...asset, residual_minor: event.target.value })} required />
            <Input name="asset_acquired" label={t('accounting.operations.acquired_on')} type="date" value={asset.acquired_on} onChange={(event) => setAsset({ ...asset, acquired_on: event.target.value })} required />
            <Input name="asset_service" label={t('accounting.operations.in_service_on')} type="date" value={asset.in_service_on} onChange={(event) => setAsset({ ...asset, in_service_on: event.target.value })} required />
            <Input name="asset_useful_months" label={t('accounting.operations.useful_months')} type="number" min="1" max="1200" value={asset.useful_months} onChange={(event) => setAsset({ ...asset, useful_months: event.target.value })} required />
            {choose(t('accounting.operations.asset_account'), 'asset_account', asset.asset_account_id, (v) => setAsset({ ...asset, asset_account_id: v }), [{ value: '', label: t('accounting.operations.choose_account') }, ...assetAccounts])}
            {choose(t('accounting.operations.funding_account'), 'asset_funding', asset.funding_account_id, (v) => setAsset({ ...asset, funding_account_id: v }), [{ value: '', label: t('accounting.operations.choose_account') }, ...cashAccounts])}
            <Button type="submit" disabled={saving}>{t('accounting.operations.add_asset')}</Button>
          </form>}
          <div className="overflow-x-auto"><Table numbered={false}><TableHead><TableRow><TableHeaderCell>{t('accounting.operations.asset')}</TableHeaderCell><TableHeaderCell>{t('accounting.operations.cost_minor')}</TableHeaderCell><TableHeaderCell>{t('accounting.operations.depreciation_lines')}</TableHeaderCell><TableHeaderCell>{t('accounting.operations.posting_status')}</TableHeaderCell></TableRow></TableHead>
            <TableBody>{schedules.assets.map((row) => <TableRow key={row.id}><TableCell>{row.asset_number} · {row.name}</TableCell><TableCell>{row.cost_minor}</TableCell><TableCell>{row.schedule_lines.length}</TableCell><TableCell>{row.acquisition_posting?.status ?? '—'}</TableCell></TableRow>)}</TableBody></Table></div>
        </Card>
      </div>
      <Card className="overflow-x-auto p-4"><h2 className="mb-3 font-semibold">{t('accounting.operations.supplier_bills')}</h2>
        {bills.length === 0 ? <p>{t('accounting.operations.no_bills')}</p> : <div className="overflow-x-auto"><Table numbered={false}><TableHead><TableRow><TableHeaderCell>{t('accounting.operations.supplier')}</TableHeaderCell><TableHeaderCell>{t('accounting.operations.bill')}</TableHeaderCell><TableHeaderCell>{t('accounting.operations.outstanding_minor', { currency: clinic.currency })}</TableHeaderCell><TableHeaderCell>{t('accounting.operations.due_date')}</TableHeaderCell>{can('accounting', 'disburse') && <TableHeaderCell>{t('accounting.operations.pay')}</TableHeaderCell>}</TableRow></TableHead>
          <TableBody>{bills.map((bill) => <TableRow key={bill.id}><TableCell>{bill.supplier.code} · {bill.supplier.name}</TableCell><TableCell>{bill.supplier_number}</TableCell><TableCell>{money(bill.outstanding_minor)}</TableCell><TableCell>{bill.due_day.slice(0, 10)}</TableCell>{can('accounting', 'disburse') && <TableCell><div className="flex min-w-48 gap-2"><Input name={`supplier-payment-${bill.id}`} aria-label={t('accounting.operations.payment_amount', { currency: clinic.currency })} inputMode="decimal" value={paymentAmounts[bill.id] ?? ''} onChange={(event) => setPaymentAmounts({ ...paymentAmounts, [bill.id]: event.target.value })} />
            <Button type="button" disabled={saving || BigInt(bill.outstanding_minor) <= 0n || !parsePositiveDecimal(paymentAmounts[bill.id] ?? '', clinic.digits).ok} onClick={async () => (await confirm(t('accounting.operations.confirm_payment'))) && void payBill(bill.id)}>{t('accounting.operations.pay')}</Button></div></TableCell>}</TableRow>)}</TableBody></Table></div>}
      </Card>
    </>}
  </div>;
}
