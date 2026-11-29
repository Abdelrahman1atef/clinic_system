import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarPlus, Inbox, MessageSquare } from 'lucide-react';
import * as appointmentsApi from '../../api/appointments';
import * as reportsApi from '../../api/reports';
import { usePermissions } from '../../hooks/usePermissions';
import { useFormatTime } from '../../utils/time';
import { STATUS_VARIANT } from '../appointments/CalendarGrid';
import { rebookingRequest } from '../appointments/rebook';
import { personName } from '../billing/status';
import { SendMessageDialog } from '../messages/SendMessageDialog';
import { hubPath } from '../patients/hub/hubTabs';
import {
  Alert, Badge, BarChart, Button, Card, Pagination, Skeleton, Table, TableActions, TableBody, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow,
} from '../ui';
import { PRINT_LIST_ROWS } from '../../reports/businessReportData';
import { CsvButton } from './CsvButton';
import { bucketLabel, clockTime, formatNumber, formatPercent } from './format';
import { periodLabel } from './periods';
import { ReportTotals } from './ReportTotals';
import type { ReportTabFilters, ReportTabProps } from './reportTabs';
import { useFirstView } from './useFirstView';
import { useReport } from './useReport';

/** Rows per page of the no-show list (the server's default). */
export const NO_SHOWS_PAGE_SIZE = 20;
/** The no-show list's anchor (`/reports?tab=appointments&period=today#no-shows` — the dashboard's *No-shows* tile). */
export const NO_SHOWS_ANCHOR = 'no-shows';
/** §21 Appointment #4: a patient with this many no-shows is flagged. */
const REPEAT_THRESHOLD = 3;

// 039 (MVP v1.35 §15): Awaiting payment between Confirmed and Checked-in.
const STATUSES: readonly reportsApi.AppointmentStatus[] = ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show'];

/** A row set apart (moves, settled, not closed) and the totals row. */
const RECONCILING = 'italic text-text-secondary';
const TOTAL = 'font-semibold';

const paramsOf = (filters: ReportTabFilters) => ({
  from: filters.from,
  to: filters.to,
  branch_id: filters.branch_id ?? undefined,
  provider_id: filters.provider_id ?? undefined,
});

const depsOf = (filters: ReportTabFilters) => [filters.from, filters.to, filters.group_by, filters.branch_id, filters.provider_id];

type Register = (key: string, refresh: ((fresh?: boolean) => void) | null) => void;

// ---- no-shows ---------------------------------------------------------------------------------------------------

/**
 * FR-022 (rule 9): the period's no-shows, newest first and paged — the patient (their file), phone, provider, the
 * patient's no-shows in all (flagged from 3), the rebooking or *Rebook* (the booking dialog with the patient, provider
 * and link filled in — 3 clicks to book) and *Message*; then the patients who keep missing appointments.
 */
