import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, UserPlus } from 'lucide-react';
import * as patientsApi from '../../api/patients';
import { Badge, Button, Input } from '../ui';
import { joinName, namePair } from '../../utils/names';
import { IncompleteBadge } from './IncompleteBadge';
import { ageParts, localToday } from '../../utils/date';

export interface PatientPickerProps {
  value: patientsApi.Patient | null;
  onChange: (patient: patientsApi.Patient | null) => void;
  /** Visible heading above the picker (omit when the caller renders its own). */
  label?: string;
  /** Search failures (the caller shows them in its banner). */
  onError?: (err: unknown) => void;
  /** Show the repeat no-show badge on the selected patient (booking). */
  showNoShow?: boolean;
  /** 015 R11: offers *New patient* under the results and when nothing was found; receives what was typed. */
  onCreateNew?: (query: string) => void;
}

// 021 smoke walk 1: the name in the reader's language (the Arabic name in Arabic, English without one).
const patientDisplayName = (p: Pick<patientsApi.Patient, 'first_name' | 'last_name'> & { first_name_ar?: string | null; last_name_ar?: string | null }, language: string) =>
  namePair(joinName([p.first_name, p.last_name]), joinName([p.first_name_ar, p.last_name_ar]), language).primary;

/** The patient's age in years: the server's `age` when it sends one, else worked out from the date of birth. */
const TYPING_MIN_CHARS = 2;
const TYPING_DEBOUNCE_MS = 300;

const ageOf = (p: patientsApi.Patient & { age?: number | null }): number | null =>
  typeof p.age === 'number' ? p.age : p.date_of_birth ? (ageParts(p.date_of_birth.slice(0, 10), localToday())?.years ?? null) : null;

/**
 * Search → pick → selected chip with *Change* (013 research R10). One component for the booking dialog, the
 * waitlist, the appointment list filter and the treatment-plans patient filter. Enter in the search box
 * searches; it never submits a surrounding form.
 */
export default function PatientPicker({ value, onChange, label, onError, showNoShow = false, onCreateNew }: PatientPickerProps) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<patientsApi.Patient[]>([]);
  const [searched, setSearched] = useState(false);
  // Audit CLN-08 / C4-09: only the newest search owns the list - an older, slower answer must not replace it (wrong-patient risk).
  const requestSeq = useRef(0);
  // Audit F-012: the term last searched (by hand or by typing), so the typing search never repeats what Enter just asked.
  const lastSearched = useRef('');

  const search = async () => {
    if (!query.trim()) return;
    lastSearched.current = query.trim();
    const seq = ++requestSeq.current;
    try {
      const found = await patientsApi.search(query.trim());
      if (seq !== requestSeq.current) return;
      setResults(found);
      setSearched(true);
    } catch (err) {
      if (seq === requestSeq.current) onError?.(err);
    }
  };

  // Audit F-012: search as you type like the header search - two characters, a short pause; Enter and the button still search at once.
  const term = query.trim();
  useEffect(() => {
    if (term.length < TYPING_MIN_CHARS || term === lastSearched.current) return;
    const timer = setTimeout(() => {
      if (term !== lastSearched.current) void search(); // Enter may have searched this term during the pause
    }, TYPING_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- search reads the current query; only a new term should restart the pause
  }, [term]);

  const pick = (p: patientsApi.Patient | null) => {
    requestSeq.current += 1;
    lastSearched.current = '';
    onChange(p);
    setResults([]);
    setSearched(false);
    if (!p) setQuery('');
  };

  return (
    <div className="space-y-ds-2">
      {label && <h3 className="text-md font-semibold text-text">{label}</h3>}
      {value ? (
        <div className="flex flex-wrap items-center gap-ds-2 rounded-sm border border-border bg-bg px-ds-3 py-ds-2">
          <span className="font-medium">{patientDisplayName(value, i18n.language)}</span>
          <span className="text-sm text-text-secondary tabular-nums" dir="ltr">
            {value.patient_number} · {value.phone}
          </span>
          {showNoShow && (value as patientsApi.Patient & { no_show_flag?: boolean }).no_show_flag && (
            <Badge variant="danger">{t('appointments.no_show_warning')}</Badge>
          )}
          <IncompleteBadge patient={value} />
          <Button variant="ghost" size="sm" className="ms-auto" onClick={() => pick(null)}>
            {t('common.edit')}
          </Button>
        </div>
      ) : (
        <div className="space-y-ds-2">
          <div className="flex gap-ds-2">
            <Input
              name="patient_query"
              type="search"
              aria-label={t('appointments.search_patient')}
              placeholder={t('patients.search_placeholder')}
              value={query}
              onChange={(e) => {
                requestSeq.current += 1;
                setQuery(e.target.value);
                setSearched(false);
              }}
              className="flex-1"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void search();
                }
              }}
            />
            <Button variant="secondary" onClick={() => void search()} aria-label={t('common.search')}>
              <Search className="h-4 w-4" aria-hidden="true" />
              {t('common.search')}
            </Button>
          </div>
          {results.length > 0 && (
            <ul className="max-h-[180px] divide-y divide-border overflow-y-auto rounded-sm border border-border" role="listbox" aria-label={t('appointments.search_results')}>
              {results.map((p) => (
                <li key={p.id}>
                  <Button variant="ghost" className="w-full justify-between rounded-none px-ds-3 py-ds-2 font-normal" onClick={() => pick(p)} role="option" aria-selected={false}>
                    <span className="flex items-center gap-ds-2">
                      {patientDisplayName(p, i18n.language)}
                      <IncompleteBadge patient={p} />
                    </span>
                    <span className="flex flex-wrap justify-end gap-x-ds-2 text-sm text-text-secondary tabular-nums" dir="ltr" data-testid="picker-identity">
                      <span>{p.patient_number}</span>
                      <span>{p.phone}</span>
                      {ageOf(p) !== null && <span>{t('search.age_years', { age: ageOf(p) })}</span>}
                      {p.national_id && <span>{t('hub.header.national_id', { value: p.national_id })}</span>}
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {searched && results.length === 0 && <p className="text-sm text-text-secondary">{t('patients.no_results')}</p>}
          {onCreateNew && (
            <Button variant="secondary" size="sm" onClick={() => onCreateNew(query.trim())}>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {t('patients.new_patient')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
