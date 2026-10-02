import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal, Select, SegmentedControl } from '../ui';
import {
  PERIO_PROBING_ORDERS, PERIO_SEGMENTS, setPreference, usePreference,
  type PerioDirection, type PerioProbingOrder, type PerioProbingStep, type PerioSegment,
} from '../../preferences/store';
import { probingOrder } from './metrics';

export interface PerioOrderDialogProps {
  open: boolean;
  onClose: () => void;
}

/** The default custom order equals the `standard` sequence, so starting "Custom" from scratch is never empty. */
const DEFAULT_CUSTOM: PerioProbingStep[] = [
  { segment: 'ur_b', direction: 'dm' },
  { segment: 'ul_b', direction: 'md' },
  { segment: 'ul_o', direction: 'dm' },
  { segment: 'ur_o', direction: 'md' },
  { segment: 'll_o', direction: 'dm' },
  { segment: 'lr_o', direction: 'md' },
  { segment: 'lr_b', direction: 'dm' },
  { segment: 'll_b', direction: 'md' },
];

/**
 * Spec §10 FR-064 (021 US10, research R19): the probing order the grid follows — standard, Bern, right-to-left,
 * or a custom order of the eight quadrant/side segments, each with a direction. Remembered per user (`perio_probing_order`
 * / `perio_probing_custom`, §6 rule 9).
 */
export function PerioOrderDialog({ open, onClose }: PerioOrderDialogProps) {
  const { t } = useTranslation();
  const savedKind = usePreference('perio_probing_order');
  const savedCustom = usePreference('perio_probing_custom');
  const [kind, setKind] = useState<PerioProbingOrder>(savedKind);
  const [custom, setCustom] = useState<PerioProbingStep[]>(savedCustom && savedCustom.length === 8 ? savedCustom : DEFAULT_CUSTOM);
  // Re-reads the saved choice each time the dialog opens, without an effect (React's "adjusting state during
  // render" pattern): a plain state write during render, guarded so it only fires on the open transition.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setKind(savedKind);
      setCustom(savedCustom && savedCustom.length === 8 ? savedCustom : DEFAULT_CUSTOM);
    }
  }

  const usedSegments = new Set(custom.map((s) => s.segment));
  const duplicate = usedSegments.size !== custom.length;

  const setSegmentAt = (position: number, segment: PerioSegment) =>
    setCustom((prev) => prev.map((step, i) => (i === position ? { ...step, segment } : step)));
  const setDirectionAt = (position: number, direction: PerioDirection) =>
    setCustom((prev) => prev.map((step, i) => (i === position ? { ...step, direction } : step)));

  const save = () => {
    setPreference('perio_probing_order', kind);
    if (kind === 'custom') setPreference('perio_probing_custom', custom);
    onClose();
  };

  const customValid = kind !== 'custom' || (!duplicate && probingOrder('custom', custom) !== null);

  return (
    <Modal open={open} onClose={onClose} title={t('perio.order.title')} size="md">
      <div className="space-y-ds-4 p-ds-4">
        <Select
          name="perio-order-kind"
          label={t('perio.order.kind')}
          value={kind}
          options={PERIO_PROBING_ORDERS.map((value) => ({ value, label: t(`perio.order.${value}`) }))}
          onChange={(e) => setKind(e.target.value as PerioProbingOrder)}
        />
        {kind === 'custom' && (
          <div className="space-y-ds-3">
            <p className="text-sm text-text-secondary">{t('perio.order.custom_hint')}</p>
            {duplicate && <Alert variant="error">{t('perio.order.custom_duplicate')}</Alert>}
            {custom.map((step, position) => (
              <div key={position} className="flex items-center gap-ds-3">
                <span className="w-6 text-sm text-text-faint">{position + 1}</span>
                <Select
                  name={`perio-order-segment-${position}`}
                  label={t('perio.order.segment_at', { position: position + 1 })}
                  value={step.segment}
                  options={PERIO_SEGMENTS.map((value) => ({ value, label: t(`perio.order.segment.${value}`) }))}
                  onChange={(e) => setSegmentAt(position, e.target.value as PerioSegment)}
                />
                <SegmentedControl<PerioDirection>
                  name={`perio-order-direction-${position}`}
                  aria-label={t('perio.order.direction')}
                  options={[
                    { value: 'md', label: t('perio.order.md') },
                    { value: 'dm', label: t('perio.order.dm') },
                  ]}
                  value={step.direction}
                  onChange={(value) => value && setDirectionAt(position, value)}
                />
              </div>
            ))}
          </div>
        )}
        <div className="flex justify-end gap-ds-2 border-t border-border pt-ds-4">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="button" size="sm" disabled={!customValid} onClick={save}>{t('common.save')}</Button>
        </div>
      </div>
    </Modal>
  );
}

export default PerioOrderDialog;
