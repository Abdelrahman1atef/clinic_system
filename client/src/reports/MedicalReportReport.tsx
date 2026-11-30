import type { TFunction } from 'i18next';
import { StyleSheet, View } from '@react-pdf/renderer';
import { ShapedText as Text } from './RtlText';
import type { VisitDocumentWithLetterhead } from '../api/visit-documents';
import { formatLongDay } from '../utils/date';
import { renderPdfBlob } from './pdf';
import {
  InfoBox, LetterheadBlock, Paragraphs, SignatureBoxes, TitleBlock, VisitDocumentPage, bothNames, dateText, dayOf, pairOf, patientRows, type Row,
} from './visitDocumentParts';

/**
 * v1.63.14 (MVP §29 VD5, VD7, VD9, VD11): the medical report - A4, light, every heading in Arabic and English whatever the interface language (it is shown to
 * employers and insurers). Letterhead, title and number, patient (the ID number only when the report holds one), the doctor's wording as an Arabic block (right to
 * left) and an English block (each only when written), the FIXED LINE in both languages (never omitted, under the wording), the signer with a signature and a stamp
 * box. Marks: a sample mark while the wording was not confirmed when it was issued, CANCELLED (with the reason) when cancelled, "Visit cancelled" when the visit
 * was. No verification code, no QR (decision of 2026-11-06) and no leave of any kind.
 */
export interface MedicalReportProps {
  document: VisitDocumentWithLetterhead;
  visitCancelled: boolean;
  /** The clinic's logo as a data URL (react-pdf cannot read an object URL), or null. */
  logo: string | null;
  /** Fixed to English / Arabic. */
  tEn: TFunction;
  tAr: TFunction;
  /** The interface language - the locale of the dates only. */
  language: string;
}

const local = StyleSheet.create({
  wording: { marginTop: 10 },
  fixedLine: { marginTop: 10, borderWidth: 0.75, borderColor: '#999999', padding: 6 },
  fixedEn: { fontSize: 10, fontWeight: 700, textAlign: 'left' as const },
  fixedAr: { fontSize: 10, fontWeight: 700, textAlign: 'right' as const, direction: 'rtl' as const, marginTop: 3 },
  visitCancelled: { marginTop: 8, fontSize: 11, fontWeight: 700, color: '#b00020' },
});

export const MedicalReport = ({ document: doc, visitCancelled, logo, tEn, tAr, language }: MedicalReportProps) => {
  const tr = { tEn, tAr };
  const pair = pairOf(tr);
  const rest = doc.kind === 'medical_rest_recommendation';
  const snapshot = doc.rest_letterhead;
  const letterhead = rest && snapshot ? { clinic: snapshot.clinic, branch: snapshot.branch, patient: null } : doc.letterhead;
  const cancelled = doc.status === 'cancelled';
  const dob = letterhead.patient?.date_of_birth ?? null;
  const gender = letterhead.patient?.gender ?? null;
  const issuer = doc.issuer;
  // the server's fixed line is the one that prints; the catalogue's copy of the same sentence is the fallback, so the line can never be left out
  const fixedKey = rest ? 'visitDocuments.rest.fixed_line' : 'visitDocumentReports.fixed_line';
  const fixedEn = doc.fixed_line?.en || tEn(fixedKey);
  const fixedAr = doc.fixed_line?.ar || tAr(fixedKey);

  // the issue date and the visit sit under the number (one line) - a short report then fits one page with its signature and stamp
  const subline = `${pair('visitDocumentReports.issued_on')}: ‎${dateText(doc.issued_at, language)}‎   ·   ${pair('visitDocumentReports.visit')}: ‎${doc.encounter.encounter_number} · ${formatLongDay(doc.encounter.encounter_date.slice(0, 10), language)}‎`;
  const signer: Row[] = [
    { label: pair('visitDocumentReports.signer_name'), value: bothNames(issuer.name, issuer.name_ar) },
    ...(issuer.specialty ? [{ label: pair('visitDocumentReports.specialty'), value: issuer.specialty }] : []),
    { label: pair('visitDocumentReports.license'), value: issuer.license_number },
  ];
  const cancellation: Row[] = doc.cancelled
    ? [
        { label: pair('visitDocumentReports.cancelled_on'), value: dateText(doc.cancelled.at, language) },
        ...(doc.cancelled.by ? [{ label: pair('visitDocumentReports.cancelled_by'), value: bothNames(doc.cancelled.by.name, doc.cancelled.by.name_ar) }] : []),
        ...(!rest && doc.cancelled.reason ? [{ label: pair('visitDocumentReports.cancel_reason'), value: doc.cancelled.reason }] : []),
      ]
    : [];

  return (
    <VisitDocumentPage
      size="A4"
      language={language}
      marks={{
        cancelled: cancelled ? [tEn('visitDocumentReports.cancelled_mark'), tAr('visitDocumentReports.cancelled_mark')] : undefined,
        sample: doc.wording_confirmed ? undefined : [tEn('visitDocumentReports.sample_mark'), tAr('visitDocumentReports.sample_mark')],
      }}
    >
      <LetterheadBlock letterhead={letterhead} logo={logo} tr={tr} />
      <TitleBlock title={pairOf(tr, ' - ')(rest ? 'visitDocuments.rest.title' : 'visitDocumentReports.title_medical')} number={doc.number} subline={subline} />
      {cancellation.length > 0 && <InfoBox title={pair('visitDocumentReports.cancelled_mark')} rows={cancellation} />}
      {visitCancelled && <Text style={local.visitCancelled}>{pair('visitDocumentReports.visit_cancelled')}</Text>}
      <InfoBox
        title={pair('visitDocumentReports.patient')}
        rows={rest ? [{ label: pair('visitDocuments.rest.patient_name'), value: bothNames(snapshot?.patient_name ?? doc.patient.name, snapshot?.patient_name_ar ?? doc.patient.name_ar) }] : patientRows(
          {
            names: { en: doc.patient.name, ar: doc.patient.name_ar },
            file_number: doc.patient.patient_number,
            id_number: doc.patient_id_number,
            date_of_birth: dob,
            gender,
            on: dayOf(doc.issued_at),
          },
          tr
        )}
      />
      {rest && doc.rest_start && doc.rest_end && (
        <InfoBox title={pair('visitDocuments.rest.period')} rows={[
          { label: pair('visitDocuments.rest.start'), value: dateText(doc.rest_start, language) },
          { label: pair('visitDocuments.rest.end'), value: dateText(doc.rest_end, language) },
        ]} />
      )}
      {doc.body_ar && doc.body_ar.trim() !== '' && (
        <View style={local.wording}>
          <Paragraphs text={doc.body_ar} rtl />
        </View>
      )}
      {doc.body_en && doc.body_en.trim() !== '' && (
        <View style={local.wording}>
          <Paragraphs text={doc.body_en} rtl={false} />
        </View>
      )}
      <View style={local.fixedLine} wrap={false}>
        <Text style={local.fixedEn}>{fixedEn}</Text>
        <Text style={local.fixedAr}>{fixedAr}</Text>
      </View>
      {/* the signer, the signature and the stamp stay together: they move to the next page as one block, never alone */}
      <View wrap={false}>
        <InfoBox title={pair('visitDocumentReports.signer')} rows={signer} />
        <SignatureBoxes tr={tr} assets={doc.provider_assets} />
      </View>
    </VisitDocumentPage>
  );
};

export const buildMedicalReportBlob = (props: MedicalReportProps) => renderPdfBlob(<MedicalReport {...props} />);

export default MedicalReport;
