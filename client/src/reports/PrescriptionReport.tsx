import type { TFunction } from 'i18next';
import { Image, Path, Svg, View, StyleSheet } from '@react-pdf/renderer';
import { Text } from './RtlText';
import type { Letterhead, Prescription } from '../api/prescriptions';
import { amount, directionsOf, doseParts, drugLine } from '../components/prescriptions/labels';
import { ReportDocument, ReportSection, blockIsWide, styles } from './ReportDocument';
import type { ReportLine } from './builders';
import { renderPdfBlob } from './pdf';
import { qrPathOf, type QrPath } from './qr';

/**
 * 053 (MVP v1.51 §28 RX15, D6): the prescription's print — A5 (A4 by the clinic's setting), headings in both languages, the page
 * in the prescription's language (right to left in Arabic). Letterhead with the clinic's licence, the number and date, the
 * patient (age, gender, ID, weight when known), the insurance box on the insurance route, the ICD-10 diagnoses, the allergies,
 * the numbered drugs — Latin generic name, form, strength; dose · frequency · days · quantity; PRN reason; "Do not
 * substitute"; directions in the print language — the notes, the prescriber with signature and stamp boxes, and a QR of
 * "RX-… · code". A cancelled prescription reprints under CANCELLED (RX8). A light island: fixed print colours.
 */
export interface PrescriptionReportProps {
  prescription: Prescription;
  letterhead: Letterhead;
  /** The clinic's logo as a data URL (react-pdf cannot read an object URL), or null. */
  logo: string | null;
  /** #535: the opacity the logo watermarks the page at, derived from the logo's ink; the fallback when unmeasured. */
  logoOpacity?: number | null;
  /** Fixed to the prescription's language. */
  t: TFunction;
  /** Fixed to the other language — the second half of every heading. */
  tOther: TFunction;
  /** `dateLocale()` of the prescription's language. */
  locale: string;
}

const local = StyleSheet.create({
  item: { marginTop: 5, paddingBottom: 4, borderBottomWidth: 0.5, borderBottomColor: '#dddddd' },
  itemCompact: { marginTop: 3, paddingBottom: 2 },
  itemName: { fontSize: 10, fontWeight: 700 },
  itemLine: { fontSize: 9 },
  directions: { fontSize: 9, color: '#333333', marginTop: 2 },
  flag: { fontSize: 8, color: '#b00020', marginTop: 1 },
  boxes: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, marginTop: 12 },
  boxesRtl: { flexDirection: 'row-reverse' as const, justifyContent: 'space-between' as const, marginTop: 12 },
  boxesCompact: { marginTop: 5 },
  box: { width: '34%', height: 36, borderWidth: 0.75, borderColor: '#999999', padding: 4 },
  boxLabel: { fontSize: 7, color: '#555555' },
  qr: { flexDirection: 'row' as const, alignItems: 'center' as const, marginTop: 10 },
  qrRtl: { flexDirection: 'row-reverse' as const, alignItems: 'center' as const, marginTop: 10 },
  qrText: { fontSize: 6, marginTop: 2, textAlign: 'center' as const },
  qrColumn: { width: '26%', alignItems: 'center' as const },
  itemHead: { flexDirection: 'row' as const, columnGap: 4 },
  itemHeadRtl: { flexDirection: 'row-reverse' as const, columnGap: 4 },
  dose: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, columnGap: 4 },
  doseRtl: { flexDirection: 'row-reverse' as const, flexWrap: 'wrap' as const, columnGap: 4 },
});

/** Whole years (and months under two years) from the months the server copied at issue. */
const ageText = (months: number | null, t: TFunction): string | null => {
  if (months === null) return null;
  return months < 24 ? t('prescriptions.report.age_months', { count: months }) : t('prescriptions.report.age_years', { count: Math.floor(months / 12) });
};

