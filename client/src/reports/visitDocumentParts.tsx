import type { TFunction } from 'i18next';
import { Document, Image, Page, StyleSheet, View } from '@react-pdf/renderer';
import { ShapedText as Text } from './RtlText';
import type { Letterhead } from '../api/visit-documents';
import { ageParts, formatLongAny } from '../utils/date';
import { pairLabel, styles as base } from './ReportDocument';
import { PRINT } from './printStandard';
import { PageFooter } from './PageFooter';
import { WATERMARK_BOX, WATERMARK_OPACITY } from './watermark';

/**
 * v1.63.14 (MVP §29 VD9): the parts the three visit-document prints share - the letterhead, the centred title, a labelled box, wording paragraphs, a table, the page
 * shell with its marks and the signature boxes. A medical document is shown to employers and insurers, so every heading is printed in Arabic and English whatever
 * the interface language: the page itself is left to right, and an Arabic block carries its own direction. Function components only (no hooks) so a test can
 * expand the element tree without a renderer.
 */

/** The two fixed translators: English and Arabic. */
export interface Translators {
  tEn: TFunction;
  tAr: TFunction;
}

/** A heading in both languages: "Medical report / تقرير طبي" (`sep` is ' - ' for titles). */
export const pairOf = ({ tEn, tAr }: Translators, sep = ' / ') => (key: string): string => `${tEn(key)}${sep}${tAr(key)}`;

export interface Row {
  label: string;
  value: string;
}

export interface Column {
  label: string;
  flex: number;
}

const s = StyleSheet.create({
  letterhead: { alignItems: 'center' as const, marginBottom: 6 },
  logo: { width: 52, height: 52, objectFit: 'contain' as const, marginBottom: 3 },
  clinicName: { fontSize: PRINT.type.org, lineHeight: PRINT.leading.heading, fontWeight: 700, textAlign: 'center' as const },
  clinicNameAr: { fontSize: PRINT.type.org, lineHeight: PRINT.leading.heading, fontWeight: 700, textAlign: 'center' as const, direction: 'rtl' as const },
  letterheadLine: { fontSize: PRINT.type.small, lineHeight: PRINT.leading.small, color: '#555555', textAlign: 'center' as const },
  titleBlock: { borderTopWidth: 1, borderTopColor: '#cccccc', borderBottomWidth: 1, borderBottomColor: '#cccccc', paddingVertical: 6, marginBottom: 6 },
  title: { fontSize: PRINT.type.title, lineHeight: PRINT.leading.heading, fontWeight: 700, textAlign: 'center' as const },
  number: { fontSize: 11, textAlign: 'center' as const, marginTop: 2 },
  subline: { fontSize: PRINT.type.small, lineHeight: PRINT.leading.small, color: '#555555', textAlign: 'center' as const, marginTop: 2 },
  box: { borderWidth: 0.75, borderColor: '#999999', padding: 5 },
  row: { flexDirection: 'row' as const, paddingVertical: 1.5 },
  rowLabel: { width: '32%', fontSize: PRINT.type.body, lineHeight: PRINT.leading.small, color: '#555555', paddingRight: PRINT.space.md },
  rowValue: { flex: 1, fontWeight: 500 },
  para: { fontSize: PRINT.type.body, lineHeight: PRINT.leading.small, marginBottom: PRINT.space.sm, textAlign: 'left' as const },
  paraRtl: { fontSize: PRINT.type.body, lineHeight: PRINT.leading.small, marginBottom: PRINT.space.sm, textAlign: 'right' as const, direction: 'rtl' as const },
  gap: { height: 6 },
  paraTight: { marginBottom: 0 },
  // the rule under the header sits on each cell, not on the row: a cell that wraps carries the rule down to its own bottom, and a row measured from one line cannot draw it in the wrong place
  tableHead: { flexDirection: 'row' as const, paddingVertical: 2 },
  tableRow: { flexDirection: 'row' as const, borderBottomWidth: 0.5, borderBottomColor: '#dddddd', paddingVertical: 2 },
  headCell: { fontSize: PRINT.type.small, lineHeight: PRINT.leading.small, fontWeight: 600, paddingRight: PRINT.space.sm, borderBottomWidth: 1, borderBottomColor: '#999999' },
  cell: { fontSize: PRINT.type.table, lineHeight: PRINT.leading.table, paddingRight: PRINT.space.sm },
  boxes: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, marginTop: 8, direction: 'ltr' as const },
  signBox: { width: '45%', height: 46, borderWidth: 0.75, borderColor: '#999999', padding: 4 },
  signLabel: { fontSize: 7, color: '#555555' },
  sampleMark: {
    position: 'absolute' as const, top: '58%', left: 0, right: 0, alignItems: 'center' as const, opacity: 0.18, transform: 'rotate(-30deg)',
  },
  sampleText: { fontSize: 24, fontWeight: 700, color: '#b00020', textAlign: 'center' as const },
  cancelledMark: { position: 'absolute' as const, top: '38%', left: 0, right: 0, alignItems: 'center' as const, opacity: 0.16, transform: 'rotate(-30deg)' },
  /** #535: the clinic's logo behind the content, in the band `reports/watermark.ts` places it in (never beside a state mark). */
  watermark: {
    position: 'absolute' as const, top: WATERMARK_BOX.top, left: WATERMARK_BOX.left, width: WATERMARK_BOX.width, height: WATERMARK_BOX.height,
    objectFit: 'contain' as const,
  },
  cancelledText: { fontSize: 60, fontWeight: 700, color: '#b00020', textAlign: 'center' as const },
});

