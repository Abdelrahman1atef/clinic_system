import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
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

const save = () => userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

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
