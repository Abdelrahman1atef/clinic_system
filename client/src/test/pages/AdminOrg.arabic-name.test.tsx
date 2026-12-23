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

const broken = '???? ???????';
const corrected = 'عيادة النور للأسنان';
const organization = (): organizationsApi.Organization => ({
  id: adminUser.organization_id, name: 'Example Clinic', name_ar: broken, currency: 'EGP', timezone: 'Africa/Cairo', locale: 'ar', status: 'active',
});

const mount = (org: organizationsApi.Organization) => {
  const owner = { ...adminUser, roles: ['owner'], organization: { id: org.id, name: org.name, name_ar: org.name_ar ?? null } };
  return renderPage(<><OrgLogo /><AdminOrg /></>, { route: '/admin/org', path: '/admin/org', user: owner });
};

afterEach(() => act(() => switchLanguage('en')));

describe('<AdminOrg> Arabic name', () => {
  it('replaces a damaged name, keeps the primary name, and reads the exact saved Arabic after reload', async () => {
    await act(() => switchLanguage('ar'));
    let stored = organization();
    vi.mocked(organizationsApi.get).mockImplementation(async () => ({ ...stored }));
    vi.mocked(organizationsApi.update).mockImplementation(async (_id, update) => {
      stored = { ...stored, ...update };
      return { ...stored };
    });
    vi.mocked(organizationsApi.fetchLogo).mockRejectedValue(makeApiError(404, 'No logo'));

    const first = mount(stored);
    const label = 'اسم العيادة (بالعربية)';
    const input = await screen.findByRole('textbox', { name: label });
    expect(input).toHaveAttribute('dir', 'rtl');
    expect(input).toHaveValue(broken);
    expect(screen.getByRole('link', { name: broken })).toBeInTheDocument();
    fireEvent.change(input, { target: { value: corrected } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التغييرات' }));

    expect(await screen.findByRole('link', { name: corrected })).toBeInTheDocument();
    // The Arabic name is the only field the person changed, so it is the only field the save sends. The primary name is not in the payload at all - and that is
    // exactly why it survives: a save can no longer write back a column the form was not editing.
    expect(organizationsApi.update).toHaveBeenCalledExactlyOnceWith(stored.id, { name_ar: corrected });
    const [, payload] = vi.mocked(organizationsApi.update).mock.calls[0];
    expect(payload).not.toHaveProperty('name');
    first.unmount();

    mount(stored);
    expect(await screen.findByRole('textbox', { name: label })).toHaveValue(corrected);
    // The primary name the server held is still there, untouched by the save that repaired the Arabic one.
    expect(screen.getByRole('textbox', { name: 'اسم المؤسسة' })).toHaveValue('Example Clinic');
    expect(stored.name).toBe('Example Clinic');
    expect(screen.getByRole('link', { name: corrected })).toBeInTheDocument();
    expect(organizationsApi.get).toHaveBeenCalledTimes(2);
  });

  it('shows a translated English label instead of the key', async () => {
    const org = organization();
    vi.mocked(organizationsApi.get).mockResolvedValue(org);
    vi.mocked(organizationsApi.fetchLogo).mockRejectedValue(makeApiError(404, 'No logo'));
    mount(org);
    expect(await screen.findByRole('textbox', { name: 'Clinic name (Arabic)' })).toHaveValue(broken);
  });
});
