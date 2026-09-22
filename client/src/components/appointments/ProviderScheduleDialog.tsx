import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import * as providersApi from '../../api/providers';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Input, Modal } from '../ui';

export interface ProviderScheduleDialogProps {
  provider: { id: string; first_name: string; last_name: string } | null;
  onClose: () => void;
  onSaved?: () => void;
}

const DAYS = [0, 1, 2, 3, 4, 5, 6];
type Entry = Omit<providersApi.ScheduleEntry, 'id'>;

/** Spec §6 ProviderSchedule editor: weekly ranges with a slot duration, validated server-side against branch hours. */
export function ProviderScheduleDialog({ provider, onClose, onSaved }: ProviderScheduleDialogProps) {
  const { t } = useTranslation();
  const form = useFieldErrors();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!provider) return;
    setLoading(true);
    form.reset();
    providersApi
      .getSchedule(provider.id)
      .then((rows) => setEntries(rows.map(({ day_of_week, start_time, end_time, slot_duration }) => ({ day_of_week, start_time, end_time, slot_duration }))))
      .catch((err) => form.setFromError(err))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider?.id]);

  if (!provider) return null;

  const add = (day: number) => setEntries([...entries, { day_of_week: day, start_time: '09:00', end_time: '13:00', slot_duration: 30 }]);
  const patch = (index: number, changes: Partial<Entry>) => setEntries(entries.map((e, i) => (i === index ? { ...e, ...changes } : e)));
  const removeAt = (index: number) => setEntries(entries.filter((_, i) => i !== index));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    form.reset();
    try {
      await providersApi.setSchedule(provider.id, entries);
      onSaved?.();
      onClose();
    } catch (err) {
      form.setFromError(err);
    } finally {
      setSaving(false);
    }
  };

  const errorFor = (index: number, field: string) => form.fieldErrors[`entries[${index}].${field}`];

  return (
    <Modal
      open
      onClose={onClose}
      title={t('schedule.title', { name: `${provider.first_name} ${provider.last_name}` })}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" form="schedule-form" isLoading={saving}>{t('common.save')}</Button>
        </>
      }
    >
      <form id="schedule-form" onSubmit={submit} className="space-y-ds-3" noValidate>
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        <p className="text-sm text-text-secondary">{t('schedule.hint')}</p>
        {loading ? (
          <p className="text-sm text-text-secondary">{t('common.loading')}</p>
        ) : (
          <ul className="divide-y divide-border">
            {DAYS.map((day) => {
              const rows = entries.map((e, index) => ({ e, index })).filter(({ e }) => e.day_of_week === day);
              return (
                <li key={day} className="flex flex-wrap items-start gap-ds-3 py-ds-3">
                  <span className="w-[110px] shrink-0 pt-ds-2 font-medium text-text">{t(`hours.days.${day}`)}</span>
                  <div className="flex flex-1 flex-col gap-ds-2">
                    {rows.length === 0 && <span className="pt-ds-2 text-sm text-text-faint">{t('schedule.unavailable')}</span>}
                    {rows.map(({ e, index }) => (
                      <div key={index} className="flex flex-wrap items-end gap-ds-2">
                        <Input type="time" dir="ltr" name={`entries[${index}].start_time`} label={t('hours.start')} value={e.start_time} error={errorFor(index, 'start_time')} onChange={(ev) => patch(index, { start_time: ev.target.value })} className="w-[120px]" />
                        <Input type="time" dir="ltr" name={`entries[${index}].end_time`} label={t('hours.end')} value={e.end_time} error={errorFor(index, 'end_time')} onChange={(ev) => patch(index, { end_time: ev.target.value })} className="w-[120px]" />
                        <Input type="number" dir="ltr" min={5} max={240} step={5} name={`entries[${index}].slot_duration`} label={t('schedule.slot_minutes')} value={e.slot_duration} onChange={(ev) => patch(index, { slot_duration: Number(ev.target.value) })} className="w-[100px]" />
                        <Button variant="ghost" size="sm" iconOnly aria-label={`${t('hours.remove_range')}: ${t(`hours.days.${day}`)} ${e.start_time}`} onClick={() => removeAt(index)}>
                          <X className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    ))}
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => add(day)} aria-label={`${t('hours.add_range')}: ${t(`hours.days.${day}`)}`}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {t('hours.add_range')}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </form>
    </Modal>
  );
}

export default ProviderScheduleDialog;
