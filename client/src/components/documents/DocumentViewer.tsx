import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as documentsApi from '../../api/documents';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { useToast } from '../ui';
import { canArchive, downloadDocument, formatSize, isPreviewable, formatTeeth } from './documents';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import type { LabelMode } from '../dental/teeth';
import { DocumentEditDialog } from './DocumentEditDialog';
import { Alert, Badge, Button, Modal, Skeleton } from '../ui';

export interface DocumentViewerProps {
  documentId: string | null;
  onClose: () => void;
  onChanged?: (doc: documentsApi.DocumentDto) => void;
  labelMode?: LabelMode;
  /** 014 P5 (S012-5): the ids of the list the viewer was opened from, in order — enables Previous / Next. */
  siblings?: readonly string[];
  onNavigate?: (id: string) => void;
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);


export function DocumentViewer({ documentId, onClose, onChanged, labelMode: labelModeProp, siblings, onNavigate }: DocumentViewerProps) {
  // 013 B012-6: teeth follow the chart's notation unless the caller says otherwise.
  const [storedMode] = useToothLabelMode();
  const labelMode = labelModeProp ?? storedMode;
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { can } = usePermissions();
  const toast = useToast();
  const [doc, setDoc] = useState<documentsApi.DocumentDto | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmingArchive, setConfirmingArchive] = useState(false);

  useEffect(() => {
    let revoke: string | null = null;
    if (!documentId) {
      setDoc(null);
      setPreviewUrl(null);
      return;
    }
    setLoading(true);
    setError(null);
    documentsApi
      .get(documentId)
      .then(async (d) => {
        setDoc(d);
        if (isPreviewable(d.mime_type)) {
          const blob = await documentsApi.fetchFile(documentId, { inline: true });
          const url = URL.createObjectURL(blob);
          revoke = url;
          setPreviewUrl(url);
        }
      })
      .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.unexpected')))
      .finally(() => setLoading(false));

    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [documentId, t]);

  const index = documentId && siblings ? siblings.indexOf(documentId) : -1;
  const previousId = index > 0 ? siblings![index - 1] : null;
  const nextId = index >= 0 && index < siblings!.length - 1 ? siblings![index + 1] : null;

  // ←/→ move through the list (mirrored in Arabic); never while typing or while the edit dialog is open.
  useEffect(() => {
    if (!documentId || !onNavigate || editOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      const rtl = document.documentElement.dir === 'rtl';
      const forward = (e.key === 'ArrowRight') !== rtl;
      const target = forward ? nextId : previousId;
      if (target) {
        e.preventDefault();
        onNavigate(target);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [documentId, onNavigate, editOpen, nextId, previousId]);

  if (!documentId) return null;

  const canEdit = can('documents', 'read') && can('documents', 'upload');
  const archivable = doc ? canArchive(user, doc, can) : false;

  const handleDownload = async () => {
    if (!doc) return;
    try {
      await downloadDocument(doc);
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    }
  };

  const handleArchive = async () => {
    if (!doc) return;
    try {
      const updated = await documentsApi.archive(doc.id);
      setDoc(updated);
      setConfirmingArchive(false);
      onChanged?.(updated);
      toast.show({ variant: 'success', message: t('documents.toast.archived') });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    }
  };

  const handleRestore = async () => {
    if (!doc) return;
    try {
      const updated = await documentsApi.restore(doc.id);
      setDoc(updated);
      onChanged?.(updated);
      toast.show({ variant: 'success', message: t('documents.toast.restored') });
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    }
  };

  const footer = doc ? (
    <div className="flex flex-wrap justify-end gap-ds-2">
      {onNavigate && siblings && siblings.length > 1 && (
        <div className="me-auto flex gap-ds-2">
          <Button type="button" variant="ghost" disabled={!previousId} onClick={() => previousId && onNavigate(previousId)}>
            {t('documents.actions.previous')}
          </Button>
          <Button type="button" variant="ghost" disabled={!nextId} onClick={() => nextId && onNavigate(nextId)}>
            {t('documents.actions.next')}
          </Button>
        </div>
      )}
      <Button type="button" variant="secondary" onClick={handleDownload}>
        {t('documents.actions.download')}
      </Button>
      {canEdit && !doc.archived_at && (
        <Button type="button" variant="secondary" onClick={() => setEditOpen(true)}>
          {t('documents.actions.edit')}
        </Button>
      )}
      {archivable && !doc.archived_at && !confirmingArchive && (
        <Button type="button" variant="danger" onClick={() => setConfirmingArchive(true)}>
          {t('documents.actions.archive')}
        </Button>
      )}
      {archivable && !doc.archived_at && confirmingArchive && (
        <>
          <span className="self-center text-sm text-text-secondary">{t('documents.confirm_archive')}</span>
          <Button type="button" variant="secondary" onClick={() => setConfirmingArchive(false)}>
            {t('documents.actions.cancel')}
          </Button>
          <Button type="button" variant="danger" onClick={handleArchive}>
            {t('documents.actions.archive')}
          </Button>
        </>
      )}
      {archivable && doc.archived_at && (
        <Button type="button" variant="secondary" onClick={handleRestore}>
          {t('documents.actions.restore')}
        </Button>
      )}
    </div>
  ) : null;

  return (
    <>
      <Modal open={!!documentId} onClose={onClose} title={t('documents.viewer.title')} size="lg" footer={footer}>
        {loading && <Skeleton className="h-64 w-full" />}
        {error && <Alert variant="error">{error}</Alert>}
        {doc && (
          <div className="flex flex-col gap-ds-4">
            {isPreviewable(doc.mime_type) && previewUrl ? (
              doc.mime_type === 'application/pdf' ? (
                <iframe title={doc.file_name} src={previewUrl} className="h-[70vh] w-full rounded-md border border-border" />
              ) : (
                <img src={previewUrl} alt={doc.file_name} className="mx-auto max-h-[70vh] w-auto rounded-md" />
              )
            ) : (
              <Alert variant="info">{t('documents.not_previewable')}</Alert>
            )}

            <dl className="grid gap-ds-3 md:grid-cols-2">
              <div>
                <dt className="text-[12px] font-semibold text-text-secondary">{t('documents.viewer.category')}</dt>
                <dd>{t(`documents.categories.${doc.category}`)}</dd>
              </div>
              {doc.title && (
                <div>
                  <dt className="text-[12px] font-semibold text-text-secondary">{t('documents.upload_dialog.file_title')}</dt>
                  <dd>{doc.title}</dd>
                </div>
              )}
              <div>
                <dt className="text-[12px] font-semibold text-text-secondary">{t('documents.viewer.file_name')}</dt>
                <dd dir="ltr">{doc.file_name}</dd>
              </div>
              <div>
                <dt className="text-[12px] font-semibold text-text-secondary">{t('documents.viewer.size')}</dt>
                <dd>{formatSize(doc.file_size, i18n.language)}</dd>
              </div>
              <div>
                <dd>
                  {t('documents.viewer.uploaded', {
                    date: new Date(doc.created_at).toLocaleDateString(i18n.language === 'ar' ? 'ar-SA' : 'en-GB'),
                    name: `${doc.uploader.first_name} ${doc.uploader.last_name}`,
                  })}
                </dd>
              </div>
              {doc.encounter && (
                <div>
                  <dt className="text-[12px] font-semibold text-text-secondary">{t('documents.viewer.visit')}</dt>
                  <dd>{doc.encounter.encounter_number}</dd>
                </div>
              )}
              {doc.tooth_numbers.length > 0 && (
                <div>
                  <dt className="text-[12px] font-semibold text-text-secondary">{t('documents.viewer.teeth')}</dt>
                  <dd dir="ltr">{formatTeeth(doc.tooth_numbers, labelMode)}</dd>
                </div>
              )}
              <div className="flex gap-ds-2">
                {doc.is_private && <Badge variant="warning">{t('documents.viewer.private')}</Badge>}
                {doc.archived_at && <Badge variant="neutral">{t('documents.viewer.archived')}</Badge>}
              </div>
            </dl>
          </div>
        )}
      </Modal>

      {doc && (
        <DocumentEditDialog
          open={editOpen}
          onClose={() => setEditOpen(false)}
          document={doc}
          labelMode={labelMode}
          onSaved={(updated) => {
            setDoc(updated);
            setEditOpen(false);
            onChanged?.(updated);
          }}
        />
      )}
    </>
  );
}
