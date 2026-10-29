import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminDrugs from '../../pages/AdminDrugs';
import { drugCatalogApi, type Drug } from '../../api/drug-catalog';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser } from '../mocks/api';
import { amoxicillin } from '../components/prescriptions/fixtures';

vi.mock('../../api/drug-catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/drug-catalog')>();
  return { ...actual, drugCatalogApi: { search: vi.fn(), mostUsed: vi.fn(), list: vi.fn(), create: vi.fn(), update: vi.fn(), activate: vi.fn(), deactivate: vi.fn() } };
});

/** Owner and Admin keep the drug list (MVP v1.51 §20 *Drug Catalog — Write*). */
const manager = { ...adminUser, permissions: [...adminUser.permissions, 'drug_catalog:write', 'prescriptions:read'] };
const clinicDrug: Drug = { ...amoxicillin, id: 'drug-salt', seed_key: null, generic_name: 'Salt rinse', generic_name_ar: null, brand_names: [], form: 'mouthwash', route: 'oromucosal', strength: '1 tsp/250 mL', strength_mg: null, safety_classes: [], is_system: false };

const renderAdmin = () => renderPage(<AdminDrugs />, { route: '/admin/drugs', path: '/admin/drugs', user: manager });
const rowOf = (text: string) => screen.getByText(text).closest('tr') as HTMLElement;

/** 053 (MVP v1.51 §28 RX12–RX13, US4): the clinic's drug list. */
describe('<AdminDrugs>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(drugCatalogApi.list).mockReset().mockResolvedValue({ items: [amoxicillin, clinicDrug], total: 2, page: 1, limit: 25 });
    vi.mocked(drugCatalogApi.update).mockReset().mockImplementation(async (id) => ({ ...amoxicillin, id }));
    vi.mocked(drugCatalogApi.deactivate).mockReset().mockResolvedValue({ ...amoxicillin, is_active: false });
  });

  it('lists the active drugs with their usual dose and marks the starter ones, under the review notice', async () => {
    renderAdmin();
    await waitFor(() => expect(drugCatalogApi.list).toHaveBeenCalledWith(expect.objectContaining({ status: 'active', page: 1 })));
    expect(await screen.findByText('Amoxicillin 500 mg')).toBeInTheDocument();
    expect(within(rowOf('Amoxicillin 500 mg')).getByText('Starter')).toBeInTheDocument();
    expect(within(rowOf('Salt rinse 1 tsp/250 mL')).getByText('Added by the clinic')).toBeInTheDocument();
    expect(screen.getByText(/a draft until a clinician of the clinic reviews them/)).toBeInTheDocument();
  });

  it('keeps a starter drug\'s identity: locked fields, and the update sends none of them', async () => {
    renderAdmin();
    await userEvent.click(within(await screen.findByText('Amoxicillin 500 mg').then((el) => el.closest('tr') as HTMLElement)).getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/^Generic name \(English\)/)).toBeDisabled();
    expect(within(dialog).getByLabelText(/^Strength/)).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(drugCatalogApi.update).toHaveBeenCalled());
    const [id, input] = vi.mocked(drugCatalogApi.update).mock.calls[0];
    expect(id).toBe('drug-amox');
    expect(input).not.toHaveProperty('generic_name');
    expect(input).not.toHaveProperty('strength');
    expect(input).toMatchObject({ default_dose: 1, default_frequency: 'tid', safety_classes: ['penicillin', 'beta_lactam'] });
  });

  it('switches a drug off instead of deleting it', async () => {
    renderAdmin();
    const row = await screen.findByText('Amoxicillin 500 mg').then((el) => el.closest('tr') as HTMLElement);
    expect(within(row).queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Switch off' }));
    expect(drugCatalogApi.deactivate).toHaveBeenCalledWith('drug-amox');
    await waitFor(() => expect(within(rowOf('Amoxicillin 500 mg')).getByText('Switched off')).toBeInTheDocument());
    expect(within(rowOf('Amoxicillin 500 mg')).getByRole('button', { name: 'Switch on' })).toBeInTheDocument();
  });
});
