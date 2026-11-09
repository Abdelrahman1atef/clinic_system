import { CalendarPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { addDays, addMonths, localToday } from '../../utils/date';
import { Button, Checkbox, Chip, DetailCard, Input } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface FollowUpValue {
  follow_up_needed: boolean;
  follow_up_date: string;
  follow_up_notes: string;
}

export interface FollowUpCardProps {
  value: FollowUpValue;
  onChange: (next: FollowUpValue) => void;
  /** The follow-up cannot be changed here (a cancelled visit, or the user may not update the visit). */
  disabled: boolean;
  onSave: () => void;
  onBook: () => void;
  /** 021 FR-029: *Book follow-up* follows the right to book, apart from the right to edit (default: editable). */
  canBook?: boolean;
  saving: boolean;
  dateError?: string;
  /** todo-later F-024: said beside *Save* once the follow-up was saved (the page clears it) - a toast in the bottom corner covered *Complete visit* for several seconds. */
  savedNote?: string | null;
}

const FOLLOW_UP_SHORTCUTS = [
  { key: 'week1', date: (d: string) => addDays(d, 7) },
  { key: 'week2', date: (d: string) => addDays(d, 14) },
  { key: 'month1', date: (d: string) => addMonths(d, 1) },
  { key: 'month6', date: (d: string) => addMonths(d, 6) },
] as const;

/**
 * 018 contracts/ui.md §6: the visit's follow-up, moved into *Summary*. State and saves stay with the page.
 * 021 (MVP v1.16 §9 rule 20): it stays editable and bookable after the visit is completed.
 */
export function FollowUpCard({ value, onChange, disabled, onSave, onBook, canBook = !disabled, saving, dateError, savedNote = null }: FollowUpCardProps) {
  const { t } = useTranslation();
  const bookable = canBook && value.follow_up_needed;
  return (
    <DetailCard title={t('encounter.follow_up')}>
      <div className="md:col-span-2 space-y-ds-3">
        <Checkbox
          label={t('encounter.follow_up_needed')}
          checked={value.follow_up_needed}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, follow_up_needed: e.target.checked })}
        />
        {value.follow_up_needed && (
          <>
            <Input type="date" name="follow_up_date" dir="ltr" label={t('encounter.follow_up_date')} value={value.follow_up_date} disabled={disabled} error={dateError} onChange={(e) => onChange({ ...value, follow_up_date: e.target.value })} />
            {/* 014 P4 (S009-7): the usual intervals in one click, counted from today. */}
            {!disabled && (
              <div className="flex flex-wrap gap-ds-2" role="group" aria-label={t('encounter.follow_up_shortcuts')}>
                {FOLLOW_UP_SHORTCUTS.map((s) => (
                  <Chip key={s.key} onClick={() => onChange({ ...value, follow_up_date: s.date(localToday()) })}>
                    {t(`encounter.follow_up_in.${s.key}`)}
                  </Chip>
                ))}
              </div>
            )}
            <SuggestedTextarea suggestions="follow_up_notes" name="follow_up_notes" label={t('encounter.follow_up_notes')} value={value.follow_up_notes} disabled={disabled} onValueChange={(follow_up_notes) => onChange({ ...value, follow_up_notes })} rows={2} />
          </>
        )}
        {(!disabled || bookable) && (
          <div className="flex flex-wrap gap-ds-2">
            {!disabled && <Button size="sm" variant="secondary" isLoading={saving} onClick={onSave}>{t('common.save')}</Button>}
            {savedNote && (
              <span role="status" className="self-center text-sm font-medium text-success-text" data-testid="follow-up-saved">
                {savedNote}
              </span>
            )}
            {bookable && (
              <Button size="sm" variant="secondary" isLoading={saving} onClick={onBook}>
                <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                {t('encounter.book_follow_up')}
              </Button>
            )}
          </div>
        )}
      </div>
    </DetailCard>
  );
}

export default FollowUpCard;
