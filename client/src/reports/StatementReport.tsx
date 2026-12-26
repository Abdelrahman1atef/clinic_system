import { View, StyleSheet } from '@react-pdf/renderer';
import { Text } from './RtlText';
import { ReportDocument, ReportSection, styles } from './ReportDocument';
import { renderPdfBlob } from './pdf';
import type { ReportLine, ReportOrganizationHeader, ReportPatientHeader } from './builders';
import type { Statement, StatementPayment, StatementRow, StatementTable, StatementTotals } from '../api/invoices';
import { formatMoney, formatPlainAmount } from '../utils/money';
import { formatLongAny, formatLongDay } from '../utils/date';
import { formatTime } from '../utils/formatTime';
import { getPrintContext } from './printContext';
import { localDigits, localNumerals } from './digits';
import { personName, type Translate } from '../components/billing/status';

export interface StatementReportProps {
  statement: Statement;
  patient: ReportPatientHeader;
  organization: ReportOrganizationHeader | null;
  currency: string;
  rtl: boolean;
  language: string;
  t: Translate;
  /** The visit the statement was opened from: its row is marked with a star (the visit's *Patient statement* button). */
  highlightVisitId?: string;
}

/** What the cell builders need: the document's language and money format. */
export interface StatementContext {
  statement: Statement;
  currency: string;
  language: string;
  t: Translate;
  highlightVisitId?: string;
}

// v1.63.11 (MVP §12 rule 45): the columns' widths. The label column (invoice number and lines) is the wide one.
const layout = StyleSheet.create({
  numberCol: { flex: 0.7 },
  whenCol: { flex: 1.5 },
  visitCol: { flex: 1.5 },
  linesCol: { flex: 3.2 },
  // the standard's figure column for a money table: wide enough for its own longest amount at the table's size
  amountCol: { flex: 1.4 },
  tableHeading: { fontSize: 11, fontWeight: 700, marginBottom: 2 },
  subRow: { fontSize: 7.5, color: '#555555', paddingLeft: 14, paddingRight: 14, paddingVertical: 1 },
  // a 9-column table gives its columns 1 pt of padding instead of 2: two columns' worth of padding is a column's width here
  cellTight: { paddingHorizontal: 1 },
  totalRow: { flexDirection: 'row' as const, paddingVertical: 3, borderTopWidth: 1, borderTopColor: '#999999', fontWeight: 700 },
});

type Style = (typeof styles)[keyof typeof styles] | (typeof layout)[keyof typeof layout];

const hasMoneyColumns = (scope: Statement['scope']) => scope === 'all';

/** The column headers in reading order; a doctor's statement has no Paid / Credited columns (never a column of dashes). */
export const statementColumns = (scope: Statement['scope'], t: Translate): string[] => [
  t('reports.statement.col_number'),
  t('reports.statement.col_when'),
  t('reports.statement.col_visit'),
  t('reports.statement.col_invoice'),
  t('billing.billed'),
  ...(hasMoneyColumns(scope) ? [t('billing.paid'), t('billing.credits')] : []),
  t('billing.outstanding'),
  t('billing.credit_due'),
];

/** `n.1`, `n.2` ... — the row's number inside its table. */
export const rowNumber = (tableNumber: number, index: number): string => `${tableNumber}.${index + 1}`;

/** The visit's number (the invoice's own when it has no visit), starred when it is the visit the statement was opened from. */
export const visitCell = (row: StatementRow, highlightVisitId: string | undefined, draftLabel: string): string => {
  const label = row.visit ? row.visit.number : (row.invoice_number ?? draftLabel);
  return highlightVisitId && row.visit?.id === highlightVisitId ? `* ${label}` : label;
};

/** One row's cells, aligned with `statementColumns`. */
export const statementRowCells = (row: StatementRow, tableNumber: number, index: number, ctx: StatementContext): string[] => {
  const plain = (v: string) => formatPlainAmount(v, ctx.currency, ctx.language);
  const all = hasMoneyColumns(ctx.statement.scope);
  return [
    localNumerals(rowNumber(tableNumber, index), ctx.language === 'ar'),
    stamp(row.date, row.time, ctx),
    visitCell(row, ctx.highlightVisitId, ctx.t('invoice.draft')),
    [row.invoice_number ?? ctx.t('invoice.draft'), ...row.lines].join('\n'),
    plain(row.billed),
    ...(all ? [plain(row.paid ?? '0'), plain(row.credited ?? '0')] : []),
    plain(row.owing),
    plain(row.credit_due),
  ];
};

