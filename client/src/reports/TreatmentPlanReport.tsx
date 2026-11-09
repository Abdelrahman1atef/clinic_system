import type { TFunction } from 'i18next';
import { View } from '@react-pdf/renderer';
import type { PlanDetail } from '../api/treatment-plans';
import { printLabelMode, toothWithSurfacesOf, type LabelMode } from '../components/dental/teeth';
import { formatLongAny } from '../utils/date';
import { formatMoney, formatPlainAmount } from '../utils/money';
import { localDigits } from './digits';
import { ReportDocument, ReportSection, ReportTable } from './ReportDocument';
import { renderPdfBlob } from './pdf';

/**
 * 062 FR-030: the treatment plan as a PDF - phases and their items with the tooth, the fee, the discount and the final price, the plan's totals, the agreed price when the plan has a
 * pricing agreement (057), and the signature lines. DISPLAY ONLY: every figure is a stored value of the plan or its agreement as the page reads it (`PlanDetail`); nothing is calculated
 * here beyond choosing what to show, and no VAT is derived.
 */
export interface TreatmentPlanReportProps {
  plan: PlanDetail;
  currency: string;
  labelMode: LabelMode;
  rtl: boolean;
  t: TFunction;
}

export const TreatmentPlanReport = ({ plan, currency, labelMode, rtl, t }: TreatmentPlanReportProps) => {
  const language = rtl ? 'ar' : 'en';
  const mode = printLabelMode(labelMode);
  const plain = (amount: string) => formatPlainAmount(amount, currency, language);
  const money = (amount: string) => formatMoney(amount, currency, language);
  const agreement = plan.agreement ?? null;
  // the provider's Arabic name in an Arabic document when there is one, else the English name
  const provider = plan.provider;
  const doctorName = (rtl && provider.first_name_ar ? `${provider.first_name_ar} ${provider.last_name_ar ?? ''}` : `${provider.first_name} ${provider.last_name}`).trim();
  const phaseName = (id: string) => plan.phases.find((p) => p.id === id)?.name ?? '';

  const summary = [
    { label: t('treatment_plan.report.plan_number'), value: plan.plan_number },
    { label: t('treatment_plan.report.title_label'), value: plan.title },
    { label: t('treatment_plan.report.status'), value: t(`treatment_plan.status.${plan.status}`) },
    ...(plan.accepted_at ? [{ label: t('treatment_plan.report.accepted_on'), value: formatLongAny(plan.accepted_at, language) }] : []),
  ];

  return (
    <ReportDocument
      title={t('treatment_plan.report.title')}
      patient={plan.patient}
      rtl={rtl}
      notation={t('reports.tooth_notation', { notation: t(`dental.label_mode.${mode}`) })}
      metaLines={[t('treatment_plan.report.doctor', { name: doctorName })]}
      clinicLetterhead
    >
      <ReportSection title={t('treatment_plan.report.summary')} lines={summary} rtl={rtl} />
      {plan.description && <ReportSection title={t('treatment_plan.report.description')} lines={[{ label: '', value: plan.description }]} rtl={rtl} />}
      {plan.phases.map((phase) => (
        <ReportTable
          key={phase.id}
          title={`${localDigits(String(phase.phase_number), rtl)}. ${phase.name}`}
          rtl={rtl}
          columns={[t('treatment_plan.report.col_item'), t('treatment_plan.report.col_tooth'), t('treatment_plan.report.col_status'), t('treatment_plan.report.col_fee'), t('treatment_plan.report.col_discount'), t('treatment_plan.report.col_final')]}
          // a cancelled item is not in the plan's totals, so it shows no price (the rows then add up to the totals)
          rows={phase.procedures.map((item) => {
            const cancelled = item.status === 'cancelled';
            return [
              item.name,
              item.tooth_number ? toothWithSurfacesOf(item.tooth_number, item.tooth_surfaces, mode) : '—',
              t(`treatment_plan.item_status.${item.status}`),
              cancelled ? '—' : plain(item.estimated_price),
              cancelled ? '—' : plain(item.discount),
              cancelled ? '—' : plain(item.final_price),
            ];
          })}
        />
      ))}
      <ReportSection
        title={t('treatment_plan.report.totals')}
        rtl={rtl}
        lines={[
          { label: t('treatment_plan.totals.estimated'), value: money(plan.total_estimated) },
          { label: t('treatment_plan.totals.discount'), value: money(plan.total_discount) },
          { label: t('treatment_plan.totals.final'), value: money(plan.total_final) },
        ]}
      />
      {agreement && agreement.pricing_mode !== 'per_session' && (
        // a fixed-price plan is billed at the agreed total: the item prices and the totals above are estimates, so the two figures cannot be read as two prices
        <ReportSection title="" lines={[{ label: '', value: t('treatment_plan.report.fixed_note') }]} rtl={rtl} />
      )}
      {agreement && (
        <>
          <ReportSection
            title={t('treatment_plan.report.agreement')}
            rtl={rtl}
            lines={[
              { label: t('treatment_plan.report.agreement_mode'), value: t(`treatment_plan.report.mode_${agreement.pricing_mode}`) },
              { label: t('treatment_plan.report.agreed_total'), value: formatMoney(agreement.agreed_total, agreement.currency, language) },
              ...(agreement.billing_schedule ? [{ label: t('treatment_plan.report.schedule'), value: t(`treatment_plan.report.schedule_${agreement.billing_schedule}`) }] : []),
              { label: t('treatment_plan.report.agreed_on'), value: formatLongAny(agreement.accepted_at, language) },
            ]}
          />
          {agreement.phase_amounts && agreement.phase_amounts.length > 0 && (
            <ReportSection
              title={t('treatment_plan.report.phase_amounts')}
              rtl={rtl}
              lines={agreement.phase_amounts.map((row) => ({ label: phaseName(row.phase_id), value: formatMoney(row.amount, agreement.currency, language) }))}
            />
          )}
        </>
      )}
      <View wrap={false}>
        <ReportSection
          title={t('treatment_plan.report.signatures')}
          rtl={rtl}
          lines={[
            { label: t('treatment_plan.report.patient_signature'), value: '______________________' },
            { label: t('treatment_plan.report.doctor_signature'), value: '______________________' },
            { label: t('treatment_plan.report.date'), value: '____ / ____ / ________' },
          ]}
        />
      </View>
    </ReportDocument>
  );
};

export const buildTreatmentPlanReportBlob = (props: TreatmentPlanReportProps) => renderPdfBlob(<TreatmentPlanReport {...props} />);
