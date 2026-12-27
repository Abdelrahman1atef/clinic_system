import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Card, PageHeader, Skeleton, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import * as accounting from '../../api/accounting';
import { NotInPlanNotice } from '../plan/NotInPlanNotice';
import { useCurrency } from '../../hooks/useCurrency';
import { formatPlainAmount } from '../../utils/money';
import { fromMinor } from '../../utils/currencyUnits';
import { formatQuantity } from '../../utils/quantityUnits';

/**
 * Owner ruling of 2026-12-23: the accountant reads inventory and purchasing and changes neither. This page is the read: what is
 * on the shelf, what moved, who the suppliers are and what they billed. There is no form on it and no button that writes - the
 * API refuses the accountant on every write route as well, so a hidden control is not what keeps it read-only.
 *
 * The stock figures live inside an activated accounting book (`costs.service.activeBook`), so a clinic that has not set one up
 * gets `accounting.book_not_activated` here. That is a state, not a fault: the page says whose job it is to clear it and where,
 * because "no stock" and "no book yet" are different answers and the person reading this cannot fix the second one.
 */
export default function InventoryPurchasing() {
  const { t, i18n } = useTranslation();
  const clinic = useCurrency();
  const [balances, setBalances] = useState<accounting.AccountingStockBalance[]>([]);
  const [movements, setMovements] = useState<Array<{ id: string; movement_kind: string; effective_day: string; reason: string; total_minor: string }>>([]);
  const [suppliers, setSuppliers] = useState<accounting.AccountingSupplier[]>([]);
  const [bills, setBills] = useState<accounting.AccountingSupplierBill[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const [balanceRows, movementRows, supplierRows, billRows] = await Promise.all([
        accounting.listAccountingStockBalances(), accounting.listAccountingStockMovements(),
        accounting.listAccountingSuppliers(), accounting.listAccountingSupplierBills(),
      ]);
      setBalances(balanceRows); setMovements(movementRows); setSuppliers(supplierRows); setBills(billRows); setError(''); setNotice('');
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      // The clinic has no activated book yet: nothing is on the shelf to read, and only the Owner can open one. Said as a state
      // with a next step, not as an error the accountant is expected to understand.
      if (/book_not_activated/.test(message)) { setNotice(t('accounting.inventory.book_inactive')); setError(''); }
      else setError(message || t('accounting.inventory.load_error'));
    } finally {
      setLoading(false);
    }
  }, [t]);
  useEffect(() => { void reload(); }, [reload]);

  const language = i18n.language;
  /** 079/#927: the clinic's own currency digits, not a hardcoded two - a Kuwaiti clinic's stock is valued in three. */
  const amount = (minor: string) => formatPlainAmount(fromMinor(Number(minor), clinic.digits), clinic.currency, language);
  const quantity = (milli: string) => formatQuantity(milli, language);
  return (
    <div className="space-y-4">
      <PageHeader title={t('accounting.inventory.title')} subtitle={t('accounting.inventory.description')} />
      {/* 079 (WP-15 T098-03): an inventory capability the plan withholds keeps its records readable and turns every other action off. The API
          refuses those writes on its own; this says why the page has none, and names the capability rather than "a module". */}
      <NotInPlanNotice module="core.inventory" />
      {error ? <Alert variant="error">{error}</Alert> : null}
      {notice ? <Alert variant="warning">{notice}</Alert> : null}
      {loading ? <Skeleton /> : (
        <>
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
