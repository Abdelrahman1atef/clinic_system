import { Suspense, lazy, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, ClipboardList } from 'lucide-react';
import * as appointmentsApi from '../api/appointments';
import { isApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { Alert, Button, Card, FilterBarItem, Input, PageHeader, Select, Skeleton, useToast } from '../components/ui';
import { TodayBoard } from '../components/appointments/TodayBoard';
import { useTodayBoard } from '../components/appointments/useTodayBoard';
import { addDays, localToday, dateLocale } from '../utils/date';

// 041: opened when a card is chosen — its own chunk keeps the first download within budget.
const AppointmentDialog = lazy(() => import('../components/appointments/AppointmentDialog'));

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 021 ui §4 (FR-017–FR-019, MVP v1.16 §8 rule 18): the Today board at `/today` — also the Appointments page's *Today*
 * view. The date is the user's choice (a board left open across midnight keeps its day); a doctor with own scope sees
 * their own patients, and a provider who may read the branch starts on their own and may switch to everyone.
 */
export default function Today() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const { can, canFully, isProvider } = usePermissions();
  const [searchParams] = useSearchParams();
  const [date, setDate] = useState(() => {
    const asked = searchParams.get('date');
    return asked && ISO_DATE.test(asked) ? asked : localToday();
  });
  const branchWide = canFully('appointments', 'read');
  const [providerId, setProviderId] = useState(() => (branchWide && isProvider && user ? user.id : ''));
  const board = useTodayBoard({ date, providerId: branchWide && providerId ? providerId : undefined });
  const [selected, setSelected] = useState<appointmentsApi.Appointment | null>(null);
  // 053 phase 1b (RX16): the opened card's issued prescriptions (*Prescription ready* in the dialog).
  const [selectedRx, setSelectedRx] = useState<appointmentsApi.TodayCard['prescriptions_ready']>(null);

  const providerOptions = useMemo(() => {
    const listed = board.data?.providers ?? [];
    const options = listed.map((p) => ({ value: p.id, label: i18n.language.startsWith('ar') && p.name_ar ? p.name_ar : p.name }));
    if (isProvider && user && !listed.some((p) => p.id === user.id)) options.unshift({ value: user.id, label: `${user.first_name} ${user.last_name}` });
    return [{ value: '', label: t('appointments.all_providers') }, ...options];
  }, [board.data?.providers, isProvider, user, i18n.language, t]);

  const openAppointment = async (card: appointmentsApi.TodayCard) => {
    try {
      setSelected(await appointmentsApi.get(card.appointment.id));
      setSelectedRx(card.prescriptions_ready ?? null);
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    }
  };

  const title = new Date(`${date}T00:00:00Z`).toLocaleDateString(dateLocale(i18n.language), {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });

  return (
    <div>
      <PageHeader
        title={t('today.title')}
        icon={<ClipboardList />}
        subtitle={title}
        actions={
          <div className="flex flex-wrap gap-ds-2">
            <Button variant="secondary" onClick={() => navigate('/appointments', { state: { date } })}>
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
              {t('today.calendar')}
            </Button>
            {can('appointments', 'create') && (
              <Button onClick={() => navigate('/appointments', { state: { openBooking: true, date: date < localToday() ? localToday() : date } })}>
                <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                {t('appointments.book')}
              </Button>
            )}
          </div>
        }
      />

      <Card className="mb-ds-5">
        <div className="flex flex-wrap items-end gap-ds-3">
          <div className="flex items-end gap-ds-1">
            <Button variant="secondary" iconOnly aria-label={t('common.previous')} onClick={() => setDate(addDays(date, -1))}>
              <ChevronLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
            </Button>
            <Input type="date" name="today_date" dir="ltr" label={t('appointments.date')} value={date} onChange={(e) => setDate(e.target.value || localToday())} />
            <Button variant="secondary" iconOnly aria-label={t('common.next')} onClick={() => setDate(addDays(date, 1))}>
              <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
            </Button>
            <Button variant="ghost" onClick={() => setDate(localToday())}>{t('appointments.today')}</Button>
          </div>
          {branchWide && (
            // Final walk 2026-10-23: in a FilterBarItem — bare, the select took the whole row.
            <FilterBarItem>
              <Select name="today_provider" label={t('appointments.provider')} value={providerId} onChange={(e) => setProviderId(e.target.value)} options={providerOptions} />
            </FilterBarItem>
          )}
        </div>
      </Card>

      {board.data?.holiday && (
        <Alert variant="warning" className="mb-ds-4">
          {t('today.closed', { name: board.data.holiday.name })}
        </Alert>
      )}
      {board.error && (
        <Alert variant="error" className="mb-ds-4">
          {board.error}
        </Alert>
      )}

      {board.loading && !board.data ? (
        <div className="space-y-ds-3">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton variant="block" />
          <Skeleton variant="block" />
        </div>
      ) : board.data ? (
        <TodayBoard data={board.data} onChanged={() => void board.refresh()} onOpen={(card) => void openAppointment(card)} />
      ) : null}

      {selected && (
        <Suspense fallback={null}>
          <AppointmentDialog
            appointment={selected}
            from="today"
            prescriptionsReady={selectedRx}
            onClose={() => setSelected(null)}
            onChanged={(appointment) => {
              setSelected(appointment);
              toast.show({ variant: 'success', message: t(`appointments.statuses.${appointment.status}`) });
              void board.refresh();
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
