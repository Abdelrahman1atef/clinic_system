import { useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Filter, Inbox, Search, Upload, UserPlus, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { personNames } from '../utils/names';
import { usePermissions } from '../hooks/usePermissions';
import { useCachedQuery } from '../hooks/useCachedQuery';
import * as patientsApi from '../api/patients';
import { isApiError } from '../api/client';
import {
  Alert,
  AvatarCell,
  Button,
  Chip,
  Combobox,
  buttonClassName,
  FilterBar,
  FilterBarItem,
  Input,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Table,
  TableActions,
  TableBody,
  TableCard,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../components/ui';
import { IncompleteBadge } from '../components/patients/IncompleteBadge';
import { dateLocale } from '../utils/date';

const COLUMNS = 5;
const PAGE_SIZE = 20;

// 013 B008-4: the list starts on *Active* (what the server returns by default) and *All* really means all.
type Filters = { q: string; gender: patientsApi.Gender | ''; status: patientsApi.PatientStatus | 'all'; tags: string[] };
const EMPTY: Filters = { q: '', gender: '', status: 'active', tags: [] };

export default function PatientsList() {
  const { can } = usePermissions();
  const { t, i18n } = useTranslation();
  // Owner's request 2026-11-23: the header search's *Show all results* opens this list on the same text (navigation
  // state, not the address - the text may be a name or a phone number).
  const location = useLocation();
  const handedQ = (location.state as { q?: string } | null)?.q ?? '';
  const [draft, setDraft] = useState<Filters>(() => ({ ...EMPTY, q: handedQ }));
  const [applied, setApplied] = useState<Filters>(() => ({ ...EMPTY, q: handedQ }));
  const [page, setPage] = useState(1);
  const tagRequest = useRef<Promise<string[]> | null>(null);
  const loadTags = async (term: string) => {
    tagRequest.current ??= patientsApi.listTags().catch((err: unknown) => {
      tagRequest.current = null;
      throw err;
    });
    const tags = await tagRequest.current;
    return tags.filter((tag) => !draft.tags.includes(tag) && tag.toLowerCase().includes(term.toLowerCase()));
  };

  // 047 (MVP v1.45 §6 rule 35): the patient file is clinic-wide — every branch's patients.
  const query = {
    q: applied.q || undefined,
    gender: applied.gender || undefined,
    status: applied.status,
    tags: applied.tags.length ? applied.tags : undefined,
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  };
  // 069: a list you come back to (from a patient's file) — the last page shows at once and is refreshed behind; a saved
  // change anywhere marks it stale.
  const { data: result, loading, error: loadError } = useCachedQuery(['patients', 'list', query], () => patientsApi.advancedSearch(query), {
    policy: 'list',
    tags: ['patients'],
  });
  const error = loadError ? (isApiError(loadError) ? loadError.message : t('errors.unexpected')) : null;

  // A second *Show all results* while the list is already open (state adjusted during render, keyed by the navigation).
  const [seenNavigation, setSeenNavigation] = useState(location.key);
  if (seenNavigation !== location.key) {
    setSeenNavigation(location.key);
    if (handedQ) {
      setDraft((prev) => ({ ...prev, q: handedQ }));
      setApplied((prev) => ({ ...prev, q: handedQ }));
      setPage(1);
    }
  }

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setApplied(draft);
  };

  // 014 P2 (S008-8): a short-list filter applies as soon as it changes; typed text still waits for Search / Enter.
  const applyChoice = (patch: Partial<Filters>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setApplied((prev) => ({ ...prev, ...patch }));
    setPage(1);
  };

  const handleReset = () => {
    setDraft(EMPTY);
    setApplied(EMPTY);
    setPage(1);
  };

  const patients = result?.items ?? [];
  const pageCount = result ? Math.max(1, Math.ceil(result.total / PAGE_SIZE)) : 1;

  return (
    <div>
      <PageHeader
        title={t('patients.title')}
        icon={<Users />}
        actions={
          <>
            {/* 024 contracts/ui.md: *Segments* (Segmentation Read) — find patients by who they are, visits, balance, consent. */}
            {can('segmentation', 'read') && (
              <Link to="/marketing/segments" className={buttonClassName({ variant: 'secondary' })}>
                <Filter className="h-4 w-4" aria-hidden="true" />
                {t('nav.segments')}
              </Link>
            )}
            {/* 026 US5 (D21, FR-043): bring the clinic's existing patients in from a spreadsheet — Owner, Admin. */}
            {can('patients', 'import') && (
              <Link to="/patients/import" className={buttonClassName({ variant: 'secondary' })}>
                <Upload className="h-4 w-4" aria-hidden="true" />
                {t('patients.import')}
              </Link>
            )}
            {can('patients', 'create') && (
              <Link to="/patients/new" className={buttonClassName()}>
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                {t('patients.add_patient')}
              </Link>
            )}
          </>
        }
      />

      <form onSubmit={handleSearch}>
        <FilterBar>
          <FilterBarItem grow>
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-faint" aria-hidden="true" />
              <Input
                type="search"
                name="q"
                aria-label={t('common.search')}
                placeholder={t('patients.search_placeholder')}
                value={draft.q}
                onChange={(e) => setDraft({ ...draft, q: e.target.value })}
                className="ps-9"
              />
            </div>
          </FilterBarItem>
          <FilterBarItem>
            <Select
              name="gender"
              label={t('patients.filter_gender')}
              value={draft.gender}
              onChange={(e) => applyChoice({ gender: e.target.value as Filters['gender'] })}
              options={[
                { value: '', label: t('patients.all') },
                { value: 'male', label: t('add_patient.male') },
                { value: 'female', label: t('add_patient.female') },
              ]}
            />
          </FilterBarItem>
          <FilterBarItem>
            <Select
              name="status"
              label={t('patients.filter_status')}
              value={draft.status}
              onChange={(e) => applyChoice({ status: e.target.value as Filters['status'] })}
              options={[
                { value: 'all', label: t('patients.all') },
                { value: 'active', label: t('patients.status_active') },
                { value: 'inactive', label: t('patients.status_inactive') },
                { value: 'deceased', label: t('patients.status_deceased') },
              ]}
            />
          </FilterBarItem>
          <FilterBarItem>
            <Combobox
              name="tags"
              label={t('patients.filter_tags')}
              placeholder={t('patients.filter_tags_placeholder')}
              minChars={0}
              loadOptions={loadTags}
              getKey={(tag) => tag}
              renderOption={(tag) => <span dir="auto">{tag}</span>}
              onSelect={(tag) => setDraft((prev) => ({ ...prev, tags: [...prev.tags, tag] }))}
            />
            {draft.tags.length > 0 && (
              <div className="mt-ds-1 flex flex-wrap gap-ds-1">
                {draft.tags.map((tag) => (
                  <Chip key={tag} pressed aria-label={t('patients.remove_filter_tag', { tag })}
                    onClick={() => setDraft((prev) => ({ ...prev, tags: prev.tags.filter((value) => value !== tag) }))}>
                    <span dir="auto">{tag}</span>
                  </Chip>
                ))}
              </div>
            )}
          </FilterBarItem>
          <Button variant="secondary" type="submit">
            {t('common.search')}
          </Button>
          <Button variant="ghost" type="button" onClick={handleReset}>
            {t('common.reset')}
          </Button>
        </FilterBar>
      </form>

      {error && (
        <Alert variant="error" className="mb-ds-5">
          {error}
        </Alert>
      )}

      <TableCard title={t('patients.title')}>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('patients.patient_id')}</TableHeaderCell>
              <TableHeaderCell>{t('patients.name')}</TableHeaderCell>
              <TableHeaderCell>{t('patients.contact')}</TableHeaderCell>
              <TableHeaderCell>{t('patients.last_visit')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('patients.action')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={COLUMNS}>
                  <span className="sr-only">{t('common.loading')}</span>
                  <div className="flex flex-col gap-ds-2 py-ds-2" aria-hidden="true">
                    <Skeleton />
                    <Skeleton />
                    <Skeleton />
                  </div>
                </TableCell>
              </TableRow>
            ) : patients.length === 0 ? (
              <TableEmpty message={t('patients.no_patients')} colSpan={COLUMNS} icon={<Inbox />} />
            ) : (
              patients.map((patient) => (
                <TableRow openOnClick key={patient.id}>
                  <TableCell className="font-medium text-primary tabular-nums" dir="ltr">
                    {patient.patient_number}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-ds-2">
                      <AvatarCell name={personNames(patient, i18n.language).primary} gender={patient.gender} />
                      <IncompleteBadge patient={patient} />
                    </div>
                  </TableCell>
                  <TableCell>
                    <div dir="ltr" className="text-start">
                      {patient.phone}
                    </div>
                    {patient.email && <div className="text-[12px] text-text-faint">{patient.email}</div>}
                  </TableCell>
                  <TableCell className="text-text-secondary">
                    {patient.last_visit_date ? new Date(patient.last_visit_date).toLocaleDateString(dateLocale(i18n.language)) : t('patients.never')}
                  </TableCell>
                  <TableCell align="end">
                    <TableActions>
                      <Link data-row-details to={`/patients/${patient.id}`} className={buttonClassName({ variant: 'ghost', size: 'sm' })}>
                        {t('patients.view_profile')}
                      </Link>
                    </TableActions>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <Pagination page={page} pageCount={pageCount} onChange={setPage} />
      </TableCard>
    </div>
  );
}
