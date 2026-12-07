import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input, Modal, Select, Textarea } from '../ui';
import * as careEpisodesApi from '../../api/care-episodes';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { dateLocale } from '../../utils/date';

type AssignmentAction = 'provider-transfers' | 'desk-handovers' | 'resolve-assignment';

export function AssignmentWorkflowPanel({ parentType, parentId, status, onChanged }: {
  parentType: 'appointment' | 'encounter'; parentId: string; status: string; onChanged?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const [context, setContext] = useState<careEpisodesApi.AssignmentContext | null>(null);
  const [action, setAction] = useState<AssignmentAction | null>(null);
  const [targets, setTargets] = useState<careEpisodesApi.AssignmentPerson[]>([]);
  const [targetId, setTargetId] = useState('');
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const intent = useRef<{ revision: number; action: AssignmentAction; targetId: string; reason: string; key: string } | null>(null);
  const mayRead = can('care_episodes', 'read_context');

  const refresh = () => careEpisodesApi.assignmentContext(parentType, parentId).then(setContext).catch(() => setContext(null));
  useEffect(() => {
    if (mayRead) void refresh();
  }, [mayRead, parentId, parentType, status]);

  const begin = async (next: AssignmentAction) => {
    setAction(next);
    setReason('');
    setEvidence('');
    setTargetId('');
    setTargets([]);
    setError(null);
    setLoadingTargets(true);
    try {
      const candidates = await careEpisodesApi.assignmentTargets(parentType, parentId, next === 'provider-transfers' ? 'provider' : 'receptionist');
      setTargets(candidates);
      setTargetId(candidates[0]?.id ?? '');
    } catch (failure) {
      setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    } finally {
      setLoadingTargets(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!action || !context || !targetId || saving) return;
    setSaving(true);
    setError(null);
    try {
      const normalizedReason = reason.trim();
      if (intent.current?.revision !== context.revision || intent.current.action !== action || intent.current.targetId !== targetId || intent.current.reason !== normalizedReason) {
        intent.current = { revision: context.revision, action, targetId, reason: normalizedReason, key: crypto.randomUUID() };
      }
      await careEpisodesApi.createAssignmentOffer(parentType, parentId, action, {
        expected_revision: context.revision,
        target_user_id: targetId,
        idempotency_key: intent.current.key,
        reason_category: action === 'provider-transfers' ? 'coverage' : action === 'resolve-assignment' ? 'missing_assignment' : 'handover',
        reason: normalizedReason,
        ...(action === 'resolve-assignment' ? { evidence_reference: evidence.trim() } : {}),
      });
      intent.current = null;
      setAction(null);
      await refresh();
      onChanged?.();
    } catch (failure) {
      setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    } finally {
      setSaving(false);
    }
  };

  if (!context) return null;
  const nameOf = (person: careEpisodesApi.AssignmentPerson | null) => !person ? t('careEpisode.assignment_missing') :
    i18n.language.startsWith('ar')
      ? `${person.first_name_ar ?? person.first_name} ${person.last_name_ar ?? person.last_name}`
      : `${person.first_name} ${person.last_name}`;
  const actionLabel = action === 'provider-transfers' ? t('careEpisode.provider_transfer')
    : action === 'desk-handovers' ? t('careEpisode.desk_handover') : t('careEpisode.resolve_assignment');

  return <section className="rounded-md border border-border p-ds-3" aria-label={t('careEpisode.assignment')}>
    <h2 className="mb-ds-2 font-medium">{t('careEpisode.assignment')}</h2>
    <p>{t('careEpisode.responsible_provider')}: <bdi>{nameOf(context.responsible_provider)}</bdi></p>
    <p>{t('careEpisode.responsible_receptionist')}: <bdi>{nameOf(context.responsible_receptionist)}</bdi></p>
    {context.pending_offers.map((offer) => <p key={offer.id} dir="auto">{t('careEpisode.pending_offer')}: {offer.reason}</p>)}
    {context.assignment_history.length > 0 && <details className="mt-ds-2">
      <summary className="cursor-pointer text-sm text-text-secondary">{t('careEpisode.assignment_history')}</summary>
      <ol className="mt-ds-2 flex flex-col gap-ds-2">
        {context.assignment_history.map((item) => <li key={item.id} className="border-s-2 border-border ps-ds-3">
          <p>{t(`careEpisode.mode.${item.mode}`)} · {t('careEpisode.revision')} {item.responsibility_revision} · {new Date(item.created_at).toLocaleString(dateLocale(i18n.language))}</p>
          <p>{t('careEpisode.assignment_actor')}: <bdi>{nameOf(item.actor)}</bdi></p>
          {item.provider_before?.id !== item.provider_after?.id && <p>{t('careEpisode.responsible_provider')}: <bdi>{nameOf(item.provider_before)}</bdi> → <bdi>{nameOf(item.provider_after)}</bdi></p>}
          {item.receptionist_before?.id !== item.receptionist_after?.id && <p>{t('careEpisode.responsible_receptionist')}: <bdi>{nameOf(item.receptionist_before)}</bdi> → <bdi>{nameOf(item.receptionist_after)}</bdi></p>}
          {item.reason && <p dir="auto">{t('careEpisode.assignment_reason')}: {item.reason}</p>}
          {item.evidence_reference && <p dir="auto">{t('careEpisode.assignment_evidence')}: {item.evidence_reference}</p>}
        </li>)}
      </ol>
    </details>}
    <div className="mt-ds-2 flex flex-wrap gap-ds-2">
      {context.capabilities.offer_provider && <Button size="sm" variant="secondary" onClick={() => void begin('provider-transfers')}>{t('careEpisode.provider_transfer')}</Button>}
      {context.capabilities.handover_desk && <Button size="sm" variant="secondary" onClick={() => void begin('desk-handovers')}>{t('careEpisode.desk_handover')}</Button>}
      {context.capabilities.resolve_assignment && <Button size="sm" variant="secondary" onClick={() => void begin('resolve-assignment')}>{t('careEpisode.resolve_assignment')}</Button>}
    </div>
    <Modal open={action !== null} title={actionLabel} onClose={() => !saving && setAction(null)}>
      <form onSubmit={submit} className="flex flex-col gap-ds-3">
        {error && <Alert variant="error">{error}</Alert>}
        {loadingTargets ? <p>{t('common.loading')}</p> : <Select name="assignment_target" label={t('careEpisode.assignment_target')} value={targetId}
          onChange={(event) => setTargetId(event.target.value)} options={targets.map((person) => ({ value: person.id, label: nameOf(person) }))} />}
        <Textarea name="assignment_reason" label={t('careEpisode.assignment_reason')} required minLength={10} maxLength={500}
          value={reason} dir="auto" onChange={(event) => setReason(event.target.value)} />
        {action === 'resolve-assignment' && <Input name="assignment_evidence" label={t('careEpisode.assignment_evidence')} required maxLength={255}
          value={evidence} onChange={(event) => setEvidence(event.target.value)} />}
        <div className="flex justify-end gap-ds-2">
          <Button type="button" variant="secondary" disabled={saving} onClick={() => setAction(null)}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={loadingTargets || !targetId} isLoading={saving}>{t('careEpisode.send_offer')}</Button>
        </div>
      </form>
    </Modal>
  </section>;
}
