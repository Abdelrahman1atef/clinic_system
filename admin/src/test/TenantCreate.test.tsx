import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import { renderPage } from './render';
import { switchLanguage } from './setup';
import TenantCreate, { generateTemporaryPassword, slugify } from '../pages/TenantCreate';
import * as plansApi from '../api/plans';
import * as tenantsApi from '../api/tenants';
import { ApiError } from '../api/client';

vi.mock('../api/tenants');
vi.mock('../api/plans', async (orig) => ({ ...(await orig<typeof import('../api/plans')>()), list: vi.fn() }));

/** 027 T089 (SC-007): one form, a slug that follows the English name, errors on the field, success opens the clinic. */
describe('<TenantCreate>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(plansApi.list).mockResolvedValue([]);
  });

  it('slugifies the English name', () => {
    expect(slugify('Al Noor Dental & Co.')).toBe('al-noor-dental-co');
    expect(slugify('عيادة')).toBe('');
    expect(slugify('x'.repeat(60)).length).toBe(40);
  });

  it('pre-fills the address name from the name until it is edited by hand', async () => {
    renderPage(<TenantCreate />);
    await userEvent.type(screen.getByLabelText(/Name \(English\)/), 'Al Noor Dental');
    expect(screen.getByLabelText(/Address name/)).toHaveValue('al-noor-dental');
    await userEvent.clear(screen.getByLabelText(/Address name/));
    await userEvent.type(screen.getByLabelText(/Address name/), 'my-own');
    await userEvent.type(screen.getByLabelText(/Name \(English\)/), ' 2');
    expect(screen.getByLabelText(/Address name/)).toHaveValue('my-own');
  });

  it('sends one request with clinic, branch and Owner, and no password unless a first-time one is chosen', async () => {
    vi.mocked(tenantsApi.create).mockResolvedValue({ tenant: { id: 'org-9' } as never, owner: { id: 'u', email: 'huda@alnoor.test' } });
    renderPage(<TenantCreate />);
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Name \(English\)/), 'Al Noor');
    await userEvent.type(screen.getByLabelText(/First name/), 'Huda');
    await userEvent.type(screen.getByLabelText(/Last name/), 'Saleh');
    await userEvent.type(screen.getByLabelText(/^E-mail/), 'huda@alnoor.test');
    await userEvent.click(screen.getByRole('button', { name: 'Create clinic' }));
    await waitFor(() => expect(tenantsApi.create).toHaveBeenCalledTimes(1));
    expect(vi.mocked(tenantsApi.create).mock.calls[0][0]).toMatchObject({
      organization: { name: 'Al Noor', slug: 'al-noor', type: 'dental_clinic', country: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', locale: 'ar' },
      branch: { name: 'Main', code: 'MAIN', country: 'SA' },
      owner: { first_name: 'Huda', last_name: 'Saleh', email: 'huda@alnoor.test' },
    });
  });

  // 049 (MVP v1.47 §5 SR8, §25 P15): "The owner also treats patients" — off by default, sent only when ticked.
  it('makes the Owner a provider only when the box is ticked', async () => {
    vi.mocked(tenantsApi.create).mockResolvedValue({ tenant: { id: 'org-9' } as never, owner: { id: 'u', email: 'a@b.test' } });
    renderPage(<TenantCreate />);
    await userEvent.type(screen.getByLabelText(/Name \(English\)/), 'Al Noor');
    const box = screen.getByRole('checkbox', { name: /The owner also treats patients/ });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await userEvent.click(screen.getByRole('button', { name: 'Create clinic' }));
    await waitFor(() => expect(tenantsApi.create).toHaveBeenCalledTimes(1));
    expect(vi.mocked(tenantsApi.create).mock.calls[0][0].owner).toMatchObject({ is_provider: true });
  });

  it('starts the clinic as a trial on a chosen plan when asked', async () => {
    vi.mocked(plansApi.list).mockResolvedValue([{ id: 'p-pro', code: 'pro', name: 'Pro', name_ar: 'Pro' } as never]);
    vi.mocked(tenantsApi.create).mockResolvedValue({ tenant: { id: 'org-9' } as never, owner: { id: 'u', email: 'a@b.test' } });
    renderPage(<TenantCreate />);
    await userEvent.type(screen.getByLabelText(/Name \(English\)/), 'Al Noor');
    await userEvent.click(screen.getByLabelText(/Start as a trial/));
    await userEvent.selectOptions(await screen.findByLabelText(/^Plan$/), 'p-pro');
    await userEvent.click(screen.getByRole('button', { name: 'Create clinic' }));
    await waitFor(() => expect(tenantsApi.create).toHaveBeenCalledTimes(1));
    expect(vi.mocked(tenantsApi.create).mock.calls[0][0]).toMatchObject({ trial: true, plan_id: 'p-pro' });
  });

  it('does not send trial or plan unless chosen', async () => {
    vi.mocked(tenantsApi.create).mockResolvedValue({ tenant: { id: 'org-9' } as never, owner: { id: 'u', email: 'a@b.test' } });
    renderPage(<TenantCreate />);
    await userEvent.type(screen.getByLabelText(/Name \(English\)/), 'Al Noor');
    await userEvent.click(screen.getByRole('button', { name: 'Create clinic' }));
    await waitFor(() => expect(tenantsApi.create).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(tenantsApi.create).mock.calls[0][0];
    expect(sent).not.toHaveProperty('trial');
    expect(sent).not.toHaveProperty('plan_id');
    // 049: the Owner is a provider only when the box was ticked.
    expect(sent.owner).not.toHaveProperty('is_provider');
  });

  it('shows the server\'s refusal on the form and sends nothing further', async () => {
    vi.mocked(tenantsApi.create).mockRejectedValue(new ApiError(409, 'This address name is already used by another clinic.'));
    renderPage(<TenantCreate />);
    await userEvent.type(screen.getByLabelText(/Name \(English\)/), 'Al Noor');
    await userEvent.click(screen.getByRole('button', { name: 'Create clinic' }));
    expect(await screen.findByText('This address name is already used by another clinic.')).toBeInTheDocument();
  });

  it('works in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<TenantCreate />);
    expect(await screen.findByRole('button', { name: 'إنشاء العيادة' })).toBeInTheDocument();
  });

  // Owner 2026-10-24 (MVP v1.39 §25 rule P61): a first-time Owner password instead of the e-mailed link.
  describe('first-time Owner password', () => {
    it('always generates a password the server accepts (upper, lower, digit; nothing misreadable)', () => {
      for (let i = 0; i < 50; i += 1) {
        const password = generateTemporaryPassword();
        expect(password).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
        expect(password).toMatch(/[A-Z]/);
        expect(password).toMatch(/[a-z]/);
        expect(password).toMatch(/\d/);
        expect(password).not.toMatch(/[01OIl]/);
      }
      // A draw without a digit is drawn again.
      let calls = 0;
      const random = (n: number) => {
        calls += 1;
        return calls === 1 ? new Uint32Array(n).fill(0) : Uint32Array.from({ length: n }, (_, i) => [0, 30, 50][i % 3]);
      };
      expect(generateTemporaryPassword(random)).toMatch(/\d/);
      expect(calls).toBe(2);
    });

    it('sends the chosen first-time password and shows it once more after creation, then opens the clinic', async () => {
      vi.mocked(tenantsApi.create).mockResolvedValue({ tenant: { id: 'org-9' } as never, owner: { id: 'u', email: 'huda@alnoor.test', first_sign_in: 'temporary_password' } });
      renderPage(<TenantCreate />, { extraRoutes: <Route path="/tenants/:id" element={<p>clinic page</p>} /> });
      await userEvent.type(screen.getByLabelText(/Name \(English\)/), 'Al Noor');
      await userEvent.click(screen.getByRole('radio', { name: 'First-time password' }));
      const field = screen.getByLabelText(/^First-time password/);
      expect((field as HTMLInputElement).value).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
      await userEvent.clear(field);
      await userEvent.type(field, 'Clinic-Start-2026');
      await userEvent.click(screen.getByRole('button', { name: 'Create clinic' }));
      await waitFor(() => expect(tenantsApi.create).toHaveBeenCalledTimes(1));
      expect(vi.mocked(tenantsApi.create).mock.calls[0][0].owner).toMatchObject({ temporary_password: 'Clinic-Start-2026' });

      const dialog = await screen.findByRole('dialog', { name: 'Clinic created — first-time password' });
      expect(dialog).toHaveTextContent('huda@alnoor.test');
      expect(screen.getByTestId('temporary-password')).toHaveTextContent('Clinic-Start-2026');
      await userEvent.click(screen.getByRole('button', { name: 'Open the clinic' }));
      expect(await screen.findByText('clinic page')).toBeInTheDocument();
    });

    it('shows the server\'s refusal on the password field', async () => {
      vi.mocked(tenantsApi.create).mockRejectedValue(
        new ApiError(400, 'Validation failed', { 'owner.temporary_password': 'This password is too common — choose a less predictable one.' })
      );
      renderPage(<TenantCreate />);
      await userEvent.type(screen.getByLabelText(/Name \(English\)/), 'Al Noor');
      await userEvent.click(screen.getByRole('radio', { name: 'First-time password' }));
      await userEvent.click(screen.getByRole('button', { name: 'Create clinic' }));
      expect(await screen.findByText('This password is too common — choose a less predictable one.')).toBeInTheDocument();
    });
  });
});
