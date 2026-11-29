import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TimeRange } from '../TimeRange';
import { CalendarDays } from 'lucide-react';
import * as appointmentsApi from '../../api/appointments';
import * as providersApi from '../../api/providers';
import { planSessionText } from '../treatment-plans/sessionText';
import type * as patientsApi from '../../api/patients';
import type { Room } from '../../api/branches';
import { isApiError } from '../../api/client';
import {
  Alert, Badge, Button, FilterBar, FilterBarItem, Input, Pagination, Select, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty,
  TableHead, TableHeaderCell, TableRow,
} from '../ui';
import PatientPicker from '../patients/PatientPicker';
import { STATUS_VARIANT } from './CalendarGrid';
import { addDays } from '../../utils/date';

const TAKE = 20;
const COLUMNS = 8;

export interface AppointmentListProps {
  /** First day shown (the calendar's current date); the default range is that day plus six. */
  startDate: string;
  /** 025: the last day shown when a link names one (the appointment report's *not closed* → `?view=list&date=&to=`). */
  endDate?: string;
  providers: providersApi.Provider[];
  rooms: Room[];
  /** Provider-only users see their own appointments (the server scopes them too, §20 (a)). */
  lockedProviderId?: string;
  onSelect: (appointment: appointmentsApi.Appointment) => void;
  /** Bumped by the page after an appointment changed, to reload the current page. */
  reloadKey: number;
}

/**
 * Spec §8 / 007 FR-009 list view (013 B007-3): appointments filtered by date range, doctor, room, patient and
 * status, paginated; a row opens the same appointment dialog as the calendar.
 */
export default function AppointmentList({ startDate, endDate, providers, rooms, lockedProviderId, onSelect, reloadKey }: AppointmentListProps) {
  const { t, i18n } = useTranslation();
  const [from, setFrom] = useState(startDate);
  const [to, setTo] = useState(endDate && endDate >= startDate ? endDate : addDays(startDate, 6));
  const [providerId, setProviderId] = useState('');
  const [roomId, setRoomId] = useState('');
  const [status, setStatus] = useState<appointmentsApi.AppointmentStatus | ''>('');
  const [patient, setPatient] = useState<patientsApi.Patient | null>(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<appointmentsApi.ListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const patientId = patient?.id;
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(
        await appointmentsApi.list({
          from: from || undefined,
          to: to || undefined,
          provider_id: lockedProviderId ?? (providerId || undefined),
          room_id: roomId || undefined,
          status: status || undefined,
          patient_id: patientId,
          skip: (page - 1) * TAKE,
          take: TAKE,
        })
      );
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [from, to, lockedProviderId, providerId, roomId, status, patientId, page, t]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const filter = <T,>(set: (value: T) => void) => (value: T) => {
    setPage(1);
    set(value);
  };

  const patientLabel = (a: appointmentsApi.Appointment) =>
    i18n.language === 'ar' && a.patient.first_name_ar ? `${a.patient.first_name_ar} ${a.patient.last_name_ar ?? ''}` : `${a.patient.first_name} ${a.patient.last_name}`;
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / TAKE));

  return (
    <div>
      {error && <Alert variant="error" className="mb-ds-5" onDismiss={() => setError(null)}>{error}</Alert>}
      <FilterBar>
        <FilterBarItem>
          <Input type="date" name="list_from" dir="ltr" label={t('appointments.from')} value={from} onChange={(e) => filter(setFrom)(e.target.value)} />
        </FilterBarItem>
        <FilterBarItem>
          <Input type="date" name="list_to" dir="ltr" label={t('appointments.to')} value={to} onChange={(e) => filter(setTo)(e.target.value)} />
        </FilterBarItem>
        {!lockedProviderId && (
          <FilterBarItem>
            <Select
              name="list_provider"
              label={t('appointments.provider')}
              value={providerId}
              onChange={(e) => filter(setProviderId)(e.target.value)}
              options={[{ value: '', label: t('appointments.all_providers') }, ...providers.map((p) => ({ value: p.id, label: providersApi.providerName(p, i18n.language) }))]}
            />
          </FilterBarItem>
        )}
        <FilterBarItem>
          <Select
            name="list_room"
            label={t('appointments.room')}
            value={roomId}
            onChange={(e) => filter(setRoomId)(e.target.value)}
            options={[{ value: '', label: t('appointments.all_rooms') }, ...rooms.map((r) => ({ value: r.id, label: r.name }))]}
          />
        </FilterBarItem>
        <FilterBarItem>
          <Select
            name="list_status"
            label={t('appointments.status')}
            value={status}
            onChange={(e) => filter(setStatus)(e.target.value as appointmentsApi.AppointmentStatus | '')}
            options={[{ value: '', label: t('appointments.all_statuses') }, ...appointmentsApi.APPOINTMENT_STATUSES.map((s) => ({ value: s, label: t(`appointments.statuses.${s}`) }))]}
          />
        </FilterBarItem>
        <FilterBarItem>
          <PatientPicker label={t('appointments.patient')} value={patient} onChange={filter(setPatient)} onError={(err) => setError(isApiError(err) ? err.message : t('errors.unexpected'))} />
        </FilterBarItem>
      </FilterBar>

      <TableCard title={t('appointments.views.list')}>
        <Table rowOffset={(page - 1) * TAKE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('appointments.number')}</TableHeaderCell>
              <TableHeaderCell>{t('appointments.date')}</TableHeaderCell>
              <TableHeaderCell>{t('appointments.time')}</TableHeaderCell>
              <TableHeaderCell>{t('appointments.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('appointments.provider')}</TableHeaderCell>
              <TableHeaderCell>{t('appointments.room')}</TableHeaderCell>
              <TableHeaderCell>{t('appointments.type')}</TableHeaderCell>
              <TableHeaderCell>{t('appointments.status')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && !data ? (
              <TableRow>
                <TableCell colSpan={COLUMNS}>
                  <span className="sr-only">{t('common.loading')}</span>
                  <div className="flex flex-col gap-ds-2 py-ds-2" aria-hidden="true"><Skeleton /><Skeleton /></div>
                </TableCell>
              </TableRow>
            ) : !data || data.items.length === 0 ? (
              <TableEmpty message={t('appointments.no_appointments')} colSpan={COLUMNS} icon={<CalendarDays />} />
            ) : (
              data.items.map((a) => (
                <TableRow openOnClick key={a.id} className="cursor-pointer">
                  <TableCell>
                    <Button data-row-details variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); onSelect(a); }}>
                      <span dir="ltr">{a.appointment_number}</span>
                    </Button>
                  </TableCell>
                  <TableCell><span dir="ltr">{a.date.slice(0, 10)}</span></TableCell>
                  <TableCell><TimeRange from={a.start_time} to={a.end_time} /></TableCell>
                  <TableCell>{patientLabel(a)}</TableCell>
                  <TableCell>{providersApi.providerName(a.provider, i18n.language)}</TableCell>
                  <TableCell>{a.room?.name ?? t('appointments.no_room')}</TableCell>
                  <TableCell>
                    {t(`appointments.types.${a.type}`)}
                    {/* todo-later 475: a session of an open treatment plan says which one; the server attaches it to the whole list in one read */}
                    {planSessionText(a.plan_session, t) && (
                      <Badge variant="info" className="ms-ds-2" title={a.plan_session?.plan_number} data-testid="plan-session">
                        {planSessionText(a.plan_session, t)}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell><Badge variant={STATUS_VARIANT[a.status]}>{t(`appointments.statuses.${a.status}`)}</Badge></TableCell>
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
