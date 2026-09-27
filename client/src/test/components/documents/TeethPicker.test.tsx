import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TeethPicker } from '../../../components/documents/TeethPicker';
import { hydratePreferences } from '../../../preferences/store';

describe('<TeethPicker>', () => {
  it('renders 32 permanent toggles in chart order', () => {
    render(<TeethPicker value={[]} onChange={() => undefined} name="teeth" />);
    const buttons = screen.getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') !== null);
    expect(buttons.length).toBe(32);
  });

  it('toggling calls onChange with a sorted, unique list', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<TeethPicker value={[3]} onChange={onChange} name="teeth" />);
    await user.click(screen.getByRole('button', { name: '1' }));
    expect(onChange).toHaveBeenCalledWith([1, 3]);
  });

  it('the deciduous toggle reveals 51–85', async () => {
    const user = userEvent.setup();
    render(<TeethPicker value={[]} onChange={() => undefined} name="teeth" />);
    expect(screen.queryByRole('button', { name: 'A' })).toBeNull();
    await user.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('button', { name: 'A' })).toBeInTheDocument();
  });

  it('labels follow labelMode (Universal 14 vs FDI 24)', () => {
    const { rerender } = render(<TeethPicker value={[]} onChange={() => undefined} name="teeth" labelMode="universal" />);
    expect(screen.getByRole('button', { name: '14' })).toBeInTheDocument();
    rerender(<TeethPicker value={[]} onChange={() => undefined} name="teeth" labelMode="fdi" />);
    expect(screen.getByRole('button', { name: '24' })).toBeInTheDocument();
  });

  it('aria-pressed reflects the value', () => {
    render(<TeethPicker value={[7]} onChange={() => undefined} name="teeth" />);
    expect(screen.getByRole('button', { name: '7' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '8' })).toHaveAttribute('aria-pressed', 'false');
  });

  it("follows the user's chart notation when no labelMode is given (013 B012-6, 014 FR-046)", () => {
    hydratePreferences({ tooth_label_mode: 'fdi' });
    render(<TeethPicker value={[]} onChange={() => undefined} name="teeth" />);
    expect(screen.getByRole('button', { name: '26' })).toBeInTheDocument();
  });

  it('adds every tooth between two clicks with Shift (014 S012-1)', async () => {
    const Harness = () => {
      const [teeth, setTeeth] = useState<number[]>([]);
      return (
        <>
          <TeethPicker value={teeth} onChange={setTeeth} name="teeth" labelMode="universal" />
          <p data-testid="chosen">{teeth.join(',')}</p>
        </>
      );
    };
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '13' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('button', { name: '15' }));
    await user.keyboard('{/Shift}');
    expect(screen.getByTestId('chosen')).toHaveTextContent('13,14,15');
  });

  it('selects just the tooth when Shift is held without a previous click', async () => {
    const onChange = vi.fn();
    render(<TeethPicker value={[]} onChange={onChange} name="teeth" labelMode="universal" />);
    const user = userEvent.setup();
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('button', { name: '14' }));
    expect(onChange).toHaveBeenCalledWith([14]);
  });
});
