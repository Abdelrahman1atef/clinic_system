import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import * as organizationsApi from '../../api/organizations';
import OrgLogo from '../../layout/OrgLogo';
import AdminOrg, { changedFields } from '../../pages/AdminOrg';
import { adminUser, makeApiError } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import FollowUpPolicyCard from '../../components/billing/FollowUpPolicyCard';
import * as settingsApi from '../../api/billing-settings';

vi.mock('../../api/organizations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/organizations')>()),
  get: vi.fn(),
  update: vi.fn(),
  uploadLogo: vi.fn(),
  fetchLogo: vi.fn(),
}));

vi.mock('../../api/billing-settings', () => ({ update: vi.fn() }));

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

/**
 * #694: the second factor is off on every profile, so the organisation's "require for everyone" setting stores a value and changes nothing. The screen
 * says that instead of promising a rule the product no longer keeps - and the control is disabled, because a toggle that appears to work is worse than
 * no toggle.
 */
describe('the second-factor setting on an installation without one', () => {
  it('is disabled, and the hint says it changes nothing', async () => {
    const org = organization();
    vi.mocked(organizationsApi.get).mockResolvedValue({ ...org });
    vi.mocked(organizationsApi.fetchLogo).mockRejectedValue(makeApiError(404, 'No logo'));
    const owner = {
      ...adminUser, roles: ['owner'], capabilities: { mfa: false },
      organization: { id: org.id, name: org.name, name_ar: org.name_ar ?? null },
    };
    renderPage(<><OrgLogo /><AdminOrg /></>, { route: '/admin/org', path: '/admin/org', user: owner });
    const toggle = await screen.findByRole('checkbox', { name: /Require two-step sign-in/ });
    expect(toggle).toBeDisabled();
    expect(screen.getByText(/off on this installation, so this setting is stored but changes nothing/i)).toBeInTheDocument();
  });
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

/**
 * The logo upload's response is the baseline a later save compares against, so it has to carry the record. If that response were ever narrowed, this save would
 * find differences everywhere and write them back - the original bug with an extra step.
 */
describe('<AdminOrg> the logo upload keeps the baseline', () => {
  it('sends nothing on the next save, because the upload response carried the record', async () => {
    const org = organization();
    serve(org);
    vi.mocked(organizationsApi.uploadLogo).mockResolvedValue({ ...org, logo: 'images/org1/logo/x.png', logo_url: '/organizations/org1/logo' });
    URL.createObjectURL = vi.fn(() => 'blob:logo');
    URL.revokeObjectURL = vi.fn();

    mount(org);
    fireEvent.change(await screen.findByTestId('organization_logo-input'), {
      target: { files: [new File([new Uint8Array(10)], 'logo.png', { type: 'image/png' })] },
    });
    await screen.findByText('Logo saved');

    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await act(async () => {});
    expect(organizationsApi.update).not.toHaveBeenCalled();
  });
});

/** The dashboard's follow-up policy card edits two fields; it sends those two and nothing else. */
describe('<FollowUpPolicyCard> sends only the fields it owns', () => {
  it('saves the window and the allowance, and never the clinic name', async () => {
    const org = organization({ follow_up_window_days: 14, free_follow_ups: 1 });
    serve(org);
    const settings = { currency: 'EGP', default_follow_up_fee: null, follow_up_fees: [] } as unknown as settingsApi.BillingSettings;

    renderPage(<FollowUpPolicyCard settings={settings} onFeeSaved={vi.fn()} />, { route: '/dashboard', path: '/dashboard' });
    fireEvent.change(await screen.findByRole('spinbutton', { name: 'Follow-up window (days)' }), { target: { value: '21' } });
    // Owner decision 2026-12-29: a follow-up carries a price, and it travels with the billing settings - the card still sends the organisation
    // only the two fields this case is about.
    fireEvent.change(screen.getByLabelText('Follow-up 1 price'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save follow-up policy' }));
    await act(async () => {});

    expect(organizationsApi.update).toHaveBeenCalledExactlyOnceWith(adminUser.organization_id, { follow_up_window_days: 21, free_follow_ups: 1 });
    // The price goes to the billing settings, which is the other half of "only the fields it owns": neither call carries the other's fields.
    expect(settingsApi.update).toHaveBeenCalledWith({ default_follow_up_fee: '50', follow_up_fees: [{ sequence: 1, amount: 50 }] });
  });
});
