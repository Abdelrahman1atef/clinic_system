import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import * as appointmentsApi from '../../api/appointments';
import * as patientsApi from '../../api/patients';
import * as providersApi from '../../api/providers';
import type { Room } from '../../api/branches';
import { ApiError, isApiError } from '../../api/client';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Badge, Button, Checkbox, Input, Modal, Select, Textarea, cn } from '../ui';

export interface BookAppointmentDialogProps {
  open: boolean;
  onClose: () => void;
  onBooked: (appointment: appointmentsApi.Appointment) => void;
  providers: providersApi.Provider[];
  rooms: Room[];
  /** Pre-selected values (e.g. from a clicked empty grid cell). */
  initial?: { date?: string; start_time?: string; provider_id?: string; patient?: patientsApi.Patient };
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Spec §8 booking: pick a patient (search), a provider and a date → the free slots for that day are
 * fetched and offered as chips; room/type/priority/complaint are optional.
 */
export function BookAppointmentDialog({ open, onClose, onBooked, providers, rooms, initial }: BookAppointmentDialogProps) {
  const { t, i18n } = useTranslation();
  const { roles } = usePermissions();
  const form = useFieldErrors();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<patientsApi.Patient[]>([]);
  const [patient, setPatient] = useState<patientsApi.Patient | null>(initial?.patient ?? null);
  const [providerId, setProviderId] = useState(initial?.provider_id ?? providers[0]?.id ?? '');
  const [date, setDate] = useState(initial?.date ?? today());
  const [slots, setSlots] = useState<appointmentsApi.SlotsData | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [startTime, setStartTime] = useState(initial?.start_time ?? '');
  const [roomId, setRoomId] = useState('');
  const [type, setType] = useState<appointmentsApi.AppointmentType>('new');
  const [priority, setPriority] = useState<appointmentsApi.AppointmentPriority>('normal');
  const [source, setSource] = useState<appointmentsApi.AppointmentSource>('walk_in');
  const [complaint, setComplaint] = useState('');
  const [override, setOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const canOverride = roles.includes('owner') || roles.includes('admin');

  useEffect(() => {
    if (!open) return;
    form.reset();
    setPatient(initial?.patient ?? null);
    setQuery('');
    setResults([]);
    setProviderId(initial?.provider_id ?? providers[0]?.id ?? '');
    setDate(initial?.date ?? today());
    setStartTime(initial?.start_time ?? '');
    setRoomId('');
    setOverride(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || !providerId || !date) {
      setSlots(null);
      return;
    }
    let cancelled = false;
    setSlotsLoading(true);
    appointmentsApi
      .slots({ provider_id: providerId, date })
      .then((data) => {
        if (!cancelled) setSlots(data);
      })
      .catch(() => {
        if (!cancelled) setSlots(null);
      })
      .finally(() => {
        if (!cancelled) setSlotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, providerId, date]);

  const search = async (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    try {
      setResults(await patientsApi.search(query.trim()));
    } catch (err) {
      form.setFromError(err);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    form.reset();
    if (!patient) {
      form.setFromError(new ApiError(400, t('appointments.select_patient')));
      return;
    }
    setSaving(true);
    try {
      const created = await appointmentsApi.book({
        patient_id: patient.id,
        provider_id: providerId,
        date,
        start_time: startTime,
        room_id: roomId || undefined,
        type,
        priority,
        source,
        chief_complaint: complaint || undefined,
        override_conflicts: override || undefined,
      });
      onBooked(created);
    } catch (err) {
      form.setFromError(err);
      if (isApiError(err) && err.status === 409) setSlots(null);
    } finally {
      setSaving(false);
    }
  };

  const patientName = (p: patientsApi.Patient) => `${p.first_name} ${p.last_name}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('appointments.book_title')}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="book-appointment-form" isLoading={saving} disabled={!patient || !startTime}>
            {t('appointments.book')}
          </Button>
        </>
      }
    >
      <form id="book-appointment-form" onSubmit={submit} className="space-y-ds-5" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}

        <section className="space-y-ds-2">
          <h3 className="text-md font-semibold text-text">{t('appointments.patient')}</h3>
          {patient ? (
            <div className="flex flex-wrap items-center gap-ds-2 rounded-sm border border-border bg-bg px-ds-3 py-ds-2">
              <span className="font-medium">{patientName(patient)}</span>
              <span className="text-sm text-text-secondary tabular-nums" dir="ltr">{patient.patient_number} · {patient.phone}</span>
              {(patient as patientsApi.Patient & { no_show_flag?: boolean }).no_show_flag && <Badge variant="danger">{t('appointments.no_show_warning')}</Badge>}
              <Button variant="ghost" size="sm" className="ms-auto" onClick={() => setPatient(null)}>{t('common.edit')}</Button>
            </div>
          ) : (
            <div className="space-y-ds-2">
              <div className="flex gap-ds-2">
                <Input name="patient_query" type="search" aria-label={t('appointments.search_patient')} placeholder={t('patients.search_placeholder')} value={query} onChange={(e) => setQuery(e.target.value)} className="flex-1" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void search(e); } }} />
                <Button variant="secondary" onClick={search} aria-label={t('common.search')}>
                  <Search className="h-4 w-4" aria-hidden="true" />
                  {t('common.search')}
                </Button>
              </div>
              {results.length > 0 && (
                <ul className="max-h-[180px] divide-y divide-border overflow-y-auto rounded-sm border border-border" role="listbox" aria-label={t('appointments.search_results')}>
                  {results.map((p) => (
                    <li key={p.id}>
                      <Button variant="ghost" className="w-full justify-between rounded-none px-ds-3 py-ds-2 font-normal" onClick={() => { setPatient(p); setResults([]); }} role="option" aria-selected={false}>
                        <span>{patientName(p)}</span>
                        <span className="text-sm text-text-secondary tabular-nums" dir="ltr">{p.phone}</span>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>

        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Select
            name="provider_id"
            label={t('appointments.provider')}
            required
            value={providerId}
            error={form.fieldErrors.provider_id}
            onChange={(e) => { setProviderId(e.target.value); setStartTime(''); }}
            options={providers.map((p) => ({ value: p.id, label: providersApi.providerName(p, i18n.language) }))}
          />
          <Input type="date" name="date" required dir="ltr" label={t('appointments.date')} value={date} min={today()} error={form.fieldErrors.date} onChange={(e) => { setDate(e.target.value); setStartTime(''); }} />
        </div>

        <section className="space-y-ds-2">
          <h3 className="text-md font-semibold text-text">{t('appointments.available_slots')}</h3>
          {form.fieldErrors.start_time && <Alert variant="error">{form.fieldErrors.start_time}</Alert>}
          {slotsLoading ? (
            <p className="text-sm text-text-secondary">{t('common.loading')}</p>
          ) : !slots ? (
            <p className="text-sm text-text-faint">{t('appointments.pick_provider_date')}</p>
          ) : slots.holiday ? (
            <Alert variant="warning">{t('appointments.holiday_notice')}</Alert>
          ) : slots.slots.length === 0 ? (
            <p className="text-sm text-text-secondary">{t('appointments.no_slots')}</p>
          ) : (
            <div className="flex flex-wrap gap-ds-2" role="radiogroup" aria-label={t('appointments.available_slots')}>
              {slots.slots.map((s) => (
                <Button
                  key={s.start_time}
                  variant={startTime === s.start_time ? 'primary' : 'secondary'}
                  size="sm"
                  role="radio"
                  aria-checked={startTime === s.start_time}
                  onClick={() => setStartTime(s.start_time)}
                  className={cn('tabular-nums')}
                >
                  <span dir="ltr">{s.start_time}</span>
                </Button>
              ))}
            </div>
          )}
          {slots && <p className="text-[12px] text-text-faint">{t('appointments.slot_duration', { minutes: slots.duration })}</p>}
        </section>

        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-3">
          <Select name="room_id" label={t('appointments.room')} value={roomId} error={form.fieldErrors.room_id} onChange={(e) => setRoomId(e.target.value)} options={[{ value: '', label: t('appointments.no_room') }, ...rooms.filter((r) => r.status === 'active').map((r) => ({ value: r.id, label: r.name }))]} />
          <Select name="type" label={t('appointments.type')} value={type} onChange={(e) => setType(e.target.value as appointmentsApi.AppointmentType)} options={appointmentsApi.APPOINTMENT_TYPES.map((v) => ({ value: v, label: t(`appointments.types.${v}`) }))} />
          <Select name="priority" label={t('appointments.priority')} value={priority} onChange={(e) => setPriority(e.target.value as appointmentsApi.AppointmentPriority)} options={appointmentsApi.APPOINTMENT_PRIORITIES.map((v) => ({ value: v, label: t(`appointments.priorities.${v}`) }))} />
          <Select name="source" label={t('appointments.source')} value={source} onChange={(e) => setSource(e.target.value as appointmentsApi.AppointmentSource)} options={appointmentsApi.APPOINTMENT_SOURCES.map((v) => ({ value: v, label: t(`appointments.sources.${v}`) }))} />
          <Textarea name="chief_complaint" label={t('appointments.chief_complaint')} value={complaint} onChange={(e) => setComplaint(e.target.value)} className="md:col-span-2" rows={2} />
        </div>

        {canOverride && <Checkbox label={t('appointments.override_conflicts')} hint={t('appointments.override_hint')} checked={override} onChange={(e) => setOverride(e.target.checked)} />}
      </form>
    </Modal>
  );
}

export default BookAppointmentDialog;
