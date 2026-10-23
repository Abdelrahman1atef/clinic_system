import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatTime } from '../../utils/time';
import { ArrowRight } from 'lucide-react';
import * as appointmentsApi from '../../api/appointments';
import * as providersApi from '../../api/providers';
import type * as branchesApi from '../../api/branches';
import { isApiError } from '../../api/client';
import { Alert, Button, Modal } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';

export interface RescheduleTarget {
  date: string;
  start_time: string;
  provider_id?: string;
  room_id?: string;
}

export interface RescheduleConfirmDialogProps {
  appointment: appointmentsApi.Appointment | null;
  /** Where the block was dropped; the dialog is open while both are set. */
  target: RescheduleTarget | null;
  providers: providersApi.Provider[];
  rooms: branchesApi.Room[];
  onClose: () => void;
  onDone: (appointment: appointmentsApi.Appointment) => void;
}

/** 015 US2 (S007-6): confirms a drag-to-reschedule — old and new place side by side, optional reason. */
export function RescheduleConfirmDialog({ appointment, target, providers, rooms, onClose, onDone }: RescheduleConfirmDialogProps) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReason('');
    setError(null);
    setSaving(false);
  }, [appointment?.id, target?.date, target?.start_time, target?.provider_id, target?.room_id]);

  const open = !!appointment && !!target;
  const providerLabel = (id: string | null | undefined) => {
    const p = providers.find((x) => x.id === id);
    return p ? providersApi.providerName(p, i18n.language) : '—';
  };
  const roomLabel = (id: string | null | undefined) => rooms.find((r) => r.id === id)?.name ?? t('appointments.no_room');

  const confirm = async () => {
    if (!appointment || !target) return;
    setSaving(true);
    setError(null);
    try {
      const created = await appointmentsApi.reschedule(appointment.id, {
        date: target.date,
        start_time: target.start_time,
        ...(target.provider_id ? { provider_id: target.provider_id } : {}),
        ...(target.room_id ? { room_id: target.room_id } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      onDone(created);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setSaving(false);
    }
  };

  const before = appointment && [
    appointment.date.slice(0, 10),
    `${fmt(appointment.start_time)}–${fmt(appointment.end_time)}`,
    providerLabel(appointment.provider_id),
    roomLabel(appointment.room_id),
  ];
  const after = appointment && target && [
    target.date,
    `${fmt(target.start_time)}–${(() => {
      const end = Number(target.start_time.slice(0, 2)) * 60 + Number(target.start_time.slice(3)) + appointment.duration;
      return fmt(`${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`);
    })()}`,
    providerLabel(target.provider_id ?? appointment.provider_id),
    roomLabel(target.room_id ?? appointment.room_id),
  ];
  const rowLabels = [t('appointments.date'), t('appointments.time'), t('appointments.provider'), t('appointments.room')];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('appointments.reschedule_confirm_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>{t('common.cancel')}</Button>
          <Button onClick={() => void confirm()} isLoading={saving}>{t('appointments.actions.reschedule')}</Button>
        </>
      }
    >
      {appointment && target && before && after && (
        <div className="space-y-ds-4">
          {error && <Alert variant="error">{error}</Alert>}
          <p className="text-md font-semibold text-text">
            {i18n.language === 'ar' && appointment.patient.first_name_ar ? `${appointment.patient.first_name_ar} ${appointment.patient.last_name_ar ?? ''}` : `${appointment.patient.first_name} ${appointment.patient.last_name}`}
          </p>
          <dl className="grid grid-cols-[auto_1fr_auto_1fr] items-center gap-x-ds-3 gap-y-ds-2 text-sm">
            <dt className="sr-only">{t('appointments.move_from')}</dt>
            <dd className="col-span-2 font-semibold text-text-secondary">{t('appointments.move_from')}</dd>
            <dd className="col-span-2 font-semibold text-text-secondary">{t('appointments.move_to')}</dd>
            {rowLabels.map((label, i) => (
              <div key={label} className="contents">
                <dt className="text-text-secondary">{label}</dt>
                <dd className="tabular-nums text-text" dir="auto">{before[i]}</dd>
                <dt className="text-text-secondary"><ArrowRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" /><span className="sr-only">{label}</span></dt>
                <dd className={`tabular-nums ${before[i] === after[i] ? 'text-text' : 'font-semibold text-primary-strong'}`} dir="auto">{after[i]}</dd>
              </div>
            ))}
          </dl>
          <SuggestedTextarea suggestions="cancellation_reason" name="reschedule_reason" label={t('appointments.reason')} value={reason} onValueChange={setReason} rows={2} />
        </div>
      )}
    </Modal>
  );
}

export default RescheduleConfirmDialog;
