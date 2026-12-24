import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { History, ImagePlus } from 'lucide-react';
import * as encountersApi from '../../api/encounters';
import * as coverageApi from '../../api/coverage';
import { personNames } from '../../utils/names';
import { usePermissions } from '../../hooks/usePermissions';
import { hubPath } from '../patients/hub/hubTabs';
import { DocumentUploadDialog } from '../documents/DocumentUploadDialog';
import { useDocumentsRefresh } from '../documents/documents-refresh';
import { ACCEPT } from '../documents/documents';
import { Badge, Button, Card, EmptyState, FileTrigger, Skeleton, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow, type BadgeVariant } from '../ui';
import { dateLocale } from '../../utils/date';
import { EditedMark } from './EditedMark';
import { DocumentsMenu } from '../visit-documents/DocumentsMenu';
import { VisitDocumentDialogs, type VisitDocumentTarget } from '../visit-documents/VisitDocumentDialogs';

const STATUS_VARIANT: Record<encountersApi.EncounterStatus, BadgeVariant> = { in_progress: 'info', completed: 'success', cancelled: 'danger' };
/** Owner 2026-10-23: every visit, a page at a time (the 037 fold to two rows is gone — the list is its own section now). */
const PAGE = 20;

/** This visit first, the rest in the server's order (newest first). */
const currentFirst = (rows: encountersApi.EncounterListItem[], currentId: string) => [
  ...rows.filter((row) => row.id === currentId),
  ...rows.filter((row) => row.id !== currentId),
];

/** The saved values of the visit on screen: its row follows them (the list is fetched once, so without this the row stays as it was when the page opened). */
export interface LiveVisit {
  chief_complaint: string | null;
  status: encountersApi.EncounterStatus;
  /** Live findings and services not cancelled - what the step bar counts. */
  diagnoses: number;
  procedures: number;
}

export interface PatientVisitHistoryProps {
  patientId: string;
  currentId: string;
  active?: boolean;
  /**
   * Clinic tester note 2026-11-05: the visit's own row showed no complaint and 0 findings and services while the step bar showed 1 and 2 - the list is fetched
   * when the patient changes only. The page passes the visit's saved values (already in its state: no extra request, none per keystroke) and the row uses them.
   */
  live?: LiveVisit;
  /** Presets the upload dialog's *Pick on chart* dentition. */
  patientDateOfBirth?: string | null;
  onCount?: (count: number) => void;
  statementAction?: ReactNode;
  restAvailable?: boolean;
}

/**
 * Reception walk 2026-10-19: the patient's visits — date, provider, complaint, how many findings and services — each opening
 * that visit; *All visits* opens the patient file's Visits tab. Owner 2026-10-23: a section of the visit's button bar, *Show
 * more* fetching the next page. Applies the reader's own scope, as the Visits list does.
 * 051 (MVP v1.49 §9 rule 16, owner decision D7): *Visits* — this visit too, first and marked *This visit* (a first visit read
 * "No earlier visits"); `onCount` reports every row the reader may see. A Documents Upload holder files a photo or an X-ray to
 * any visit that is not cancelled from its row (§16), without leaving the visit on screen.
 */
