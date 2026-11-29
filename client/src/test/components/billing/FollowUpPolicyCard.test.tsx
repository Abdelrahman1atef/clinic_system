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

const settings = { currency: 'SAR', default_follow_up_fee: '0.00' } as settingsApi.BillingSettings;
const user = { ...adminUser, organization_id: 'org1', organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' } };

const renderCard = (onFeeSaved = vi.fn()) => renderPage(<FollowUpPolicyCard settings={settings} onFeeSaved={onFeeSaved} />, { route: '/x', path: '/x', user: user as typeof adminUser });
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
    await save();
    await waitFor(() => expect(organizationsApi.update).toHaveBeenCalledWith('org1', expect.objectContaining({ follow_up_window_days: 30, free_follow_ups: 2 })));
    expect(settingsApi.update).not.toHaveBeenCalled();
  });

  it('sends no limit as null and a changed fee through the billing settings', async () => {
    const onFeeSaved = vi.fn();
    renderCard(onFeeSaved);
    await waitFor(() => expect(windowField()).toHaveValue(14));
    await userEvent.click(screen.getByRole('checkbox', { name: 'No limit' }));
    fireEvent.change(screen.getByLabelText(/^Follow-up fee/), { target: { value: '50' } });
    await save();
    await waitFor(() => expect(organizationsApi.update).toHaveBeenCalledWith('org1', expect.objectContaining({ free_follow_ups: null })));
    await waitFor(() => expect(settingsApi.update).toHaveBeenCalledWith({ default_follow_up_fee: '50' }));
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

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderCard();
    expect(await screen.findByRole('button', { name: 'حفظ سياسة المتابعة' })).toBeInTheDocument();
  });
});
