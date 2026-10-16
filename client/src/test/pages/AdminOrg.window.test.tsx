import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminOrg from '../../pages/AdminOrg';
import * as organizationsApi from '../../api/organizations';
import { invalidateOrgLogo } from '../../layout/logoStore';
import { renderPage } from '../render';
import { makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/organizations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/organizations')>();
  return { ...actual, get: vi.fn(), update: vi.fn(), uploadLogo: vi.fn(), fetchLogo: vi.fn() };
});

const organization = (over: Partial<organizationsApi.Organization> = {}): organizationsApi.Organization => ({
  id: 'org1', name: 'Smile Clinic', name_ar: null, email: null, phone: null, currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'en',
  status: 'active', patient_number_prefix: 'P-', logo: null, logo_url: null, follow_up_window_days: 14, ...over,
});

const windowField = () => screen.getByLabelText(/Follow-up window \(days\)/) as HTMLInputElement;
const save = () => userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

/** 021 US20 (FR-122; MVP v1.16 §5, §9 rule 23): the Owner sets the follow-up window on the organisation settings page. */
describe('<AdminOrg> — follow-up window', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    invalidateOrgLogo('org1');
    vi.mocked(organizationsApi.get).mockReset().mockResolvedValue(organization());
    vi.mocked(organizationsApi.update).mockReset().mockImplementation(async (_id, input) => organization(input as Partial<organizationsApi.Organization>));
    vi.mocked(organizationsApi.fetchLogo).mockReset().mockRejectedValue(makeApiError(404, 'No logo'));
  });

  it('shows the window with what it decides, and saves a new one', async () => {
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org' });
    await waitFor(() => expect(windowField()).toHaveValue(14));
    expect(windowField()).toHaveAccessibleDescription(/follow-up when the patient saw the same doctor for a new consultation within this many days/);

    fireEvent.change(windowField(), { target: { value: '30' } });
    await save();
    await waitFor(() => expect(organizationsApi.update).toHaveBeenCalledWith('org1', expect.objectContaining({ follow_up_window_days: 30 })));
    expect(await screen.findByText('Settings saved successfully')).toBeInTheDocument();
    expect(windowField()).toHaveValue(30);
  });

  it('refuses a window outside 1–365 days before sending it', async () => {
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org' });
    await waitFor(() => expect(windowField()).toHaveValue(14));
    for (const value of ['0', '366', '2.5', '']) {
      fireEvent.change(windowField(), { target: { value } });
      await save();
      expect(await screen.findByText('Enter a whole number of days from 1 to 365')).toBeInTheDocument();
    }
    expect(organizationsApi.update).not.toHaveBeenCalled();
  });

  it("shows the server's refusal on the field", async () => {
    vi.mocked(organizationsApi.update).mockRejectedValue(
      makeApiError(400, 'Validation failed', { follow_up_window_days: 'Follow-up window (days) must be between 1 and 365' })
    );
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org' });
    await waitFor(() => expect(windowField()).toHaveValue(14));
    await save();
    expect(await screen.findByText('Follow-up window (days) must be between 1 and 365')).toBeInTheDocument();
  });
});

/** 028 (MVP v1.23 §6 rule 22): the Owner requires two-step sign-in for everyone. */
describe('<AdminOrg> — require two-step sign-in', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    invalidateOrgLogo('org1');
    vi.mocked(organizationsApi.get).mockReset().mockResolvedValue(organization({ mfa_required_for_all: false }));
    vi.mocked(organizationsApi.update).mockReset().mockImplementation(async (_id, input) => organization(input as Partial<organizationsApi.Organization>));
    vi.mocked(organizationsApi.fetchLogo).mockReset().mockRejectedValue(makeApiError(404, 'No logo'));
  });

  it('turns the requirement on and sends it with the other settings', async () => {
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org' });
    const toggle = await screen.findByRole('checkbox', { name: 'Require two-step sign-in for everyone' });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await save();
    await waitFor(() => expect(organizationsApi.update).toHaveBeenCalledWith('org1', expect.objectContaining({ mfa_required_for_all: true })));
    expect(await screen.findByRole('checkbox', { name: 'Require two-step sign-in for everyone' })).toBeChecked();
  });
});
