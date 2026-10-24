import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Input, Select } from '@clinic/ui';
import * as leadsApi from '../../api/leads';
import { DEMO_CHANNELS, type DemoChannel, type DemoStatus, type LeadDemo } from '../../api/leads';
import { isApiError } from '../../api/client';
import { dateLocale } from '@clinic/ui/date-locale';

/** Mirror of the demo-request state machine (MVP §26 G10). */
const NEXT: Record<DemoStatus, DemoStatus[]> = { requested: ['scheduled', 'cancelled'], scheduled: ['done', 'no_show', 'cancelled'], done: [], no_show: [], cancelled: [] };

/** Demo requests of a lead: channel, preferred slot, status with the allowed next steps, and the form to add one. */
export default function LeadDemosCard({ leadId, demos, editable, onChanged }: { leadId: string; demos: LeadDemo[]; editable: boolean; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const [channel, setChannel] = useState<DemoChannel>('call');
  const [slot, setSlot] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The date picked for a demo that is being scheduled, per demo.
  const [pick, setPick] = useState<Record<string, string>>({});

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onChanged();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await leadsApi.addDemo(leadId, { channel, preferred_slot: slot.trim() || undefined, scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : undefined });
      setSlot('');
      setScheduledAt('');
    });
  };

  const move = (demo: LeadDemo, status: DemoStatus) => {
    if (status === 'scheduled') {
      const at = pick[demo.id];
      if (!at) return setError(t('leads.demos.pick_time'));
      return void run(() => leadsApi.updateDemo(demo.id, { status, scheduled_at: new Date(at).toISOString() }));
    }
    return void run(() => leadsApi.updateDemo(demo.id, { status }));
  };

  const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <Card title={t('leads.demos.title')}>
      {error && <Alert variant="error" className="mb-ds-3">{error}</Alert>}
      {demos.length === 0 && <p className="text-md text-text-secondary">{t('leads.demos.none')}</p>}
      <ul className="space-y-ds-3" data-testid="lead-demos">
        {demos.map((demo) => (
          <li key={demo.id} className="flex flex-wrap items-end gap-ds-3">
            <span>{t(`leads.channels.${demo.channel}`)}</span>
            <Badge variant={demo.status === 'done' ? 'success' : demo.status === 'cancelled' || demo.status === 'no_show' ? 'danger' : 'info'}>{t(`leads.demo_statuses.${demo.status}`)}</Badge>
            {demo.scheduled_at && <span className="text-sm text-text-secondary">{when(demo.scheduled_at)}</span>}
            {demo.preferred_slot && <span className="text-sm text-text-secondary">{demo.preferred_slot}</span>}
            {editable && demo.status === 'requested' && (
              <Input name={`demo_time_${demo.id}`} type="datetime-local" label={t('leads.demos.scheduled_at')} value={pick[demo.id] ?? ''} onChange={(e) => setPick({ ...pick, [demo.id]: e.target.value })} />
            )}
            {editable &&
              NEXT[demo.status].map((status) => (
                <Button key={status} size="sm" variant="secondary" disabled={busy} onClick={() => move(demo, status)}>
                  {t(`leads.demo_actions.${status}`)}
                </Button>
              ))}
          </li>
        ))}
      </ul>
      {editable && (
        <form onSubmit={add} className="mt-ds-4 space-y-ds-3" noValidate>
          <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-3">
            <Select name="demo_channel" label={t('leads.demos.channel')} value={channel} options={DEMO_CHANNELS.map((c) => ({ value: c, label: t(`leads.channels.${c}`) }))} onChange={(e) => setChannel(e.target.value as DemoChannel)} />
            <Input name="demo_slot" label={t('leads.demos.preferred_slot')} maxLength={120} value={slot} onChange={(e) => setSlot(e.target.value)} />
            <Input name="demo_scheduled" type="datetime-local" label={t('leads.demos.scheduled_at')} hint={t('leads.demos.scheduled_hint')} value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
          </div>
          <Button type="submit" size="sm" isLoading={busy}>
            {t('leads.demos.add')}
          </Button>
        </form>
      )}
    </Card>
  );
}
