import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as costsApi from '../../api/additional-costs';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Button, Card, Skeleton, useToast } from '../ui';
import { AdditionalCostItem } from './AdditionalCostItem';
import { RequestAdditionalCostDialog } from './AdditionalCostDialogs';

interface Props {
  planId: string;
  planStatus: string;
  /** An approval adds a planned item or an agreement version: the plan page reloads. */
  onPlanChanged: () => void;
}

/**
 * 058 (MVP v1.58 §11 rules 23-26, FR-007): the plan's additional costs - *Request additional cost* (the doctor, an accepted or in-progress
 * plan), and each request with its consent and financial decision and the actions the caller may take. Additional Costs Read.
 */
export function AdditionalCostsCard({ planId, planStatus, onPlanChanged }: Props) {
  const { t } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  const [items, setItems] = useState<costsApi.AdditionalCost[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await costsApi.forPlan(planId));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [planId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!can('additional_costs', 'read')) return null;
  const open = planStatus === 'accepted' || planStatus === 'in_progress';
  const canRequest = can('additional_costs', 'request') && open;
  // Nothing asked and nobody who could ask: the card stays out of the way.
  if (items && items.length === 0 && !canRequest) return null;

  return (
    <Card
      title={t('additionalCosts.title')}
      actions={
        canRequest && (
          <Button size="sm" variant="secondary" onClick={() => setAsking(true)}>{t('additionalCosts.request_action')}</Button>
        )
      }
    >
      <div className="space-y-ds-3" data-testid="additional-costs-card">
        {error && <Alert variant="error">{error}</Alert>}
        {!items && !error && <Skeleton />}
        {items && items.length === 0 && <p className="text-sm text-text-secondary">{t('additionalCosts.empty')}</p>}
        {items && items.length > 0 && (
          <ul className="space-y-ds-3">
            {items.map((cost) => (
              <AdditionalCostItem
                key={cost.id}
                cost={cost}
                onChanged={() => {
                  void load();
                  onPlanChanged();
                }}
              />
            ))}
          </ul>
        )}
      </div>
      <RequestAdditionalCostDialog
        open={asking}
        planId={planId}
        onClose={() => setAsking(false)}
        onSaved={() => {
          setAsking(false);
          toast.show({ variant: 'success', message: t('additionalCosts.requested') });
          void load();
        }}
      />
    </Card>
  );
}
