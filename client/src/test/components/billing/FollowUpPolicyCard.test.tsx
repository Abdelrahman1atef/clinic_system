import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FollowUpPolicyCard from '../../../components/billing/FollowUpPolicyCard';
import * as organizationsApi from '../../../api/organizations';
import * as settingsApi from '../../../api/billing-settings';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser } from '../../mocks/api';

vi.mock('../../../api/organizations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/organizations')>();
  return { ...actual, get: vi.fn(), update: vi.fn() };
});
vi.mock('../../../api/billing-settings');

const organization = (over: Partial<organizationsApi.Organization> = {}): organizationsApi.Organization => ({
  id: 'org1', name: 'Smile Clinic', name_ar: null, email: null, phone: null, currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'en',
  status: 'active', patient_number_prefix: 'P-', logo: null, logo_url: null, follow_up_window_days: 14, free_follow_ups: 1, ...over,
});

/** Only the fields this card reads; the cast is to the full settings shape the page passes it. */
const settings = { currency: 'SAR', default_follow_up_fee: '0.00', follow_up_fees: [] } as unknown as settingsApi.BillingSettings;
const user = { ...adminUser, organization_id: 'org1', organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' } };

const renderCard = (onFeeSaved = vi.fn(), over: Partial<settingsApi.BillingSettings> = {}) =>
  renderPage(<FollowUpPolicyCard settings={{ ...settings, ...over }} onFeeSaved={onFeeSaved} />, { route: '/x', path: '/x', user: user as typeof adminUser });
const windowField = () => screen.getByLabelText(/Follow-up window \(days\)/) as HTMLInputElement;
const countField = () => screen.getByLabelText(/Follow-ups in the window/) as HTMLInputElement;
const save = () => userEvent.click(screen.getByRole('button', { name: 'Save follow-up policy' }));

/**
 * 054 (MVP v1.54 FR-006, owner decision D2): the owner's follow-up policy in one card — window (1–365 days), follow-ups it holds
 * (1–20 or no limit) and the follow-up fee — one *Save*.
 */
describe('<FollowUpPolicyCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(organizationsApi.get).mockReset().mockResolvedValue(organization());
    vi.mocked(organizationsApi.update).mockReset().mockImplementation(async (_id, input) => organization(input as Partial<organizationsApi.Organization>));
    vi.mocked(settingsApi.update).mockReset().mockResolvedValue({ default_follow_up_fee: '50.000' } as never);
  });

  it('shows the clinic policy and saves a new window and count with one Save', async () => {
    renderCard();
    await waitFor(() => expect(windowField()).toHaveValue(14));
    expect(screen.getByText(/Applies to consultations from now on/)).toBeInTheDocument();
    expect(countField()).toHaveValue(1);
    fireEvent.change(windowField(), { target: { value: '30' } });
    fireEvent.change(countField(), { target: { value: '2' } });
    // Owner decision 2026-12-29: a count of two asks for two prices, and the save carries them with the policy.
    fireEvent.change(screen.getByLabelText('Follow-up 1 price'), { target: { value: '40' } });
    fireEvent.change(screen.getByLabelText('Follow-up 2 price'), { target: { value: '50' } });
    await save();
    await waitFor(() => expect(organizationsApi.update).toHaveBeenCalledWith('org1', expect.objectContaining({ follow_up_window_days: 30, free_follow_ups: 2 })));
    await waitFor(() =>
      expect(settingsApi.update).toHaveBeenCalledWith({
        default_follow_up_fee: '40',
        follow_up_fees: [{ sequence: 1, amount: 40 }, { sequence: 2, amount: 50 }],
      }),
    );
  });

  it('sends no limit as null and a changed fee through the billing settings', async () => {
    const onFeeSaved = vi.fn();
    renderCard(onFeeSaved);
    await waitFor(() => expect(windowField()).toHaveValue(14));
    await userEvent.click(screen.getByRole('checkbox', { name: 'No limit' }));
    fireEvent.change(screen.getByLabelText(/^Follow-up fee/), { target: { value: '50' } });
    await save();
    await waitFor(() => expect(organizationsApi.update).toHaveBeenCalledWith('org1', expect.objectContaining({ free_follow_ups: null })));
    // Owner decision 2026-12-29: a clinic with no limit keeps the single fee and holds no ladder, so the ladder is cleared.
    await waitFor(() => expect(settingsApi.update).toHaveBeenCalledWith({ default_follow_up_fee: '50', follow_up_fees: [] }));
    expect(onFeeSaved).toHaveBeenCalledWith('50.000');
  });

  it('refuses a window outside 1–365 and a count outside 1–20 before sending', async () => {
    renderCard();
    await waitFor(() => expect(windowField()).toHaveValue(14));
    for (const value of ['0', '366', '2.5', '']) {
      fireEvent.change(windowField(), { target: { value } });
      await save();
      expect(await screen.findByText('Enter a whole number of days from 1 to 365')).toBeInTheDocument();
    }
    fireEvent.change(windowField(), { target: { value: '14' } });
    for (const value of ['0', '21']) {
      fireEvent.change(countField(), { target: { value } });
      await save();
      expect(await screen.findByText('Enter a whole number from 1 to 20, or leave it empty for no limit')).toBeInTheDocument();
    }
    expect(organizationsApi.update).not.toHaveBeenCalled();
  });

  /**
   * Owner decision 2026-12-29: the count decides how many prices the card asks for, and one control beside the first copies it to
   * the rest. The fields are not a mode - they stay editable after the copy, which is what the owner asked for.
   */
  it('asks for one price per follow-up as the count is typed, and copies the first to all', async () => {
    renderCard();
    await waitFor(() => expect(countField()).toHaveValue(1));
    expect(screen.getByLabelText('Follow-up 1 price')).toBeInTheDocument();
    expect(screen.queryByLabelText('Follow-up 2 price')).not.toBeInTheDocument();

    fireEvent.change(countField(), { target: { value: '3' } });
    const first = screen.getByLabelText('Follow-up 1 price') as HTMLInputElement;
    expect(screen.getByLabelText('Follow-up 2 price')).toBeInTheDocument();
    expect(screen.getByLabelText('Follow-up 3 price')).toBeInTheDocument();
    fireEvent.change(first, { target: { value: '40' } });
    await userEvent.click(screen.getByRole('button', { name: 'Same price for all' }));
    expect((screen.getByLabelText('Follow-up 2 price') as HTMLInputElement).value).toBe('40');
    expect((screen.getByLabelText('Follow-up 3 price') as HTMLInputElement).value).toBe('40');

    // Editable afterwards: the copy is a shortcut, not a mode.
    fireEvent.change(screen.getByLabelText('Follow-up 3 price'), { target: { value: '60' } });
    await save();
    await waitFor(() =>
      expect(settingsApi.update).toHaveBeenCalledWith({
        default_follow_up_fee: '40',
        follow_up_fees: [{ sequence: 1, amount: 40 }, { sequence: 2, amount: 40 }, { sequence: 3, amount: 60 }],
      }),
    );
  });

  it('refuses an empty price and says what to do instead of writing 0', async () => {
    renderCard();
    await waitFor(() => expect(countField()).toHaveValue(1));
    fireEvent.change(countField(), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Follow-up 1 price'), { target: { value: '30' } });
    await save();
    expect(await screen.findByText('Type the price of follow-up 2, or 0 if it is free.')).toBeInTheDocument();
    expect(settingsApi.update).not.toHaveBeenCalled();
  });

  it('shows the prices the clinic already has for its follow-ups', async () => {
    vi.mocked(organizationsApi.get).mockResolvedValue(organization({ free_follow_ups: 2 }));
    renderCard(vi.fn(), { follow_up_fees: [{ sequence: 1, amount: '30.000' }, { sequence: 2, amount: '60.000' }] });
    await waitFor(() => expect(countField()).toHaveValue(2));
    expect(screen.getByLabelText('Follow-up 1 price')).toHaveValue(30);
    expect(screen.getByLabelText('Follow-up 2 price')).toHaveValue(60);
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderCard();
    expect(await screen.findByRole('button', { name: 'حفظ سياسة المتابعة' })).toBeInTheDocument();
  });
});
