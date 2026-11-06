import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import * as costsApi from '../api/additional-costs';
import { isApiError } from '../api/client';
import { AdditionalCostItem } from '../components/treatment-plans/AdditionalCostItem';
import { Alert, EmptyState, PageHeader, Skeleton } from '../components/ui';

/**
 * 058 (MVP v1.58 §11 rules 23-26, FR-007): *Pending approvals* - one list of what waits for the caller: the patient's consent for the front
 * desk and the doctor (their own plans), the financial approval for finance. Oldest first; each row has its action, so approving is one
 * click and one confirmation. Behind Additional Costs Approve (an Owner also sees the consents waiting).
 */
export default function AdditionalCostApprovals() {
  const { t } = useTranslation();
  const [items, setItems] = useState<costsApi.AdditionalCost[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems((await costsApi.queue({ take: 100 })).items);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <PageHeader title={t('additionalCosts.approvals_title')} icon={<ShieldCheck />} subtitle={t('additionalCosts.approvals_subtitle')} />
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {!items && !error && <Skeleton />}
      {items && items.length === 0 && <EmptyState icon={<ShieldCheck />} title={t('additionalCosts.approvals_empty')} />}
      {items && items.length > 0 && (
        <ul className="space-y-ds-3" data-testid="approvals-list">
          {items.map((cost) => (
            <AdditionalCostItem key={cost.id} cost={cost} withPlan onChanged={() => void load()} />
          ))}
        </ul>
      )}
    </div>
  );
}
