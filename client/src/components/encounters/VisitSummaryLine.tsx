import { useTranslation } from 'react-i18next';
import type { EncounterListItem } from '../../api/encounters';

export interface VisitSummaryLineProps {
  /** The row's `summary` (asked for with `summary: true`); absent = nothing to show. */
  summary: EncounterListItem['summary'];
  /** A faint dash when there is nothing to show (a table cell), instead of nothing (a list row). */
  empty?: boolean;
  className?: string;
}

/**
 * v1.63.15 (MVP §9 rule 32): the line under or beside a listed visit - its diagnosis names (in the reader's language, from the server), then the excerpt of the notes
 * when the server sent one (only the Owner, an Admin and the visit's own doctor get it). The excerpt is already cut by the server; the line only truncates to fit.
 */
export function VisitSummaryLine({ summary, empty = false, className = '' }: VisitSummaryLineProps) {
  const { t } = useTranslation();
  const names = summary?.diagnoses ?? [];
  const excerpt = summary?.excerpt?.trim() ?? '';
  if (!names.length && !excerpt) return empty ? <span className="text-text-faint">—</span> : null;
  const joined = names.join(t('encounter.history.list_separator'));
  return (
    <span className={`flex min-w-0 flex-col gap-ds-1 ${className}`} data-testid="visit-summary">
      {names.length > 0 && (
        <span className="min-w-0 truncate font-medium text-text" title={joined}>
          <span className="sr-only">{t('encounter.history.diagnoses_label')}: </span>
          {joined}
        </span>
      )}
      {excerpt && (
        <span className="min-w-0 truncate text-text-secondary" title={excerpt}>
          <span className="sr-only">{t('encounter.history.notes_label')}: </span>
          {excerpt}
        </span>
      )}
    </span>
  );
}
