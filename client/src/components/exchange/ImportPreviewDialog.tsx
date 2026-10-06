import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Checkbox, Modal } from '../ui';
import { applyImport, discardImport, type ImportPreview } from '../../api/exchange';
import { isApiError } from '../../api/client';

export interface ImportPreviewDialogProps {
  preview: ImportPreview;
  patientId: string;
  onClose: () => void;
  onApplied: (result: ImportPreview) => void;
}

/** 021 US14 (clinical_exchange) FR-091: pick which previewed items to apply; confirm a patient mismatch first. */
export const ImportPreviewDialog = ({ preview, onClose, onApplied }: ImportPreviewDialogProps) => {
  const { t } = useTranslation();
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [mismatchConfirmed, setMismatchConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const canApply = !busy && (!preview.patient_mismatch || mismatchConfirmed);

  const handleApply = async () => {
    setBusy(true);
    setError(null);
    try {
      const itemIds = preview.items.filter((i) => i.mappable && checked.has(i.id)).map((i) => i.id);
      const result = await applyImport(preview.id, {
        item_ids: itemIds,
        ...(preview.patient_mismatch ? { confirm_mismatch: mismatchConfirmed } : {}),
      });
      onApplied(result);
      onClose();
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await discardImport(preview.id);
      onApplied(result);
      onClose();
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
      title={t('exchange.import.title')}
      footer={
        <>
          <Button variant="secondary" onClick={() => void handleDiscard()} isLoading={busy}>
            {t('exchange.import.discard')}
          </Button>
          <Button onClick={() => void handleApply()} disabled={!canApply} isLoading={busy}>
            {t('exchange.import.apply')}
          </Button>
        </>
      }
    >
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {preview.patient_mismatch && (
        <Alert variant="warning" className="mb-ds-4">
          {t('exchange.import.mismatch')}
        </Alert>
      )}
      <ul className="flex flex-col gap-ds-2">
        {preview.items.map((item) => (
          <li key={item.id} className="flex flex-col gap-ds-1">
            {item.mappable ? (
              <Checkbox label={item.summary} checked={checked.has(item.id)} onChange={() => toggle(item.id)} />
            ) : (
              <div>
                <span className="block text-md text-text">{item.summary}</span>
                <span className="block text-sm text-text-secondary">{item.reason}</span>
              </div>
            )}
          </li>
        ))}
      </ul>
      {preview.patient_mismatch && (
        <div className="mt-ds-4">
          <Checkbox
            label={t('exchange.import.confirm_mismatch')}
            checked={mismatchConfirmed}
            onChange={(e) => setMismatchConfirmed(e.target.checked)}
          />
        </div>
      )}
    </Modal>
  );
};

export default ImportPreviewDialog;
