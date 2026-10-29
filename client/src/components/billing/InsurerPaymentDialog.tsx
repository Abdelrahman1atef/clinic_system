import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as insurerApi from '../../api/insurer-payments';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { formatMoney } from '../../utils/money';
import { Alert, Button, Input, Modal, SegmentedControl, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../ui';
import { useCurrency } from '../../hooks/useCurrency';
import { fromMinor, toMinor } from '../../utils/currencyUnits';

export interface InsurerPaymentDialogProps {
  open: boolean;
  /** The selected company with its open invoices — every owed one is listed, oldest first (credit rows never take an allocation). */
  receivables: insurerApi.Receivables | null;
  onClose: () => void;
  onSaved: (payment: insurerApi.InsurerPayment) => void;
}

// 045 (MVP v1.43 §12 rule 36): amounts in the clinic currency's minor units (fils for KWD).
const unitsOf = (v: string, digits: number) => toMinor(v || 0, digits);

/** Spreads an amount over the invoices oldest first, each up to its insurer balance. */
const distribute = (amount: string, invoices: insurerApi.ReceivableInvoice[], digits: number): Record<string, string> => {
  let left = unitsOf(amount, digits);
  const out: Record<string, string> = {};
  for (const inv of invoices) {
    const take = Math.min(left, unitsOf(inv.insurer_balance, digits));
    out[inv.id] = fromMinor(Math.max(0, take), digits);
    left -= take;
  }
  return out;
};

/**
 * 022 US8 (contracts/ui.md *InsurerPaymentDialog*; MVP v1.17 §12 rules 18, 22): record what an insurance company paid and
 * allocate it to its open invoices. The invoices are listed with the amount pre-spread oldest first, so the usual payment
 * is *Record insurer payment* → *Save*.
 */
export function InsurerPaymentDialog({ open, receivables, onClose, onSaved }: InsurerPaymentDialogProps) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<insurerApi.InsurerPaymentMethod>('bank_transfer');
  const [reference, setReference] = useState('');
  const [allocations, setAllocations] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();

  // MVP §12 rules 20, 22: a row below zero is a credit due to the insurer — an allocation must stay within a positive balance.
  const invoices = insurerApi.owedRows(receivables?.invoices ?? []);
  const currency = receivables?.currency ?? 'SAR';

  useEffect(() => {
    if (!open || !receivables) return;
    reset();
    setMethod('bank_transfer');
    setReference('');
    setAmount(receivables.total);
    setAllocations(distribute(receivables.total, insurerApi.owedRows(receivables.invoices), units.digits));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, receivables?.company.id]);

  const allocated = Object.values(allocations).reduce((sum, v) => sum + unitsOf(v, units.digits), 0);
  const unallocated = unitsOf(amount, units.digits) - allocated;

  const changeAmount = (value: string) => {
    setAmount(value);
    clearField('amount');
    setAllocations(distribute(value, invoices, units.digits));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !receivables) return;
    setSaving(true);
    reset();
    try {
      onSaved(
        await insurerApi.create({
          insurance_company_id: receivables.company.id,
          amount,
          method,
          reference_number: reference.trim() || null,
          allocations: invoices.filter((i) => unitsOf(allocations[i.id] ?? '0', units.digits) > 0).map((i) => ({ invoice_id: i.id, amount: allocations[i.id] })),
        })
      );
    } catch (err) {
      setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('receivables.record_title', { company: receivables ? (i18n.language === 'ar' && receivables.company.name_ar ? receivables.company.name_ar : receivables.company.name) : '' })}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="insurer-payment-form" isLoading={saving} disabled={!receivables || unallocated < 0}>{t('receivables.save')}</Button>
        </>
      }
    >
      <form id="insurer-payment-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
        {banner && <Alert variant="error">{banner}</Alert>}
        <Input
          name="amount"
          label={t('invoice.amount')}
          type="number"
          min="0"
          step={units.step}
          inputMode="decimal"
          dir="ltr"
          required
          value={amount}
          error={fieldErrors.amount}
          onChange={(e) => changeAmount(e.target.value)}
        />
        <SegmentedControl
          name="insurer-payment-method"
          label={t('invoice.method')}
          value={method}
          onChange={(v) => v && setMethod(v)}
          options={insurerApi.INSURER_PAYMENT_METHODS.map((m) => ({ value: m, label: t(`receivables.method.${m}`) }))}
          wrap
        />
        <Input name="reference_number" label={t('payment.reference')} maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />
        {fieldErrors.allocations && <Alert variant="error">{fieldErrors.allocations}</Alert>}
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
              <TableHeaderCell>{t('invoice.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('receivables.remaining')}</TableHeaderCell>
              <TableHeaderCell>{t('receivables.allocate')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {invoices.map((inv) => (
              <TableRow key={inv.id}>
                <TableCell><span dir="ltr">{inv.invoice_number ?? '—'}</span></TableCell>
                <TableCell>{i18n.language === 'ar' && inv.patient.name_ar ? inv.patient.name_ar : inv.patient.name}</TableCell>
                <TableCell>{formatMoney(inv.insurer_balance, currency, i18n.language)}</TableCell>
                <TableCell>
                  <Input
                    name={`allocation-${inv.id}`}
                    aria-label={t('receivables.allocate_named', { number: inv.invoice_number ?? '' })}
                    type="number"
                    min="0"
                    step={units.step}
                    inputMode="decimal"
                    dir="ltr"
                    value={allocations[inv.id] ?? ''}
                    onChange={(e) => setAllocations({ ...allocations, [inv.id]: e.target.value })}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className={unallocated < 0 ? 'text-sm text-danger' : 'text-sm text-text-secondary'}>
          {unallocated < 0 ? t('receivables.over_allocated', { amount: formatMoney(fromMinor(-unallocated, units.digits), currency, i18n.language) }) : t('receivables.on_account', { amount: formatMoney(fromMinor(unallocated, units.digits), currency, i18n.language) })}
        </p>
      </form>
    </Modal>
  );
}

export default InsurerPaymentDialog;
