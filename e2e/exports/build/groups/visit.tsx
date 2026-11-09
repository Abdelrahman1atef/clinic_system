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
  // 062 (A5 prescription fit): the stress cases a pharmacy meets - the longest note (500) and direction (300), a PRN reason with "Do not substitute" on the LAST medicine, three diagnoses
  'prescription-long': async (lang) => {
    const [{ buildPrescriptionBlob }, { issued, item, letterhead }] = await Promise.all([import('@client/reports/PrescriptionReport'), import('@client/test/components/prescriptions/fixtures')]);
    const filler = (word: string, size: number) => Array.from({ length: Math.ceil(size / (word.length + 1)) }, () => word).join(' ').slice(0, size);
    const rx = issued({
      print_language: lang,
      notes: filler(lang === 'ar' ? 'ملاحظة' : 'note', 500),
      diagnoses: [
        { id: 'd1', code: 'K02.1', name: 'Dental caries into dentine', name_ar: 'تسوس في العاج', kind: 'diagnosis' },
        { id: 'd2', code: 'K04.0', name: 'Pulpitis', name_ar: 'التهاب اللب', kind: 'diagnosis' },
        { id: 'd3', code: 'K05.3', name: 'Chronic periodontitis', name_ar: 'التهاب دواعم السن المزمن', kind: 'diagnosis' },
      ] as never,
      items: [
        item({ id: 'i1', position: 1 }),
        item({ id: 'i2', position: 2, generic_name: 'Ibuprofen', generic_name_ar: 'إيبوبروفين', strength: '400 mg', frequency: 'bid', duration_days: 3, quantity: 6, instructions_en: null, instructions_ar: null }),
        item({
          id: 'i3', position: 3, generic_name: 'Paracetamol', generic_name_ar: 'باراسيتامول', strength: '500 mg', prn: true, prn_reason: lang === 'ar' ? 'عند الألم' : 'when in pain', frequency: 'qid',
          duration_days: 2, quantity: 8, substitution_allowed: false, instructions_en: filler('direction', 300), instructions_ar: filler('تعليمات', 300),
        }),
      ],
    } as never);
    return bytes(await buildPrescriptionBlob({ prescription: rx, letterhead, logo: null, t: await translator(lang), tOther: await translator(lang === 'ar' ? 'en' : 'ar'), locale: lang === 'ar' ? 'ar-EG' : 'en-GB' }));
  },
  'prescription-many': async (lang) => {
    const [{ buildPrescriptionBlob }, { issued, item, letterhead }] = await Promise.all([import('@client/reports/PrescriptionReport'), import('@client/test/components/prescriptions/fixtures')]);
    const rx = issued({ print_language: lang, items: Array.from({ length: 6 }, (_, i) => item({ id: `m${i + 1}`, position: i + 1, instructions_en: 'Complete the full course.', instructions_ar: 'أكمل الكورس كاملًا.' })) } as never);
    return bytes(await buildPrescriptionBlob({ prescription: rx, letterhead, logo: null, t: await translator(lang), tOther: await translator(lang === 'ar' ? 'en' : 'ar'), locale: lang === 'ar' ? 'ar-EG' : 'en-GB' }));
  },
  prescription: async (lang) => {
    const [{ buildPrescriptionBlob }, { issued, letterhead }] = await Promise.all([import('@client/reports/PrescriptionReport'), import('@client/test/components/prescriptions/fixtures')]);
    const rx = issued({ print_language: lang });
    return bytes(await buildPrescriptionBlob({ prescription: rx, letterhead, logo: null, t: await translator(lang), tOther: await translator(lang === 'ar' ? 'en' : 'ar'), locale: lang === 'ar' ? 'ar-EG' : 'en-GB' }));
  },
};
