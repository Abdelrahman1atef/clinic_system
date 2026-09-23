import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../../../i18n';
import SurfacePicker from '../../../components/dental/SurfacePicker';
import type { ToothCondition } from '../../../api/dental';

const condition = (overrides: Partial<ToothCondition>): ToothCondition => ({
  id: 'c1',
  tooth_record_id: 't1',
  encounter_id: null,
  condition: 'caries',
  surfaces: [],
  severity: 'mild',
  description: null,
  status: 'active',
  diagnosed_at: '2026-09-23T10:00:00.000Z',
  resolved_at: null,
  encounter: null,
  ...overrides,
});

/** Controlled harness: records every emitted value and re-renders with it. */
function Harness({ toothNumber, initial = [], conditions, exclude, onChange }: {
  toothNumber: number; initial?: string[]; conditions?: ToothCondition[]; exclude?: string; onChange?: (v: string[]) => void;
}) {
  const [value, setValue] = useState<string[]>(initial);
  return (
    <SurfacePicker
      toothNumber={toothNumber}
      value={value}
      conditions={conditions}
      excludeConditionId={exclude}
      onChange={(v) => {
        onChange?.(v);
        setValue(v);
      }}
    />
  );
}

const zone = (container: HTMLElement, surface: string) => container.querySelector(`[data-surface="${surface}"]`) as SVGPolygonElement | null;
const zoneLetters = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-surface]')).map((el) => el.getAttribute('data-surface')).sort();
const sideOf = (container: HTMLElement, letter: string) => container.querySelector(`[data-letter="${letter}"]`)?.getAttribute('data-side');

describe('<SurfacePicker>', () => {
  it('offers only the surfaces valid for the tooth', () => {
    const incisor = render(<Harness toothNumber={8} />);
    expect(zoneLetters(incisor.container)).toEqual(['B', 'D', 'I', 'L', 'M']);
    incisor.unmount();
    const molar = render(<Harness toothNumber={14} />);
    expect(zoneLetters(molar.container)).toEqual(['B', 'D', 'L', 'M', 'O']);
  });

  it('toggles zones on click and emits them in canonical order', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { container } = render(<Harness toothNumber={14} onChange={onChange} />);
    await user.click(zone(container, 'O')!);
    await user.click(zone(container, 'M')!);
    expect(onChange).toHaveBeenNthCalledWith(1, ['O']);
    expect(onChange).toHaveBeenNthCalledWith(2, ['M', 'O']);
    expect(zone(container, 'M')).toHaveAttribute('aria-pressed', 'true');
    await user.click(zone(container, 'M')!);
    expect(onChange).toHaveBeenLastCalledWith(['O']);
    expect(zone(container, 'M')).toHaveAttribute('aria-pressed', 'false');
  });

  it('toggles a focused zone with the keyboard', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { container } = render(<Harness toothNumber={3} onChange={onChange} />);
    zone(container, 'B')!.focus();
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith(['B']);
  });

  it('presses Whole tooth when nothing is picked, and clears the zones when clicked', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness toothNumber={14} initial={['M', 'O']} onChange={onChange} />);
    const whole = screen.getByRole('button', { name: 'Whole tooth' });
    expect(whole).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('surface-summary')).toHaveTextContent('Selected: Mesial, Occlusal');
    await user.click(whole);
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(whole).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('surface-summary')).toHaveTextContent('Whole tooth');
  });

  it('puts the mesial side toward the midline as on the chart', () => {
    for (const [tooth, side] of [[3, 'right'], [30, 'right'], [14, 'left'], [19, 'left']] as const) {
      const { container, unmount } = render(<Harness toothNumber={tooth} />);
      expect(sideOf(container, 'M')).toBe(side);
      expect(sideOf(container, 'D')).toBe(side === 'right' ? 'left' : 'right');
      expect(sideOf(container, 'B')).toBe('top');
      expect(sideOf(container, 'L')).toBe('bottom');
      unmount();
    }
  });

  it('tints surfaces of other open conditions and skips treated and excluded ones', () => {
    const active = render(<Harness toothNumber={14} conditions={[condition({ surfaces: ['M', 'O'] })]} />);
    const tinted = Array.from(active.container.querySelectorAll('[data-existing]'));
    expect(tinted.map((el) => el.getAttribute('data-existing-surface')).sort()).toEqual(['M', 'O']);
    tinted.forEach((el) => expect(el).toHaveAttribute('data-existing', 'active'));
    active.unmount();

    const monitoring = render(<Harness toothNumber={14} conditions={[condition({ status: 'monitoring', surfaces: [] })]} />);
    expect(monitoring.container.querySelectorAll('[data-existing="monitoring"]')).toHaveLength(5);
    monitoring.unmount();

    const ignored = render(
      <Harness toothNumber={14} exclude="c2" conditions={[condition({ status: 'treated', surfaces: ['M'] }), condition({ id: 'c2', surfaces: ['O'] })]} />,
    );
    expect(ignored.container.querySelectorAll('[data-existing]')).toHaveLength(0);
  });

  it('renders deciduous teeth and keeps the drawing left-to-right in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const { container } = render(<Harness toothNumber={55} />);
    expect(screen.getByTestId('surface-picker')).toHaveAttribute('dir', 'ltr');
    expect(zoneLetters(container)).toEqual(['B', 'D', 'L', 'M', 'O']);
    await i18n.changeLanguage('en');
  });
});
