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
 * #997: the shelf is not behind the ledger. Stock is stored against the clinic's book, but the server serves balances, movements
 * and suppliers before a book is activated (`server/tests/accounting/stock-without-book.test.ts` drives exactly that), so the
 * page shows them. What a clinic without a book cannot have is a *supplier bill*, and that refusal is the bills card's own
 * answer - it used to be the whole page's, because one `try` around four calls meant the first refusal blanked the screen into
 * «فمفيش مخزون يظهر» for a clinic that had stock on the shelf.
 */
export default function InventoryPurchasing() {
  const { t, i18n } = useTranslation();
  const clinic = useCurrency();
  const [balances, setBalances] = useState<accounting.AccountingStockBalance[]>([]);
  const [movements, setMovements] = useState<Array<{ id: string; movement_kind: string; effective_day: string; reason: string; total_minor: string }>>([]);
  const [suppliers, setSuppliers] = useState<accounting.AccountingSupplier[]>([]);
  const [bills, setBills] = useState<accounting.AccountingSupplierBill[]>([]);
  const [error, setError] = useState('');
  const [billsNotice, setBillsNotice] = useState('');
  const [loading, setLoading] = useState(true);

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
