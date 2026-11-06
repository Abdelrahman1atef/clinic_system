import type { TFunction } from 'i18next';
import { Path, Svg, Text, View, StyleSheet } from '@react-pdf/renderer';
import type { Letterhead, Prescription } from '../api/prescriptions';
import { amount, directionsOf, doseLine, drugLine } from '../components/prescriptions/labels';
import { ReportDocument, ReportSection, styles } from './ReportDocument';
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
  /** Fixed to the prescription's language. */
  t: TFunction;
  /** Fixed to the other language — the second half of every heading. */
  tOther: TFunction;
  /** `dateLocale()` of the prescription's language. */
  locale: string;
}

const local = StyleSheet.create({
  item: { marginTop: 5, paddingBottom: 4, borderBottomWidth: 0.5, borderBottomColor: '#dddddd' },
  itemName: { fontSize: 10, fontWeight: 700 },
  itemLine: { fontSize: 9 },
  directions: { fontSize: 9, color: '#333333', marginTop: 2 },
  flag: { fontSize: 8, color: '#b00020', marginTop: 1 },
  boxes: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, marginTop: 12 },
  boxesRtl: { flexDirection: 'row-reverse' as const, justifyContent: 'space-between' as const, marginTop: 12 },
  box: { width: '45%', height: 46, borderWidth: 0.75, borderColor: '#999999', padding: 4 },
  boxLabel: { fontSize: 7, color: '#555555' },
  qr: { flexDirection: 'row' as const, alignItems: 'center' as const, marginTop: 10 },
  qrRtl: { flexDirection: 'row-reverse' as const, alignItems: 'center' as const, marginTop: 10 },
  qrText: { fontSize: 8, marginHorizontal: 6 },
});

/** Whole years (and months under two years) from the months the server copied at issue. */
const ageText = (months: number | null, t: TFunction): string | null => {
  if (months === null) return null;
  return months < 24 ? t('prescriptions.report.age_months', { count: months }) : t('prescriptions.report.age_years', { count: Math.floor(months / 12) });
};

