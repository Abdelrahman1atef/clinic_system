import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FolderOpen, Search } from 'lucide-react';
import * as patientsApi from '../../api/patients';
import { Button, Card, Input, buttonClassName } from '../ui';
import { ImageAvatar } from '../ImageAvatar';

const MIN_CHARS = 2;
const DEBOUNCE_MS = 250;
/** Compact cards: the first few matches; a sharper term finds the rest. */
const RESULT_LIMIT = 8;

const displayName = (p: patientsApi.Patient, language: string) =>
  language.startsWith('ar') && p.first_name_ar ? `${p.first_name_ar} ${p.last_name_ar ?? ''}`.trim() : `${p.first_name} ${p.last_name}`;

/**
 * The full search's request for a term. 021 US21 adds the *More filters* values (nationality, file type, insurance
 * company, last visit) to the same request.
 */
const searchRequest = (term: string): patientsApi.AdvancedSearchInput => ({ q: term, take: RESULT_LIMIT });

export interface PatientSearchBoxProps {
  /** A result was chosen — the dashboard opens the pre-visit panel for it. */
  onSelect: (patient: patientsApi.Patient) => void;
}

type SearchState = { kind: 'idle' } | { kind: 'results'; items: patientsApi.Patient[] } | { kind: 'failed' };

/**
 * 021 US16 (FR-103; MVP v1.16 §8 rule 19, §7 rule 14; research R36–R37): the dashboard's patient search — one field
 * (name, file number or phone) through the full search (`POST /patients/search`), results as compact patient cards.
 * Choosing a card opens the pre-visit panel; *Open file* goes to the patient hub.
 */
export function PatientSearchBox({ onSelect }: PatientSearchBoxProps) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState('');
  const [state, setState] = useState<SearchState>({ kind: 'idle' });
  const sequence = useRef(0);
  const term = query.trim();
  const title = t('dashboard.search.title');

  useEffect(() => {
    const seq = ++sequence.current; // a newer term owns the list
    if (term.length < MIN_CHARS) return;
    const timer = setTimeout(() => {
      patientsApi
        .advancedSearch(searchRequest(term))
        .then((page) => seq === sequence.current && setState({ kind: 'results', items: page.items }))
        .catch(() => seq === sequence.current && setState({ kind: 'failed' }));
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [term]);

  const shown: SearchState = term.length >= MIN_CHARS ? state : { kind: 'idle' };

  return (
    <Card title={title} aria-label={title} className="min-w-0">
      <div className="relative">
        <Search className="pointer-events-none absolute start-ds-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-faint" aria-hidden="true" />
        <Input
          name="dashboard_patient_search"
          type="search"
          autoComplete="off"
          aria-label={t('dashboard.search.label')}
          placeholder={t('dashboard.search.placeholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="ps-ds-8"
        />
      </div>
      <div aria-live="polite" className="mt-ds-3">
        {term.length > 0 && term.length < MIN_CHARS && <p className="text-sm text-text-secondary">{t('dashboard.search.hint')}</p>}
        {shown.kind === 'failed' && <p className="text-sm text-danger-text">{t('dashboard.search.failed')}</p>}
        {shown.kind === 'results' && shown.items.length === 0 && <p className="text-sm text-text-secondary">{t('dashboard.search.none')}</p>}
      </div>
      {shown.kind === 'results' && shown.items.length > 0 && (
        <ul aria-label={t('dashboard.search.results')} className="max-h-[320px] space-y-ds-2 overflow-y-auto">
          {shown.items.map((patient) => {
            const name = displayName(patient, i18n.language);
            return (
              <li key={patient.id} className="flex items-center gap-ds-2 rounded-md border border-border bg-surface-subtle p-ds-2">
                <Button variant="ghost" className="min-w-0 flex-1 justify-start gap-ds-3 px-ds-2 py-ds-1 text-start font-normal" onClick={() => onSelect(patient)}>
                  <ImageAvatar size="md" name={name} src={patient.photo_url} />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-text">{name}</span>
                    <span className="flex flex-wrap gap-x-ds-2 text-sm text-text-secondary tabular-nums">
                      <span dir="ltr">{patient.patient_number}</span>
                      <span dir="ltr">{patient.phone}</span>
                    </span>
                  </span>
                </Button>
                <Link to={`/patients/${patient.id}`} className={buttonClassName({ variant: 'secondary', size: 'sm', className: 'shrink-0' })}>
                  <FolderOpen className="h-4 w-4" aria-hidden="true" />
                  {t('dashboard.search.open_file')}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export default PatientSearchBox;
