import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as appointmentsApi from '../../api/appointments';
import type * as invoicesApi from '../../api/invoices';
import type * as patientsApi from '../../api/patients';
import * as providersApi from '../../api/providers';
import { isApiError, isSetupRefusal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { localToday } from '../../utils/date';
import { formatMoney } from '../../utils/money';
import { FollowUpBasisNote } from './FollowUpBasisNote';
import * as treatmentPlansApi from '../../api/treatment-plans';
import { Alert, Button, Checkbox, Input, Modal, Select } from '../ui';
import PatientPicker from '../patients/PatientPicker';
import { NoProvidersNotice } from './NoProvidersNotice';
import { SecondArrivalNotice } from './SecondArrival';

export interface WalkInCheckInDialogProps {
  open: boolean;
  /** The patient; without it (037: the waiting room's *Walk-in*) the dialog starts with the patient search. */
  patientId?: string;
  /** Owner 2026-10-23: a doctor's own walk-in starts with that doctor chosen. */
  providerId?: string;
  onClose: () => void;
  /** The walk-in was booked at the clinic's current time and checked in. */
  onDone: (appointment: appointmentsApi.Appointment) => void;
  /** 037: the consultation is to be collected now — the caller opens the payment dialog on this check-in invoice. */
  onPay?: (invoice: invoicesApi.Invoice, appointment: appointmentsApi.Appointment) => void;
}

/**
 * A walk-in for staff who may book appointments but not open visits (the receptionist): the patient is booked at the clinic's
 * current time with the chosen provider (source *walk-in*) and checked in at once, so the provider starts the visit from that
 * appointment. Owner 2026-10-23 (MVP v1.37 §8 rule 23): `POST /appointments/walk-in` — never refused by the clock, the clinic's
 * hours, a holiday or the doctor's schedule; a booking already in that time is only a warning.
 * 037 (MVP v1.33 §8 rule 21, owner decision D4): it shows the consultation fee of the visit category and, for who may invoice and
 * take payments, offers *Take the consultation fee now* (ticked) — the check-in invoice is then prepared and handed to the payment.
 * 039 (MVP v1.35 §8 rule 22): while the clinic collects before the waiting room the box is ticked and locked, and a check-in that
 * waits at the desk always goes on to the payment.
 */
export function WalkInCheckInDialog({ open, patientId, providerId: presetProvider, onClose, onDone, onPay }: WalkInCheckInDialogProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can } = usePermissions();
  const [providers, setProviders] = useState<providersApi.Provider[]>([]);
  const [providersLoaded, setProvidersLoaded] = useState(false);
  const [providerId, setProviderId] = useState('');
  const [picked, setPicked] = useState<patientsApi.Patient | null>(null);
  const [complaint, setComplaint] = useState('');
  // The fee answered for one patient and doctor (`key`); another pair shows none until its own answer arrives. 039: with whether the
  // clinic collects it before the waiting room.
  const [feeOf, setFeeOf] = useState<{
    key: string;
    fee: string | null;
    required: boolean;
    category?: appointmentsApi.VisitCategory;
    basis?: appointmentsApi.FollowUpBasis | null;
  }>({ key: '', fee: null, required: false });
  const [collect, setCollect] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 067 (MVP v1.66 §8 rule 33): the patient's open arrivals today when this check-in would be a second one.
  const [arrivals, setArrivals] = useState<appointmentsApi.OpenArrival[] | null>(null);

  const patient = patientId ?? picked?.id ?? null;
  const feeKey = open && patient && providerId ? `${patient}:${providerId}` : '';
  const fee = feeKey && feeOf.key === feeKey ? feeOf.fee : null;
  const mayCollect = !!onPay && can('invoices', 'create') && can('payments', 'create');
  const freeFollowUp = fee !== null && Number(fee) === 0 && feeOf.category === 'follow_up';
  const offerCollect = mayCollect && fee !== null && (Number(fee) > 0 || freeFollowUp);
  // 039 (MVP v1.35 §8 rule 22): payment before the waiting room — the fee is then not optional (the check-in waits at the desk).
  const collectRequired = offerCollect && !freeFollowUp && feeOf.required;
  // #533 (owner 2026-12-23): a free follow-up records no payment, so its box is not a choice about money. The invoice has to
  // exist whether or not anything is taken today, and the invoice service refuses an appointment that is not today
  // (`invoice.appointment_not_billable`), so an unticked box would mean the visit never gets an invoice at all.
  const invoiceRequired = offerCollect && freeFollowUp;
  // 049 (MVP v1.47 §8 rule 23, §5 SR5): the doctor's fee is not set while the clinic collects first — the check-in would be refused
  // (before any appointment is made), so the dialog says so, with *Set the fee* for who may, and keeps *Check in* off.
  const feeMissing = !!feeKey && feeOf.key === feeKey && feeOf.fee === null && feeOf.required;
  const chosenProvider = providers.find((p) => p.id === providerId);
  const providerLabel = chosenProvider ? providersApi.providerName(chosenProvider, i18n.language) : '';

  useEffect(() => {
    if (!open) return;
    setError(null);
    setArrivals(null);
    setComplaint('');
    setPicked(null);
    setCollect(true);
    setProvidersLoaded(false);
    providersApi
      .list(user?.branch_id)
      .then((rows) => {
        setProviders(rows);
        // Reception notes N1 (2026-10-19): with several doctors the first one was picked silently and a patient went to the
        // wrong doctor unless someone noticed — now reception chooses; a clinic with one doctor still gets them at once.
        setProviderId((current) => current || (presetProvider && rows.some((r) => r.id === presetProvider) ? presetProvider : rows.length === 1 ? rows[0].id : ''));
        setProvidersLoaded(true);
      })
      .catch((err) => {
        // Reception walk (US-REC-04): a failed load used to leave a silent empty list.
        setProviders([]);
        setError(isApiError(err) ? err.message : t('errors.unexpected'));
      });
  }, [open, t, presetProvider, user?.branch_id]);

  // 037: the fee of the visit category for this patient and doctor today (§12 rule 14) — `null` until both are known.
  useEffect(() => {
    if (!feeKey || !patient) return;
    let cancelled = false;
    appointmentsApi
      .visitCategory({ patient_id: patient, provider_id: providerId, date: localToday() })
      .then((info) => {
        if (!cancelled) {
          setFeeOf({
            key: feeKey, fee: info.consultation_fee ?? null, required: info.checkin_payment_required === true,
            category: info.category, basis: info.follow_up_basis ?? null,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setFeeOf({ key: feeKey, fee: null, required: false });
      });
    return () => {
      cancelled = true;
    };
  }, [feeKey, patient, providerId]);

  // 056 (MVP v1.56 §8): *This is a session of TP-...* - off by default, offered only when the patient has an open plan.
  const [planId, setPlanId] = useState('');
  const [openPlans, setOpenPlans] = useState<{ id: string; plan_number: string; title: string }[]>([]);
  useEffect(() => {
    setPlanId('');
    if (!open || !patient) {
      setOpenPlans([]);
      return;
    }
    let cancelled = false;
    treatmentPlansApi
      .listForPatient(patient)
      .then((r) => {
        if (cancelled) return;
        const plans = (r.items as treatmentPlansApi.PlanSummary[]).filter((p) => p.status === 'accepted' || p.status === 'in_progress');
        setOpenPlans(plans.map((p) => ({ id: p.id, plan_number: p.plan_number, title: p.title })));
      })
      .catch(() => {
        if (!cancelled) setOpenPlans([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, patient]);

  const submit = async (confirmSecondArrival = false) => {
    if (!providerId || !patient || busy) return;
    setBusy(true);
    setError(null);
    try {
      const checkedIn = await appointmentsApi.walkIn({
        patient_id: patient,
        provider_id: providerId,
        type: 'new',
        ...(confirmSecondArrival ? { confirm_second_arrival: true } : {}),
        ...(planId ? { treatment_plan_id: planId } : {}),
        ...(complaint.trim() ? { chief_complaint: complaint.trim() } : {}),
      });
      // 039 (MVP v1.35 §8 rule 22): a check-in that waits at the desk always goes on to the payment (for who may take it); without
      // the grants the patient waits there for a colleague, or to be let in.
      const atDesk = checkedIn.status === 'awaiting_payment';
      // #533: where the box is locked (a free follow-up, or a fee the clinic collects before the waiting room) the invoice is
      // made whether or not the tick is in the state; only a box that is a real choice can mean "no invoice".
      const wantsInvoice = collect || collectRequired || invoiceRequired;
      const invoice = mayCollect && (atDesk || (offerCollect && wantsInvoice)) ? (await appointmentsApi.checkInInvoice(checkedIn.id)).invoice : null;
      onDone(checkedIn);
      if (invoice) onPay?.(invoice, checkedIn);
    } catch (err) {
      // 049 (MVP v1.47 §5 SR4): a setup refusal has its own toast (with *Fix it*); the dialog shows the notice below again.
      if (isSetupRefusal(err)) setFeeOf({ key: feeKey, fee: null, required: true });
      else if (isApiError(err) && err.status === 409 && appointmentsApi.secondArrivalsOf(err.details)) setArrivals(appointmentsApi.secondArrivalsOf(err.details));
      else setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('patient_profile.walk_in_checkin.title')}
      size="sm"
      footer={
        <>
          {arrivals ? (
            <>
              <Button variant="secondary" isLoading={busy} onClick={() => void submit(true)}>{t('secondArrival.check_in_again')}</Button>
              <Button onClick={onClose}>{t('secondArrival.keep')}</Button>
            </>
          ) : (
            <>
              <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
              <Button isLoading={busy} disabled={!providerId || !patient || feeMissing} onClick={() => void submit()}>{t('patient_profile.walk_in_checkin.confirm')}</Button>
            </>
          )}
        </>
      }
    >
      <div className="space-y-ds-4">
        <p className="text-md text-text-secondary">{t('patient_profile.walk_in_checkin.hint')}</p>
        {error && <Alert variant="error">{error}</Alert>}
        {arrivals && <SecondArrivalNotice arrivals={arrivals} />}
        {!patientId && <PatientPicker value={picked} onChange={(next) => { setPicked(next); setArrivals(null); }} label={t('patient_profile.walk_in_checkin.patient')} />}
        {providersLoaded && providers.length === 0 && <NoProvidersNotice />}
        <Select
          name="walk_in_provider"
          label={t('appointments.provider')}
          value={providerId}
          onChange={(e) => { setProviderId(e.target.value); setArrivals(null); }}
          placeholder={providers.length > 1 ? t('patient_profile.walk_in_checkin.choose_provider') : undefined}
          options={providers.map((p) => ({ value: p.id, label: providersApi.providerName(p, i18n.language) }))}
        />
        {feeOf.key === feeKey && <FollowUpBasisNote basis={feeOf.basis} />}
        {openPlans.length > 0 && (
          <Select
            name="walk_in_plan"
            label={t('treatmentSessions.session_of')}
            hint={t('treatmentSessions.session_of_hint')}
            value={planId}
            onChange={(e) => setPlanId(e.target.value)}
            options={[{ value: '', label: t('treatmentSessions.not_a_session') }, ...openPlans.map((p) => ({ value: p.id, label: `${p.plan_number} — ${p.title}` }))]}
          />
        )}
        {feeMissing && (
          <Alert variant="warning">
            <span>{t('setup.fee_missing_walk_in', { name: providerLabel })}</span>
            {can('billing_settings', 'write') ? (
              <Link to={`/admin/billing?provider=${providerId}`} className="ms-ds-2 font-semibold underline">
                {t('setup.set_fee')}
              </Link>
            ) : (
              <span className="ms-ds-1">{t('setup.ask_manager')}</span>
            )}
          </Alert>
        )}
        {fee !== null && (
          <p className="text-md text-text" data-testid="walk-in-fee">
            {t('patient_profile.walk_in_checkin.fee', { amount: formatMoney(fee, user?.organization?.currency ?? 'SAR', i18n.language) })}
          </p>
        )}
        {mayCollect && fee !== null && !offerCollect && (
          <div>
            <Checkbox name="walk_in_collect" label={t('patient_profile.walk_in_checkin.collect')} checked={false} disabled onChange={() => undefined} />
            <p className="mt-ds-1 text-sm text-text-secondary">{t('patient_profile.walk_in_checkin.nothing_to_collect')}</p>
          </div>
        )}
        {offerCollect && (
          <div>
            <Checkbox
              name="walk_in_collect"
              label={t(freeFollowUp ? 'patient_profile.walk_in_checkin.prepare_invoice' : 'patient_profile.walk_in_checkin.collect')}
              checked={collect || collectRequired || invoiceRequired}
              disabled={collectRequired || invoiceRequired}
              onChange={(e) => setCollect(e.target.checked)}
            />
            {collectRequired && <p className="mt-ds-1 text-sm text-text-secondary">{t('patient_profile.walk_in_checkin.collect_required')}</p>}
            {invoiceRequired && (
              <p className="mt-ds-1 text-sm text-text-secondary" data-testid="walk-in-invoice-required">
                {t('patient_profile.walk_in_checkin.invoice_required')}
              </p>
            )}
          </div>
        )}
        <Input name="walk_in_complaint" label={t('encounter.chief_complaint')} value={complaint} onChange={(e) => setComplaint(e.target.value)} />
      </div>
    </Modal>
  );
}

export default WalkInCheckInDialog;
