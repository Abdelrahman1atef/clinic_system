import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarClock, CalendarDays, CalendarPlus, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import * as appointmentsApi from '../api/appointments';
import * as providersApi from '../api/providers';
import * as branchesApi from '../api/branches';
import type * as patientsApi from '../api/patients';
import { isApiError } from '../api/client';
import { Alert, Badge, Button, Card, FilterBarItem, Input, PageHeader, Select, Skeleton, useToast } from '../components/ui';
import CalendarGrid, { STATUS_VARIANT, toMinutes } from '../components/appointments/CalendarGrid';
import BookAppointmentDialog, { type BookingInitial } from '../components/appointments/BookAppointmentDialog';
import WaitlistEntryDialog, { type WaitlistPrefill } from '../components/appointments/WaitlistEntryDialog';
import { useSecondArrival } from '../components/appointments/useSecondArrival';
import RescheduleConfirmDialog from '../components/appointments/RescheduleConfirmDialog';
import type { MoveTarget } from '../components/appointments/CalendarGrid';
import AppointmentDialog from '../components/appointments/AppointmentDialog';
import AppointmentList from '../components/appointments/AppointmentList';
import { ProviderScheduleDialog } from '../components/appointments/ProviderScheduleDialog';
import { checkedInMessageKey } from '../components/appointments/checkIn';
import { addDays, localToday as today, dateLocale } from '../utils/date';
import { BulkRescheduleDialog } from '../components/appointments/BulkRescheduleDialog';

/** Router state other pages send to open a booking here (patient profile, visit *Book follow-up*, *Rebook*, Today). */
interface BookingRequest {
  bookPatient?: patientsApi.Patient;
  /** 021: open the booking without a patient (the Today board's *Book*). */
  openBooking?: boolean;
  /** 013 B007-5: the follow-up date — the calendar and the booking open on it. */
  date?: string;
  /** 021 R9: the time *Next available* found for a rebooking. */
  startTime?: string;
  providerId?: string;
  /** 014 R9: e.g. *Book follow-up* starts on Follow-up; since 021 the visit-category rule replaces a New/Follow-up preset (FR-126). */
  type?: appointmentsApi.AppointmentType;
  /** 021 R9 (MVP v1.16 §8 rule 17): what a rebooking carries over from the appointment it replaces. */
  serviceId?: string;
  serviceName?: string;
  duration?: number;
  notes?: string;
  rebookedFrom?: { id: string; number: string };
  /** 056 (MVP v1.56): *Book session* from a treatment plan. */
  treatmentPlan?: { id: string; number: string };
}

