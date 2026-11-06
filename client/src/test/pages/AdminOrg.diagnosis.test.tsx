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

const NAME = 'Services need a diagnosis';

/** 051 (MVP v1.49 §5, §9 rule 26; spec FR-018): the Owner requires a diagnosis on every new service, beside dictation. */
describe('<AdminOrg> — services need a diagnosis', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    invalidateOrgLogo('org1');
    vi.mocked(organizationsApi.get).mockReset().mockResolvedValue(organization({ services_need_diagnosis: false }));
    vi.mocked(organizationsApi.update).mockReset().mockImplementation(async (_id, input) => organization(input as Partial<organizationsApi.Organization>));
    vi.mocked(organizationsApi.fetchLogo).mockReset().mockRejectedValue(makeApiError(404, 'No logo'));
  });

  it('is off by default, explains itself, and turns on with the other settings', async () => {
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org' });
    const toggle = await screen.findByRole('checkbox', { name: NAME });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/cannot be saved until it is linked to a diagnosis/)).toBeInTheDocument();

    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(organizationsApi.update).toHaveBeenCalledWith('org1', expect.objectContaining({ services_need_diagnosis: true })));
    expect(await screen.findByRole('checkbox', { name: NAME })).toBeChecked();
  });

  it('v1.63.10: the record setting is off by default, explains itself and turns on with the others (MVP §9 rule 31)', async () => {
    vi.mocked(organizationsApi.get).mockResolvedValue(organization({ services_need_record: false }));
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org' });
    const toggle = await screen.findByRole('checkbox', { name: 'Services need the consultation record' });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/choose “No signs or symptoms”/)).toBeInTheDocument();
    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(organizationsApi.update).toHaveBeenCalledWith('org1', expect.objectContaining({ services_need_record: true })));
    expect(await screen.findByRole('checkbox', { name: 'Services need the consultation record' })).toBeChecked();
  });

  it('reads «الخدمات تحتاج إلى تشخيص» in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org' });
    expect(await screen.findByRole('checkbox', { name: 'الخدمات تحتاج إلى تشخيص' })).toBeInTheDocument();
  });
});
