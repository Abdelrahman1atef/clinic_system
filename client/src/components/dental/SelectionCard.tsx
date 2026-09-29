import { useTranslation } from 'react-i18next';
import type { Tooth, ToothStatus } from '../../api/dental';
import { usePermissions } from '../../hooks/usePermissions';
import { Badge, Button, Card, SegmentedControl } from '../ui';
import { toothLabel, type LabelMode } from './teeth';

export interface SelectionCardProps {
  teeth: Tooth[];
  labelMode: LabelMode;
  canWrite: boolean;
  onAddCondition: () => void;
  onClear: () => void;
  /** 011 US5 (T054) — whether *Plan procedure* may be offered here; wired up by T063. */
  allowPlan?: boolean;
  /** 011 US7 (T063) — opens `PlanTeethDialog` for the selected teeth. */
  onPlanProcedure?: () => void;
  /** 015 R12 (S010-2b): one status for every selected tooth — the control shows only for a writer, and only when given. */
  onSetStatus?: (status: ToothStatus) => void;
  settingStatus?: boolean;
}

const STATUSES: ToothStatus[] = ['present', 'missing', 'implant', 'impacted', 'unerupted'];

/** Shown instead of the tooth panel when two or more teeth are selected (FR-029, research R24). */
export function SelectionCard({ teeth, labelMode, canWrite, onAddCondition, onClear, allowPlan = false, onPlanProcedure, onSetStatus, settingStatus = false }: SelectionCardProps) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const showPlanProcedure = allowPlan && can('treatment_plans', 'write');
  return (
    <Card
      title={t('dental.selection.title')}
      actions={
        <>
          {canWrite && <Button size="sm" onClick={onAddCondition}>{t('dental.selection.add_condition')}</Button>}
          {showPlanProcedure && (
            <Button size="sm" variant="secondary" onClick={onPlanProcedure}>{t('dental.planned.plan_procedure')}</Button>
          )}
          <Button variant="ghost" size="sm" onClick={onClear}>{t('dental.selection.clear')}</Button>
        </>
      }
      data-testid="selection-card"
    >
      <p className="mb-ds-3 text-md text-text-secondary">{t('dental.selection.count', { count: teeth.length })}</p>
      <ul className="flex flex-wrap gap-ds-2">
        {teeth.map((tooth) => (
          <li key={tooth.id}>
            <Badge variant="primary" dir="ltr">{toothLabel(tooth, labelMode)}</Badge>
          </li>
        ))}
      </ul>
      {canWrite && onSetStatus && (
        <div className="mt-ds-4">
          <SegmentedControl
            name="selection_status"
            label={t('dental.set_status')}
            wrap
            value={null}
            disabled={settingStatus}
            onChange={(value) => value && onSetStatus(value as ToothStatus)}
            options={STATUSES.map((s) => ({ value: s, label: t(`dental.tooth_status.${s}`) }))}
          />
        </div>
      )}
    </Card>
  );
}

export default SelectionCard;