function NoShowsSection({ filters, register }: { filters: ReportTabFilters; register: Register }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const navigate = useNavigate();
  const fmt = useFormatTime();
  const { can } = usePermissions();
  const mayRebook = can('appointments', 'create');
  const mayMessage = can('messages', 'send');
  const mayOpenPatient = can('patients', 'read');
  const { ref, seen } = useFirstView<HTMLDivElement>();

  // The dashboard's *No-shows* tile opens this list directly (`#no-shows`, US1 scenario 6 — one click).
  const { hash } = useLocation();
  useEffect(() => {
    if (hash === `#${NO_SHOWS_ANCHOR}`) ref.current?.scrollIntoView?.({ block: 'start' });
  }, [hash, ref]);

  // A new period, branch or provider starts again at page 1 (derived — no effect).
  const listKey = JSON.stringify(depsOf(filters));
  const [paging, setPaging] = useState({ key: listKey, page: 1 });
  const page = paging.key === listKey ? paging.page : 1;

  const report = useReport(
    (fresh) => reportsApi.noShows({ ...paramsOf(filters), skip: (page - 1) * NO_SHOWS_PAGE_SIZE, take: NO_SHOWS_PAGE_SIZE, fresh }),
    [...depsOf(filters), page],
    { enabled: seen }
  );
  const { refresh } = report;
  useEffect(() => {
    register('no_shows', refresh);
    return () => register('no_shows', null);
  }, [register, refresh]);

  const [rebooking, setRebooking] = useState<string | null>(null);
  const [rebookError, setRebookError] = useState(false);
  const [messaging, setMessaging] = useState<reportsApi.NoShowItem | null>(null);

  // 021 rule 17: the same rebooking as the appointment dialog's — the patient, provider, service, length, the link and
  // the provider's next free time.
  const rebook = async (item: reportsApi.NoShowItem) => {
    setRebooking(item.appointment.id);
    setRebookError(false);
    try {
      const state = await rebookingRequest(await appointmentsApi.get(item.appointment.id));
      navigate('/appointments', { state });
    } catch {
      setRebookError(true);
      setRebooking(null);
    }
  };

  const data = report.data;
  const listTitle = t('reports.appointments.no_show_list');
  const repeatTitle = t('reports.appointments.repeat');
  const count = (value: number) => formatNumber(value, language, 0);
  const patientCell = (patient: reportsApi.PatientRef) => {
    const name = personName(patient, language);
    return mayOpenPatient ? (
      <Link className="font-medium text-primary underline-offset-2 hover:underline" to={hubPath(patient.id)} title={t('reports.appointments.open_patient', { name })}>
        {name}
      </Link>
    ) : (
      <span className="font-medium">{name}</span>
    );
  };

  return (
    <div ref={ref} id={NO_SHOWS_ANCHOR} className="space-y-ds-5">
      <Card title={listTitle} aria-label={listTitle} actions={<CsvButton path="no-shows" params={paramsOf(filters)} part="list" table={listTitle} />}>
        {rebookError && (
          <Alert variant="error" className="mb-ds-3" onDismiss={() => setRebookError(false)}>
            {t('reports.appointments.rebook_failed')}
          </Alert>
        )}
        {report.error ? <Alert variant="error" className="mb-ds-3">{t('reports.load_failed')}</Alert> : null}
        {!data ? (
          !report.error && <Skeleton variant="block" />
        ) : (
          <>
            <Table rowOffset={(page - 1) * NO_SHOWS_PAGE_SIZE}>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('reports.appointments.date')}</TableHeaderCell>
                  <TableHeaderCell>{t('reports.appointments.time')}</TableHeaderCell>
                  <TableHeaderCell>{t('reports.appointments.patient')}</TableHeaderCell>
                  <TableHeaderCell>{t('reports.appointments.phone')}</TableHeaderCell>
                  <TableHeaderCell>{t('reports.appointments.provider')}</TableHeaderCell>
                  <TableHeaderCell align="end">{t('reports.appointments.no_show_count')}</TableHeaderCell>
                  <TableHeaderCell>{t('reports.appointments.rebooked')}</TableHeaderCell>
                  <TableHeaderCell className="relative">
                    <span className="sr-only">{t('common.actions')}</span>
                  </TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.items.length === 0 ? (
                  <TableEmpty message={t('reports.appointments.no_shows_empty')} colSpan={8} icon={<Inbox />} />
                ) : (
                  data.items.map((item) => (
                    <TableRow key={item.appointment.id}>
                      <TableCell className="whitespace-nowrap">
                        <span dir="ltr">{item.appointment.date}</span>
                      </TableCell>
                      <TableCell>{fmt(item.appointment.start_time)}</TableCell>
                      <TableCell>{patientCell(item.patient)}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <span dir="ltr">{item.patient.phone}</span>
                      </TableCell>
                      <TableCell>{personName(item.provider, language)}</TableCell>
                      <TableCell align="end">
                        {item.patient.no_show_count >= REPEAT_THRESHOLD ? (
                          <Badge variant="warning">{count(item.patient.no_show_count)}</Badge>
                        ) : (
                          count(item.patient.no_show_count)
                        )}
                      </TableCell>
                      <TableCell>
                        {item.rebooked_by ? (
                          <span className="inline-flex flex-wrap items-center gap-ds-2">
                            <span dir="ltr">{item.rebooked_by.date}</span>
                            <Badge variant={STATUS_VARIANT[item.rebooked_by.status]}>{t(`appointments.statuses.${item.rebooked_by.status}`)}</Badge>
                          </span>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell>
                        <TableActions>
                          {!item.rebooked_by && mayRebook && (
                            <Button size="sm" variant="secondary" isLoading={rebooking === item.appointment.id} onClick={() => void rebook(item)}>
                              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                              {t('reports.appointments.rebook')}
                            </Button>
                          )}
                          {mayMessage && (
                            <Button size="sm" variant="ghost" onClick={() => setMessaging(item)}>
                              <MessageSquare className="h-4 w-4" aria-hidden="true" />
                              {t('messages.message')}
                            </Button>
                          )}
                        </TableActions>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
            <Pagination page={page} pageCount={Math.max(1, Math.ceil(data.total / NO_SHOWS_PAGE_SIZE))} onChange={(next) => setPaging({ key: listKey, page: next })} />
          </>
        )}
      </Card>

      {data && (
        <Card title={repeatTitle} aria-label={repeatTitle} actions={<CsvButton path="no-shows" params={paramsOf(filters)} part="repeat" table={repeatTitle} />}>
          <p className="mb-ds-3 text-sm text-text-secondary">{t('reports.appointments.repeat_hint')}</p>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('reports.appointments.patient_number')}</TableHeaderCell>
                <TableHeaderCell>{t('reports.appointments.patient')}</TableHeaderCell>
                <TableHeaderCell>{t('reports.appointments.phone')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.appointments.no_show_count')}</TableHeaderCell>
                <TableHeaderCell>{t('reports.appointments.last_no_show')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.repeat_patients.length === 0 ? (
                <TableEmpty message={t('reports.appointments.repeat_empty')} colSpan={5} icon={<Inbox />} />
              ) : (
                data.repeat_patients.map((row) => (
                  <TableRow key={row.patient.id}>
                    <TableCell className="whitespace-nowrap">
                      <span dir="ltr">{row.patient.patient_number}</span>
                    </TableCell>
                    <TableCell>{patientCell(row.patient)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span dir="ltr">{row.patient.phone}</span>
                    </TableCell>
                    <TableCell align="end">
                      <Badge variant="warning">{count(row.no_show_count)}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span dir="ltr">{row.last_no_show_date}</span>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Card>
      )}

      {mayMessage && messaging && (
        <SendMessageDialog
          open
          patient={{ id: messaging.patient.id, name: personName(messaging.patient, language) }}
          presetType="general"
          related={{ type: 'appointment', id: messaging.appointment.id }}
          contextLabel={t('messages.context.appointment', {
            number: messaging.appointment.appointment_number,
            date: messaging.appointment.date,
            time: fmt(messaging.appointment.start_time),
          })}
          onClose={() => setMessaging(null)}
        />
      )}
    </div>
  );
}

// ---- the tab ----------------------------------------------------------------------------------------------------

/**
 * 025 US4 (FR-019–FR-022; MVP v1.20 §15 rules 8–9; contracts/ui.md *AppointmentsTab*): the period's appointments — the
 * totals with their change (*Appointments*, the no-show and cancellation rates over settled appointments, *Rescheduled*
 * with the past appointments never closed → the list view on the period), the trend chart beside its table, *By status*,
 * *By doctor* (Owner/Admin; a name filters the page), *Reminders* (with and without; or the day reminder figures start)
 * and the no-show list with *Rebook* and *Message*, then *Repeated no-shows* (loaded when first scrolled into view).
 */
export function AppointmentsTab({ filters, scope, onGenerated, onError, onFilter, onPrintable }: ReportTabProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const formatTime = useFormatTime();
  const { can } = usePermissions();
  const main = useReport((fresh) => reportsApi.appointments({ ...paramsOf(filters), group_by: filters.group_by, fresh }), depsOf(filters));
  const data = main.data;

  // *Refresh* in the page header recomputes the answer and the no-show list once loaded.
  const refreshers = useRef(new Map<string, (fresh?: boolean) => void>());
  const register = useCallback<Register>((key, refresh) => {
    if (refresh) refreshers.current.set(key, refresh);
    else refreshers.current.delete(key);
  }, []);
  const mainRefresh = main.refresh;
  const refreshAll = useCallback(() => {
    mainRefresh(true);
    refreshers.current.forEach((refresh) => refresh(true));
  }, [mainRefresh]);

  const generatedAt = data?.generated_at ?? null;
  useEffect(() => {
    onGenerated(generatedAt, generatedAt ? refreshAll : null);
  }, [generatedAt, refreshAll, onGenerated]);
  useEffect(() => {
    if (main.error) onError(main.error);
  }, [main.error, onError]);

  // US7: *Print* gathers the answer with the no-show list (its first 100 rows; the CSV holds every row).
  const { from, to, group_by, branch_id, provider_id } = filters;
  useEffect(() => {
    if (!onPrintable) return;
    if (!data) {
      onPrintable(null);
      return;
    }
    const params = paramsOf({ from, to, group_by, branch_id, provider_id });
    onPrintable(async () => ({
      tab: 'appointments',
      data: { appointments: data, noShows: await reportsApi.noShows({ ...params, skip: 0, take: PRINT_LIST_ROWS }).catch(() => null) },
    }));
  }, [data, from, to, group_by, branch_id, provider_id, onPrintable]);

  const chart = useMemo(
    () =>
      (data?.trend ?? []).map((row) => ({
        key: row.period,
        label: bucketLabel(row, filters.group_by, language),
        values: [row.completed, row.cancelled, row.no_show],
      })),
    [data, filters.group_by, language]
  );

  if (!data) {
    return main.error ? <Alert variant="error">{t('reports.load_failed')}</Alert> : <Skeleton />;
  }

  const count = (value: number | null) => (value === null ? '—' : formatNumber(value, language, 0));
  const percent = (value: number | null) => formatPercent(value, language);
  const settledHint = t('reports.appointments.settled_hint', { count: data.settled, value: count(data.settled) });
  const notClosed = data.not_closed > 0 ? t('reports.appointments.not_closed_hint', { count: data.not_closed, value: count(data.not_closed) }) : undefined;
  const notClosedLink = data.not_closed > 0 && can('appointments', 'read') ? `/appointments?view=list&date=${filters.from}&to=${filters.to}` : undefined;
  const periodText = periodLabel(filters.from, filters.to, language);
  const csvParams = { ...paramsOf(filters), group_by: filters.group_by };
  const trendTitle = t('reports.appointments.trend');
  const statusTitle = t('reports.appointments.by_status');
  const doctorTitle = t('reports.appointments.by_doctor');
  const remindersTitle = t('reports.appointments.reminders');
  const { reminders } = data;
  const trendTotals = data.trend.reduce(
    (sum, row) => ({ total: sum.total + row.total, completed: sum.completed + row.completed, cancelled: sum.cancelled + row.cancelled, no_show: sum.no_show + row.no_show }),
    { total: 0, completed: 0, cancelled: 0, no_show: 0 }
  );

  return (
    <div className="space-y-ds-5">
      {main.error ? <Alert variant="warning">{t('reports.reload_failed', { time: formatTime(clockTime(data.generated_at)) })}</Alert> : null}

      <ReportTotals
        comparison={data.comparison}
        items={[
          { key: 'total', label: t('reports.appointments.total'), value: count(data.total), current: data.total, previous: data.previous?.total ?? null },
          {
            key: 'no_show_rate',
            label: t('reports.appointments.no_show_rate'),
            value: percent(data.no_show_rate),
            current: data.no_show_rate,
            previous: data.previous?.no_show_rate ?? null,
            points: true,
            hint: settledHint,
          },
          {
            key: 'cancellation_rate',
            label: t('reports.appointments.cancellation_rate'),
            value: percent(data.cancellation_rate),
            current: data.cancellation_rate,
            previous: data.previous?.cancellation_rate ?? null,
            points: true,
            hint: settledHint,
          },
          { key: 'rescheduled', label: t('reports.appointments.rescheduled'), value: count(data.rescheduled), hint: notClosed, to: notClosedLink },
        ]}
      />

      <Card title={trendTitle} aria-label={trendTitle} actions={<CsvButton path="appointments" params={csvParams} part="trend" table={trendTitle} />}>
        <BarChart
          data={chart}
          series={[
            { name: t('reports.appointments.completed'), token: 'chart-1' },
            { name: t('reports.appointments.cancelled'), token: 'chart-2' },
            { name: t('reports.appointments.no_shows'), token: 'chart-3' },
          ]}
          format={(value) => formatNumber(value, language, 0)}
          ariaLabel={t('reports.appointments.chart_label', { period: periodText })}
          emptyLabel={t('reports.empty')}
          className="mb-ds-4"
        />
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('reports.appointments.period')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.appointments.total')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.appointments.completed')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.appointments.cancelled')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('reports.appointments.no_shows')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.trend.map((row) => (
              <TableRow key={row.period}>
                <TableCell>{bucketLabel(row, filters.group_by, language)}</TableCell>
                <TableCell align="end">{count(row.total)}</TableCell>
                <TableCell align="end">{count(row.completed)}</TableCell>
                <TableCell align="end">{count(row.cancelled)}</TableCell>
                <TableCell align="end">{count(row.no_show)}</TableCell>
              </TableRow>
            ))}
            <TableRow className={TOTAL}>
              <TableCell>{t('reports.appointments.total_row')}</TableCell>
              <TableCell align="end">{count(trendTotals.total)}</TableCell>
              <TableCell align="end">{count(trendTotals.completed)}</TableCell>
              <TableCell align="end">{count(trendTotals.cancelled)}</TableCell>
              <TableCell align="end">{count(trendTotals.no_show)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </Card>

      <div className="grid grid-cols-1 gap-ds-5 lg:grid-cols-2">
        <Card title={statusTitle} aria-label={statusTitle} actions={<CsvButton path="appointments" params={csvParams} part="status" table={statusTitle} />}>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('reports.appointments.status')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.appointments.count')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {STATUSES.map((status) => (
                <TableRow key={status}>
                  <TableCell>{t(`appointments.statuses.${status}`)}</TableCell>
                  <TableCell align="end">{count(data.by_status[status] ?? 0)}</TableCell>
                </TableRow>
              ))}
              <TableRow className={TOTAL}>
                <TableCell>{t('reports.appointments.total_row')}</TableCell>
                <TableCell align="end">{count(data.total)}</TableCell>
              </TableRow>
              <TableRow className={RECONCILING}>
                <TableCell title={t('reports.appointments.moves_hint')}>{t('reports.appointments.rescheduled')}</TableCell>
                <TableCell align="end">{count(data.rescheduled)}</TableCell>
              </TableRow>
              <TableRow className={RECONCILING}>
                <TableCell>{t('reports.appointments.settled')}</TableCell>
                <TableCell align="end">{count(data.settled)}</TableCell>
              </TableRow>
              <TableRow openOnClick className={RECONCILING}>
                <TableCell>
                  {notClosedLink ? (
                    <Link data-row-details className="text-primary underline-offset-2 hover:underline" to={notClosedLink}>
                      {t('reports.appointments.not_closed')}
                    </Link>
                  ) : (
                    t('reports.appointments.not_closed')
                  )}
                </TableCell>
                <TableCell align="end">{count(data.not_closed)}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </Card>

        <Card title={remindersTitle} aria-label={remindersTitle}>
          {reminders.available ? (
            <>
              <p className="mb-ds-3 text-sm text-text-secondary">{t('reports.appointments.reminders_hint')}</p>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell className="relative">
                      <span className="sr-only">{remindersTitle}</span>
                    </TableHeaderCell>
                    <TableHeaderCell align="end">{t('reports.appointments.reminders_settled')}</TableHeaderCell>
                    <TableHeaderCell align="end">{t('reports.appointments.no_show_rate')}</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  <TableRow>
                    <TableCell>{t('reports.appointments.with_reminder')}</TableCell>
                    <TableCell align="end">{count(reminders.reminded)}</TableCell>
                    <TableCell align="end">{percent(reminders.reminded_no_show_rate)}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>{t('reports.appointments.without_reminder')}</TableCell>
                    <TableCell align="end">{count(reminders.not_reminded)}</TableCell>
                    <TableCell align="end">{percent(reminders.not_reminded_no_show_rate)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </>
          ) : (
            <p className="text-sm text-text-secondary">{t('reports.appointments.reminders_unavailable', { date: periodLabel(reminders.since, reminders.since, language) })}</p>
          )}
        </Card>
      </div>

      {scope === 'all' && (
        <Card title={doctorTitle} aria-label={doctorTitle} actions={<CsvButton path="appointments" params={csvParams} part="providers" table={doctorTitle} />}>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('reports.appointments.provider')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.appointments.total')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.appointments.completed')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.appointments.cancelled')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.appointments.no_shows')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.appointments.rescheduled')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.appointments.no_show_rate')}</TableHeaderCell>
                <TableHeaderCell align="end">{t('reports.appointments.cancellation_rate')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.by_provider.length === 0 ? (
                <TableEmpty message={t('reports.empty')} colSpan={8} icon={<Inbox />} />
              ) : (
                data.by_provider.map((row) => {
                  const name = personName(row.provider, language);
                  return (
                    <TableRow key={row.provider.id}>
                      <TableCell>
                        {filters.provider_id === row.provider.id ? (
                          <span>{name}</span>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-primary"
                            title={t('reports.appointments.filter_provider', { name })}
                            onClick={() => onFilter({ provider_id: row.provider.id })}
                          >
                            {name}
                          </Button>
                        )}
                        {!row.provider.is_active && <span className="ms-ds-2 text-xs text-text-faint">{t('reports.appointments.inactive')}</span>}
                      </TableCell>
                      <TableCell align="end">{count(row.total)}</TableCell>
                      <TableCell align="end">{count(row.completed)}</TableCell>
                      <TableCell align="end">{count(row.cancelled)}</TableCell>
                      <TableCell align="end">{count(row.no_show)}</TableCell>
                      <TableCell align="end">{count(row.rescheduled)}</TableCell>
                      <TableCell align="end">{percent(row.no_show_rate)}</TableCell>
                      <TableCell align="end">{percent(row.cancellation_rate)}</TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </Card>
      )}

      <NoShowsSection filters={filters} register={register} />
    </div>
  );
}

export default AppointmentsTab;
