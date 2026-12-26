import { describe, expect, it, vi } from 'vitest';

// react-pdf renders with its own layout engine (no DOM) — mocked at the module boundary so the report element tree can be
// inspected as plain React elements (as ReportDocument.test does).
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

import type { ReactElement } from 'react';
import { ReportSection, ReportTable } from '../../reports/ReportDocument';
import { BusinessReport } from '../../reports/BusinessReportDocument';
import { businessReportSections, type BusinessReportFilters, type BusinessReportInput } from '../../reports/businessReportData';
import {
  appointmentsAnswer, byDoctorAnswer, byServiceAnswer, noShowsAnswer, outstandingAnswer, patientsAnswer, revenueAnswer,
} from '../components/reports/fixtures';
import { switchLanguage, t as translate } from '../setup';

/** Keys instead of words: the sections are checked by what they say, in any language. */
const t = (key: string) => key;

const FILTERS: BusinessReportFilters = { from: '2026-10-01', to: '2026-10-03', group_by: 'day', branch: null, provider: null };

const revenueInput = (over: Partial<Extract<BusinessReportInput, { tab: 'revenue' }>['data']> = {}): BusinessReportInput => ({
  tab: 'revenue',
  data: { revenue: revenueAnswer(), byDoctor: byDoctorAnswer(), byService: byServiceAnswer(), ...over },
});

const sectionsOf = (input: BusinessReportInput, filters = FILTERS) => businessReportSections(input, filters, t, 'en');
const keysOf = (input: BusinessReportInput) => sectionsOf(input).tables.map((table) => table.key);
const labels = (lines: { label: string }[]) => lines.map((line) => line.label);

type El = ReactElement<{ children?: unknown; style?: unknown }>;
const kids = (el: El): El[] => [el.props.children].flat(2).filter(Boolean) as El[];
const cellsOf = (row: El) => kids(row).map((cell) => cell.props.children);

/**
 * 025 US7 (FR-036; research R9; contracts/ui.md *BusinessReport*): a printed *Reports* tab — the letterhead, the title,
 * the details (period, branch or *All branches*, provider when filtered, generated time), the tab's totals and every
 * table with its totals row; no charts; the columns read right to left in Arabic.
 */
