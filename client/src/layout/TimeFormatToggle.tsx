import { useTranslation } from 'react-i18next';
import { SegmentedControl } from '../components/ui';
import { setPreference, usePreference, TIME_FORMATS, type TimeFormat } from '../preferences/store';

/** 12-hour / 24-hour display of times, saved on the user's account (`time_format` preference). */
export default function TimeFormatToggle({ className }: { className?: string }) {
  const { t } = useTranslation();
  const value = usePreference('time_format');

  return (
    <SegmentedControl<TimeFormat>
      name="time_format"
      size="sm"
      className={className}
      aria-label={t('common.time_format')}
      options={TIME_FORMATS.map((f) => ({ value: f, label: t(`common.time_format_${f}`) }))}
      value={value}
      onChange={(next) => next && setPreference('time_format', next)}
    />
  );
}
