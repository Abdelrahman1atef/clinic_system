import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toggle } from '../../components/ui/Toggle';

describe('<Toggle>', () => {
  it('renders a labelled checkbox reflecting checked', () => {
    render(<Toggle checked label="Provider" onChange={() => {}} />);
    expect(screen.getByRole('checkbox', { name: 'Provider' })).toBeChecked();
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