export const PrescriptionReport = ({ prescription: rx, letterhead, logo, logoOpacity, t, tOther, locale, qr }: PrescriptionReportProps & { qr: QrPath | null }) => {
  const rtl = rx.print_language === 'ar';
  // Planner decision of 2026-11-08: a prescription prints Western digits on every line, the footer and the dates included - its drug names and doses are Latin and a pharmacist
  // reads them, and FR-003 wants one digit system per document. (053 D6 only fixes the Latin generic names and the directions in the patient's language.)
  const latin = rtl ? new Intl.Locale(locale, { numberingSystem: 'latn' }).toString() : locale;
  const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(latin, { timeZone: 'UTC', dateStyle: 'long' });
  const both = (key: string) => `${t(key)} / ${tOther(key)}`;
  const clinic = letterhead.clinic;
  const patient = letterhead.patient;
  const branch = letterhead.branch;
  const date = rx.issued_at ? new Date(rx.issued_at).toLocaleDateString(latin, { dateStyle: 'long' }) : '—';
  const prescriber = rx.prescriber_snapshot;
  const a5 = clinic?.paper_size !== 'a4';
  const section = a5 ? styles.sectionA5 : styles.section;
  const sectionTitle = a5 ? styles.sectionTitleA5 : styles.sectionTitle;
  const name = (en: string, ar: string | null | undefined) => (rtl && ar ? ar : en);
  const branchLine = branch ? {
    label: both('prescriptions.report.branch'),
    value: [name(branch.name, branch.name_ar), branch.address, branch.city, branch.phone].filter(Boolean).join(' · '),
  } : null;

  const details: ReportLine[] = [
    { label: both('prescriptions.report.number'), value: rx.number ?? '—' },
    { label: both('prescriptions.report.date'), value: date },
    ...(!a5 && branchLine ? [branchLine] : []),
  ];
  const patientLines: ReportLine[] = [
    ...(ageText(rx.patient_age_months, t) ? [{ label: both('prescriptions.report.age'), value: ageText(rx.patient_age_months, t) as string }] : []),
    ...(patient?.gender ? [{ label: both('prescriptions.report.gender'), value: t(`prescriptions.report.genders.${patient.gender}`, { defaultValue: patient.gender }) }] : []),
    ...(patient?.national_id ? [{ label: both('prescriptions.report.id'), value: patient.national_id }] : []),
    ...(rx.weight_kg !== null ? [{ label: both('prescriptions.report.weight'), value: t('prescriptions.report.weight_value', { kg: amount(rx.weight_kg), date: rx.weight_on ? day(rx.weight_on) : '' }) }] : []),
  ];
  const coverage = rx.payment_route === 'insurance' ? rx.coverage_snapshot : null;
  const insuranceLines: ReportLine[] = coverage
    ? [
        { label: both('prescriptions.report.insurer'), value: name(coverage.insurer_name ?? '—', coverage.insurer_name_ar) },
        { label: both('prescriptions.report.member_number'), value: coverage.member_number ?? '—' },
        ...(coverage.policy_number ? [{ label: both('prescriptions.report.policy'), value: coverage.policy_number }] : []),
        ...(coverage.card_expiry ? [{ label: both('prescriptions.report.card_expiry'), value: day(coverage.card_expiry) }] : []),
      ]
    : [];


  // the dose line is one text per part (a right-to-left run cannot carry the first number to the far end), laid out in the document's own order
  const renderItem = (item: Prescription['items'][number]) => {
    const directions = directionsOf(item, rx.print_language);
    return (
      <View key={item.id} style={a5 ? [local.item, local.itemCompact] : local.item} wrap={false}>
        {/* D6: the generic name stays Latin whatever the print language. */}
        <View style={rtl ? local.itemHeadRtl : local.itemHead}>
          <Text style={local.itemName}>{`${item.position}.`}</Text>
          <Text style={local.itemName}>{drugLine(item, t)}</Text>
        </View>
        <View style={rtl ? local.doseRtl : local.dose}>
          {doseParts(item, t).map((part, i) => (
            <Text key={i} style={local.itemLine}>
              {i > 0 ? `· ${part}` : part}
            </Text>
          ))}
        </View>
        {directions && <Text style={local.directions}>{directions}</Text>}
        {!item.substitution_allowed && <Text style={local.flag}>{both('prescriptions.report.do_not_substitute')}</Text>}
      </View>
    );
  };
  const lastItem = rx.items[rx.items.length - 1];
  // the prescriber block's shape is decided once for the document, from the longer of the two languages' values, so an Arabic
  // prescription and an English one print the same block (the English name and specialty are 31 characters, the Arabic 24)
  const prescriberRows = (arabicName: boolean): ReportLine[] =>
    prescriber
      ? [
          { label: both('prescriptions.report.prescriber_name'), value: [arabicName && prescriber.name_ar ? prescriber.name_ar : prescriber.name, prescriber.specialty].filter(Boolean).join(' · ') },
          { label: both('prescriptions.report.license'), value: prescriber.license_number },
        ]
      : [];
  const prescriberWide = blockIsWide(prescriberRows(true)) || blockIsWide(prescriberRows(false));

  return (
    <ReportDocument
      title={`℞ ${both('prescriptions.report.title')}`}
      rtl={rtl}
      size={clinic?.paper_size === 'a4' ? 'A4' : 'A5'}
      watermark={rx.status === 'cancelled' ? both('prescriptions.report.cancelled') : undefined}
      organization={clinic ? { name: clinic.name, name_ar: clinic.name_ar, tax_id: clinic.license_number, tax_id_label: both('prescriptions.report.clinic_license'), logo, logo_opacity: logoOpacity ?? null } : null}
      patient={patient ? { ...patient } : undefined}
      compactLineSpacing={a5}
      latinDigits
    >
      {/*
        A5: the details and the patient are one bounded block at the reading start, one row per line, each label with its value
        beside it. Two half-width columns put the branch's address across the whole sheet and its value at the far page edge -
        the defect the standard's block rule exists to prevent - and a separate full-width branch row did the same. A4 keeps
        its own arrangement: there is room for it there, and the standard's batch D changes the A5 page only.
      */}
      {a5 ? (
        <>
          <ReportSection title={both('prescriptions.report.details')} rtl={rtl} compact wide lines={branchLine ? [...details, branchLine] : details} />
          {patientLines.length > 0 && <ReportSection title={both('prescriptions.report.patient')} rtl={rtl} compact wide lines={patientLines} />}
        </>
      ) : (
        <>
          <ReportSection title={both('prescriptions.report.details')} rtl={rtl} lines={details} />
          {patientLines.length > 0 && <ReportSection title={both('prescriptions.report.patient')} rtl={rtl} lines={patientLines} />}
        </>
      )}
      {insuranceLines.length > 0 && <ReportSection title={both('prescriptions.report.insurance')} rtl={rtl} lines={insuranceLines} compact={a5} />}
      {(!a5 || rx.diagnoses.length > 0) && (
        <ReportSection
          title={both('prescriptions.report.diagnoses')}
          rtl={rtl}
          lines={rx.diagnoses.map((d) => ({ label: d.code ?? '', value: name(d.name, d.name_ar) }))}
          compact={a5}
        />
      )}
      <View style={section}>
        <Text style={sectionTitle}>{both('prescriptions.report.allergies')}</Text>
        {/* 053 phase 1b (RX15, RX21): the list, "None known" (the patient said so at issue) or "Not recorded". */}
        <Text>
          {rx.allergies_snapshot.length > 0
            ? rx.allergies_snapshot.join(' · ')
            : t(rx.allergy_status_snapshot === 'none_known' ? 'prescriptions.report.allergies_none_known' : 'prescriptions.report.allergies_none')}
        </Text>
      </View>
      {rx.items.length > 1 && (
        <View style={section}>
          <Text style={sectionTitle}>{both('prescriptions.report.items')}</Text>
          {rx.items.slice(0, -1).map(renderItem)}
        </View>
      )}
      {/* a signed page carries what it signs: the last medicine, the notes, the prescriber, the signature and stamp boxes and the QR stay together, on the page of the last
          medicine or the next one - never a page of its own with no medicine on it */}
      <View wrap={false} style={section}>
        {rx.items.length === 1 && <Text style={sectionTitle}>{both('prescriptions.report.items')}</Text>}
        {lastItem && renderItem(lastItem)}
        {rx.notes && (
          <View style={section}>
            <Text style={sectionTitle}>{both('prescriptions.report.notes')}</Text>
            <Text>{rx.notes}</Text>
          </View>
        )}
        {prescriber && (
          <ReportSection title={both('prescriptions.report.prescriber')} rtl={rtl} compact={a5} wide={prescriberWide} lines={prescriberRows(rtl)} />
        )}
        {/* the signature and stamp boxes and the QR share one row: the common one-medicine prescription fits one A5 page */}
        <View style={[rtl ? local.boxesRtl : local.boxes, ...(a5 ? [local.boxesCompact] : [])]}>
          <View style={local.box}>
            <Text style={local.boxLabel}>{both('prescriptions.report.signature')}</Text>
            {prescriber?.assets?.signature && <Image src={prescriber.assets.signature} style={{ height: 20, objectFit: 'contain' }} />}
          </View>
          <View style={local.box}>
            <Text style={local.boxLabel}>{both('prescriptions.report.stamp')}</Text>
            {prescriber?.assets?.stamp && <Image src={prescriber.assets.stamp} style={{ height: 20, objectFit: 'contain' }} />}
          </View>
          {qr && (
            <View style={local.qrColumn}>
              <Svg width={48} height={48} viewBox={`0 0 ${qr.size} ${qr.size}`}>
                <Path d={qr.d} fill="#000000" />
              </Svg>
              <Text style={local.qrText}>{qrTextOf(rx)}</Text>
            </View>
          )}
        </View>
      </View>
    </ReportDocument>
  );
};

/** RX15 (phase 1): the QR carries "RX-2026-00042 · CODE" — phase 2 turns it into a verification link. */
export const qrTextOf = (rx: Pick<Prescription, 'number' | 'verification_code'>): string | null =>
  rx.number && rx.verification_code ? `${rx.number} · ${rx.verification_code}` : null;

export const buildPrescriptionBlob = async (props: PrescriptionReportProps) =>
  renderPdfBlob(<PrescriptionReport {...props} qr={await qrPathOf(qrTextOf(props.prescription))} />);

export default PrescriptionReport;
