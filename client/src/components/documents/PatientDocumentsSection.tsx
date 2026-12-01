import { useCallback, useEffect, useState } from 'react';
import { Archive, ArchiveRestore, Download, Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as documentsApi from '../../api/documents';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { canArchive, downloadDocument, fileTypeLabel, formatSize, formatTeeth } from './documents';
import { DocumentEditDialog } from './DocumentEditDialog';
import { useDocumentsRefresh } from './documents-refresh';
import { useToothLabelMode } from '../../hooks/useToothLabelMode';
import { DocumentUploadDialog } from './DocumentUploadDialog';
import { DocumentViewer } from './DocumentViewer';
import { useArchiveWithUndo } from './useArchiveWithUndo';
import type { LabelMode } from '../dental/teeth';
import {
  Alert,
  Badge,
  Button,
  DetailCard,
  EmptyState,
  FilterBar,
  FilterBarItem,
  Pagination,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Toggle,
} from '../ui';
import { NotInPlanNotice } from '../plan/NotInPlanNotice';
import { dateLocale } from '../../utils/date';

const PAGE_SIZE = 20;

export interface PatientDocumentsSectionProps {
  patientId: string;
  labelMode?: LabelMode;
  /** Notified after an upload, edit, archive or restore so the caller can refresh its own view (e.g. the timeline). */
  onChanged?: () => void;
}

export function PatientDocumentsSection({ patientId, labelMode: labelModeProp, onChanged }: PatientDocumentsSectionProps) {
  const { t, i18n } = useTranslation();
  // 013 B012-6: teeth follow the chart's notation unless the caller says otherwise.
  const [storedMode] = useToothLabelMode();
  const labelMode = labelModeProp ?? storedMode;
  // 013 B012-7: one signal with the timeline, the tooth card and the viewers.
  const { version, bump } = useDocumentsRefresh();
  const { can } = usePermissions();
  const { user } = useAuth();
  const canRead = can('documents', 'read');
  const canUpload = can('documents', 'upload');

  const [uploadOpen, setUploadOpen] = useState(false);
  const [viewerId, setViewerId] = useState<string | null>(null);
  // 014 P5 (S012-7): *Edit* straight from the row.
  const [editDoc, setEditDoc] = useState<documentsApi.DocumentDto | null>(null);
  const canEdit = canRead && canUpload;

  const download = async (doc: documentsApi.DocumentDto) => {
    try {
      await downloadDocument(doc);
    } catch (err) {
      setError(isApiError(err) ? err.message : t('errors.unexpected'));
    }
  };
  const [category, setCategory] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [list, setList] = useState<documentsApi.DocumentList | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!canRead) return;
    documentsApi
      .list(patientId, {
        category: (category || undefined) as documentsApi.DocumentCategory | undefined,
        archived: showArchived ? 'include' : 'exclude',
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      })
      .then(setList)
      .catch((err: unknown) => setError(isApiError(err) ? err.message : null));
  }, [canRead, patientId, category, showArchived, page]);

  const { archive, restore } = useArchiveWithUndo(() => {
    bump();
    onChanged?.();
  });

  useEffect(() => {
    load();
  }, [load, version]);

  if (!canRead && !canUpload) return null;


  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language));

  return (
    <DetailCard
      title={t('documents.title')}
      actions={
        canUpload && (
          <Button type="button" size="sm" onClick={() => setUploadOpen(true)}>
            {t('documents.upload')}
          </Button>
        )
      }
    >
      <NotInPlanNotice module="core.documents" className="mb-ds-3" />
      {error && <Alert variant="error">{error}</Alert>}
      {!canRead && canUpload && <Alert variant="info">{t('documents.upload_only_note')}</Alert>}

      {canRead && (
        <>
          <FilterBar className="mb-ds-4 items-end border-b border-border pb-ds-4">
            <FilterBarItem>
              <Select
                name="documents-category"
                label={t('documents.filters.category')}
                placeholder={t('documents.filters.all_categories')}
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setPage(1);
                }}
                options={documentsApi.DOCUMENT_CATEGORIES.map((c) => ({ value: c, label: t(`documents.categories.${c}`) }))}
              />
            </FilterBarItem>
            <FilterBarItem>
              <Toggle
                checked={showArchived}
                onChange={(v) => {
                  setShowArchived(v);
                  setPage(1);
                }}
                label={t('documents.filters.show_archived')}
              />
            </FilterBarItem>
          </FilterBar>

          {list && list.items.length === 0 && <EmptyState title={t('documents.empty')} />}

          {list && list.items.length > 0 && (
            <Table rowOffset={(page - 1) * PAGE_SIZE}>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>{t('documents.columns.category')}</TableHeaderCell>
                  <TableHeaderCell>{t('documents.columns.name')}</TableHeaderCell>
                  <TableHeaderCell>{t('documents.columns.type')}</TableHeaderCell>
                  <TableHeaderCell>{t('documents.columns.teeth')}</TableHeaderCell>
                  <TableHeaderCell>{t('documents.columns.size')}</TableHeaderCell>
                  <TableHeaderCell>{t('documents.columns.date')}</TableHeaderCell>
                  <TableHeaderCell>{t('documents.columns.uploaded_by')}</TableHeaderCell>
                  <TableHeaderCell><span className="sr-only">{t('common.actions')}</span></TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {list.items.map((doc) => (
                  <TableRow openOnClick key={doc.id}>
                    <TableCell>
                      <Badge variant="info">{t(`documents.categories.${doc.category}`)}</Badge>
                      {doc.is_private && <Badge variant="warning">{t('documents.viewer.private')}</Badge>}
                      {doc.archived_at && <Badge variant="neutral">{t('documents.viewer.archived')}</Badge>}
                    </TableCell>
                    <TableCell><Button data-row-details variant="ghost" size="sm" onClick={() => setViewerId(doc.id)}>{doc.title || doc.file_name}</Button></TableCell>
                    <TableCell>{fileTypeLabel(doc.mime_type)}</TableCell>
                    <TableCell><span dir="ltr">{formatTeeth(doc.tooth_numbers, labelMode) || '—'}</span></TableCell>
                    <TableCell>{formatSize(doc.file_size, i18n.language)}</TableCell>
                    <TableCell>{dateFmt(doc.created_at)}</TableCell>
                    <TableCell>{`${doc.uploader.first_name} ${doc.uploader.last_name}`}</TableCell>
                    {/* 014 P5 (S012-4 / S012-7): act on the row without opening the viewer. */}
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-end gap-ds-1">
                        <Button variant="ghost" size="sm" iconOnly aria-label={`${t('documents.actions.download')}: ${doc.title || doc.file_name}`} onClick={() => void download(doc)}>
                          <Download className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        {canEdit && !doc.archived_at && (
                          <Button variant="ghost" size="sm" iconOnly aria-label={`${t('documents.actions.edit')}: ${doc.title || doc.file_name}`} onClick={() => setEditDoc(doc)}>
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        )}
                        {canArchive(user, doc, can) && !doc.archived_at && (
                          <Button variant="ghost" size="sm" iconOnly aria-label={`${t('documents.actions.archive')}: ${doc.title || doc.file_name}`} onClick={() => void archive(doc)}>
                            <Archive className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        )}
                        {canArchive(user, doc, can) && doc.archived_at && (
                          <Button variant="ghost" size="sm" iconOnly aria-label={`${t('documents.restore')}: ${doc.title || doc.file_name}`} onClick={() => void restore(doc)}>
                            <ArchiveRestore className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          {list && list.total > PAGE_SIZE && (
            <Pagination page={page} pageCount={Math.ceil(list.total / PAGE_SIZE)} onChange={setPage} />
          )}
        </>
      )}

      {canUpload && (
        <DocumentUploadDialog
          open={uploadOpen}
          onClose={() => setUploadOpen(false)}
          onUploaded={() => {
            // 013 B012-1: refresh only — the dialog closes itself once every file has succeeded.
            bump();
            onChanged?.();
          }}
          patientId={patientId}
          labelMode={labelMode}
        />
      )}

      {canRead && (
        <DocumentViewer
          documentId={viewerId}
          onClose={() => setViewerId(null)}
          onChanged={() => {
            bump();
            onChanged?.();
          }}
          labelMode={labelMode}
          siblings={list?.items.map((d) => d.id)}
          onNavigate={setViewerId}
        />
      )}

      {editDoc && (
        <DocumentEditDialog
          open
          document={editDoc}
          labelMode={labelMode}
          onClose={() => setEditDoc(null)}
          onSaved={() => {
            setEditDoc(null);
            bump();
            onChanged?.();
          }}
        />
      )}
    </DetailCard>
  );
}
