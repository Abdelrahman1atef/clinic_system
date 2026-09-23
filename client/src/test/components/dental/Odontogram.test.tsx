import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../../../i18n';
import Odontogram from '../../../components/dental/Odontogram';
import { PERMANENT_TEETH, DECIDUOUS_TEETH, TEETH, surfacesFor } from '../../../components/dental/teeth';
import type { DentalProcedureKind, Tooth, ToothCondition, ToothWorkItem } from '../../../api/dental';

const work = (kind: DentalProcedureKind, surfaces: string[] = [], id = 'w1'): ToothWorkItem => ({ id, kind, surfaces });

const toothFor = (number: number, overrides: Partial<Tooth> = {}): Tooth => {
  const info = TEETH.get(number)!;
  return {
    id: `t${number}`,
    dental_chart_id: 'chart1',
    tooth_number: number,
    status: 'present',
    notes: null,
    dentition: info.dentition,
    type: info.type,
    universal_label: info.universal_label,
    fdi: info.fdi,
    valid_surfaces: surfacesFor(number),
    conditions: [],
    procedures: [],
    procedure_count: 0,
    ...overrides,
  };
};

const condition = (overrides: Partial<ToothCondition>): ToothCondition => ({
  id: 'c1',
  tooth_record_id: 't14',
  encounter_id: null,
  condition: 'caries',
  surfaces: [],
  severity: 'moderate',
  description: null,
  status: 'active',
  diagnosed_at: '2026-09-23T10:00:00.000Z',
  resolved_at: null,
  encounter: null,
  ...overrides,
});

const adult = () => PERMANENT_TEETH.map((info) => toothFor(info.number));
const child = () => DECIDUOUS_TEETH.map((info) => toothFor(info.number));
const renderChart = (teeth: Tooth[], props: Partial<Parameters<typeof Odontogram>[0]> = {}) =>
  render(<Odontogram teeth={teeth} selectedToothIds={[]} onSelect={() => {}} labelMode="universal" {...props} />);
const toothButton = (container: HTMLElement, number: number) => container.querySelector(`g[data-tooth-number="${number}"]`) as SVGGElement;

