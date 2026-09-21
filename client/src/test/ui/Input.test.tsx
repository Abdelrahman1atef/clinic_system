import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Input } from '../../components/ui/Input';
import { switchLanguage, t } from '../setup';

describe('<Input>', () => {
  it('renders label with required marker and links label to control', () => {
    render(<Input label="Phone" name="phone" required />);
    expect(screen.getByLabelText(/Phone/)).toBeInTheDocument();
    expect(screen.getByText('*')).toBeInTheDocument();
  });

  it('shows a field error beneath the control', () => {
    render(<Input label="Phone" name="phone" error="Phone is required" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Phone is required');
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
  });

  it('renders no error when none is given', () => {
    render(<Input label="Phone" name="phone" />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('localises the label passed in Arabic and the required message', async () => {
    await switchLanguage('ar');
    render(<Input label={t('add_patient.phone')} name="phone" required />);
    expect(screen.getByLabelText(/رقم الهاتف/)).toBeInTheDocument();
    const input = screen.getByRole('textbox') as HTMLInputElement;
    input.dispatchEvent(new Event('invalid'));
    expect(input.validationMessage).toBe('يرجى ملء هذا الحقل.');
  });
});
