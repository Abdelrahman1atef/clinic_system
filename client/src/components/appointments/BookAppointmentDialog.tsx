import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatTime } from '../../utils/time';
import { CalendarSearch } from 'lucide-react';
import * as appointmentsApi from '../../api/appointments';
import * as patientsApi from '../../api/patients';
import * as providersApi from '../../api/providers';
import * as servicesApi from '../../api/services';
import type { Room } from '../../api/branches';
import { ApiError, isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { formatMoney } from '../../utils/money';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Button, Checkbox, Input, Modal, Select, cn } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import PatientPicker from '../patients/PatientPicker';
import QuickPatientDialog from '../patients/QuickPatientDialog';
import type { WaitlistPrefill } from './WaitlistEntryDialog';
import { NoProvidersNotice } from './NoProvidersNotice';
import { localToday } from '../../utils/date';
import { getPreference, setPreference } from '../../preferences/store';
import { bookingHint, bookingTypeOf, isRuleType } from '../encounters/visitCategory';
import { FollowUpBasisNote } from './FollowUpBasisNote';
import * as treatmentPlansApi from '../../api/treatment-plans';

export interface BookAppointmentDialogProps {
  open: boolean;
  onClose: () => void;
  onBooked: (appointment: appointmentsApi.Appointment) => void;
  providers: providersApi.Provider[];
  rooms: Room[];
  /**
   * Pre-selected values (e.g. from a clicked empty grid cell). A caller's source wins over the presets; a caller's New
   * or Follow-up type is a starting value the visit-category rule replaces (FR-126).
   */
  initial?: BookingInitial;
  /** 014 P4 (S007-7): offered when the caller may add to the waitlist — hands over what is already chosen. */
  onAddToWaitlist?: (prefill: WaitlistPrefill) => void;
  /** 015 R10: the waitlist entry this booking fulfils — it becomes *booked* in the same transaction. */
  waitlistId?: string;
}

export interface BookingInitial {
  /** 056 (MVP v1.56): the open treatment plan this booking is a session of (from *Book session*). */
  treatment_plan?: { id: string; number: string };
  date?: string;
  start_time?: string;
  provider_id?: string;
  patient?: patientsApi.Patient;
  room_id?: string;
  type?: appointmentsApi.AppointmentType;
  source?: appointmentsApi.AppointmentSource;
  /** 021 R9: carried over by *Rebook* (and later *Book follow-up*); the dialog's Service and Duration start on them. */
  service_id?: string;
  /** Audit A2-2: the service's name, shown when it is not among the branch's bookable services (e.g. retired since). */
  service_name?: string;
  duration?: number;
  notes?: string;
  /** 021 R9 (MVP v1.16 §8 rule 17): the past no-show or cancelled appointment this booking replaces. */
  rebooked_from?: { id: string; number: string };
}

/** 021 R9: the length and service a slot search uses when the booking carries them (a rebooking, or chosen here). */
const sizeOf = (duration?: number, serviceId?: string) => ({ ...(duration ? { duration } : {}), ...(serviceId ? { service_id: serviceId } : {}) });

/** Audit A2-2: the lengths the Duration select offers (minutes; the API accepts 5–480), plus the current one. */
const DURATION_CHOICES: readonly number[] = [15, 30, 45, 60, 90, 120];
const durationChoices = (current?: number) =>
  current && !DURATION_CHOICES.includes(current) ? [...DURATION_CHOICES, current].sort((a, b) => a - b) : [...DURATION_CHOICES];

/** Audit A2-2: a service an appointment can be booked for — active, with a length, and not a medication line. */
const isBookableService = (s: servicesApi.Service) => s.status === 'active' && s.duration > 0 && s.line_kind !== 'medication';

/**
 * Spec §8 booking: pick a patient (search), a provider and a date → the free slots for that day are
 * fetched and offered as chips; room/type/priority/complaint are optional.
 */
