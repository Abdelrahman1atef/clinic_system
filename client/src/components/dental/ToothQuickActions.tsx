import { useTranslation } from 'react-i18next';
import type { Tooth, ToothStatus } from '../../api/dental';
import { Button, Popover, type PopoverPoint } from '../ui';
import { statusText } from './chartText';
import { toothLabelOf, type LabelMode } from './teeth';

const TOOTH_STATUSES: readonly ToothStatus[] = ['present', 'missing', 'implant', 'impacted', 'unerupted'];

export interface ToothQuickActionsProps {
  tooth: Tooth | null;
  /** `quick` after a tap, `all` after a long press (FR-050). */
  mode: 'quick' | 'all';
  /** Where the tooth was touched. */
  point: PopoverPoint;
  labelMode: LabelMode;
  canWrite: boolean;
  /** Whether the tooth is part of the current selection (for *Add to / Remove from selection*). */
  selected: boolean;
  settingStatus?: boolean;
  onClose: () => void;
  onAddCondition: () => void;
  onHistory: () => void;
  onDetails: () => void;
  onMore: () => void;
  onToggleSelection: () => void;
  onSetStatus: (status: ToothStatus) => void;
  /** *Plan procedure* — only where the chart may plan. */
  onPlan?: () => void;
}

/**
 * 021 US8 (FR-050, research R17): the tooth's actions at the finger on a tablet — a tap opens the compact menu (add a
 * condition, the history, the details), a long press every action (also the status in one tap, planning, and adding the
 * tooth to the selection — there is no Ctrl key on a tablet).
 */
export function ToothQuickActions({
  tooth, mode, point, labelMode, canWrite, selected, settingStatus = false, onClose, onAddCondition, onHistory, onDetails, onMore, onToggleSelection, onSetStatus, onPlan,
}: ToothQuickActionsProps) {
  const { t } = useTranslation();
  if (!tooth) return null;
  const label = toothLabelOf(tooth.tooth_number, labelMode);
  const all = mode === 'all';
  const action = (text: string, onClick: () => void) => (
    <Button variant="ghost" size="sm" className="w-full justify-start" onClick={onClick}>
      {text}
    </Button>
  );
  return (
    <Popover open onClose={onClose} anchor={point} label={t('dental.quick.label', { label })} className="w-[260px]">
      <div className="space-y-ds-2" data-quick-mode={mode}>
        <div>
          <p className="text-md font-semibold text-text">{t('dental.tooth_panel.title', { label })}</p>
          <p className="text-sm text-text-secondary">{statusText(tooth, t)}</p>
        </div>
        <div className="space-y-ds-1">
          {canWrite && action(t('dental.tooth_panel.add_condition'), onAddCondition)}
          {all && onPlan && action(t('dental.plan_this_tooth'), onPlan)}
          {all && action(selected ? t('dental.quick.remove_from_selection') : t('dental.quick.add_to_selection'), onToggleSelection)}
          {action(t('toothHistory.open'), onHistory)}
          {action(t('dental.quick.details'), onDetails)}
          {!all && action(t('dental.quick.more'), onMore)}
        </div>
        {all && canWrite && (
          <div className="space-y-ds-1" role="group" aria-label={t('dental.tooth_panel.status')}>
            <p className="text-sm font-semibold text-text-secondary">{t('dental.tooth_panel.status')}</p>
            <div className="flex flex-wrap gap-ds-1">
              {TOOTH_STATUSES.map((status) => (
                <Button
                  key={status}
                  size="sm"
                  variant={tooth.status === status ? 'primary' : 'secondary'}
                  aria-pressed={tooth.status === status}
                  disabled={settingStatus}
                  onClick={() => tooth.status !== status && onSetStatus(status)}
                >
                  {t(`dental.tooth_status.${status}`)}
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Popover>
  );
}

export default ToothQuickActions;
