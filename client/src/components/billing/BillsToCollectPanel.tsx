import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as billingApi from '../../api/billing';
import { isApiError } from '../../api/client';
import { Alert, Card, Skeleton } from '../ui';
import { BillRows } from './BillRows';

/** 060: the *Invoices* page's `?view=to-collect` — every bill to collect of the active branch (the home card shows five). */
export function BillsToCollectPanel() {
  const { t } = useTranslation();
  const [page, setPage] = useState<billingApi.ToCollectPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  useEffect(() => {
    let live = true;
    billingApi
      .toCollect({ take: 100 })
      .then((answer) => live && setPage(answer))
      .catch((err) => live && setError(isApiError(err) ? err.message : t('errors.unexpected')));
    return () => {
      live = false;
    };
  }, [t, reloads]);
  if (error) return <Alert variant="error">{error}</Alert>;
  if (!page) return <Skeleton className="h-24 w-full" />;
  return (
    <Card>
      <h2 className="mb-ds-2 text-lg font-semibold text-text">{t('bill_alerts.title', { count: page.count })}</h2>
      {page.items.length === 0 ? <p className="text-md text-text-secondary">{t('bill_alerts.empty')}</p> : <BillRows rows={page.items} currency={page.currency} onPaid={() => setReloads((n) => n + 1)} />}
    </Card>
  );
}
