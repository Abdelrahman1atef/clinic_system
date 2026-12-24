import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as careEpisodesApi from '../../api/care-episodes';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { personNames } from '../../utils/names';
import { Alert, Button, Modal } from '../ui';
import { EmergencyTakeoverAction } from './EmergencyTakeoverAction';

export function EmergencyTakeoverPicker() {
  const { user } = useAuth();
  const { can, isProvider } = usePermissions();
  const eligible = isProvider && can('care_episodes', 'read_context') && can('care_episodes', 'takeover') &&
    can('encounters', 'read') && can('encounters', 'update');
  if (!eligible || !user) return null;
  return <PickerForBranch key={`${user.id}:${user.branch_id}`} />;
}

function PickerForBranch() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [strict, setStrict] = useState(false);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [candidates, setCandidates] = useState<careEpisodesApi.TakeoverCandidate[]>([]);
  const [selection, setSelection] = useState<careEpisodesApi.TakeoverContext | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void careEpisodesApi.policyStatus().then((result) => {
      if (current) setStrict(result.strict);
    }, () => { if (current) setStrict(false); });
    return () => { current = false; };
  }, []);

  if (!strict) return null;

  const fail = (err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected'));
  const browse = async () => {
    setOpen(true);
    setLoading(true);
    setCandidates([]);
    setError(null);
    try {
      setCandidates(await careEpisodesApi.takeoverCandidates());
    } catch (err) {
      fail(err);
    } finally {
      setLoading(false);
    }
  };
  const choose = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const context = await careEpisodesApi.takeoverContext(id);
      if (!context.can_take_over || context.encounter_id !== id || context.encounter_status !== 'in_progress') {
        setError(t('errors.care_episode_takeover_unavailable'));
        return;
      }
      setSelection(context);
      setOpen(false);
    } catch (err) {
      fail(err);
    } finally {
      setLoading(false);
    }
  };

  return <>
    <Button variant="secondary" onClick={() => { setSelection(null); void browse(); }}>{t('careEpisode.find_takeover_visit')}</Button>
    <Modal open={open} title={t('careEpisode.find_takeover_visit')} onClose={() => !loading && setOpen(false)}>
      {loading && <p>{t('common.loading')}</p>}
      {error && <Alert variant="error">{error}</Alert>}
      {!loading && !error && candidates.length === 0 && <p>{t('careEpisode.no_takeover_visits')}</p>}
      {candidates.length > 0 && <ul className="flex flex-col gap-ds-2">
        {candidates.map((visit) => <li key={visit.encounter_id}>
          <Button variant="secondary" disabled={loading} onClick={() => void choose(visit.encounter_id)}>
            <bdi>{visit.encounter_number}</bdi> <bdi>{personNames(visit.provider, i18n.language).primary || '—'}</bdi>
          </Button>
        </li>)}
      </ul>}
    </Modal>
    {selection && <EmergencyTakeoverAction key={selection.encounter_id} encounterId={selection.encounter_id}
      status="in_progress" initialContext={selection} onCancel={() => setSelection(null)}
      onTakenOver={() => navigate(`/encounters/${selection.encounter_id}`)} />}
  </>;
}
