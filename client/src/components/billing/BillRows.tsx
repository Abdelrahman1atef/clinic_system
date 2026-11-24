import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { RecordListItem, Badge, Button } from '../ui';
import * as billingApi from '../../api/billing';
import { namePair } from '../../utils/names';
import { useBillAlerts } from './BillAlerts';
import { invoicePath } from './status';

const PaymentDialog = lazy(() => import('./PaymentDialog'));

/** 060: the label of where a bill came from — a doctor's sent bill, a closed visit, the check-in, a plan or a manual invoice. */
const sourceKey = (row: billingApi.ToCollectRow) => (row.draft_sent ? 'sent' : row.source);

/** One row per bill to collect: patient (file number), doctor, source and when, the amount due and *Take payment* (an issued bill opens the payment dialog, a draft its invoice page). */
export function BillRows({ rows, currency, onPaid }: { rows: billingApi.ToCollectRow[]; currency: string; onPaid?: () => void }) {
  const { t, i18n } = useTranslation();
  const { refresh } = useBillAlerts();
  const [payingId, setPayingId] = useState<string | null>(null);
  return (
    <>
    <ul className="divide-y divide-border">
      {rows.map((row) => {
        const patient = namePair(row.patient.name, row.patient.name_ar, i18n.language);
        const doctor = row.doctor ? namePair(row.doctor.name, row.doctor.name_ar, i18n.language).primary : null;
        return (
          <RecordListItem key={row.id} className="flex flex-wrap items-center justify-between gap-ds-3 py-ds-3" data-testid="bill-row">
            <div className="min-w-0">
              <p className="truncate text-md font-semibold text-text">
                <Link data-row-details to={invoicePath(row.id)} className="hover:underline">{patient.primary}</Link>{' '}
                <span className="text-sm font-normal text-text-secondary">{row.patient.patient_number}</span>
              </p>
              <p className="text-sm text-text-secondary">
                {doctor ? `${doctor} · ` : ''}
                {t(`bill_alerts.source.${sourceKey(row)}`)} · {new Date(row.sent_at).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })}
              </p>
            </div>
            <div className="flex items-center gap-ds-3">
              <Badge variant={row.status === 'overdue' ? 'danger' : 'warning'}>
                {row.patient_balance} {currency}
              </Badge>
              {row.status === 'draft' ? (
                // a sent draft is reviewed and issued on the invoice page (052)
                <Link to={invoicePath(row.id)}>
                  <Button size="sm">{t('bill_alerts.take')}</Button>
                </Link>
              ) : (
                <Button size="sm" onClick={() => setPayingId(row.id)}>
                  {t('bill_alerts.take')}
                </Button>
              )}
            </div>
          </RecordListItem>
        );
      })}
    </ul>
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
