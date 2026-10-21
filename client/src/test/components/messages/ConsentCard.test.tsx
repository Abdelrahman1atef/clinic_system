import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConsentCard } from '../../../components/messages/ConsentCard';
import * as consentApi from '../../../api/consent';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';
import { frontDesk, readerOnly } from './fixtures';
import { dateLocale } from '../../../utils/date';

vi.mock('../../../api/consent');

const DEFAULTS: consentApi.Consent = {
  whatsapp_opt_in: true, sms_opt_in: true, email_opt_in: true, marketing_opt_in: false, consent_date: null, updated_by: null,
  marketing_method: null, marketing_changed_at: null, marketing_changed_by: null, recorded: false,
};

const AT = '2026-10-08T09:30:00.000Z';
const RANA = { id: 'u3', name: 'Rana Reception', name_ar: 'رنا الاستقبال' };
const day = (iso: string, locale = 'en-GB') => new Date(iso).toLocaleDateString(locale);

/** A record whose marketing consent was last changed by `method` (`RANA` unless it was the patient's own reply). */
const marketing = (on: boolean, method: consentApi.ConsentMethod): consentApi.Consent => ({
  ...DEFAULTS, recorded: true, consent_date: AT, updated_by: method === 'patient_reply' ? null : RANA,
  marketing_opt_in: on, marketing_method: method, marketing_changed_at: AT, marketing_changed_by: method === 'patient_reply' ? null : RANA,
});

const renderCard = (user: typeof frontDesk = frontDesk) => renderPage(<ConsentCard patientId="p1" />, { route: '/patients/p1', path: '/patients/:id', user });

const toggle = (name: string) => screen.getByRole('checkbox', { name });
const methodGroup = () => screen.queryByRole('radiogroup', { name: 'How the patient agreed' });

