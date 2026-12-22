import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import * as organizationsApi from '../../api/organizations';
import OrgLogo from '../../layout/OrgLogo';
import AdminOrg from '../../pages/AdminOrg';
import { adminUser, makeApiError } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/organizations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/organizations')>()),
  get: vi.fn(),
  update: vi.fn(),
  fetchLogo: vi.fn(),
}));

const organization = (): organizationsApi.Organization => ({
  id: adminUser.organization_id,
  name: 'El Nour Dental Clinic',
  name_ar: 'عيادة النور للأسنان',
  currency: 'EGP',
  timezone: 'Africa/Cairo',
  locale: 'ar',
  status: 'active',
  address: null,
  phone: null,
  payment_instructions: null,
});

const mount = (org: organizationsApi.Organization) => {
  const owner = { ...adminUser, roles: ['owner'], organization: { id: org.id, name: org.name, name_ar: org.name_ar ?? null } };
  return renderPage(<><OrgLogo /><AdminOrg /></>, { route: '/admin/org', path: '/admin/org', user: owner });
};

/** Save the screen with `field` set to `value` and report what the API was asked to store. */
const save = async (field: string, value: string) => {
  let stored = organization();
  vi.mocked(organizationsApi.get).mockImplementation(async () => ({ ...stored }));
  vi.mocked(organizationsApi.update).mockImplementation(async (_id, update) => {
    stored = { ...stored, ...update } as organizationsApi.Organization;
    return { ...stored };
  });
  vi.mocked(organizationsApi.fetchLogo).mockRejectedValue(makeApiError(404, 'No logo'));

  mount(stored);
  const input = await screen.findByRole('textbox', { name: field });
  fireEvent.change(input, { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await act(async () => {});
  return { input, stored };
};

afterEach(() => act(() => switchLanguage('en')));

/**
 * The clinic's own details on the invoice's foot. Each field is its own test because the screen's save once dropped a field it showed: the key has to be on the
 * same save path as the Arabic name, and what was typed has to be what is sent.
 */
describe('<AdminOrg> the clinic details on the invoice foot', () => {
  it('saves the address that was typed', async () => {
    const address = '٢٧ شارع الجمهورية، المنصورة، الدقهلية';
    const { stored } = await save('Clinic address', address);
    expect(organizationsApi.update).toHaveBeenCalledExactlyOnceWith(stored.id, expect.objectContaining({ address }));
    expect(stored.address).toBe(address);
  });

  it('saves the phone that was typed', async () => {
    const phone = '0100 123 4567';
    const { stored } = await save('Phone', phone);
    expect(organizationsApi.update).toHaveBeenCalledExactlyOnceWith(stored.id, expect.objectContaining({ phone }));
    expect(stored.phone).toBe(phone);
  });

  it('saves the payment line that was typed', async () => {
    const payment = 'فودافون كاش 01001234567';
    const { stored } = await save('Payment line', payment);
    expect(organizationsApi.update).toHaveBeenCalledExactlyOnceWith(stored.id, expect.objectContaining({ payment_instructions: payment }));
    expect(stored.payment_instructions).toBe(payment);
  });

  it('clears a field by saving it empty: a blank is sent as null, not left out', async () => {
    let stored: organizationsApi.Organization = { ...organization(), address: '٢٧ شارع الجمهورية' };
    vi.mocked(organizationsApi.get).mockImplementation(async () => ({ ...stored }));
    vi.mocked(organizationsApi.update).mockImplementation(async (_id, update) => {
      stored = { ...stored, ...update } as organizationsApi.Organization;
      return { ...stored };
    });
    vi.mocked(organizationsApi.fetchLogo).mockRejectedValue(makeApiError(404, 'No logo'));

    mount(stored);
    const input = await screen.findByRole('textbox', { name: 'Clinic address' });
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await act(async () => {});

    expect(organizationsApi.update).toHaveBeenCalledExactlyOnceWith(stored.id, expect.objectContaining({ address: null }));
    expect(stored.address).toBeNull();
  });
});
