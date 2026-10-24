import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Photo } from '../../api/derm';
import { Button, Modal, Select, Skeleton } from '../ui';
import { usePhotoUrl } from './usePhotoUrl';

export interface CompareDialogProps {
  lesionNumber: number;
  photos: readonly Photo[];
  onClose: () => void;
}

const labelOf = (p: Photo, mm: string) => `${p.observed_on ?? p.created_at.slice(0, 10)}${p.size_mm != null ? ` · ${p.size_mm} ${mm}` : ''}`;

function PhotoPane({ photo, side }: { photo: Photo | undefined; side: string }) {
  const { t } = useTranslation();
  const { url, failed } = usePhotoUrl(photo?.document_id);
  if (!photo) return null;
  return (
    <figure className="m-0 space-y-ds-2">
      {url ? (
        <img src={url} alt={t('derm.compare.alt', { side, date: photo.observed_on ?? photo.created_at.slice(0, 10) })} className="max-h-96 w-full rounded-md bg-surface-subtle object-contain" />
      ) : failed ? (
        <p className="text-sm text-danger">{t('derm.compare.failed')}</p>
      ) : (
        <Skeleton className="h-72 w-full" />
      )}
      <figcaption className="text-sm text-text-secondary">
        {photo.observed_on ?? photo.created_at.slice(0, 10)}
        {photo.size_mm != null && ` · ${photo.size_mm} ${t('derm.mm')}`}
      </figcaption>
    </figure>
  );
}

/** 038 (MVP v1.34 §27, FR-012): two photographs of one lesion side by side — the oldest and the newest by default. */
export function CompareDialog({ lesionNumber, photos, onClose }: CompareDialogProps) {
  const { t } = useTranslation();
  const [beforeId, setBeforeId] = useState(photos[0]?.id ?? '');
  const [afterId, setAfterId] = useState(photos[photos.length - 1]?.id ?? '');
  const options = photos.map((p) => ({ value: p.id, label: labelOf(p, t('derm.mm')) }));
  const before = photos.find((p) => p.id === beforeId);
  const after = photos.find((p) => p.id === afterId);

  return (
    <Modal open onClose={onClose} size="lg" title={t('derm.compare.title', { number: lesionNumber })} footer={<Button variant="secondary" onClick={onClose}>{t('common.close')}</Button>}>
      <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
        <div className="space-y-ds-3">
          <Select name="derm-before" label={t('derm.compare.before')} options={options} value={beforeId} onChange={(e) => setBeforeId(e.target.value)} />
          <PhotoPane photo={before} side={t('derm.compare.before')} />
        </div>
        <div className="space-y-ds-3">
          <Select name="derm-after" label={t('derm.compare.after')} options={options} value={afterId} onChange={(e) => setAfterId(e.target.value)} />
          <PhotoPane photo={after} side={t('derm.compare.after')} />
        </div>
      </div>
    </Modal>
  );
}

export default CompareDialog;
