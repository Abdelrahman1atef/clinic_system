import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal, Textarea, Toggle } from '../ui';
import * as careEpisodesApi from '../../api/care-episodes';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';

export function EmergencyTakeoverAction({ encounterId, status, onTakenOver, initialContext, onCancel }: {
  encounterId: string; status: string; onTakenOver: () => Promise<void> | void;
  initialContext?: careEpisodesApi.TakeoverContext; onCancel?: () => void;
}) {
  const { user } = useAuth();
  const { can, isProvider } = usePermissions();
  const mayDiscover = can('care_episodes', 'read_context') && can('care_episodes', 'takeover') &&
    can('encounters', 'read') && can('encounters', 'update');

  if (!user || !isProvider || !mayDiscover || status !== 'in_progress') return null;
  return <TakeoverForVisit key={`${user.id}:${user.branch_id}:${encounterId}`} encounterId={encounterId} status={status} onTakenOver={onTakenOver}
    initialContext={initialContext} onCancel={onCancel} />;
}

function TakeoverForVisit({ encounterId, status, onTakenOver, initialContext, onCancel }: Parameters<typeof EmergencyTakeoverAction>[0]) {
  const { t } = useTranslation();
  const [context, setContext] = useState<careEpisodesApi.TakeoverContext | null>(initialContext ?? null);
  const [open, setOpen] = useState(Boolean(initialContext));
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const intent = useRef<{ revision: number; reason: string; key: string } | null>(null);
  useEffect(() => {
    if (status !== 'in_progress' || initialContext) return;
    let current = true;
    void careEpisodesApi.takeoverContext(encounterId).then((answer) => {
      if (current) setContext(answer);
    }, () => {
      // The API intentionally refuses this context while legacy policy mode is active.
      if (current) setContext(null);
    });
    return () => { current = false; };
  }, [encounterId, initialContext, status]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!context?.can_take_over || context.encounter_id !== encounterId || saving) return;
    if (reason.trim().length < 10) {
      setError(t('errors.care_episode_takeover_reason_required'));
      return;
    }
    if (!confirmed) {
      setError(t('errors.care_episode_takeover_confirmation_required'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const normalizedReason = reason.trim();
      if (intent.current?.revision !== context.revision || intent.current.reason !== normalizedReason) {
        intent.current = { revision: context.revision, reason: normalizedReason, key: crypto.randomUUID() };
      }
      await careEpisodesApi.emergencyTakeover(encounterId, {
        expected_revision: context.revision,
        idempotency_key: intent.current.key,
        reason: normalizedReason,
        confirm: true,
      });
      if (!active.current) return;
      setOpen(false);
      setContext(null);
      intent.current = null;
      await onTakenOver();
    } catch (failure) {
      setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if (saving) return;
    setOpen(false);
    onCancel?.();
  };

  if (status !== 'in_progress' || !context?.can_take_over || context.encounter_id !== encounterId) return null;
  return <>
    {!initialContext && <Button variant="secondary" size="sm" onClick={() => { setReason(''); setConfirmed(false); setError(null); setOpen(true); }}>
      {t('careEpisode.takeover')}
    </Button>}
    <Modal open={open} title={t('careEpisode.takeover_title')} onClose={close}>
      <form onSubmit={submit} className="flex flex-col gap-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        <p>{t('careEpisode.takeover_explanation')}</p>
        <Textarea name="takeover_reason" label={t('careEpisode.reason')} required minLength={10} maxLength={500}
          value={reason} dir="auto" onChange={(event) => setReason(event.target.value)} />
        <Toggle name="takeover_confirm" label={t('careEpisode.takeover_confirm')} checked={confirmed} onChange={setConfirmed} />
        <div className="flex justify-end gap-ds-2">
          <Button variant="secondary" type="button" disabled={saving} onClick={close}>{t('common.cancel')}</Button>
          <Button type="submit" isLoading={saving}>{t('careEpisode.takeover_confirm_action')}</Button>
        </div>
      </form>
    </Modal>
  </>;
}
