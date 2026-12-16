import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Checkbox, Input, PageHeader, Select, Skeleton, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import * as accounting from '../../api/accounting';

/** The chart the form sends. Exported so a test can hold it to the API's rules instead of a screenshot. */
export const starterChart: accounting.ChartAccount[] = [
  { code: '1000', name_en: 'Cash drawer', name_ar: 'درج النقدية', type: 'asset', statement_key: 'cash', source_mapping: 'cash_drawer', is_control: true },
  { code: '1010', name_en: 'Bank', name_ar: 'البنك', type: 'asset', statement_key: 'cash', source_mapping: 'bank', is_control: true },
  { code: '1020', name_en: 'Processor clearing', name_ar: 'حساب تسوية المدفوعات', type: 'asset', statement_key: 'cash', source_mapping: 'processor_clearing', is_control: true },
  { code: '1100', name_en: 'Patient receivables', name_ar: 'ذمم المرضى المدينة', type: 'asset', statement_key: 'receivables', source_mapping: 'patient_receivable', is_control: true },
  { code: '1110', name_en: 'Insurer receivables', name_ar: 'ذمم شركات التأمين المدينة', type: 'asset', statement_key: 'receivables', source_mapping: 'insurer_receivable', is_control: true },
  { code: '2210', name_en: 'Unapplied insurer receipts', name_ar: 'مقبوضات تأمين غير مخصصة', type: 'liability', statement_key: 'liabilities', source_mapping: 'unapplied_insurer', is_control: true },
  { code: '1200', name_en: 'Inventory', name_ar: 'المخزون', type: 'asset', statement_key: 'inventory', source_mapping: 'inventory', is_control: true },
  { code: '1210', name_en: 'Recoverable purchase tax', name_ar: 'ضريبة مشتريات قابلة للاسترداد', type: 'asset', statement_key: 'tax_assets', source_mapping: 'recoverable_tax', is_control: true },
  { code: '1300', name_en: 'Prepaid expenses', name_ar: 'مصروفات مدفوعة مقدماً', type: 'asset', statement_key: 'prepaid', source_mapping: 'prepaid_expense', is_control: true },
  { code: '1400', name_en: 'Accumulated depreciation', name_ar: 'مجمع الإهلاك', type: 'asset', statement_key: 'fixed_assets', source_mapping: 'accumulated_depreciation', is_control: true },
  { code: '2000', name_en: 'Supplier payables', name_ar: 'ذمم الموردين الدائنة', type: 'liability', statement_key: 'payables', source_mapping: 'supplier_payable', is_control: true },
  { code: '2010', name_en: 'Goods received not invoiced', name_ar: 'بضاعة مستلمة غير مفوترة', type: 'liability', statement_key: 'payables', source_mapping: 'goods_received', is_control: true },
  { code: '2020', name_en: 'Payroll payable', name_ar: 'رواتب مستحقة الدفع', type: 'liability', statement_key: 'payroll', source_mapping: 'payroll_payable', is_control: true },
  { code: '2100', name_en: 'Patient advances', name_ar: 'دفعات المرضى المقدمة', type: 'liability', statement_key: 'advances', source_mapping: 'patient_advance', is_control: true },
  { code: '2110', name_en: 'Deferred service revenue', name_ar: 'إيرادات خدمات مؤجلة', type: 'liability', statement_key: 'deferred_revenue', source_mapping: 'deferred_service', is_control: true },
  { code: '1220', name_en: 'Unbilled services', name_ar: 'خدمات غير مفوترة', type: 'asset', statement_key: 'receivables', source_mapping: 'unbilled_service', is_control: true },
  { code: '2200', name_en: 'Tax payable', name_ar: 'ضرائب مستحقة الدفع', type: 'liability', statement_key: 'taxes', source_mapping: 'tax_payable', is_control: true },
  { code: '2300', name_en: 'Patient credit payable', name_ar: 'أرصدة دائنة للمرضى', type: 'liability', statement_key: 'credits', source_mapping: 'credit_payable', is_control: true },
  { code: '3000', name_en: 'Owner equity', name_ar: 'حقوق الملكية', type: 'equity', statement_key: 'equity', source_mapping: 'owner_equity', is_control: false },
  { code: '3100', name_en: 'Opening balance equity', name_ar: 'حقوق أرصدة الافتتاح', type: 'equity', statement_key: 'equity', source_mapping: 'opening_equity', is_control: false },
  { code: '4000', name_en: 'Service revenue', name_ar: 'إيرادات الخدمات', type: 'revenue', statement_key: 'service_revenue', source_mapping: 'service_revenue', is_control: false },
  { code: '5000', name_en: 'Operating expenses', name_ar: 'مصروفات التشغيل', type: 'expense', statement_key: 'operating_expenses', source_mapping: 'operating_expense', is_control: false },
  { code: '5100', name_en: 'Payroll expense', name_ar: 'مصروفات الرواتب', type: 'expense', statement_key: 'payroll', source_mapping: 'payroll_expense', is_control: false },
  { code: '5200', name_en: 'Depreciation expense', name_ar: 'مصروف الإهلاك', type: 'expense', statement_key: 'depreciation', source_mapping: 'depreciation_expense', is_control: false },
  { code: '5300', name_en: 'Inventory loss', name_ar: 'خسائر المخزون', type: 'expense', statement_key: 'cost_of_sales', source_mapping: 'stock_loss', is_control: false },
  { code: '5400', name_en: 'Processing fees', name_ar: 'رسوم معالجة المدفوعات', type: 'expense', statement_key: 'operating_expenses', source_mapping: 'processing_fee_expense', is_control: false },
];

