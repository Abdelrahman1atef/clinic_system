import { useTranslation } from 'react-i18next';
import { dateLocale } from '../../utils/date';
import { Badge } from '../ui';

export interface EditedMarkProps {
  /** When the completed visit was last reopened (`null` = never). */
  at: string | null | undefined;
  /** Who reopened it, when known. */
  by?: string | null;
  /** Audit T2-4 (D21): why it was reopened (visits reopened before the reason was asked have none). */
  reason?: string | null;
}

/**
 * 046 (MVP v1.44 §9 rule 25; audit CLN-12): a completed visit reopened later — *Edited after completion*, with who and when in
 * its title (the visit page, the visit lists and the patient timeline). Its appointment stays Completed.
 */
export function EditedMark({ at, by, reason }: EditedMarkProps) {
  const { t, i18n } = useTranslation();
  if (!at) return null;
  const when = new Date(at).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' });
  const base = by ? t('encounter.edited_by', { name: by, date: when }) : t('encounter.edited_on', { date: when });
  const detail = reason ? `${base} - ${t('encounter.edited_reason', { reason })}` : base;
  return (
    <Badge variant="warning" title={detail} aria-label={`${t('encounter.edited_after_completion')} — ${detail}`}>
      {t('encounter.edited_after_completion')}
    </Badge>
  );
}
