import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import Specialties from '../pages/Specialties';
import SpecialtiesCard from '../components/tenant/SpecialtiesCard';
import * as registryApi from '../api/registry';
import * as plansApi from '../api/plans';
import * as leadsApi from '../api/leads';
import type { BodyRegion, Specialty } from '../api/registry';

vi.mock('../api/registry', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api/registry')>()), regions: vi.fn(), specialties: vi.fn(), createSpecialty: vi.fn(), updateSpecialty: vi.fn(), changeStatus: vi.fn(), createRegion: vi.fn(), updateRegion: vi.fn(), setTenantSpecialties: vi.fn() }));
vi.mock('../api/plans');
vi.mock('../api/leads');

const region = (id: string, slug: string, name: string, name_ar: string, children: BodyRegion[] = []): BodyRegion => ({ id, slug, name, name_ar, parent_id: null, anchor_key: null, sort_order: 0, children });
const specialty = (slug: string, over: Partial<Specialty> = {}): Specialty => ({
  id: `id-${slug}`, slug, name: slug[0].toUpperCase() + slug.slice(1), name_ar: `ع-${slug}`, parent_id: null, body_region_ids: ['r-teeth'], status: 'available', module_keys: ['dental.chart'],
  summary: '', summary_ar: '', coverage: [], is_featured: false, sort_order: 0, notes: null, fit_rating: null, market_rating: null, risk_rating: null, inconsistent: false,
  updated_at: '2026-10-10T10:00:00.000Z', children: [], ...over,
});
const support = { ...owner, id: 's-1', role: 'platform_support' as const };
const viewer = { ...owner, id: 'v-1', role: 'platform_viewer' as const };

/** 028 T094 (§26 G1-G4): the registry tree under its body regions, status chips, the inconsistent flag and the owner-only editors. */
describe('<Specialties>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(registryApi.regions).mockResolvedValue([region('r-head', 'head', 'Head', 'الرأس', [region('r-teeth', 'teeth', 'Teeth', 'الأسنان')]), region('r-skin', 'skin', 'Skin', 'الجلد')]);
    vi.mocked(registryApi.specialties).mockResolvedValue([
      specialty('dentistry', { children: [specialty('endodontics', { status: 'partial', parent_id: 'id-dentistry' })] }),
      specialty('dermatology', { status: 'requested', body_region_ids: ['r-skin'], module_keys: [] }),
      specialty('broken', { inconsistent: true, body_region_ids: [] }),
    ]);
    vi.mocked(plansApi.modules).mockResolvedValue([
      { key: 'dental.chart', name: 'Dental chart', name_ar: 'مخطط الأسنان', kind: 'records', specialty: 'dentistry', resources: [], sub_features: [] },
    ]);
  });

  it('lists specialties under their body regions with status chips and the inconsistent flag', async () => {
    renderPage(<Specialties />);
    const dentistry = await screen.findByTestId('specialty-dentistry');
    expect(within(dentistry).getByText('Available')).toBeInTheDocument();
    expect(within(screen.getByTestId('specialty-endodontics')).getByText('Partial')).toBeInTheDocument();
    expect(within(screen.getByTestId('specialty-dermatology')).getByText('Requested')).toBeInTheDocument();
    expect(within(screen.getByTestId('specialty-broken')).getByText('Inconsistent')).toBeInTheDocument();
    expect(within(dentistry).queryByText('Inconsistent')).toBeNull();
    // Headings per region, and a group for specialties without one.
    expect(screen.getAllByText('Teeth').length).toBeGreaterThan(0);
    expect(screen.getByText('No body region')).toBeInTheDocument();
  });

  it('shows Arabic names and chips in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<Specialties />);
    const row = await screen.findByTestId('specialty-dentistry');
    expect(within(row).getByText('ع-dentistry')).toBeInTheDocument();
    expect(within(row).getByText('متاح')).toBeInTheDocument();
  });

  it('lets an owner change a status with a note', async () => {
    vi.mocked(registryApi.changeStatus).mockResolvedValue(specialty('dermatology', { status: 'planned' }));
    renderPage(<Specialties />);
    const row = await screen.findByTestId('specialty-dermatology');
    await userEvent.click(within(row).getByRole('button', { name: 'Change status' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText('New status'), 'planned');
    await userEvent.type(within(dialog).getByLabelText(/Note/), 'Planned for Q2');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change status' }));
    await waitFor(() => expect(registryApi.changeStatus).toHaveBeenCalledWith('id-dermatology', 'planned', 'Planned for Q2'));
    await waitFor(() => expect(registryApi.specialties).toHaveBeenCalledTimes(2));
  });

  it('notifies requesters of a beta or available specialty, and offers it for no other status', async () => {
    vi.mocked(leadsApi.notifyRequesters).mockResolvedValue({ sent: 3 });
    renderPage(<Specialties />);
    await userEvent.click(within(await screen.findByTestId('specialty-dentistry')).getByRole('button', { name: 'Notify requesters' }));
    await waitFor(() => expect(leadsApi.notifyRequesters).toHaveBeenCalledWith('id-dentistry'));
    expect(await screen.findByText('3 requesters notified')).toBeInTheDocument();
    expect(within(screen.getByTestId('specialty-dermatology')).queryByRole('button', { name: 'Notify requesters' })).toBeNull();
    expect(within(screen.getByTestId('specialty-endodontics')).queryByRole('button', { name: 'Notify requesters' })).toBeNull();
  });

  it('asks for a note before changing a status', async () => {
    renderPage(<Specialties />);
    const row = await screen.findByTestId('specialty-dermatology');
    await userEvent.click(within(row).getByRole('button', { name: 'Change status' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText('New status'), 'planned');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change status' }));
    expect(await within(dialog).findByText(/at least three characters/)).toBeInTheDocument();
    expect(registryApi.changeStatus).not.toHaveBeenCalled();
  });

  it('creates a specialty with names, a body region, a module and a coverage line in both languages', async () => {
    vi.mocked(registryApi.createSpecialty).mockResolvedValue(specialty('cardiology'));
    renderPage(<Specialties />);
    await screen.findByTestId('specialty-dentistry');
    await userEvent.click(screen.getByRole('button', { name: 'New specialty' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Address name'), 'cardiology');
    await userEvent.type(within(dialog).getByLabelText('Name (English)'), 'Cardiology');
    await userEvent.type(within(dialog).getByLabelText('Name (Arabic)'), 'أمراض القلب');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Teeth' }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Dental chart/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add a line' }));
    await userEvent.type(within(dialog).getByLabelText('Line (English)'), 'ECG reports');
    await userEvent.type(within(dialog).getByLabelText('Line (Arabic)'), 'تقارير تخطيط القلب');
    await userEvent.selectOptions(within(dialog).getByLabelText('Fit'), '4');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(registryApi.createSpecialty).toHaveBeenCalledWith(
        expect.objectContaining({
          slug: 'cardiology', name: 'Cardiology', name_ar: 'أمراض القلب', body_region_ids: ['r-teeth'], module_keys: ['dental.chart'],
          coverage: [{ text: 'ECG reports', text_ar: 'تقارير تخطيط القلب', included: true }], fit_rating: 4, market_rating: null, risk_rating: null,
        })
      )
    );
  });

  it('033: ties a coverage line to a card and puts a new region on the body map', async () => {
    vi.mocked(registryApi.createSpecialty).mockResolvedValue(specialty('ortho'));
    vi.mocked(registryApi.createRegion).mockResolvedValue(region('r-chest', 'chest', 'Chest', 'الصدر'));
    renderPage(<Specialties />);
    await screen.findByTestId('specialty-dentistry');
    await userEvent.click(screen.getByRole('button', { name: 'New specialty' }));
    let dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Address name'), 'ortho');
    await userEvent.type(within(dialog).getByLabelText('Name (English)'), 'Ortho');
    await userEvent.type(within(dialog).getByLabelText('Name (Arabic)'), 'تقويم');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add a line' }));
    await userEvent.type(within(dialog).getByLabelText('Line (English)'), 'Chart');
    await userEvent.type(within(dialog).getByLabelText('Line (Arabic)'), 'المخطط');
    await userEvent.selectOptions(within(dialog).getByLabelText('Shown as'), 'dental_chart');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(registryApi.createSpecialty).toHaveBeenCalledWith(expect.objectContaining({ coverage: [{ text: 'Chart', text_ar: 'المخطط', included: true, key: 'dental_chart' }] })));

    await userEvent.click(await screen.findByRole('button', { name: 'New body region' }));
    dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Address name'), 'chest');
    await userEvent.type(within(dialog).getByLabelText('Name (English)'), 'Chest');
    await userEvent.type(within(dialog).getByLabelText('Name (Arabic)'), 'الصدر');
    expect(within(dialog).getByRole('option', { name: 'Kidneys' })).toBeInTheDocument();
    await userEvent.selectOptions(within(dialog).getByLabelText('Body-map anchor'), 'chest');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(registryApi.createRegion).toHaveBeenCalledWith(expect.objectContaining({ slug: 'chest', anchor_key: 'chest' })));
  });

  it('033: links each listed specialty to its screen on the public site', async () => {
    vi.mocked(registryApi.specialties).mockResolvedValue([specialty('dentistry'), specialty('old', { status: 'declined' })]);
    renderPage(<Specialties />);
    const row = await screen.findByTestId('specialty-dentistry');
    expect(within(row).getByRole('link', { name: 'View on site' })).toHaveAttribute('href', 'http://localhost:4321/?s=dentistry');
    expect(within(screen.getByTestId('specialty-old')).queryByRole('link', { name: 'View on site' })).toBeNull();
  });

  it('adds a body region', async () => {
    vi.mocked(registryApi.createRegion).mockResolvedValue(region('r-new', 'chest', 'Chest', 'الصدر'));
    renderPage(<Specialties />);
    await screen.findByTestId('specialty-dentistry');
    await userEvent.click(screen.getByRole('button', { name: 'New body region' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Address name'), 'chest');
    await userEvent.type(within(dialog).getByLabelText('Name (English)'), 'Chest');
    await userEvent.type(within(dialog).getByLabelText('Name (Arabic)'), 'الصدر');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(registryApi.createRegion).toHaveBeenCalledWith(expect.objectContaining({ slug: 'chest', name: 'Chest', name_ar: 'الصدر', parent_id: null })));
  });

  it('hides every editor from support and viewers, who may still read', async () => {
    renderPage(<Specialties />, { admin: support });
    await screen.findByTestId('specialty-dentistry');
    expect(screen.queryByRole('button', { name: 'New specialty' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change status' })).toBeNull();
  });

  it('shows a viewer the registry read-only', async () => {
    renderPage(<Specialties />, { admin: viewer });
    expect(await screen.findByTestId('specialty-dentistry')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});

describe('<SpecialtiesCard>', () => {
  const assigned = [{ id: 'id-dentistry', slug: 'dentistry', name: 'Dentistry', name_ar: 'طب الأسنان', status: 'available' as const, is_primary: true }];

  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(registryApi.specialties).mockResolvedValue([
      specialty('dentistry'),
      specialty('orthodontics', { status: 'partial' }),
      specialty('dermatology', { status: 'requested' }),
    ]);
  });

  it('shows the chips and saves a new set with exactly one primary', async () => {
    vi.mocked(registryApi.setTenantSpecialties).mockResolvedValue([...assigned, { id: 'id-orthodontics', slug: 'orthodontics', name: 'Orthodontics', name_ar: 'تقويم', status: 'partial', is_primary: false }]);
    const onChanged = vi.fn();
    renderPage(<SpecialtiesCard tenantId="t-1" specialties={assigned} onChanged={onChanged} />);
    expect(within(screen.getByTestId('tenant-specialties')).getByText(/Dentistry/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Edit specialties' }));
    const dialog = await screen.findByRole('dialog');
    // A requested specialty is not offered.
    expect(await within(dialog).findByRole('checkbox', { name: /Orthodontics/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole('checkbox', { name: /Dermatology/ })).toBeNull();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Orthodontics/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(registryApi.setTenantSpecialties).toHaveBeenCalledWith('t-1', [
        { specialty_id: 'id-dentistry', is_primary: true },
        { specialty_id: 'id-orthodontics', is_primary: false },
      ])
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('hides the editor from a viewer', () => {
    renderPage(<SpecialtiesCard tenantId="t-1" specialties={assigned} onChanged={vi.fn()} />, { admin: viewer });
    expect(screen.queryByRole('button', { name: 'Edit specialties' })).toBeNull();
  });
});
