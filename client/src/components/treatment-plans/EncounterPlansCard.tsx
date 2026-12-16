import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ClipboardCheck } from 'lucide-react';
import * as treatmentPlansApi from '../../api/treatment-plans';
import type { PlanSummary, PlannedProcedureView } from '../../api/treatment-plans';
import { RecordListItem, Badge, Button, Card, EmptyState } from '../ui';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { toothWithSurfacesOf } from '../dental/teeth';
import { PLAN_STATUS_VARIANT } from './status';

export interface EncounterPlansCardProps {
  plans: PlanSummary[];
  /** 014 P5 (S011-3): when set, the open items of linkable plans are listed with *Record*. */
  patientId?: string;
  canRecord?: boolean;
  onRecord?: (item: PlannedProcedureView) => void;
  /** Bumped after procedure saves so the open items refresh. */
  version?: number;
}

const ACTIVE_STATUSES = new Set(['draft', 'presented', 'accepted', 'in_progress']);

/** T041 — the patient's active plans with progress, shown in the encounter's right column (SC-006). */
export function EncounterPlansCard({ plans, patientId, canRecord = false, onRecord, version = 0 }: EncounterPlansCardProps) {
  const { t } = useTranslation();
  const [labelMode] = useToothLabelMode();
  const active = plans.filter((p) => ACTIVE_STATUSES.has(p.status));
  const [openItems, setOpenItems] = useState<Record<string, PlannedProcedureView[]>>({});

  useEffect(() => {
    if (!canRecord || !patientId) return;
    let cancelled = false;
    treatmentPlansApi
      .listForPatient(patientId, { linkable: true })
      .then((r) => {
        if (cancelled) return;
        setOpenItems(Object.fromEntries((r.items as treatmentPlansApi.LinkablePlan[]).map((p) => [p.id, p.open_items ?? []])));
      })
      .catch(() => {
        if (!cancelled) setOpenItems({});
      });
    return () => {
      cancelled = true;
    };
  }, [canRecord, patientId, version]);

  return (
    <Card title={t('encounter.plans.title')}>
      <div className="md:col-span-2">
        {active.length === 0 ? (
          <EmptyState title={t('encounter.plans.no_plans')} className="py-ds-4" />
        ) : (
          <ul className="space-y-ds-3">
            {active.map((plan) => (
              <RecordListItem key={plan.id} className="flex flex-wrap items-start gap-ds-1">
                {/* issue 111: a block-level child in a row with no layout class starts its own line, which left the row's number alone
                    above it. The row is a flex line and the plan line fills what the number leaves. This row has a second child
                    when the plan has open items, so it wraps: the open-items list takes a full line of its own below the plan
                    line instead of being laid out beside it and squeezed. */}
                <div className="flex min-w-0 flex-1 items-center justify-between gap-ds-2">
                  <Link data-row-details to={`/treatment-plans/${plan.id}`} className="text-md text-primary hover:underline">
                    {plan.plan_number} &middot; {plan.title}
                  </Link>
                  <div className="flex items-center gap-ds-2">
                    <span className="text-sm text-text-secondary" dir="ltr">{plan.progress.completed}/{plan.progress.total}</span>
                    <Badge variant={PLAN_STATUS_VARIANT[plan.status]}>{t(`treatment_plan.status.${plan.status}`)}</Badge>
                  </div>
                </div>
                {canRecord && (openItems[plan.id]?.length ?? 0) > 0 && (
                  <ul className="mt-ds-2 basis-full space-y-ds-1 border-s-2 border-border ps-ds-3">
                    {openItems[plan.id].map((item) => (
                      <li key={item.id} className="flex items-center justify-between gap-ds-2 text-sm">
                        <span className="text-text">
                          {item.name}
                          {item.tooth_number != null && (
                            <span className="text-text-secondary" dir="ltr">
                              {' '}· {toothWithSurfacesOf(item.tooth_number, item.tooth_surfaces, labelMode)}
                            </span>
                          )}
                        </span>
                        <Button size="sm" variant="secondary" onClick={() => onRecord?.(item)} aria-label={`${t('encounter.plans.record')}: ${item.name}`}>
                          <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                          {t('encounter.plans.record')}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </RecordListItem>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

export default EncounterPlansCard;
