/** The visit documents (§29) and the prescription (§28): the pilot group. */
import { bytes, localeOf, translator, type Builder, type Lang } from '../common';

const medical = async (lang: Lang, over: Record<string, unknown> = {}, visitCancelled = false) => {
  const [{ buildMedicalReportBlob }, { medicalDocument }] = await Promise.all([
    import('@client/reports/MedicalReportReport'),
    import('@client/test/reports/visitDocumentFixtures'),
  ]);
  return bytes(await buildMedicalReportBlob({ document: medicalDocument(over as never), visitCancelled, logo: null, tEn: await translator('en'), tAr: await translator('ar'), language: localeOf(lang) }));
};

export const builders: Record<string, Builder> = {
  'medical-report': (lang) => medical(lang, { wording_confirmed: true }),
  'medical-report-sample': (lang) => medical(lang, { wording_confirmed: false }),
  'medical-report-cancelled': (lang) =>
    medical(lang, { wording_confirmed: true, status: 'cancelled', cancelled: { at: '2026-11-05T12:00:00.000Z', by: { id: 'u2', name: 'Dina Doctor', name_ar: 'دينا' }, reason: 'Issued on the wrong visit' } }, true),
  'review-notice': async (lang) => {
    const [{ buildReviewNoticeBlob }, { reviewNotice }] = await Promise.all([import('@client/reports/ReviewNoticeReport'), import('@client/test/reports/visitDocumentFixtures')]);
    return bytes(await buildReviewNoticeBlob({ notice: reviewNotice(), logo: null, tEn: await translator('en'), tAr: await translator('ar'), language: localeOf(lang) }));
  },
  'detailed-report': async (lang) => {
    const [{ buildDetailedReportBlob }, { detailedReport }] = await Promise.all([import('@client/reports/DetailedReport'), import('@client/test/reports/visitDocumentFixtures')]);
    return bytes(await buildDetailedReportBlob({ report: detailedReport(), logo: null, images: [], tEn: await translator('en'), tAr: await translator('ar'), language: localeOf(lang), toothMode: 'universal' }));
  },
  prescription: async (lang) => {
    const [{ buildPrescriptionBlob }, { issued, letterhead }] = await Promise.all([import('@client/reports/PrescriptionReport'), import('@client/test/components/prescriptions/fixtures')]);
    const rx = issued({ print_language: lang });
    return bytes(await buildPrescriptionBlob({ prescription: rx, letterhead, logo: null, t: await translator(lang), tOther: await translator(lang === 'ar' ? 'en' : 'ar'), locale: lang === 'ar' ? 'ar-EG' : 'en-GB' }));
  },
};
