import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import * as organizationsApi from '../../api/organizations';
import OrgLogo from '../../layout/OrgLogo';
import AdminOrg, { changedFields } from '../../pages/AdminOrg';
import { adminUser, makeApiError } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/organizations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/organizations')>()),
  get: vi.fn(),
  update: vi.fn(),
  fetchLogo: vi.fn(),
}));

const organization = (overrides: Partial<organizationsApi.Organization> = {}): organizationsApi.Organization => ({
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
  ...overrides,
});

const mount = (org: organizationsApi.Organization) => {
  const owner = { ...adminUser, roles: ['owner'], organization: { id: org.id, name: org.name, name_ar: org.name_ar ?? null } };
  return renderPage(<><OrgLogo /><AdminOrg /></>, { route: '/admin/org', path: '/admin/org', user: owner });
};

const serve = (org: organizationsApi.Organization) => {
  vi.mocked(organizationsApi.get).mockResolvedValue({ ...org });
  vi.mocked(organizationsApi.update).mockImplementation(async (_id, patch) => ({ ...org, ...patch }) as organizationsApi.Organization);
  vi.mocked(organizationsApi.fetchLogo).mockRejectedValue(makeApiError(404, 'No logo'));
};

afterEach(() => act(() => switchLanguage('en')));

/**
 * A save sends only what the owner changed. The form used to send every field it held, so a field it was not editing - a stale or empty name - was written back
 * over the database. Each test asserts the whole payload, not a subset: one change means exactly one key.
 */
describe('<AdminOrg> sends only the fields that changed', () => {
  it('saves the address alone when the address is the only edit', async () => {
    serve(organization());
    mount(organization());
    fireEvent.change(await screen.findByRole('textbox', { name: 'Clinic address' }), { target: { value: '٢٧ شارع الجمهورية' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await act(async () => {});
    expect(organizationsApi.update).toHaveBeenCalledExactlyOnceWith(adminUser.organization_id, { address: '٢٧ شارع الجمهورية' });
  });

  it('saves the phone alone when the phone is the only edit', async () => {
    serve(organization());
    mount(organization());
    fireEvent.change(await screen.findByRole('textbox', { name: 'Phone' }), { target: { value: '0100 123 4567' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await act(async () => {});
    expect(organizationsApi.update).toHaveBeenCalledExactlyOnceWith(adminUser.organization_id, { phone: '0100 123 4567' });
  });

  it('sends nothing at all when the owner changed nothing', async () => {
    serve(organization());
    mount(organization());
    await screen.findByRole('textbox', { name: 'Clinic address' });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await act(async () => {});
    expect(organizationsApi.update).not.toHaveBeenCalled();
  });

  it('clears a field by sending null for that field only', async () => {
    const org = organization({ address: '٢٧ شارع الجمهورية' });
    serve(org);
    mount(org);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Clinic address' }), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await act(async () => {});
    expect(organizationsApi.update).toHaveBeenCalledExactlyOnceWith(adminUser.organization_id, { address: null });
  });
});

describe('changedFields', () => {
  it('treats an untouched null and a blank field as one value: neither is sent', () => {
    const saved = organization({ name_ar: null, address: null });
    expect(changedFields(saved, { ...saved, name_ar: '   ', address: '' })).toEqual({});
  });

  it('compares against the record it is given, not the values the form opened with', () => {
    const saved = organization({ name: 'El Nour Dental Clinic' });
    const refreshed = { ...saved, name: 'El Nour Clinics' };
    expect(changedFields(refreshed, { ...saved })).toEqual({ name: 'El Nour Dental Clinic' });
  });

  it('sends a boolean only when it flipped', () => {
    const saved = organization({ mfa_required_for_all: false });
    expect(changedFields(saved, { ...saved, mfa_required_for_all: true })).toEqual({ mfa_required_for_all: true });
    expect(changedFields(saved, { ...saved })).toEqual({});
  });
});
