import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PatientSearchBox } from '../../../components/patients/PatientSearchBox';
import * as patientsApi from '../../../api/patients';
import * as insuranceCompaniesApi from '../../../api/insurance-companies';
import { renderPage } from '../../render';

vi.mock('../../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/patients')>();
  return { ...actual, advancedSearch: vi.fn() };
});
vi.mock('../../../api/insurance-companies');
vi.mock('../../../api/images', () => ({ fetchImage: vi.fn() }));

const SARA: patientsApi.Patient = {
  id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active',
};

const page = (items: patientsApi.Patient[], total = items.length, skip = 0, take = 8): patientsApi.Page<patientsApi.Patient> => ({ items, total, skip, take });

/**
 * 021 US21 (FR-128–FR-130, §7 rule 14, research R36): the dashboard search's *More filters* popover, active-filter
 * chips and paging. Choosing a result still opens the pre-visit panel (the existing behaviour, covered elsewhere).
 */
describe('<PatientSearchBox> — 021 US21 filters', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.advancedSearch).mockReset().mockResolvedValue(page([SARA]));
    vi.mocked(insuranceCompaniesApi.list).mockReset().mockResolvedValue([{ id: 'ic1', name: 'Gulf Health', name_ar: null, is_active: true, created_at: '', updated_at: '' }]);
  });

  const renderBox = () => renderPage(<PatientSearchBox onSelect={vi.fn()} />);

  it('opens a *More filters* popover and sends the chosen file type with the search', async () => {
    renderBox();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search patients' }), 'sa');
    await screen.findByRole('list', { name: 'Matching patients' });

    await userEvent.click(screen.getByRole('button', { name: 'More filters' }));
    const popover = await screen.findByRole('dialog', { name: 'Search filters' });
    await userEvent.selectOptions(within(popover).getByLabelText('File type'), 'insurance');
    await userEvent.click(within(popover).getByRole('button', { name: 'Apply' }));

    await screen.findByText('File type: Insurance');
    await vi.waitFor(() => expect(patientsApi.advancedSearch).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'sa', file_type: 'insurance', skip: 0, take: 8 })));
  });

  it('shows the active filter as a chip and removing it clears the filter', async () => {
    renderBox();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search patients' }), 'sa');
    await userEvent.click(screen.getByRole('button', { name: 'More filters' }));
    const popover = await screen.findByRole('dialog', { name: 'Search filters' });
    await userEvent.selectOptions(within(popover).getByLabelText('File type'), 'cash');
    await userEvent.click(within(popover).getByRole('button', { name: 'Apply' }));

    const chip = await screen.findByRole('button', { name: /File type: Cash/ });
    await vi.waitFor(() => expect(patientsApi.advancedSearch).toHaveBeenLastCalledWith(expect.objectContaining({ file_type: 'cash' })));
    await userEvent.click(chip);
    expect(screen.queryByText(/File type: Cash/)).toBeNull();
    await vi.waitFor(() => expect(patientsApi.advancedSearch).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'sa', file_type: undefined })));
  });

  it('pages through more than one page of results', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([SARA], 10, 0, 8));
    renderBox();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search patients' }), 'sa');
    await screen.findByRole('list', { name: 'Matching patients' });
    expect(screen.getByRole('navigation')).toBeInTheDocument();

    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([{ ...SARA, id: 'p2', patient_number: 'P-00002' }], 10, 8, 8));
    await userEvent.click(screen.getByRole('button', { name: '2' }));
    await screen.findByText('P-00002');
    expect(patientsApi.advancedSearch).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 8, take: 8 }));
  });

  it("opens the pre-visit panel (the caller's onSelect) for a chosen result", async () => {
    const onSelect = vi.fn();
    renderPage(<PatientSearchBox onSelect={onSelect} />);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search patients' }), 'sa');
    await userEvent.click(await screen.findByRole('button', { name: /Sara Ali/ }));
    expect(onSelect).toHaveBeenCalledWith(SARA);
  });

  // 048 (MVP v1.46 §7 rule 12): a result without a photo shows the figure of the patient's gender, initials without one.
  it('shows the gender figure of a result without a photo, the initials when no gender is recorded', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([{ ...SARA, gender: 'female' }, { ...SARA, id: 'p3', first_name: 'Ziad', last_name: 'Omar', patient_number: 'P-00003' }]));
    renderBox();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search patients' }), 'sa');
    const results = await screen.findByRole('list', { name: 'Matching patients' });
    const sara = within(results).getByRole('img', { name: 'Sara Ali' });
    expect(sara.querySelector('svg')).not.toBeNull();
    expect(sara.textContent).toBe('');
    expect(within(results).getByRole('img', { name: 'Ziad Omar' })).toHaveTextContent('ZO');
  });
});
