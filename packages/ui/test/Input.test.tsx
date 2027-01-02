import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input } from '../src/Input';
import { switchLanguage } from './setup';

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

  it('links hint and error to the control through aria-describedby', () => {
    render(<Input label="Phone" name="phone" hint="Include the country code" error="Phone is required" />);
    const input = screen.getByRole('textbox');
    const described = input.getAttribute('aria-describedby') ?? '';
    expect(described).toContain('phone-hint');
    expect(described).toContain('phone-error');
    expect(screen.getByText('Include the country code')).toBeInTheDocument();
  });

  it('reveals and hides a password with its toggle (revealable)', async () => {
    render(<Input label="Password" name="password" type="password" revealable defaultValue="Secret123" />);
    const field = screen.getByLabelText('Password') as HTMLInputElement;
    expect(field.type).toBe('password');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(field.type).toBe('text');
    expect(field.value).toBe('Secret123');
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(field.type).toBe('password');
  });

  it('adds no toggle unless asked, and only to a password field', () => {
    render(
      <>
        <Input label="Password" name="password" type="password" />
        <Input label="Name" name="name" revealable />
      </>
    );
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows an Arabic label and the Arabic required message', async () => {
    await switchLanguage('ar');
    render(<Input label="رقم الهاتف" name="phone" required />);
    expect(screen.getByLabelText(/رقم الهاتف/)).toBeInTheDocument();
    const input = screen.getByRole('textbox') as HTMLInputElement;
    input.dispatchEvent(new Event('invalid'));
    expect(input.validationMessage).toBe('يرجى ملء هذا الحقل.');
  });

  it('names the password toggle in Arabic', async () => {
    await switchLanguage('ar');
    render(<Input label="كلمة المرور" name="password" type="password" revealable />);
    expect(screen.getByRole('button', { name: 'إظهار كلمة المرور' })).toBeInTheDocument();
  });

  it('keeps the focus, the caret and the value where they were when the toggle is pressed', async () => {
    render(<Input label="Password" name="password" type="password" revealable defaultValue="Secret123" />);
    const field = screen.getByLabelText('Password') as HTMLInputElement;
    field.focus();
    field.setSelectionRange(3, 3);
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(field.type).toBe('text');
    // The same element, still holding the focus: a toggle that rebuilt the input, or took the focus out of it, fails here.
    expect(screen.getByLabelText('Password')).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('Secret123');
    // The caret stayed where it was, so the next letter lands in the middle. jsdom leaves a selection alone when an input's type changes, so this
    // is the line that catches a lost caret in a browser, and here it catches a cleared or rebuilt field.
    await userEvent.type(field, 'X', { skipClick: true });
    expect(field.value).toBe('SecXret123');
  });

  it('never submits the form it sits in', async () => {
    const submitted = vi.fn();
    render(
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitted();
        }}
      >
        <Input label="Password" name="password" type="password" revealable defaultValue="Secret123" />
      </form>
    );
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    await userEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(submitted).not.toHaveBeenCalled();
  });
});
