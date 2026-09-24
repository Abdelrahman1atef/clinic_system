import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { PlanSummary } from '../../api/treatment-plans';
import { Badge, Card, EmptyState } from '../ui';
import { PLAN_STATUS_VARIANT } from './status';

export interface EncounterPlansCardProps {
  plans: PlanSummary[];
}

const ACTIVE_STATUSES = new Set(['draft', 'presented', 'accepted', 'in_progress']);

/** T041 — the patient's active plans with progress, shown in the encounter's right column (SC-006). */
export function EncounterPlansCard({ plans }: EncounterPlansCardProps) {
  const { t } = useTranslation();
  const active = plans.filter((p) => ACTIVE_STATUSES.has(p.status));

  return (
    <Card title={t('encounter.plans.title')}>
      <div className="md:col-span-2">
        {active.length === 0 ? (
          <EmptyState title={t('encounter.plans.no_plans')} className="py-ds-4" />
        ) : (
          <ul className="space-y-ds-2">
            {active.map((plan) => (
              <li key={plan.id} className="flex items-center justify-between gap-ds-2">
                <Link to={`/treatment-plans/${plan.id}`} className="text-md text-primary hover:underline">
                  {plan.plan_number} &middot; {plan.title}
                </Link>
                <div className="flex items-center gap-ds-2">
                  <span className="text-sm text-text-muted" dir="ltr">{plan.progress.completed}/{plan.progress.total}</span>
                  <Badge variant={PLAN_STATUS_VARIANT[plan.status]}>{t(`treatment_plan.status.${plan.status}`)}</Badge>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

export default EncounterPlansCard;