export function PatientVisitHistory({ patientId, currentId, active = false, live, patientDateOfBirth, onCount, statementAction, restAvailable = false }: PatientVisitHistoryProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const { bump } = useDocumentsRefresh();
  const [coverageResult, setCoverage] = useState<{ patientId: string; records: coverageApi.Coverage[] }>();
  const [rows, setRows] = useState<encountersApi.EncounterListItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [upload, setUpload] = useState<{ encounterId: string; files: File[] } | null>(null);
  // v1.63.14 (MVP §29 VD12): the *Documents* menu of a row opens that visit's document dialog.
  const [documentTarget, setDocumentTarget] = useState<VisitDocumentTarget | null>(null);
  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language), { timeZone: 'UTC' });
  const canUpload = can('documents', 'upload');

  const readCoverage = active && can('patients', 'read');
  useEffect(() => {
    if (!readCoverage) return;
    let current = true;
    void coverageApi.history(patientId).then(
      (records) => { if (current) setCoverage({ patientId, records }); },
      () => undefined,
    );
    return () => { current = false; };
  }, [patientId, readCoverage]);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setFailed(false);
    encountersApi
      .list({ patient_id: patientId, take: PAGE, summary: true })
      .then((res) => {
        if (cancelled) return;
        setRows(res.items);
        setTotal(res.total);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [patientId]);

  useEffect(() => {
    if (rows) onCount?.(total);
  }, [rows, total, onCount]);

  const loadMore = useCallback(async () => {
    if (!rows) return;
    setLoadingMore(true);
    try {
      const res = await encountersApi.list({ patient_id: patientId, skip: rows.length, take: PAGE, summary: true });
      setRows([...rows, ...res.items.filter((item) => !rows.some((row) => row.id === item.id))]);
      setTotal(res.total);
    } catch {
      setFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }, [rows, patientId]);

  // This visit's row reads the page's saved values; every other row is as the server listed it.
  const withLive = (row: encountersApi.EncounterListItem): encountersApi.EncounterListItem =>
    live && row.id === currentId
      ? { ...row, chief_complaint: live.chief_complaint, status: live.status, counts: { diagnoses: live.diagnoses, procedures: live.procedures } }
      : row;
  const coverage = readCoverage && coverageResult?.patientId === patientId ? coverageResult.records : undefined;
  const items = rows ? currentFirst(rows, currentId).map(withLive) : null;

  return (
    <Card
      title={t('encounter.history.title')}
      actions={
        <div className="flex flex-wrap items-center gap-ds-2">
          {statementAction}
          <Link to={hubPath(patientId, 'visits')} className="text-sm font-semibold text-primary hover:underline">
            {t('encounter.history.all')}
          </Link>
        </div>
      }
      data-testid="patient-visit-history"
    >
      {items === null && !failed ? (
        <Skeleton />
      ) : failed && !items?.length ? (
        <p className="text-sm text-text-secondary">{t('encounter.history.failed')}</p>
      ) : items!.length === 0 ? (
        <EmptyState icon={<History />} title={t('encounter.history.none')} className="py-ds-3" />
      ) : (
        <>
          {coverage && <p className="mb-ds-2 text-sm text-text-secondary">{t('coverage.history.day_precision')}</p>}
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>{t('encounters.date')}</TableHeaderCell>
                <TableHeaderCell>{t('encounters.provider')}</TableHeaderCell>
                <TableHeaderCell>{t('coverage.fields.file_type')}</TableHeaderCell>
                <TableHeaderCell>{t('encounter.chief_complaint')}</TableHeaderCell>
                <TableHeaderCell>{t('encounter.history.diagnoses_label')}</TableHeaderCell>
                <TableHeaderCell>{t('encounter.history.notes_label')}</TableHeaderCell>
                <TableHeaderCell>{t('common.actions')}</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items!.map((item) => {
                const day = item.encounter_date.slice(0, 10);
                const file = coverage?.find((record) => record.valid_from <= day && (!record.valid_to || day < record.valid_to));
                const summary = item.summary;
                return (
                  <TableRow openOnClick key={item.id} data-current={item.id === currentId ? 'true' : undefined}>
                    <TableCell className="whitespace-nowrap">
                      <Link data-row-details to={`/encounters/${item.id}`} className="font-semibold text-primary hover:underline">{dateFmt(item.encounter_date)}</Link>
                      {item.id === currentId && <Badge variant="info" className="ms-ds-1">{t('encounter.history.this_visit')}</Badge>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{personNames(item.provider, i18n.language).primary || '—'}</TableCell>
                    <TableCell>{file ? t(`coverage.file_type.${file.file_type}`) : coverage?.length === 0 ? t('coverage.file_type.cash') : '—'}</TableCell>
                    <TableCell><span dir="auto">{item.chief_complaint?.trim() || t('encounter.history.no_complaint')}</span></TableCell>
                    <TableCell><span dir="auto">{summary?.diagnoses.join(t('encounter.history.list_separator')) || '—'}</span></TableCell>
                    <TableCell><span dir="auto">{summary?.excerpt || '—'}</span></TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-ds-2">
                        <Badge variant={STATUS_VARIANT[item.status]}>{t(`encounters.statuses.${item.status}`)}</Badge>
                        <span className="text-sm text-text-secondary">{t('encounter.history.counts', { findings: item.counts.diagnoses, services: item.counts.procedures })}</span>
                        <EditedMark at={item.reopened_at} by={item.reopened_by_user ? personNames(item.reopened_by_user, i18n.language).primary : null} reason={item.reopen_reason} />
                        <DocumentsMenu
                          iconOnly
                          variant="ghost"
                          ariaLabel={t('visitDocuments.menu.for_visit', { number: item.encounter_number })}
                          restAvailable={item.rest_available === true || (restAvailable && item.id === currentId)}
                          onChoose={(kind) => setDocumentTarget({ kind, encounterId: item.id, patientId, providerId: item.provider.id })}
                        />
                        {canUpload && item.status !== 'cancelled' && (
                          <FileTrigger
                            name={`visit-upload-${item.id}`}
                            variant="ghost"
                            accept={ACCEPT}
                            multiple
                            aria-label={t('encounter.history.add_file', { number: item.encounter_number })}
                            onFiles={(files) => setUpload({ encounterId: item.id, files })}
                          >
                            <ImagePlus className="h-4 w-4" aria-hidden="true" />
                          </FileTrigger>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {rows!.length < total && (
            <Button variant="ghost" size="sm" className="mt-ds-2" isLoading={loadingMore} onClick={() => void loadMore()}>
              {t('encounter.history.show_more', { count: total - rows!.length })}
            </Button>
          )}
        </>
      )}

      <VisitDocumentDialogs target={documentTarget} onClose={() => setDocumentTarget(null)} />

      {upload && (
        <DocumentUploadDialog
          open
          onClose={() => setUpload(null)}
          // 013 B012-1: the dialog closes itself once every file has succeeded; the documents views reload.
          onUploaded={() => bump()}
          patientId={patientId}
          patientDateOfBirth={patientDateOfBirth}
          encounterId={upload.encounterId}
          defaultCategory="xray"
          initialFiles={upload.files}
        />
      )}
    </Card>
  );
}
