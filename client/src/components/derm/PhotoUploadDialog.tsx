import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { dermApi, type Consent, type Lesion, type Observation } from '../../api/derm';
import { isApiError } from '../../api/client';
import { Alert, Button, Checkbox, FilePicker, Input, Modal, ProgressBar, Select } from '../ui';

export interface PhotoUploadDialogProps {
  lesion: Lesion;
  observations: readonly Observation[];
  consent: Consent | null;
  encounterId?: string | null;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * 038 (MVP v1.34 §27.3 DM6, FR-011/FR-020): a photograph of the lesion, stored as a patient document. Without a current
 * consent for the clinical record the uploader confirms the patient's verbal consent (recorded with their name); a
 * withdrawn consent blocks new photographs until a new one is recorded.
 */
export function PhotoUploadDialog({ lesion, observations, consent, encounterId, onClose, onSaved }: PhotoUploadDialogProps) {
  const { t } = useTranslation();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [observationId, setObservationId] = useState(observations[0]?.id ?? '');
  const [verbal, setVerbal] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const withdrawn = Boolean(consent?.withdrawn_on);
  const needsConsent = !consent || !consent.allows_photos;
  // Audit C4-15 (D11): a recorded refusal blocks photographs until a new consent is recorded - the verbal tick does not override it.
  const refused = Boolean(consent) && !withdrawn && !consent!.clinical_record;

  const save = async () => {
    if (!file) {
      setError(t('derm.photo.file_required'));
      return;
    }
    if (needsConsent && (withdrawn || refused || !verbal)) {
      setError(withdrawn ? t('derm.photo.consent_withdrawn') : refused ? t('derm.photo.consent_refused') : t('derm.photo.consent_required'));
      return;
    }
    setError(null);
    setProgress(0);
    const form = new FormData();
    form.append('file', file);
    if (title.trim()) form.append('title', title.trim());
    if (observationId) form.append('observation_id', observationId);
    if (encounterId) form.append('encounter_id', encounterId);
    if (needsConsent && verbal) form.append('verbal_consent', 'true');
    try {
      await dermApi.addPhoto(lesion.id, form, setProgress);
      onSaved();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
      setProgress(null);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={t('derm.photo.title', { number: lesion.number })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={progress !== null} disabled={needsConsent && (withdrawn || refused)} onClick={save}>{t('derm.photo.upload')}</Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        {needsConsent && withdrawn && <Alert variant="warning">{t('derm.photo.consent_withdrawn')}</Alert>}
        {needsConsent && refused && <Alert variant="warning">{t('derm.photo.consent_refused')}</Alert>}
        {needsConsent && !withdrawn && !refused && (
          <Alert variant="info">
            <div className="space-y-ds-2">
              <p>{t('derm.photo.no_consent')}</p>
              <Checkbox label={t('derm.photo.verbal_consent')} checked={verbal} onChange={(e) => setVerbal(e.target.checked)} />
            </div>
          </Alert>
        )}
        <FilePicker name="lesion-photo" label={t('derm.photo.file')} hint={t('derm.photo.file_hint')} accept="image/jpeg,image/png,image/tiff" onFiles={(files) => setFile(files[0] ?? null)} />
        {file && <p className="text-sm text-text-secondary">{file.name}</p>}
        <Input name="derm-caption" label={t('derm.photo.caption')} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        {observations.length > 0 && (
          <Select name="derm-observation"
            label={t('derm.photo.observation')}
            options={[{ value: '', label: t('derm.none') }, ...observations.map((o) => ({ value: o.id, label: `${o.observed_on}${o.size_mm != null ? ` · ${o.size_mm} ${t('derm.mm')}` : ''}` }))]}
            value={observationId}
            onChange={(e) => setObservationId(e.target.value)}
          />
        )}
        {progress !== null && <ProgressBar value={Math.round(progress * 100)} label={t('derm.photo.uploading')} />}
      </div>
    </Modal>
  );
}

export default PhotoUploadDialog;
