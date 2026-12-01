import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { DocumentAssetSelection } from '../../api/users';
import { DocumentAssets } from './DocumentAssets';
import { useTranslation } from 'react-i18next';
import { FileDown, Lock, Printer } from 'lucide-react';
import { isApiError } from '../../api/client';
import { visitDocumentsApi, type IssueInput, type VisitDocument, type VisitDocumentList } from '../../api/visit-documents';
import { usePermissions } from '../../hooks/usePermissions';
import { Alert, Button, Input, Modal, Skeleton, Textarea, useToast } from '../ui';
import { MedicalReportEditor } from './MedicalReportEditor';
import { MedicalReportList } from './MedicalReportList';
import { downloadMedicalRest, medicalReportFileName, medicalReportPdf, medicalRestFileName, printMedicalReport } from './print';
import { useDocumentsRefresh } from '../documents/documents-refresh';
import { saveReportToDocuments } from './saveReport';
import { REASON_MAX, REASON_MIN, canIssueBody } from './visitDocuments';

export interface MedicalReportDialogProps {
  open: boolean;
  kind?: VisitDocument['kind'];
  encounterId: string;
  patientId: string;
  onClose: () => void;
  /** A report was issued, cancelled or corrected. */
  onChanged?: () => void;
}

/** The cancel / correct question on one report: its reason (VD11, 3-300 characters). */
interface Pending {
  doc: VisitDocument;
  mode: 'cancel' | 'correct';
}

const messageOf = (err: unknown, fallback: string) => (isApiError(err) ? err.message : fallback);

/**
 * v1.63.14 (MVP §29 VD2, VD3, VD5, VD7, VD11): the visit's medical reports - the issued and cancelled ones with *Print*, *Cancel* and *Correct*, and the editor of a new one: the
 * doctor's statement in English and Arabic prefilled from the visit, *Issue*. While the template's wording is unconfirmed the report carries a *Sample* mark; once the visit's
 * window is closed the editor is off (the list stays); issuing needs a provider with a licence number. After issuing: *Print* and *Save to documents*. A medical report is never
 * a sick leave.
 */
