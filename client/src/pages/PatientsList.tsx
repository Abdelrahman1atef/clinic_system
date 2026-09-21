import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Inbox, Search, UserPlus, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import * as patientsApi from '../api/patients';
import { isApiError } from '../api/client';
import {
  Alert,
  AvatarCell,
  Button,
  buttonClassName,
  FilterBar,
  FilterBarItem,
  Input,
  PageHeader,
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

const COLUMNS = 5;

export default function PatientsList() {
  const { user } = useAuth();
  const { can } = usePermissions();
  const { t } = useTranslation();
  const [patients, setPatients] = useState<patientsApi.Patient[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchPatients = useCallback(
    async (query = '') => {
      setLoading(true);
      setError(null);
      try {
        const result = query
          ? await patientsApi.search(query, user?.branch_id)
          : await patientsApi.list({ branch_id: user?.branch_id });
        setPatients(result);
      } catch (err) {
        setError(isApiError(err) ? err.message : t('errors.unexpected'));
      } finally {
        setLoading(false);
      }
    },
    [user?.branch_id, t]
  );

  useEffect(() => {
    void fetchPatients();
  }, [fetchPatients]);

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    void fetchPatients(search.trim());
  };

  return (
    <div>
      <PageHeader
        title={t('patients.title')}
        icon={<Users />}
        actions={
          can('patients', 'create') && (
            <Link to="/patients/new" className={buttonClassName()}>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {t('patients.add_patient')}
            </Link>
          )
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
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="ps-9"
              />
            </div>
          </FilterBarItem>
          <Button variant="secondary" type="submit">
            {t('common.search')}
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
                <TableRow key={patient.id}>
                  <TableCell className="font-medium text-primary tabular-nums" dir="ltr">
                    {patient.patient_number}
                  </TableCell>
                  <TableCell>
                    <AvatarCell name={`${patient.first_name} ${patient.last_name}`} />
                  </TableCell>
                  <TableCell>
                    <div dir="ltr" className="text-start">
                      {patient.phone}
                    </div>
                    {patient.email && <div className="text-[12px] text-text-faint">{patient.email}</div>}
                  </TableCell>
                  <TableCell className="text-text-secondary">
                    {patient.last_visit_date ? new Date(patient.last_visit_date).toLocaleDateString() : t('patients.never')}
                  </TableCell>
                  <TableCell align="end">
                    <TableActions>
                      <Link to={`/patients/${patient.id}`} className={buttonClassName({ variant: 'ghost', size: 'sm' })}>
                        {t('patients.view_profile')}
                      </Link>
                    </TableActions>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>
    </div>
  );
}
