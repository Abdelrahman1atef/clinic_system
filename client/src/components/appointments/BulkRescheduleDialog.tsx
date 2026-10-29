import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as appointmentsApi from '../../api/appointments';
import { providerName, type Provider } from '../../api/providers';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Badge, Button, Checkbox, Input, Modal, SegmentedControl, Select, Textarea } from '../ui';
import { TimeRange } from '../TimeRange';

type BulkAction = 'move' | 'cancel';

export interface BulkRescheduleDialogProps {
  open: boolean;
  provider: { id: string; label: string };
  /** The day (`YYYY-MM-DD`). */
  date: string;
  /** The doctor's appointments of the day (only Scheduled and Confirmed ones can be moved). */
  appointments: readonly appointmentsApi.Appointment[];
  providers: readonly Provider[];
  onClose: () => void;
  /** After an applied run (the calendar reloads). */
  onDone: () => void;
}

const SELECTABLE: readonly appointmentsApi.AppointmentStatus[] = ['scheduled', 'confirmed'];

/**
 * 046 (MVP v1.44 §8 rule 30; audit CLN-14): a doctor who cannot work — their open appointments of the day moved to another doctor
 * and / or day at the same times, or cancelled with a reason, each patient told when asked. *Check* shows first which ones fit
 * (and why the others do not); the ones that do not fit stay for the desk to move one by one.
 */
