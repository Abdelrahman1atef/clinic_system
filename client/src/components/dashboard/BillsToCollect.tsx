import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Banknote } from 'lucide-react';
import { Card, Skeleton } from '../ui';
import { BillRows } from '../billing/BillRows';
import { CARD_ROWS, useBillAlerts } from '../billing/BillAlerts';

/**
 * 060 (MVP v1.60 §12 rule 40): *Bills to collect (n)* on the home page of the desk — every bill of the branch with something for
 * the patient to pay, from any day, newest first; five cards and *Show all*. Only for Invoices Read + Payments Create.
 */
export function BillsToCollect() {
  const { t } = useTranslation();
  const { eligible, loaded, count, items, currency } = useBillAlerts();
  if (!eligible) return null;
  return (
    <Card padding="none" className="mb-ds-4 p-ds-3">
      <div className="flex flex-wrap items-center justify-between gap-ds-2">
        <h2 className="flex items-center gap-ds-2 text-lg font-semibold text-text">
          <Banknote className="h-5 w-5 text-primary" aria-hidden="true" />
          {t('bill_alerts.title', { count })}
        </h2>
        {count > CARD_ROWS && (
          <Link to="/billing/invoices?view=to-collect" className="text-md font-medium text-primary">
            {t('bill_alerts.show_all', { count })}
          </Link>
        )}
      </div>
      {!loaded ? (
        <Skeleton className="mt-ds-3 h-16 w-full" />
      ) : items.length === 0 ? (
        <p className="mt-ds-3 text-md text-text-secondary">{t('bill_alerts.empty')}</p>
      ) : (
        <div className="mt-ds-2">
          <BillRows rows={items} currency={currency} />
        </div>
      )}
    </Card>
  );
}
