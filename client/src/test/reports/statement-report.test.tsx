import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@react-pdf/renderer', () => {
  const passthrough = (name: string) => {
    const Component = (props: Record<string, unknown>) => props;
    Component.displayName = name;
    return Component;
  };
  return {
    Document: passthrough('Document'),
    Page: passthrough('Page'),
    View: passthrough('View'),
    Text: passthrough('Text'),
    Image: passthrough('Image'),
    StyleSheet: { create: (sheet: Record<string, unknown>) => sheet },
    Font: { register: vi.fn(), registerHyphenationCallback: vi.fn() },
  };
});

import {
  StatementReport,
  grandTotalLines,
  paymentLine,
  periodLine,
  rowNumber,
  statementColumns,
  statementRowCells,
  statementTotalCells,
  subLines,
  tableHeading,
  truncatedNote,
  type StatementContext,
} from '../../reports/StatementReport';
import type { Statement, StatementRow, StatementTable, StatementTotals } from '../../api/invoices';
import { switchLanguage, t } from '../setup';

const patient = { id: 'p1', patient_number: 'P-1', first_name: 'Sara', last_name: 'Ali' };

const totals = (over: Partial<StatementTotals> = {}): StatementTotals => ({ billed: '0.00', paid: '0.00', credited: '0.00', owing: '0.00', credit_due: '0.00', ...over });

const row = (over: Partial<StatementRow> = {}): StatementRow => ({
  invoice_id: 'inv1',
  invoice_number: 'INV-2026-00001',
  status: 'paid',
  date: '2026-11-01',
  time: '09:30',
  visit: { id: 'e1', number: 'ENC-1' },
  lines: ['Filling', 'X-ray'],
  billed: '200.00',
  paid: '200.00',
  credited: '0.00',
  owing: '0.00',
  credit_due: '0.00',
  insurer: { billed: '0.00', balance: '0.00' },
  payments: [],
  credit_notes: [],
  return_requested: [],
  ...over,
});

const payment = { payment_number: 'PAY-00001', kind: 'payment', amount: '200.00', payment_method: 'cash', date: '2026-11-01', time: '10:05', received_by: { name: 'Rana Hamed', name_ar: 'رنا حامد' }, status: 'completed' };

/** A patient seen by two doctors and one hand-made invoice: three tables. */
const TWO_DOCTORS: Statement = {
  patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-1' },
  currency: 'SAR',
  period: { from: null, to: null },
  scope: 'all',
  truncated: false,
  limit: 500,
  generated_at: '2026-11-05T10:00:00.000Z',
  tables: [
    {
      number: 1,
      doctor: { id: 'd1', name: 'Khaled Harbi', name_ar: 'خالد الحربي' },
      rows: [
        row({ payments: [payment] }),
        row({
          invoice_id: 'inv2', invoice_number: 'INV-2026-00002', date: '2026-11-03', time: '11:00', visit: { id: 'e2', number: 'ENC-2' }, lines: ['Crown'], billed: '115.00', paid: '90.00', credited: '0.00', owing: '25.00',
          status: 'partially_paid', return_requested: ['Crown'],
        }),
      ],
      totals: totals({ billed: '315.00', paid: '290.00', owing: '25.00' }),
    },
    {
      number: 2,
      doctor: { id: 'd2', name: 'Mona Saad', name_ar: null },
      rows: [
        row({
          invoice_id: 'inv3', invoice_number: 'INV-2026-00003', date: '2026-11-04', time: '08:00', visit: { id: 'e3', number: 'ENC-3' }, lines: ['Scaling'], billed: '100.00', paid: '125.00', credited: '25.00', owing: '0.00', credit_due: '50.00',
          credit_notes: [{ id: 'cn1', credit_number: 'CN-2026-00001', date: '2026-11-05', amount: '25.00' }],
        }),
      ],
      totals: totals({ billed: '100.00', paid: '125.00', credited: '25.00', credit_due: '50.00' }),
    },
    {
      number: 3,
      doctor: null,
      rows: [row({ invoice_id: 'inv4', invoice_number: 'INV-2026-00004', visit: null, lines: ['Report'], billed: '10.00', paid: '10.00', date: '2026-11-05', time: '12:00' })],
      totals: totals({ billed: '10.00', paid: '10.00' }),
    },
  ],
  totals: totals({ billed: '425.00', paid: '425.00', credited: '25.00', owing: '25.00', credit_due: '50.00' }),
};

/** A doctor's own copy: no paid / credited figures, no payments, only their table. */
const doctorCopy = (): Statement => ({
  ...TWO_DOCTORS,
  scope: 'summary',
  tables: [
    {
      number: 1,
      doctor: { id: 'd1', name: 'Khaled Harbi', name_ar: 'خالد الحربي' },
      rows: [row({ paid: null, credited: null, billed: '200.00', owing: '200.00' })],
      totals: { billed: '200.00', paid: null, credited: null, owing: '200.00', credit_due: '0.00' },
    },
  ],
  totals: { billed: '200.00', paid: null, credited: null, owing: '200.00', credit_due: '0.00' },
});

