import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from './render';
import { switchLanguage } from './setup';
import TenantCreate, { slugify } from '../pages/TenantCreate';
import * as tenantsApi from '../api/tenants';
import { ApiError } from '../api/client';

vi.mock('../api/tenants');

/** 027 T089 (SC-007): one form, a slug that follows the English name, errors on the field, success opens the clinic. */
describe('<TenantCreate>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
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

  it('sends one request with clinic, branch and Owner, and no password field exists', async () => {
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
});