describe('<Odontogram>', () => {
  it('renders the 32 permanent crowns with Universal labels', () => {
    renderChart(adult());
    expect(screen.getAllByRole('button')).toHaveLength(32);
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('32')).toBeInTheDocument();
  });

  it('renders the 20 deciduous crowns of a child chart', () => {
    renderChart(child());
    expect(screen.getAllByRole('button')).toHaveLength(20);
    expect(screen.getByText('A')).toBeInTheDocument();
    expect(screen.getByText('T')).toBeInTheDocument();
  });

  it('draws both dentitions on a mixed chart', () => {
    renderChart([...adult(), ...child()]);
    expect(screen.getAllByRole('button')).toHaveLength(52);
  });

  it('relabels in FDI mode', () => {
    renderChart(adult(), { labelMode: 'fdi' });
    expect(screen.getByText('18')).toBeInTheDocument();
    expect(screen.getByText('48')).toBeInTheDocument();
    expect(screen.queryByText('1')).not.toBeInTheDocument();
  });

  it('selects a tooth with the keyboard', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const { container } = renderChart([toothFor(1)], { onSelect });
    toothButton(container, 1).focus();
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }), false);
  });

  it('marks the selected tooth as pressed', () => {
    const { container } = renderChart(adult(), { selectedToothIds: ['t14'] });
    expect(toothButton(container, 14)).toHaveAttribute('aria-pressed', 'true');
    expect(toothButton(container, 13)).toHaveAttribute('aria-pressed', 'false');
  });

  it('reports additive selection for Ctrl/Cmd + click and Ctrl + Enter (FR-028)', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const { container } = renderChart(adult(), { onSelect });

    await user.click(toothButton(container, 3));
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: 't3' }), false);

    await user.keyboard('{Control>}');
    await user.click(toothButton(container, 14));
    await user.keyboard('{/Control}');
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: 't14' }), true);

    await user.keyboard('{Meta>}');
    await user.click(toothButton(container, 19));
    await user.keyboard('{/Meta}');
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: 't19' }), true);

    toothButton(container, 30).focus();
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: 't30' }), true);
  });

  it('draws every selected tooth as pressed', () => {
    const { container } = renderChart(adult(), { selectedToothIds: ['t3', 't14', 't30'] });
    expect(container.querySelectorAll('g[aria-pressed="true"]')).toHaveLength(3);
    expect(toothButton(container, 30)).toHaveAttribute('aria-pressed', 'true');
  });

  it('labels teeth in Palmer notation and keeps the chart left-to-right in Arabic (FR-026)', async () => {
    await i18n.changeLanguage('ar');
    try {
      const { container } = renderChart(adult(), { labelMode: 'palmer' });
      const labels = Array.from(container.querySelectorAll('svg text[aria-hidden="true"]')).map((el) => el.textContent);
      expect(labels).toEqual(expect.arrayContaining(['6┘', '└6', '┌6', '6┐', '1┘', '└1']));
      expect(screen.getByTestId('odontogram')).toHaveAttribute('dir', 'ltr');
    } finally {
      await i18n.changeLanguage('en');
    }
  });

  it('announces a missing tooth and crosses it out', () => {
    const { container } = renderChart([toothFor(30, { status: 'missing' })]);
    expect(screen.getByRole('button')).toHaveAttribute('aria-label', expect.stringContaining('Missing'));
    expect(toothButton(container, 30).querySelectorAll('line')).toHaveLength(2);
  });

  it('colours exactly the surfaces of an active condition (caries on M and O)', () => {
    const { container } = renderChart([toothFor(14, { conditions: [condition({ surfaces: ['M', 'O'] })] })]);
    const coloured = Array.from(toothButton(container, 14).querySelectorAll('[data-surface]'));
    expect(coloured.map((el) => el.getAttribute('data-surface')).sort()).toEqual(['M', 'O']);
    coloured.forEach((el) => expect(el.getAttribute('class')).toContain('fill-danger'));
  });

  it('colours the whole tooth for a condition without surfaces, and ignores treated ones', () => {
    const { container } = renderChart([
      toothFor(8, { conditions: [condition({ status: 'monitoring', surfaces: [] })] }),
      toothFor(9, { conditions: [condition({ status: 'treated', surfaces: ['M'] })] }),
    ]);
    const tooth8 = Array.from(toothButton(container, 8).querySelectorAll('[data-surface]'));
    expect(tooth8.map((el) => el.getAttribute('data-surface')).sort()).toEqual([...surfacesFor(8)].sort());
    tooth8.forEach((el) => expect(el.getAttribute('class')).toContain('fill-warning'));
    expect(toothButton(container, 9).querySelectorAll('[data-surface]')).toHaveLength(0);
  });

  it('keeps the generic marker only for work without its own drawing (FR-037)', () => {
    const { container } = renderChart([
      toothFor(19, { procedures: [work('other'), work('scaling', [], 'w2')], procedure_count: 2 }),
      toothFor(20),
      toothFor(21, { procedures: [work('crown')], procedure_count: 1 }),
    ]);
    expect(toothButton(container, 19).querySelector('[data-marker="procedure"]')).not.toBeNull();
    expect(toothButton(container, 20).querySelector('[data-marker="procedure"]')).toBeNull();
    expect(toothButton(container, 21).querySelector('[data-marker="procedure"]')).toBeNull();
  });

  it('draws existing work by kind — fill, ring, veneer arc, pulp mark (FR-037)', () => {
    const { container } = renderChart([
      toothFor(14, { procedures: [work('filling', ['M', 'O'])], procedure_count: 1 }),
      toothFor(12, { procedures: [work('sealant')], procedure_count: 1 }),
      toothFor(3, { procedures: [work('crown')], procedure_count: 1 }),
      toothFor(8, { procedures: [work('veneer')], procedure_count: 1 }),
      toothFor(19, { procedures: [work('root_canal'), work('crown', [], 'w2')], procedure_count: 2 }),
    ]);
    const fills = Array.from(toothButton(container, 14).querySelectorAll('[data-work="fill"]'));
    expect(fills.map((el) => el.getAttribute('data-fill-surface')).sort()).toEqual(['M', 'O']);
    fills.forEach((el) => expect(el.getAttribute('class')).toContain('fill-accent'));
    expect(toothButton(container, 12).querySelector('[data-work="fill"]')).toHaveAttribute('data-fill-surface', 'whole');
    expect(toothButton(container, 3).querySelector('[data-work="ring"]')).not.toBeNull();
    expect(toothButton(container, 8).querySelector('[data-work="veneer"]')).not.toBeNull();
    expect(toothButton(container, 19).querySelector('[data-work="pulp"]')).not.toBeNull();
    expect(toothButton(container, 19).querySelector('[data-work="ring"]')).not.toBeNull();
  });

  it('keeps an open condition visible on top of a restoration', () => {
    const { container } = renderChart([
      toothFor(14, { procedures: [work('filling', ['O'])], procedure_count: 1, conditions: [condition({ surfaces: ['O'] })] }),
    ]);
    const fill = toothButton(container, 14).querySelector('[data-fill-surface="O"]')!;
    const finding = toothButton(container, 14).querySelector('[data-surface="O"]')!;
    expect(fill.compareDocumentPosition(finding) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('draws a pontic with its ring on a missing tooth, no cross, and joins the bridge units', () => {
    const { container } = renderChart([
      toothFor(28),
      toothFor(29, { procedures: [work('bridge_abutment')], procedure_count: 1 }),
      toothFor(30, { status: 'missing', procedures: [work('bridge_pontic')], procedure_count: 1 }),
      toothFor(31, { procedures: [work('bridge_abutment')], procedure_count: 1 }),
      toothFor(2, { status: 'missing', procedures: [work('filling', ['O'])], procedure_count: 1 }),
    ]);
    const pontic = toothButton(container, 30);
    expect(pontic.querySelector('[data-work="pontic"]')).not.toBeNull();
    expect(pontic.querySelector('[data-work="ring"]')).not.toBeNull();
    expect(pontic.querySelectorAll('line')).toHaveLength(0);
    expect(pontic.getAttribute('class')).not.toContain('opacity-40');
    expect(container.querySelectorAll('[data-connector]')).toHaveLength(2);
    // An extracted tooth keeps its cross and draws none of its earlier work.
    expect(toothButton(container, 2).querySelector('[data-work]')).toBeNull();
    expect(toothButton(container, 2).querySelectorAll('line')).toHaveLength(2);
  });

  it('lists the existing-work styles in the legend and the kinds in the tooltip', () => {
    const { container } = renderChart([toothFor(3, { procedures: [work('crown'), work('root_canal', [], 'w2')], procedure_count: 2 })]);
    const legend = Array.from(container.querySelectorAll('[data-legend]')).map((el) => el.getAttribute('data-legend'));
    expect(legend).toEqual(expect.arrayContaining(['restoration', 'crown', 'veneer', 'pulp', 'pontic', 'bridge', 'procedure']));
    expect(screen.getByText('Pontic')).toBeInTheDocument();
    expect(toothButton(container, 3).querySelector('title')?.textContent).toMatch(/Crown · Root canal$/);
  });

  it('keeps the chart left-to-right when the app language is Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderChart([toothFor(1)]);
    expect(screen.getByTestId('odontogram')).toHaveAttribute('dir', 'ltr');
    await i18n.changeLanguage('en');
  });
});
