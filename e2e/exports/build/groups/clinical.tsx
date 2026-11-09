/**
 * The clinical documents: the dental chart, the periodontal exam and the stability report, the visit summary, the skin lesion summary and the photo consent form.
 * Each builder calls the report's real `build...Blob` with what the page passes it (`can` all, `rtl` and `t` of the language). Two things the pages add in a browser are left out:
 * the chart / graph / body-map images (they need a canvas; the chart and perio pages pass none today either, the skin summary page passes the body maps).
 */
import { bytes, translator, type Builder, type Lang } from '../common';
import type { PlanDetail } from '@client/api/treatment-plans';
import { fixedPlan, perSessionPlan } from '../../fixtures/plan';
import { chartSource, patient, perioSource, skinBiopsies, skinLesions, stabilitySource, visitSource } from '../../fixtures/clinical';

const can = () => true;

const plan = (make: () => PlanDetail) => async (lang: Lang) => {
  const { buildTreatmentPlanReportBlob } = await import('@client/reports/TreatmentPlanReport');
  const t = await translator(lang);
  return bytes(await buildTreatmentPlanReportBlob({ plan: make(), currency: 'SAR', labelMode: 'universal', rtl: lang === 'ar', t: t as never }));
};

export const builders: Record<string, Builder> = {
  'plan-per-session': plan(perSessionPlan),
  'plan-fixed': plan(fixedPlan),
  'chart-report': async (lang) => {
    const { buildChartReportBlob } = await import('@client/reports/ChartReport');
    const t = await translator(lang);
    return bytes(await buildChartReportBlob({ source: chartSource(t, lang), can, rtl: lang === 'ar', t: t as never }));
  },
  'perio-report': async (lang) => {
    const { buildPerioReportBlob } = await import('@client/reports/PerioReport');
    const t = await translator(lang);
    return bytes(await buildPerioReportBlob({ source: perioSource(t, lang), can, rtl: lang === 'ar', t: t as never }));
  },
  'stability-report': async (lang) => {
    const { buildStabilityReportBlob } = await import('@client/reports/StabilityReport');
    const t = await translator(lang);
    return bytes(await buildStabilityReportBlob({ source: stabilitySource(t, lang), can, rtl: lang === 'ar', t: t as never }));
  },
  'visit-summary': async (lang) => {
    const { buildVisitReportBlob } = await import('@client/reports/VisitReport');
    const t = await translator(lang);
    return bytes(await buildVisitReportBlob({ source: visitSource(t, lang), can, rtl: lang === 'ar', t: t as never }));
  },
  'skin-summary': async (lang) => {
    const [{ buildSkinSummaryBlob }, { buildOrganizationHeader }] = await Promise.all([import('@client/reports/SkinSummaryReport'), import('@client/reports/builders')]);
    const t = await translator(lang);
    const organization = buildOrganizationHeader({ name: 'Smile Clinic', name_ar: 'عيادة الابتسامة', tax_id: '300012345600003' }, null, t('reports.tax_number'));
    return bytes(await buildSkinSummaryBlob({ patient, organization, lesions: skinLesions(), biopsies: skinBiopsies(), mapImages: [], photos: [], rtl: lang === 'ar', t }));
  },
  'photo-consent': async (lang) => {
    const [{ buildPhotoConsentBlob }, { buildOrganizationHeader }] = await Promise.all([import('@client/reports/PhotoConsentReport'), import('@client/reports/builders')]);
    const t = await translator(lang);
    const organization = buildOrganizationHeader({ name: 'Smile Clinic', name_ar: 'عيادة الابتسامة', tax_id: '300012345600003' }, null, t('reports.tax_number'));
    return bytes(await buildPhotoConsentBlob({ patient, organization, rtl: lang === 'ar', t }));
  },
};