/** A table's closing row; the grand totals are shown as a block (`grandTotalLines`) instead. */
export const statementTotalCells = (label: string, totals: StatementTotals, ctx: StatementContext): string[] => {
  const plain = (v: string) => formatPlainAmount(v, ctx.currency, ctx.language);
  const all = hasMoneyColumns(ctx.statement.scope);
  return ['', '', '', label, plain(totals.billed), ...(all ? [plain(totals.paid ?? '0'), plain(totals.credited ?? '0')] : []), plain(totals.owing), plain(totals.credit_due)];
};

/** The grand totals block: Owing and Credit due are two figures, never netted (rule 20). */
export const grandTotalLines = (ctx: StatementContext): ReportLine[] => {
  const { totals, scope } = ctx.statement;
  const money = (v: string) => formatMoney(v, ctx.currency, ctx.language);
  return [
    { label: ctx.t('billing.billed'), value: money(totals.billed) },
    ...(hasMoneyColumns(scope) ? [{ label: ctx.t('billing.paid'), value: money(totals.paid ?? '0') }, { label: ctx.t('billing.credits'), value: money(totals.credited ?? '0') }] : []),
    { label: ctx.t('billing.outstanding'), value: money(totals.owing) },
    { label: ctx.t('billing.credit_due_patient'), value: money(totals.credit_due) },
  ];
};

/** The sentence printed beside the totals when only the latest invoices were read; `null` when the statement is whole. */
export const truncatedNote = (statement: Statement, t: Translate): string | null =>
  statement.truncated ? t('reports.statement.truncated', { limit: statement.limit }) : null;

/** *Table 2 — Dr Name* / *Table 3 — Not linked to a doctor*. */
export const tableHeading = (table: StatementTable, language: string, t: Translate): string =>
  table.doctor
    ? t('reports.statement.table_heading', { n: localDigits(String(table.number), language === 'ar'), name: personName(table.doctor, language) })
    : t('reports.statement.table_heading_none', { n: localDigits(String(table.number), language === 'ar') });

/** The period line under the title, or `null` for the whole account. */
export const periodLine = (statement: Statement, t: Translate, language = 'en'): string | null => {
  const from = statement.period.from ? formatLongDay(statement.period.from, language) : null;
  const to = statement.period.to ? formatLongDay(statement.period.to, language) : null;
  if (from && to) return t('reports.statement.period_between', { from, to });
  if (from) return t('reports.statement.period_from', { from });
  if (to) return t('reports.statement.period_to', { to });
  return null;
};

/** FR-013: the *as of* date (when the statement was read) and one line naming its scope - all providers, or only the reader's own work. */
export const scopeLine = (statement: Statement, t: Translate, language: string): string =>
  `${t('reports.statement.as_of', { date: formatLongAny(statement.generated_at, language) })} · ${t(statement.scope === 'all' ? 'reports.statement.scope_all' : 'reports.statement.scope_summary')}`;

/** FR-004: a day as a long date and its time in the reader's time format. */
const stamp = (date: string, time: string, ctx: StatementContext): string =>
  `${formatLongDay(date, ctx.language)} ${localDigits(formatTime(time, getPrintContext()?.timeFormat ?? '12h', { am: ctx.t('common.am'), pm: ctx.t('common.pm') }), ctx.language === 'ar').replace(/ /, ctx.language === 'ar' ? '\u00A0' : ' ')}`;

/** A payment under its row: when, method, amount (a refund says so), and who took it. */
export const paymentLine = (payment: StatementPayment, ctx: StatementContext): string => {
  const { t, language, currency } = ctx;
  const amount = formatMoney(payment.amount, currency, language);
  const kind = payment.kind === 'refund' ? `${t('reports.statement.refund')} ` : '';
  const status = payment.kind !== 'refund' && payment.status === 'refunded' ? ` (${t('reports.statement.payment_refunded')})` : '';
  return `${stamp(payment.date, payment.time, ctx)} · ${payment.payment_number} · ${t(`payment.method.${payment.payment_method}`)} · ${kind}${amount}${status} · ${t('payment.received_by')}: ${personName(payment.received_by, language)}`;
};

export const creditNoteLine = (note: StatementRow['credit_notes'][number], ctx: StatementContext): string =>
  `${ctx.t('reports.credit_note.title')}: ${note.credit_number} · ${formatLongDay(note.date, ctx.language)} · −${formatMoney(note.amount, ctx.currency, ctx.language)}`;

