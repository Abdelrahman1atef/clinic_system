import type { TFunction } from 'i18next';
import { Image, StyleSheet, View } from '@react-pdf/renderer';
import { ShapedText as Text } from './RtlText';
import type { DetailedReport as DetailedReportData, DetailedReportAttachment } from '../api/visit-documents';
import { amount } from '../components/prescriptions/labels';
import { PRINT } from './printStandard';
import { INTAKE_FIELD_NAMES, formatIntakeNumber, pressureText, valueWithUnit, type IntakeFieldName } from '../components/intake/intake';
import { toothLabelOf, type LabelMode } from '../components/dental/teeth';
import { dateLocale, formatLongDay } from '../utils/date';
import { renderPdfBlob } from './pdf';
import { styles as base } from './ReportDocument';
import {
  DataTable, InfoBox, LetterheadBlock, NoteBlock, TitleBlock, VisitDocumentPage, bothNames, dateText, letterheadPatientNames, pairOf, patientRows, type Row,
} from './visitDocumentParts';

/**
 * v1.63.14 (MVP §29 VD10, FR-084/FR-085): the detailed doctor's report - A4, light, headings in both languages. Letterhead, patient, the visit, the complaint and
 * notes, the diagnoses and the procedures as tables (teeth in the user's print notation), the issued prescriptions and the intake only when the printer may read
 * them (`null` = the section is left out entirely), the follow-up, then the attachments the doctor ticked: JPEG / PNG images embedded at the page width under
 * their title, date and teeth (one block each, never split across pages, at most 10), every other attachment listed by name and date. Money is never printed:
 * the report reads no money field.
 */

/** VD10: at most this many images are embedded. */
export const MAX_EMBEDDED_IMAGES = 10;

export interface EmbeddedImage {
  /** The attachment's document id. */
  id: string;
  /** The image as a data URL (react-pdf cannot read an object URL). */
  src: string;
}

export interface DetailedReportProps {
  report: DetailedReportData;
  logo: string | null;
  /** #535: the opacity the logo watermarks the page at, derived from the logo's ink; the fallback when unmeasured. */
  logoOpacity?: number | null;
  /** The ticked images, already read; only those the report lists as `embeddable` are drawn, and no more than ten. */
  images: readonly EmbeddedImage[];
  tEn: TFunction;
  tAr: TFunction;
  /** The interface language - the locale of the dates only. */
  language: string;
  /** The print notation (`printLabelMode` of the user's choice: Palmer prints as FDI). */
  toothMode: Exclude<LabelMode, 'palmer'>;
}

const local = StyleSheet.create({
  rx: { marginTop: 5, paddingBottom: 4, borderBottomWidth: 0.5, borderBottomColor: '#dddddd' },
  rxNumber: { fontSize: 10, fontWeight: 600 },
  rxDrug: { fontSize: 10, fontWeight: 700, marginTop: 3 },
  rxLine: { fontSize: 9 },
  // the Arabic dose line sits under its medicine on a left-to-right bilingual page: aligned to the block's start, like the English line above it, not to the far edge of the sheet
  rxLineAr: { fontSize: 9, textAlign: 'left' as const, direction: 'rtl' as const },
  attachment: { marginTop: 8 },
  attachmentTitle: { fontSize: 10, fontWeight: 600 },
  attachmentMeta: { fontSize: 9, color: '#555555', marginBottom: 3 },
  attachmentImage: { width: '100%', maxHeight: 420, objectFit: 'contain' as const },
  listLine: { fontSize: 9, paddingVertical: 1 },
  visitCancelled: { marginTop: 8, fontSize: 11, fontWeight: 700, color: '#b00020' },
  notation: { fontSize: PRINT.type.small, lineHeight: PRINT.leading.small, color: '#555555', marginTop: PRINT.space.sm },
});

/** The embedded images of a report: ticked, listed as embeddable, in the order given, at most ten. */
export const embeddedOf = (attachments: readonly DetailedReportAttachment[] | null, images: readonly EmbeddedImage[]): { image: EmbeddedImage; attachment: DetailedReportAttachment }[] => {
  const byId = new Map((attachments ?? []).filter((a) => a.embeddable).map((a) => [a.id, a] as const));
  const seen = new Set<string>();
  const picked: { image: EmbeddedImage; attachment: DetailedReportAttachment }[] = [];
  for (const image of images) {
    const attachment = byId.get(image.id);
    if (!attachment || seen.has(image.id)) continue;
    seen.add(image.id);
    picked.push({ image, attachment });
  }
  return picked.slice(0, MAX_EMBEDDED_IMAGES);
};

const numberOf = (value: unknown): number | null => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

