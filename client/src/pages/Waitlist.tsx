import { useCallback, useEffect, useState } from 'react';
import { ListOrdered, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFormatTime } from '../utils/time';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import * as waitlistApi from '../api/waitlist';
import * as providersApi from '../api/providers';
import * as branchesApi from '../api/branches';
import * as appointmentsApi from '../api/appointments';
import type * as patientsApi from '../api/patients';
import { isApiError } from '../api/client';
import WaitlistEntryDialog from '../components/appointments/WaitlistEntryDialog';
import BookAppointmentDialog from '../components/appointments/BookAppointmentDialog';
import { localToday, dateLocale } from '../utils/date';
import {
  Alert, AvatarCell, Badge, Button, Modal, PageHeader, Select, Skeleton, Table, TableActions, TableBody, TableCard, TableCell, TableEmpty, TableHead,
  TableHeaderCell, TableRow, useToast, type BadgeVariant,
} from '../components/ui';

const STATUS_VARIANT: Record<waitlistApi.WaitlistStatus, BadgeVariant> = { waiting: 'info', contacted: 'warning', booked: 'success', expired: 'neutral' };
const NEXT: Record<waitlistApi.WaitlistStatus, waitlistApi.WaitlistStatus[]> = { waiting: ['contacted', 'booked'], contacted: ['booked', 'waiting'], booked: [], expired: ['waiting'] };

