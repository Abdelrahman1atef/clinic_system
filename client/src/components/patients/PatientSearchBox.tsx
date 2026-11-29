import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FolderOpen, Search, SlidersHorizontal, UserPlus, X } from 'lucide-react';
import * as patientsApi from '../../api/patients';
import * as insuranceCompaniesApi from '../../api/insurance-companies';
import { Button, Card, Chip, Input, Pagination, Popover, Select, buttonClassName, cn } from '../ui';
import { ImageAvatar } from '../ImageAvatar';
import { CountryField } from './CountryField';
import { companyName } from './coverage';
import { countryName } from '../../utils/countries';
import { usePermissions } from '../../hooks/usePermissions';
import { useAuth } from '../../context/AuthContext';
import { prefillFromSearch, rememberPatient, type RegisterPrefillState } from './searchHelpers';
import { Highlight } from './SearchHighlight';

const MIN_CHARS = 2;
const DEBOUNCE_MS = 250;
/** Compact cards: one page of matches; *More filters* and paging find the rest. */
const RESULT_LIMIT = 8;

const displayName = (p: patientsApi.Patient, language: string) =>
  language.startsWith('ar') && p.first_name_ar ? `${p.first_name_ar} ${p.last_name_ar ?? ''}`.trim() : `${p.first_name} ${p.last_name}`;

export interface PatientSearchBoxProps {
  /** A result was chosen — the dashboard opens the pre-visit panel for it. */
  onSelect: (patient: patientsApi.Patient) => void;
}

/** `key` = the term, filters and page the answer is for - a different key means a newer search is on its way. */
type SearchState = { kind: 'idle' } | { kind: 'results'; key: string; page: patientsApi.Page<patientsApi.Patient> } | { kind: 'failed'; key: string };

/** 021 US21 (R36): the *More filters* values, on top of the free-text term. */
interface Filters {
  nationality: string;
  file_type: patientsApi.AdvancedSearchInput['file_type'] | '';
  insurance_company_id: string;
  last_visit_from: string;
  last_visit_to: string;
}
const EMPTY_FILTERS: Filters = { nationality: '', file_type: '', insurance_company_id: '', last_visit_from: '', last_visit_to: '' };

/**
 * 021 US16 (FR-103; MVP v1.16 §8 rule 19, §7 rule 14; research R36–R37): the dashboard's patient search — one field
 * (name, file number, national ID, email or phone) through the full search (`POST /patients/search`), results as
 * compact patient cards. 021 US21 adds a *More filters* popover (nationality, file type, insurance company, last
 * visit range), active-filter chips and paging. Choosing a card opens the pre-visit panel; *Open file* goes to the
 * patient hub. Owner's request 2026-11-23 (a better search flow): *Searching…* while an answer is on its way, the
 * matched text marked, Enter opens the first result, and *Register new patient* (the typed name or phone filled in)
 * when nothing matches.
 */
