import { useTranslation } from 'react-i18next';
import { Pill } from 'lucide-react';
import type { OnCourse } from '../../api/prescriptions';
import { dateLocale } from '../../utils/date';
import { Badge, cn } from '../ui';

export interface OnCourseChipProps {
  courses: readonly OnCourse[];
  className?: string;
}

/** The course that ends last first, so the chip names the longest-running drug. */
const byEnd = (a: OnCourse, b: OnCourse) => (a.ends_on < b.ends_on ? 1 : a.ends_on > b.ends_on ? -1 : 0);

/**
 * 053 phase 1b (MVP v1.51 §28 RX20): "On course: Amoxicillin until 3 Nov" while an issued course runs — in the hub header and the
 * visit strip; more than one course says how many more and names them all on hover. Read-only: nothing is written into the
 * patient's current medications.
 */
export function OnCourseChip({ courses, className }: OnCourseChipProps) {
  const { t, i18n } = useTranslation();
  if (courses.length === 0) return null;
  const sorted = [...courses].sort(byEnd);
  // One chip per drug: the same drug on two lines or prescriptions shows once (its latest end).
  const drugs = sorted.filter((course, index) => sorted.findIndex((c) => c.generic_name === course.generic_name) === index);
  const until = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString(dateLocale(i18n.language), { day: 'numeric', month: 'short' });
  const first = drugs[0];
  const all = drugs.map((c) => t('prescriptions.on_course.one', { drug: c.generic_name, date: until(c.ends_on) })).join(' · ');
  return (
    <Badge variant="info" className={cn('inline-flex max-w-[320px] items-center gap-ds-1', className)} title={all} data-testid="on-course-chip">
      <Pill className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">
        {t('prescriptions.on_course.label', { drug: first.generic_name, date: until(first.ends_on) })}
        {drugs.length > 1 && ` ${t('prescriptions.on_course.more', { count: drugs.length - 1 })}`}
      </span>
      <span className="sr-only">{all}</span>
    </Badge>
  );
}

export default OnCourseChip;