export function BulkRescheduleDialog({ open, provider, date, appointments, providers, onClose, onDone }: BulkRescheduleDialogProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const form = useFieldErrors();
  // The rows as they were when the dialog opened: the calendar reloads after a run, and the results stay on these rows.
  const [initial] = useState(appointments);
  const open_ = useMemo(() => initial.filter((a) => SELECTABLE.includes(a.status)).sort((a, b) => a.start_time.localeCompare(b.start_time)), [initial]);
  const [selected, setSelected] = useState<string[]>(() => open_.map((a) => a.id));
  const [action, setAction] = useState<BulkAction>('move');
  const [targetProvider, setTargetProvider] = useState('');
  const [targetDate, setTargetDate] = useState(date);
  const [reason, setReason] = useState('');
  const canMessage = can('messages', 'send');
  const [notify, setNotify] = useState(canMessage);
  const [message, setMessage] = useState(() => t('appointments.bulk.message_default'));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<appointmentsApi.BulkRescheduleResult | null>(null);

  if (!open) return null;

  const body = (preview: boolean): appointmentsApi.BulkRescheduleBody => ({
    provider_id: provider.id,
    date,
    appointment_ids: selected,
    action,
    ...(action === 'move'
      ? { ...(targetProvider ? { target_provider_id: targetProvider } : {}), ...(targetDate !== date ? { target_date: targetDate } : {}) }
      : { reason }),
    notify: canMessage && notify,
    ...(action === 'cancel' && canMessage && notify ? { message } : {}),
    preview,
  });

  const send = async (preview: boolean) => {
    setBusy(true);
    form.reset();
    try {
      const answer = await appointmentsApi.bulkReschedule(body(preview));
      setResult(answer);
      if (!preview) onDone();
    } catch (err) {
      form.setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string, on: boolean) => {
    setResult(null);
    setSelected((prev) => (on ? [...prev, id] : prev.filter((x) => x !== id)));
  };
  const itemOf = (id: string) => result?.items.find((i) => i.id === id);
  const applied = result !== null && !result.preview;
  const sameTarget = action === 'move' && !targetProvider && targetDate === date;
  const ready = selected.length > 0 && (action === 'move' ? !sameTarget : reason.trim().length >= 3) && !(action === 'cancel' && notify && !message.trim());
  const patientName = (a: appointmentsApi.Appointment) =>
    i18n.language === 'ar' && a.patient.first_name_ar ? `${a.patient.first_name_ar} ${a.patient.last_name_ar ?? ''}` : `${a.patient.first_name} ${a.patient.last_name}`;

  return (
    <Modal
      open
      onClose={onClose}
      title={t('appointments.bulk.title', { name: provider.label, date })}
      size="lg"
      footer={
        applied ? (
          <Button onClick={onClose}>{t('common.close')}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button variant="secondary" isLoading={busy} disabled={!ready} onClick={() => void send(true)}>
              {t('appointments.bulk.check')}
            </Button>
            <Button variant={action === 'cancel' ? 'danger' : 'primary'} isLoading={busy} disabled={!ready} onClick={() => void send(false)}>
              {t(action === 'move' ? 'appointments.bulk.apply_move' : 'appointments.bulk.apply_cancel', { count: selected.length })}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-ds-4">
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        {open_.length === 0 ? (
          <Alert variant="info">{t('appointments.bulk.none_open')}</Alert>
        ) : (
          <>
            <p className="text-sm text-text-secondary">{t('appointments.bulk.intro')}</p>
            {!applied && (
              <>
                <SegmentedControl<BulkAction>
                  name="bulk_action"
                  label={t('appointments.bulk.action')}
                  value={action}
                  onChange={(v) => {
                    if (!v) return;
                    setAction(v);
                    setResult(null);
                  }}
                  options={[
                    { value: 'move', label: t('appointments.bulk.move') },
                    { value: 'cancel', label: t('appointments.bulk.cancel') },
                  ]}
                />
                {action === 'move' ? (
                  <div className="grid gap-ds-3 sm:grid-cols-2">
                    <Select
                      name="target_provider_id"
                      label={t('appointments.bulk.move_to_doctor')}
                      value={targetProvider}
                      error={form.fieldErrors.target_provider_id}
                      onChange={(e) => {
                        setTargetProvider(e.target.value);
                        setResult(null);
                      }}
                      options={[
                        { value: '', label: t('appointments.bulk.same_doctor') },
                        ...providers.filter((p) => p.id !== provider.id).map((p) => ({ value: p.id, label: providerName(p, i18n.language) })),
                      ]}
                    />
                    <Input
                      name="target_date"
                      type="date"
                      label={t('appointments.bulk.move_to_date')}
                      value={targetDate}
                      error={form.fieldErrors.target_date}
                      onChange={(e) => {
                        setTargetDate(e.target.value);
                        setResult(null);
                      }}
                    />
                  </div>
                ) : (
                  <Input name="reason" label={t('appointments.bulk.reason')} value={reason} error={form.fieldErrors.reason} onChange={(e) => setReason(e.target.value)} />
                )}
                {canMessage && (
                  <Checkbox name="notify" label={t('appointments.bulk.notify')} checked={notify} onChange={(e) => setNotify(e.target.checked)} />
                )}
                {canMessage && notify && action === 'cancel' && (
                  <Textarea name="message" label={t('appointments.bulk.message')} hint={t('appointments.bulk.message_hint')} value={message} error={form.fieldErrors.message} rows={3} onChange={(e) => setMessage(e.target.value)} />
                )}
                {canMessage && notify && action === 'move' && <p className="text-sm text-text-secondary">{t('appointments.bulk.notify_move_hint')}</p>}
              </>
            )}

            {result && (
              <Alert variant={result.skipped > 0 ? 'warning' : 'success'}>
                {t(result.preview ? 'appointments.bulk.preview_summary' : 'appointments.bulk.summary', {
                  moved: result.moved,
                  cancelled: result.cancelled,
                  skipped: result.skipped,
                  sent: result.messages_sent,
                  not_sent: result.messages_not_sent,
                })}
              </Alert>
            )}

            <ul className="divide-y divide-border rounded-md border border-border" aria-label={t('appointments.bulk.list')}>
              {open_.map((a) => {
                const item = itemOf(a.id);
                return (
                  <li key={a.id} className="flex flex-wrap items-center gap-ds-3 px-ds-3 py-ds-2">
                    {applied ? null : (
                      <Checkbox
                        name={`pick-${a.id}`}
                        label={<span className="sr-only">{patientName(a)}</span>}
                        checked={selected.includes(a.id)}
                        onChange={(e) => toggle(a.id, e.target.checked)}
                      />
                    )}
                    <span className="tabular-nums text-sm" dir="ltr">
                      <TimeRange from={a.start_time} to={a.end_time} />
                    </span>
                    <span className="flex-1 text-sm text-text">{patientName(a)}</span>
                    {item && (
                      <Badge variant={item.result === 'skipped' ? 'warning' : item.result === 'cancelled' ? 'danger' : 'success'}>
                        {t(`appointments.bulk.result_${item.result}`)}
                      </Badge>
                    )}
                    {item?.refusal && <span className="w-full text-sm text-text-secondary">{item.refusal_message ?? item.refusal}</span>}
                    {item?.message === 'not_sent' && <span className="w-full text-sm text-text-secondary">{t('appointments.bulk.not_sent')}</span>}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}
