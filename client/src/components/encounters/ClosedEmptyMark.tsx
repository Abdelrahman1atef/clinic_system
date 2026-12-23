import { useTranslation } from 'react-i18next';
import { dateLocale } from '../../utils/date';
import { Badge } from '../ui';

export interface ClosedEmptyMarkProps {
  /** When the visit was closed with nothing recorded (`null` = it was not). */
  at: string | null | undefined;
  /** Why it was closed empty (3-300 characters, asked by the server and required there). */
  reason?: string | null;
}

/**
 * #538 (owner rule, 2026-12-23): a visit closed with nothing recorded. The marker says so, with the reason in its title, on the visit
 * page and in the patient timeline. The visit still billed its consultation and still counts as a visit - the marker only records
 * that the doctor recorded nothing.
 */
export function ClosedEmptyMark({ at, reason }: ClosedEmptyMarkProps) {
  const { t, i18n } = useTranslation();
  if (!at) return null;
  const when = new Date(at).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' });
  const base = t('encounter.closed_empty_on', { date: when });
  const detail = reason ? `${base} - ${t('encounter.edited_reason', { reason })}` : base;
  return (
    <Badge variant="neutral" title={detail} aria-label={`${t('encounter.closed_empty')} - ${detail}`}>
      {t('encounter.closed_empty')}
    </Badge>
  );
}