export function PatientSearchBox({ onSelect, inline = false }: PatientSearchBoxProps & { inline?: boolean }) {
  const { t, i18n } = useTranslation();
  const arabic = i18n.language.startsWith('ar');
  const navigate = useNavigate();
  const { can } = usePermissions();
  const { user } = useAuth();
  const [query, setQuery] = useState('');
  const [state, setState] = useState<SearchState>({ kind: 'idle' });
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [draft, setDraft] = useState<Filters>(EMPTY_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [companies, setCompanies] = useState<insuranceCompaniesApi.InsuranceCompany[]>([]);
  const filtersButtonRef = useRef<HTMLButtonElement>(null);
  const sequence = useRef(0);
  const term = query.trim();
  const title = t('dashboard.search.title');

  useEffect(() => {
    Promise.resolve(insuranceCompaniesApi.list())
      .then((list) => setCompanies(list ?? []))
      .catch(() => undefined);
  }, []);

  useEffect(() => setPage(1), [term, filters]);

  const searchKey = JSON.stringify([term, filters, page]);

  useEffect(() => {
    const seq = ++sequence.current; // a newer request owns the list
    if (term.length < MIN_CHARS) return;
    const key = JSON.stringify([term, filters, page]);
    const timer = setTimeout(() => {
      patientsApi
        .advancedSearch({
          q: term,
          nationality: filters.nationality || undefined,
          file_type: filters.file_type || undefined,
          insurance_company_id: filters.insurance_company_id || undefined,
          last_visit_from: filters.last_visit_from || undefined,
          last_visit_to: filters.last_visit_to || undefined,
          skip: (page - 1) * RESULT_LIMIT,
          take: RESULT_LIMIT,
        })
        .then((result) => seq === sequence.current && setState({ kind: 'results', key, page: result }))
        .catch(() => seq === sequence.current && setState({ kind: 'failed', key }));
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [term, filters, page]);

  const shown: SearchState = term.length >= MIN_CHARS ? state : { kind: 'idle' };
  const pending = term.length >= MIN_CHARS && (state.kind === 'idle' || state.key !== searchKey);
  const canRegister = can('patients', 'create');

  const choose = (patient: patientsApi.Patient) => {
    rememberPatient(user?.id, patient);
    onSelect(patient);
  };
  const register = () => {
    const navState: RegisterPrefillState = { prefill: prefillFromSearch(term) };
    navigate('/patients/new', { state: navState });
  };
  const companyOf = (id: string) => companies.find((c) => c.id === id);

  const applyFilters = () => {
    setFilters(draft);
    setFiltersOpen(false);
  };
  const clearFilters = () => {
    setDraft(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
    setFiltersOpen(false);
  };
  const removeFilter = (key: keyof Filters) => {
    const next = { ...filters, [key]: '' };
    setFilters(next);
    setDraft(next);
  };

  const chips: { key: keyof Filters; label: string }[] = [
    filters.nationality && { key: 'nationality' as const, label: t('search.filter_nationality', { value: countryName(filters.nationality, arabic) }) },
    filters.file_type && { key: 'file_type' as const, label: t('search.filter_file_type', { value: t(`coverage.file_type.${filters.file_type}`) }) },
    filters.insurance_company_id && {
      key: 'insurance_company_id' as const,
      label: t('search.filter_insurance_company', { value: companyName(companyOf(filters.insurance_company_id), arabic) || companyOf(filters.insurance_company_id)?.name }),
    },
    filters.last_visit_from && { key: 'last_visit_from' as const, label: t('search.filter_last_visit_from', { value: filters.last_visit_from }) },
    filters.last_visit_to && { key: 'last_visit_to' as const, label: t('search.filter_last_visit_to', { value: filters.last_visit_to }) },
  ].filter((c): c is { key: keyof Filters; label: string } => !!c);

  const resultPage = shown.kind === 'results' ? shown.page : null;
  const pageCount = resultPage ? Math.max(1, Math.ceil(resultPage.total / RESULT_LIMIT)) : 1;

  return (
    // Reception notes N10/N17: compact — no title bar (the field says what it does; the card keeps its name for screen
    // readers) and no empty gap under the field, so the waiting room below shows without scrolling.
    <Card aria-label={title} padding="none" className={inline ? 'min-w-0 rounded-none border-0 bg-transparent p-0 shadow-none' : 'min-w-0 p-ds-4'}>
      <div className="flex items-start gap-ds-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute start-ds-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-faint" aria-hidden="true" />
          <Input
            name="dashboard_patient_search"
            type="search"
            autoComplete="off"
            aria-label={t('dashboard.search.label')}
            placeholder={t('dashboard.search.placeholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter opens the first match (the pre-visit panel), as clicking it would.
              if (e.key !== 'Enter' || pending || !resultPage?.items.length) return;
              e.preventDefault();
              choose(resultPage.items[0]);
            }}
            className="ps-ds-8"
          />
        </div>
        <Button ref={filtersButtonRef} variant="secondary" size="sm" iconOnly aria-label={t('search.more_filters')} onClick={() => { setDraft(filters); setFiltersOpen((v) => !v); }}>
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Popover open={filtersOpen} onClose={() => setFiltersOpen(false)} anchor={filtersButtonRef} label={t('search.filters_label')} placement="bottom" trapFocus className="w-[320px]">
          <div className="space-y-ds-3">
            <CountryField name="search_nationality" label={t('search.nationality')} value={draft.nationality} onChange={(code) => setDraft({ ...draft, nationality: code })} />
            <Select
              name="search_file_type"
              label={t('search.file_type')}
              value={draft.file_type}
              onChange={(e) => setDraft({ ...draft, file_type: e.target.value as Filters['file_type'] })}
              options={[
                { value: '', label: t('patients.all') },
                { value: 'cash', label: t('coverage.file_type.cash') },
                { value: 'discount', label: t('coverage.file_type.discount') },
                { value: 'insurance', label: t('coverage.file_type.insurance') },
              ]}
            />
            <Select
              name="search_insurance_company"
              label={t('search.insurance_company')}
              value={draft.insurance_company_id}
              onChange={(e) => setDraft({ ...draft, insurance_company_id: e.target.value })}
              options={[{ value: '', label: t('search.any_company') }, ...companies.map((c) => ({ value: c.id, label: companyName(c, arabic) || c.name }))]}
            />
            <Input type="date" name="search_last_visit_from" label={t('search.last_visit_from')} value={draft.last_visit_from} onChange={(e) => setDraft({ ...draft, last_visit_from: e.target.value })} />
            <Input type="date" name="search_last_visit_to" label={t('search.last_visit_to')} value={draft.last_visit_to} onChange={(e) => setDraft({ ...draft, last_visit_to: e.target.value })} />
            <div className="flex justify-end gap-ds-2">
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                {t('search.clear_all')}
              </Button>
              <Button variant="primary" size="sm" onClick={applyFilters}>
                {t('search.apply')}
              </Button>
            </div>
          </div>
        </Popover>
      </div>

      {chips.length > 0 && (
        <ul aria-label={t('search.active_filters')} className="mt-ds-3 flex flex-wrap gap-ds-2">
          {chips.map((chip) => (
            <li key={chip.key}>
              <Chip onClick={() => removeFilter(chip.key)} aria-label={t('search.remove_filter', { label: chip.label })}>
                {chip.label}
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </Chip>
            </li>
          ))}
        </ul>
      )}

      <div aria-live="polite" className="mt-ds-3 empty:mt-0">
        {term.length > 0 && term.length < MIN_CHARS && <p className="text-sm text-text-secondary">{t('dashboard.search.hint')}</p>}
        {pending && <p className="text-sm text-text-secondary">{t('dashboard.search.searching')}</p>}
        {!pending && shown.kind === 'failed' && <p className="text-sm text-danger-text">{t('dashboard.search.failed')}</p>}
        {!pending && shown.kind === 'results' && shown.page.items.length === 0 && (
          <div className="flex flex-wrap items-center justify-between gap-ds-2">
            <p className="text-sm text-text-secondary">{t('dashboard.search.none')}</p>
            {canRegister && (
              <Button size="sm" onClick={register}>
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                {t('dashboard.search.register')}
              </Button>
            )}
          </div>
        )}
      </div>
      {resultPage && resultPage.items.length > 0 && (
        <>
          <ul aria-label={t('dashboard.search.results')} className={cn('mt-ds-3 max-h-[320px] space-y-ds-2 overflow-y-auto', pending && 'opacity-60')}>
            {resultPage.items.map((patient, index) => {
              const name = displayName(patient, i18n.language);
              return (
                <li key={patient.id} className="flex items-center gap-ds-2 rounded-md border border-border bg-surface-subtle p-ds-2">
                  <span className="shrink-0 tabular-nums text-text-secondary">{(page - 1) * RESULT_LIMIT + index + 1}</span>
                  <Button variant="ghost" className="min-w-0 flex-1 justify-start gap-ds-3 px-ds-2 py-ds-1 text-start font-normal" onClick={() => choose(patient)}>
                    <ImageAvatar size="md" name={name} gender={patient.gender} src={patient.photo_url} />
                    <span className="min-w-0">
                      <span className="flex items-baseline gap-ds-2">
                        <span className="block truncate font-semibold text-text">
                          <Highlight text={name} term={term} />
                        </span>
                        {typeof patient.age === 'number' && <span className="text-sm text-text-secondary">{t('search.age_years', { age: patient.age })}</span>}
                      </span>
                      <span className="flex flex-wrap gap-x-ds-2 text-sm text-text-secondary tabular-nums">
                        <span dir="ltr">
                          <Highlight text={patient.patient_number} term={term} />
                        </span>
                        <span dir="ltr">
                          <Highlight text={patient.phone} term={term} />
                        </span>
                        {patient.national_id && <span dir="ltr">{t('hub.header.national_id', { value: patient.national_id })}</span>}
                      </span>
                    </span>
                  </Button>
                  <Link to={`/patients/${patient.id}`} onClick={() => rememberPatient(user?.id, patient)} className={buttonClassName({ variant: 'secondary', size: 'sm', className: 'shrink-0' })}>
                    <FolderOpen className="h-4 w-4" aria-hidden="true" />
                    {t('dashboard.search.open_file')}
                  </Link>
                </li>
              );
            })}
          </ul>
          {pageCount > 1 && <Pagination page={page} pageCount={pageCount} onChange={setPage} className="mt-ds-3" />}
        </>
      )}
    </Card>
  );
}

export default PatientSearchBox;
