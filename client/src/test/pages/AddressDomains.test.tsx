import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AddressDomains from '../../pages/AddressDomains';
import * as lifecycleApi from '../../api/lifecycle';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError } from '../mocks/api';

vi.mock('../../api/lifecycle', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../api/lifecycle')>();
  return { ...original, getAddress: vi.fn(), changeAddress: vi.fn(), listDomains: vi.fn(), addDomain: vi.fn(), verifyDomain: vi.fn(), removeDomain: vi.fn() };
});

const address = (over: Partial<lifecycleApi.AddressInfo> = {}): lifecycleApi.AddressInfo => ({
  slug: 'smile', host: 'https://smile.clinic.example', former: [], can_change_at: null, subdomains_enabled: true, base_domain: 'clinic.example', ...over,
});

const domain: lifecycleApi.CustomDomain = {
  id: 'd1', host: 'app.smile.sa', status: 'pending', verified_at: null, last_checked_at: null, check_failures: 0, disabled_reason: null, created_at: '2026-10-20T00:00:00.000Z',
  records: [
    { type: 'TXT', name: '_clinic-verify.app.smile.sa', value: 'token123' },
    { type: 'CNAME', name: 'app.smile.sa', value: 'clinic.example' },
  ],
};

const owner = (modules?: string[]) => ({ ...adminUser, permissions: [...adminUser.permissions, 'domains:read', 'domains:write'], ...(modules ? { modules } : {}) });
const render = (user = owner()) => renderPage(<AddressDomains />, { route: '/admin/address', path: '/admin/address', user });

/** 034 (T017/T019; MVP v1.30 §25 L12, L17): the clinic's address name and its own domains. */
describe('<AddressDomains>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    for (const fn of Object.values(lifecycleApi)) if (vi.isMockFunction(fn)) fn.mockReset();
    vi.mocked(lifecycleApi.getAddress).mockResolvedValue(address());
    vi.mocked(lifecycleApi.listDomains).mockResolvedValue([domain]);
  });

  it('shows the clinic address and changes the name', async () => {
    vi.mocked(lifecycleApi.changeAddress).mockResolvedValue(address({ slug: 'smile-dental', host: 'https://smile-dental.clinic.example', can_change_at: '2026-10-21T10:00:00.000Z', former: [{ slug: 'smile', replaced_at: '2026-10-20T10:00:00.000Z' }] }));
    render();
    expect(await screen.findByRole('link', { name: 'smile.clinic.example' })).toBeInTheDocument();
    const input = screen.getByLabelText('Address name');
    await userEvent.clear(input);
    await userEvent.type(input, 'Smile-Dental');
    expect(screen.getByText('Your address will be smile-dental.clinic.example')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Change address' }));
    // A permanent change (the old name is never usable again): it asks first, naming both.
    const dialog = await screen.findByRole('dialog', { name: 'Change the clinic’s address?' });
    expect(within(dialog).getByText(/smile becomes smile-dental/)).toBeInTheDocument();
    expect(lifecycleApi.changeAddress).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change address' }));
    await waitFor(() => expect(lifecycleApi.changeAddress).toHaveBeenCalledWith('smile-dental'));
    expect(await screen.findByText('Former names (they lead here): smile')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change address' })).toBeDisabled();
  });

  it('lists former names with the page language’s separator', async () => {
    vi.mocked(lifecycleApi.getAddress).mockResolvedValue(address({ former: [{ slug: 'smile-old', replaced_at: '2026-10-01T00:00:00.000Z' }, { slug: 'smile-first', replaced_at: '2026-09-01T00:00:00.000Z' }] }));
    render();
    expect(await screen.findByText('Former names (they lead here): smile-old, smile-first')).toBeInTheDocument();
  });

  it('asks before removing a domain', async () => {
    vi.mocked(lifecycleApi.listDomains).mockResolvedValue([{ ...domain, status: 'active' }]);
    vi.mocked(lifecycleApi.removeDomain).mockResolvedValue({ ...domain, status: 'disabled', disabled_reason: 'removed' });
    render(owner(['org.custom_domains', 'core.admin']));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove app.smile.sa?' });
    expect(lifecycleApi.removeDomain).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(lifecycleApi.removeDomain).toHaveBeenCalledWith('d1'));
  });

  it('shows the server’s refusal on the field', async () => {
    vi.mocked(lifecycleApi.changeAddress).mockRejectedValue(makeApiError(400, 'Validation failed', { slug: 'This address name is reserved.' }));
    render();
    const input = await screen.findByLabelText('Address name');
    await userEvent.clear(input);
    await userEvent.type(input, 'admin');
    await userEvent.click(screen.getByRole('button', { name: 'Change address' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Change address' }));
    expect(await screen.findByText('This address name is reserved.')).toBeInTheDocument();
  });

  it('lists domains with the records to create and verifies one', async () => {
    vi.mocked(lifecycleApi.verifyDomain).mockResolvedValue({ ...domain, status: 'active' });
    render(owner(['org.custom_domains', 'core.admin']));
    expect(await screen.findByText('app.smile.sa')).toBeInTheDocument();
    expect(screen.getByText('token123')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(lifecycleApi.verifyDomain).toHaveBeenCalledWith('d1'));
  });

  it('explains when custom domains are not in the plan', async () => {
    render(owner(['core.admin']));
    await screen.findByLabelText('Address name');
    expect(lifecycleApi.listDomains).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Add domain' })).toBeNull();
    expect(screen.getByText(/Your own domains are not included in your clinic plan/)).toBeInTheDocument();
  });

  it('speaks Arabic', async () => {
    await switchLanguage('ar');
    render();
    expect(await screen.findByRole('heading', { name: 'العنوان والنطاقات' })).toBeInTheDocument();
  });
});
