import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal } from '../ui';
import * as careEpisodesApi from '../../api/care-episodes';
import { usePermissions } from '../../hooks/usePermissions';
import { isApiError } from '../../api/client';
import { dateLocale } from '../../utils/date';

function currentOffer(offer: careEpisodesApi.TransferOffer): careEpisodesApi.TransferOffer {
  if (offer.status !== 'pending') return offer;
  if (offer.expected_revision !== offer.episode.revision) return { ...offer, status: 'invalidated' };
  if (!(Date.parse(offer.expires_at) > Date.now())) return { ...offer, status: 'expired' };
  return offer;
}

export function TransferOffersInbox() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const mayOpen = can('care_episodes', 'accept_transfer') || can('care_episodes', 'transfer') ||
    can('care_episodes', 'handover_desk') || can('care_episodes', 'resolve_assignment');
  const [offers, setOffers] = useState<careEpisodesApi.TransferOffer[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    const rows = await careEpisodesApi.myTransferOffers().catch(() => []);
    if (sequence.current === request) setOffers(rows.map(currentOffer));
  }, []);

  useEffect(() => {
    if (!mayOpen) return;
    void refresh();
    window.addEventListener('focus', refresh);
    return () => {
      sequence.current++;
      window.removeEventListener('focus', refresh);
    };
  }, [mayOpen, refresh]);

  useEffect(() => {
    const deadlines = offers.filter((offer) => offer.status === 'pending').map((offer) => Date.parse(offer.expires_at));
    if (!deadlines.length) return;
    const timer = window.setTimeout(() => {
      setOffers((rows) => rows.map(currentOffer));
    }, Math.max(0, Math.min(...deadlines) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [offers]);

  if (!mayOpen || offers.length === 0) return null;
  const respond = async (offer: careEpisodesApi.TransferOffer, action: 'accept' | 'reject' | 'withdraw') => {
    if (busy || currentOffer(offer).status !== 'pending') return;
    setError(null);
    setBusy(offer.id);
    try {
      await careEpisodesApi.respondToTransferOffer(offer.id, action);
      await refresh();
    } catch (failure) {
      setError(isApiError(failure) ? failure.message : t('errors.unexpected'));
      if (isApiError(failure) && [401, 403, 404, 409].includes(failure.status)) {
        setOffers([]);
        await refresh();
      }
    } finally {
      setBusy(null);
    }
  };
  return <>
    <Button variant="secondary" size="sm" onClick={() => { setError(null); setOpen(true); void refresh(); }}>
      {t('careEpisode.transfer_inbox')} ({offers.filter((offer) => offer.status === 'pending' && offer.is_target).length})
    </Button>
    <Modal open={open} title={t('careEpisode.transfer_inbox')} onClose={() => setOpen(false)}>
      <div className="flex flex-col gap-ds-3">
        {error && <Alert variant="error">{error}</Alert>}
        {offers.map((offer) => {
          const incoming = offer.status === 'pending' && offer.is_target && can('care_episodes', 'accept_transfer');
          const outgoing = offer.status === 'pending' && !offer.is_target;
          const parent = offer.episode.encounter?.encounter_number ?? (offer.episode.appointment?.start_time
            ? new Date(offer.episode.appointment.start_time).toLocaleString(dateLocale(i18n.language)) : offer.episode.id);
          const from = offer.from_user ?? offer.initiator;
          const personName = i18n.language.startsWith('ar')
            ? `${from.first_name_ar ?? from.first_name} ${from.last_name_ar ?? from.last_name}`
            : `${from.first_name} ${from.last_name}`;
          return <article key={offer.id} className="rounded-md border border-border p-ds-3">
            <p className="font-medium">{offer.kind === 'provider' ? t('careEpisode.provider_transfer') : t('careEpisode.desk_handover')} · {parent}</p>
            <p>{t('careEpisode.offer_status')}: {t(`careEpisode.status.${offer.status}`)}</p>
            <p>{t('careEpisode.offer_from')}: <bdi>{personName}</bdi></p>
            <p dir="auto">{t('careEpisode.offer_reason')}: {offer.reason}</p>
            <p>{t('careEpisode.offer_expires')}: {new Date(offer.expires_at).toLocaleString(dateLocale(i18n.language))}</p>
            {incoming && <div className="mt-ds-2 flex gap-ds-2">
              <Button size="sm" disabled={busy === offer.id} onClick={() => void respond(offer, 'accept')}>{t('careEpisode.accept_transfer')}</Button>
              <Button variant="secondary" size="sm" disabled={busy === offer.id} onClick={() => void respond(offer, 'reject')}>{t('careEpisode.reject_transfer')}</Button>
            </div>}
            {outgoing && <Button variant="secondary" size="sm" disabled={busy === offer.id} onClick={() => void respond(offer, 'withdraw')}>
              {t('careEpisode.withdraw_transfer')}
            </Button>}
          </article>;
        })}
      </div>
    </Modal>
  </>;
}
