import i18n from '../../i18n';
import * as documentsApi from '../../api/documents';
import * as organizationsApi from '../../api/organizations';
import * as reportEventsApi from '../../api/report-events';
import type { DetailedReport, Letterhead, ReviewNotice, VisitDocument, VisitDocumentWithLetterhead } from '../../api/visit-documents';
import { getPreference } from '../../preferences/store';
import { printPdf } from '../billing/reportHeaders';
import { printLabelMode } from '../dental/teeth';
import { logoWatermarkOpacity } from '../../reports/watermark';
import { saveBlob } from '../../utils/download';

/**
 * v1.63.14 (MVP §29 VD9, VD10): the PDFs of the three visit documents. Every heading is printed in Arabic and English whatever the interface language (the interface
 * language only picks the date locale), so both languages are loaded first. The report files are lazy chunks (`@react-pdf/renderer` is never statically reachable);
 * the logo is read as a data URL and a failure leaves it out. Printing records the report event (audit `print`), which never blocks the print.
 */
export interface PrintContext {
  /** The interface language - used for the date locale only; the headings are always both. */
  language: string;
}

/** VD10: at most this many images are embedded in a detailed report. */
const MAX_IMAGES = 10;

const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const contextOf = (): PrintContext => ({ language: i18n.language });

const translators = async () => {
  await i18n.loadLanguages(['en', 'ar']);
  return { tEn: i18n.getFixedT('en'), tAr: i18n.getFixedT('ar') };
};

/** #535: the letterhead's logo and the opacity it watermarks the page at (measured from the logo's own ink). */
const logoOf = async (letterhead: Letterhead): Promise<{ logo: string | null; logoOpacity: number | null }> => {
  if (!letterhead.clinic?.has_logo) return { logo: null, logoOpacity: null };
  try {
    const logo = await toDataUrl(await organizationsApi.fetchLogo(letterhead.clinic.id));
    return { logo, logoOpacity: await logoWatermarkOpacity(logo) };
  } catch {
    return { logo: null, logoOpacity: null };
  }
};

export const medicalReportFileName = (doc: Pick<VisitDocument, 'number' | 'id'>) => `medical-report-${doc.number || doc.id}.pdf`;
export const medicalRestFileName = (doc: Pick<VisitDocument, 'number'>) => `medical-rest-${doc.number}.pdf`;
export const reviewNoticeFileName = (notice: ReviewNotice) => `review-notice-${notice.encounter.encounter_number}.pdf`;

export const medicalReportPdf = async (doc: VisitDocumentWithLetterhead, visitCancelled: boolean): Promise<Blob> => {
  const [{ tEn, tAr }, read] = await Promise.all([translators(), doc.kind === 'medical_rest_recommendation' ? null : logoOf(doc.letterhead)]);
  const { buildMedicalReportBlob } = await import('../../reports/MedicalReportReport');
  return buildMedicalReportBlob({ document: doc, visitCancelled, logo: read?.logo ?? null, logoOpacity: read?.logoOpacity ?? null, tEn, tAr, language: contextOf().language });
};

/** *Print*: the PDF into the browser's print dialog, and the `medical_report` report event. */
export const printMedicalReport = async (doc: VisitDocumentWithLetterhead, visitCancelled = false): Promise<void> => {
  await printPdf(() => medicalReportPdf(doc, visitCancelled), { preview: true, fileName: medicalReportFileName(doc) });
  await reportEventsApi.recordReportEvent({ kind: doc.kind, patient_id: doc.patient.id, subject_id: doc.id, format: 'pdf' }).catch(() => undefined);
};

export const downloadMedicalRest = async (doc: VisitDocumentWithLetterhead): Promise<void> => {
  saveBlob(await medicalReportPdf(doc, doc.encounter.status === 'cancelled'), medicalRestFileName(doc));
  await reportEventsApi.recordReportEvent({ kind: 'medical_rest_recommendation', patient_id: doc.patient.id, subject_id: doc.id, format: 'pdf' }).catch(() => undefined);
};

export const reviewNoticePdf = async (notice: ReviewNotice, _patientId: string): Promise<Blob> => {
  const [{ tEn, tAr }, read] = await Promise.all([translators(), logoOf(notice.letterhead)]);
  const { buildReviewNoticeBlob } = await import('../../reports/ReviewNoticeReport');
  return buildReviewNoticeBlob({ notice, logo: read?.logo ?? null, logoOpacity: read?.logoOpacity ?? null, tEn, tAr, language: contextOf().language });
};

export const printReviewNotice = async (notice: ReviewNotice, patientId: string): Promise<void> => {
  await printPdf(() => reviewNoticePdf(notice, patientId));
  await reportEventsApi.recordReportEvent({ kind: 'review_notice', patient_id: patientId, subject_id: notice.encounter.id, format: 'pdf' }).catch(() => undefined);
};

export const downloadReviewNotice = async (notice: ReviewNotice, patientId: string): Promise<void> => {
  saveBlob(await reviewNoticePdf(notice, patientId), reviewNoticeFileName(notice));
  await reportEventsApi.recordReportEvent({ kind: 'review_notice', patient_id: patientId, subject_id: notice.encounter.id, format: 'pdf' }).catch(() => undefined);
};

/**
 * The ticked images as data URLs: only ids the report lists as `embeddable`, once each, the first ten. An image that cannot be read is left out here and the report
 * lists it by name instead.
 */
export const readImages = async (report: DetailedReport, imageIds: readonly string[]): Promise<{ id: string; src: string }[]> => {
  const embeddable = new Set((report.attachments ?? []).filter((a) => a.embeddable).map((a) => a.id));
  const ids = [...new Set(imageIds)].filter((id) => embeddable.has(id)).slice(0, MAX_IMAGES);
  const read = await Promise.all(
    ids.map(async (id) => {
      try {
        return { id, src: await toDataUrl(await documentsApi.fetchFile(id)) };
      } catch {
        return null;
      }
    })
  );
  return read.filter((image): image is { id: string; src: string } => image !== null);
};

export const detailedReportPdf = async (report: DetailedReport, _patientId: string, imageIds: readonly string[]): Promise<Blob> => {
  const [{ tEn, tAr }, read, images] = await Promise.all([translators(), logoOf(report.letterhead), readImages(report, imageIds)]);
  const { buildDetailedReportBlob } = await import('../../reports/DetailedReport');
  return buildDetailedReportBlob({ report, logo: read?.logo ?? null, logoOpacity: read?.logoOpacity ?? null, images, tEn, tAr, language: contextOf().language, toothMode: printLabelMode(getPreference('tooth_label_mode')) });
};

export const printDetailedReport = async (report: DetailedReport, patientId: string, imageIds: readonly string[]): Promise<void> => {
  await printPdf(() => detailedReportPdf(report, patientId, imageIds), { preview: true });
  await reportEventsApi.recordReportEvent({ kind: 'detailed_report', patient_id: patientId, subject_id: report.encounter.id, format: 'pdf' }).catch(() => undefined);
};