/** The rows under a statement row: its payments, its credit notes and the services a return was asked for. */
export const subLines = (row: StatementRow, ctx: StatementContext): string[] => [
  ...row.payments.map((p) => paymentLine(p, ctx)),
  ...row.credit_notes.map((c) => creditNoteLine(c, ctx)),
  ...(row.credit_applications ?? []).map((movement) => {
    const outgoing = movement.source.id === row.invoice_id;
    const other = outgoing ? movement.target : movement.source;
    return ctx.t(outgoing ? 'settlement.application_out' : 'settlement.application_in', {
      invoice: other.invoice_number ?? '—', amount: formatMoney(movement.amount, ctx.currency, ctx.language),
      date: formatLongDay(movement.date, ctx.language),
    });
  }),
  ...(row.return_requested.length > 0 ? [ctx.t('reports.statement.return_requested', { service: row.return_requested.join(ctx.language === 'ar' ? '، ' : ', ') })] : []),
];

/**
 * v1.63.11 (MVP §12 rule 45): the patient's account statement — one numbered table per doctor, each row an invoice by the date and time of
 * the visit it bills, with its payments and credit notes beneath, a totals row per table and the grand totals. Bilingual, right to left in Arabic.
 */
export const StatementReport = ({ statement, patient, organization, currency, rtl, language, t, highlightVisitId }: StatementReportProps) => {
  const ctx: StatementContext = { statement, currency, language, t, highlightVisitId };
  const columns = statementColumns(statement.scope, t);
  const cellStyle = (index: number, extra: Style[] = []): Style[] => [
    index === 0 ? layout.numberCol : index === 1 ? layout.whenCol : index === 2 ? layout.visitCol : index === 3 ? layout.linesCol : layout.amountCol,
    layout.cellTight,
    ...(rtl ? [styles.cellRtl] : []),
    ...extra,
  ];
  const ordered = <T,>(cells: readonly T[]): { cell: T; index: number }[] => {
    const indexed = cells.map((cell, index) => ({ cell, index }));
    return rtl ? indexed.reverse() : indexed;
  };
  const rowOf = (cells: string[], key: string | number, extra: Style[] = [], style: Style = styles.tableRow, fixed = false) => (
    <View key={key} style={style} wrap={false} fixed={fixed}>
      {ordered(cells).map(({ cell, index }) => (
        <Text key={index} style={cellStyle(index, extra)}>
          {cell}
        </Text>
      ))}
    </View>
  );
  const note = truncatedNote(statement, t);
  const period = periodLine(statement, t, language);
  const noteText = note && <Text style={styles.tableNote}>{note}</Text>;

  return (
    <ReportDocument title={t('reports.statement.title')} patient={patient} rtl={rtl} organization={organization}>
      <Text style={rtl ? [styles.subtitle, styles.cellRtl] : styles.subtitle}>{scopeLine(statement, t, language)}</Text>
      {period && <Text style={rtl ? [styles.subtitle, styles.cellRtl] : styles.subtitle}>{period}</Text>}
      <ReportSection title={t('reports.statement.totals')} lines={grandTotalLines(ctx)} rtl={rtl} />
      {noteText}
      {statement.tables.length === 0 ? (
        <View style={styles.section}>
          <Text style={styles.label}>{t('reports.statement.empty')}</Text>
        </View>
      ) : (
        statement.tables.map((table) => (
          <View key={table.number} style={styles.section}>
            <Text style={[layout.tableHeading, ...(rtl ? [styles.cellRtl] : [])]}>{tableHeading(table, language, t)}</Text>
            <View style={[styles.table, styles.tableCompact]}>
              {/* #463: the column headers repeat at the top of every page the table runs onto - the same `fixed` row the invoice's line table uses,
                  with the same column widths as the data rows, so page 2 is not a column of figures with nothing naming them */}
              {rowOf(columns, 'head', [styles.total], styles.tableRow, true)}
              {table.rows.map((row, index) => (
                <View key={row.invoice_id} wrap={false}>
                  {rowOf(statementRowCells(row, table.number, index, ctx), 'cells')}
                  {subLines(row, ctx).map((line, i) => (
                    <Text key={i} style={[layout.subRow, ...(rtl ? [styles.cellRtl] : [])]}>
                      {line}
                    </Text>
                  ))}
                </View>
              ))}
              {rowOf(statementTotalCells(t('reports.statement.table_total', { n: localDigits(String(table.number), rtl) }), table.totals, ctx), 'total', [styles.total], layout.totalRow)}
            </View>
          </View>
        ))
      )}
    </ReportDocument>
  );
};

export const buildStatementReportBlob = (props: StatementReportProps) => renderPdfBlob(<StatementReport {...props} />);
