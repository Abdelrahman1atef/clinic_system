import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Stethoscope } from 'lucide-react';
import * as encountersApi from '../api/encounters';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { localToday } from '../utils/date';
import {
  Alert, AvatarCell, Badge, Chip, FilterBar, FilterBarItem, Input, PageHeader, Pagination, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty,
  TableHead, TableHeaderCell, TableRow, type BadgeVariant,
} from '../components/ui';

const STATUS_VARIANT: Record<encountersApi.EncounterStatus, BadgeVariant> = { in_progress: 'info', completed: 'success', cancelled: 'danger' };
const TAKE = 20;

/** Spec §9 rule 4 (own scope) list page — clinic staff say "Visits" (research R10). */
export default function Encounters() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { isProvider } = usePermissions();
  const today = localToday();
  const [items, setItems] = useState<encountersApi.EncounterListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  // 014 P2/P3 (S009-8): a provider lands on today's open visits; everyone else on the whole list.
  const [status, setStatus] = useState<encountersApi.EncounterStatus | ''>(() => (isProvider ? 'in_progress' : ''));
  const [from, setFrom] = useState(() => (isProvider ? today : ''));
  const [to, setTo] = useState(() => (isProvider ? today : ''));
  const todayOn = from === today && to === today;
  const inProgressOn = status === 'in_progress';
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await encountersApi.list({ status: status || undefined, from: from || undefined, to: to || undefined, skip: (page - 1) * TAKE, take: TAKE });
      setItems(res.items);
      setTotal(res.total);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [status, from, to, page, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(i18n.language === 'ar' ? 'ar-SA' : 'en-GB');
  const pageCount = Math.max(1, Math.ceil(total / TAKE));

  return (
    <div>
      <PageHeader title={t('encounters.title')} icon={<Stethoscope />} />
      {error && <Alert variant="error" className="mb-ds-5" onDismiss={() => setError(null)}>{error}</Alert>}

      <div className="mb-ds-3 flex flex-wrap gap-ds-2">
        <Chip
          pressed={todayOn}
          onClick={() => {
            setPage(1);
            setFrom(todayOn ? '' : today);
            setTo(todayOn ? '' : today);
          }}
        >
          {t('encounters.chip_today')}
        </Chip>
        <Chip
          pressed={inProgressOn}
          onClick={() => {
            setPage(1);
            setStatus(inProgressOn ? '' : 'in_progress');
          }}
        >
          {t('encounters.statuses.in_progress')}
        </Chip>
      </div>

      <FilterBar>
        <FilterBarItem>
          <Select
            name="status"
            aria-label={t('encounters.status')}
            value={status}
            onChange={(e) => { setPage(1); setStatus(e.target.value as encountersApi.EncounterStatus | ''); }}
            options={[{ value: '', label: t('audit.all', { defaultValue: 'All' }) }, ...encountersApi.ENCOUNTER_STATUSES.map((s) => ({ value: s, label: t(`encounters.statuses.${s}`) }))]}
          />
        </FilterBarItem>
        <FilterBarItem>
          <Input type="date" name="from" dir="ltr" aria-label={t('encounters.from')} value={from} onChange={(e) => { setPage(1); setFrom(e.target.value); }} />
        </FilterBarItem>
        <FilterBarItem>
          <Input type="date" name="to" dir="ltr" aria-label={t('encounters.to')} value={to} onChange={(e) => { setPage(1); setTo(e.target.value); }} />
        </FilterBarItem>
      </FilterBar>

      <TableCard title={t('encounters.title')}>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('encounters.number')}</TableHeaderCell>
              <TableHeaderCell>{t('encounters.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('encounters.provider')}</TableHeaderCell>
              <TableHeaderCell>{t('encounters.date')}</TableHeaderCell>
              <TableHeaderCell>{t('encounters.status')}</TableHeaderCell>
              <TableHeaderCell>{t('encounters.diagnoses')}/{t('encounters.procedures')}</TableHeaderCell>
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
              <TableEmpty message={t('encounters.empty')} colSpan={6} icon={<Stethoscope />} />
            ) : (
              items.map((e) => (
                <TableRow key={e.id} className="cursor-pointer" onClick={() => navigate(`/encounters/${e.id}`)}>
                  <TableCell><span dir="ltr">{e.encounter_number}</span></TableCell>
                  <TableCell><AvatarCell name={`${e.patient.first_name} ${e.patient.last_name}`} sub={e.patient.patient_number} /></TableCell>
                  <TableCell>{e.provider.first_name} {e.provider.last_name}</TableCell>
                  <TableCell><span dir="ltr">{dateFmt(e.encounter_date)}</span></TableCell>
                  <TableCell><Badge variant={STATUS_VARIANT[e.status]}>{t(`encounters.statuses.${e.status}`)}</Badge></TableCell>
                  <TableCell className="tabular-nums">{e.counts.diagnoses} / {e.counts.procedures}</TableCell>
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
