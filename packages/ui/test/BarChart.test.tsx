import { describe, it, expect, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BarChart, niceMax } from '../src';
import { switchLanguage } from './setup';

const format = (value: number) => `${value} SAR`;
const days = [
  { key: '2026-10-01', label: '1 Oct', values: [100, 80] },
  { key: '2026-10-02', label: '2 Oct', values: [400, 0] },
  { key: '2026-10-03', label: '3 Oct', values: [0, 0] },
];
const twoSeries = [
  { name: 'Net billed', token: 'chart-1' as const },
  { name: 'Collected', token: 'chart-2' as const },
];

const bars = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[data-bar]')];

describe('<BarChart> (025 research R15)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('is an image with the summary as its accessible name', () => {
    render(<BarChart data={days} series={twoSeries} format={format} ariaLabel="Revenue by day" />);
    expect(screen.getByRole('img', { name: 'Revenue by day' })).toBeInTheDocument();
  });

  it('draws one bar per value with heights as percentages of the axis maximum, coloured by the series token', () => {
    const { container } = render(<BarChart data={days} series={twoSeries} format={format} ariaLabel="x" />);
    const all = bars(container);
    expect(all).toHaveLength(6);
    // Largest value 400 → axis maximum 500: 100 → 20 %, 400 → 80 %, 80 → 16 %.
    expect(all[0].style.height).toBe('20%');
    expect(all[1].style.height).toBe('16%');
    expect(all[2].style.height).toBe('80%');
    expect(all[0]).toHaveClass('bg-chart-1', 'rounded-t-bar');
    expect(all[1]).toHaveClass('bg-chart-2');
    expect(all.map((b) => b.dataset.series)).toEqual(['0', '1', '0', '1', '0', '1']);
  });

  it('labels one value axis (0, half, maximum) with the formatter', () => {
    render(<BarChart data={days} series={twoSeries} format={format} ariaLabel="x" />);
    const ticks = [...screen.getByTestId('bar-chart-axis').querySelectorAll('[data-tick]')].map((tick) => tick.textContent);
    expect(ticks).toEqual(['0 SAR', '250 SAR', '500 SAR']);
  });

  it('shows a legend for two or more series and none for one', () => {
    const { unmount } = render(<BarChart data={days} series={twoSeries} format={format} ariaLabel="x" />);
    const legend = screen.getByTestId('bar-chart-legend');
    expect(within(legend).getByText('Net billed')).toBeInTheDocument();
    expect(within(legend).getByText('Collected')).toBeInTheDocument();
    unmount();
    render(<BarChart data={days.map((d) => ({ ...d, values: [d.values[0]] }))} series={[twoSeries[0]]} format={format} ariaLabel="x" />);
    expect(screen.queryByTestId('bar-chart-legend')).toBeNull();
  });

  it('shows every series value of a group in a tooltip on hover', async () => {
    render(<BarChart data={days} series={twoSeries} format={format} ariaLabel="x" />);
    expect(screen.queryByRole('tooltip')).toBeNull();
    const group = screen.getAllByTestId('bar-chart-group')[0];
    await userEvent.hover(group);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('1 Oct');
    expect(tooltip).toHaveTextContent('Net billed');
    expect(tooltip).toHaveTextContent('100 SAR');
    expect(tooltip).toHaveTextContent('Collected');
    expect(tooltip).toHaveTextContent('80 SAR');
    expect(group).toHaveAttribute('aria-describedby', tooltip.id);
    await userEvent.unhover(group);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows the tooltip on keyboard focus and hides it on blur or Escape', async () => {
    render(<BarChart data={days} series={twoSeries} format={format} ariaLabel="x" />);
    await userEvent.tab();
    const first = screen.getAllByTestId('bar-chart-group')[0];
    expect(first).toHaveFocus();
    expect(screen.getByRole('tooltip')).toHaveTextContent('100 SAR');
    await userEvent.tab();
    expect(screen.getByRole('tooltip')).toHaveTextContent('400 SAR');
    fireEvent.keyDown(screen.getAllByTestId('bar-chart-group')[1], { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('keeps the data order in the document so the direction (RTL) decides the reading order', async () => {
    await switchLanguage('ar');
    render(
      <div dir="rtl">
        <BarChart data={days} series={twoSeries} format={format} ariaLabel="x" />
      </div>
    );
    const groups = screen.getAllByTestId('bar-chart-group');
    expect(groups.map((g) => g.dataset.key)).toEqual(['2026-10-01', '2026-10-02', '2026-10-03']);
    expect(groups[0].parentElement?.className ?? '').not.toMatch(/reverse/);
  });

  it('shows each category label whole, with the full text as a title', () => {
    render(<BarChart data={[{ key: 'a', label: 'A very long category label', values: [5] }]} series={[twoSeries[0]]} format={format} ariaLabel="x" />);
    const label = screen.getByTitle('A very long category label');
    expect(label).not.toHaveClass('truncate');
    expect(label).toHaveTextContent('A very long category label');
  });

  it('owner 2026-10-23: a month by day shows at most eight labels, the others blank (every bar keeps its title)', () => {
    const month = Array.from({ length: 23 }, (_, i) => ({ key: `d${i + 1}`, label: `${i + 1} Oct`, values: [i + 1] }));
    render(<BarChart data={month} series={[twoSeries[0]]} format={format} ariaLabel="x" />);
    const shown = month.filter((d) => screen.getByTitle(d.label).textContent === d.label).map((d) => d.label);
    expect(shown.length).toBeLessThanOrEqual(8);
    expect(shown[0]).toBe('1 Oct');
    expect(screen.getAllByTestId('bar-chart-group')).toHaveLength(23);
  });

  it('says there is no data for an empty period (or only zeros)', () => {
    const { unmount } = render(<BarChart data={[]} series={twoSeries} format={format} ariaLabel="x" />);
    expect(screen.getByText('No data for this period')).toBeInTheDocument();
    unmount();
    render(<BarChart data={[days[2]]} series={twoSeries} format={format} ariaLabel="x" emptyLabel="Nothing yet" />);
    expect(screen.getByText('Nothing yet')).toBeInTheDocument();
  });

  it('draws horizontal bars as widths, growing from the start edge', () => {
    const { container } = render(
      <BarChart
        orientation="horizontal"
        data={[
          { key: 'social_media', label: 'Social media', values: [6] },
          { key: 'referral', label: 'Referral', values: [4] },
        ]}
        series={[{ name: 'Registered', token: 'chart-1' }]}
        format={(v) => String(v)}
        ariaLabel="Registrations by source"
      />
    );
    const all = bars(container);
    expect(all).toHaveLength(2);
    expect(all[0].style.width).toBe('60%');
    expect(all[1].style.width).toBe('40%');
    expect(all[0]).toHaveClass('rounded-e-bar');
    expect(screen.getByRole('img', { name: 'Registrations by source' })).toBeInTheDocument();
  });

  it('rounds the axis up to a readable maximum', () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(400)).toBe(500);
    expect(niceMax(1700)).toBe(2000);
    expect(niceMax(2300)).toBe(2500);
    expect(niceMax(0.3)).toBe(0.5);
    expect(niceMax(100)).toBe(100);
  });
});