/** The intake's rows - only the keys that hold a value; the blood pressure is one row; the values in Latin digits with their fixed units. */
export const intakeRows = (intake: Record<string, unknown>, tEn: TFunction, tAr: TFunction): Row[] => {
  const pair = pairOf({ tEn, tAr });
  const rows: Row[] = [];
  const systolic = numberOf(intake.systolic);
  const diastolic = numberOf(intake.diastolic);
  if (systolic !== null || diastolic !== null) rows.push({ label: pair('intake.fields.blood_pressure'), value: `${pressureText(systolic, diastolic, 'en')} ${tEn('intake.units.mmhg')}` });
  const fields: IntakeFieldName[] = INTAKE_FIELD_NAMES.filter((f) => f !== 'systolic' && f !== 'diastolic');
  for (const field of fields) {
    const value = numberOf(intake[field]);
    if (value === null) continue;
    let text = valueWithUnit(field, value, tEn, 'en');
    if (field === 'blood_glucose' && (intake.glucose_timing === 'fasting' || intake.glucose_timing === 'random')) text += ` (${tEn(`intake.glucose_timing.${intake.glucose_timing}`)})`;
    rows.push({ label: pair(`intake.fields.${field}`), value: text });
  }
  const bmi = numberOf(intake.bmi);
  if (bmi !== null) rows.push({ label: pair('intake.bmi'), value: formatIntakeNumber(bmi, 'en') });
  if (typeof intake.notes === 'string' && intake.notes.trim() !== '') rows.push({ label: pair('intake.fields.notes'), value: intake.notes });
  return rows;
};