export function MedicalReportDialog({ open, kind = 'medical_report', encounterId, patientId, onClose, onChanged }: MedicalReportDialogProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { bump } = useDocumentsRefresh();
  const { can } = usePermissions();
  const [list, setList] = useState<VisitDocumentList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [en, setEn] = useState('');
  const [ar, setAr] = useState('');
  const [restStart, setRestStart] = useState('');
  const [restEnd, setRestEnd] = useState('');
  const [supersedes, setSupersedes] = useState<VisitDocument | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<VisitDocument | null>(null);
  const [busy, setBusy] = useState<'issue' | 'reason' | 'save' | null>(null);
  const [assets, setAssets] = useState<DocumentAssetSelection>({});
  const [error, setError] = useState<string | null>(null);

  const canWrite = can('visit_documents', 'write');
  const canPrint = can('visit_documents', 'print');
  const canFile = can('documents', 'upload');
  const rest = kind === 'medical_rest_recommendation';

  useEffect(() => {
    if (!open) return;
    let live = true;
    setList(null);
    setLoadError(null);
    setResult(null);
    setSupersedes(null);
    setPending(null);
    setError(null);
    setAssets({});
    visitDocumentsApi
      .forEncounter(encounterId)
      .then((data) => {
        if (!live) return;
        setList(data);
        setEn(data.prefill.body_en);
        setAr(data.prefill.body_ar);
        setRestStart('');
        setRestEnd('');
      })
      .catch((err: unknown) => live && setLoadError(messageOf(err, t('errors.unexpected'))));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, encounterId]);

  const withDocument = (doc: VisitDocument) => setList((l) => l && { ...l, documents: l.documents.map((d) => (d.id === doc.id ? doc : d)) });

  const canIssue = !!list && (rest ? !!list.can_recommend_rest : list.issuer.is_provider && list.issuer.has_license);
  const editorOpen = !!list && canWrite && list.window_open && !result && (!rest || canIssue);
  const validInput = rest
    ? !!restStart && !!restEnd && restStart >= (list?.encounter_date ?? '') && restStart <= restEnd
    : canIssueBody(en, ar);
  const documents = list?.documents.filter((doc) => doc.kind === kind) ?? [];

  const issue = async () => {
    setBusy('issue');
    setError(null);
    try {
      const input: IssueInput = {
        kind,
        ...(rest ? { rest_start: restStart, rest_end: restEnd } : {
          ...assets,
          ...(en.trim() ? { body_en: en } : {}),
          ...(ar.trim() ? { body_ar: ar } : {}),
        }),
        ...(supersedes ? { supersedes_id: supersedes.id } : {}),
      };
      const doc = await visitDocumentsApi.issue(encounterId, input);
      setAssets({});
      setList((l) =>
        l && {
          ...l,
          documents: [...l.documents.map((d) => (d.id === supersedes?.id ? { ...d, superseded_by: { id: doc.id, number: doc.number } } : d)), doc],
        },
      );
      setResult(doc);
      setSupersedes(null);
      onChanged?.();
    } catch (err) {
      setError(messageOf(err, t('errors.unexpected')));
    } finally {
      setBusy(null);
    }
  };

  const submitReason = async () => {
    if (!pending) return;
    const text = reason.trim();
    if (text.length < REASON_MIN || text.length > REASON_MAX) {
      setError(t('visitDocuments.report.reason_length', { min: REASON_MIN, max: REASON_MAX }));
      return;
    }
    setBusy('reason');
    setError(null);
    try {
      if (pending.mode === 'correct') {
        const { cancelled, prefill } = await visitDocumentsApi.correct(pending.doc.id, text);
        withDocument(cancelled);
        // VD11: the editor reopens with the cancelled text; the next issue names the report it corrects.
        setEn(prefill.body_en ?? '');
        setAr(prefill.body_ar ?? '');
        setRestStart(cancelled.rest_start ?? '');
        setRestEnd(cancelled.rest_end ?? '');
        setSupersedes(cancelled);
        setResult(null);
        toast.show({ variant: 'success', message: t('visitDocuments.report.corrected_toast', { number: cancelled.number }) });
      } else {
        withDocument(await visitDocumentsApi.cancel(pending.doc.id, text));
        toast.show({ variant: 'success', message: t('visitDocuments.report.cancelled_toast', { number: pending.doc.number }) });
      }
      setPending(null);
      setReason('');
      onChanged?.();
    } catch (err) {
      setError(messageOf(err, t('errors.unexpected')));
    } finally {
      setBusy(null);
    }
  };

  const ask = (doc: VisitDocument, mode: Pending['mode']) => {
    setPending({ doc, mode });
    setReason('');
    setError(null);
  };

  const printResult = async () => {
    if (!result || !list) return;
    try {
      await printMedicalReport({ ...result, letterhead: list.letterhead });
    } catch {
      toast.show({ variant: 'error', message: t('reports.menu.error') });
    }
  };

  const downloadResult = async () => {
    if (!result || !list) return;
    setBusy('save');
    try {
      await downloadMedicalRest({ ...result, letterhead: list.letterhead });
    } catch {
      toast.show({ variant: 'error', message: t('reports.menu.error') });
    } finally {
      setBusy(null);
    }
  };

  const saveDocument = async (doc: VisitDocument) => {
    if (!list || busy) return;
    setBusy('save');
    try {
      const full = doc.has_provider_assets && !doc.provider_assets
        ? await visitDocumentsApi.get(doc.id)
        : { ...doc, letterhead: list.letterhead };
      const blob = await medicalReportPdf(full, full.encounter.status === 'cancelled');
      const fileName = doc.kind === 'medical_rest_recommendation' ? medicalRestFileName(doc) : medicalReportFileName(doc);
      await saveReportToDocuments({ patientId, encounterId, blob, fileName });
      bump();
      toast.show({ variant: 'success', message: t('reports.menu.saved_to_documents') });
    } catch {
      toast.show({ variant: 'error', message: t('reports.menu.error') });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      confirmClose={kind !== 'medical_rest_recommendation'}
      size="lg"
      title={t(rest ? 'visitDocuments.rest.title' : 'visitDocuments.report.title')}
      footer={
        <>
          {editorOpen && (
            <Button isLoading={busy === 'issue'} disabled={!canIssue || !validInput || pending !== null} onClick={() => void issue()}>
              {supersedes ? t('visitDocuments.report.issue_correction') : t('visitDocuments.report.issue')}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      <div className="space-y-ds-4">
        {loadError && <Alert variant="error">{loadError}</Alert>}
        {!list && !loadError && (
          <div>
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton variant="block" />
          </div>
        )}
        {error && <Alert variant="error">{error}</Alert>}

        {list && (
          <>
            <p className="text-sm text-text-secondary">{t(rest ? 'visitDocuments.rest.fixed_line' : 'visitDocuments.report.not_sick_leave')}</p>
            {rest && list.rest_template && (
              <p className="text-sm text-text-secondary">
                {t('visitDocuments.rest.selected_for_issue')}: {i18n.language?.startsWith('ar') ? list.rest_template.title_ar : list.rest_template.title_en}
              </p>
            )}

            {!rest && canWrite && list.wording_confirmed.medical_report === false && <Alert variant="info">{t('visitDocuments.report.unconfirmed')}</Alert>}
            {!rest && editorOpen && canIssue && <DocumentAssets onSelect={setAssets} selection={assets} />}
            {rest && canWrite && list.window_open && !canIssue && (
              <Alert variant="info">
                <div className="space-y-ds-2">
                  <p>{t('visitDocuments.rest.setup_intro')}</p>
                  <ul className="list-disc space-y-ds-1 ps-ds-5">
                    {!list.rest_requirements?.treating_provider && <li>{t('visitDocuments.rest.treating_provider')}</li>}
                    {list.rest_requirements?.treating_provider && !list.rest_requirements.provider_license && <li>{t('visitDocuments.rest.provider_license')}</li>}
                    {!list.rest_requirements?.clinic_license && <li>{t('visitDocuments.rest.clinic_license')}</li>}
                  </ul>
                  <div className="flex flex-wrap gap-ds-3">
                    {!list.rest_requirements?.clinic_license && can('organization', 'write') && <Link className="text-primary underline" to="/clinic-settings" onClick={onClose}>{t('visitDocuments.rest.open_clinic_settings')}</Link>}
                    {list.rest_requirements?.treating_provider && !list.rest_requirements.provider_license && can('users', 'write') && <Link className="text-primary underline" to="/admin/users" onClick={onClose}>{t('visitDocuments.rest.open_provider_settings')}</Link>}
                  </div>
                </div>
              </Alert>
            )}

            {result && (
              <div className="space-y-ds-3 rounded-md border border-border p-ds-4" data-testid="medical-report-result">
                <Alert variant="success">{t(rest ? 'visitDocuments.rest.issued' : 'visitDocuments.report.issued', { number: result.number })}</Alert>
                <div className="flex flex-wrap items-center gap-ds-2">
                  {canPrint && (
                    <Button onClick={() => void printResult()}>
                      <Printer className="h-4 w-4" aria-hidden="true" />
                      {t('visitDocuments.report.print')}
                    </Button>
                  )}
                  {rest && canPrint && (
                    <Button variant="secondary" isLoading={busy === 'save'} onClick={() => void downloadResult()}>
                      <FileDown className="h-4 w-4" aria-hidden="true" />
                      {t('visitDocuments.rest.download_pdf')}
                    </Button>
                  )}
                  {canFile && (!rest || canPrint) && (
                    <Button variant="secondary" isLoading={busy === 'save'} onClick={() => void saveDocument(result)}>
                      <FileDown className="h-4 w-4" aria-hidden="true" />
                      {t('visitDocuments.report.save')}
                    </Button>
                  )}
                </div>
              </div>
            )}

            {canWrite && !list.window_open && (
              <Alert variant="info" icon={<Lock className="h-4 w-4" aria-hidden="true" />}>
                {t('visitDocuments.report.window_closed')}
              </Alert>
            )}
            {canWrite && list.window_open && !list.issuer.is_provider && <Alert variant="warning">{t('visitDocuments.report.not_provider')}</Alert>}
            {canWrite && list.window_open && list.issuer.is_provider && !list.issuer.has_license && <Alert variant="warning">{t('visitDocuments.report.license_hint')}</Alert>}

            {pending && (
              <div className="space-y-ds-3 rounded-md border border-border p-ds-4" data-testid="medical-report-reason">
                <p className="text-md font-semibold text-text">
                  {t(pending.mode === 'correct' ? 'visitDocuments.report.correct_title' : 'visitDocuments.report.cancel_title', { number: pending.doc.number })}
                </p>
                <p className="text-sm text-text-secondary">{t(pending.mode === 'correct' ? 'visitDocuments.report.correct_hint' : 'visitDocuments.report.cancel_hint')}</p>
                <Textarea name="medical-report-reason" required label={t('visitDocuments.report.reason')} rows={2} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
                <div className="flex flex-wrap gap-ds-2">
                  <Button variant={pending.mode === 'correct' ? 'primary' : 'danger'} isLoading={busy === 'reason'} onClick={() => void submitReason()}>
                    {t(pending.mode === 'correct' ? 'visitDocuments.report.correct_confirm' : 'visitDocuments.report.cancel_confirm')}
                  </Button>
                  <Button variant="secondary" onClick={() => setPending(null)}>
                    {t('common.cancel')}
                  </Button>
                </div>
              </div>
            )}

            {documents.length === 0 && !editorOpen && !result && <p className="text-md text-text-secondary">{t(rest ? 'visitDocuments.rest.empty' : 'visitDocuments.report.empty')}</p>}
            {documents.length > 0 && (
              <MedicalReportList
                documents={documents}
                letterhead={list.letterhead}
                canPrint={canPrint}
                canWrite={canWrite}
                windowOpen={list.window_open && (!rest || canIssue)}
                onCancel={(doc) => ask(doc, 'cancel')}
                onCorrect={(doc) => ask(doc, 'correct')}
                onSave={rest && canFile && canPrint && !result ? (doc) => void saveDocument(doc) : undefined}
                saving={busy === 'save'}
              />
            )}

            {editorOpen && (
              <div className="space-y-ds-3">
                {(supersedes || !rest) && (
                  <h3 className="text-md font-semibold text-text">{supersedes ? t('visitDocuments.report.correcting', { number: supersedes.number }) : t('visitDocuments.report.new')}</h3>
                )}
                {rest ? (
                  <div className="grid gap-ds-3 sm:grid-cols-2">
                    <Input type="date" name="rest_start" min={list.encounter_date} value={restStart} onChange={(e) => setRestStart(e.target.value)} label={t('visitDocuments.rest.start')} required />
                    <Input type="date" name="rest_end" min={restStart || list.encounter_date} value={restEnd} onChange={(e) => setRestEnd(e.target.value)} label={t('visitDocuments.rest.end')} required />
                    {restStart && restEnd && !validInput && <Alert variant="warning">{t('visitDocuments.rest.invalid_dates')}</Alert>}
                  </div>
                ) : <MedicalReportEditor en={en} ar={ar} onEn={setEn} onAr={setAr} />}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

export default MedicalReportDialog;
