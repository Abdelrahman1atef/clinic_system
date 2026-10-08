import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConsentCard } from '../../../components/messages/ConsentCard';
import * as consentApi from '../../../api/consent';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';
import { frontDesk, readerOnly } from './fixtures';

vi.mock('../../../api/consent');

const DEFAULTS: consentApi.Consent = {
  whatsapp_opt_in: true, sms_opt_in: true, email_opt_in: true, marketing_opt_in: false, consent_date: null, updated_by: null, recorded: false,
};

const renderCard = (user: typeof frontDesk = frontDesk) => renderPage(<ConsentCard patientId="p1" />, { route: '/patients/p1', path: '/patients/:id', user });

const toggle = (name: string) => screen.getByRole('checkbox', { name });

/** 023 US5 T025 (contracts/ui.md *ConsentCard*, MVP v1.18 §13 rule 13, §14 rules 1–2). */
describe('<ConsentCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(consentApi.get).mockReset().mockResolvedValue(DEFAULTS);
    vi.mocked(consentApi.update).mockReset();
  });

  it('shows the defaults of a patient with nothing recorded: service channels on, marketing off (US5 scenario 1)', async () => {
    renderCard();
    expect(await screen.findByRole('checkbox', { name: 'WhatsApp messages' })).toBeChecked();
    expect(toggle('SMS messages')).toBeChecked();
    expect(toggle('E-mail messages')).toBeChecked();
    expect(toggle('Marketing messages')).not.toBeChecked();
    expect(screen.getByText('Appointment, payment and follow-up messages')).toBeInTheDocument();
    expect(screen.getByText('Offers and campaigns; off unless the patient agrees')).toBeInTheDocument();
    expect(screen.getByTestId('consent-last-change')).toHaveTextContent('Defaults — nothing recorded yet');
    expect(consentApi.get).toHaveBeenCalledWith('p1');
  });

  it('saves a switch on change and shows when and by whom (US5 scenario 3)', async () => {
    const user = userEvent.setup();
    vi.mocked(consentApi.update).mockResolvedValue({
      ...DEFAULTS, sms_opt_in: false, recorded: true, consent_date: '2026-10-08T09:30:00.000Z', updated_by: { id: 'u3', name: 'Rana Reception', name_ar: null },
    });
    renderCard();
    await user.click(await screen.findByRole('checkbox', { name: 'SMS messages' }));
    await waitFor(() => expect(consentApi.update).toHaveBeenCalledWith('p1', { sms_opt_in: false }));
    expect(await screen.findByText('Preferences saved')).toBeInTheDocument();
    expect(toggle('SMS messages')).not.toBeChecked();
    expect(screen.getByTestId('consent-last-change')).toHaveTextContent(`Last changed ${new Date('2026-10-08T09:30:00.000Z').toLocaleDateString('en-GB')} by Rana Reception`);
  });

  it('records marketing apart from the service channels', async () => {
    const user = userEvent.setup();
    vi.mocked(consentApi.update).mockResolvedValue({ ...DEFAULTS, marketing_opt_in: true, recorded: true, consent_date: '2026-10-08T09:30:00.000Z', updated_by: null });
    renderCard();
    await user.click(await screen.findByRole('checkbox', { name: 'Marketing messages' }));
    await waitFor(() => expect(consentApi.update).toHaveBeenCalledWith('p1', { marketing_opt_in: true }));
    expect(toggle('Marketing messages')).toBeChecked();
  });

  it('puts the switch back and says why when the save is refused', async () => {
    const user = userEvent.setup();
    vi.mocked(consentApi.update).mockRejectedValue(makeApiError(403, 'You do not have permission'));
    renderCard();
    await user.click(await screen.findByRole('checkbox', { name: 'WhatsApp messages' }));
    expect(await screen.findByText('You do not have permission')).toBeInTheDocument();
    expect(toggle('WhatsApp messages')).toBeChecked();
  });

  it('is read-only without Patients Update', async () => {
    const user = userEvent.setup();
    renderCard(readerOnly as typeof frontDesk);
    expect(await screen.findByRole('checkbox', { name: 'WhatsApp messages' })).toBeDisabled();
    expect(toggle('Marketing messages')).toBeDisabled();
    expect(screen.getByText('You can view these preferences but not change them')).toBeInTheDocument();
    await user.click(toggle('SMS messages'));
    expect(consentApi.update).not.toHaveBeenCalled();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderCard();
    expect(await screen.findByRole('checkbox', { name: 'رسائل واتساب' })).toBeChecked();
    expect(screen.getByRole('heading', { name: 'تفضيلات التواصل' })).toBeInTheDocument();
    expect(toggle('الرسائل التسويقية')).not.toBeChecked();
    expect(screen.getByTestId('consent-last-change')).toHaveTextContent('الإعدادات الافتراضية — لم يُسجَّل شيء بعد');
  });
});
