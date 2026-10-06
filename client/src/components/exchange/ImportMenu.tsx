import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Upload } from 'lucide-react';
import { Alert } from '../ui';
import { FileTrigger } from '../ui/FileTrigger';
import { usePermissions } from '../../hooks/usePermissions';
import { importPreview, type ImportPreview } from '../../api/exchange';
import { isApiError } from '../../api/client';
import { ImportPreviewDialog } from './ImportPreviewDialog';

export interface ImportMenuProps {
  patientId: string;
}

/**
 * 021 US14 (clinical_exchange) FR-091: one click opens the file picker directly (no intermediate dialog), then
 * the preview dialog opens on a successful upload. Hidden without `clinical_data:import`.
 */
export const ImportMenu = ({ patientId }: ImportMenuProps) => {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!can('clinical_data', 'import')) return null;

  const handleFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      setPreview(await importPreview(patientId, file));
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <FileTrigger name="clinical_import_file" accept="application/json" onFiles={(files) => void handleFiles(files)} disabled={busy}>
        <Upload className="h-4 w-4" aria-hidden="true" />
        {t('exchange.import.trigger')}
      </FileTrigger>
      {error && <Alert variant="error">{error}</Alert>}
      {preview && <ImportPreviewDialog preview={preview} patientId={patientId} onClose={() => setPreview(null)} onApplied={() => setPreview(null)} />}
    </>
  );
};

export default ImportMenu;
