import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as documentsApi from '../../api/documents';
import { usePermissions } from '../../hooks/usePermissions';
import { DocumentUploadDialog } from './DocumentUploadDialog';
import { DocumentViewer } from './DocumentViewer';
import { useDocumentsRefresh } from './documents-refresh';
import { ACCEPT } from './documents';
import { RecordListItem, Button, Card, EmptyState, FileTrigger } from '../ui';

export interface EncounterDocumentsCardProps {
  patientId: string;
  encounterId: string;
  encounterStatus: string;
  /** 014 P5 (S012-10): files picked with *Attach document* in the visit header — the upload dialog opens with them. */
  attachFiles?: File[] | null;
  onAttachHandled?: () => void;
  /** 018: the visit summary lists the documents — called with the list after every load. */
  onLoaded?: (docs: documentsApi.DocumentDto[]) => void;
}

/** Contract: contracts/ui.md § ToothDocumentsCard / EncounterDocumentsCard (US4). */
export function EncounterDocumentsCard({ patientId, encounterId, encounterStatus, attachFiles, onAttachHandled, onLoaded }: EncounterDocumentsCardProps) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const canRead = can('documents', 'read');
  const canUpload = can('documents', 'upload');

  const [items, setItems] = useState<documentsApi.DocumentDto[]>([]);
  const [upload, setUpload] = useState<{ open: boolean; files?: File[] }>({ open: false });

  useEffect(() => {
    if (!attachFiles?.length) return;
    setUpload({ open: true, files: attachFiles });
    onAttachHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachFiles]);
  const [viewerId, setViewerId] = useState<string | null>(null);
  const { version, bump } = useDocumentsRefresh();

  const load = useCallback(() => {
    if (!canRead) return;
    documentsApi.list(patientId, { encounter_id: encounterId }).then((res) => {
      setItems(res.items);
      onLoaded?.(res.items);
    });
    // `onLoaded` is a plain callback: a new identity must not reload the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
            <FileTrigger name="encounter-documents-upload" size="sm" variant="primary" accept={ACCEPT} multiple onFiles={(files) => setUpload({ open: true, files })}>
              {t('encounter.documents.upload')}
            </FileTrigger>
          </div>
        )}

        {canRead && items.length === 0 && <EmptyState title={t('encounter.documents.empty')} className="py-ds-4" />}

        {canRead && items.length > 0 && (
          <ul className="space-y-ds-2">
            {items.map((doc) => (
              <RecordListItem key={doc.id}>
                <Button data-row-details
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-primary hover:underline"
                  onClick={() => setViewerId(doc.id)}
                >
                  {doc.title || doc.file_name}
                </Button>
              </RecordListItem>
            ))}
          </ul>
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
        />
      )}

      {canRead && <DocumentViewer documentId={viewerId} onClose={() => setViewerId(null)} onChanged={() => bump()} />}
    </Card>
  );
}

export default EncounterDocumentsCard;
