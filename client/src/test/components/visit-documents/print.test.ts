import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../../i18n';
import * as documentsApi from '../../../api/documents';
import * as organizationsApi from '../../../api/organizations';
import * as reportEventsApi from '../../../api/report-events';
import { printPdf } from '../../../components/billing/reportHeaders';
import {
  detailedReportPdf, medicalReportFileName, medicalReportPdf, printDetailedReport, printMedicalReport, printReviewNotice, readImages, reviewNoticePdf,
} from '../../../components/visit-documents/print';
import { buildDetailedReportBlob } from '../../../reports/DetailedReport';
import { buildMedicalReportBlob } from '../../../reports/MedicalReportReport';
import { buildReviewNoticeBlob } from '../../../reports/ReviewNoticeReport';
import { attachment, detailedReport, letterhead, medicalDocument, reviewNotice } from '../../reports/visitDocumentFixtures';

vi.mock('../../../api/documents', () => ({ fetchFile: vi.fn() }));
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn() }));
vi.mock('../../../api/report-events', () => ({ recordReportEvent: vi.fn() }));
vi.mock('../../../components/billing/reportHeaders', () => ({
  printPdf: vi.fn(async (build: () => Promise<Blob>) => {
    await build();
  }),
}));
vi.mock('../../../reports/MedicalReportReport', () => ({ buildMedicalReportBlob: vi.fn(async () => new Blob(['medical'])) }));
vi.mock('../../../reports/ReviewNoticeReport', () => ({ buildReviewNoticeBlob: vi.fn(async () => new Blob(['review'])) }));
vi.mock('../../../reports/DetailedReport', () => ({ buildDetailedReportBlob: vi.fn(async () => new Blob(['detailed'])) }));

/** v1.63.14 (MVP §29 VD9, VD10): the print helpers the visit-document dialogs use. */
describe('visit document print helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(i18n, 'loadLanguages').mockResolvedValue(undefined);
    vi.mocked(reportEventsApi.recordReportEvent).mockResolvedValue(undefined);
    vi.mocked(documentsApi.fetchFile).mockImplementation(async () => new Blob(['img'], { type: 'image/jpeg' }));
  });

  it('names the medical report file after its number', () => {
    expect(medicalReportFileName({ number: 'MR-2026-00001', id: 'vd1' })).toBe('medical-report-MR-2026-00001.pdf');
  });

  it('builds the medical report with both languages and records a medical_report event on print', async () => {
    const doc = medicalDocument();
    await printMedicalReport(doc, true);
    expect(i18n.loadLanguages).toHaveBeenCalledWith(['en', 'ar']);
    expect(printPdf).toHaveBeenCalledTimes(1);
    expect(buildMedicalReportBlob).toHaveBeenCalledWith(expect.objectContaining({ document: doc, visitCancelled: true, logo: null }));
    expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith({ kind: 'medical_report', patient_id: 'p1', subject_id: 'vd1', format: 'pdf' });
  });

  it('prints the medical report of a live visit by default, and a failed report event never fails the print', async () => {
    vi.mocked(reportEventsApi.recordReportEvent).mockRejectedValueOnce(new Error('offline'));
    await expect(printMedicalReport(medicalDocument())).resolves.toBeUndefined();
    expect(buildMedicalReportBlob).toHaveBeenCalledWith(expect.objectContaining({ visitCancelled: false }));
  });

  it('reads the logo as a data URL only when the clinic has one, and goes on without it when the read fails', async () => {
    await medicalReportPdf(medicalDocument(), false);
    expect(organizationsApi.fetchLogo).not.toHaveBeenCalled();
    const withLogo = medicalDocument({ letterhead: { ...letterhead, clinic: letterhead.clinic && { ...letterhead.clinic, has_logo: true } } });
    vi.mocked(organizationsApi.fetchLogo).mockResolvedValueOnce(new Blob(['png'], { type: 'image/png' }));
    await medicalReportPdf(withLogo, false);
    expect(vi.mocked(buildMedicalReportBlob).mock.calls[1][0].logo).toMatch(/^data:/);
    vi.mocked(organizationsApi.fetchLogo).mockRejectedValueOnce(new Error('404'));
    await medicalReportPdf(withLogo, false);
    expect(vi.mocked(buildMedicalReportBlob).mock.calls[2][0].logo).toBeNull();
  });

  it('records a review_notice event named by the visit', async () => {
    const notice = reviewNotice();
    await printReviewNotice(notice, 'p1');
    expect(buildReviewNoticeBlob).toHaveBeenCalledWith(expect.objectContaining({ notice }));
    expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith({ kind: 'review_notice', patient_id: 'p1', subject_id: 'e1', format: 'pdf' });
    await expect(reviewNoticePdf(notice, 'p1')).resolves.toBeInstanceOf(Blob);
  });

  it('records a detailed_report event named by the visit', async () => {
    const report = detailedReport();
    await printDetailedReport(report, 'p1', ['a1']);
    expect(buildDetailedReportBlob).toHaveBeenCalledTimes(1);
    expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith({ kind: 'detailed_report', patient_id: 'p1', subject_id: 'e1', format: 'pdf' });
  });

  it('fetches only the ticked ids the report lists as embeddable, once each, as data URLs', async () => {
    const images = await readImages(detailedReport(), ['a1', 'a1', 'pdf1', 'not-in-the-report', 'a2']);
    expect(vi.mocked(documentsApi.fetchFile).mock.calls.map((c) => c[0])).toEqual(['a1', 'a2']);
    expect(images.map((i) => i.id)).toEqual(['a1', 'a2']);
    for (const image of images) expect(image.src).toMatch(/^data:/);
  });

  it('reads no more than ten images', async () => {
    const attachments = Array.from({ length: 12 }, (_, i) => attachment({ id: `i${i}` }));
    const images = await readImages(detailedReport({ attachments }), attachments.map((a) => a.id));
    expect(images).toHaveLength(10);
    expect(documentsApi.fetchFile).toHaveBeenCalledTimes(10);
  });

  it('skips an image that cannot be read (the report then lists it by name) and fetches nothing when the printer sees no documents', async () => {
    vi.mocked(documentsApi.fetchFile).mockRejectedValueOnce(new Error('gone')).mockResolvedValueOnce(new Blob(['img']));
    const images = await readImages(detailedReport(), ['a1', 'a2']);
    expect(images.map((i) => i.id)).toEqual(['a2']);
    vi.mocked(documentsApi.fetchFile).mockClear();
    expect(await readImages(detailedReport({ attachments: null }), ['a1'])).toEqual([]);
    expect(documentsApi.fetchFile).not.toHaveBeenCalled();
  });

  it('hands the report the images it read and the print notation of the user', async () => {
    await detailedReportPdf(detailedReport(), 'p1', ['a1']);
    expect(buildDetailedReportBlob).toHaveBeenCalledWith(
      expect.objectContaining({ toothMode: 'universal', images: [expect.objectContaining({ id: 'a1', src: expect.stringMatching(/^data:/) })] })
    );
  });
});
