import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Checkbox } from '../src';

/**
 * todo-later F-021 (final walk OPS-28): a console specialty checkbox was not linked to its label, so a screen reader announced an unnamed box and a click on the words did
 * nothing. The kit Checkbox wraps its input in the label, so every use (the console's specialty and region pickers, the clinic app's) is named by its words and toggled by a
 * click on them - pinned here for the label, a label made of several parts, and the hint.
 */
describe('<Checkbox>', () => {
  it('is named by its label, and a click on the words toggles it', async () => {
    const onChange = vi.fn();
    render(<Checkbox name="specialty_dental" label="Dental" checked={false} onChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: 'Dental' });
    await userEvent.click(screen.getByText('Dental'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(box).toBeInTheDocument();
  });

  it('is named by a label made of several parts (a name and its status), as the console lists specialties', () => {
    render(<Checkbox name="specialty_derm" label={<span>Dermatology <span>Beta</span></span>} checked onChange={() => undefined} />);
    expect(screen.getByRole('checkbox', { name: /Dermatology\s+Beta/ })).toBeChecked();
  });

  it('shows its hint under the label (the hint is part of what the label names)', () => {
    render(<Checkbox name="x" label="Dental" hint="Teeth and gums" checked={false} onChange={() => undefined} />);
    expect(screen.getByRole('checkbox', { name: /Dental/ })).toBeInTheDocument();
    expect(screen.getByText('Teeth and gums')).toBeInTheDocument();
  });

  it('cannot be toggled while disabled', async () => {
    const onChange = vi.fn();
    render(<Checkbox name="x" label="Dental" disabled checked={false} onChange={onChange} />);
    await userEvent.click(screen.getByText('Dental'));
    expect(onChange).not.toHaveBeenCalled();
  });
});
