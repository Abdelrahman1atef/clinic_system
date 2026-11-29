import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MessageSquareText, RotateCcw } from 'lucide-react';
import * as messagesApi from '../api/messages';
import * as patientsApi from '../api/patients';
import { isApiError } from '../api/client';
import { usePermissions } from '../hooks/usePermissions';
import { addDays, localToday } from '../utils/date';
import { personNames } from '../utils/names';
import PatientPicker from '../components/patients/PatientPicker';
import { MessageTable } from '../components/messages/MessageHistory';
import { CHANNELS, MESSAGE_STATUSES, channelLabelKey, statusLabelKey, type MessageStatus } from '../components/messages/channels';
import { TEMPLATE_TYPES, type MessageChannelName, type TemplateType } from '../components/messages/placeholders';
import { useResendMessage } from '../components/messages/useResendMessage';
import { Alert, Badge, Button, FilterBar, FilterBarItem, Input, PageHeader, Pagination, Select, Skeleton, TableCard } from '../components/ui';

const TAKE = 25;
/** contracts/ui.md *Messages page*: the date range starts on the last 7 days. */
const DEFAULT_DAYS = 7;

const FILTER_KEYS = ['date_from', 'date_to', 'status', 'channel', 'type', 'automatic', 'patient_id'] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

const oneOf = <T extends string>(values: readonly T[], value: string | null): T | undefined => (value && (values as readonly string[]).includes(value) ? (value as T) : undefined);

/**
 * The filters as the address holds them — so a link (a notification's *failed automatic messages*, a bookmark) opens
 * the same view. Without either date the range is the last 7 days; a date cleared by the user stays in the address
 * empty, which is no bound.
 */
const filtersOf = (params: URLSearchParams) => {
  const datesGiven = params.has('date_from') || params.has('date_to');
  const today = localToday();
  const automatic = params.get('automatic');
  return {
    date_from: datesGiven ? (params.get('date_from') ?? '') : addDays(today, 1 - DEFAULT_DAYS),
    date_to: datesGiven ? (params.get('date_to') ?? '') : today,
    status: oneOf<MessageStatus>(MESSAGE_STATUSES, params.get('status')),
    channel: oneOf<MessageChannelName>(CHANNELS, params.get('channel')),
    type: oneOf<TemplateType>(TEMPLATE_TYPES, params.get('type')),
    automatic: automatic === 'true' ? true : automatic === 'false' ? false : undefined,
    patient_id: params.get('patient_id') || undefined,
  };
};

/**
 * 023 US3 (contracts/ui.md *Messages page*, FR-024): every message of the branch — manual and automatic — newest first,
 * filtered by date, status, channel, type, origin and patient. Each row opens the patient's *Messages* tab; a failed or
 * skipped row has *Resend* (Messages Send). Messages Read at full scope: the route and the menu item stay hidden from a
 * doctor, whose summary scope reads only their own patients' history.
 */
