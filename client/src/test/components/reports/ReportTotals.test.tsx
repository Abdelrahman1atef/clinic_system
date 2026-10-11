import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ReportTotals } from '../../../components/reports/ReportTotals';
import { periodLabel } from '../../../components/reports/periods';
import { switchLanguage, t } from '../../setup';

const COMPARISON = { from: '2026-09-01', to: '2026-09-08' };
const card = (label: string) => screen.getByText(label).parentElement as HTMLElement;

/** 025 contracts/ui.md (*ReportTotals*, FR-010, D8): headline figures with their change, told in words and a sign. */
describe('<ReportTotals>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('shows each figure with its change against the comparison period', () => {
    render(
      <ReportTotals
        comparison={COMPARISON}
        items={[
          { key: 'net', label: 'Net billed', value: 'SAR 1,120.00', current: 1120, previous: 1000 },
          { key: 'collected', label: 'Collected', value: 'SAR 900.00', current: 900, previous: 1000, hint: 'Billed 1,200' },
          { key: 'ratio', label: 'Collection ratio', value: '80%', current: 0.8, previous: 0.825, points: true },
          { key: 'vat', label: 'VAT', value: 'SAR 10.00', current: 10, previous: 10 },
        ]}
      />
    );
    // toHaveTextContent normalizes the DOM's whitespace (incl. ICU's narrow/no-break spaces) to
    // plain spaces before comparing; match that here so the exact space glyph ICU picks on a given
    // platform never breaks this assertion.
    const period = periodLabel(COMPARISON.from, COMPARISON.to, 'en').replace(/\s+/g, ' ');
    expect(card('Net billed')).toHaveTextContent(`SAR 1,120.00▲ Up 12% vs ${period}`);
    expect(card('Collected')).toHaveTextContent(`▼ Down 10% vs ${period} · Billed 1,200`);
    expect(card('Collection ratio')).toHaveTextContent(`▼ Down 2.5 pts vs ${period}`);
    expect(card('VAT')).toHaveTextContent(`No change vs ${period}`);
  });

  it('says there is no comparison when the period has none or the previous value is missing', () => {
    render(
      <ReportTotals
        comparison={null}
        items={[
          { key: 'a', label: 'Seen', value: '40', current: 40, previous: 36 },
          { key: 'b', label: 'New', value: '12', current: 12 },
        ]}
      />
    );
    expect(card('Seen')).toHaveTextContent(t('reports.delta.none'));
    expect(card('New')).toHaveTextContent(t('reports.delta.none'));
  });

  it('says up from zero instead of a percentage of nothing', () => {
    render(<ReportTotals comparison={COMPARISON} items={[{ key: 'a', label: 'Registrations', value: '3', current: 3, previous: 0 }]} />);
    expect(card('Registrations')).toHaveTextContent(
      t('reports.delta.up_from_zero', { period: periodLabel(COMPARISON.from, COMPARISON.to, 'en') }).replace(/\s+/g, ' ')
    );
  });

  it('shows only the hint for a figure that is never compared', () => {
    render(<ReportTotals comparison={COMPARISON} items={[{ key: 'a', label: 'Insurers owe', value: 'SAR 3,400.00', hint: 'Receivables' }]} />);
    expect(card('Insurers owe')).toHaveTextContent('Receivables');
    expect(card('Insurers owe')).not.toHaveTextContent('vs');
  });

  it('words the change in Arabic', async () => {
    await switchLanguage('ar');
    render(<ReportTotals comparison={COMPARISON} items={[{ key: 'a', label: 'المرضى', value: '40', current: 44, previous: 40 }]} />);
    expect(card('المرضى')).toHaveTextContent('▲ ارتفاع');
    expect(card('المرضى')).toHaveTextContent('مقارنة بـ');
  });
});