const ctxOf = (statement: Statement, highlightVisitId?: string): StatementContext => ({ statement, currency: statement.currency, language: 'en', t, highlightVisitId });

const reportOf = (statement: Statement, over: { rtl?: boolean; language?: string; highlightVisitId?: string } = {}) =>
  JSON.stringify(
    StatementReport({
      statement,
      patient,
      organization: null,
      currency: statement.currency,
      rtl: over.rtl ?? false,
      language: over.language ?? 'en',
      t,
      highlightVisitId: over.highlightVisitId,
    })
  );

const occurrences = (haystack: string, needle: string) => haystack.split(needle).length - 1;

/** v1.63.11 (MVP §12 rule 45): the account statement by doctor — numbered tables, rows, totals. */
describe('StatementReport', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });
  afterEach(async () => {
    await switchLanguage('en');
  });

  it('a two-doctor statement prints one numbered table per doctor, the last for invoices of no doctor', () => {
    const doc = reportOf(TWO_DOCTORS);
    expect(tableHeading(TWO_DOCTORS.tables[0], 'en', t)).toBe('Table 1 — Dr Khaled Harbi');
    expect(tableHeading(TWO_DOCTORS.tables[1], 'en', t)).toBe('Table 2 — Dr Mona Saad');
    expect(tableHeading(TWO_DOCTORS.tables[2], 'en', t)).toBe('Table 3 — Not linked to a doctor');
    for (const heading of ['Table 1 — Dr Khaled Harbi', 'Table 2 — Dr Mona Saad', 'Table 3 — Not linked to a doctor']) expect(doc).toContain(heading);
    // the patient header and the title
    expect(doc).toContain('Account statement');
    // ReportDocument receives the patient as an object and prints the name itself
    expect(doc).toContain('"first_name":"Sara","last_name":"Ali"');
    expect(doc).toContain('P-1');
  });

  it('rows are numbered n.1, n.2 inside their table and carry date and time, visit, invoice number, lines and the five figures', () => {
    expect(rowNumber(1, 0)).toBe('1.1');
    expect(rowNumber(2, 1)).toBe('2.2');
    const cells = statementRowCells(TWO_DOCTORS.tables[0].rows[1], 1, 1, ctxOf(TWO_DOCTORS));
    expect(cells).toEqual(['1.2', '3 November 2026 11:00 AM', 'ENC-2', 'INV-2026-00002\nCrown', '115.00', '90.00', '0.00', '25.00', '0.00']);
    expect(statementColumns('all', t)).toEqual(['No.', 'Date and time', 'Visit', 'Invoice and services', 'Billed', 'Paid', 'Credits', 'Outstanding', 'Credit due']);
    expect(statementColumns('all', t)).toHaveLength(cells.length);
    const doc = reportOf(TWO_DOCTORS);
    for (const n of ['1.1', '1.2', '2.1', '3.1']) expect(doc).toContain(`"${n}"`);
  });

  it('an invoice with no visit shows its own number in the visit column', () => {
    const none = TWO_DOCTORS.tables[2].rows[0];
    expect(statementRowCells(none, 3, 0, ctxOf(TWO_DOCTORS))[2]).toBe('INV-2026-00004');
  });

  it('the visit the statement was opened from is marked with a star, no other row is', () => {
    const rows = TWO_DOCTORS.tables.flatMap((tbl) => tbl.rows);
    const ctx = ctxOf(TWO_DOCTORS, 'e2');
    expect(statementRowCells(rows[1], 1, 1, ctx)[2]).toBe('* ENC-2');
    expect(statementRowCells(rows[0], 1, 0, ctx)[2]).toBe('ENC-1');
    expect(statementRowCells(rows[3], 3, 0, ctx)[2]).toBe('INV-2026-00004');
    expect(reportOf(TWO_DOCTORS, { highlightVisitId: 'e2' })).toContain('* ENC-2');
    expect(reportOf(TWO_DOCTORS)).not.toContain('* ENC');
  });

  it('a table ends with a totals row: billed, what the patient paid at that doctor, credited, owing and credit due', () => {
    const table = TWO_DOCTORS.tables[1];
    expect(statementTotalCells(t('reports.statement.table_total', { n: table.number }), table.totals, ctxOf(TWO_DOCTORS))).toEqual(['', '', '', 'Total of table 2', '100.00', '125.00', '25.00', '0.00', '50.00']);
  });

  it('owing and credit due are two separate figures, in the rows, the table totals and the grand totals — never netted', () => {
    const credited = TWO_DOCTORS.tables[1].rows[0];
    const cells = statementRowCells(credited, 2, 0, ctxOf(TWO_DOCTORS));
    expect(cells.slice(-2)).toEqual(['0.00', '50.00']);
    const lines = grandTotalLines(ctxOf(TWO_DOCTORS));
    expect(lines.map((l) => l.label)).toEqual(['Billed', 'Paid', 'Credits', 'Outstanding', 'Credit due to the patient']);
    expect(lines[3].value).toMatch(/25\.00/);
    expect(lines[4].value).toMatch(/50\.00/);
  });

  it('under a row: its payments (date, time, method, amount, who took it), credit notes and the return requested', () => {
    const ctx = ctxOf(TWO_DOCTORS);
    const [first, second] = TWO_DOCTORS.tables[0].rows;
    expect(paymentLine(payment, ctx)).toMatch(/^1 November 2026 10:05 AM · PAY-00001 · Cash · .*200\.00 · Received by: Rana Hamed$/);
    expect(subLines(first, ctx)).toHaveLength(1);
    expect(subLines(second, ctx)).toEqual(['Return requested: Crown']);
    const note = subLines(TWO_DOCTORS.tables[1].rows[0], ctx);
    expect(note).toHaveLength(1);
    expect(note[0]).toMatch(/^Credit note: CN-2026-00001 · 5 November 2026 · .*25\.00$/);
    expect(subLines(TWO_DOCTORS.tables[2].rows[0], ctx)).toEqual([]);
    expect(paymentLine({ ...payment, kind: 'refund', amount: '20.00' }, ctx)).toContain('Refund');
    const doc = reportOf(TWO_DOCTORS);
    expect(doc).toContain('PAY-00001');
    expect(doc).toContain('CN-2026-00001');
    expect(doc).toContain('Return requested: Crown');
  });

  it("a doctor's statement has no Paid / Credited columns and no payments, credit notes or paid figures", () => {
    const copy = doctorCopy();
    expect(statementColumns('summary', t)).toEqual(['No.', 'Date and time', 'Visit', 'Invoice and services', 'Billed', 'Outstanding', 'Credit due']);
    const cells = statementRowCells(copy.tables[0].rows[0], 1, 0, ctxOf(copy));
    expect(cells).toEqual(['1.1', '1 November 2026 9:30 AM', 'ENC-1', 'INV-2026-00001\nFilling\nX-ray', '200.00', '200.00', '0.00']);
    expect(grandTotalLines(ctxOf(copy)).map((l) => l.label)).toEqual(['Billed', 'Outstanding', 'Credit due to the patient']);
    const doc = reportOf(copy);
    expect(doc).not.toContain('"Paid"');
    expect(doc).not.toContain('"Credits"');
    expect(doc).not.toContain('PAY-');
    // the other doctor's table is not there at all
    expect(doc).not.toContain('Mona Saad');
  });

  it('the truncated sentence is printed once, beside the grand totals - not under every table', () => {
    const cut: Statement = { ...TWO_DOCTORS, truncated: true, limit: 500 };
    const sentence = 'The totals cover only the latest 500 invoices — choose a period';
    expect(truncatedNote(cut, t)).toBe(sentence);
    expect(truncatedNote(TWO_DOCTORS, t)).toBeNull();
    expect(cut.tables.length).toBeGreaterThan(1);
    expect(occurrences(reportOf(cut), sentence)).toBe(1);
    expect(reportOf(TWO_DOCTORS)).not.toContain('The totals cover only');
  });

  it('prints the period when one is set, and nothing billed when there are no tables', () => {
    expect(periodLine(TWO_DOCTORS, t)).toBeNull();
    expect(periodLine({ ...TWO_DOCTORS, period: { from: '2026-10-01', to: '2026-10-31' } }, t)).toBe('Period: 1 October 2026 to 31 October 2026');
    expect(periodLine({ ...TWO_DOCTORS, period: { from: '2026-10-01', to: null } }, t)).toBe('Period: from 1 October 2026');
    expect(periodLine({ ...TWO_DOCTORS, period: { from: null, to: '2026-10-31' } }, t)).toBe('Period: up to 31 October 2026');
    expect(reportOf({ ...TWO_DOCTORS, period: { from: '2026-10-01', to: '2026-10-31' } })).toContain('Period: 1 October 2026 to 31 October 2026');

    const none: Statement = { ...TWO_DOCTORS, tables: [], totals: totals() };
    const doc = reportOf(none);
    expect(doc).toContain('Nothing has been billed.');
    expect(doc).not.toContain('Table 1');
  });

  it('in Arabic the doctor is named in Arabic, the headings are Arabic and the document reads right to left', async () => {
    await switchLanguage('ar');
    const table: StatementTable = TWO_DOCTORS.tables[0];
    expect(tableHeading(table, 'ar', t)).toBe('الجدول 1 — د. خالد الحربي');
    // a doctor without an Arabic name falls back to the name on file
    expect(tableHeading(TWO_DOCTORS.tables[1], 'ar', t)).toBe('الجدول 2 — د. Mona Saad');
    expect(tableHeading(TWO_DOCTORS.tables[2], 'ar', t)).toBe('الجدول 3 — غير مرتبط بطبيب');
    const doc = reportOf(TWO_DOCTORS, { rtl: true, language: 'ar' });
    // the document prints the table number in Arabic-Indic digits (062 FR-003); the heading function keeps the plain number
    expect(doc).toContain('الجدول ١ — د. خالد الحربي');
    expect(doc).toContain('"textAlign":"right"');
  });
});
