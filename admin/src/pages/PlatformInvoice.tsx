import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, DetailCard, DetailRow, Input, PageHeader, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, useToast } from '@clinic/ui';
import * as billingApi from '../api/billing';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import BillingDialog from '../components/billing/BillingDialog';
import { EINVOICE_BADGE, INVOICE_BADGE, day, nameOf, sar } from '../components/billing/format';

type Action = 'mark_paid' | 'void' | 'resend' | 'einvoice_retry' | null;

/**
 * 032 (MVP v1.27 §25 rules B10, B16–B19): one platform invoice — lines, totals, e-invoice data (counter, UUID, status and
 * the provider's message when rejected), payments and credit notes — and finance's actions: mark a bank transfer paid,
 * void (refused once shared — a credit note corrects it instead), resend to the Owners, retry the e-invoice.
 */
export default function PlatformInvoice() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const [data, setData] = useState<billingApi.InvoiceDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<Action>(null);
  const [reference, setReference] = useState('');
  const lang = i18n.language;

  const load = useCallback(async () => {
    try {
      setData(await billingApi.invoice(id));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    }
  }, [id, t]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <Alert variant="error">{error}</Alert>;
  if (!data) return <Skeleton />;
  const writable = can('billing:write');
  const shared = data.einvoice_status === 'cleared' || data.einvoice_status === 'reported';

  const run = async (fn: () => Promise<unknown>, message: string) => {
    await fn();
    toast.show({ variant: 'success', message });
    await load();
  };

  return (
    <>
      <PageHeader
        title={data.number ?? t('billing.draft')}
        subtitle={nameOf(data.organization, lang)}
        actions={
          writable ? (
            <>
              {data.status === 'issued' && <Button onClick={() => setAction('mark_paid')}>{t('billing.mark_paid')}</Button>}
              {(data.status === 'issued' || data.status === 'paid') && (
                <Button variant="secondary" onClick={() => setAction('resend')}>
                  {t('billing.resend')}
                </Button>
              )}
              {(data.einvoice_status === 'pending' || data.einvoice_status === 'rejected') && (
                <Button variant="secondary" onClick={() => setAction('einvoice_retry')}>
                  {t('billing.einvoice_retry')}
                </Button>
              )}
              {data.status === 'issued' && !shared && (
                <Button variant="ghost" onClick={() => setAction('void')}>
                  {t('billing.void')}
                </Button>
              )}
            </>
          ) : undefined
        }
      />
      {data.einvoice_status === 'rejected' && data.einvoice_message && <Alert variant="error" className="mb-ds-4">{t('billing.einvoice_rejected', { message: data.einvoice_message })}</Alert>}
      <div className="grid grid-cols-1 gap-ds-5 lg:grid-cols-2">
        <DetailCard title={t('billing.details')}>
          <DetailRow label={t('billing.status')} value={<Badge variant={INVOICE_BADGE[data.status]}>{t(`billing.invoice_status.${data.status}`)}</Badge>} />
          <DetailRow label={t('billing.issued')} value={day(data.issue_date, lang)} />
          <DetailRow label={t('billing.due')} value={day(data.due_date, lang)} />
          <DetailRow label={t('billing.period')} value={`${day(data.period_start, lang)} – ${day(data.period_end, lang)}`} />
          <DetailRow label={t('billing.subtotal')} value={sar(data.subtotal, lang)} />
          <DetailRow label={t('billing.vat', { rate: data.vat_rate })} value={sar(data.vat_amount, lang)} />
          <DetailRow label={t('billing.total')} value={sar(data.total, lang)} />
          <DetailRow label={t('billing.paid')} value={sar(data.amount_paid, lang)} />
          {data.void_reason && <DetailRow label={t('billing.void_reason')} value={data.void_reason} />}
          {data.subscription_id && (
            <DetailRow label={t('billing.subscription')} value={<Link className="text-primary hover:underline" to={`/subscriptions/${data.subscription_id}`}>{t('billing.open_subscription')}</Link>} />
          )}
        </DetailCard>
        <DetailCard title={t('billing.einvoice')}>
          <DetailRow label={t('billing.einvoice_type')} value={data.einvoice_type ? t(`billing.einvoice_types.${data.einvoice_type}`) : '—'} />
          <DetailRow label={t('billing.status')} value={data.einvoice_status ? <Badge variant={EINVOICE_BADGE[data.einvoice_status]}>{t(`billing.einvoice_status.${data.einvoice_status}`)}</Badge> : '—'} />
          <DetailRow label={t('billing.icv')} value={data.einvoice_icv ?? '—'} />
          <DetailRow label={t('billing.uuid')} value={<span className="break-all font-mono text-sm">{data.einvoice_uuid ?? '—'}</span>} />
        </DetailCard>
      </div>

      <TableCard title={t('billing.lines')} className="mt-ds-5">
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('billing.description')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('billing.quantity')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('billing.amount')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.lines.map((line) => (
              <TableRow key={line.id}>
                <TableCell>{lang === 'ar' ? line.description_ar : line.description}</TableCell>
                <TableCell align="end">{line.quantity}</TableCell>
                <TableCell align="end">{sar(line.amount, lang)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>

      <TableCard title={t('billing.credit_notes')} className="mt-ds-5">
        <Table>
          <TableBody>
            {data.credit_notes.length === 0 ? (
              <TableEmpty colSpan={4} message={t('billing.no_credit_notes')} />
            ) : (
              data.credit_notes.map((note) => (
                <TableRow key={note.id}>
                  <TableCell>{note.number}</TableCell>
                  <TableCell>{note.reason}</TableCell>
                  <TableCell>{note.einvoice_status ? t(`billing.einvoice_status.${note.einvoice_status}`) : '—'}</TableCell>
                  <TableCell align="end">{sar(note.total, lang)}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      <BillingDialog
        open={action === 'mark_paid'}
        title={t('billing.mark_paid')}
        explain={t('billing.mark_paid_explain', { total: sar(data.total, lang) })}
        confirmLabel={t('billing.mark_paid')}
        valid={reference.trim().length >= 2}
        onClose={() => setAction(null)}
        onConfirm={(reason) => run(() => billingApi.markPaid(id, { reference: reference.trim(), reason }), t('billing.marked_paid'))}
      >
        <Input name="reference" label={t('billing.transfer_reference')} value={reference} onChange={(e) => setReference(e.target.value)} />
      </BillingDialog>
      <BillingDialog
        open={action === 'void'}
        title={t('billing.void')}
        explain={t('billing.void_explain')}
        confirmLabel={t('billing.void')}
        danger
        onClose={() => setAction(null)}
        onConfirm={(reason) => run(() => billingApi.voidInvoice(id, reason), t('billing.voided'))}
      />
      <BillingDialog
        open={action === 'resend'}
        title={t('billing.resend')}
        explain={t('billing.resend_explain')}
        confirmLabel={t('billing.resend')}
        onClose={() => setAction(null)}
        onConfirm={(reason) => run(() => billingApi.resend(id, reason), t('billing.resent'))}
      />
      <BillingDialog
        open={action === 'einvoice_retry'}
        title={t('billing.einvoice_retry')}
        explain={t('billing.einvoice_retry_explain')}
        confirmLabel={t('billing.einvoice_retry')}
        onClose={() => setAction(null)}
        onConfirm={(reason) => run(() => billingApi.retryEInvoice(id, reason), t('billing.einvoice_retried'))}
      />
    </>
  );
}
