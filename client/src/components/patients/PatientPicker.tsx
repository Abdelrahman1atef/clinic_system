import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import * as patientsApi from '../../api/patients';
import { Badge, Button, Input } from '../ui';

export interface PatientPickerProps {
  value: patientsApi.Patient | null;
  onChange: (patient: patientsApi.Patient | null) => void;
  /** Visible heading above the picker (omit when the caller renders its own). */
  label?: string;
  /** Search failures (the caller shows them in its banner). */
  onError?: (err: unknown) => void;
  /** Show the repeat no-show badge on the selected patient (booking). */
  showNoShow?: boolean;
}

const patientDisplayName = (p: Pick<patientsApi.Patient, 'first_name' | 'last_name'> & { first_name_ar?: string | null; last_name_ar?: string | null }, lng?: string) =>
  lng === 'ar' && p.first_name_ar ? `${p.first_name_ar} ${p.last_name_ar ?? ''}`.trim() : `${p.first_name} ${p.last_name}`;

/**
 * Search → pick → selected chip with *Change* (013 research R10). One component for the booking dialog, the
 * waitlist, the appointment list filter and the treatment-plans patient filter. Enter in the search box
 * searches; it never submits a surrounding form.
 */
export default function PatientPicker({ value, onChange, label, onError, showNoShow = false }: PatientPickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<patientsApi.Patient[]>([]);

  const search = async () => {
    if (!query.trim()) return;
    try {
      setResults(await patientsApi.search(query.trim()));
    } catch (err) {
      onError?.(err);
    }
  };

  const pick = (p: patientsApi.Patient | null) => {
    onChange(p);
    setResults([]);
    if (!p) setQuery('');
  };

  return (
    <div className="space-y-ds-2">
      {label && <h3 className="text-md font-semibold text-text">{label}</h3>}
      {value ? (
        <div className="flex flex-wrap items-center gap-ds-2 rounded-sm border border-border bg-bg px-ds-3 py-ds-2">
          <span className="font-medium">{patientDisplayName(value)}</span>
          <span className="text-sm text-text-secondary tabular-nums" dir="ltr">
            {value.patient_number} · {value.phone}
          </span>
          {showNoShow && (value as patientsApi.Patient & { no_show_flag?: boolean }).no_show_flag && (
            <Badge variant="danger">{t('appointments.no_show_warning')}</Badge>
          )}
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
              onChange={(e) => setQuery(e.target.value)}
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
                    <span>{patientDisplayName(p)}</span>
                    <span className="text-sm text-text-secondary tabular-nums" dir="ltr">{p.phone}</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
