import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { Badge, Button, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, useToast } from '../ui';
import * as subscriptionApi from '../../api/subscription';
import { isApiError } from '../../api/client';
import { formatMoney } from '../../utils/money';
import { saveBlob } from '../../utils/download';
import { INVOICE_BADGE, dateOf } from './status';

/**
 * 032 (MVP v1.27 §25 rules B15–B18): the clinic's tax invoices from the platform, newest first, each downloadable as a
 * bilingual PDF once it may be shared (a standard invoice after clearance — *Being cleared* until then).
 */
export default function InvoicesTable({ invoices }: { invoices: subscriptionApi.InvoiceRow[] }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [downloading, setDownloading] = useState<string | null>(null);
  const lang = i18n.language;

  const download = async (row: subscriptionApi.InvoiceRow) => {
    setDownloading(row.id);
    try {
      const [invoice, { buildPlatformInvoiceBlob }] = await Promise.all([subscriptionApi.invoice(row.id), import('../../reports/PlatformInvoiceReport')]);
      saveBlob(await buildPlatformInvoiceBlob({ invoice, rtl: lang === 'ar', language: lang, t }), `${invoice.number ?? 'invoice'}.pdf`);
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      setDownloading(null);
    }
  };

  const shown = invoices.filter((row) => row.status !== 'draft');
  return (
    <TableCard title={t('subscription.invoices')}>
      <Table>
        <TableHead>
          <TableRow>
            <TableHeaderCell>{t('subscription.invoice_number')}</TableHeaderCell>
            <TableHeaderCell>{t('subscription.invoice_date')}</TableHeaderCell>
            <TableHeaderCell align="end">{t('subscription.invoice_total')}</TableHeaderCell>
            <TableHeaderCell>{t('subscription.invoice_status')}</TableHeaderCell>
            <TableHeaderCell align="end">
              <span className="sr-only">{t('subscription.download')}</span>
            </TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {shown.length === 0 ? (
            <TableEmpty colSpan={5} message={t('subscription.no_invoices')} />
          ) : (
            shown.map((row) => (
              <TableRow key={row.id}>
                <TableCell>{row.number ?? '—'}</TableCell>
                <TableCell>{dateOf(row.issue_date, lang)}</TableCell>
                <TableCell align="end">{formatMoney(row.total, 'SAR', lang)}</TableCell>
                <TableCell>
                  <Badge variant={INVOICE_BADGE[row.status]}>{t(`subscription.invoice_statuses.${row.status}`)}</Badge>
                </TableCell>
                <TableCell align="end">
                  {row.downloadable ? (
                    <Button size="sm" variant="ghost" onClick={() => void download(row)} isLoading={downloading === row.id} aria-label={t('subscription.download_invoice', { number: row.number ?? '' })}>
                      <Download className="h-4 w-4" aria-hidden="true" />
                      {t('subscription.download')}
                    </Button>
                  ) : row.status !== 'void' ? (
                    <span className="text-sm text-text-secondary">{t('subscription.being_cleared')}</span>
                  ) : null}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </TableCard>
  );
}
