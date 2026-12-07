import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Table, TableHead, TableBody, TableRow, TableHeaderCell, TableCell, Badge, Button, buttonClassName } from '../ui';
import * as billingApi from '../../api/billing';
import { namePair } from '../../utils/names';
import { useBillAlerts } from './BillAlerts';
import { invoicePath } from './status';
import { dateLocale } from '../../utils/date';

const PaymentDialog = lazy(() => import('./PaymentDialog'));

/** Compact ordered table of bills awaiting collection. */
export function BillRows({ rows, currency, onPaid }: { rows: billingApi.ToCollectRow[]; currency: string; onPaid?: () => void }) {
  const { t, i18n } = useTranslation();
  const { refresh } = useBillAlerts();
  const [payingId, setPayingId] = useState<string | null>(null);
  return (
    <>
    <Table numbered={false} className="min-w-[850px] text-sm">
      <TableHead><TableRow>
        <TableHeaderCell className="px-ds-2 py-ds-2">#</TableHeaderCell>
        <TableHeaderCell className="px-ds-2 py-ds-2">{t('invoice.patient')}</TableHeaderCell>
        <TableHeaderCell className="px-ds-2 py-ds-2">{t('exchange.columns.patient_number')}</TableHeaderCell>
        <TableHeaderCell className="px-ds-2 py-ds-2">{t('invoice.provider')}</TableHeaderCell>
        <TableHeaderCell className="px-ds-2 py-ds-2">{t('invoice.number')}</TableHeaderCell>
        <TableHeaderCell className="px-ds-2 py-ds-2">{t('invoice.date')}</TableHeaderCell>
        <TableHeaderCell className="px-ds-2 py-ds-2">{t('invoice.patient_balance')}</TableHeaderCell>
        <TableHeaderCell className="px-ds-2 py-ds-2">{t('common.actions')}</TableHeaderCell>
      </TableRow></TableHead>
      <TableBody>
      {rows.map((row, index) => {
        const patient = namePair(row.patient.name, row.patient.name_ar, i18n.language);
        const doctor = row.doctor ? namePair(row.doctor.name, row.doctor.name_ar, i18n.language).primary : null;
        return (
          <TableRow key={row.id} className="text-sm" data-testid="bill-row">
            <TableCell className="px-ds-2 py-ds-2">{index + 1}</TableCell>
            <TableCell className="px-ds-2 py-ds-2 font-medium"><Link data-row-details to={invoicePath(row.id)} className="hover:underline">{patient.primary}</Link></TableCell>
            <TableCell className="px-ds-2 py-ds-2"><bdi>{row.patient.patient_number}</bdi></TableCell>
            <TableCell className="px-ds-2 py-ds-2">{doctor ?? '—'}</TableCell>
            <TableCell className="px-ds-2 py-ds-2"><bdi>{row.invoice_number ?? '—'}</bdi></TableCell>
            <TableCell className="px-ds-2 py-ds-2 whitespace-nowrap">{new Date(row.sent_at).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' })}</TableCell>
            <TableCell className="px-ds-2 py-ds-2">
              <Badge variant={row.status === 'overdue' ? 'danger' : 'warning'}>
                <bdi>{row.patient_balance} {currency}</bdi>
              </Badge>
            </TableCell>
            <TableCell className="px-ds-2 py-ds-2">
              {row.status === 'draft' ? (
                // a sent draft is reviewed and issued on the invoice page (052)
                <Link to={invoicePath(row.id)} className={buttonClassName({ size: 'sm' })}>
                  {t('bill_alerts.take')}
                </Link>
              ) : (
                <Button size="sm" onClick={() => setPayingId(row.id)}>
                  {t('bill_alerts.take')}
                </Button>
              )}
            </TableCell>
          </TableRow>
        );
      })}
      </TableBody>
    </Table>
    {payingId && (
      <Suspense fallback={null}>
        <PaymentDialog
          open
          invoiceId={payingId}
          onClose={() => {
            setPayingId(null);
            refresh();
            onPaid?.();
          }}
        />
      </Suspense>
    )}
    </>
  );
}
