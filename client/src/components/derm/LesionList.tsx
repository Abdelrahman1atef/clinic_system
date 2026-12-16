import { useTranslation } from 'react-i18next';
import type { SkinLesion } from '../../api/derm';
import { RecordListItem, Badge, Button, EmptyState, cn } from '../ui';
import { isFlagged } from './flags';

export interface LesionListProps {
  lesions: readonly SkinLesion[];
  selectedId?: string | null;
  onSelect: (id: string) => void;
}

/** 038 (FR-008): the lesions as a list beside the map — the keyboard and screen-reader path to each one. */
export function LesionList({ lesions, selectedId, onSelect }: LesionListProps) {
  const { t } = useTranslation();
  if (lesions.length === 0) return <EmptyState title={t('derm.list.empty_title')} description={t('derm.list.empty')} />;
  return (
    <ul className="divide-y divide-border rounded-md border border-border" aria-label={t('derm.list.label')}>
      {lesions.map((l) => (
        <RecordListItem key={l.id} numbered={false} className="flex items-center gap-ds-1">
          {/* issue 111: the same shape as the staff-chat rows - a row child as wide as the row cannot share a line with the number the
              row's `::before` draws, so it wrapped below it. `flex-1` fills what the number leaves; the width is gone, not overridden.
              issue 113: the row prints the lesion's own number, which is the one tracked over time, so the list's position counter is
              off for this list (`numbered={false}`) rather than drawn beside it as a second, different number. */}
          <Button data-row-details
            variant="ghost"
            onClick={() => onSelect(l.id)}
            aria-current={l.id === selectedId ? 'true' : undefined}
            className={cn('h-auto min-w-0 flex-1 flex-wrap justify-start gap-ds-2 rounded-none p-ds-3 text-start font-normal', l.id === selectedId && 'bg-primary-soft')}
          >
            <span className="font-semibold text-text">#{l.number}</span>
            <span className="text-text">
              {t(`derm.sites.${l.body_site}`)}
              {l.side !== 'none' && ` · ${t(`derm.sides.${l.side}`)}`}
            </span>
            <span className="text-text-secondary">
              {t(`derm.types.${l.lesion_type}`)}
              {l.size_mm != null && ` · ${l.size_mm} ${t('derm.mm')}`}
            </span>
            <span className="ms-auto flex flex-wrap gap-ds-1">
              {l.status !== 'active' && <Badge variant="neutral">{t(`derm.statuses.${l.status}`)}</Badge>}
              {isFlagged(l) && <Badge variant="danger">{l.clinical_concern ? t('derm.flags.concern') : t('derm.flags.warning')}</Badge>}
              {l.open_biopsy && <Badge variant="warning">{t('derm.flags.biopsy_open')}</Badge>}
              {l.photo_count > 0 && <Badge variant="info">{t('derm.flags.photos', { count: l.photo_count })}</Badge>}
            </span>
          </Button>
        </RecordListItem>
      ))}
    </ul>
  );
}

export default LesionList;
