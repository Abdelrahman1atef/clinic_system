import type { TFunction } from 'i18next';
import { View } from '@react-pdf/renderer';
import type { SkinLesion, Biopsy } from '../api/derm';
import type { ReportOrganizationHeader, ReportPatientHeader } from './builders';
import { ReportDocument, ReportImage, ReportSection, ReportTable } from './ReportDocument';
import { renderPdfBlob } from './pdf';
import { localDigits } from './digits';
import { formatLongDay } from '../utils/date';

/**
 * 038 (MVP v1.34 §27.3 DM10, FR-021): the lesion summary — letterhead, patient, the body map with numbered markers,
 * each lesion's details and latest observation, chosen photographs and biopsy results; Arabic right to left.
 */
export interface SkinSummaryProps {
  patient: ReportPatientHeader;
  organization?: ReportOrganizationHeader | null;
  lesions: readonly SkinLesion[];
  /** The biopsies of each lesion (by lesion id), newest first. */
  biopsies: Readonly<Record<string, readonly Biopsy[]>>;
  /** PNG data URLs of the front and back views (never mirrored). */
  mapImages: readonly string[];
  /** Photographs chosen for the print, as data URLs with their caption. */
  photos: readonly { src: string; caption: string }[];
  rtl: boolean;
  t: TFunction;
}

// 062 FR-004/FR-003: dates are long localised dates, numbers are the document's digits (the printed stored ISO text and Western digits in an Arabic document were the gaps)
const signsOf = (lesion: SkinLesion, t: TFunction, rtl: boolean) => {
  const o = lesion.latest_observation;
  if (!o) return t('derm.report.no_observation');
  const yes = (['asymmetry', 'border_irregular', 'colour_varied', 'diameter_6mm', 'evolving'] as const).filter((f) => o[f] === 'yes').map((f) => t(`derm.abcde.${f}`));
  return `${formatLongDay(o.observed_on, rtl ? 'ar' : 'en')}${o.size_mm != null ? ` · ${localDigits(String(o.size_mm), rtl)} ${t('derm.mm')}` : ''} · ${yes.length ? yes.join(', ') : t('derm.panel.no_signs')}`;
};

const biopsyLine = (b: Biopsy, t: TFunction, rtl: boolean) => {
  if (b.status === 'cancelled') return t('derm.biopsy.state_cancelled', { reason: b.cancel_reason ?? '' });
  if (b.status === 'awaiting_result') return t('derm.biopsy.state_awaiting', { date: formatLongDay(b.taken_on, rtl ? 'ar' : 'en') });
  const diagnosis = b.diagnosis ? (rtl && b.diagnosis.name_ar) || b.diagnosis.name : '';
  return t('derm.biopsy.state_resulted', { diagnosis, margins: b.margins ? t(`derm.margins.${b.margins}`) : '' });
};

export const SkinSummaryReport = ({ patient, organization, lesions, biopsies, mapImages, photos, rtl, t }: SkinSummaryProps) => (
  <ReportDocument title={t('derm.report.summary_title')} patient={patient} organization={organization} rtl={rtl} clinicLetterhead>
    {mapImages.length > 0 && (
      <View style={{ flexDirection: 'row', justifyContent: 'center' }}>
        {mapImages.map((src) => (
          <View key={src.slice(-24)} style={{ width: '45%' }}>
            <ReportImage src={src} />
          </View>
        ))}
      </View>
    )}
    <ReportTable
      title={t('derm.report.lesions')}
      rtl={rtl}
      columns={[t('derm.report.col_number'), t('derm.fields.body_site'), t('derm.fields.lesion_type'), t('derm.fields.size_mm'), t('derm.fields.status'), t('derm.report.col_latest')]}
      rows={lesions.map((l) => [
        localDigits(`#${l.number}`, rtl),
        `${t(`derm.sites.${l.body_site}`)}${l.side !== 'none' ? ` · ${t(`derm.sides.${l.side}`)}` : ''}`,
        t(`derm.types.${l.lesion_type}`),
        l.size_mm != null ? localDigits(String(l.size_mm), rtl) : '—',
        `${t(`derm.statuses.${l.status}`)}${l.warning_abcde || l.clinical_concern ? ` · ${t('derm.flags.warning')}` : ''}`,
        signsOf(l, t, rtl),
      ])}
    />
    {lesions.some((l) => (biopsies[l.id] ?? []).length > 0) && (
      <ReportSection
        title={t('derm.report.biopsies')}
        rtl={rtl}
        lines={lesions.flatMap((l) => (biopsies[l.id] ?? []).map((b) => ({ label: `${localDigits(`#${l.number}`, rtl)} · ${formatLongDay(b.taken_on, rtl ? 'ar' : 'en')} · ${t(`derm.methods.${b.method}`)}`, value: biopsyLine(b, t, rtl) })))}
      />
    )}
    {photos.length > 0 && (
      <View>
        <ReportSection title={t('derm.report.photos')} rtl={rtl} lines={photos.map((p) => ({ label: '', value: p.caption }))} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {photos.map((p) => (
            <View key={p.caption} style={{ width: '48%', margin: '1%' }}>
              <ReportImage src={p.src} />
            </View>
          ))}
        </View>
      </View>
    )}
  </ReportDocument>
);

export const buildSkinSummaryBlob = (props: SkinSummaryProps) => renderPdfBlob(<SkinSummaryReport {...props} />);

export default SkinSummaryReport;
