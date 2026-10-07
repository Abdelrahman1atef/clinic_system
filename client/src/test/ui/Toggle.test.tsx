import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toggle } from '../../components/ui/Toggle';

describe('<Toggle>', () => {
  it('renders a labelled checkbox reflecting checked', () => {
    render(<Toggle checked label="Provider" onChange={() => {}} />);
    expect(screen.getByRole('checkbox', { name: 'Provider' })).toBeChecked();
  });

  // The checkbox sits inside its <label>; some browsers then name it by its value ("on"). The visible text names it explicitly.
  it('names the checkbox by its visible label through aria-labelledby', () => {
    render(<Toggle checked label="Exempt citizens from VAT" onChange={() => {}} />);
    const box = screen.getByRole('checkbox', { name: 'Exempt citizens from VAT' });
    const labelId = box.getAttribute('aria-labelledby');
    expect(labelId).toBeTruthy();
    expect(document.getElementById(labelId as string)).toHaveTextContent('Exempt citizens from VAT');
  });

  it('keeps an explicit aria-label when there is no visible label', () => {
    render(<Toggle checked aria-label="Hidden name" onChange={() => {}} />);
    const box = screen.getByRole('checkbox', { name: 'Hidden name' });
    expect(box).not.toHaveAttribute('aria-labelledby');
  });

  it('toggles on click and on Space', async () => {
    const onChange = vi.fn();
    render(<Toggle checked={false} label="Provider" onChange={onChange} />);
    const box = screen.getByRole('checkbox');
    fireEvent.click(box);
    expect(onChange).toHaveBeenLastCalledWith(true);
    box.focus();
    await userEvent.keyboard(' ');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('does not toggle when disabled', () => {
    const onChange = vi.fn();
    render(<Toggle checked={false} disabled onChange={onChange} />);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onChange).not.toHaveBeenCalled();
  });
});
