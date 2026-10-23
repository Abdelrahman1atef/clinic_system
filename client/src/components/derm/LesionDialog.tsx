import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BORDERS, COLOURS, DISTRIBUTIONS, LESION_TYPES, dermApi, type DermSide, type Lesion, type LesionStatus } from '../../api/derm';
import { isApiError } from '../../api/client';
import { localToday } from '../../utils/date';
import { Alert, Button, Input, Modal, SegmentedControl, Select, Toggle } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { BODY_SITES, siteOf } from './bodySites';
import type { PlacedLesion } from './BodyMap';

export interface LesionDialogProps {
  patientId: string;
  /** A new lesion at this place (create), or an existing one (edit). */
  placed?: PlacedLesion;
  lesion?: Lesion;
  encounterId?: string | null;
  onClose: () => void;
  onSaved: (lesion: Lesion, overwritten: boolean) => void;
}

const STATUSES: readonly LesionStatus[] = ['active', 'resolved', 'excised'];

/** 038 (MVP v1.34 §27.3 DM4, FR-006/FR-007): describe a lesion placed on the map, or edit / resolve one. */
export function LesionDialog({ patientId, placed, lesion, encounterId, onClose, onSaved }: LesionDialogProps) {
  const { t } = useTranslation();
  const [site, setSite] = useState(lesion?.body_site ?? placed?.body_site ?? 'trunk');
  const [side, setSide] = useState<DermSide>(lesion?.side ?? placed?.side ?? 'none');
  const [type, setType] = useState(lesion?.lesion_type ?? '');
  const [size, setSize] = useState(lesion?.size_mm != null ? String(lesion.size_mm) : '');
  const [colour, setColour] = useState(lesion?.colour ?? '');
  const [border, setBorder] = useState(lesion?.border ?? '');
  const [distribution, setDistribution] = useState(lesion?.distribution ?? '');
  const [note, setNote] = useState(lesion?.note ?? '');
  const [status, setStatus] = useState<LesionStatus>(lesion?.status ?? 'active');
  const [statusOn, setStatusOn] = useState(lesion?.status_on ?? localToday());
  const [concern, setConcern] = useState(lesion?.clinical_concern ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const def = siteOf(site);
  const view = lesion?.view ?? placed?.view ?? 'front';

  const options = (values: readonly string[], prefix: string) => [
    { value: '', label: t('derm.none') },
    ...values.map((v) => ({ value: v, label: t(`${prefix}.${v}`) })),
  ];
  // A site may only move to another one drawn on the same view (the marker keeps its place).
  const siteOptions = useMemo(
    () =>
      BODY_SITES.filter((s) => s.views.includes(view))
        .map((s) => ({ value: s.slug, label: t(`derm.sites.${s.slug}`) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [t, view],
  );

  const save = async () => {
    if (!type) {
      setError(t('derm.lesion.type_required'));
      return;
    }
    setBusy(true);
    setError(null);
    const sizeValue = size.trim() === '' ? null : Number(size.replace(',', '.'));
    const common = {
      body_site: site,
      side: def?.sided ? side : 'none',
      lesion_type: type,
      size_mm: sizeValue,
      colour: colour || null,
      border: border || null,
      distribution: distribution || null,
      note: note.trim() || null,
    } as const;
    try {
      if (lesion) {
        const saved = await dermApi.updateLesion(lesion.id, {
          ...common,
          status,
          status_on: status === 'active' ? null : statusOn,
          clinical_concern: concern,
          expected_updated_at: lesion.updated_at,
        });
        onSaved(saved, saved.overwritten);
      } else if (placed) {
        const saved = await dermApi.createLesion(patientId, { ...common, view: placed.view, pos_x: placed.pos_x, pos_y: placed.pos_y, encounter_id: encounterId ?? null });
        onSaved(saved, false);
      }
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={lesion ? t('derm.lesion.edit_title', { number: lesion.number }) : t('derm.lesion.new_title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button isLoading={busy} onClick={save}>{t('common.save')}</Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        {error && <Alert variant="error">{error}</Alert>}
        <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
          <Select name="derm-body_site" label={t('derm.fields.body_site')} options={siteOptions} value={site} onChange={(e) => setSite(e.target.value)} />
          {def?.sided && (
            <SegmentedControl
              name="lesion-side"
              label={t('derm.fields.side')}
              value={side === 'none' ? null : side}
              onChange={(value) => setSide(value ?? 'none')}
              options={(['right', 'midline', 'left'] as const).map((s) => ({ value: s, label: t(`derm.sides.${s}`) }))}
              allowDeselect
            />
          )}
        </div>
        <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
          <Select name="derm-lesion_type" label={t('derm.fields.lesion_type')} required placeholder={t('derm.lesion.choose_type')} options={LESION_TYPES.map((v) => ({ value: v, label: t(`derm.types.${v}`) }))} value={type} onChange={(e) => setType(e.target.value)} />
          <Input name="derm-size_mm" type="number" inputMode="decimal" min={0.1} max={999.9} step={0.1} label={t('derm.fields.size_mm')} value={size} onChange={(e) => setSize(e.target.value)} />
          <Select name="derm-colour" label={t('derm.fields.colour')} options={options(COLOURS, 'derm.colours')} value={colour} onChange={(e) => setColour(e.target.value)} />
          <Select name="derm-border" label={t('derm.fields.border')} options={options(BORDERS, 'derm.borders')} value={border} onChange={(e) => setBorder(e.target.value)} />
          <Select name="derm-distribution" label={t('derm.fields.distribution')} options={options(DISTRIBUTIONS, 'derm.distributions')} value={distribution} onChange={(e) => setDistribution(e.target.value)} />
        </div>
        <SuggestedTextarea suggestions="derm_notes" name="derm-note" label={t('derm.fields.note')} value={note} maxLength={1000} onValueChange={setNote} />
        {lesion && (
          <>
            <div className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2 sm:items-end">
              <SegmentedControl
                name="lesion-status"
                label={t('derm.fields.status')}
                value={status}
                onChange={(value) => value && setStatus(value)}
                options={STATUSES.map((s) => ({ value: s, label: t(`derm.statuses.${s}`) }))}
              />
              {status !== 'active' && <Input name="derm-status_on" type="date" label={t('derm.fields.status_on')} value={statusOn} max={localToday()} onChange={(e) => setStatusOn(e.target.value)} />}
            </div>
            <div className="space-y-ds-1">
              <Toggle name="clinical-concern" label={t('derm.fields.clinical_concern')} checked={concern} onChange={setConcern} />
              <p className="text-sm text-text-secondary">{t('derm.lesion.concern_hint')}</p>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

export default LesionDialog;
