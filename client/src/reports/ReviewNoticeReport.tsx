import type { TFunction } from 'i18next';
import { StyleSheet, View } from '@react-pdf/renderer';
import { ShapedText as Text } from './RtlText';
import type { ReviewNotice } from '../api/visit-documents';
import { formatLongDay } from '../utils/date';
import { renderPdfBlob } from './pdf';
import {
  InfoBox, LetterheadBlock, Paragraphs, TitleBlock, VisitDocumentPage, bothNames, letterheadPatientNames, pairOf, patientRows,
} from './visitDocumentParts';

/**
 * v1.63.14 (MVP §29 VD6, VD9): the review notice - a short A4 courtesy note (one page even with a long reason) printed from the visit's live data (nothing numbered or stored): letterhead, the
 * title in both languages, the patient, the follow-up date (and time) and reason set large, the clinic's wording as an Arabic and an English block, the doctor.
 * No number, no signature box, no mark.
 */
export interface ReviewNoticeProps {
  notice: ReviewNotice;
  logo: string | null;
  /** #535: the opacity the logo watermarks the page at, derived from the logo's ink; the fallback when unmeasured. */
  logoOpacity?: number | null;
  tEn: TFunction;
  tAr: TFunction;
  /** The interface language - the locale of the dates only. */
  language: string;
}

const local = StyleSheet.create({
  followUp: { marginTop: 10, borderWidth: 1, borderColor: '#555555', padding: 8 },
  followUpLabel: { fontSize: 8, color: '#555555' },
  followUpDate: { fontSize: 15, fontWeight: 700, marginTop: 1 },
  followUpLine: { fontSize: 10, marginTop: 4 },
  wording: { marginTop: 10 },
});

export const ReviewNoticeReport = ({ notice, logo, logoOpacity, tEn, tAr, language }: ReviewNoticeProps) => {
  const tr = { tEn, tAr };
  const pair = pairOf(tr);
  const { letterhead, follow_up: followUp, doctor } = notice;
  const patient = letterhead.patient;
  const on = notice.encounter.encounter_date.slice(0, 10);

  return (
    <VisitDocumentPage size="A4" language={language} logo={logo} logoOpacity={logoOpacity}>
      <LetterheadBlock letterhead={letterhead} logo={logo} tr={tr} />
      <TitleBlock title={pairOf(tr, ' - ')('visitDocumentReports.title_review')} />
      {/* a notice needs the patient's name and file number only: it stays one short page */}
      {patient && (
        <InfoBox
          title={pair('visitDocumentReports.patient')}
          rows={patientRows({ names: letterheadPatientNames(patient), file_number: patient.patient_number, on }, tr)}
        />
      )}
      <View style={local.followUp} wrap={false}>
        <Text style={local.followUpLabel}>{pair('visitDocumentReports.follow_up_date')}</Text>
        <Text style={local.followUpDate}>{formatLongDay(followUp.date.slice(0, 10), language)}</Text>
        {followUp.time && <Text style={local.followUpLine}>{`${pair('visitDocumentReports.follow_up_time')}: ${followUp.time}`}</Text>}
        {followUp.reason && <Text style={local.followUpLine}>{`${pair('visitDocumentReports.follow_up_reason')}: ${followUp.reason}`}</Text>}
        {doctor && <Text style={local.followUpLine}>{`${pair('visitDocumentReports.doctor')}: ${bothNames(doctor.name, doctor.name_ar)}`}</Text>}
      </View>
      {notice.body_ar.trim() !== '' && (
        <View style={local.wording}>
          <Paragraphs text={notice.body_ar} rtl />
        </View>
      )}
      {notice.body_en.trim() !== '' && (
        <View style={local.wording}>
          <Paragraphs text={notice.body_en} rtl={false} />
        </View>
      )}
    </VisitDocumentPage>
  );
};

export const buildReviewNoticeBlob = (props: ReviewNoticeProps) => renderPdfBlob(<ReviewNoticeReport {...props} />);

export default ReviewNoticeReport;
