import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConsentChoices } from '../../../components/patients/ConsentChoices';
import { DEFAULT_CONSENT_CHOICES, registrationConsentInput, type ConsentChoicesValue } from '../../../components/messages/consent';
import { switchLanguage } from '../../setup';

/** Holds the choices as the registration form does and reports every change. */
function Harness({ onChange, readOnly }: { onChange: (next: ConsentChoicesValue) => void; readOnly?: boolean }) {
  const [value, setValue] = useState<ConsentChoicesValue>(DEFAULT_CONSENT_CHOICES);
  return (
    <ConsentChoices
      value={value}
      readOnly={readOnly}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

const toggle = (name: string) => screen.getByRole('checkbox', { name });

/** 024 US6 T038 (contracts/ui.md *ConsentChoices*, MVP v1.19 §14 rules 1–2 and 19, FR-027). */
describe('<ConsentChoices>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('shows the defaults: WhatsApp, SMS and e-mail on, marketing off, no method', () => {
    render(<Harness onChange={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Communication preferences' })).toBeInTheDocument();
    expect(toggle('WhatsApp messages')).toBeChecked();
    expect(toggle('SMS messages')).toBeChecked();
    expect(toggle('E-mail messages')).toBeChecked();
    expect(toggle('Marketing messages')).not.toBeChecked();
    expect(screen.getByText('Offers and campaigns; off unless the patient agrees')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'How the patient agreed' })).toBeNull();
  });

  it('ticking marketing offers the method with In person pre-selected (1 click); another method can be chosen', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await userEvent.click(toggle('Marketing messages'));
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_CONSENT_CHOICES, marketing_opt_in: true, marketing_method: 'in_person' });
    const group = screen.getByRole('radiogroup', { name: 'How the patient agreed' });
    expect(within(group).getByRole('radio', { name: 'In person' })).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(within(group).getByRole('radio', { name: 'Signed form' }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ marketing_opt_in: true, marketing_method: 'signed_form' }));

    await userEvent.click(toggle('SMS messages'));
    expect(onChange).toHaveBeenLastCalledWith({ whatsapp_opt_in: true, sms_opt_in: false, email_opt_in: true, marketing_opt_in: true, marketing_method: 'signed_form' });
  });

  it('is read-only without Patients Update', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} readOnly />);
    expect(toggle('Marketing messages')).toBeDisabled();
    expect(toggle('WhatsApp messages')).toBeDisabled();
    expect(screen.getByText('You can view these preferences but not change them')).toBeInTheDocument();
    await userEvent.click(toggle('Marketing messages'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    render(<Harness onChange={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'تفضيلات التواصل' })).toBeInTheDocument();
    await userEvent.click(toggle('الرسائل التسويقية'));
    const group = screen.getByRole('radiogroup', { name: 'طريقة الموافقة' });
    expect(within(group).getByRole('radio', { name: 'حضوريًا' })).toHaveAttribute('aria-checked', 'true');
    expect(within(group).getByRole('radio', { name: 'نموذج موقّع' })).toBeInTheDocument();
  });

  describe('registrationConsentInput', () => {
    it('sends nothing for the defaults (whatever method is pre-set)', () => {
      expect(registrationConsentInput(DEFAULT_CONSENT_CHOICES)).toBeNull();
      expect(registrationConsentInput({ ...DEFAULT_CONSENT_CHOICES, marketing_method: 'phone' })).toBeNull();
      expect(registrationConsentInput(null)).toBeNull();
    });

    it('sends the choices that differ, and the method with marketing on', () => {
      expect(registrationConsentInput({ ...DEFAULT_CONSENT_CHOICES, marketing_opt_in: true })).toEqual({ marketing_opt_in: true, marketing_method: 'in_person' });
      expect(registrationConsentInput({ ...DEFAULT_CONSENT_CHOICES, marketing_opt_in: true, marketing_method: 'phone', email_opt_in: false })).toEqual({
        email_opt_in: false, marketing_opt_in: true, marketing_method: 'phone',
      });
      expect(registrationConsentInput({ ...DEFAULT_CONSENT_CHOICES, whatsapp_opt_in: false, marketing_method: 'signed_form' })).toEqual({ whatsapp_opt_in: false });
    });
  });
});
