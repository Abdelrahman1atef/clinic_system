import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../../../i18n';
import Odontogram from '../../../components/dental/Odontogram';
import AnatomicalChart from '../../../components/dental/anatomical/AnatomicalChart';
import type { ChartViewProps } from '../../../components/dental/chartView';
import { DECIDUOUS_TEETH } from '../../../components/dental/teeth';
import { adultTeeth, conditionFor, toothFor, workFor } from './fixtures';

/** 016 FR-008, FR-013, FR-015, SC-001 — both renderers honour the same contract. */
describe.each([
  ['basic', Odontogram],
  ['advanced', AnatomicalChart],
] as const)('chart contract — %s', (style, Chart: (props: ChartViewProps) => React.ReactElement | null) => {
  const renderChart = (teeth = adultTeeth(), props: Partial<ChartViewProps> = {}) =>
    render(<Chart teeth={teeth} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" {...props} />);
  const button = (container: HTMLElement, n: number) => container.querySelector(`g[data-tooth-number="${n}"]`) as SVGGElement;

  it('draws 32 / 20 / 52 teeth as buttons', () => {
    expect(renderChart().container.querySelectorAll('g[role="button"]')).toHaveLength(32);
    const kids = DECIDUOUS_TEETH.map((i) => toothFor(i.number));
    expect(renderChart(kids).container.querySelectorAll('g[role="button"]')).toHaveLength(20);
    expect(renderChart([...adultTeeth(), ...kids]).container.querySelectorAll('g[role="button"]')).toHaveLength(52);
  });

  it.each([
    ['universal', '1', '32'],
    ['fdi', '18', '48'],
  ] as const)('labels in %s', (labelMode, first, last) => {
    renderChart(adultTeeth(), { labelMode });
    expect(screen.getAllByText(first).length).toBeGreaterThan(0);
    expect(screen.getAllByText(last).length).toBeGreaterThan(0);
  });

  it('labels in Palmer and stays dir="ltr" in Arabic', async () => {
    await i18n.changeLanguage('ar');
    try {
      const { container } = renderChart(adultTeeth(), { labelMode: 'palmer' });
      const labels = Array.from(container.querySelectorAll('svg text[aria-hidden="true"]')).map((el) => el.textContent);
      expect(labels).toEqual(expect.arrayContaining(['6┘', '└6', '┌6', '6┐']));
      expect(container.querySelector('[dir="ltr"]')).not.toBeNull();
    } finally {
      await i18n.changeLanguage('en');
    }
  });

  it('selects by click, Ctrl+click, Enter and Space; aria-pressed follows the selection', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const { container } = renderChart(adultTeeth(), { onSelect, selectedToothIds: ['t14'] });
    await user.click(button(container, 3));
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: 't3' }), false);
    await user.keyboard('{Control>}');
    await user.click(button(container, 14));
    await user.keyboard('{/Control}');
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: 't14' }), true);
    button(container, 30).focus();
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: 't30' }), false);
    await user.keyboard(' ');
    expect(onSelect).toHaveBeenCalledTimes(4);
    expect(button(container, 14)).toHaveAttribute('aria-pressed', 'true');
    expect(button(container, 13)).toHaveAttribute('aria-pressed', 'false');
    expect(button(container, 14)).toHaveAttribute('aria-label', i18n.t('dental.tooth_aria', { label: '14', status: i18n.t('dental.tooth_status.present') }));
  });

  it('tints surfaces by severity and a whole-tooth condition over the whole crown', () => {
    const teeth = adultTeeth({
      3: { conditions: [conditionFor({ surfaces: ['M', 'O'], status: 'active' })] },
      4: { conditions: [conditionFor({ id: 'c2', surfaces: ['M'], status: 'monitoring' })] },
      5: { conditions: [conditionFor({ id: 'c3', surfaces: [], status: 'active' })] },
    });
    const { container } = renderChart(teeth);
    const surface = (n: number, s: string) => button(container, n).querySelector(`[data-surface="${s}"]`);
    expect(surface(3, 'M')).toHaveClass('fill-danger');
    expect(surface(3, 'O')).toHaveClass('fill-danger');
    expect(surface(3, 'D')).toBeNull();
    expect(surface(4, 'M')).toHaveClass('fill-warning');
    const whole = button(container, 5).querySelectorAll('[data-surface]');
    expect(whole.length).toBeGreaterThanOrEqual(4);
    whole.forEach((el) => expect(el).toHaveClass('fill-danger'));
  });

  it('draws fillings, bridge connectors, the planned layer and the documents marker', () => {
    const teeth = adultTeeth({
      3: { procedures: [workFor('filling', ['O'])] },
      8: { procedures: [workFor('bridge_abutment')] },
      9: { procedures: [workFor('bridge_pontic')] },
      10: { planned: [{ id: 'p1', plan_id: 'x', plan_number: 'TP-1', name: 'n', dental_kind: 'crown', surfaces: [], status: 'planned', scheduled_date: null }] },
    });
    const { container, unmount } = renderChart(teeth, { view: 'both', showPlanned: true, markedTeeth: new Map([[14, 2]]) });
    expect(button(container, 3).querySelector('[data-work="fill"]')).not.toBeNull();
    expect(container.querySelector('[data-connector]')).not.toBeNull();
    expect(container.querySelector('[data-planned]')).not.toBeNull();
    expect(container.querySelector('[data-marker="docs"]')).not.toBeNull();
    expect(container.querySelector('[data-legend="docs"]')).not.toBeNull();
    expect(container.querySelector('[data-legend="planned"]')).not.toBeNull();
    unmount();
    const existing = renderChart(teeth, { view: 'existing', showPlanned: true });
    expect(existing.container.querySelector('[data-planned]')).toBeNull();
  });

  it('crosses out a missing tooth', () => {
    const { container } = renderChart([toothFor(30, { status: 'missing' })]);
    expect(button(container, 30)).toHaveAttribute('aria-label', expect.stringContaining(i18n.t('dental.tooth_status.missing')));
    expect(container.querySelectorAll('g[role="button"] line').length).toBeGreaterThanOrEqual(2);
  });

  it(`hides the legend when compact (${style})`, () => {
    expect(renderChart(adultTeeth(), { compact: true }).container.querySelector('[data-legend]')).toBeNull();
  });
});
