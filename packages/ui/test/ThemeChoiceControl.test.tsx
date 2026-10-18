import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeChoiceControl } from '../src/ThemeChoiceControl';

describe('ThemeChoiceControl (030 FR-010)', () => {
  it('offers Light, Dark and System with the current one checked', () => {
    render(<ThemeChoiceControl value="system" onChange={() => {}} />);
    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true');
  });

  it('reports a pick once', async () => {
    const onChange = vi.fn();
    render(<ThemeChoiceControl value="light" onChange={onChange} />);
    await userEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('dark');
  });

  it('never clears the choice when the checked option is clicked again', async () => {
    const onChange = vi.fn();
    render(<ThemeChoiceControl value="dark" onChange={onChange} />);
    await userEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(onChange).not.toHaveBeenCalledWith(null);
  });

  it('moves with the arrow keys', async () => {
    const onChange = vi.fn();
    render(<ThemeChoiceControl value="light" onChange={onChange} />);
    screen.getByRole('radio', { name: 'Light' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenCalledWith('dark');
  });

  it('shows the visible label on request', () => {
    render(<ThemeChoiceControl value="light" onChange={() => {}} showLabel />);
    expect(screen.getByText('Theme')).toBeInTheDocument();
  });
});
