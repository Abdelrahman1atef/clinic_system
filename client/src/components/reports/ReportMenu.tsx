import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import { Button, Popover, useToast } from '../ui';
import { downloadBlob } from '../../utils/svgImage';
import * as documentsApi from '../../api/documents';
import * as reportEventsApi from '../../api/report-events';
import { usePermissions } from '../../hooks/usePermissions';
import type { ReportKind } from '../../api/report-events';

export interface ReportMenuProps {
  /** Label on the trigger button; defaults to a generic "Print / Save" (translated). */
  label?: string;
  kind: ReportKind;
  patientId: string;
  subjectId?: string;
  /** Linked to the document when *Save to documents* is chosen (US13 scenario 2). */
  encounterId?: string | null;
  fileName: string;
  /** Lazily builds the PDF Blob — the caller supplies this so `@react-pdf/renderer` stays a lazy
   * chunk (only imported when a menu item that needs it is actually chosen). */
  buildPdfBlob: () => Promise<Blob>;
  /** Browser print (research R27: "stays as a no-download option"); omit to hide the item. */
  onPrint?: () => void;
  /**
   * 053 (MVP v1.51 §16, §28 RX15): the documents category *Save to documents* files the PDF in — `report` by default, a
   * prescription's print goes to `prescription`.
   */
  category?: 'report' | 'prescription';
}

/** US13 (FR-084–FR-087): Print / Save PDF / Save to documents, shared by the chart tab, the perio
 * exam page and the visit header's *Next steps*. Every action records `POST /report-events` first
 * (audit `print`), per the §16 contract. */
export const ReportMenu = ({ label, kind, patientId, subjectId, encounterId, fileName, buildPdfBlob, onPrint, category = 'report' }: ReportMenuProps) => {
  const { t } = useTranslation();
  const toast = useToast();
  const { can } = usePermissions();
  // *Save to documents* uploads the PDF: only for a holder of Documents Upload (an accountant prints and saves the file only).
  const canFile = can('documents', 'upload');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);

  const record = (format: reportEventsApi.ReportFormat) =>
    reportEventsApi.recordReportEvent({ kind, patient_id: patientId, subject_id: subjectId, format }).catch(() => undefined);

  const handlePrint = () => {
    setOpen(false);
    void record('pdf');
    onPrint?.();
  };

  const handleSavePdf = async () => {
    setOpen(false);
    setBusy(true);
    try {
      const blob = await buildPdfBlob();
      await record('pdf');
      downloadBlob(blob, fileName);
    } catch {
      toast.show({ variant: 'error', message: t('reports.menu.error') });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveToDocuments = async () => {
    setOpen(false);
    setBusy(true);
    try {
      const blob = await buildPdfBlob();
      await record('pdf');
      const form = new FormData();
      form.append('patient_id', patientId);
      form.append('category', category);
      if (encounterId) form.append('encounter_id', encounterId);
      form.append('file', blob, fileName);
      await documentsApi.upload(form);
      toast.show({ variant: 'success', message: t('reports.menu.saved_to_documents') });
    } catch {
      toast.show({ variant: 'error', message: t('reports.menu.error') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button ref={anchorRef} type="button" variant="secondary" size="sm" disabled={busy} onClick={() => setOpen((v) => !v)}>
        <Printer className="h-4 w-4" aria-hidden="true" />
        {label ?? t('reports.menu.label')}
      </Button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchorRef} label={t('reports.menu.label')}>
        <div className="flex min-w-[180px] flex-col gap-ds-1 p-ds-1">
          {onPrint && (
            <Button type="button" variant="ghost" size="sm" onClick={handlePrint}>
              {t('reports.menu.print')}
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={() => void handleSavePdf()}>
            {t('reports.menu.save_pdf')}
          </Button>
          {canFile && (
            <Button type="button" variant="ghost" size="sm" onClick={() => void handleSaveToDocuments()}>
              {t('reports.menu.save_to_documents')}
            </Button>
          )}
        </div>
      </Popover>
    </>
  );
};