/** Spec §8 Waitlist (basic): add with preferences, work the queue, entries expire after their preferred date. */
export default function Waitlist() {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const { can } = usePermissions();
  const toast = useToast();
  const { user } = useAuth();
  const [entries, setEntries] = useState<waitlistApi.WaitlistEntry[]>([]);
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [statusFilter, setStatusFilter] = useState<waitlistApi.WaitlistStatus | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<waitlistApi.WaitlistEntry | null>(null);
  // 015 R10 (S007-8): *Book* opens the booking dialog in place with the entry's patient, doctor and preferred date.
  const [booking, setBooking] = useState<waitlistApi.WaitlistEntry | null>(null);
  const [rooms, setRooms] = useState<branchesApi.Room[]>([]);

  const load = useCallback(async () => {
    try {
      setEntries(await waitlistApi.list(statusFilter || undefined));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    providersApi.list().then(setProviders).catch(() => setProviders([]));
  }, []);

  useEffect(() => {
    if (!user?.branch_id) return;
    branchesApi.listRooms(user.branch_id).then(setRooms).catch(() => setRooms([]));
  }, [user?.branch_id]);

  const booked = (appointment: appointmentsApi.Appointment) => {
    setBooking(null);
    toast.show({ variant: 'success', message: t('waitlist.booked_toast', { number: appointment.appointment_number }) });
    void load();
  };

  const added = async () => {
    toast.show({ variant: 'success', message: t('waitlist.added') });
    setOpen(false);
    await load();
  };

  const move = async (entry: waitlistApi.WaitlistEntry, status: waitlistApi.WaitlistStatus) => {
    try {
      await waitlistApi.update(entry.id, { status });
      toast.show({ variant: 'success', message: t('waitlist.updated') });
      await load();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const remove = async () => {
    if (!confirm) return;
    try {
      await waitlistApi.remove(confirm.id);
      toast.show({ variant: 'success', message: t('waitlist.removed') });
      setConfirm(null);
      await load();
    } catch (err) {
      setConfirm(null);
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(dateLocale(i18n.language), { dateStyle: 'medium' }) : '—');
  const canWrite = can('appointments', 'update');
  const canBook = canWrite && can('appointments', 'create');
  const preferredDay = (e: waitlistApi.WaitlistEntry) => {
    const day = e.preferred_date?.slice(0, 10);
    return day && day >= localToday() ? day : undefined;
  };

  return (
    <div>
      <PageHeader
        title={t('waitlist.title')}
        icon={<ListOrdered />}
        actions={
          can('appointments', 'create') && (
            <Button onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('waitlist.add')}
            </Button>
          )
        }
      />
      {error && (
        <Alert variant="error" className="mb-ds-5" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      <TableCard
        title={t('waitlist.title')}
        actions={
          <Select name="status" aria-label={t('common.status')} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as waitlistApi.WaitlistStatus | '')} options={[{ value: '', label: t('audit.all') }, ...waitlistApi.WAITLIST_STATUSES.map((s) => ({ value: s, label: t(`waitlist.statuses.${s}`) }))]} className="min-w-[160px]" />
        }
      >
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('appointments.patient')}</TableHeaderCell>
              <TableHeaderCell>{t('appointments.provider')}</TableHeaderCell>
              <TableHeaderCell>{t('waitlist.preferred')}</TableHeaderCell>
              <TableHeaderCell>{t('waitlist.priority')}</TableHeaderCell>
              <TableHeaderCell>{t('common.status')}</TableHeaderCell>
              <TableHeaderCell align="end">{t('common.actions')}</TableHeaderCell>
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
            ) : entries.length === 0 ? (
              <TableEmpty message={t('waitlist.empty')} colSpan={6} icon={<ListOrdered />} />
            ) : (
              entries.map((e) => (
                <TableRow key={e.id}>
                  <TableCell><AvatarCell name={`${e.patient.first_name} ${e.patient.last_name}`} sub={e.patient.phone} /></TableCell>
                  <TableCell>{e.provider ? providersApi.providerName(e.provider, i18n.language) : t('waitlist.any_provider')}</TableCell>
                  <TableCell><span dir="ltr">{formatDate(e.preferred_date)}</span> · {t(`waitlist.times.${e.preferred_time}`)}</TableCell>
                  <TableCell className="tabular-nums">{e.priority}</TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[e.status]}>{t(`waitlist.statuses.${e.status}`)}</Badge>
                    {e.appointment && (
                      <p className="mt-ds-1 text-sm text-text-secondary">
                        {t('waitlist.booked_as', { number: e.appointment.appointment_number, date: formatDate(e.appointment.date), time: fmt(e.appointment.start_time) })}
                      </p>
                    )}
                  </TableCell>
                  <TableCell align="end">
                    {canWrite && (
                      <TableActions>
                        {canBook && (e.status === 'waiting' || e.status === 'contacted') && (
                          <Button variant="secondary" size="sm" aria-label={`${t('waitlist.book')}: ${e.patient.first_name} ${e.patient.last_name}`} onClick={() => setBooking(e)}>
                            {t('waitlist.book')}
                          </Button>
                        )}
                        {NEXT[e.status].map((s) => (
                          <Button key={s} variant="ghost" size="sm" onClick={() => move(e, s)}>{t(`waitlist.mark.${s}`)}</Button>
                        ))}
                        {can('appointments', 'delete') && (
                          <Button variant="ghost" size="sm" className="hover:text-danger" aria-label={`${t('common.delete')}: ${e.patient.first_name} ${e.patient.last_name}`} onClick={() => setConfirm(e)}>
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        )}
                      </TableActions>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableCard>

      <BookAppointmentDialog
        open={booking !== null}
        onClose={() => setBooking(null)}
        onBooked={booked}
        providers={providers}
        rooms={rooms}
        waitlistId={booking?.id}
        initial={
          booking
            ? {
                patient: booking.patient as unknown as patientsApi.Patient,
                provider_id: booking.provider_id ?? undefined,
                date: preferredDay(booking),
                // Audit A2-2: the entry's service sizes the booking (MVP §8 rule 2).
                service_id: booking.service_id ?? undefined,
                service_name: booking.service?.name,
              }
            : undefined
        }
      />
      <WaitlistEntryDialog open={open} onClose={() => setOpen(false)} onAdded={() => void added()} providers={providers} />

      <Modal open={confirm !== null} onClose={() => setConfirm(null)} title={t('common.confirm')} size="sm" footer={<><Button variant="secondary" onClick={() => setConfirm(null)}>{t('common.cancel')}</Button><Button variant="danger" onClick={remove}>{t('common.delete')}</Button></>}>
        <p className="text-md text-text">{t('waitlist.remove_confirm', { name: confirm ? `${confirm.patient.first_name} ${confirm.patient.last_name}` : '' })}</p>
      </Modal>
    </div>
  );
}