/** The mixed text of one name: "Sara Ali / سارة علي" (the Arabic left out when there is none or it is the same). */
export const bothNames = (en: string, ar: string | null | undefined): string => [en, ar].filter((n, i, all): n is string => !!n && all.indexOf(n) === i).join(' / ');

const ARABIC_RANGE = /[؀-ۿݐ-ݿ]/;
const STRONG_LETTER = /[A-Za-z؀-ۿݐ-ݿ]/;

/** True when the first letter of the text is Arabic (a free-text note in a visit may be written in either language). */
export const startsArabic = (text: string): boolean => {
  const first = text.match(STRONG_LETTER)?.[0];
  return first !== undefined && ARABIC_RANGE.test(first);
};

/** A date: a plain `YYYY-MM-DD` day as a calendar day, an instant in the device's zone - both in the interface language's locale. */
export const dateText = (value: string, language: string): string => formatLongAny(value, language);

/** The clinic's calendar day of an instant, as the report prints and measures the age on. */
export const dayOf = (iso: string): string => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * The wording in paragraphs: a newline starts a new paragraph and an empty line is a gap. `rtl` fixes the direction; left out, every line follows its own first
 * letter. `tight` drops the paragraph gap under the last line, so the block that follows it starts on the next line instead of a paragraph below it.
 */
export const Paragraphs = ({ text, rtl, tight }: { text: string; rtl?: boolean; tight?: boolean }) => {
  const lines = text.split(/\r?\n/);
  const lastLine = lines.reduce((last, line, i) => (line.trim() === '' ? last : i), -1);
  return (
    <View>
      {lines.map((line, i) =>
        line.trim() === '' ? (
          <View key={i} style={s.gap} />
        ) : (
          <Text key={i} style={[(rtl ?? startsArabic(line)) ? s.paraRtl : s.para, tight && i === lastLine ? s.paraTight : undefined]}>
            {line}
          </Text>
        )
      )}
    </View>
  );
};

/**
 * The two languages of one note: English first and its Arabic directly under it, with no paragraph gap between them - the pairing the prescription's dose lines
 * already print. A note that exists in both languages then reads as one note printed twice, not as two notes that happen to say the same thing. Each language keeps
 * its own paragraphs, and a language that is empty is left out.
 */
export const PairedWording = ({ en, ar }: { en?: string | null; ar?: string | null }) => {
  const blocks = [
    { text: en ?? '', rtl: false },
    { text: ar ?? '', rtl: true },
  ].filter((block) => block.text.trim() !== '');
  if (blocks.length === 0) return null;
  return (
    <View>
      {blocks.map((block, i) => (
        <Paragraphs key={i} text={block.text} rtl={block.rtl} tight={i < blocks.length - 1} />
      ))}
    </View>
  );
};

