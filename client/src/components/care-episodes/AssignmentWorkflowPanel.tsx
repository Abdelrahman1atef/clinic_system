import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input, Modal, Select, Textarea } from '../ui';
import * as careEpisodesApi from '../../api/care-episodes';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { dateLocale } from '../../utils/date';

type AssignmentAction = 'provider-transfers' | 'provider-reassignments' | 'desk-handovers' | 'resolve-assignment';

type PanelProps = {
  parentType: 'appointment' | 'encounter'; parentId: string; status: string; onChanged?: () => void;
};

export function AssignmentWorkflowPanel(props: PanelProps) {
  const { can } = usePermissions();
  if (!can('care_episodes', 'read_context')) return null;
  // Never carry the previous visit's candidates, draft action or idempotency key across navigation.
  return <AssignmentPanelContent key={`${props.parentType}:${props.parentId}:${props.status}`} {...props} />;
}

function AssignmentPanelContent({ parentType, parentId, onChanged }: PanelProps) {
  const { t, i18n } = useTranslation();
  const [context, setContext] = useState<careEpisodesApi.AssignmentContext | null>(null);
  const [action, setAction] = useState<AssignmentAction | null>(null);
  const [targets, setTargets] = useState<careEpisodesApi.AssignmentPerson[]>([]);
  const [targetId, setTargetId] = useState('');
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const intent = useRef<{ revision: number; action: AssignmentAction; targetId: string; reason: string; evidence: string; key: string } | null>(null);
  const targetRequest = useRef(0);

  const refresh = useCallback(() => careEpisodesApi.assignmentContext(parentType, parentId).then(setContext).catch(() => setContext(null)), [parentId, parentType]);
  useEffect(() => {
    void refresh();
    return () => { targetRequest.current++; };
  }, [refresh]);

  const close = () => {
    targetRequest.current++;
    setAction(null);
    setTargets([]);
    setTargetId('');
  };

  const handleFailure = async (failure: unknown) => {
    setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
    if (isApiError(failure) && [401, 403, 404, 409].includes(failure.status)) {
      close();
      intent.current = null;
      setContext(null);
      await refresh();
    }
  };

  const begin = async (next: AssignmentAction) => {
    const request = ++targetRequest.current;
    setAction(next);
    setReason('');
    setEvidence('');
    setTargetId('');
    setTargets([]);
    setError(null);
    setLoadingTargets(true);
    try {
      const candidates = await careEpisodesApi.assignmentTargets(
        parentType, parentId, next === 'provider-transfers' || next === 'provider-reassignments' ? 'provider' : 'receptionist',
      );
      if (request !== targetRequest.current) return;
      setTargets(candidates);
      setTargetId(candidates[0]?.id ?? '');
    } catch (failure) {
      if (request === targetRequest.current) await handleFailure(failure);
    } finally {
      if (request === targetRequest.current) setLoadingTargets(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!action || !context || !targetId || saving) return;
    setSaving(true);
    setError(null);
    try {
      const normalizedReason = reason.trim();
      if (intent.current?.revision !== context.revision || intent.current.action !== action || intent.current.targetId !== targetId ||
          intent.current.reason !== normalizedReason || intent.current.evidence !== evidence.trim()) {
        intent.current = { revision: context.revision, action, targetId, reason: normalizedReason, evidence: evidence.trim(), key: crypto.randomUUID() };
      }
      const shared = {
        expected_revision: context.revision,
        target_user_id: targetId,
        idempotency_key: intent.current.key,
        reason: normalizedReason,
      };
      if (action === 'provider-reassignments') {
        await careEpisodesApi.reassignProvider(parentType, parentId, { ...shared, reason_category: 'coverage' });
      } else {
        await careEpisodesApi.createAssignmentOffer(parentType, parentId, action, {
          ...shared,
          reason_category: action === 'provider-transfers' ? 'coverage' : action === 'resolve-assignment' ? 'missing_assignment' : 'handover',
          ...(action === 'resolve-assignment' ? { evidence_reference: evidence.trim() } : {}),
        });
      }
      intent.current = null;
      setAction(null);
      await refresh();
      onChanged?.();
    } catch (failure) {
      await handleFailure(failure);
    } finally {
      setSaving(false);
    }
  };

  if (!context) return error ? <Alert variant="error">{error}</Alert> : null;
  const nameOf = (person: careEpisodesApi.AssignmentPerson | null) => !person ? t('careEpisode.assignment_missing') :
    i18n.language.startsWith('ar')
      ? `${person.first_name_ar ?? person.first_name} ${person.last_name_ar ?? person.last_name}`
      : `${person.first_name} ${person.last_name}`;
  const actionLabel = action === 'provider-transfers' ? t('careEpisode.provider_transfer')
    : action === 'provider-reassignments' ? t('careEpisode.reassign_provider')
    : action === 'desk-handovers' ? t('careEpisode.desk_handover') : t('careEpisode.resolve_assignment');

  return <section className="rounded-md border border-border p-ds-3" aria-label={t('careEpisode.assignment')}>
    <h2 className="mb-ds-2 font-medium">{t('careEpisode.assignment')}</h2>
    {!action && error && <Alert variant="error">{error}</Alert>}
    <p>{t('careEpisode.responsible_provider')}: <bdi>{nameOf(context.responsible_provider)}</bdi></p>
    <p>{t('careEpisode.responsible_receptionist')}: <bdi>{nameOf(context.responsible_receptionist)}</bdi></p>
    {context.pending_offers.map((offer) => <p key={offer.id} dir="auto">{t('careEpisode.pending_offer')}: {offer.reason}</p>)}
    {context.assignment_history.length > 0 && <details className="mt-ds-2">
      <summary className="cursor-pointer text-sm text-text-secondary">{t('careEpisode.assignment_history')}</summary>
      <ol className="mt-ds-2 flex flex-col gap-ds-2">
        {context.assignment_history.map((item) => <li key={item.id} className="border-s-2 border-border ps-ds-3">
          <p>{t(`careEpisode.mode.${item.mode}`)} · {t('careEpisode.revision')} {item.responsibility_revision} · {new Date(item.created_at).toLocaleString(dateLocale(i18n.language))}</p>
          <p>{t('careEpisode.assignment_actor')}: <bdi>{item.actor ? nameOf(item.actor) : t('careEpisode.historical_actor')}</bdi></p>
          {item.provider_before?.id !== item.provider_after?.id && <p>{t('careEpisode.responsible_provider')}: <bdi>{nameOf(item.provider_before)}</bdi> → <bdi>{nameOf(item.provider_after)}</bdi></p>}
          {item.receptionist_before?.id !== item.receptionist_after?.id && <p>{t('careEpisode.responsible_receptionist')}: <bdi>{nameOf(item.receptionist_before)}</bdi> → <bdi>{nameOf(item.receptionist_after)}</bdi></p>}
          {item.reason && <p dir="auto">{t('careEpisode.assignment_reason')}: {item.reason}</p>}
          {item.evidence_reference && <p dir="auto">{t('careEpisode.assignment_evidence')}: {item.evidence_reference}</p>}
        </li>)}
      </ol>
    </details>}
    <div className="mt-ds-2 flex flex-wrap gap-ds-2">
      {context.capabilities.offer_provider && <Button size="sm" variant="secondary" onClick={() => void begin('provider-transfers')}>{t('careEpisode.provider_transfer')}</Button>}
      {context.capabilities.reassign_provider && <Button size="sm" variant="secondary" onClick={() => void begin('provider-reassignments')}>{t('careEpisode.reassign_provider')}</Button>}
      {context.capabilities.handover_desk && <Button size="sm" variant="secondary" onClick={() => void begin('desk-handovers')}>{t('careEpisode.desk_handover')}</Button>}
      {context.capabilities.resolve_assignment && <Button size="sm" variant="secondary" onClick={() => void begin('resolve-assignment')}>{t('careEpisode.resolve_assignment')}</Button>}
    </div>
    <Modal open={action !== null} title={actionLabel} onClose={() => !saving && close()}>
      <form onSubmit={submit} className="flex flex-col gap-ds-3">
        {error && <Alert variant="error">{error}</Alert>}
        {action === 'provider-reassignments' && <p className="text-sm text-text-secondary">{t('careEpisode.reassign_explanation')}</p>}
        {loadingTargets ? <p>{t('common.loading')}</p> : <Select name="assignment_target" label={t('careEpisode.assignment_target')} value={targetId}
          onChange={(event) => setTargetId(event.target.value)} options={targets.map((person) => ({ value: person.id, label: nameOf(person) }))} />}
        <Textarea name="assignment_reason" label={action === 'provider-reassignments' ? t('careEpisode.reassign_reason') : t('careEpisode.assignment_reason')} required minLength={10} maxLength={500}
          value={reason} dir="auto" onChange={(event) => setReason(event.target.value)} />
        {action === 'resolve-assignment' && <Input name="assignment_evidence" label={t('careEpisode.assignment_evidence')} required maxLength={255}
          value={evidence} onChange={(event) => setEvidence(event.target.value)} />}
        <div className="flex justify-end gap-ds-2">
          <Button type="button" variant="secondary" disabled={saving} onClick={close}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={loadingTargets || !targetId} isLoading={saving}>
            {action === 'provider-reassignments' ? t('careEpisode.reassign_now') : t('careEpisode.send_offer')}
          </Button>
        </div>
      </form>
    </Modal>
  </section>;
}