/** 023 US5 T025 + 024 US6 T038 / US7 T041 (contracts/ui.md *ConsentCard*, MVP v1.18 §13 rule 13, v1.19 §14 rules 1–2, 19–20). */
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
    // 024: no method control while marketing is off, no marketing line before marketing consent ever changed.
    expect(methodGroup()).toBeNull();
    expect(screen.queryByTestId('consent-marketing-line')).toBeNull();
  });

  it('saves a switch on change and shows when and by whom (US5 scenario 3)', async () => {
    const user = userEvent.setup();
    vi.mocked(consentApi.update).mockResolvedValue({ ...DEFAULTS, sms_opt_in: false, recorded: true, consent_date: AT, updated_by: RANA });
    renderCard();
    await user.click(await screen.findByRole('checkbox', { name: 'SMS messages' }));
    await waitFor(() => expect(consentApi.update).toHaveBeenCalledWith('p1', { sms_opt_in: false }));
    expect(await screen.findByText('Preferences saved')).toBeInTheDocument();
    expect(toggle('SMS messages')).not.toBeChecked();
    expect(screen.getByTestId('consent-last-change')).toHaveTextContent(`Last changed ${day(AT)} by Rana Reception`);
  });

  it('switching marketing on records it in person, then shows the method control and the line (024 US6, 2 clicks with the tab)', async () => {
    const user = userEvent.setup();
    vi.mocked(consentApi.update).mockResolvedValue(marketing(true, 'in_person'));
    renderCard();
    await user.click(await screen.findByRole('checkbox', { name: 'Marketing messages' }));
    await waitFor(() => expect(consentApi.update).toHaveBeenCalledWith('p1', { marketing_opt_in: true, marketing_method: 'in_person' }));
    expect(toggle('Marketing messages')).toBeChecked();
    const group = methodGroup()!;
    expect(within(group).getByRole('radio', { name: 'In person' })).toHaveAttribute('aria-checked', 'true');
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['In person', 'By phone', 'Signed form']);
    expect(await screen.findByTestId('consent-marketing-line')).toHaveTextContent(`Agreed in person on ${day(AT)} — Rana Reception`);
  });

  it('choosing another method re-saves it alone; switching off records the withdrawal with the method shown (US6 scenario 2)', async () => {
    const user = userEvent.setup();
    vi.mocked(consentApi.get).mockResolvedValue(marketing(true, 'in_person'));
    vi.mocked(consentApi.update).mockResolvedValueOnce(marketing(true, 'phone')).mockResolvedValueOnce(marketing(false, 'phone'));
    renderCard();
    await user.click(await screen.findByRole('radio', { name: 'By phone' }));
    await waitFor(() => expect(consentApi.update).toHaveBeenCalledWith('p1', { marketing_method: 'phone' }));
    expect(await screen.findByText(`Agreed by phone on ${day(AT)} — Rana Reception`)).toBeInTheDocument();
    // The method shown is the one already recorded: clicking it again sends nothing.
    await user.click(screen.getByRole('radio', { name: 'By phone' }));
    expect(consentApi.update).toHaveBeenCalledTimes(1);

    await user.click(toggle('Marketing messages'));
    await waitFor(() => expect(consentApi.update).toHaveBeenLastCalledWith('p1', { marketing_opt_in: false, marketing_method: 'phone' }));
    expect(await screen.findByText(`Withdrawn by phone on ${day(AT)} — Rana Reception`)).toBeInTheDocument();
    expect(methodGroup()).toBeNull();
  });

  it('words each method of agreement and withdrawal', async () => {
    for (const [record, text] of [
      [marketing(true, 'signed_form'), `Agreed on a signed form on ${day(AT)} — Rana Reception`],
      [marketing(false, 'in_person'), `Withdrawn in person on ${day(AT)} — Rana Reception`],
      [marketing(false, 'signed_form'), `Withdrawn on a signed form on ${day(AT)} — Rana Reception`],
    ] as const) {
      vi.mocked(consentApi.get).mockResolvedValue(record);
      const { unmount } = renderCard();
      expect(await screen.findByTestId('consent-marketing-line')).toHaveTextContent(text);
      unmount();
    }
  });

  it('says the patient stopped marketing by a WhatsApp reply (024 US7)', async () => {
    vi.mocked(consentApi.get).mockResolvedValue(marketing(false, 'patient_reply'));
    renderCard();
    expect(await screen.findByTestId('consent-marketing-line')).toHaveTextContent(`Stopped by WhatsApp reply on ${day(AT)}`);
    expect(screen.getByTestId('consent-marketing-line')).not.toHaveTextContent('—');
    expect(toggle('Marketing messages')).not.toBeChecked();
    expect(methodGroup()).toBeNull();
  });

  it('a record from before 024 (marketing on, no method) shows no line and no method chosen; switching off records in person', async () => {
    const user = userEvent.setup();
    vi.mocked(consentApi.get).mockResolvedValue({ ...DEFAULTS, recorded: true, consent_date: AT, updated_by: RANA, marketing_opt_in: true });
    vi.mocked(consentApi.update).mockResolvedValue(marketing(false, 'in_person'));
    renderCard();
    const group = await screen.findByRole('radiogroup', { name: 'How the patient agreed' });
    expect(within(group).getAllByRole('radio').every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(screen.queryByTestId('consent-marketing-line')).toBeNull();
    await user.click(toggle('Marketing messages'));
    await waitFor(() => expect(consentApi.update).toHaveBeenCalledWith('p1', { marketing_opt_in: false, marketing_method: 'in_person' }));
  });

  it('puts the switch back and says why when the save is refused', async () => {
    const user = userEvent.setup();
    vi.mocked(consentApi.update).mockRejectedValue(makeApiError(403, 'You do not have permission'));
    renderCard();
    await user.click(await screen.findByRole('checkbox', { name: 'WhatsApp messages' }));
    expect(await screen.findByText('You do not have permission')).toBeInTheDocument();
    expect(toggle('WhatsApp messages')).toBeChecked();
  });

  it('puts the method back when its save is refused', async () => {
    const user = userEvent.setup();
    vi.mocked(consentApi.get).mockResolvedValue(marketing(true, 'in_person'));
    vi.mocked(consentApi.update).mockRejectedValue(makeApiError(422, 'Choose in person, by phone or a signed form'));
    renderCard();
    await user.click(await screen.findByRole('radio', { name: 'Signed form' }));
    expect(await screen.findByText('Choose in person, by phone or a signed form')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'In person' })).toHaveAttribute('aria-checked', 'true');
  });

  it('is read-only without Patients Update (US6 scenario 3)', async () => {
    const user = userEvent.setup();
    vi.mocked(consentApi.get).mockResolvedValue(marketing(true, 'phone'));
    renderCard(readerOnly as typeof frontDesk);
    expect(await screen.findByRole('checkbox', { name: 'WhatsApp messages' })).toBeDisabled();
    expect(toggle('Marketing messages')).toBeDisabled();
    expect(within(methodGroup()!).getByRole('radio', { name: 'By phone' })).toBeDisabled();
    expect(screen.getByTestId('consent-marketing-line')).toHaveTextContent(`Agreed by phone on ${day(AT)} — Rana Reception`);
    expect(screen.getByText('You can view these preferences but not change them')).toBeInTheDocument();
    await user.click(toggle('SMS messages'));
    await user.click(screen.getByRole('radio', { name: 'In person' }));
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

  it('words the method and the marketing line in Arabic (the Arabic name of the user)', async () => {
    await switchLanguage('ar');
    vi.mocked(consentApi.get).mockResolvedValue(marketing(true, 'phone'));
    const { unmount } = renderCard();
    const group = await screen.findByRole('radiogroup', { name: 'طريقة الموافقة' });
    expect(within(group).getByRole('radio', { name: 'عبر الهاتف' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('consent-marketing-line')).toHaveTextContent(`وافق عبر الهاتف في ${day(AT, dateLocale('ar'))} — رنا الاستقبال`);
    unmount();

    vi.mocked(consentApi.get).mockResolvedValue(marketing(false, 'patient_reply'));
    renderCard();
    expect(await screen.findByTestId('consent-marketing-line')).toHaveTextContent(`أوقفها بردّ عبر واتساب في ${day(AT, dateLocale('ar'))}`);
  });
});