function decimalBalance(value: string, digits: number) {
  const negative = value.startsWith('-');
  const amount = (negative ? value.slice(1) : value).padStart(digits + 1, '0');
  const decimal = digits ? `${amount.slice(0, -digits)}.${amount.slice(-digits)}` : amount;
  return negative ? `-${decimal}` : decimal;
}

export default function AccountingSetup() {
  const { t, i18n } = useTranslation();
  const [book, setBook] = useState<accounting.AccountingBook | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [cutover, setCutover] = useState('');
  const [fiscalMonth, setFiscalMonth] = useState('1');
  const [stockMethod, setStockMethod] = useState<accounting.StockMethod>('fifo');
  const [pending, setPending] = useState<accounting.AccountingReminder[]>([]);

  useEffect(() => {
    let mounted = true;
    void accounting.getBook().then((result) => {
      if (!mounted) return;
      setBook(result);
      setPending(result?.pending_reminders ?? []);
    }).catch((reason: Error) => {
      if (mounted) {
        setLoadFailed(true);
        setError(reason.message);
      }
    }).finally(() => {
      if (mounted) setLoading(false);
    });
    return () => { mounted = false; };
  }, []);

  async function save(work: () => Promise<void>) {
    setSaving(true);
    setError('');
    try {
      await work();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('accounting.setup_error'));
    } finally {
      setSaving(false);
    }
  }

  function prepare(event: FormEvent) {
    event.preventDefault();
    void save(async () => {
      const prepared = await accounting.prepareBook({
        cutover_day: cutover, fiscal_start_month: Number(fiscalMonth), stock_method: stockMethod, accounts: starterChart,
      });
      setBook(prepared);
      setPending(prepared.pending_reminders);
    });
  }

  function activate() {
    if (!book) return;
    void save(async () => {
      await accounting.activateZeroOpening(book.id);
      setBook(await accounting.getBook());
    });
  }

  function savePending(event: FormEvent) {
    event.preventDefault();
    if (!book) return;
    void save(async () => {
      const result = await accounting.saveReminders(pending);
      setBook({ ...book, pending_reminders: result.pending_reminders });
      setPending(result.pending_reminders);
    });
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('accounting.title')} />
      {loading && <Skeleton className="h-24" />}
      {error && <Alert variant="error">{error}</Alert>}
      {!loading && !book && !loadFailed && (
        <Card className="p-4">
          <form className="space-y-4" onSubmit={prepare}>
            <div className="grid gap-4 sm:grid-cols-3">
              <Input name="cutover_day" type="date" label={t('accounting.cutover')} value={cutover} onChange={(event) => setCutover(event.target.value)} required />
              <Input name="fiscal_start_month" type="number" min="1" max="12" label={t('accounting.fiscal_month')} value={fiscalMonth} onChange={(event) => setFiscalMonth(event.target.value)} required />
              <Select name="stock_method" label={t('accounting.stock_method')} value={stockMethod} onChange={(event) =>
                setStockMethod(event.target.value === 'moving_average' ? 'moving_average' : 'fifo')}
                options={[{ value: 'fifo', label: t('accounting.fifo') }, { value: 'moving_average', label: t('accounting.moving_average') }]} />
            </div>
            <Button type="submit" disabled={saving}>{t('accounting.prepare')}</Button>
          </form>
        </Card>
      )}
      {book && (
        <>
          <Card className="space-y-3 p-4">
            <p>{book.activated_at ? t('accounting.active') : t('accounting.draft')}</p>
            {!book.activated_at && <Button onClick={activate} disabled={saving}>{t('accounting.activation.zero_opening')}</Button>}
            <Table numbered={false}>
              <TableHead><TableRow><TableHeaderCell>{t('accounting.account')}</TableHeaderCell>
                <TableHeaderCell>{t('accounting.balance', { currency: book.currency })}</TableHeaderCell></TableRow></TableHead>
              <TableBody>{book.accounts.map((account) => (
                <TableRow key={account.id}>
                  <TableCell>{account.code} · {i18n.language.startsWith('ar') ? account.name_ar : account.name_en}</TableCell>
                  <TableCell><bdi>{decimalBalance(account.balance_minor, book.minor_digits)}</bdi></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          </Card>
          <Card className="p-4">
            <form className="space-y-3" onSubmit={savePending}>
              <fieldset className="space-y-2" disabled={saving}>
                <legend className="font-medium">{t('accounting.reminders')}</legend>
                {accounting.reminders.map((reminder) => (
                  <Checkbox key={reminder} label={t(`accounting.reminder.${reminder}`)} checked={pending.includes(reminder)} onChange={(event) => {
                      setPending(event.target.checked ? [...pending, reminder] : pending.filter((item) => item !== reminder));
                    }} />
                ))}
              </fieldset>
              <Button type="submit" disabled={saving}>{t('common.save')}</Button>
            </form>
          </Card>
        </>
      )}
    </div>
  );
}
