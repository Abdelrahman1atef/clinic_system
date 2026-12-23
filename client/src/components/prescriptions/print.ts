import i18n from '../../i18n';
import * as organizationsApi from '../../api/organizations';
import * as reportEventsApi from '../../api/report-events';
import type { Letterhead, Prescription } from '../../api/prescriptions';
import { printPdf } from '../billing/reportHeaders';
import { dateLocale } from '../../utils/date';
import { logoWatermarkOpacity } from '../../reports/watermark';

/**
 * 053 (MVP v1.51 §28 RX15): the prescription's PDF in its own language with the other language's headings — the report is a
 * lazy chunk (`@react-pdf/renderer` is never statically reachable), both languages are loaded first, the logo read as a data URL.
 * Printing records the `prescription` report event (audit `print`).
 */

const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

export const prescriptionFileName = (prescription: Pick<Prescription, 'number' | 'id'>) => `prescription-${prescription.number ?? prescription.id}.pdf`;

export const prescriptionPdf = async (prescription: Prescription, letterhead: Letterhead): Promise<Blob> => {
  const language = prescription.print_language;
  const other = language === 'ar' ? 'en' : 'ar';
  await i18n.loadLanguages([language, other]);
  let logo: string | null = null;
  // #535: the logo's own ink decides how strongly it watermarks the page (a pale logo needs more than a dark one)
  let logoOpacity: number | null = null;
  if (letterhead.clinic?.has_logo) {
    try {
      logo = await toDataUrl(await organizationsApi.fetchLogo(letterhead.clinic.id));
      logoOpacity = await logoWatermarkOpacity(logo);
    } catch {
      logo = null;
      logoOpacity = null;
    }
  }
  const { buildPrescriptionBlob } = await import('../../reports/PrescriptionReport');
  return buildPrescriptionBlob({ prescription, letterhead, logo, logoOpacity, t: i18n.getFixedT(language), tOther: i18n.getFixedT(other), locale: dateLocale(language) });
};

/** *Issue and print* / *Print prescription*: the report event first (a failed record never stops the print), then the PDF into the browser's print dialog. */
export const printPrescription = async (prescription: Prescription, letterhead: Letterhead): Promise<void> => {
  await reportEventsApi.recordReportEvent({ kind: 'prescription', patient_id: prescription.patient_id, subject_id: prescription.id, format: 'pdf' }).catch(() => undefined);
  await printPdf(() => prescriptionPdf(prescription, letterhead), { preview: true });
};