/** Spec §8 calendar views: day (by provider/room) and week (one provider), with booking and actions. */
export default function Appointments() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can, canFully, roles, isProvider } = usePermissions();
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const isProviderOnly = roles.includes('doctor') || roles.includes('assistant');
  const [view, setView] = useState<'day' | 'week' | 'list'>('day');
  // 046 (MVP v1.44 §8 rule 30): the doctor whose day is being moved or cancelled in one go.
  const [bulk, setBulk] = useState<{ id: string; label: string } | null>(null);
  // Bumped after an appointment changes so the list view reloads its current page (013 B007-3).
  const [listVersion, setListVersion] = useState(0);
  // 013 B007-4: providers edit their own weekly schedule here — Admin → Users is out of their reach.
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [date, setDate] = useState(() => (location.state as BookingRequest | null)?.date ?? today());
  const [groupBy, setGroupBy] = useState<'provider' | 'room'>('provider');
  // K4: provider-only roles are scoped from the very first request, not after the provider list loads.
  const [providerId, setProviderId] = useState(() => (isProviderOnly && user ? user.id : ''));
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [rooms, setRooms] = useState<branchesApi.Room[]>([]);
  const [hours, setHours] = useState<branchesApi.WorkingHours[]>([]);
  const [data, setData] = useState<appointmentsApi.CalendarData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [booking, setBooking] = useState<{ open: boolean; initial?: BookingInitial }>({ open: false });
  // 014 P4 (S007-7): the booking dialog hands a patient with no free slot over to the waitlist.
  const [waitlist, setWaitlist] = useState<{ open: boolean; initial?: WaitlistPrefill }>({ open: false });
  const [selected, setSelected] = useState<appointmentsApi.Appointment | null>(null);

  useEffect(() => {
    const request = location.state as BookingRequest | null;
    if (!request?.bookPatient && !request?.openBooking) return;
    if (request.date) setDate(request.date);
    setBooking({
      open: true,
      initial: {
        patient: request.bookPatient,
        date: request.date,
        start_time: request.startTime,
        type: request.type,
        provider_id: request.providerId ?? (isProviderOnly && user ? user.id : undefined),
        service_id: request.serviceId,
        service_name: request.serviceName,
        duration: request.duration,
        notes: request.notes,
        rebooked_from: request.rebookedFrom,
        treatment_plan: request.treatmentPlan,
      },
    });
    navigate(location.pathname, { replace: true, state: null });
    // Intentionally run once on mount to consume router state.
  }, [location.pathname, location.state, navigate, isProviderOnly, user]);

  // 023 US7 (contracts/ui.md *Entry points* — Notification): a notification's link `?date=…&appointment=…` opens that
  // day with the appointment's dialog; the address is cleared once read, so a reload shows the calendar.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedDate = searchParams.get('date');
  const linkedDay = linkedDate && /^\d{4}-\d{2}-\d{2}$/.test(linkedDate) ? linkedDate : null;
  const linkedAppointment = searchParams.get('appointment');
  // 025 (contracts/ui.md *AppointmentsTab*): the appointment report's *not closed* opens the list view on its period —
  // `?view=list&date=<from>&to=<to>`.
  const linkedView = searchParams.get('view');
  const linkedTo = searchParams.get('to');
  const linkedEnd = linkedTo && /^\d{4}-\d{2}-\d{2}$/.test(linkedTo) ? linkedTo : null;
  const [listEnd, setListEnd] = useState<string | undefined>(undefined);
  // The day is taken while rendering (the address is cleared right after, so this runs once per link).
  if (linkedDay && linkedDay !== date) setDate(linkedDay);
  if (linkedView === 'list' && view !== 'list') setView('list');
  if (linkedEnd && linkedEnd !== listEnd) setListEnd(linkedEnd);
  useEffect(() => {
    if (!linkedDate && !linkedAppointment && !linkedView && !linkedTo) return;
    if (linkedAppointment) {
      appointmentsApi
        .get(linkedAppointment)
        .then((a) => {
          if (!linkedDay) setDate(a.date.slice(0, 10));
          setSelected(a);
        })
        .catch((err) => setError(isApiError(err) ? err.message : t('errors.unexpected')));
    }
    setSearchParams({}, { replace: true });
  }, [linkedDate, linkedDay, linkedAppointment, linkedView, linkedTo, setSearchParams, t]);

  useEffect(() => {
    if (!user?.branch_id) return;
    Promise.all([providersApi.list(user.branch_id), branchesApi.listRooms(user.branch_id), branchesApi.listWorkingHours(user.branch_id)])
      .then(([p, r, h]) => {
        setProviders(p);
        setRooms(r);
        setHours(h);
      })
      .catch((err) => setError(isApiError(err) ? err.message : t('errors.unexpected')));
  }, [user?.branch_id, t]);

  const load = useCallback(async () => {
    if (view === 'list') return;
    setLoading(true);
    try {
      setData(await appointmentsApi.calendar({ view, date, provider_id: view === 'week' ? providerId || providers[0]?.id : providerId || undefined, group_by: groupBy }));
      setError(null);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setLoading(false);
    }
  }, [view, date, providerId, providers, groupBy, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // 015 R7: the grid spans the earliest to the latest opening of the days shown (the weekly hours until the calendar
  // arrives, 08:00-18:00 when nothing is open).
  const bounds = useMemo(() => {
    const shown = data?.availability?.flatMap((d) => d.open) ?? [];
    const starts = shown.length ? shown.map((i) => toMinutes(i.start_time)) : hours.filter((h) => h.is_open).map((h) => toMinutes(h.start_time));
    const ends = shown.length ? shown.map((i) => toMinutes(i.end_time)) : hours.filter((h) => h.is_open).map((h) => toMinutes(h.end_time));
    return starts.length ? { start: Math.min(...starts), end: Math.max(...ends) } : { start: 8 * 60, end: 18 * 60 };
  }, [data, hours]);

  const counts = useMemo(() => {
    const all = data?.groups.flatMap((g) => g.items) ?? [];
    return appointmentsApi.APPOINTMENT_STATUSES.map((s) => ({ status: s, count: all.filter((a) => a.status === s).length })).filter((c) => c.count > 0);
  }, [data]);

  const onBooked = (appointment: appointmentsApi.Appointment) => {
    setBooking({ open: false });
    toast.show({ variant: 'success', message: t('appointments.booked', { number: appointment.appointment_number }) });
    void load();
  };

  // 014 P5 (S007-4): today's arrivals are checked in from the calendar block — one click, no dialog.
  const [checkingIn, setCheckingIn] = useState<string[]>([]);
  const checkingInNow = useRef(new Set<string>()); // synchronous guard: a double click sends one request
  const canCheckIn = (a: appointmentsApi.Appointment) =>
    a.date.slice(0, 10) === today() &&
    appointmentsApi.offersCheckIn(a.status) &&
    can('appointments', 'update') &&
    (canFully('appointments', 'update') || a.provider?.id === user?.id);
  // 067 (MVP v1.66 §8 rule 33): a patient already checked in today is checked in again only once the desk confirms it.
  const second = useSecondArrival();
  const checkIn = async (a: appointmentsApi.Appointment, confirmSecondArrival = false) => {
    if (checkingInNow.current.has(a.id)) return;
    checkingInNow.current.add(a.id);
    setCheckingIn((ids) => [...ids, a.id]);
    try {
      let updated: Awaited<ReturnType<typeof appointmentsApi.checkIn>>;
      try {
        updated = await (confirmSecondArrival ? appointmentsApi.checkIn(a.id, { confirmSecondArrival }) : appointmentsApi.checkIn(a.id));
      } catch (err) {
        if (second.intercept(err, () => void checkIn(a, true), `${a.patient.first_name} ${a.patient.last_name}`)) return;
        throw err;
      }
      // 039 (MVP v1.35 §8 rule 22): the answer says whether the patient waits at the desk to pay; its block opens the payment.
      toast.show({ variant: 'success', message: t(checkedInMessageKey(updated.status), { name: `${a.patient.first_name} ${a.patient.last_name}` }) });
      setListVersion((v) => v + 1);
      await load();
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      checkingInNow.current.delete(a.id);
      setCheckingIn((ids) => ids.filter((id) => id !== a.id));
    }
  };

  // 015 US2 (S007-6): dragging a block onto an open cell asks for confirmation, then reschedules.
  const [move, setMove] = useState<{ appointment: appointmentsApi.Appointment; target: MoveTarget } | null>(null);
  const canMove = can('appointments', 'update');
  const canDrag = (a: appointmentsApi.Appointment) =>
    canMove && ['scheduled', 'confirmed'].includes(a.status) && (canFully('appointments', 'update') || a.provider_id === user?.id);
  const canDrop = (key: string) => canFully('appointments', 'update') || data?.view === 'week' || data?.group_by === 'room' || key === user?.id;
  const onMoved = (appointment: appointmentsApi.Appointment) => {
    setMove(null);
    toast.show({ variant: 'success', message: t('appointments.rescheduled', { number: appointment.appointment_number }) });
    setListVersion((v) => v + 1);
    void load();
  };

  const onChanged = (appointment: appointmentsApi.Appointment) => {
    setSelected(appointment);
    toast.show({ variant: 'success', message: t(`appointments.statuses.${appointment.status}`) });
    setListVersion((v) => v + 1);
    void load();
  };

  const title = view === 'week' ? `${data?.from ?? date} → ${data?.to ?? date}` : new Date(`${date}T00:00:00Z`).toLocaleDateString(dateLocale(i18n.language), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <div>
      {second.dialog}
      <PageHeader
        title={t('appointments.title')}
        icon={<CalendarDays />}
        subtitle={title}
        actions={
          <div className="flex flex-wrap gap-ds-2">
            {isProvider && (
              <Button variant="secondary" onClick={() => setScheduleOpen(true)}>
                <CalendarClock className="h-4 w-4" aria-hidden="true" />
                {t('appointments.my_schedule')}
              </Button>
            )}
            {can('appointments', 'create') && (
              <Button onClick={() => setBooking({ open: true, initial: { date, provider_id: providerId || undefined } })}>
                <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                {t('appointments.book')}
              </Button>
            )}
          </div>
        }
      />

      {error && (
        <Alert variant="error" className="mb-ds-5" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      <Card className="mb-ds-5">
        <div className="flex flex-wrap items-end gap-ds-3">
          {view !== 'list' && (
          <div className="flex items-end gap-ds-1">
            <Button variant="secondary" iconOnly aria-label={t('common.previous')} onClick={() => setDate(addDays(date, view === 'week' ? -7 : -1))}>
              <ChevronLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
            </Button>
            <Input type="date" name="calendar_date" dir="ltr" label={t('appointments.date')} value={date} onChange={(e) => setDate(e.target.value || today())} />
            <Button variant="secondary" iconOnly aria-label={t('common.next')} onClick={() => setDate(addDays(date, view === 'week' ? 7 : 1))}>
              <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
            </Button>
            <Button variant="ghost" onClick={() => setDate(today())}>{t('appointments.today')}</Button>
          </div>
          )}
          {/* Final walk 2026-10-23: each select in a FilterBarItem, like the patient list — bare, each took the whole row
              and pushed the calendar below the fold. */}
          <FilterBarItem>
            <Select
              name="view"
              label={t('appointments.view')}
              value={view}
              onChange={(e) => {
                // 021 (FR-017): the Today board is the Appointments page's *Today* view, on its own route.
                if (e.target.value === 'today') navigate(`/today?date=${date}`);
                else setView(e.target.value as 'day' | 'week' | 'list');
              }}
              options={[
                { value: 'day', label: t('appointments.views.day') },
                { value: 'week', label: t('appointments.views.week') },
                { value: 'list', label: t('appointments.views.list') },
                { value: 'today', label: t('appointments.views.today') },
              ]}
            />
          </FilterBarItem>
          {!isProviderOnly && view !== 'list' && (
            <FilterBarItem>
              <Select
                name="provider_filter"
                label={t('appointments.provider')}
                value={providerId}
                onChange={(e) => setProviderId(e.target.value)}
                options={[...(view === 'day' ? [{ value: '', label: t('appointments.all_providers') }] : []), ...providers.map((p) => ({ value: p.id, label: providersApi.providerName(p, i18n.language) }))]}
              />
            </FilterBarItem>
          )}
          {view === 'day' && (
            <FilterBarItem>
              <Select name="group_by" label={t('appointments.group_by')} value={groupBy} onChange={(e) => setGroupBy(e.target.value as 'provider' | 'room')} options={[{ value: 'provider', label: t('appointments.by_provider') }, { value: 'room', label: t('appointments.by_room') }]} />
            </FilterBarItem>
          )}
          <div className="ms-auto flex flex-wrap items-center gap-ds-1">
            {view !== 'list' && counts.map((c) => (
              <Badge key={c.status} variant={STATUS_VARIANT[c.status]}>
                {t(`appointments.statuses.${c.status}`)} {c.count}
              </Badge>
            ))}
          </div>
        </div>
      </Card>

      {view !== 'list' && canMove && <p className="mb-ds-3 text-sm text-text-secondary">{t('appointments.drag_hint')}</p>}

      {view === 'list' ? (
        <AppointmentList
          startDate={date}
          endDate={listEnd}
          providers={providers}
          rooms={rooms}
          lockedProviderId={isProviderOnly && user ? user.id : undefined}
          onSelect={setSelected}
          reloadKey={listVersion}
        />
      ) : (
      <Card padding="none">
        {loading && !data ? (
          <div className="space-y-ds-3 p-ds-5">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton variant="block" />
            <Skeleton variant="block" />
          </div>
        ) : data ? (
          <CalendarGrid
            data={data}
            startMinutes={bounds.start}
            endMinutes={bounds.end}
            onSelect={setSelected}
            canCheckIn={canCheckIn}
            onCheckIn={(a) => void checkIn(a)}
            checkingIn={checkingIn}
            canDrag={canDrag}
            canDrop={canDrop}
            onMove={(appointment, target) => setMove({ appointment, target })}
            columnAction={
              data.view === 'day' && data.group_by === 'provider' && canFully('appointments', 'update')
                ? (key) => {
                    const group = data.groups.find((g) => g.key === key);
                    if (!group || key === 'unassigned' || !group.items.some((a) => a.status === 'scheduled' || a.status === 'confirmed')) return null;
                    return { label: t('appointments.bulk.open'), onClick: () => setBulk({ id: key, label: i18n.language === 'ar' && group.label_ar ? group.label_ar : group.label }) };
                  }
                : undefined
            }
            onSlotClick={can('appointments', 'create') ? (day, time, key, roomId) => setBooking({ open: true, initial: { date: day, start_time: time, room_id: roomId, provider_id: data.view === 'day' && data.group_by === 'provider' && key !== 'unassigned' ? key : providerId || undefined } }) : undefined}
          />
        ) : null}
      </Card>
      )}

      {bulk && data && (
        <BulkRescheduleDialog
          open
          provider={bulk}
          date={data.from}
          appointments={data.groups.find((g) => g.key === bulk.id)?.items ?? []}
          providers={providers}
          onClose={() => setBulk(null)}
          onDone={() => void load()}
        />
      )}
      <BookAppointmentDialog
        open={booking.open}
        onClose={() => setBooking({ open: false })}
        onBooked={onBooked}
        providers={providers}
        rooms={rooms}
        initial={booking.initial}
        onAddToWaitlist={
          can('appointments', 'create')
            ? (prefill) => {
                setBooking({ open: false });
                setWaitlist({ open: true, initial: prefill });
              }
            : undefined
        }
      />
      <WaitlistEntryDialog
        open={waitlist.open}
        onClose={() => setWaitlist({ open: false })}
        onAdded={() => {
          setWaitlist({ open: false });
          toast.show({ variant: 'success', message: t('waitlist.added') });
        }}
        providers={providers}
        initial={waitlist.initial}
      />
      <RescheduleConfirmDialog
        appointment={move?.appointment ?? null}
        target={move?.target ?? null}
        providers={providers}
        rooms={rooms}
        onClose={() => setMove(null)}
        onDone={onMoved}
      />
      <AppointmentDialog appointment={selected} onClose={() => setSelected(null)} onChanged={onChanged} />
      <ProviderScheduleDialog
        provider={scheduleOpen && user ? user : null}
        onClose={() => setScheduleOpen(false)}
        onSaved={() => {
          setScheduleOpen(false);
          toast.show({ variant: 'success', message: t('schedule.saved') });
          void load();
        }}
      />
    </div>
  );
}
