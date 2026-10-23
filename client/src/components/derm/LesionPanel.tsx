import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { dermApi, type Biopsy, type Consent, type LesionDetail, type Photo } from '../../api/derm';
import { isApiError } from '../../api/client';
import { dateLocale } from '../../utils/date';
import { Alert, Badge, Button, Card, Skeleton } from '../ui';
import { BiopsyCancelDialog, BiopsyDialog, BiopsyNotifyDialog, BiopsyResultDialog, BiopsyStatusText } from './BiopsyDialogs';
import { CompareDialog } from './CompareDialog';
import { LesionDialog } from './LesionDialog';
import { ObservationDialog } from './ObservationDialog';
import { PhotoUploadDialog } from './PhotoUploadDialog';
import { isFlagged } from './flags';
import { usePhotoUrl } from './usePhotoUrl';

export interface LesionPanelProps {
  lesionId: string;
  patientId: string;
  consent: Consent | null;
  encounterId?: string | null;
  canWrite: boolean;
  canObserve: boolean;
  canUpload: boolean;
  /** Something about the patient's skin changed (the map and list reload). */
  onChanged: () => void;
}

type Open =
  | { kind: 'edit' }
  | { kind: 'observe' }
  | { kind: 'photo' }
  | { kind: 'compare' }
  | { kind: 'biopsy' }
  | { kind: 'result' | 'notify' | 'cancel'; biopsy: Biopsy }
  | null;

function Thumb({ photo, onUnlink }: { photo: Photo; onUnlink?: () => void }) {
  const { t } = useTranslation();
  const { url } = usePhotoUrl(photo.document_id);
  return (
    <figure className="m-0 space-y-ds-1">
      {url ? <img src={url} alt={photo.title ?? t('derm.photo.alt')} className="h-28 w-full rounded-md bg-surface-subtle object-cover" /> : <Skeleton className="h-28 w-full" />}
      <figcaption className="flex items-center justify-between gap-ds-1 text-xs text-text-secondary">
        <span>{photo.observed_on ?? photo.created_at.slice(0, 10)}</span>
        {onUnlink && (
          <Button variant="ghost" size="sm" onClick={onUnlink}>
            {t('derm.photo.unlink')}
          </Button>
        )}
      </figcaption>
    </figure>
  );
}

