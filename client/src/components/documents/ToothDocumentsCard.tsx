import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as documentsApi from '../../api/documents';
import { usePermissions } from '../../hooks/usePermissions';
import { DocumentUploadDialog } from './DocumentUploadDialog';
import { DocumentViewer } from './DocumentViewer';
import type { LabelMode } from '../dental/teeth';
import { useDocumentsRefresh } from './documents-refresh';
import { ACCEPT } from './documents';
import { RecordListItem, Badge, Button, Card, EmptyState, FileTrigger } from '../ui';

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
  // 014 P5 (S012-13): the upload button opens the file picker; the dialog opens with the chosen files.
  const [upload, setUpload] = useState<{ open: boolean; files?: File[] }>({ open: false });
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
        {canRead && items.length === 0 && <EmptyState title={t('dental.tooth_documents.empty')} className="py-ds-4" />}

        {canRead && items.length > 0 && (
          <ul className="space-y-ds-2">
            {items.map((doc) => (
              <RecordListItem key={doc.id}>
                <Button data-row-details
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="!px-0 !py-0 h-auto text-md font-normal text-primary hover:underline"
                  onClick={() => setViewerId(doc.id)}
                >
                  <Badge variant="info" className="me-ds-2">{t(`documents.categories.${doc.category}`)}</Badge>
                  {doc.title || doc.file_name}
                </Button>
              </RecordListItem>
            ))}
          </ul>
        )}

        {canUpload && (
          <div className="flex justify-end">
            <FileTrigger name="tooth-documents-upload" size="sm" variant="primary" accept={ACCEPT} multiple onFiles={(files) => setUpload({ open: true, files })}>
              {t('dental.tooth_documents.upload')}
            </FileTrigger>
          </div>
        )}
      </div>

      {canUpload && (
        <DocumentUploadDialog
          open={upload.open}
          initialFiles={upload.files}
          onClose={() => setUpload({ open: false })}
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