/** A titled box of label / value rows; nothing at all when there is no row. */
export const InfoBox = ({ title, rows }: { title: string; rows: Row[] }) =>
  rows.length === 0 ? null : (
    <View style={base.section}>
      <Text style={base.sectionTitle}>{title}</Text>
      <View style={s.box}>
        {rows.map((row, i) => (
          <View key={i} style={s.row} wrap={false}>
            <Text style={s.rowLabel}>{pairLabel(row.label)}</Text>
            <Text style={s.rowValue}>{row.value}</Text>
          </View>
        ))}
      </View>
    </View>
  );

/** A titled paragraph block (a note in the visit); left out when the text is empty. */
export const NoteBlock = ({ title, text }: { title: string; text: string | null | undefined }) =>
  text && text.trim() !== '' ? (
    <View style={base.section}>
      <Text style={base.sectionTitle}>{title}</Text>
      <Paragraphs text={text} />
    </View>
  ) : null;

/** A titled table with the column headers repeated in no row but the first; rows never split across pages. */
export const DataTable = ({ title, columns, rows }: { title: string; columns: Column[]; rows: string[][] }) => (
  <View style={base.section}>
    <Text style={base.sectionTitle}>{title}</Text>
    <View style={s.tableHead} wrap={false}>
      {columns.map((c, i) => (
        <Text key={i} style={[s.headCell, { flex: c.flex }]}>
          {pairLabel(c.label)}
        </Text>
      ))}
    </View>
    {rows.map((row, r) => (
      <View key={r} style={s.tableRow} wrap={false}>
        {row.map((cell, i) => (
          <Text key={i} style={[s.cell, { flex: columns[i]?.flex ?? 1 }]}>
            {cell}
          </Text>
        ))}
      </View>
    ))}
  </View>
);

/** The letterhead: logo, the clinic's names (English, then Arabic), its licence, the branch's address and phone. */
export const LetterheadBlock = ({ letterhead, logo, tr }: { letterhead: Letterhead; logo: string | null; tr: Translators }) => {
  const { clinic, branch } = letterhead;
  if (!clinic) return null;
  const pair = pairOf(tr);
  const address = [branch?.address, branch?.city].filter(Boolean).join(', ');
  const phone = branch?.phone ?? clinic.phone;
  return (
    <View style={s.letterhead}>
      {logo && <Image src={logo} style={s.logo} />}
      <Text style={s.clinicName}>{clinic.name}</Text>
      {clinic.name_ar && clinic.name_ar !== clinic.name && <Text style={s.clinicNameAr}>{clinic.name_ar}</Text>}
      {/* a number inside a mixed Arabic / English line keeps its own direction: LRM marks keep a leading + from jumping to the end */}
      {clinic.license_number && <Text style={s.letterheadLine}>{`${pair('visitDocumentReports.clinic_license')}: ‎${clinic.license_number}‎`}</Text>}
      {address !== '' && <Text style={s.letterheadLine}>{address}</Text>}
      {phone && <Text style={s.letterheadLine}>{`${pair('visitDocumentReports.phone')}: ‎${phone}‎`}</Text>}
    </View>
  );
};

/** The centred title (both languages) and, for a numbered document, its number under it. */
export const TitleBlock = ({ title, number, subline }: { title: string; number?: string; subline?: string }) => (
  <View style={s.titleBlock}>
    <Text style={s.title}>{title}</Text>
    {number && <Text style={s.number}>{number}</Text>}
    {subline && <Text style={s.subline}>{subline}</Text>}
  </View>
);

export interface PatientForRows {
  names: { en: string; ar: string | null };
  file_number: string;
  /** Only the medical report passes it (VD5). */
  id_number?: string | null;
  date_of_birth?: string | null;
  gender?: string | null;
  /** The day the age is counted on (`YYYY-MM-DD`). */
  on: string;
}

