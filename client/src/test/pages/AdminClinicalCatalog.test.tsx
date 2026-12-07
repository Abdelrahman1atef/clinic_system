import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminClinicalCatalog from '../../pages/AdminClinicalCatalog';
import * as catalogApi from '../../api/clinical-catalog';
import { ApiError } from '../../api/client';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, doctorUser } from '../mocks/api';
import { receptionistUser } from '../mocks/api';
import { NAV_SECTIONS } from '../../layout/navigation';
import AdminClinicalContent from '../../pages/AdminClinicalContent';

vi.mock('../../api/clinical-catalog');

const seeded: catalogApi.CatalogItem = {
  id: 'c1', kind: 'diagnosis', code_system: 'icd10_cm', code: 'K02.52', name: 'Caries into dentin', name_ar: 'تسوس العاج',
  synonyms: ['decay'], dental_condition: 'caries', tooth_status: null, is_system: true, is_active: true,
};
const clinic: catalogApi.CatalogItem = {
  id: 'c2', kind: 'symptom', code_system: 'local', code: null, name: 'Cold sensitivity', name_ar: 'حساسية للبارد',
  synonyms: [], dental_condition: null, tooth_status: null, is_system: false, is_active: false,
};
const page = (items: catalogApi.CatalogItem[]): catalogApi.CatalogListResult => ({ items, total: items.length, page: 1, limit: 25 });

const catalogAdmin = { ...adminUser, permissions: [...adminUser.permissions, 'clinical_catalog:read', 'clinical_catalog:write'] };
const catalogDoctor = { ...doctorUser, permissions: [...doctorUser.permissions, 'clinical_catalog:read'] };

const renderCatalog = (user = catalogAdmin) => renderPage(<AdminClinicalCatalog />, { route: '/admin/clinical-catalog', path: '/admin/clinical-catalog', user });

