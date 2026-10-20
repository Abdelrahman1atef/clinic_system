import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ClipboardList } from 'lucide-react';
import * as treatmentPlansApi from '../../api/treatment-plans';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { PLAN_STATUS_VARIANT } from './status';
import { Alert, Badge, Button, DetailCard, EmptyState } from '../ui';
import { NotInPlanNotice } from '../plan/NotInPlanNotice';
import { dateLocale } from '../../utils/date';

const CLOSED_STATUSES: treatmentPlansApi.TreatmentPlanStatus[] = ['completed', 'cancelled'];

export interface PatientPlansSectionProps {
  patientId: string;
  /** Opens the shared `PlanFormDialog` instance held by the caller (one dialog state per page). */
  onNewPlan: () => void;
  /** 021 FR-011: false for an inactive or deceased patient — the server refuses a new plan for them. */
  allowNew?: boolean;
}

/** T048 — active plans first, completed/cancelled ones collapsed, each with progress and total. */
export function PatientPlansSection({ patientId, onNewPlan, allowNew = true }: PatientPlansSectionProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [items, setItems] = useState<treatmentPlansApi.PlanSummary[]>([]);
  const [showClosed, setShowClosed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    treatmentPlansApi
      .listForPatient(patientId)
      .then((res) => setItems(res.items as treatmentPlansApi.PlanSummary[]))
      .catch((err: unknown) => setError(isApiError(err) ? err.message : null));
  }, [patientId]);

  useEffect(() => {
    load();
  }, [load]);

  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language));
  const active = items.filter((p) => !CLOSED_STATUSES.includes(p.status));
  const closed = items.filter((p) => CLOSED_STATUSES.includes(p.status));

  return (
    <DetailCard
      title={t('patient_profile.treatment_plans.title')}
      actions={
        <div className="flex flex-wrap gap-ds-2">
          {/* 013 B011-4: the full list, filtered to this patient. */}
          {items.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => navigate(`/treatment-plans?patient_id=${patientId}`)}>
              {t('patient_profile.treatment_plans.view_all')}
            </Button>
          )}
          {can('treatment_plans', 'write') && allowNew && (
            <Button variant="secondary" size="sm" onClick={onNewPlan}>
              <ClipboardList className="h-4 w-4" aria-hidden="true" />
              {t('patient_profile.treatment_plans.new_plan')}
            </Button>
          )}
        </div>
      }
    >
      <div className="md:col-span-2 space-y-ds-3">
        <NotInPlanNotice module="core.plans" />
        {error && <Alert variant="error" onDismiss={() => setError(null)}>{error}</Alert>}
        {items.length === 0 ? (
          <EmptyState icon={<ClipboardList />} title={t('patient_profile.treatment_plans.no_plans')} className="py-ds-4" />
        ) : (
          <>
            {active.map((plan) => (
              <PlanRow key={plan.id} plan={plan} dateFmt={dateFmt} onOpen={() => navigate(`/treatment-plans/${plan.id}`)} />
            ))}
            {closed.length > 0 && (
              <div>
                <Button variant="ghost" size="sm" onClick={() => setShowClosed((v) => !v)}>
                  {showClosed
                    ? t('patient_profile.treatment_plans.hide_closed', { count: closed.length })
                    : t('patient_profile.treatment_plans.show_closed', { count: closed.length })}
                </Button>
                {showClosed && (
                  <div className="space-y-ds-3 mt-ds-2">
                    {closed.map((plan) => (
                      <PlanRow key={plan.id} plan={plan} dateFmt={dateFmt} onOpen={() => navigate(`/treatment-plans/${plan.id}`)} />
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </DetailCard>
  );
}

const PlanRow = ({
  plan,
  dateFmt,
  onOpen,
}: {
  plan: treatmentPlansApi.PlanSummary;
  dateFmt: (iso: string) => string;
  onOpen: () => void;
}) => {
  const { t } = useTranslation();
  return (
    <Button
      variant="ghost"
      onClick={onOpen}
      className="flex h-auto w-full items-center justify-between gap-ds-3 rounded-md border border-border p-ds-3 text-start font-normal hover:bg-surface-hover"
    >
      <div>
        <p className="font-medium text-text-primary">
          <span dir="ltr">{plan.plan_number}</span> · {plan.title}
        </p>
        <p className="text-sm text-text-secondary">
          {t('patient_profile.treatment_plans.progress', { completed: plan.progress.completed, total: plan.progress.total })} · {dateFmt(plan.created_at)}
        </p>
      </div>
      <div className="flex items-center gap-ds-2">
        <span className="tabular-nums text-sm text-text-secondary" dir="ltr">{plan.total_final}</span>
        <Badge variant={PLAN_STATUS_VARIANT[plan.status]}>{t(`treatment_plan.status.${plan.status}`)}</Badge>
      </div>
    </Button>
  );
};

export default PatientPlansSection;