/** The patient box rows: name, file number, ID number only when given, age and gender only when known. */
export const patientRows = (p: PatientForRows, tr: Translators): Row[] => {
  const pair = pairOf(tr);
  const rows: Row[] = [
    { label: pair('visitDocumentReports.patient_name'), value: bothNames(p.names.en, p.names.ar) },
    { label: pair('visitDocumentReports.file_number'), value: p.file_number },
  ];
  if (p.id_number) rows.push({ label: pair('visitDocumentReports.id_number'), value: p.id_number });
  const age = p.date_of_birth ? ageParts(p.date_of_birth, p.on) : null;
  if (age) {
    const months = age.years * 12 + age.months;
    rows.push({
      label: pair('visitDocumentReports.age'),
      value:
        months < 24
          ? `${tr.tEn('visitDocumentReports.age_months', { count: months })} / ${tr.tAr('visitDocumentReports.age_months', { count: months })}`
          : `${tr.tEn('visitDocumentReports.age_years', { count: age.years })} / ${tr.tAr('visitDocumentReports.age_years', { count: age.years })}`,
    });
  }
  if (p.gender === 'male' || p.gender === 'female') rows.push({ label: pair('visitDocumentReports.gender'), value: pair(`visitDocumentReports.genders.${p.gender}`) });
  return rows;
};

/** The names of the letterhead's patient (English, Arabic) - the review notice and the detailed report have no other source. */
export const letterheadPatientNames = (patient: NonNullable<Letterhead['patient']>): { en: string; ar: string | null } => ({
  en: `${patient.first_name} ${patient.last_name}`.trim(),
  ar: `${patient.first_name_ar ?? ''} ${patient.last_name_ar ?? ''}`.trim() || null,
});

/** The signature and stamp boxes, always left to right (signature left, stamp right). */
export const SignatureBoxes = ({ tr, assets }: { tr: Translators; assets?: { signature: string | null; stamp: string | null } | null }) => {
  const pair = pairOf(tr);
  return (
    <View style={s.boxes} wrap={false}>
      <View style={s.signBox}>
        <Text style={s.signLabel}>{pair('visitDocumentReports.signature')}</Text>
        {assets?.signature && <Image src={assets.signature} style={{ height: 26, objectFit: 'contain' }} />}
      </View>
      <View style={s.signBox}>
        <Text style={s.signLabel}>{pair('visitDocumentReports.stamp')}</Text>
        {assets?.stamp && <Image src={assets.stamp} style={{ height: 26, objectFit: 'contain' }} />}
      </View>
    </View>
  );
};

export interface PageMarks {
  /** The two lines (English, Arabic) of the large mark of a cancelled document (CANCELLED / ملغى). It replaces the sample mark: a cancelled report carries one mark, not two on top of each other. */
  cancelled?: [string, string];
  /** The two lines (English, Arabic) of the sample mark of an unconfirmed wording. */
  sample?: [string, string];
}

/**
 * The page shell of the three prints: a light page, the marks on every page, the content. Never carries a code or a QR (decision of 2026-11-06).
 *
 * #535: the clinic's logo is the page's watermark, drawn behind the content. A page that already carries a mark of its own (a cancelled
 * report, an unconfirmed wording's sample mark) keeps that mark alone - one mark per page, the rule `reports/watermark.ts` states.
 */
export const VisitDocumentPage = ({ size, marks = {}, language, logo, logoOpacity, children }: {
  size: 'A4' | 'A5'; marks?: PageMarks; language: string; logo?: string | null; logoOpacity?: number | null; children: React.ReactNode;
}) => (
  <Document>
    <Page size={size} style={size === 'A5' ? base.pageA5 : base.page}>
      {!marks.cancelled && !marks.sample && logo && (
        <Image fixed src={logo} style={[s.watermark, { opacity: logoOpacity ?? WATERMARK_OPACITY.fallback }]} />
      )}
      {marks.cancelled && (
        <View fixed style={s.cancelledMark}>
          <Text style={s.cancelledText}>{marks.cancelled[0]}</Text>
          <Text style={s.cancelledText}>{marks.cancelled[1]}</Text>
        </View>
      )}
      {marks.sample && !marks.cancelled && (
        <View fixed style={s.sampleMark}>
          <Text style={s.sampleText}>{marks.sample[0]}</Text>
          <Text style={s.sampleText}>{marks.sample[1]}</Text>
        </View>
      )}
      {children}
      <PageFooter language={language} />
    </Page>
  </Document>
);
