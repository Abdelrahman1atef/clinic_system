import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as documentsApi from '../../api/documents';
import { usePermissions } from '../../hooks/usePermissions';
import { DocumentUploadDialog } from './DocumentUploadDialog';
import { DocumentViewer } from './DocumentViewer';
import { useDocumentsRefresh } from './documents-refresh';
import { Button, Card, EmptyState } from '../ui';

export interface EncounterDocumentsCardProps {
  patientId: string;
  encounterId: string;
  encounterStatus: string;
}

/** Contract: contracts/ui.md § ToothDocumentsCard / EncounterDocumentsCard (US4). */
export function EncounterDocumentsCard({ patientId, encounterId, encounterStatus }: EncounterDocumentsCardProps) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const canRead = can('documents', 'read');
  const canUpload = can('documents', 'upload');

  const [items, setItems] = useState<documentsApi.DocumentDto[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [viewerId, setViewerId] = useState<string | null>(null);
  const { version, bump } = useDocumentsRefresh();

  const load = useCallback(() => {
    if (!canRead) return;
    documentsApi.list(patientId, { encounter_id: encounterId }).then((res) => setItems(res.items));
  }, [canRead, patientId, encounterId]);

  useEffect(() => {
    load();
  }, [load, version]);

  if (!canRead && !canUpload) return null;

  return (
    <Card title={t('encounter.documents.title')}>
      <div className="md:col-span-2 flex flex-col gap-ds-3">
        {canUpload && encounterStatus !== 'cancelled' && (
          <div className="flex justify-end">
            <Button type="button" size="sm" onClick={() => setUploadOpen(true)}>
              {t('encounter.documents.upload')}
            </Button>
          </div>
        )}

        {canRead && items.length === 0 && <EmptyState title={t('encounter.documents.empty')} className="py-ds-4" />}

        {canRead && items.length > 0 && (
          <ul className="space-y-ds-2">
            {items.map((doc) => (
              <li key={doc.id}>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-primary hover:underline"
                  onClick={() => setViewerId(doc.id)}
                >
                  {doc.title || doc.file_name}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {canUpload && (
        <DocumentUploadDialog
          open={uploadOpen}
          onClose={() => setUploadOpen(false)}
          onUploaded={() => {
            // 013 B012-1: refresh only — the dialog closes itself once every file has succeeded.
            bump();
          }}
          patientId={patientId}
          encounterId={encounterId}
        />
      )}

      {canRead && <DocumentViewer documentId={viewerId} onClose={() => setViewerId(null)} onChanged={() => bump()} />}
    </Card>
  );
}

export default EncounterDocumentsCard;
