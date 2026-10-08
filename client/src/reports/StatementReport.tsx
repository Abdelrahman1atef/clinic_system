import { View, Text } from '@react-pdf/renderer';
import { ReportDocument, ReportSection, styles } from './ReportDocument';
import { renderPdfBlob } from './pdf';
import type { ReportLine, ReportOrganizationHeader, ReportPatientHeader } from './builders';
import type { InvoiceSummary } from '../api/invoices';
import type { Balance } from '../api/patients';
import { formatMoney } from '../utils/money';

export interface StatementReportProps {
  balance: Balance;
  /** The invoices that still owe money. */
  outstanding: InvoiceSummary[];
  patient: ReportPatientHeader;
  organization: ReportOrganizationHeader | null;
  currency: string;
  rtl: boolean;
  language: string;
  t: (key: string) => string;
}

export const statementLines = (balance: Balance, currency: string, language: string, t: (key: string) => string): ReportLine[] => {
  const money = (v: string) => formatMoney(v, currency, language);
  return [
    { label: t('billing.billed'), value: money(balance.billed) },
    { label: t('billing.paid'), value: money(balance.paid) },
    { label: t('billing.credits'), value: money(balance.credits) },
    { label: t('billing.outstanding'), value: money(balance.outstanding) },
    // MVP §12 rule 20: owed back to the patient after a credit note on a share already paid.
    ...(Number(balance.credit_due) > 0 ? [{ label: t('billing.credit_due_patient'), value: money(balance.credit_due) }] : []),
    ...(Number(balance.insurer_pending) > 0 ? [{ label: t('billing.insurer_pending'), value: money(balance.insurer_pending) }] : []),
  ];
};

/** 022 R12: the patient's statement — what was billed, paid and credited, and the invoices still open. */
export const StatementReport = ({ balance, outstanding, patient, organization, currency, rtl, language, t }: StatementReportProps) => {
  const money = (v: string) => formatMoney(v, currency, language);
  const row = rtl ? styles.tableRowRtl : styles.tableRow;
  return (
    <ReportDocument title={t('reports.statement.title')} patient={patient} rtl={rtl} organization={organization}>
      <ReportSection title={t('billing.title')} lines={statementLines(balance, currency, language, t)} rtl={rtl} />
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t('billing.open_invoices')}</Text>
        <View style={styles.table}>
          <View style={row}>
            <Text style={styles.cellHead}>{t('invoice.number')}</Text>
            <Text style={styles.cellHead}>{t('invoice.due_date')}</Text>
            <Text style={styles.cellHead}>{t('invoice.patient_balance')}</Text>
          </View>
          {outstanding.map((invoice) => (
            <View key={invoice.id} style={row}>
              <Text style={styles.cell}>{invoice.invoice_number ?? t('invoice.draft')}</Text>
              <Text style={styles.cell}>{invoice.due_date ?? '—'}</Text>
              <Text style={styles.cell}>{money(invoice.patient_balance)}</Text>
            </View>
          ))}
        </View>
      </View>
    </ReportDocument>
  );
};

export const buildStatementReportBlob = (props: StatementReportProps) => renderPdfBlob(<StatementReport {...props} />);