/** 038 (MVP v1.34 §27, US1–US4): one lesion — details, observations, photographs (compare), biopsies, treatments. */
export function LesionPanel({ lesionId, patientId, consent, encounterId, canWrite, canObserve, canUpload, onChanged }: LesionPanelProps) {
  const { t, i18n } = useTranslation();
  const [lesion, setLesion] = useState<LesionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setLesion(await dermApi.lesion(lesionId));
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  }, [lesionId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const done = async (message?: string) => {
    setOpen(null);
    if (message) setNotice(message);
    await load();
    onChanged();
  };

  const unlink = async (photo: Photo) => {
    try {
      await dermApi.removePhoto(lesionId, photo.id);
      await done(t('derm.photo.unlinked'));
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };

  if (error && !lesion) return <Alert variant="error">{error}</Alert>;
  if (!lesion) return <Skeleton className="h-48 w-full" />;

  const yes = (field: string) => t(`derm.abcde.${field}`);

  return (
    <Card>
      <div className="space-y-ds-4">
        <div className="flex flex-wrap items-start justify-between gap-ds-2">
          <div>
            <h3 className="text-lg font-semibold text-text">
              {t('derm.panel.title', { number: lesion.number })} · {t(`derm.sites.${lesion.body_site}`)}
              {lesion.side !== 'none' && ` · ${t(`derm.sides.${lesion.side}`)}`}
            </h3>
            <p className="text-sm text-text-secondary">
              {t(`derm.types.${lesion.lesion_type}`)}
              {lesion.size_mm != null && ` · ${lesion.size_mm} ${t('derm.mm')}`}
              {lesion.colour && ` · ${t(`derm.colours.${lesion.colour}`)}`}
              {lesion.border && ` · ${t(`derm.borders.${lesion.border}`)}`}
              {lesion.distribution && ` · ${t(`derm.distributions.${lesion.distribution}`)}`}
            </p>
            {lesion.note && <p className="mt-ds-1 text-sm text-text">{lesion.note}</p>}
          </div>
          <div className="flex flex-wrap gap-ds-1">
            {lesion.status !== 'active' && <Badge variant="neutral">{t(`derm.statuses.${lesion.status}`)} {lesion.status_on}</Badge>}
            {isFlagged(lesion) && <Badge variant="danger">{lesion.clinical_concern ? t('derm.flags.concern') : t('derm.flags.warning')}</Badge>}
          </div>
        </div>

        {error && <Alert variant="error">{error}</Alert>}
        {notice && <Alert variant="success" onDismiss={() => setNotice(null)}>{notice}</Alert>}

        <div className="flex flex-wrap gap-ds-2">
          {canObserve && <Button size="sm" onClick={() => setOpen({ kind: 'observe' })}>{t('derm.panel.add_observation')}</Button>}
          {canUpload && <Button size="sm" variant="secondary" onClick={() => setOpen({ kind: 'photo' })}>{t('derm.panel.add_photo')}</Button>}
          {lesion.photos.length >= 2 && <Button size="sm" variant="secondary" onClick={() => setOpen({ kind: 'compare' })}>{t('derm.panel.compare')}</Button>}
          {canWrite && <Button size="sm" variant="secondary" onClick={() => setOpen({ kind: 'biopsy' })}>{t('derm.panel.record_biopsy')}</Button>}
          {canWrite && <Button size="sm" variant="ghost" onClick={() => setOpen({ kind: 'edit' })}>{t('derm.panel.edit')}</Button>}
        </div>

        <section aria-labelledby={`photos-${lesion.id}`} className="space-y-ds-2">
          <h4 id={`photos-${lesion.id}`} className="text-md font-semibold text-text">{t('derm.panel.photos')}</h4>
          {lesion.photos.length === 0 ? (
            <p className="text-sm text-text-secondary">{t('derm.panel.no_photos')}</p>
          ) : (
            <div className="grid grid-cols-2 gap-ds-3 sm:grid-cols-4">
              {lesion.photos.map((p) => (
                <Thumb key={p.id} photo={p} onUnlink={canWrite ? () => void unlink(p) : undefined} />
              ))}
            </div>
          )}
        </section>

        <section aria-labelledby={`obs-${lesion.id}`} className="space-y-ds-2">
          <h4 id={`obs-${lesion.id}`} className="text-md font-semibold text-text">{t('derm.panel.observations')}</h4>
          {lesion.observations.length === 0 ? (
            <p className="text-sm text-text-secondary">{t('derm.panel.no_observations')}</p>
          ) : (
            <ul className="space-y-ds-2 text-sm">
              {lesion.observations.map((o) => {
                const signs = (['asymmetry', 'border_irregular', 'colour_varied', 'diameter_6mm', 'evolving'] as const).filter((f) => o[f] === 'yes');
                return (
                  <li key={o.id} className="rounded-md border border-border p-ds-2">
                    <span className="font-medium text-text">{o.observed_on}</span>
                    {o.size_mm != null && ` · ${o.size_mm} ${t('derm.mm')}`}
                    {signs.length > 0 ? ` · ${signs.map(yes).join(', ')}` : ` · ${t('derm.panel.no_signs')}`}
                    {o.recorded_by && <span className="text-text-secondary"> · {o.recorded_by.name}</span>}
                    {o.dermoscopy_note && <p className="text-text-secondary">{t('derm.observation.dermoscopy')}: {o.dermoscopy_note}</p>}
                    {o.note && <p className="text-text">{o.note}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby={`bio-${lesion.id}`} className="space-y-ds-2">
          <h4 id={`bio-${lesion.id}`} className="text-md font-semibold text-text">{t('derm.panel.biopsies')}</h4>
          {lesion.biopsies.length === 0 ? (
            <p className="text-sm text-text-secondary">{t('derm.panel.no_biopsies')}</p>
          ) : (
            <ul className="space-y-ds-2 text-sm">
              {lesion.biopsies.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center gap-ds-2 rounded-md border border-border p-ds-2">
                  <span className="font-medium text-text">
                    {b.taken_on} · {t(`derm.methods.${b.method}`)}
                    {b.laboratory && ` · ${b.laboratory}`}
                  </span>
                  <span className="text-text-secondary">
                    <BiopsyStatusText biopsy={b} />
                  </span>
                  {canWrite && (
                    <span className="ms-auto flex flex-wrap gap-ds-1">
                      {b.status === 'awaiting_result' && <Button size="sm" onClick={() => setOpen({ kind: 'result', biopsy: b })}>{t('derm.biopsy.record_result')}</Button>}
                      {b.status === 'awaiting_result' && <Button size="sm" variant="ghost" onClick={() => setOpen({ kind: 'cancel', biopsy: b })}>{t('derm.biopsy.cancel')}</Button>}
                      {b.status === 'resulted' && !b.patient_informed_on && <Button size="sm" onClick={() => setOpen({ kind: 'notify', biopsy: b })}>{t('derm.biopsy.mark_told')}</Button>}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {lesion.procedures.length > 0 && (
          <section aria-labelledby={`proc-${lesion.id}`} className="space-y-ds-2">
            <h4 id={`proc-${lesion.id}`} className="text-md font-semibold text-text">{t('derm.panel.treatments')}</h4>
            <ul className="space-y-ds-1 text-sm">
              {lesion.procedures.map((p) => (
                <li key={p.procedure_id}>
                  {new Date(p.performed_at).toLocaleDateString(dateLocale(i18n.language), { dateStyle: 'medium' })} · {p.name} · {t(`derm.settings.kinds.${p.kind}`)}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {open?.kind === 'edit' && (
        <LesionDialog
          patientId={patientId}
          lesion={lesion}
          onClose={() => setOpen(null)}
          onSaved={(_saved, overwritten) => void done(overwritten ? t('derm.lesion.overwritten') : t('derm.lesion.saved'))}
        />
      )}
      {open?.kind === 'observe' && <ObservationDialog lesion={lesion} encounterId={encounterId} onClose={() => setOpen(null)} onSaved={() => void done(t('derm.observation.saved'))} />}
      {open?.kind === 'photo' && (
        <PhotoUploadDialog lesion={lesion} observations={lesion.observations} consent={consent} encounterId={encounterId} onClose={() => setOpen(null)} onSaved={() => void done(t('derm.photo.saved'))} />
      )}
      {open?.kind === 'compare' && <CompareDialog lesionNumber={lesion.number} photos={lesion.photos} onClose={() => setOpen(null)} />}
      {open?.kind === 'biopsy' && <BiopsyDialog lesion={lesion} encounterId={encounterId} onClose={() => setOpen(null)} onSaved={() => void done(t('derm.biopsy.saved'))} />}
      {open?.kind === 'result' && <BiopsyResultDialog biopsy={open.biopsy} onClose={() => setOpen(null)} onSaved={() => void done(t('derm.biopsy.resulted'))} />}
      {open?.kind === 'notify' && <BiopsyNotifyDialog biopsy={open.biopsy} onClose={() => setOpen(null)} onSaved={() => void done(t('derm.biopsy.notified'))} />}
      {open?.kind === 'cancel' && <BiopsyCancelDialog biopsy={open.biopsy} onClose={() => setOpen(null)} onSaved={() => void done(t('derm.biopsy.cancelled'))} />}
    </Card>
  );
}

export default LesionPanel;
