import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { get, visitBilling, type VisitBillingInvoice } from '../../api/invoices';
import * as payments from '../../api/payments';
import { isApiError } from '../../api/client';
import { recordReportEvent } from '../../api/report-events';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { ACTIVITY_POLL_MS, BILLING_ACTIVITY_EVENT } from '../appointments/clinicActivity';
import { Alert, Badge, Button, Modal, Skeleton, useToast } from '../ui';
import { buildInvoicePdfBlob } from './invoicePdf';
import { printPdf } from './reportHeaders';
import { INVOICE_STATUS_VARIANT, invoicePath } from './status';
import { buildNoChargeTicketBlob, buildPaymentTicketBlob, isNoChargeFollowUpInvoice, type NoChargeTicketVisit } from './ticketPdf';

type InvoiceRow = Pick<VisitBillingInvoice, 'id' | 'invoice_number' | 'status' | 'source'>;

interface VisitInvoicesDialogProps {
  encounterId?: string;
  checkInInvoiceId?: string;
  patientId: string;
  ticketVisit: NoChargeTicketVisit;
  onClose: () => void;
}

export default function VisitInvoicesDialog({ encounterId, checkInInvoiceId, patientId, ticketVisit, onClose }: VisitInvoicesDialogProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can } = usePermissions();
  const [toothMode] = useToothLabelMode();
  const toast = useToast();
  const [rows, setRows] = useState<InvoiceRow[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    let pending = false;
    const load = async () => {
      if (pending) return;
      pending = true;
      try {
        const invoices = encounterId ? (await visitBilling(encounterId)).invoices
          : checkInInvoiceId ? [{ ...(await get(checkInInvoiceId)), source: 'check_in' as const }] : [];
        if (current) {
          setRows(invoices.filter((invoice) => invoice.status !== 'cancelled'));
          setError(undefined);
        }
      } catch (err) {
        if (current) setError(isApiError(err) ? err.message : t('errors.unexpected'));
      } finally {
        pending = false;
      }
    };
    void load();
    const refresh = () => {
      if (document.visibilityState !== 'hidden') void load();
    };
    const timer = window.setInterval(refresh, ACTIVITY_POLL_MS);
    window.addEventListener(BILLING_ACTIVITY_EVENT, refresh);
    return () => {
      current = false;
      window.clearInterval(timer);
      window.removeEventListener(BILLING_ACTIVITY_EVENT, refresh);
    };
  }, [encounterId, checkInInvoiceId, t]);

  const print = async ({ id: invoiceId, source, status }: InvoiceRow, kind: 'invoice' | 'ticket') => {
    setBusy(`${invoiceId}:${kind}`);
    try {
      if (kind === 'invoice') {
        const invoice = await get(invoiceId);
        await printPdf(() => buildInvoicePdfBlob(invoice, user?.organization, i18n.language, t, toothMode));
        await recordReportEvent({ kind, patient_id: patientId, subject_id: invoiceId, format: 'pdf' }).catch(() => undefined);
        return;
      }
      // #446: an invoice's payments are the invoice's, not the collector's. Filtering by `received_by` here hid a colleague's payment
      // from a reader whose grant is scoped to `self`, so the slip she is allowed to reprint had no row to press.
      const page = await payments.list({ invoice_id: invoiceId, kind: 'payment', take: 1 });
      const payment = page.items[0];
      if (!payment) {
        if (source === 'check_in' && status === 'paid') {
          const invoice = await get(invoiceId);
          if (isNoChargeFollowUpInvoice(invoice)) {
            await printPdf(() => buildNoChargeTicketBlob({
              invoice, visit: ticketVisit, organization: user?.organization,
              rtl: i18n.language.startsWith('ar'), language: i18n.language, t,
            }));
            await recordReportEvent({ kind: 'invoice', patient_id: patientId, subject_id: invoiceId, format: 'pdf' }).catch(() => undefined);
            return;
          }
        }
        toast.show({ variant: 'info', message: t('waiting.no_receipts') });
        return;
      }
      await printPdf(() => buildPaymentTicketBlob({
        paymentId: payment.id, copy: true, organization: user?.organization,
        rtl: i18n.language.startsWith('ar'), language: i18n.language, t,
      }));
      await recordReportEvent({ kind, patient_id: patientId, subject_id: payment.id, format: 'pdf' }).catch(() => undefined);
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('reports.menu.error') });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal open title={t('waiting.actions.invoices')} size="lg" onClose={onClose}>
      {error && <Alert variant="error">{error}</Alert>}
      {!rows && !error && <Skeleton />}
      {rows?.length === 0 && <p>{t('invoice.empty')}</p>}
      {rows && rows.length > 0 && (
        <ul className="space-y-ds-2">
          {rows.map((invoice) => (
            <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-ds-2 rounded-md border border-border p-ds-2">
              <div className="flex flex-wrap items-center gap-ds-2">
                <Link to={invoicePath(invoice.id)} className="font-semibold text-primary hover:underline">
                  {invoice.invoice_number ?? t('invoice.draft')}
                </Link>
                <Badge variant={INVOICE_STATUS_VARIANT[invoice.status]}>{t(`invoice.status.${invoice.status}`)}</Badge>
                {invoice.source === 'check_in' && <span className="text-sm text-text-secondary">{t('waiting.consultation_invoice')}</span>}
              </div>
              {invoice.invoice_number && invoice.status !== 'draft' && (
                <div className="flex flex-wrap gap-ds-2">
                  {can('payments', 'read') && (
                    <Button size="sm" variant="secondary" disabled={busy !== null} isLoading={busy === `${invoice.id}:ticket`} onClick={() => void print(invoice, 'ticket')}>
                      {t('payment.print_ticket')}
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" disabled={busy !== null} isLoading={busy === `${invoice.id}:invoice`} onClick={() => void print(invoice, 'invoice')}>
                    {t('invoice.actions.print')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
