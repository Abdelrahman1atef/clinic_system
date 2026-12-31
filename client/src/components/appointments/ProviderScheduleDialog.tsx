import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { joinName } from '../../utils/names';
import { useFormatTime } from '../../utils/time';
import { Copy, Plus, X } from 'lucide-react';
import * as providersApi from '../../api/providers';
import * as branchesApi from '../../api/branches';
import { useAuth } from '../../context/AuthContext';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { Alert, Button, Checkbox, Input, Modal, TimeField } from '../ui';

export interface ProviderScheduleDialogProps {
  /** 064: the address is optional on a member now — the dialog only ever uses it as a fallback name. */
  provider: { id: string; email?: string | null; first_name: string; last_name: string } | null;
  onClose: () => void;
  onSaved?: () => void;
}

const DAYS = [0, 1, 2, 3, 4, 5, 6];
type Entry = Omit<providersApi.ScheduleEntry, 'id'>;
const FALLBACK_RANGE = { start_time: '09:00', end_time: '13:00' };

/** 014 R15 (S007-9): a new range starts from the branch's hours that day (up to its break). */
const branchRangeFor = (hours: branchesApi.WorkingHours[] | null, day: number) => {
  const open = (hours ?? []).filter((h) => h.day_of_week === day && h.is_open).sort((a, b) => a.start_time.localeCompare(b.start_time));
  if (!open[0]) return FALLBACK_RANGE;
  return { start_time: open[0].start_time, end_time: open[0].break_start ?? open[0].end_time };
};

/** Spec §6 ProviderSchedule editor: weekly ranges with a slot duration, validated server-side against branch hours. */
export function ProviderScheduleDialog({ provider, onClose, onSaved }: ProviderScheduleDialogProps) {
  const { t } = useTranslation();
  const fmt = useFormatTime();
  const { user } = useAuth();
  const form = useFieldErrors();
  const [entries, setEntries] = useState<Entry[]>([]);
  // Branch hours (null when unknown: every day is offered, as before 014).
  const [hours, setHours] = useState<branchesApi.WorkingHours[] | null>(null);
  const [copyFrom, setCopyFrom] = useState<number | null>(null);
  const [copyTargets, setCopyTargets] = useState<number[]>([]);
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
    if (user?.branch_id) {
      branchesApi
        .listWorkingHours(user.branch_id)
        .then((rows) => setHours(Array.isArray(rows) ? rows : null))
        .catch(() => setHours(null));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider?.id]);

  if (!provider) return null;

  const isOpenDay = (day: number) => hours === null || hours.some((h) => h.day_of_week === day && h.is_open);
  const add = (day: number) => setEntries([...entries, { day_of_week: day, ...branchRangeFor(hours, day), slot_duration: 30 }]);

  // 014 P6 (S007-9): the same ranges on other open days in one go (nothing is saved until *Save*).
  const startCopy = (day: number) => {
    setCopyFrom(day);
    setCopyTargets(DAYS.filter((d) => d !== day && isOpenDay(d)));
  };
  const applyCopy = () => {
    if (copyFrom === null) return;
    const source = entries.filter((e) => e.day_of_week === copyFrom);
    setEntries([
      ...entries.filter((e) => !copyTargets.includes(e.day_of_week)),
      ...copyTargets.flatMap((day) => source.map((e) => ({ ...e, day_of_week: day }))),
    ]);
    setCopyFrom(null);
  };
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
      title={t('schedule.title', { name: joinName([provider.first_name, provider.last_name]) || provider.email || '—' })}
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
                    {rows.length === 0 && (
                      <span className="pt-ds-2 text-sm text-text-faint">{isOpenDay(day) ? t('schedule.unavailable') : t('schedule.branch_closed')}</span>
                    )}
                    {rows.map(({ e, index }) => (
                      <div key={index} className="flex flex-wrap items-end gap-ds-2">
                        <TimeField name={`entries[${index}].start_time`} label={t('hours.start')} value={e.start_time} error={errorFor(index, 'start_time')} onChange={(v) => patch(index, { start_time: v })} className="w-[250px]" />
                        <TimeField name={`entries[${index}].end_time`} label={t('hours.end')} value={e.end_time} error={errorFor(index, 'end_time')} onChange={(v) => patch(index, { end_time: v })} className="w-[250px]" />
                        <Input type="number" dir="ltr" min={5} max={240} step={5} name={`entries[${index}].slot_duration`} label={t('schedule.slot_minutes')} value={e.slot_duration} onChange={(ev) => patch(index, { slot_duration: Number(ev.target.value) })} className="w-[100px]" />
                        <Button variant="ghost" size="sm" iconOnly aria-label={`${t('hours.remove_range')}: ${t(`hours.days.${day}`)} ${fmt(e.start_time)}`} onClick={() => removeAt(index)}>
                          <X className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    ))}
                    {copyFrom === day && (
                      <div className="rounded-sm border border-border bg-bg p-ds-3" role="group" aria-label={t('schedule.copy_to_days')}>
                        <div className="flex flex-wrap gap-ds-3">
                          {DAYS.filter((d) => d !== day && isOpenDay(d)).map((d) => (
                            <Checkbox
                              key={d}
                              label={t(`hours.days.${d}`)}
                              checked={copyTargets.includes(d)}
                              onChange={(ev) => setCopyTargets(ev.target.checked ? [...copyTargets, d] : copyTargets.filter((x) => x !== d))}
                            />
                          ))}
                        </div>
                        <div className="mt-ds-2 flex gap-ds-2">
                          <Button size="sm" onClick={applyCopy} disabled={copyTargets.length === 0}>{t('schedule.apply_copy')}</Button>
                          <Button size="sm" variant="ghost" onClick={() => setCopyFrom(null)}>{t('common.cancel')}</Button>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-ds-2">
                    {isOpenDay(day) && (
                      <Button variant="secondary" size="sm" onClick={() => add(day)} aria-label={`${t('hours.add_range')}: ${t(`hours.days.${day}`)}`}>
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        {t('hours.add_range')}
                      </Button>
                    )}
                    {rows.length > 0 && copyFrom !== day && (
                      <Button variant="ghost" size="sm" onClick={() => startCopy(day)} aria-label={`${t('schedule.copy_to_days')}: ${t(`hours.days.${day}`)}`}>
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        {t('schedule.copy_to_days')}
                      </Button>
                    )}
                  </div>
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