export function BookAppointmentDialog({ open, onClose, onBooked, providers, rooms, initial, onAddToWaitlist, waitlistId }: BookAppointmentDialogProps) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const { isApprover, can } = usePermissions();
  const form = useFieldErrors();
  const [patient, setPatient] = useState<patientsApi.Patient | null>(initial?.patient ?? null);
  const { user } = useAuth();
  const [owes, setOwes] = useState<patientsApi.Balance | null>(null);
  const [providerId, setProviderId] = useState(initial?.provider_id ?? providers[0]?.id ?? '');
  const [date, setDate] = useState(initial?.date ?? localToday());
  const [slots, setSlots] = useState<appointmentsApi.SlotsData | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [startTime, setStartTime] = useState(initial?.start_time ?? '');
  const [roomId, setRoomId] = useState(initial?.room_id ?? '');
  // 015 R10/R11: *Next available* and inline registration.
  const [finding, setFinding] = useState(false);
  const [noneFound, setNoneFound] = useState(false);
  const [registering, setRegistering] = useState<{ query: string } | null>(null);
  const [type, setType] = useState<appointmentsApi.AppointmentType>(initial?.type ?? 'new');
  const [typeTouched, setTypeTouched] = useState(false);
  // 021 US20: what the visit-category rule says for the chosen patient, provider and date (null = not known).
  const [category, setCategory] = useState<appointmentsApi.VisitCategoryInfo | null>(null);
  // 056 (MVP v1.56 §8): the patient's open treatment plans - a booking may be a session of one (nothing is asked when there is none).
  const [planId, setPlanId] = useState(initial?.treatment_plan?.id ?? '');
  const [openPlans, setOpenPlans] = useState<{ id: string; plan_number: string; title: string }[]>([]);
  useEffect(() => {
    if (!open || !patient) {
      setOpenPlans([]);
      return;
    }
    let cancelled = false;
    treatmentPlansApi
      .listForPatient(patient.id)
      .then((r) => {
        if (cancelled) return;
        const plans = (r.items as treatmentPlansApi.PlanSummary[]).filter((p) => p.status === 'accepted' || p.status === 'in_progress');
        setOpenPlans(plans.map((p) => ({ id: p.id, plan_number: p.plan_number, title: p.title })));
        setPlanId((current) => (plans.some((p) => p.id === current) ? current : ''));
      })
      .catch(() => {
        if (!cancelled) setOpenPlans([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, patient]);
  const [priority, setPriority] = useState<appointmentsApi.AppointmentPriority>('normal');
  const [source, setSource] = useState<appointmentsApi.AppointmentSource>(initial?.source ?? getPreference('last_booking_source'));
  const [complaint, setComplaint] = useState('');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [override, setOverride] = useState(false);
  const [saving, setSaving] = useState(false);
  const canOverride = isApprover;
  // Audit A2-2 (MVP §8 rule 2): the service and the length size the slots, *Next available* and the booking. A rebooking
  // starts on the service and length of the appointment it replaces (021 R9); a service chosen here sets the length;
  // without either the server uses the provider's slot length. `duration` is the explicit length (initial or chosen).
  const canReadServices = can('services', 'read');
  const [services, setServices] = useState<servicesApi.Service[]>([]);
  const [serviceId, setServiceId] = useState(initial?.service_id ?? '');
  const [duration, setDuration] = useState<number | undefined>(initial?.duration);
  // A time already picked (a clicked grid cell, a rebooking) is kept when it is still offered at the new length.
  const recheckTime = useRef(false);
  const rebooking = initial?.rebooked_from;
  const service = services.find((s) => s.id === serviceId);
  const shownDuration = duration ?? service?.duration;

  useEffect(() => {
    if (!open) return;
    form.reset();
    setPatient(initial?.patient ?? null);
    setPlanId(initial?.treatment_plan?.id ?? '');
    setProviderId(initial?.provider_id ?? providers[0]?.id ?? '');
    setDate(initial?.date ?? localToday());
    setStartTime(initial?.start_time ?? '');
    setRoomId(initial?.room_id ?? '');
    setServiceId(initial?.service_id ?? '');
    setDuration(initial?.duration);
    recheckTime.current = false;
    setNoneFound(false);
    setOverride(false);
    // 014 R9: every opening starts from the presets (type/source/priority used to leak between bookings).
    setType(initial?.type ?? 'new');
    setTypeTouched(false);
    setCategory(null);
    setPriority('normal');
    setSource(initial?.source ?? getPreference('last_booking_source'));
    setComplaint('');
    setNotes(initial?.notes ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Audit A2-2: the branch's bookable services, read when the user may (the select is hidden otherwise).
  useEffect(() => {
    if (!open || !canReadServices) {
      setServices([]);
      return;
    }
    let cancelled = false;
    servicesApi
      .list()
      .then((r) => !cancelled && setServices(r.items.filter(isBookableService)))
      .catch(() => !cancelled && setServices([]));
    return () => {
      cancelled = true;
    };
  }, [open, canReadServices]);

  // 022 US5 (research R11): what the picked patient owes — a warning only, booking is never blocked. Read when the user may.
  useEffect(() => {
    setOwes(null);
    if (!open || !patient || !can('invoices', 'read')) return;
    let cancelled = false;
    patientsApi
      .balance(patient.id)
      .then((b) => !cancelled && setOwes(Number(b.outstanding) > 0 ? b : null))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, patient?.id]);

  // 021 US20 (FR-126; MVP v1.16 §8 rule 20): the visit category of §9 rule 23 for the chosen patient, provider and
  // date — it replaces the 014 "returning patient" guess. A rule that cannot be read (e.g. a doctor booking for a
  // colleague: own scope) leaves the type alone and shows no hint.
  useEffect(() => {
    if (!open || !patient || !providerId || !date) {
      setCategory(null);
      return;
    }
    let cancelled = false;
    appointmentsApi
      .visitCategory({ patient_id: patient.id, provider_id: providerId, date })
      .then((info) => {
        if (!cancelled) setCategory(info);
      })
      .catch(() => {
        if (!cancelled) setCategory(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, patient, providerId, date]);

  // The rule pre-fills the type unless the user chose one (FR-126). A type the caller preset (*Rebook*, *Book
  // follow-up*) is not the user's choice: the rule's answer replaces it, so the type agrees with the hint (and with the
  // pre-visit panel) — smoke walk 1 D2. A preset Emergency or Consultation stays: the rule never answers it (FR-123).
  const presetType = initial?.type;
  const presetKept = presetType !== undefined && !isRuleType(presetType);
  useEffect(() => {
    if (!open || presetKept || typeTouched) return;
    setType(category ? bookingTypeOf(category.category) : (presetType ?? 'new'));
  }, [open, category, presetType, presetKept, typeTouched]);

  // 013 B007-1: the dialog may open before the doctor list has loaded (booking from a profile or a visit).
  // Once doctors are known, make sure one is really selected — the requested one, else the first — so its
  // slots load; a select showing a doctor while holding '' left Book disabled with no slots.
  useEffect(() => {
    if (!open || providers.length === 0) return;
    setProviderId((current) => {
      if (current && providers.some((p) => p.id === current)) return current;
      const requested = initial?.provider_id;
      if (requested && providers.some((p) => p.id === requested)) return requested;
      // 021 §21 *Appointment cycle* case 4: a rebooking whose provider left opens without a provider.
      return rebooking && requested ? '' : providers[0].id;
    });
  }, [open, providers, initial?.provider_id, rebooking]);

  useEffect(() => {
    if (!open || !providerId || !date) {
      setSlots(null);
      return;
    }
    let cancelled = false;
    setSlotsLoading(true);
    appointmentsApi
      .slots({ provider_id: providerId, date, ...sizeOf(duration, serviceId || undefined) })
      .then((data) => {
        if (cancelled) return;
        setSlots(data);
        if (recheckTime.current) {
          recheckTime.current = false;
          setStartTime((current) => (current && !data.holiday && data.slots.some((s) => s.start_time === current) ? current : ''));
        }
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
  }, [open, providerId, date, duration, serviceId]);

  const addToWaitlist = onAddToWaitlist && (() => onAddToWaitlist({ patient, provider_id: providerId || undefined, preferred_date: date || undefined }));
  const waitlistButton = addToWaitlist && (
    <Button variant="secondary" size="sm" onClick={addToWaitlist}>
      {t('appointments.add_to_waitlist')}
    </Button>
  );

  // Audit A2-2: choosing a service sets the length to the service's; clearing it drops a length that came from it.
  const chooseService = (id: string) => {
    const previous = services.find((s) => s.id === serviceId);
    const next = services.find((s) => s.id === id);
    setServiceId(id);
    if (next) setDuration(next.duration);
    else if (previous && (duration ?? previous.duration) === previous.duration) setDuration(undefined);
    recheckTime.current = true;
    setNoneFound(false);
  };
  const chooseDuration = (value: string) => {
    setDuration(value ? Number(value) : undefined);
    recheckTime.current = true;
    setNoneFound(false);
  };
  const serviceLabel = (s: servicesApi.Service) =>
    t('appointments.service_option', { name: i18n.language === 'ar' && s.name_ar ? s.name_ar : s.name, length: t('appointments.duration_minutes', { count: s.duration }) });
  // A carried-over service that is not bookable any more (or not listed yet) stays chosen, under its own name.
  const carriedName = initial?.service_id && initial.service_id === serviceId ? initial.service_name : undefined;
  const serviceOptions = [
    { value: '', label: t('appointments.no_service') },
    ...services.map((s) => ({ value: s.id, label: serviceLabel(s) })),
    ...(serviceId && !service ? [{ value: serviceId, label: carriedName ?? t('appointments.service_previous') }] : []),
  ];
  const durationOptions = [
    // Without a known service, no length means the provider's slot length (or, for an unlisted service, its own).
    ...(service ? [] : [{ value: '', label: serviceId ? t('appointments.duration_of_service') : t('appointments.duration_default') }]),
    ...durationChoices(shownDuration).map((m) => ({ value: String(m), label: t('appointments.duration_minutes', { count: m }) })),
  ];

  // 015 R6 (S007-1b): the first free slot of the chosen doctor from the chosen date on.
  const findNextAvailable = async () => {
    setFinding(true);
    setNoneFound(false);
    form.reset();
    try {
      const next = await appointmentsApi.nextAvailable({ provider_id: providerId, from: date, ...sizeOf(duration, serviceId || undefined) });
      if (!next) {
        setNoneFound(true);
        return;
      }
      setDate(next.date);
      setStartTime(next.start_time);
    } catch (err) {
      form.setFromError(err);
    } finally {
      setFinding(false);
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
        waitlist_id: waitlistId,
        // 021 R9 / audit A2-2: the service and length (carried over by a rebooking or chosen here), and the link to the
        // appointment a rebooking replaces.
        service_id: serviceId || undefined,
        duration,
        notes: notes.trim() || undefined,
        rebooked_from: rebooking?.id,
        treatment_plan_id: planId || undefined,
      });
      setPreference('last_booking_source', source);
      onBooked(created);
    } catch (err) {
      form.setFromError(err);
      if (isApiError(err) && err.status === 409) setSlots(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <Modal
      open={open}
      onClose={onClose}
      title={t('appointments.book_title')}
      size="lg"
      footer={
        <>
          {rebooking && <p className="me-auto text-sm text-text-secondary">{t('appointments.rebooking', { number: rebooking.number })}</p>}
          {addToWaitlist && patient && (
            <Button variant="ghost" className={rebooking ? undefined : 'me-auto'} onClick={addToWaitlist}>
              {t('appointments.add_to_waitlist')}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="book-appointment-form" isLoading={saving} disabled={!patient || !startTime}>
            {t('appointments.book')}
          </Button>
        </>
      }
    >
      <form id="book-appointment-form" onSubmit={submit} className="space-y-ds-5" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}

        <PatientPicker
          label={t('appointments.patient')}
          value={patient}
          onChange={setPatient}
          onError={form.setFromError}
          showNoShow
          onCreateNew={can('patients', 'create') ? (query) => setRegistering({ query }) : undefined}
        />
        {owes && (
          <Alert variant="warning">
            {t('appointments.owes_warning', { amount: formatMoney(owes.outstanding, owes.currency ?? user?.organization?.currency ?? 'SAR', i18n.language) })}
          </Alert>
        )}

        {providers.length === 0 && <NoProvidersNotice />}
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          <Select
            name="provider_id"
            label={t('appointments.provider')}
            required
            value={providerId}
            error={form.fieldErrors.provider_id}
            onChange={(e) => { setProviderId(e.target.value); setStartTime(''); }}
            options={[
              ...(providerId === '' ? [{ value: '', label: t('appointments.pick_provider') }] : []),
              ...providers.map((p) => ({ value: p.id, label: providersApi.providerName(p, i18n.language) })),
            ]}
          />
          <Input type="date" name="date" required dir="ltr" label={t('appointments.date')} value={date} min={localToday()} error={form.fieldErrors.date} onChange={(e) => { setDate(e.target.value); setStartTime(''); setNoneFound(false); }} />
        </div>
        {/* Audit A2-2 (MVP §8 rule 2): both optional — the service sets the length, the length can be changed. */}
        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
          {canReadServices && (
            <Select
              name="service_id"
              label={t('appointments.service')}
              hint={t('appointments.service_hint')}
              value={serviceId}
              error={form.fieldErrors.service_id}
              onChange={(e) => chooseService(e.target.value)}
              options={serviceOptions}
            />
          )}
          <Select
            name="duration"
            label={t('appointments.duration')}
            value={shownDuration ? String(shownDuration) : ''}
            error={form.fieldErrors.duration}
            onChange={(e) => chooseDuration(e.target.value)}
            options={durationOptions}
          />
        </div>
        <div className="space-y-ds-2">
          <Button variant="secondary" size="sm" isLoading={finding} disabled={!providerId || finding} onClick={() => void findNextAvailable()}>
            <CalendarSearch className="h-4 w-4" aria-hidden="true" />
            {t('appointments.next_available')}
          </Button>
          {noneFound && <Alert variant="info">{t('appointments.next_available_none')}</Alert>}
        </div>

        <section className="space-y-ds-2">
          <h3 className="text-md font-semibold text-text">{t('appointments.available_slots')}</h3>
          {form.fieldErrors.start_time && <Alert variant="error">{form.fieldErrors.start_time}</Alert>}
          {slotsLoading ? (
            <p className="text-sm text-text-secondary">{t('common.loading')}</p>
          ) : !slots ? (
            <p className="text-sm text-text-faint">{t('appointments.pick_provider_date')}</p>
          ) : slots.holiday ? (
            <div className="space-y-ds-2">
              <Alert variant="warning">{t('appointments.holiday_notice')}</Alert>
              {waitlistButton}
            </div>
          ) : slots.slots.length === 0 ? (
            <div className="flex flex-wrap items-center gap-ds-3">
              <p className="text-sm text-text-secondary">{t('appointments.no_slots')}</p>
              {waitlistButton}
            </div>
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
                  <span dir="ltr">{fmt(s.start_time)}</span>
                </Button>
              ))}
            </div>
          )}
          {slots && <p className="text-[12px] text-text-faint">{t('appointments.slot_duration', { minutes: slots.duration })}</p>}
        </section>

        <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-3">
          <Select name="room_id" label={t('appointments.room')} value={roomId} error={form.fieldErrors.room_id} onChange={(e) => setRoomId(e.target.value)} options={[{ value: '', label: t('appointments.no_room') }, ...rooms.filter((r) => r.status === 'active').map((r) => ({ value: r.id, label: r.name }))]} />
          <Select name="type" label={t('appointments.type')} hint={planId ? t('treatmentSessions.type_hint', { plan: openPlans.find((p) => p.id === planId)?.plan_number ?? '' }) : category ? bookingHint(category, t, i18n.language === 'ar') : undefined} value={type} onChange={(e) => { setTypeTouched(true); setType(e.target.value as appointmentsApi.AppointmentType); }} options={appointmentsApi.APPOINTMENT_TYPES.map((v) => ({ value: v, label: t(`appointments.types.${v}`) }))} />
          <FollowUpBasisNote basis={category?.follow_up_basis} />
          {openPlans.length > 0 && (
            <Select
              name="treatment_plan_id"
              label={t('treatmentSessions.session_of')}
              hint={t('treatmentSessions.session_of_hint')}
              value={planId}
              onChange={(e) => setPlanId(e.target.value)}
              options={[{ value: '', label: t('treatmentSessions.not_a_session') }, ...openPlans.map((p) => ({ value: p.id, label: `${p.plan_number} — ${p.title}` }))]}
            />
          )}
          <Select name="priority" label={t('appointments.priority')} value={priority} onChange={(e) => setPriority(e.target.value as appointmentsApi.AppointmentPriority)} options={appointmentsApi.APPOINTMENT_PRIORITIES.map((v) => ({ value: v, label: t(`appointments.priorities.${v}`) }))} />
          <Select name="source" label={t('appointments.source')} value={source} onChange={(e) => setSource(e.target.value as appointmentsApi.AppointmentSource)} options={appointmentsApi.APPOINTMENT_SOURCES.map((v) => ({ value: v, label: t(`appointments.sources.${v}`) }))} />
          <SuggestedTextarea suggestions="chief_complaint" name="chief_complaint" label={t('appointments.chief_complaint')} value={complaint} onValueChange={setComplaint} className="md:col-span-2" rows={2} />
          {/* 021 R9: notes carried over by a rebooking (or a follow-up) stay editable. */}
          {initial?.notes !== undefined && (
            <SuggestedTextarea suggestions="appointment_notes" name="notes" label={t('appointments.notes')} value={notes} onValueChange={setNotes} className="md:col-span-3" rows={2} />
          )}
        </div>

        {canOverride && <Checkbox label={t('appointments.override_conflicts')} hint={t('appointments.override_hint')} checked={override} onChange={(e) => setOverride(e.target.checked)} />}
      </form>
    </Modal>
    <QuickPatientDialog
      open={!!registering}
      onClose={() => setRegistering(null)}
      query={registering?.query}
      onCreated={(created) => {
        setPatient(created);
        setRegistering(null);
      }}
    />
    </>
  );
}

export default BookAppointmentDialog;
