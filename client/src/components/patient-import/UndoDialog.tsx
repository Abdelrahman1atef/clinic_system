import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as patientImportsApi from '../../api/patient-imports';
import { isApiError } from '../../api/client';
import { Alert, Button, Modal, useToast } from '../ui';

export interface UndoDialogProps {
  /** The import to undo, or `null` when the dialog is closed. */
  importId: string | null;
  onClose: () => void;
  /** Called once the undo succeeds (the caller refreshes the history and the result). */
  onUndone: (result: { import: patientImportsApi.PatientImportSummary; kept: patientImportsApi.KeptPatient[] }) => void;
}

/**
 * 026 US5 (FR-049, contracts/ui.md *History* row action *Undo*): a confirm step, then the kept patients with their
 * reasons — *Removes untouched patients; patients with activity are kept*.
 */
export function UndoDialog({ importId, onClose, onUndone }: UndoDialogProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kept, setKept] = useState<patientImportsApi.KeptPatient[] | null>(null);

  useEffect(() => {
    setKept(null);
    setError(null);
  }, [importId]);

  const confirm = async () => {
    if (!importId) return;
    setBusy(true);
    setError(null);
    try {
      const result = await patientImportsApi.undo(importId);
      setKept(result.kept);
      toast.show({ variant: 'success', message: t('patient_import.undo.done', { removed: result.import.removed_count, kept: result.kept.length }) });
      onUndone(result);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={importId !== null}
      onClose={onClose}
      title={t('patient_import.undo.title')}
      size="sm"
      footer={
        kept ? (
          <Button onClick={onClose}>{t('common.close')}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={() => void confirm()} isLoading={busy}>
              {t('patient_import.undo.confirm')}
            </Button>
          </>
        )
      }
    >
      {error && <Alert variant="error" className="mb-ds-3">{error}</Alert>}
      {kept ? (
        kept.length === 0 ? (
          <p className="text-text-secondary">{t('patient_import.undo.all_removed')}</p>
        ) : (
          <ul className="space-y-ds-2">
            {kept.map((k) => (
              <li key={k.patient_id} data-testid={`kept-${k.patient_id}`}>
                <span className="font-medium">{k.name}</span> <span dir="ltr" className="tabular-nums text-text-secondary">{k.patient_number}</span>
                {' — '}
                {k.reasons.map((r) => t(`patient_import.kept_reasons.${r}`, { defaultValue: r })).join(', ')}
              </li>
            ))}
          </ul>
        )
      ) : (
        <p className="text-text-secondary">{t('patient_import.undo.warning')}</p>
      )}
    </Modal>
  );
}

export default UndoDialog;