export const DetailedReport = ({ report, logo, logoOpacity, images, tEn, tAr, language, toothMode }: DetailedReportProps) => {
  const tr = { tEn, tAr };
  const pair = pairOf(tr);
  const { letterhead, encounter } = report;
  const patient = letterhead.patient;
  const day = encounter.encounter_date.slice(0, 10);
  const teeth = (numbers: readonly number[]) => numbers.map((n) => toothLabelOf(n, toothMode)).join(', ');

  const visit: Row[] = [
    { label: pair('visitDocumentReports.visit_number'), value: encounter.encounter_number },
    { label: pair('visitDocumentReports.visit_date'), value: formatLongDay(day, language) },
    ...(encounter.start_time ? [{ label: pair('visitDocumentReports.visit_time'), value: [encounter.start_time, encounter.end_time].filter(Boolean).map((at) => clock(at as string, language)).join(' - ') }] : []),
    ...(report.doctor ? [{ label: pair('visitDocumentReports.doctor'), value: bothNames(report.doctor.name, report.doctor.name_ar) }] : []),
  ];

  const diagnosisRows = report.diagnoses.map((d) => [
    d.code ?? '—',
    bothNames(d.name, d.name_ar),
    d.certainty ? pair(`visitDocumentReports.certainty.${d.certainty}`) : '—',
    d.tooth_numbers.length > 0 ? teeth(d.tooth_numbers) : '—',
  ]);
  const procedureRows = report.procedures.map((p) => [
    p.name,
    p.tooth_number !== null ? toothLabelOf(p.tooth_number, toothMode) : '—',
    p.surfaces.length > 0 ? p.surfaces.join(', ') : '—',
    p.kind ? pair(`dental.procedure_kind.${p.kind}`) : '—',
    pair(`visitDocumentReports.status.${p.status}`),
    p.planned ? pair('visitDocumentReports.yes') : '—',
  ]);

  const intake = report.intake ? intakeRows(report.intake, tEn, tAr) : [];
  const followUp = report.follow_up;
  const followUpRows: Row[] = [
    ...(followUp.date ? [{ label: pair('visitDocumentReports.follow_up_date'), value: formatLongDay(followUp.date.slice(0, 10), language) }] : []),
    ...(followUp.notes && followUp.notes.trim() !== '' ? [{ label: pair('visitDocumentReports.follow_up_notes'), value: followUp.notes }] : []),
  ];

  const embedded = embeddedOf(report.attachments, images);
  const embeddedIds = new Set(embedded.map((e) => e.attachment.id));
  const listed = (report.attachments ?? []).filter((a) => !embeddedIds.has(a.id));
  const showsTeeth = report.diagnoses.some((d) => d.tooth_numbers.length > 0) || report.procedures.some((p) => p.tooth_number !== null) || embedded.some((e) => e.attachment.tooth_numbers.length > 0);

  return (
    <VisitDocumentPage size="A4" language={language} logo={logo} logoOpacity={logoOpacity}>
      <LetterheadBlock letterhead={letterhead} logo={logo} tr={tr} />
      <TitleBlock title={pairOf(tr, ' - ')('visitDocumentReports.title_detailed')} />
      {patient && (
        <InfoBox
          title={pair('visitDocumentReports.patient')}
          rows={patientRows({ names: letterheadPatientNames(patient), file_number: patient.patient_number, date_of_birth: patient.date_of_birth, gender: patient.gender, on: day }, tr)}
        />
      )}
      <InfoBox title={pair('visitDocumentReports.visit_header')} rows={visit} />
      {encounter.status === 'cancelled' && <Text style={local.visitCancelled}>{pair('visitDocumentReports.visit_cancelled')}</Text>}
      <NoteBlock title={pair('visitDocumentReports.complaint')} text={report.complaint} />
      <NoteBlock title={pair('visitDocumentReports.clinical_notes')} text={report.clinical_notes} />
      <NoteBlock title={pair('visitDocumentReports.examination_notes')} text={report.examination_notes} />
      {diagnosisRows.length > 0 && (
        <DataTable
          title={pair('visitDocumentReports.diagnoses')}
          columns={[
            { label: pair('visitDocumentReports.col_code'), flex: 1.2 },
            { label: pair('visitDocumentReports.col_name'), flex: 3 },
            { label: pair('visitDocumentReports.col_certainty'), flex: 1.8 },
            { label: pair('visitDocumentReports.col_teeth'), flex: 1.2 },
          ]}
          rows={diagnosisRows}
        />
      )}
      {procedureRows.length > 0 && (
        <DataTable
          title={pair('visitDocumentReports.procedures')}
          columns={[
            { label: pair('visitDocumentReports.col_procedure'), flex: 2.4 },
            { label: pair('visitDocumentReports.col_tooth'), flex: 0.9 },
            { label: pair('visitDocumentReports.col_surfaces'), flex: 1 },
            { label: pair('visitDocumentReports.col_kind'), flex: 2 },
            { label: pair('visitDocumentReports.col_status'), flex: 1.7 },
            { label: pair('visitDocumentReports.col_plan'), flex: 1.1 },
          ]}
          rows={procedureRows}
        />
      )}
      {showsTeeth && <Text style={local.notation}>{`${tEn('reports.tooth_notation', { notation: tEn(`dental.label_mode.${toothMode}`) })} / ${tAr('reports.tooth_notation', { notation: tAr(`dental.label_mode.${toothMode}`) })}`}</Text>}
      {report.prescriptions !== null && report.prescriptions.length > 0 && (
        <View style={base.section}>
          <Text style={base.sectionTitle}>{pair('visitDocumentReports.prescriptions')}</Text>
          {report.prescriptions.map((rx) => (
            <View key={rx.id} style={local.rx}>
              <Text style={local.rxNumber}>{`${pair('visitDocumentReports.prescription_number')}: ${rx.number ?? '—'}`}</Text>
              {rx.items.map((item, i) => (
                <View key={i} wrap={false}>
                  <Text style={local.rxDrug}>{`${i + 1}. ${item.strength ? `${item.generic_name} ${item.strength}` : item.generic_name} · ${tEn(`prescriptions.forms.${item.form}`)}`}</Text>
                  <Text style={local.rxLine}>{doseLine(item, tEn)}</Text>
                  <Text style={local.rxLineAr}>{doseLine(item, tAr)}</Text>
                </View>
              ))}
            </View>
          ))}
        </View>
      )}
      {report.intake !== null && <InfoBox title={pair('visitDocumentReports.intake')} rows={intake} />}
      <InfoBox title={pair('visitDocumentReports.follow_up')} rows={followUpRows} />
      {embedded.map(({ image, attachment }, index) => (
        <View key={image.id} style={local.attachment} wrap={false}>
          {/* the heading travels with the first image: never alone at the bottom of a page */}
          {index === 0 && <Text style={base.sectionTitle}>{pair('visitDocumentReports.attachments')}</Text>}
          <Text style={local.attachmentTitle}>{attachment.title?.trim() || attachment.file_name}</Text>
          <Text style={local.attachmentMeta}>
            {[dateText(attachment.created_at, language), attachment.tooth_numbers.length > 0 ? `${pair('visitDocumentReports.col_teeth')}: ${teeth(attachment.tooth_numbers)}` : null].filter(Boolean).join(' · ')}
          </Text>
          <Image src={image.src} style={local.attachmentImage} />
        </View>
      ))}
      {listed.length > 0 && (
        <View style={base.section}>
          <Text style={base.sectionTitle}>{pair('visitDocumentReports.attachments_not_embedded')}</Text>
          {listed.map((a) => (
            <Text key={a.id} style={local.listLine}>{`${a.title?.trim() || a.file_name} · ${dateText(a.created_at, language)}`}</Text>
          ))}
        </View>
      )}
    </VisitDocumentPage>
  );
};

/** The clock time of an instant (HH:mm) in the device's zone, in the interface language's digits. */
const clock = (iso: string, language: string): string => new Date(iso).toLocaleTimeString(dateLocale(language), { hour: '2-digit', minute: '2-digit' });

/** "1 capsule · three times a day · 5 days" in one language. */
const doseLine = (
  item: { dose: number; dose_unit: string; frequency: string; duration_days: number | null },
  t: TFunction
): string =>
  [
    `${amount(item.dose)} ${t(`prescriptions.units.${item.dose_unit}`)}`,
    t(`prescriptions.frequencies.${item.frequency}`),
    ...(item.frequency !== 'stat' && item.duration_days ? [t('prescriptions.item.days', { count: item.duration_days })] : []),
  ].join(' · ');

/** Builds the PDF; `embeddedOf` keeps the embeddable ticked images and cuts them to the ten the report allows before anything is drawn. */
export const buildDetailedReportBlob = (props: DetailedReportProps) => renderPdfBlob(<DetailedReport {...props} />);

export default DetailedReport;
