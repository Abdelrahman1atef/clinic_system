import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ClipboardList } from 'lucide-react';
import * as treatmentPlansApi from '../api/treatment-plans';
import * as providersApi from '../api/providers';
import * as patientsApi from '../api/patients';
import PatientPicker from '../components/patients/PatientPicker';
import { providerName } from '../api/providers';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { PLAN_STATUS_VARIANT } from '../components/treatment-plans/status';
import {
  Alert, AvatarCell, Badge, Button, FilterBar, FilterBarItem, Input, PageHeader, Pagination, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty,
  TableHead, TableHeaderCell, TableRow,
} from '../components/ui';
import { dateLocale } from '../utils/date';

const TAKE = 20;

/** T047 — branch-scoped treatment plan list, reachable from the sidebar. */
export default function TreatmentPlans() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const patientId = searchParams.get('patient_id') ?? undefined;
  // 013 B011-4: the patient the list is filtered to — from the profile link's state, else fetched.
  const [filterPatient, setFilterPatient] = useState<Pick<patientsApi.Patient, 'id' | 'first_name' | 'last_name' | 'patient_number'> | null>(
    () => (location.state as { patient?: patientsApi.Patient } | null)?.patient ?? null
  );

  useEffect(() => {
    if (!patientId) {
      setFilterPatient(null);
      return;
    }
    if (filterPatient?.id === patientId) return;
    patientsApi.get(patientId).then(setFilterPatient).catch(() => setFilterPatient(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  const choosePatient = (p: patientsApi.Patient | null) => {
    setPage(1);
    setFilterPatient(p);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (p) next.set('patient_id', p.id);
      else next.delete('patient_id');
      return next;
    });
  };

  const [items, setItems] = useState<treatmentPlansApi.PlanSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<treatmentPlansApi.TreatmentPlanStatus | ''>('');
  const [providerId, setProviderId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const showProviderFilter = can('appointments', 'read');

  useEffect(() => {
    if (!showProviderFilter) return;
    providersApi.list().then(setProviders).catch(() => setProviders([]));
  }, [showProviderFilter]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await treatmentPlansApi.list({
        status: status || undefined,
        provider_id: providerId || undefined,
        patient_id: patientId,
        from: from || undefined,
        to: to || undefined,
        skip: (page - 1) * TAKE,
        take: TAKE,
      });
      setItems(res.items);
      setTotal(res.total);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [status, providerId, patientId, from, to, page, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language));
  const pageCount = Math.max(1, Math.ceil(total / TAKE));

  return (
    <div>
      <PageHeader title={t('treatment_plans.title')} icon={<ClipboardList />} />
      {error && <Alert variant="error" className="mb-ds-5" onDismiss={() => setError(null)}>{error}</Alert>}

      <FilterBar>
        <FilterBarItem>
          <Select
            name="status"
            aria-label={t('treatment_plans.filters.status')}
            value={status}
            onChange={(e) => { setPage(1); setStatus(e.target.value as treatmentPlansApi.TreatmentPlanStatus | ''); }}
            options={[
              { value: '', label: t('audit.all', { defaultValue: 'All' }) },
              ...treatmentPlansApi.TREATMENT_PLAN_STATUSES.map((s) => ({ value: s, label: t(`treatment_plan.status.${s}`) })),
            ]}
          />
        </FilterBarItem>
        {showProviderFilter && (
          <FilterBarItem>
            <Select
              name="provider_id"
              aria-label={t('treatment_plans.filters.provider')}
              value={providerId}
              onChange={(e) => { setPage(1); setProviderId(e.target.value); }}
              options={[{ value: '', label: t('audit.all', { defaultValue: 'All' }) }, ...providers.map((p) => ({ value: p.id, label: providerName(p, i18n.language) }))]}
            />
          </FilterBarItem>
        )}
        <FilterBarItem>
          {patientId ? (
            <div className="flex items-center gap-ds-2 rounded-sm border border-border bg-bg px-ds-3 py-ds-2" data-testid="patient-filter">
              <span className="text-sm">
                {filterPatient ? `${filterPatient.first_name} ${filterPatient.last_name} · ${filterPatient.patient_number}` : t('common.loading')}
              </span>
              <Button variant="ghost" size="sm" onClick={() => choosePatient(null)}>{t('treatment_plans.filters.clear_patient')}</Button>
            </div>
          ) : (
            <PatientPicker label={t('treatment_plans.filters.patient')} value={null} onChange={choosePatient} />
          )}
        </FilterBarItem>
        <FilterBarItem>
          <Input type="date" name="from" dir="ltr" aria-label={t('treatment_plans.filters.from')} value={from} onChange={(e) => { setPage(1); setFrom(e.target.value); }} />
        </FilterBarItem>
        <FilterBarItem>
          <Input type="date" name="to" dir="ltr" aria-label={t('treatment_plans.filters.to')} value={to} onChange={(e) => { setPage(1); setTo(e.target.value); }} />
        </FilterBarItem>
      </FilterBar>

      <TableCard title={t('treatment_plans.title')}>
        <Table rowOffset={(page - 1) * TAKE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('treatment_plans.columns.number')}</TableHeaderCell>
              <TableHeaderCell>{t('treatment_plans.columns.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('treatment_plans.columns.provider')}</TableHeaderCell>
              <TableHeaderCell>{t('treatment_plans.columns.status')}</TableHeaderCell>
              <TableHeaderCell>{t('treatment_plans.columns.total_final')}</TableHeaderCell>
              <TableHeaderCell>{t('treatment_plans.columns.created_at')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={6}>
                  <span className="sr-only">{t('common.loading')}</span>
                  <div className="flex flex-col gap-ds-2 py-ds-2" aria-hidden="true"><Skeleton /><Skeleton /></div>
                </TableCell>
              </TableRow>
            ) : items.length === 0 ? (
              <TableEmpty message={t('treatment_plans.empty')} colSpan={6} icon={<ClipboardList />} />
            ) : (
              items.map((p) => (
                <TableRow openOnClick key={p.id}>
                  <TableCell><Link data-row-details to={`/treatment-plans/${p.id}?from=list`} className="text-primary hover:underline" dir="ltr">{p.plan_number}</Link></TableCell>
                  <TableCell><AvatarCell name={`${p.patient.first_name} ${p.patient.last_name}`} sub={p.patient.patient_number} /></TableCell>
                  <TableCell>{p.provider.first_name} {p.provider.last_name}</TableCell>
                  <TableCell><Badge variant={PLAN_STATUS_VARIANT[p.status]}>{t(`treatment_plan.status.${p.status}`)}</Badge></TableCell>
                  <TableCell className="tabular-nums" dir="ltr">{p.total_final}</TableCell>
                  <TableCell><span dir="ltr">{dateFmt(p.created_at)}</span></TableCell>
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
