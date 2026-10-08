import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Select } from '../../components/ui/Select';
import { switchLanguage, t } from '../setup';

const options = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
];

describe('<Select>', () => {
  it('renders label, required marker and options', () => {
    render(<Select label="Gender" name="gender" required options={options} value="male" onChange={() => {}} />);
    expect(screen.getByLabelText(/Gender/)).toBeInTheDocument();
    expect(screen.getByText('*')).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });

  it('renders a disabled placeholder option', () => {
    render(<Select name="g" placeholder="Choose…" options={options} defaultValue="" />);
    const placeholder = screen.getByRole('option', { name: 'Choose…' }) as HTMLOptionElement;
    expect(placeholder.disabled).toBe(true);
  });

  it('shows the error message and marks the control invalid', () => {
    render(<Select name="g" options={options} error="Gender has an invalid value" defaultValue="male" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Gender has an invalid value');
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-invalid', 'true');
  });

  it('calls onChange with the chosen value', async () => {
    const onChange = vi.fn();
    render(<Select name="g" options={options} defaultValue="male" onChange={onChange} />);
    await userEvent.selectOptions(screen.getByRole('combobox'), 'female');
    expect(onChange).toHaveBeenCalled();
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('female');
  });

  it('renders a chevron at the logical end and links hint/error via aria-describedby', () => {
    const { container } = render(<Select name="g" label="Gender" options={options} hint="Pick one" error="Gender has an invalid value" defaultValue="male" />);
    const chevron = container.querySelector('svg');
    expect(chevron).not.toBeNull();
    expect(chevron!.getAttribute('class') ?? '').toMatch(/\bend-3\b/); // logical position: flips in RTL without a rotate
    const described = screen.getByRole('combobox').getAttribute('aria-describedby') ?? '';
    expect(described).toContain('g-hint');
    expect(described).toContain('g-error');
  });

  it('shows options under their groups, in the order the groups first appear (024)', () => {
    render(
      <Select
        name="field"
        aria-label="Field"
        defaultValue="age"
        options={[
          { value: 'any', label: 'Any' },
          { value: 'gender', label: 'Gender', group: 'Patient' },
          { value: 'age', label: 'Age', group: 'Patient' },
          { value: 'visits', label: 'Visits', group: 'Visits' },
        ]}
      />
    );
    const groups = screen.getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('label'))).toEqual(['Patient', 'Visits']);
    expect(groups[0].querySelectorAll('option')).toHaveLength(2);
    expect(screen.getAllByRole('option')).toHaveLength(4);
    expect((screen.getByRole('combobox', { name: 'Field' }) as HTMLSelectElement).value).toBe('age');
  });

  it('uses the Arabic required-field message under ar', async () => {
    await switchLanguage('ar');
    render(<Select name="g" options={options} required defaultValue="" />);
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    select.dispatchEvent(new Event('invalid'));
    expect(select.validationMessage).toBe(t('common.required_field'));
    expect(t('common.required_field')).toBe('يرجى ملء هذا الحقل.');
  });
});
