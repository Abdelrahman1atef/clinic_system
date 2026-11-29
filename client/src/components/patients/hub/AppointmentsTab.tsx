import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar } from 'lucide-react';
import * as appointmentsApi from '../../../api/appointments';
import { providerName } from '../../../api/providers';
import { isApiError } from '../../../api/client';
import { addDays, localToday, dateLocale } from '../../../utils/date';
import { useFormatTime } from '../../../utils/time';
import { AppointmentDialog } from '../../appointments/AppointmentDialog';
import {
  Alert, Badge, Button, Pagination, SegmentedControl, Skeleton, Table, TableBody, TableCard, TableCell, TableEmpty, TableHead, TableHeaderCell, TableRow, type BadgeVariant,
} from '../../ui';

type Segment = 'upcoming' | 'past';

const TAKE = 20;

const STATUS_VARIANT: Record<appointmentsApi.AppointmentStatus, BadgeVariant> = {
  // 039 (MVP v1.35 §8 rule 22): Awaiting payment — money due at the desk.
  scheduled: 'neutral', confirmed: 'info', awaiting_payment: 'danger', checked_in: 'warning', in_progress: 'info', completed: 'success', cancelled: 'danger', no_show: 'danger',
};

export interface AppointmentsTabProps {
  patientId: string;
  /** An appointment changed in the dialog — the hub reloads its header and Overview. */
  onChanged?: () => void;
}

/**
 * 021 contracts/ui.md §2 (FR-007): the patient's appointments — upcoming (today on, earliest first) or past
 * (newest first) — with status, provider, service and room. A row opens the appointment dialog, which offers the
 * user's actions. The list applies the caller's own scope, as the Appointments page does.
 */
export function AppointmentsTab({ patientId, onChanged }: AppointmentsTabProps) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const [segment, setSegment] = useState<Segment>('upcoming');
  const [items, setItems] = useState<appointmentsApi.Appointment[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<appointmentsApi.Appointment | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const today = localToday();
    try {
      const range = segment === 'upcoming' ? { from: today, order: 'asc' as const } : { to: addDays(today, -1), order: 'desc' as const };
      const res = await appointmentsApi.list({ patient_id: patientId, ...range, skip: (page - 1) * TAKE, take: TAKE });
      setItems(res.items);
      setTotal(res.total);
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [patientId, segment, page, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const dateFmt = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(dateLocale(i18n.language));
  const pageCount = Math.max(1, Math.ceil(total / TAKE));

  return (
    <div className="space-y-ds-4">
      {error && (
        <Alert variant="error" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}
      <SegmentedControl<Segment>
        name="hub_appointments_segment"
        aria-label={t('hub.appointments.segment')}
        value={segment}
        onChange={(value) => {
          if (!value) return;
          setPage(1);
          setSegment(value);
        }}
        options={[
          { value: 'upcoming', label: t('hub.appointments.upcoming') },
          { value: 'past', label: t('hub.appointments.past') },
        ]}
      />

      <TableCard title={t('hub.tabs.appointments')}>
        <Table rowOffset={(page - 1) * TAKE}>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('hub.appointments.number')}</TableHeaderCell>
              <TableHeaderCell>{t('hub.appointments.date')}</TableHeaderCell>
              <TableHeaderCell>{t('hub.appointments.status')}</TableHeaderCell>
              <TableHeaderCell>{t('hub.appointments.provider')}</TableHeaderCell>
              <TableHeaderCell>{t('hub.appointments.service')}</TableHeaderCell>
              <TableHeaderCell>{t('hub.appointments.room')}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={6}>
                  <span className="sr-only">{t('common.loading')}</span>
                  <div className="flex flex-col gap-ds-2 py-ds-2" aria-hidden="true">
                    <Skeleton />
                    <Skeleton />
                  </div>
                </TableCell>
              </TableRow>
            ) : items.length === 0 ? (
              <TableEmpty message={t(segment === 'upcoming' ? 'hub.appointments.empty_upcoming' : 'hub.appointments.empty_past')} colSpan={6} icon={<Calendar />} />
            ) : (
              items.map((a) => (
                <TableRow openOnClick key={a.id}>
                  <TableCell>
                    <Button data-row-details variant="ghost" size="sm" dir="ltr" onClick={() => setOpen(a)}>{a.appointment_number}</Button>
                  </TableCell>
                  <TableCell>
                    {dateFmt(a.date)} <span dir="ltr">{fmt(a.start_time)}</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[a.status]}>{t(`appointments.statuses.${a.status}`)}</Badge>
                  </TableCell>
                  <TableCell>{providerName(a.provider, i18n.language)}</TableCell>
                  <TableCell>{a.service?.name ?? <span className="text-text-faint">—</span>}</TableCell>
                  <TableCell>{a.room?.name ?? <span className="text-text-faint">—</span>}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <Pagination page={page} pageCount={pageCount} onChange={setPage} />
      </TableCard>

      <AppointmentDialog
        appointment={open}
        from="appointments"
        onClose={() => setOpen(null)}
        onChanged={(appointment) => {
          setOpen(appointment);
          void load();
          onChanged?.();
        }}
      />
    </div>
  );
}

export default AppointmentsTab;
