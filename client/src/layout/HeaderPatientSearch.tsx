import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as patientsApi from '../api/patients';
import { usePermissions } from '../hooks/usePermissions';
import { Badge, Button, Input, cn } from '../components/ui';
import { ImageAvatar } from '../components/ImageAvatar';

const MIN_CHARS = 2;
const DEBOUNCE_MS = 250;

const displayName = (p: patientsApi.Patient, lng: string) =>
  lng === 'ar' && p.first_name_ar ? `${p.first_name_ar} ${p.last_name_ar ?? ''}`.trim() : `${p.first_name} ${p.last_name}`;

/**
 * 014 research R2 (audit P1, S002-1 / S008-4): find a patient from any page — name, patient number or phone in any
 * format — and open the profile. The existing quick search (active patients of the user's branch, at most 10).
 */
export default function HeaderPatientSearch() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<patientsApi.Patient[] | null>(null);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const requestSeq = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const term = query.trim();

  useEffect(() => {
    if (term.length < MIN_CHARS) return;
    const seq = ++requestSeq.current;
    const timer = setTimeout(() => {
      patientsApi
        .search(term)
        .then((found) => {
          if (seq !== requestSeq.current) return; // a newer request owns the list
          setResults(found);
          setActive(0);
        })
        .catch(() => {
          if (seq === requestSeq.current) setResults([]);
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [term]);

  // Close when focus or a click goes elsewhere.
  useEffect(() => {
    const onPointer = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, []);

  if (!can('patients', 'read')) return null;

  const shown = term.length >= MIN_CHARS ? results : null;
  const expanded = open && shown !== null;

  const openPatient = (p: patientsApi.Patient) => {
    setQuery('');
    setResults(null);
    setOpen(false);
    navigate(`/patients/${p.id}`);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (!shown || shown.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % shown.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i - 1 + shown.length) % shown.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      openPatient(shown[Math.min(active, shown.length - 1)]);
    }
  };

  return (
    <div ref={rootRef} className="relative w-full max-w-[360px]">
      <Input
        name="header_patient_search"
        type="search"
        role="combobox"
        autoComplete="off"
        aria-label={t('header_search.label')}
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && shown && shown.length > 0 ? `${listId}-${active}` : undefined}
        placeholder={t('header_search.placeholder')}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className="py-[7px]"
      />
      {expanded && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t('header_search.results')}
          className="absolute inset-x-0 top-full z-30 mt-ds-1 max-h-[360px] overflow-y-auto rounded-md border border-border bg-surface py-ds-1 shadow-lg"
        >
          {shown.length === 0 ? (
            <li className="px-ds-4 py-ds-3 text-sm text-text-secondary">{t('header_search.none')}</li>
          ) : (
            shown.map((p, index) => (
              <li key={p.id} id={`${listId}-${index}`} role="option" aria-selected={index === active}>
                <Button
                  variant="ghost"
                  tabIndex={-1}
                  className={cn('w-full items-start gap-ds-3 rounded-none px-ds-4 py-ds-2 text-start font-normal', index === active && 'bg-table-header text-text')}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => openPatient(p)}
                >
                  <ImageAvatar size="sm" name={displayName(p, i18n.language)} gender={p.gender} src={p.photo_url} />
                  <span className="flex min-w-0 flex-col">
                    <span className="flex w-full items-center gap-ds-2">
                      <span className="font-medium text-text">{displayName(p, i18n.language)}</span>
                      {typeof p.age === 'number' && <span className="text-sm text-text-secondary">{t('search.age_years', { age: p.age })}</span>}
                      {p.no_show_flag && <Badge variant="danger">{t('appointments.no_show_warning')}</Badge>}
                    </span>
                    <span className="flex flex-wrap gap-x-ds-2 text-sm text-text-secondary tabular-nums" dir="ltr">
                      <span>{p.patient_number} · {p.phone}</span>
                      {p.national_id && <span>{t('hub.header.national_id', { value: p.national_id })}</span>}
                    </span>
                  </span>
                </Button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