export const PrescriptionReport = ({ prescription: rx, letterhead, logo, t, tOther, locale, qr }: PrescriptionReportProps & { qr: QrPath | null }) => {
  const rtl = rx.print_language === 'ar';
  const both = (key: string) => `${t(key)} / ${tOther(key)}`;
  const clinic = letterhead.clinic;
  const patient = letterhead.patient;
  const branch = letterhead.branch;
  const date = rx.issued_at ? new Date(rx.issued_at).toLocaleDateString(locale, { dateStyle: 'long' }) : '—';
  const prescriber = rx.prescriber_snapshot;
  const name = (en: string, ar: string | null | undefined) => (rtl && ar ? ar : en);

  const details: ReportLine[] = [
    { label: both('prescriptions.report.number'), value: rx.number ?? '—' },
    { label: both('prescriptions.report.date'), value: date },
    ...(branch ? [{ label: both('prescriptions.report.branch'), value: [name(branch.name, branch.name_ar), branch.address, branch.city, branch.phone].filter(Boolean).join(' · ') }] : []),
  ];
  const patientLines: ReportLine[] = [
    ...(ageText(rx.patient_age_months, t) ? [{ label: both('prescriptions.report.age'), value: ageText(rx.patient_age_months, t) as string }] : []),
    ...(patient?.gender ? [{ label: both('prescriptions.report.gender'), value: t(`prescriptions.report.genders.${patient.gender}`, { defaultValue: patient.gender }) }] : []),
    ...(patient?.national_id ? [{ label: both('prescriptions.report.id'), value: patient.national_id }] : []),
    ...(rx.weight_kg !== null ? [{ label: both('prescriptions.report.weight'), value: t('prescriptions.report.weight_value', { kg: amount(rx.weight_kg), date: rx.weight_on ?? '' }) }] : []),
  ];
  const coverage = rx.payment_route === 'insurance' ? rx.coverage_snapshot : null;
  const insuranceLines: ReportLine[] = coverage
    ? [
        { label: both('prescriptions.report.insurer'), value: name(coverage.insurer_name ?? '—', coverage.insurer_name_ar) },
        { label: both('prescriptions.report.member_number'), value: coverage.member_number ?? '—' },
        ...(coverage.policy_number ? [{ label: both('prescriptions.report.policy'), value: coverage.policy_number }] : []),
        ...(coverage.card_expiry ? [{ label: both('prescriptions.report.card_expiry'), value: coverage.card_expiry }] : []),
      ]
    : [];

  return (
    <ReportDocument
      title={`℞ ${both('prescriptions.report.title')}`}
      rtl={rtl}
      size={clinic?.paper_size === 'a4' ? 'A4' : 'A5'}
      watermark={rx.status === 'cancelled' ? both('prescriptions.report.cancelled') : undefined}
      organization={clinic ? { name: clinic.name, name_ar: clinic.name_ar, tax_id: clinic.license_number, tax_id_label: both('prescriptions.report.clinic_license'), logo } : null}
      patient={patient ? { ...patient } : undefined}
    >
      <ReportSection title={both('prescriptions.report.details')} rtl={rtl} lines={details} />
      {patientLines.length > 0 && <ReportSection title={both('prescriptions.report.patient')} rtl={rtl} lines={patientLines} />}
      {insuranceLines.length > 0 && <ReportSection title={both('prescriptions.report.insurance')} rtl={rtl} lines={insuranceLines} />}
      <ReportSection
        title={both('prescriptions.report.diagnoses')}
        rtl={rtl}
        lines={rx.diagnoses.map((d) => ({ label: d.code ?? '', value: name(d.name, d.name_ar) }))}
      />
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{both('prescriptions.report.allergies')}</Text>
        {/* 053 phase 1b (RX15, RX21): the list, "None known" (the patient said so at issue) or "Not recorded". */}
        <Text>
          {rx.allergies_snapshot.length > 0
            ? rx.allergies_snapshot.join(' · ')
            : t(rx.allergy_status_snapshot === 'none_known' ? 'prescriptions.report.allergies_none_known' : 'prescriptions.report.allergies_none')}
        </Text>
      </View>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{both('prescriptions.report.items')}</Text>
        {rx.items.map((item) => {
          const directions = directionsOf(item, rx.print_language);
          return (
            <View key={item.id} style={local.item} wrap={false}>
              {/* D6: the generic name stays Latin whatever the print language. */}
              <Text style={local.itemName}>{`${item.position}. ${drugLine(item, t)}`}</Text>
              <Text style={local.itemLine}>{doseLine(item, t)}</Text>
              {directions && <Text style={local.directions}>{directions}</Text>}
              {!item.substitution_allowed && <Text style={local.flag}>{both('prescriptions.report.do_not_substitute')}</Text>}
            </View>
          );
        })}
      </View>
      {rx.notes && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{both('prescriptions.report.notes')}</Text>
          <Text>{rx.notes}</Text>
        </View>
      )}
      {prescriber && (
        <ReportSection
          title={both('prescriptions.report.prescriber')}
          rtl={rtl}
          lines={[
            { label: both('prescriptions.report.prescriber_name'), value: name(prescriber.name, prescriber.name_ar) },
            ...(prescriber.specialty ? [{ label: both('prescriptions.report.specialty'), value: prescriber.specialty }] : []),
            { label: both('prescriptions.report.license'), value: prescriber.license_number },
          ]}
        />
      )}
      <View style={rtl ? local.boxesRtl : local.boxes}>
        <View style={local.box}>
          <Text style={local.boxLabel}>{both('prescriptions.report.signature')}</Text>
        </View>
        <View style={local.box}>
          <Text style={local.boxLabel}>{both('prescriptions.report.stamp')}</Text>
        </View>
      </View>
      {qr && (
        <View style={rtl ? local.qrRtl : local.qr}>
          <Svg width={64} height={64} viewBox={`0 0 ${qr.size} ${qr.size}`}>
            <Path d={qr.d} fill="#000000" />
          </Svg>
          <Text style={local.qrText}>{qrTextOf(rx)}</Text>
        </View>
      )}
    </ReportDocument>
  );
};

/** RX15 (phase 1): the QR carries "RX-2026-00042 · CODE" — phase 2 turns it into a verification link. */
export const qrTextOf = (rx: Pick<Prescription, 'number' | 'verification_code'>): string | null =>
  rx.number && rx.verification_code ? `${rx.number} · ${rx.verification_code}` : null;

export const buildPrescriptionBlob = async (props: PrescriptionReportProps) =>
  renderPdfBlob(<PrescriptionReport {...props} qr={await qrPathOf(qrTextOf(props.prescription))} />);

export default PrescriptionReport;
