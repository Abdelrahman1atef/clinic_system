import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminServices from '../../pages/AdminServices';
import * as servicesApi from '../../api/services';
import * as branchesApi from '../../api/branches';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError, receptionistUser } from '../mocks/api';
import { CLINICAL_CONTENT_PERMISSIONS, NAV_SECTIONS } from '../../layout/navigation';

vi.mock('../../api/services');
vi.mock('../../api/branches');

const service = (over: Partial<servicesApi.Service> = {}): servicesApi.Service => ({
  id: 's1', name: 'Zirconia crown', name_ar: 'تاج زركون', code: 'CRN-01', duration: 60, default_price: '1500.00', status: 'active', dental_kind: 'crown',
  line_kind: 'procedure', vat_exempt: false, category_id: 'c1', category: { id: 'c1', name: 'Prosthetics', name_ar: 'التركيبات' }, description: null, specialty: null, ...over,
});
const crown = service();
const retired = service({ id: 's2', name: 'Old filling', name_ar: null, code: null, default_price: '90.00', status: 'inactive', vat_exempt: true, category_id: null, category: null, dental_kind: null });
const prosthetics: servicesApi.ServiceCategory = { id: 'c1', name: 'Prosthetics', name_ar: 'التركيبات', sort_order: 1 };

const servicesAdmin = { ...adminUser, permissions: [...adminUser.permissions, 'services:write'], organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' } };
const renderAdmin = () => renderPage(<AdminServices />, { route: '/admin/services', path: '/admin/services', user: servicesAdmin as typeof adminUser });

/** 022 US1 (contracts/ui.md *AdminServices*): the price list and its categories; a service is deactivated, never deleted. */
describe('<AdminServices>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [crown, retired] });
    vi.mocked(servicesApi.listCategories).mockReset().mockResolvedValue([prosthetics]);
    vi.mocked(servicesApi.create).mockReset();
    vi.mocked(servicesApi.update).mockReset();
    vi.mocked(servicesApi.createCategory).mockReset();
    vi.mocked(servicesApi.updateCategory).mockReset();
    vi.mocked(servicesApi.copyFromBranch).mockReset();
    vi.mocked(branchesApi.list).mockReset().mockResolvedValue([]);
  });

  it('lists every service, inactive ones included, with code, category, price, kind, VAT flag and status', async () => {
    renderAdmin();
    expect(await screen.findByText('Zirconia crown')).toBeInTheDocument();
    expect(servicesApi.list).toHaveBeenCalledWith({ include_inactive: true });
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('CRN-01')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Prosthetics')).toBeInTheDocument();
    expect(within(rows[0]).getByText(/1,500\.00/)).toBeInTheDocument();
    expect(within(rows[0]).getByRole('checkbox', { name: 'Active: Zirconia crown' })).toBeChecked();
    expect(within(rows[1]).getByText('Exempt')).toBeInTheDocument();
    expect(within(rows[1]).getByRole('checkbox', { name: 'Active: Old filling' })).not.toBeChecked();
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
  });

  it('offers to copy the price list of another branch when this one has no services (owner note 2026-11-12)', async () => {
    vi.mocked(servicesApi.list).mockReset().mockResolvedValueOnce({ items: [] }).mockResolvedValue({ items: [crown] });
    vi.mocked(branchesApi.list).mockResolvedValue([{ id: 'b-other', name: 'North', name_ar: null } as branchesApi.Branch]);
    vi.mocked(servicesApi.copyFromBranch).mockResolvedValue({ added: 1 });
    renderAdmin();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Copy from branch' }), 'b-other');
    await userEvent.click(screen.getByRole('button', { name: 'Copy price list' }));
    await waitFor(() => expect(servicesApi.copyFromBranch).toHaveBeenCalledWith('b-other'));
    expect(await screen.findByText('Zirconia crown')).toBeInTheDocument();
  });

  it('does not offer the copy when the branch already has services', async () => {
    vi.mocked(branchesApi.list).mockResolvedValue([{ id: 'b-other', name: 'North', name_ar: null } as branchesApi.Branch]);
    renderAdmin();
    await screen.findByText('Zirconia crown');
    expect(screen.queryByRole('combobox', { name: 'Copy from branch' })).toBeNull();
  });

  it('filters by text and by category on the page', async () => {
    renderAdmin();
    await screen.findByText('Zirconia crown');
    await userEvent.type(screen.getByRole('textbox', { name: 'Search by name or code' }), 'old');
    expect(screen.queryByText('Zirconia crown')).toBeNull();
    expect(screen.getByText('Old filling')).toBeInTheDocument();
    await userEvent.clear(screen.getByRole('textbox', { name: 'Search by name or code' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'c1');
    expect(screen.queryByText('Old filling')).toBeNull();
    expect(screen.getByText('Zirconia crown')).toBeInTheDocument();
  });

  it('adds a service with a code, both names, category, price and VAT flag', async () => {
    vi.mocked(servicesApi.create).mockResolvedValue(service({ id: 's3' }));
    renderAdmin();
    await screen.findByText('Zirconia crown');
    await userEvent.click(screen.getByRole('button', { name: 'Add service' }));
    const dialog = screen.getByRole('dialog', { name: 'Add service' });
    await userEvent.type(within(dialog).getByLabelText(/^Code/), ' SCL-1 ');
    await userEvent.type(within(dialog).getByLabelText(/^Name \(English\)/), 'Scaling');
    await userEvent.type(within(dialog).getByLabelText(/^Name \(Arabic\)/), 'تنظيف');
    await userEvent.selectOptions(within(dialog).getByLabelText('Category'), 'c1');
    await userEvent.clear(within(dialog).getByLabelText(/^Price/));
    await userEvent.type(within(dialog).getByLabelText(/^Price/), '200');
    // Owner decision 2026-12-24: the exclusive group is set on the service here, and the invoice guard reads it there.
    await userEvent.type(within(dialog).getByLabelText(/^Exclusive group/), 'sedation');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'VAT-exempt' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(servicesApi.create).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'SCL-1', name: 'Scaling', name_ar: 'تنظيف', category_id: 'c1', default_price: '200', vat_exempt: true, line_kind: 'procedure', exclusive_group: 'sedation' })
      )
    );
    expect(await screen.findByText('Service saved')).toBeInTheDocument();
    expect(servicesApi.list).toHaveBeenCalledTimes(2);
  });

  it('shows a taken code on the code field (409)', async () => {
    vi.mocked(servicesApi.create).mockRejectedValue(makeApiError(409, 'A service with this code already exists in the organization', { code: 'A service with this code already exists in the organization' }));
    renderAdmin();
    await screen.findByText('Zirconia crown');
    await userEvent.click(screen.getByRole('button', { name: 'Add service' }));
    const dialog = screen.getByRole('dialog', { name: 'Add service' });
    await userEvent.type(within(dialog).getByLabelText(/^Code/), 'CRN-01');
    await userEvent.type(within(dialog).getByLabelText(/^Name \(English\)/), 'Dup');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(within(dialog).getByLabelText(/^Code/)).toHaveAttribute('aria-invalid', 'true'));
  });

  it('edits a service from its row', async () => {
    vi.mocked(servicesApi.update).mockResolvedValue(service({ default_price: '1600.00' }));
    renderAdmin();
    await screen.findByText('Zirconia crown');
    await userEvent.click(within(screen.getAllByRole('row')[1]).getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit service' });
    expect(within(dialog).getByLabelText(/^Code/)).toHaveValue('CRN-01');
    await userEvent.clear(within(dialog).getByLabelText(/^Price/));
    await userEvent.type(within(dialog).getByLabelText(/^Price/), '1600');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(servicesApi.update).toHaveBeenCalledWith('s1', expect.objectContaining({ default_price: '1600', code: 'CRN-01' })));
  });

  it('deactivates and reactivates from the row', async () => {
    vi.mocked(servicesApi.update).mockImplementation(async (id, input) => ({ ...(id === 's1' ? crown : retired), ...input }) as servicesApi.Service);
    renderAdmin();
    await screen.findByText('Zirconia crown');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Active: Zirconia crown' }));
    await waitFor(() => expect(servicesApi.update).toHaveBeenCalledWith('s1', { status: 'inactive' }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Active: Zirconia crown' })).not.toBeChecked());
    await userEvent.click(screen.getByRole('checkbox', { name: 'Active: Old filling' }));
    await waitFor(() => expect(servicesApi.update).toHaveBeenCalledWith('s2', { status: 'active' }));
  });

  it('manages categories on their own tab', async () => {
    vi.mocked(servicesApi.createCategory).mockResolvedValue({ id: 'c2', name: 'Surgery', name_ar: 'الجراحة', sort_order: 2 });
    renderAdmin();
    await screen.findByText('Zirconia crown');
    await userEvent.click(screen.getByRole('radio', { name: 'Categories' }));
    expect(screen.getByText('التركيبات')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add category' }));
    const dialog = screen.getByRole('dialog', { name: 'Add category' });
    await userEvent.type(within(dialog).getByLabelText(/^Name \(English\)/), 'Surgery');
    await userEvent.type(within(dialog).getByLabelText(/^Name \(Arabic\)/), 'الجراحة');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(servicesApi.createCategory).toHaveBeenCalledWith({ name: 'Surgery', name_ar: 'الجراحة', sort_order: 0 }));
    expect(await screen.findByText('Category saved')).toBeInTheDocument();
  });

  it('shows the Arabic page', async () => {
    await switchLanguage('ar');
    renderAdmin();
    expect(await screen.findByRole('heading', { name: 'الخدمات' })).toBeInTheDocument();
  });

  // Recent navigation redesign exposes service and clinical catalogue management from the shared content workspace.
  it('keeps service management inside the clinical content workspace', () => {
    const billing = NAV_SECTIONS.find((s) => s.labelKey === 'nav.billing');
    expect(billing?.items.find((i) => i.labelKey === 'nav.services')).toBeUndefined();
    const contentManagement = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.to === '/admin/clinical-content');
    expect(contentManagement?.permissions).toEqual(CLINICAL_CONTENT_PERMISSIONS);
    expect(contentManagement?.permissions).toContain('services:write');
  });

  // spec US1 scenario 4: a receptionist reads the price list but cannot change it.
  it('is read-only without services:write: no add, edit or status toggle', async () => {
    const reader = { ...receptionistUser, permissions: [...receptionistUser.permissions, 'services:read'], organization: servicesAdmin.organization };
    renderPage(<AdminServices />, { route: '/admin/services', path: '/admin/services', user: reader as typeof adminUser });
    expect(await screen.findByText('Zirconia crown')).toBeInTheDocument();
    expect(screen.getByText('Old filling')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add service' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Active: Zirconia crown' })).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Categories' }));
    expect(await screen.findByText('Prosthetics', { selector: 'td' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add category' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  /** #709: an upgraded installation keeps its own rows, so the owner needs to see which services this change made unbillable. */
  it('names the retired services and what retirement means, shows the exclusive group, and filters to each (#709)', async () => {
    const sedation = service({ id: 's3', name: 'IV sedation', name_ar: null, code: null, default_price: '2500.00', exclusive_group: 'sedation', category_id: null, category: null, dental_kind: null });
    const moderate = service({ id: 's4', name: 'Moderate sedation', name_ar: null, code: null, default_price: '1500.00', exclusive_group: 'sedation', category_id: null, category: null, dental_kind: null });
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [crown, retired, sedation, moderate] });
    renderAdmin();
    expect(await screen.findByText('Zirconia crown')).toBeInTheDocument();

    expect(screen.getByText(/Retired services: 1\./)).toBeInTheDocument();
    expect(screen.getByText(/the server refuses them/)).toBeInTheDocument();
    expect(screen.getByText(/Exclusive groups: 1 \(sedation\)/)).toBeInTheDocument();

    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[2]).getByText('sedation')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Show' }), 'retired');
    expect(screen.getByText('Old filling')).toBeInTheDocument();
    expect(screen.queryByText('Zirconia crown')).toBeNull();
    expect(screen.queryByText('IV sedation')).toBeNull();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Show' }), 'exclusive');
    expect(screen.getByText('IV sedation')).toBeInTheDocument();
    expect(screen.getByText('Moderate sedation')).toBeInTheDocument();
    expect(screen.queryByText('Old filling')).toBeNull();
  });
})
