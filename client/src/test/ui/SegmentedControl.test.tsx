import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SegmentedControl } from '../../components/ui';
import { switchLanguage } from '../setup';

const OPTIONS = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'other', label: 'Other' },
];

const Harness = ({ initial = null as string | null, allowDeselect = false, onChange = vi.fn() as (v: string | null) => void, error = undefined as string | undefined }) => {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <SegmentedControl
      name="gender"
      label="Gender"
      options={OPTIONS}
      value={value}
      error={error}
      allowDeselect={allowDeselect}
      onChange={(v) => {
        setValue(v);
        onChange(v);
      }}
    />
  );
};

/** 014 research R1 / FR-001. */
describe('<SegmentedControl>', () => {
  it('is a labelled radio group with nothing selected by default and one tab stop', () => {
    render(<Harness />);
    const group = screen.getByRole('radiogroup', { name: 'Gender' });
    expect(group).toBeInTheDocument();
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false']);
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  });

  it('selects with one click', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await userEvent.click(screen.getByRole('radio', { name: 'Female' }));
    expect(onChange).toHaveBeenCalledWith('female');
    expect(screen.getByRole('radio', { name: 'Female' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Female' }).tabIndex).toBe(0);
  });

  it('clears when the selected option is clicked again and deselect is allowed', async () => {
    const onChange = vi.fn();
    render(<Harness initial="male" allowDeselect onChange={onChange} />);
    await userEvent.click(screen.getByRole('radio', { name: 'Male' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('moves and selects with the arrow keys, Home and End', async () => {
    const user = userEvent.setup();
    render(<Harness initial="male" />);
    screen.getByRole('radio', { name: 'Male' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Female' })).toHaveFocus();
    expect(screen.getByRole('radio', { name: 'Female' })).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{End}');
    expect(screen.getByRole('radio', { name: 'Other' })).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Male' })).toHaveAttribute('aria-checked', 'true');
  });

  it('mirrors the arrow keys in Arabic', async () => {
    await switchLanguage('ar');
    const user = userEvent.setup();
    render(<Harness initial="female" />);
    screen.getByRole('radio', { name: 'Female' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Male' })).toHaveAttribute('aria-checked', 'true');
  });

  it('shows the error and marks the group invalid', () => {
    render(<Harness error="Pick one" />);
    expect(screen.getByRole('radiogroup')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Pick one')).toBeInTheDocument();
  });

  it('ignores clicks when disabled', async () => {
    const onChange = vi.fn();
    render(<SegmentedControl name="x" aria-label="X" options={OPTIONS} value="male" onChange={onChange} disabled />);
    await userEvent.click(screen.getByRole('radio', { name: 'Female' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
