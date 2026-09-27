import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as documentsApi from '../../api/documents';
import { usePermissions } from '../../hooks/usePermissions';
import { DocumentUploadDialog } from './DocumentUploadDialog';
import { DocumentViewer } from './DocumentViewer';
import type { LabelMode } from '../dental/teeth';
import { useDocumentsRefresh } from './documents-refresh';
import { Badge, Button, Card, EmptyState } from '../ui';

export interface ToothDocumentsCardProps {
  patientId: string;
  toothNumber: number;
  labelMode?: LabelMode;
  /** 013 B012-2: the in-progress visit the chart was opened from — uploads are linked to it. */
  encounterId?: string;
}

/** Contract: contracts/ui.md § ToothDocumentsCard / EncounterDocumentsCard (US6, research R15). */
export function ToothDocumentsCard({ patientId, toothNumber, labelMode, encounterId }: ToothDocumentsCardProps) {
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
    documentsApi.list(patientId, { tooth: toothNumber }).then((res) => setItems(res.items));
  }, [canRead, patientId, toothNumber]);

  useEffect(() => {
    load();
  }, [load, version]);

  if (!canRead && !canUpload) return null;

  return (
    <Card title={t('dental.tooth_documents.title')}>
      <div className="md:col-span-2 flex flex-col gap-ds-3">
        {canUpload && (
          <div className="flex justify-end">
            <Button type="button" size="sm" onClick={() => setUploadOpen(true)}>
              {t('dental.tooth_documents.upload')}
            </Button>
          </div>
        )}

        {canRead && items.length === 0 && <EmptyState title={t('dental.tooth_documents.empty')} className="py-ds-4" />}

        {canRead && items.length > 0 && (
          <ul className="space-y-ds-2">
            {items.map((doc) => (
              <li key={doc.id}>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="!px-0 !py-0 h-auto text-md font-normal text-primary hover:underline"
                  onClick={() => setViewerId(doc.id)}
                >
                  <Badge variant="info" className="me-ds-2">{t(`documents.categories.${doc.category}`)}</Badge>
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
          defaultCategory="xray"
          defaultTeeth={[toothNumber]}
          labelMode={labelMode}
        />
      )}

      {canRead && <DocumentViewer documentId={viewerId} onClose={() => setViewerId(null)} onChanged={() => bump()} labelMode={labelMode} />}
    </Card>
  );
}

export default ToothDocumentsCard;
