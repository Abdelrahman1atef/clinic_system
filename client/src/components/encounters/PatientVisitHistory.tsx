import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { History, ImagePlus } from 'lucide-react';
import * as encountersApi from '../../api/encounters';
import { VisitSummaryLine } from './VisitSummaryLine';
import { usePermissions } from '../../hooks/usePermissions';
import { hubPath } from '../patients/hub/hubTabs';
import { DocumentUploadDialog } from '../documents/DocumentUploadDialog';
import { useDocumentsRefresh } from '../documents/documents-refresh';
import { ACCEPT } from '../documents/documents';
import { RecordListItem, Badge, Button, Card, EmptyState, FileTrigger, Skeleton, type BadgeVariant } from '../ui';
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
  /**
   * Clinic tester note 2026-11-05: the visit's own row showed no complaint and 0 findings and services while the step bar showed 1 and 2 - the list is fetched
   * when the patient changes only. The page passes the visit's saved values (already in its state: no extra request, none per keystroke) and the row uses them.
   */
  live?: LiveVisit;
  /** Presets the upload dialog's *Pick on chart* dentition. */
  patientDateOfBirth?: string | null;
  onCount?: (count: number) => void;
}

/**
 * Reception walk 2026-10-19: the patient's visits — date, provider, complaint, how many findings and services — each opening
 * that visit; *All visits* opens the patient file's Visits tab. Owner 2026-10-23: a section of the visit's button bar, *Show
 * more* fetching the next page. Applies the reader's own scope, as the Visits list does.
 * 051 (MVP v1.49 §9 rule 16, owner decision D7): *Visits* — this visit too, first and marked *This visit* (a first visit read
 * "No earlier visits"); `onCount` reports every row the reader may see. A Documents Upload holder files a photo or an X-ray to
 * any visit that is not cancelled from its row (§16), without leaving the visit on screen.
 */
export function PatientVisitHistory({ patientId, currentId, live, patientDateOfBirth, onCount }: PatientVisitHistoryProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const { bump } = useDocumentsRefresh();
  const [rows, setRows] = useState<encountersApi.EncounterListItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [upload, setUpload] = useState<{ encounterId: string; files: File[] } | null>(null);
  // v1.63.14 (MVP §29 VD12): the *Documents* menu of a row opens that visit's document dialog.
  const [documentTarget, setDocumentTarget] = useState<VisitDocumentTarget | null>(null);
  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(i18n.language), { timeZone: 'UTC' });
  const canUpload = can('documents', 'upload');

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
  const items = rows ? currentFirst(rows, currentId).map(withLive) : null;

  return (
    <Card
      title={t('encounter.history.title')}
      actions={
        <Link to={hubPath(patientId, 'visits')} className="text-sm font-semibold text-primary hover:underline">
          {t('encounter.history.all')}
        </Link>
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
          <ul className="divide-y divide-border">
            {items!.map((item) => (
              // The row's link and its upload button sit side by side — never one control inside the other.
              <RecordListItem key={item.id} className="flex items-center gap-ds-2" data-current={item.id === currentId ? 'true' : undefined}>
                <Link data-row-details to={`/encounters/${item.id}`} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-ds-3 gap-y-ds-1 py-ds-2 text-md text-text hover:bg-surface-subtle">
                  <span className="tabular-nums text-text-secondary" dir="ltr">{dateFmt(item.encounter_date)}</span>
                  {item.id === currentId && <Badge variant="info">{t('encounter.history.this_visit')}</Badge>}
                  <span className="font-medium">{`${item.provider.first_name} ${item.provider.last_name}`}</span>
                  <span className="min-w-0 flex-1 truncate text-text-secondary">{item.chief_complaint?.trim() ? item.chief_complaint : t('encounter.history.no_complaint')}</span>
                  <span className="text-sm text-text-secondary">{t('encounter.history.counts', { findings: item.counts.diagnoses, services: item.counts.procedures })}</span>
                  <Badge variant={STATUS_VARIANT[item.status]}>{t(`encounters.statuses.${item.status}`)}</Badge>
                  <EditedMark at={item.reopened_at} by={item.reopened_by_user ? `${item.reopened_by_user.first_name} ${item.reopened_by_user.last_name}` : null} reason={(item as { reopen_reason?: string | null }).reopen_reason} />
                  {/* this visit's own summary is the page itself (and its saved values change under it), so the line is for the other visits */}
                  {item.id !== currentId && <VisitSummaryLine summary={item.summary} className="basis-full text-sm" />}
                </Link>
                <DocumentsMenu
                  iconOnly
                  variant="ghost"
                  ariaLabel={t('visitDocuments.menu.for_visit', { number: item.encounter_number })}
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
              </RecordListItem>
            ))}
          </ul>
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
