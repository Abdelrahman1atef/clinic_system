import { useTranslation } from 'react-i18next';
import type { EncounterDetail } from '../../api/encounters';
import { Alert, Button } from '../ui';

type Notes = { chief_complaint: string; clinical_notes: string; examination_notes: string };

interface Props {
  /** `stale` = the save was refused (409); `reloaded` = the latest record was read and is shown for comparison. */
  state: 'stale' | 'reloaded';
  /** The record as it stands now - set once the person chose *Reload the visit*. */
  latest: EncounterDetail | null;
  /** The person's own unsaved text - kept as typed, never replaced by the reload. */
  draft: Notes;
  busy: boolean;
  onReload: () => void;
  onDismiss: () => void;
}

const FIELDS: { key: keyof Notes; label: string }[] = [
  { key: 'chief_complaint', label: 'encounter.chief_complaint' },
  { key: 'clinical_notes', label: 'encounter.clinical_notes' },
  { key: 'examination_notes', label: 'encounter.examination_notes' },
];

/**
 * Audit CLN-04 (MVP v1.61.1 §9 rule 29): the visit's notes were saved from an older read of the visit. What happened is said plainly; the
 * person's text stays in the fields as typed; *Reload the visit* takes the latest version (so the next save is made on it) and shows what
 * the other person saved beside it, so the two can be merged by hand. Nothing typed is ever discarded.
 */
export function StaleVisitNotice({ state, latest, draft, busy, onReload, onDismiss }: Props) {
  const { t } = useTranslation();
  if (state === 'stale') {
    return (
      <div data-testid="stale-visit-notice">
        <Alert variant="warning" className="mb-ds-5">
          <div className="space-y-ds-2">
            <p className="font-semibold">{t('encounter.stale.title')}</p>
            <p>{t('encounter.stale.body')}</p>
            <Button size="sm" variant="secondary" isLoading={busy} onClick={onReload}>{t('encounter.stale.reload')}</Button>
          </div>
        </Alert>
      </div>
    );
  }
  const differing = latest ? FIELDS.filter(({ key }) => (latest[key] ?? '') !== draft[key]) : [];
  return (
    <div data-testid="stale-visit-latest">
    <Alert variant="info" className="mb-ds-5">
      <div className="space-y-ds-2">
        <p className="font-semibold">{t('encounter.stale.reloaded_title')}</p>
        <p>{t('encounter.stale.reloaded_body')}</p>
        {differing.length === 0 ? (
          <p>{t('encounter.stale.same')}</p>
        ) : (
          <dl className="space-y-ds-2">
            {differing.map(({ key, label }) => (
              <div key={key}>
                <dt className="text-sm font-semibold">{t(label)}</dt>
                <dd className="whitespace-pre-wrap text-sm" dir="auto">{latest?.[key] || t('encounter.stale.empty')}</dd>
              </div>
            ))}
          </dl>
        )}
        <Button size="sm" variant="secondary" onClick={onDismiss}>{t('encounter.stale.dismiss')}</Button>
      </div>
    </Alert>
    </div>
  );
}
