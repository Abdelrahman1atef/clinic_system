import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminInsuranceCompanies from '../../pages/AdminInsuranceCompanies';
import * as insuranceCompaniesApi from '../../api/insurance-companies';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError } from '../mocks/api';
import { NAV_SECTIONS } from '../../layout/navigation';

vi.mock('../../api/insurance-companies');

const company = (over: Partial<insuranceCompaniesApi.InsuranceCompany> = {}): insuranceCompaniesApi.InsuranceCompany => ({
  id: 'ic1', name: 'Gulf Health', name_ar: 'الخليج الصحية', is_active: true, created_at: '', updated_at: '', ...over,
});

const gulf = company();
const closed = company({ id: 'ic2', name: 'Closed Mutual', name_ar: null, is_active: false });

/** Owner, Admin and Accountant maintain the list (MVP v1.16 §20 *Insurance Companies — Write*). */
const insuranceAdmin = { ...adminUser, permissions: [...adminUser.permissions, 'insurance_companies:read', 'insurance_companies:write'] };

const renderAdmin = () => renderPage(<AdminInsuranceCompanies />, { route: '/admin/insurance-companies', path: '/admin/insurance-companies', user: insuranceAdmin });

/** 021 US19 (FR-120, contracts/ui.md §11 *Insurance companies admin*): names in English and Arabic, deactivated, never deleted. */
describe('<AdminInsuranceCompanies>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(insuranceCompaniesApi.list).mockReset().mockResolvedValue([gulf, closed]);
    vi.mocked(insuranceCompaniesApi.create).mockReset();
    vi.mocked(insuranceCompaniesApi.update).mockReset();
  });

  it('lists every company, deactivated ones included, with both names and the status', async () => {
    renderAdmin();
    expect(await screen.findByText('Gulf Health')).toBeInTheDocument();
    expect(insuranceCompaniesApi.list).toHaveBeenCalledWith(true);
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('الخليج الصحية')).toBeInTheDocument();
    expect(within(rows[0]).getByRole('checkbox', { name: 'Active: Gulf Health' })).toBeChecked();
    expect(within(rows[1]).getByText('Closed Mutual')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Deactivated')).toBeInTheDocument();
    expect(within(rows[1]).getByRole('checkbox', { name: 'Active: Closed Mutual' })).not.toBeChecked();
    // Never deleted.
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
  });

  it('adds a company with its English and Arabic names', async () => {
    vi.mocked(insuranceCompaniesApi.create).mockResolvedValue(company({ id: 'ic3', name: 'Bupa Arabia', name_ar: 'بوبا العربية' }));
    renderAdmin();
    await screen.findByText('Gulf Health');
    await userEvent.click(screen.getByRole('button', { name: 'Add company' }));
    const dialog = screen.getByRole('dialog', { name: 'Add company' });
    await userEvent.type(within(dialog).getByLabelText(/^Name \(English\)/), ' Bupa Arabia ');
    await userEvent.type(within(dialog).getByLabelText(/^Name \(Arabic\)/), 'بوبا العربية');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(insuranceCompaniesApi.create).toHaveBeenCalledWith({ name: 'Bupa Arabia', name_ar: 'بوبا العربية' }));
    expect(await screen.findByText('Insurance company saved')).toBeInTheDocument();
    expect(insuranceCompaniesApi.list).toHaveBeenCalledTimes(2);
  });

  it('shows a name the organisation already uses on the name field', async () => {
    vi.mocked(insuranceCompaniesApi.create).mockRejectedValue(
      makeApiError(409, 'An insurance company with this name already exists', { name: 'An insurance company with this name already exists' })
    );
    renderAdmin();
    await screen.findByText('Gulf Health');
    await userEvent.click(screen.getByRole('button', { name: 'Add company' }));
    const dialog = screen.getByRole('dialog', { name: 'Add company' });
    await userEvent.type(within(dialog).getByLabelText(/^Name \(English\)/), 'gulf health');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(within(dialog).getByLabelText(/^Name \(English\)/)).toHaveAttribute('aria-invalid', 'true'));
  });

  it('edits the names; clearing the Arabic name sends null', async () => {
    vi.mocked(insuranceCompaniesApi.update).mockResolvedValue(company({ name: 'Gulf Health Co.', name_ar: null }));
    renderAdmin();
    await screen.findByText('Gulf Health');
    await userEvent.click(within(screen.getAllByRole('row')[1]).getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit company' });
    const name = within(dialog).getByLabelText(/^Name \(English\)/);
    expect(name).toHaveValue('Gulf Health');
    await userEvent.clear(name);
    await userEvent.type(name, 'Gulf Health Co.');
    await userEvent.clear(within(dialog).getByLabelText(/^Name \(Arabic\)/));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(insuranceCompaniesApi.update).toHaveBeenCalledWith('ic1', { name: 'Gulf Health Co.', name_ar: null }));
  });

  it('deactivates and reactivates from the row', async () => {
    vi.mocked(insuranceCompaniesApi.update).mockImplementation(async (id, input) => company({ ...(id === 'ic1' ? gulf : closed), ...input } as insuranceCompaniesApi.InsuranceCompany));
    renderAdmin();
    await screen.findByText('Gulf Health');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Active: Gulf Health' }));
    await waitFor(() => expect(insuranceCompaniesApi.update).toHaveBeenCalledWith('ic1', { is_active: false }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Active: Gulf Health' })).not.toBeChecked());
    await userEvent.click(screen.getByRole('checkbox', { name: 'Active: Closed Mutual' }));
    await waitFor(() => expect(insuranceCompaniesApi.update).toHaveBeenCalledWith('ic2', { is_active: true }));
  });

  it('shows the Arabic page', async () => {
    await switchLanguage('ar');
    renderAdmin();
    expect(await screen.findByRole('heading', { name: 'شركات التأمين' })).toBeInTheDocument();
  });

  it('puts the page in the administration menu for insurance_companies:write', () => {
    const admin = NAV_SECTIONS.find((s) => s.labelKey === 'nav.administration');
    const item = admin?.items.find((i) => i.labelKey === 'nav.insurance_companies');
    expect(item).toMatchObject({ to: '/admin/insurance-companies', permissions: ['insurance_companies:write'] });
  });
});
