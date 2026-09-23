import { useTranslation } from 'react-i18next';
import type { Tooth } from '../../api/dental';
import { Badge, Button, Card } from '../ui';
import { toothLabel, type LabelMode } from './teeth';

export interface SelectionCardProps {
  teeth: Tooth[];
  labelMode: LabelMode;
  canWrite: boolean;
  onAddCondition: () => void;
  onClear: () => void;
}

/** Shown instead of the tooth panel when two or more teeth are selected (FR-029, research R24). */
export function SelectionCard({ teeth, labelMode, canWrite, onAddCondition, onClear }: SelectionCardProps) {
  const { t } = useTranslation();
  return (
    <Card
      title={t('dental.selection.title')}
      actions={
        <>
          {canWrite && <Button size="sm" onClick={onAddCondition}>{t('dental.selection.add_condition')}</Button>}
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
    </Card>
  );
}

export default SelectionCard;