describe('<AdminClinicalCatalog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(catalogApi.list).mockReset().mockResolvedValue(page([seeded, clinic]));
    vi.mocked(catalogApi.create).mockReset();
    vi.mocked(catalogApi.update).mockReset();
    vi.mocked(catalogApi.deactivate).mockReset();
    vi.mocked(catalogApi.activate).mockReset();
  });

  it('lists entries with code, both names, kind, source and status', async () => {
    renderCatalog();
    expect(await screen.findByText('K02.52')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Caries into dentin')).toBeInTheDocument();
    expect(within(rows[0]).getByText('تسوس العاج')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Seeded')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Clinic')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Inactive')).toBeInTheDocument();
    expect(catalogApi.list).toHaveBeenCalledWith(expect.objectContaining({ status: 'active', page: 1 }));
  });

  it('filters by kind and status and paginates', async () => {
    vi.mocked(catalogApi.list).mockResolvedValue({ items: [seeded], total: 60, page: 1, limit: 25 });
    renderCatalog();
    await screen.findByText('K02.52');
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'symptom');
    await waitFor(() => expect(catalogApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'symptom', page: 1 })));
    await userEvent.click(screen.getByRole('radio', { name: 'Inactive' }));
    await waitFor(() => expect(catalogApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'inactive' })));
    await userEvent.click(screen.getByRole('button', { name: '2' }));
    await waitFor(() => expect(catalogApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
  });

  it('adds a clinic entry with both names, synonyms as chips and a chart mapping', async () => {
    vi.mocked(catalogApi.create).mockResolvedValue({ ...clinic, id: 'c3' });
    renderCatalog();
    await screen.findByText('K02.52');
    await userEvent.click(screen.getByRole('button', { name: 'Add entry' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Sign' }));
    await userEvent.type(within(dialog).getByLabelText('Code'), 'X-1');
    await userEvent.type(within(dialog).getByLabelText(/^Name \(English\)/), 'Gum swelling');
    await userEvent.type(within(dialog).getByLabelText(/^Name \(Arabic\)/), 'تورم اللثة');
    await userEvent.type(within(dialog).getByLabelText('Synonyms'), 'swollen gum');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add synonym' }));
    expect(within(dialog).getByText('swollen gum')).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText('Chart mapping'), 'status:missing');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(catalogApi.create).toHaveBeenCalledWith({
        kind: 'sign', code: 'X-1', name: 'Gum swelling', name_ar: 'تورم اللثة', synonyms: ['swollen gum'], dental_condition: null, tooth_status: 'missing',
      })
    );
  });

  it('shows a code clash on the code field', async () => {
    vi.mocked(catalogApi.create).mockRejectedValue(new ApiError(409, 'Code taken', { code: 'An entry with this code already exists' }));
    renderCatalog();
    await screen.findByText('K02.52');
    await userEvent.click(screen.getByRole('button', { name: 'Add entry' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Code'), 'K02.52');
    await userEvent.type(within(dialog).getByLabelText(/^Name \(English\)/), 'Dup');
    await userEvent.type(within(dialog).getByLabelText(/^Name \(Arabic\)/), 'مكرر');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await within(dialog).findByText('An entry with this code already exists')).toBeInTheDocument();
  });

  it('edits a seeded entry: code, English name and kind are disabled, only editable fields are sent', async () => {
    vi.mocked(catalogApi.update).mockResolvedValue(seeded);
    renderCatalog();
    await screen.findByText('K02.52');
    await userEvent.click(within(screen.getAllByRole('row')[1]).getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Code')).toBeDisabled();
    expect(within(dialog).getByLabelText(/^Name \(English\)/)).toBeDisabled();
    expect(within(dialog).getByText('Seeded entry: the code, English name and kind are fixed.')).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText('Chart mapping'), 'status:impacted');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(catalogApi.update).toHaveBeenCalledWith('c1', { name_ar: 'تسوس العاج', synonyms: ['decay'], dental_condition: null, tooth_status: 'impacted' })
    );
  });

  it('deactivates and reactivates', async () => {
    vi.mocked(catalogApi.deactivate).mockResolvedValue({ ...seeded, is_active: false });
    vi.mocked(catalogApi.activate).mockResolvedValue({ ...clinic, is_active: true });
    renderCatalog();
    await screen.findByText('K02.52');
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(catalogApi.deactivate).toHaveBeenCalledWith('c1'));
    await userEvent.click(within(screen.getAllByRole('row')[2]).getByRole('button', { name: 'Reactivate' }));
    await waitFor(() => expect(catalogApi.activate).toHaveBeenCalledWith('c2'));
  });

  it('a doctor sees the list without write controls and with every status filter', async () => {
    renderCatalog(catalogDoctor);
    await screen.findByText('K02.52');
    expect(screen.queryByRole('button', { name: 'Add entry' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Deactivate' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Inactive' })).toBeInTheDocument();
  });

  it('puts the combined clinical content nav item in the main section', () => {
    const main = NAV_SECTIONS.find((s) => s.labelKey === 'nav.main');
    const keys = main?.items.map((i) => i.labelKey) ?? [];
    expect(keys.indexOf('nav.manage_clinical_options')).toBe(keys.indexOf('nav.treatment_plans') + 1);
    expect(main?.items.find((i) => i.labelKey === 'nav.manage_clinical_options')?.to).toBe('/admin/clinical-content');
    expect(main?.items.find((i) => i.labelKey === 'nav.manage_clinical_options')?.permissions).toContain('clinical_catalog:read');
    expect(NAV_SECTIONS.flatMap((section) => section.items).filter((item) => item.to === '/admin/clinical-content')).toHaveLength(1);
  });

  it.each([doctorUser, adminUser, receptionistUser, { ...receptionistUser, permissions: [] }])('shows only content tabs allowed by the user\'s read grants ($roles)', async (user) => {
    renderPage(<AdminClinicalContent />, { route: '/admin/clinical-content?tab=diagnosis', path: '/admin/clinical-content', user });
    const tabs = screen.queryByRole('tablist');
    if (!tabs) {
      expect(user.permissions.some((permission) => ['clinical_catalog:read', 'text_suggestions:write', 'services:read', 'drug_catalog:read', 'visit_documents:wording'].includes(permission))).toBe(false);
      return;
    }
    const visible = within(tabs).getAllByRole('tab');
    const canCatalog = user.permissions.includes('clinical_catalog:read');
    const canServices = user.permissions.includes('services:read');
    const canDrugs = user.permissions.includes('drug_catalog:read');
    const canDocuments = user.permissions.includes('visit_documents:wording');
    expect(visible.length).toBe(Number(user.permissions.includes('text_suggestions:write')) + (canCatalog ? 5 : 0) + Number(canServices) + (canDrugs ? 2 : 0) + Number(canDocuments));
    expect(visible.some((tab) => tab.textContent === 'Sign')).toBe(canCatalog);
    expect(visible.some((tab) => tab.textContent === 'Services')).toBe(canServices);
    if (!user.permissions.includes('clinical_catalog:write')) {
      expect(screen.queryByRole('button', { name: 'Add entry' })).toBeNull();
    }
  });
});
