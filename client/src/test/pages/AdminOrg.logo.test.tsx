import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import AdminOrg from '../../pages/AdminOrg';
import * as organizationsApi from '../../api/organizations';
import { invalidateOrgLogo } from '../../layout/logoStore';
import { renderPage } from '../render';
import { adminUser, makeApiError } from '../mocks/api';

vi.mock('../../api/organizations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/organizations')>();
  return { ...actual, get: vi.fn(), update: vi.fn(), uploadLogo: vi.fn(), fetchLogo: vi.fn() };
});

const organization = (over: Partial<organizationsApi.Organization> = {}): organizationsApi.Organization => ({
  id: 'org1', name: 'Smile Clinic', name_ar: null, email: null, phone: null, currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'en',
  status: 'active', patient_number_prefix: 'P-', logo: null, logo_url: null, ...over,
});

const pick = (file: File) => fireEvent.change(screen.getByTestId('organization_logo-input'), { target: { files: [file] } });

const png = (bytes = 10) => new File([new Uint8Array(bytes)], 'logo.png', { type: 'image/png' });

/** 021 US17 (FR-112, MVP v1.16 §5): the Owner uploads the logo on the organisation settings page. */
describe('<AdminOrg> — logo', () => {
  beforeEach(() => {
    invalidateOrgLogo('org1');
    vi.mocked(organizationsApi.get).mockReset().mockResolvedValue(organization());
    vi.mocked(organizationsApi.uploadLogo).mockReset().mockResolvedValue(organization({ logo: 'images/org1/logo/x.png', logo_url: '/organizations/org1/logo' }));
    vi.mocked(organizationsApi.fetchLogo).mockReset().mockRejectedValue(makeApiError(404, 'No logo'));
    URL.createObjectURL = vi.fn(() => 'blob:logo');
    URL.revokeObjectURL = vi.fn();
  });

  it('says the name is shown while there is no logo, and uploads a PNG — the logo is then fetched again for the bar', async () => {
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org' });
    expect(await screen.findByText(/No logo yet/)).toBeInTheDocument();
    expect(screen.getByText(/JPEG or PNG, at most 2 MB/)).toBeInTheDocument();
    vi.mocked(organizationsApi.fetchLogo).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));

    const file = png();
    pick(file);
    expect(await screen.findByText('Logo saved')).toBeInTheDocument();
    expect(organizationsApi.uploadLogo).toHaveBeenCalledWith('org1', file);
    expect(await screen.findByRole('img', { name: 'Logo' })).toHaveAttribute('src', 'blob:logo');
    expect(screen.getByRole('button', { name: /Replace logo/ })).toBeInTheDocument();
  });

  it('refuses a file over 2 MB or of another type before sending it', async () => {
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org' });
    await screen.findByRole('button', { name: /Upload logo/ });
    pick(png(organizationsApi.LOGO_MAX_BYTES + 1));
    expect(await screen.findByText('The logo is larger than 2 MB')).toBeInTheDocument();
    pick(new File(['GIF89a'], 'logo.gif', { type: 'image/gif' }));
    expect(await screen.findByText('The logo must be a JPEG or PNG image')).toBeInTheDocument();
    expect(organizationsApi.uploadLogo).not.toHaveBeenCalled();
  });

  it("shows the server's refusal", async () => {
    vi.mocked(organizationsApi.uploadLogo).mockRejectedValue(makeApiError(422, 'The image must be a JPEG or PNG file', { file: 'The image must be a JPEG or PNG file' }));
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org' });
    await screen.findByRole('button', { name: /Upload logo/ });
    pick(png());
    expect(await screen.findByText('The image must be a JPEG or PNG file')).toBeInTheDocument();
  });

  it('lets a reader without Organization Write see the logo but not upload one', async () => {
    renderPage(<AdminOrg />, { route: '/admin/org', path: '/admin/org', user: { ...adminUser, roles: ['admin'], permissions: adminUser.permissions.filter((p) => p !== 'organization:write') } });
    await screen.findByText(/No logo yet/);
    await waitFor(() => expect(organizationsApi.fetchLogo).toHaveBeenCalledWith('org1'));
    expect(screen.queryByRole('button', { name: /Upload logo/ })).toBeNull();
  });
});