export default function Messages() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const [params, setParams] = useSearchParams();
  const query = params.toString();
  const [data, setData] = useState<messagesApi.MessagePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [patient, setPatient] = useState<patientsApi.Patient | null>(null);
  const [version, setVersion] = useState(0);

  const filters = filtersOf(params);
  const page = Number(params.get('page')) || 1;
  // Checked before asking: the server would refuse it (422 `validation.date_order` on `date_to`).
  const dateOrder = filters.date_from && filters.date_to && filters.date_to < filters.date_from ? t('messages.filters.date_order') : undefined;

  const load = useCallback(
    async (signal: { cancelled: boolean }) => {
      const current = new URLSearchParams(query);
      const f = filtersOf(current);
      if (f.date_from && f.date_to && f.date_to < f.date_from) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const result = await messagesApi.list({ ...f, skip: ((Number(current.get('page')) || 1) - 1) * TAKE, take: TAKE });
        if (signal.cancelled) return;
        setData(result);
        setError(null);
        setFieldErrors({});
      } catch (err) {
        if (signal.cancelled) return;
        setError(isApiError(err) ? err.message : t('errors.unexpected'));
        setFieldErrors(isApiError(err) ? err.fieldErrors : {});
      } finally {
        if (!signal.cancelled) setLoading(false);
      }
    },
    [query, t]
  );

  // `version` reloads the page after a resend.
  useEffect(() => {
    const signal = { cancelled: false };
    void load(signal);
    return () => {
      signal.cancelled = true;
    };
  }, [load, version]);

  // The patient of a filter that came from the address (a link): fetched once for its name.
  const patientId = filters.patient_id;
  useEffect(() => {
    if (!patientId) {
      setPatient(null);
      return;
    }
    if (patient?.id === patientId) return;
    let cancelled = false;
    patientsApi
      .get(patientId)
      .then((p) => {
        if (!cancelled) setPatient(p);
      })
      .catch(() => {
        if (!cancelled) setPatient(null);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  /** A filter applies at once and returns to page 1; a date keeps the other bound as shown (so the default range does not come back). */
  const setFilter = (key: FilterKey, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (key === 'date_from' || key === 'date_to') {
          const shown = filtersOf(prev);
          next.set('date_from', key === 'date_from' ? value : shown.date_from);
          next.set('date_to', key === 'date_to' ? value : shown.date_to);
        } else if (value) next.set(key, value);
        else next.delete(key);
        next.delete('page');
        return next;
      },
      { replace: true }
    );

  const setPage = (p: number) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (p > 1) next.set('page', String(p));
        else next.delete('page');
        return next;
      },
      { replace: true }
    );

  const choosePatient = (p: patientsApi.Patient | null) => {
    setPatient(p);
    setFilter('patient_id', p?.id ?? '');
  };

  const reset = () => setParams({}, { replace: true });

  const onResent = useCallback(() => setVersion((v) => v + 1), []);
  const { resending, resend } = useResendMessage(onResent);

  const all = { value: '', label: t('messages.filters.all') };
  const pageCount = data ? Math.max(1, Math.ceil(data.total / TAKE)) : 1;
  const filtered = FILTER_KEYS.some((key) => key !== 'date_from' && key !== 'date_to' && params.get(key)) || !!filters.date_from || !!filters.date_to;

  return (
    <div>
      <PageHeader title={t('messages.title')} icon={<MessageSquareText />} subtitle={t('messages.page_subtitle')} />

      {error && (
        <Alert variant="error" className="mb-ds-5" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      <FilterBar>
        <FilterBarItem>
          <Input
            type="date"
            name="date_from"
            dir="ltr"
            label={t('messages.filters.date_from')}
            value={filters.date_from}
            max={filters.date_to || undefined}
            onChange={(e) => setFilter('date_from', e.target.value)}
          />
        </FilterBarItem>
        <FilterBarItem>
          <Input
            type="date"
            name="date_to"
            dir="ltr"
            label={t('messages.filters.date_to')}
            value={filters.date_to}
            min={filters.date_from || undefined}
            error={dateOrder ?? fieldErrors.date_to}
            onChange={(e) => setFilter('date_to', e.target.value)}
          />
        </FilterBarItem>
        <FilterBarItem>
          <Select
            name="status"
            label={t('messages.status')}
            value={filters.status ?? ''}
            onChange={(e) => setFilter('status', e.target.value)}
            options={[all, ...MESSAGE_STATUSES.map((s) => ({ value: s, label: t(statusLabelKey(s)) }))]}
          />
        </FilterBarItem>
        <FilterBarItem>
          <Select
            name="channel"
            label={t('messages.channel')}
            value={filters.channel ?? ''}
            onChange={(e) => setFilter('channel', e.target.value)}
            options={[all, ...CHANNELS.map((c) => ({ value: c, label: t(channelLabelKey(c)) }))]}
          />
        </FilterBarItem>
        <FilterBarItem>
          <Select
            name="type"
            label={t('messages.type')}
            value={filters.type ?? ''}
            onChange={(e) => setFilter('type', e.target.value)}
            options={[all, ...TEMPLATE_TYPES.map((type) => ({ value: type, label: t(`messages.types.${type}`) }))]}
          />
        </FilterBarItem>
        <FilterBarItem>
          <Select
            name="automatic"
            label={t('messages.filters.origin')}
            value={filters.automatic === undefined ? '' : String(filters.automatic)}
            onChange={(e) => setFilter('automatic', e.target.value)}
            options={[all, { value: 'true', label: t('messages.automatic') }, { value: 'false', label: t('messages.manual') }]}
          />
        </FilterBarItem>
        <Button type="button" variant="ghost" onClick={reset}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          {t('common.reset')}
        </Button>
      </FilterBar>

      {can('patients', 'read') && (
        <div className="mb-ds-5 max-w-xl">
          {patientId ? (
            <div className="flex flex-wrap items-center gap-ds-2 rounded-sm border border-border bg-bg px-ds-3 py-ds-2" data-testid="patient-filter">
              <span className="text-sm text-text-secondary">{t('messages.patient')}:</span>
              <span className="text-sm font-medium text-text">{patient ? personNames(patient, i18n.language).primary : t('common.loading')}</span>
              {patient && (
                <span dir="ltr" className="text-sm tabular-nums text-text-secondary">
                  {patient.patient_number}
                </span>
              )}
              <Button variant="ghost" size="sm" onClick={() => choosePatient(null)}>
                {t('messages.filters.clear_patient')}
              </Button>
            </div>
          ) : (
            <PatientPicker label={t('messages.patient')} value={null} onChange={choosePatient} onError={(err) => setError(isApiError(err) ? err.message : t('errors.unexpected'))} />
          )}
        </div>
      )}

      <TableCard
        title={t('messages.log')}
        actions={data && <Badge variant="secondary">{t('messages.total', { count: data.total })}</Badge>}
        footer={pageCount > 1 ? <Pagination page={page} pageCount={pageCount} onChange={setPage} /> : undefined}
      >
        {loading && !data ? (
          <div className="flex flex-col gap-ds-2 p-ds-4">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton />
            <Skeleton />
          </div>
        ) : (
          <div aria-busy={loading || undefined}>
            <MessageTable
              items={dateOrder ? [] : (data?.items ?? [])}
              rowOffset={(page - 1) * TAKE}
              emptyMessage={filtered ? t('messages.empty_filtered') : t('messages.empty')}
              showPatient
              onResend={can('messages', 'send') ? (m) => void resend(m) : undefined}
              resending={resending}
            />
          </div>
        )}
      </TableCard>
    </div>
  );
}