describe('business report (PDF)', () => {
  describe('sections per tab', () => {
    it('revenue: the totals, the period table, by doctor, by service and by payment method', () => {
      const sections = sectionsOf(revenueInput());
      expect(sections.title).toBe('reports.print.titles.revenue');
      expect(labels(sections.details)).toEqual(['reports.print.period', 'reports.print.branch', 'reports.print.generated']);
      expect(sections.details[1].value).toBe('reports.filters.all_branches');
      expect(labels(sections.totals)).toEqual([
        'reports.revenue.billed', 'reports.revenue.credit_notes', 'reports.revenue.net_billed', 'reports.revenue.vat', 'reports.revenue.from_patients',
        'reports.revenue.from_insurers', 'reports.revenue.collected', 'reports.revenue.collection_ratio',
      ]);
      expect(sections.tables.map((table) => table.key)).toEqual(['periods', 'by_doctor', 'by_service', 'methods']);

      const [periods, byDoctor, byService, methods] = sections.tables;
      expect(periods.columns).toHaveLength(9);
      expect(periods.rows).toHaveLength(3);
      expect(periods.total?.[0]).toBe('reports.revenue.total');
      expect(periods.total?.[3]).toMatch(/1,100\.00/);
      // Every doctor, then Not linked and Insurance companies; the total adds up to Collected.
      expect(byDoctor.rows.map((row) => row[0])).toEqual(['Sara Ali', 'Omar Hasan (reports.revenue.inactive)', 'reports.revenue.not_linked', 'reports.revenue.insurers']);
      expect(byDoctor.total?.[5]).toMatch(/800\.00/);
      // The reconciling rows, then net billed as the totals row.
      expect(byService.rows.slice(-4).map((row) => row[0])).toEqual([
        'reports.revenue.subtotal', 'reports.revenue.invoice_discounts', 'reports.revenue.vat', 'reports.revenue.credit_notes',
      ]);
      expect(byService.total?.[0]).toBe('reports.revenue.net_billed');
      expect(methods.rows.map((row) => row[0])).toEqual(['payment.method.cash', 'payment.method.card', 'payment.method.bank_transfer', 'payment.method.other', 'reports.revenue.insurers']);
      expect(methods.total?.[3]).toMatch(/800\.00/);
    });

    it('revenue narrowed to a provider: the provider in the details, no insurer figures, and only the tables that loaded', () => {
      const input = revenueInput({
        revenue: revenueAnswer({ totals: { ...revenueAnswer().totals, collected_insurers: null }, by_method: { ...revenueAnswer().by_method, insurers: null } }),
        byDoctor: null,
        byService: null,
      });
      const sections = businessReportSections(input, { ...FILTERS, provider: 'Sara Ali', branch: 'North' }, t, 'en');
      expect(sections.details).toEqual(expect.arrayContaining([{ label: 'reports.print.provider', value: 'Sara Ali' }, { label: 'reports.print.branch', value: 'North' }]));
      expect(labels(sections.totals)).not.toContain('reports.revenue.from_insurers');
      expect(sections.tables.map((table) => table.key)).toEqual(['periods', 'methods']);
      expect(sections.tables[1].rows.map((row) => row[0])).not.toContain('reports.revenue.insurers');
    });

    it('patients: the trend with the totals; acquisition only when the answer has it', () => {
      expect(keysOf({ tab: 'patients', data: { patients: patientsAnswer() } })).toEqual(['seen', 'acquisition']);
      const own = sectionsOf({ tab: 'patients', data: { patients: patientsAnswer({ acquisition: null, converted: null }) } });
      expect(own.tables.map((table) => table.key)).toEqual(['seen']);
      expect(labels(own.totals)).not.toContain('reports.patients.had_first_visit');
      expect(own.tables[0].total).toEqual(['reports.patients.total', '40', '12', '28']);
    });

    it('appointments: trend, status, by doctor (all), the no-show list and the repeat patients', () => {
      const input: BusinessReportInput = { tab: 'appointments', data: { appointments: appointmentsAnswer(), noShows: noShowsAnswer() } };
      const sections = sectionsOf(input);
      expect(sections.tables.map((table) => table.key)).toEqual(['trend', 'status', 'providers', 'no_shows', 'repeat']);
      expect(labels(sections.totals)).toContain('reports.appointments.with_reminder');
      const list = sections.tables[3];
      expect(list.rows[0]).toEqual(['2026-10-03', '10:30', 'Ali Saleh', '+966500000007', 'Sara Ali', '4', '—']);
      expect(list.rows[1][6]).toBe('2026-10-12 · appointments.statuses.confirmed');
      expect(list.note).toBeUndefined();
      // The doctor's own: no By doctor table; a list longer than the page says so.
      const own = sectionsOf({
        tab: 'appointments',
        data: { appointments: appointmentsAnswer({ scope: 'summary' }), noShows: noShowsAnswer({ total: 250 }) },
      });
      expect(own.tables.map((table) => table.key)).toEqual(['trend', 'status', 'no_shows', 'repeat']);
      expect(own.tables[2].note).toBe('reports.print.first_rows');
      expect(keysOf({ tab: 'appointments', data: { appointments: appointmentsAnswer(), noShows: null } })).toEqual(['trend', 'status', 'providers']);
    });

    it('outstanding: balances as of the day (no period), the list with every bucket and the totals row', () => {
      const sections = sectionsOf({ tab: 'outstanding', data: { outstanding: outstandingAnswer() } });
      expect(labels(sections.details)).toEqual(['reports.print.as_of', 'reports.print.branch', 'reports.print.generated']);
      const [list] = sections.tables;
      expect(list.columns).toHaveLength(11);
      expect(list.rows[0][0]).toBe('Sara Ali (P-00012)');
      expect(list.rows[0][8]).toMatch(/1,200\.00/);
      expect(list.rows[1][4]).toMatch(/300\.00/);
      expect(list.total?.[3]).toMatch(/1,500\.00/);
      expect(labels(sections.totals)).toContain('reports.outstanding.insurers_owe');
    });

    it('is written in the reader\'s language', async () => {
      await switchLanguage('ar');
      const sections = businessReportSections(revenueInput(), FILTERS, translate, 'ar');
      expect(sections.title).toBe('تقرير الإيرادات');
      expect(sections.details[1].value).toBe(translate('reports.filters.all_branches'));
      // Arabic-Indic digits in the amounts.
      expect(sections.tables[0].total?.[3]).toMatch(/[٠-٩]/);
      await switchLanguage('en');
    });
  });

  describe('ReportTable', () => {
    const table = (rtl: boolean) =>
      ReportTable({ title: 'Table', columns: ['Item', 'Count', 'Amount'], rows: [['Filling', '2', '200.00']], total: ['Total', '2', '200.00'], rtl }) as El;
    // #464/#465: the last data row and the totals row are one block, so a page break cannot leave the totals alone at the top of a
    // page. The body below the header is therefore that block rather than a list of rows, and these cases read the rows out of it.
    const parts = (el: El) => {
      const [, body] = kids(el);
      const [header, block] = kids(body);
      return { header, block, body: kids(block) };
    };

    it('keeps the reading order in English', () => {
      const { header, block, body } = parts(table(false));
      // The structure the keep-together rule depends on: one block below the header, holding the data row and the totals row.
      // If it is ever flattened back into a list of rows, a page break can separate the totals from their data again.
      expect(kids(block)).toHaveLength(2);
      expect(cellsOf(header)).toEqual(['Item', 'Count', 'Amount']);
      expect(cellsOf(body[0])).toEqual(['Filling', '2', '200.00']);
      expect(cellsOf(body[1])).toEqual(['Total', '2', '200.00']);
    });

    it('reverses the column order in Arabic (the label column on the right), totals row included', () => {
      const { header, body } = parts(table(true));
      expect(cellsOf(header)).toEqual(['Amount', 'Count', 'Item']);
      expect(cellsOf(body[0])).toEqual(['200.00', '2', 'Filling']);
      expect(cellsOf(body[1])).toEqual(['200.00', '2', 'Total']);
    });

    it('prints the totals row in bold', () => {
      const { body } = parts(table(false));
      const totalCell = kids(body[1])[1];
      expect(JSON.stringify(totalCell.props.style)).toContain('"fontWeight":700');
      expect(JSON.stringify(kids(body[0])[1].props.style)).not.toContain('"fontWeight":700');
    });
  });

  it('BusinessReport lays out the details, the totals and one table per section — no chart image', () => {
    const doc = BusinessReport({ ...revenueInput(), filters: FILTERS, organization: null, rtl: false, language: 'en', t }) as El;
    const children = kids(doc);
    expect(children.filter((child) => child.type === ReportSection)).toHaveLength(2);
    const tables = children.filter((child) => child.type === ReportTable);
    expect(tables.map((child) => (child.props as unknown as { title: string }).title)).toEqual([
      'reports.revenue.by_period', 'reports.revenue.by_doctor', 'reports.revenue.by_service', 'reports.revenue.by_method',
    ]);
    expect(JSON.stringify(doc)).not.toContain('chartImage');
    // every table repeats its column headers on a page it runs onto: the Arabic revenue report handed the last two rows of its
    // by-service table to page 2 with no header over them, and English kept the same rows on page 1 - the two languages break a
    // table in different places, so the header has to travel with the fragment in both
    expect(tables.every((child) => (child.props as unknown as { repeatHead?: boolean }).repeatHead === true)).toBe(true);
  });
});
