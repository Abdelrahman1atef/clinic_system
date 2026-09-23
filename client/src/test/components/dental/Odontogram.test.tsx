import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../../../i18n';
import Odontogram from '../../../components/dental/Odontogram';
import { PERMANENT_TEETH, DECIDUOUS_TEETH } from '../../../components/dental/teeth';
import type { Tooth } from '../../../api/dental';

const toothFrom = (id: string, number: number, overrides: Partial<Tooth> = {}): Tooth => ({
  id,
  dental_chart_id: 'chart1',
  tooth_number: number,
  status: 'present',
  notes: null,
  dentition: number <= 32 ? 'permanent' : 'deciduous',
  type: 'incisor',
  universal_label: String(number),
  fdi: number,
  valid_surfaces: ['M', 'O', 'D', 'B', 'L'],
  conditions: [],
  procedure_count: 0,
  ...overrides,
});

describe('<Odontogram>', () => {
  it('renders 32 teeth for an adult chart with Universal labels', () => {
    const teeth = PERMANENT_TEETH.map((info) => toothFrom(`t${info.number}`, info.number, { universal_label: info.universal_label }));
    render(<Odontogram teeth={teeth} selectedToothId={null} onSelect={() => {}} labelMode="universal" />);
    expect(screen.getAllByRole('button')).toHaveLength(32);
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('32')).toBeInTheDocument();
  });

  it('renders 20 teeth for a child chart', () => {
    const teeth = DECIDUOUS_TEETH.map((info) => toothFrom(`t${info.number}`, info.number, { universal_label: info.universal_label }));
    render(<Odontogram teeth={teeth} selectedToothId={null} onSelect={() => {}} labelMode="universal" />);
    expect(screen.getAllByRole('button')).toHaveLength(20);
  });

  it('keyboard Enter selects a tooth', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const teeth = [toothFrom('t1', 1)];
    render(<Odontogram teeth={teeth} selectedToothId={null} onSelect={onSelect} labelMode="universal" />);
    const button = screen.getByRole('button');
    button.focus();
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
  });

  it('gives a missing tooth the missing status in its aria label', () => {
    const teeth = [toothFrom('t1', 1, { status: 'missing' })];
    render(<Odontogram teeth={teeth} selectedToothId={null} onSelect={() => {}} labelMode="universal" />);
    expect(screen.getByRole('button')).toHaveAttribute('aria-label', expect.stringContaining('Missing'));
  });

  it('keeps the SVG root dir="ltr" even when the i18n language is ar', async () => {
    await i18n.changeLanguage('ar');
    const teeth = [toothFrom('t1', 1)];
    render(<Odontogram teeth={teeth} selectedToothId={null} onSelect={() => {}} labelMode="universal" />);
    expect(screen.getByTestId('odontogram')).toHaveAttribute('dir', 'ltr');
    await i18n.changeLanguage('en');
  });
});
