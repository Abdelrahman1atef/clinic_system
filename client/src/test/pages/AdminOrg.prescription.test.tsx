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

const licenceField = () => screen.getByLabelText('Clinic licence number') as HTMLInputElement;

/** 053 (MVP v1.51 §5, §28 RX15): the clinic's licence on the prescription letterhead, and the prescription paper. */
describe('<AdminOrg> — prescription letterhead', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    invalidateOrgLogo('org1');
    vi.mocked(organizationsApi.get).mockReset().mockResolvedValue(organization());
    vi.mocked(organizationsApi.update).mockReset().mockImplementation(async (_id, input) => organization(input as Partial<organizationsApi.Organization>));
    vi.mocked(organizationsApi.fetchLogo).mockReset().mockRejectedValue(makeApiError(404, 'No logo'));
  });

  it('starts on A5 without a licence, and saves the licence and A4', async () => {
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org' });
    await waitFor(() => expect(licenceField()).toHaveValue(''));
    expect(screen.getByRole('radio', { name: 'A5' })).toHaveAttribute('aria-checked', 'true');

    fireEvent.change(licenceField(), { target: { value: ' MOH-9 ' } });
    await userEvent.click(screen.getByRole('radio', { name: 'A4' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(organizationsApi.update).toHaveBeenCalledWith('org1', expect.objectContaining({ license_number: 'MOH-9', prescription_paper_size: 'a4' })),
    );
  });

  it('sends an emptied licence as none', async () => {
    vi.mocked(organizationsApi.get).mockResolvedValue(organization({ license_number: 'MOH-9', prescription_paper_size: 'a4' }));
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org' });
    await waitFor(() => expect(licenceField()).toHaveValue('MOH-9'));
    expect(screen.getByRole('radio', { name: 'A4' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.change(licenceField(), { target: { value: '' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(organizationsApi.update).toHaveBeenCalledWith('org1', expect.objectContaining({ license_number: null })));
  });
});
