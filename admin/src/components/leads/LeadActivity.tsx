import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Select, Textarea } from '@clinic/ui';
import * as leadsApi from '../../api/leads';
import type { LeadEvent } from '../../api/leads';
import { isApiError } from '../../api/client';
import { dateLocale } from '@clinic/ui/date-locale';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The line a timeline event reads as: its kind with the few non-personal details it carries (the text of a note / call is shown apart). */
const describe = (event: LeadEvent, t: Translate): string => {
  const p = event.payload;
  switch (event.kind) {
    case 'status':
      return t('leads.events.status', { from: t(`leads.statuses.${String(p.from)}`), to: t(`leads.statuses.${String(p.to)}`) });
    case 'consent':
      return t('leads.events.consent', { kind: t(`leads.consents.${String(p.withdrawn)}`) });
    case 'request':
      if (p.notified_specialty) return t('leads.events.notified');
      if (p.repeat) return t('leads.events.request_repeat');
      return p.resubmitted ? t('leads.events.resubmitted') : t('leads.events.request');
    default:
      return t(`leads.events.${event.kind}`);
  }
};

/** The timeline (newest first) and, for a lead that can still be edited, the form to add a note or a call. */
export default function LeadActivity({ leadId, events, editable, onChanged }: { leadId: string; events: LeadEvent[]; editable: boolean; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const [kind, setKind] = useState<'note' | 'call'>('note');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return setError(t('leads.activity.text_required'));
    setBusy(true);
    setError(null);
    try {
      await leadsApi.addEvent(leadId, kind, text.trim());
      setText('');
      onChanged();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected', { reference: '' }));
    } finally {
      setBusy(false);
    }
  };

  const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <Card title={t('leads.activity.title')}>
      {editable && (
        <form onSubmit={submit} className="mb-ds-4 space-y-ds-3" noValidate>
          {error && <Alert variant="error">{error}</Alert>}
          <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-[12rem_1fr]">
            <Select
              name="kind"
              label={t('leads.activity.kind')}
              value={kind}
              options={[{ value: 'note', label: t('leads.events.note') }, { value: 'call', label: t('leads.events.call') }]}
              onChange={(e) => setKind(e.target.value as 'note' | 'call')}
            />
            <Textarea name="text" rows={2} maxLength={2000} label={t('leads.activity.text')} value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <Button type="submit" size="sm" isLoading={busy}>
            {t('leads.activity.add')}
          </Button>
        </form>
      )}
      <ol className="space-y-ds-3" data-testid="lead-timeline">
        {[...events].reverse().map((event) => (
          <li key={event.id} className="border-s-2 border-border ps-ds-3">
            <div className="text-sm text-text-secondary">
              {when(event.created_at)}
              {event.admin_name ? ` · ${event.admin_name}` : ''}
            </div>
            <div className="text-md">{describe(event, t)}</div>
            {(event.kind === 'note' || event.kind === 'call') && typeof event.payload.text === 'string' && <p className="whitespace-pre-wrap text-md text-text-secondary">{event.payload.text}</p>}
            {event.kind === 'status' && typeof event.payload.reason === 'string' && <p className="text-md text-text-secondary">{event.payload.reason}</p>}
          </li>
        ))}
      </ol>
    </Card>
  );
}
