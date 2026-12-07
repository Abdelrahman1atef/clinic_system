import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import * as insurerApi from '../../api/insurer-payments';
import { useCurrency } from '../../hooks/useCurrency';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { formatMoney } from '../../utils/money';
import { fromMinor, toMinor } from '../../utils/currencyUnits';
import { Alert, Button, Input, Modal, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, Textarea } from '../ui';

export function InsurerAllocationRequestDialog({ open, payment, receivables, onClose, onSaved }: {
  open: boolean;
  payment: insurerApi.InsurerPayment | null;
  receivables: insurerApi.Receivables | null;
  onClose: () => void;
  onSaved: (request: insurerApi.InsurerApprovalRequest) => void;
}) {
  const { t, i18n } = useTranslation();
  const units = useCurrency();
  const [allocations, setAllocations] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const key = useRef('');
  const { fieldErrors, banner, setFromError, clearField, reset } = useFieldErrors();
  const invoices = insurerApi.owedRows(receivables?.invoices ?? []);
  const allocatedUnits = useMemo(() => payment?.allocations.reduce((sum, item) => sum + toMinor(item.amount, units.digits), 0) ?? 0, [payment, units.digits]);
  const available = payment ? Math.max(0, toMinor(payment.amount, units.digits) - allocatedUnits) : 0;
  const requested = Object.values(allocations).reduce((sum, value) => sum + toMinor(value || '0', units.digits), 0);

  useEffect(() => {
    if (!open) return;
    setAllocations({});
    setReason('');
    key.current = globalThis.crypto.randomUUID();
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, payment?.id]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!payment || saving) return;
    const rows = invoices.filter((invoice) => toMinor(allocations[invoice.id] || '0', units.digits) > 0)
      .map((invoice) => ({ invoice_id: invoice.id, amount: allocations[invoice.id] }));
    if (rows.length === 0 || requested > available) return;
    setSaving(true);
    reset();
    try {
      onSaved(await insurerApi.submitAllocationRequest(payment.id, { allocations: rows, reason: reason.trim(), idempotency_key: key.current }));
    } catch (failure) {
      setFromError(failure);
    } finally {
      setSaving(false);
    }
  };

  const currency = receivables?.currency ?? 'SAR';
  const overLimit = requested > available;
  return <Modal open={open} title={t('insurerApproval.allocateTitle')} onClose={onClose} size="lg"
    footer={<>
      <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
      <Button type="submit" form="insurer-allocation-request-form" isLoading={saving} disabled={!payment || requested <= 0 || overLimit}>
        {t('insurerApproval.submitAllocation')}
      </Button>
    </>}>
    <form id="insurer-allocation-request-form" onSubmit={submit} noValidate className="flex flex-col gap-ds-4">
      {banner && <Alert variant="error">{banner}</Alert>}
      {payment && <p className="text-sm text-text-secondary">{t('insurerApproval.paymentAvailable', {
        number: payment.payment_number, amount: formatMoney(fromMinor(available, units.digits), currency, i18n.language),
      })}</p>}
      {fieldErrors.allocations && <Alert variant="error">{fieldErrors.allocations}</Alert>}
      <Table><TableHead><TableRow>
        <TableHeaderCell>{t('invoice.number')}</TableHeaderCell>
        <TableHeaderCell>{t('invoice.patient')}</TableHeaderCell>
        <TableHeaderCell>{t('receivables.remaining')}</TableHeaderCell>
        <TableHeaderCell>{t('receivables.allocate')}</TableHeaderCell>
      </TableRow></TableHead><TableBody>{invoices.map((invoice) => <TableRow key={invoice.id}>
        <TableCell dir="ltr">{invoice.invoice_number ?? '—'}</TableCell>
        <TableCell>{i18n.language.startsWith('ar') && invoice.patient.name_ar ? invoice.patient.name_ar : invoice.patient.name}</TableCell>
        <TableCell>{formatMoney(invoice.insurer_balance, currency, i18n.language)}</TableCell>
        <TableCell><Input name={`requested-allocation-${invoice.id}`} aria-label={t('receivables.allocate_named', { number: invoice.invoice_number ?? '' })}
          type="number" min="0" max={invoice.insurer_balance} step={units.step} inputMode="decimal" dir="ltr" value={allocations[invoice.id] ?? ''}
          onChange={(event) => setAllocations((current) => ({ ...current, [invoice.id]: event.target.value }))} /></TableCell>
      </TableRow>)}</TableBody></Table>
      <p className={overLimit ? 'text-sm text-danger' : 'text-sm text-text-secondary'}>{overLimit
        ? t('insurerApproval.overPayment', { amount: formatMoney(fromMinor(requested - available, units.digits), currency, i18n.language) })
        : t('insurerApproval.requestedAmount', { amount: formatMoney(fromMinor(requested, units.digits), currency, i18n.language) })}</p>
      <Textarea name="allocation_request_reason" label={t('invoice.reason')} required minLength={3} maxLength={500} value={reason} dir="auto"
        onChange={(event) => { setReason(event.target.value); clearField('reason'); }} />
    </form>
  </Modal>;
}
