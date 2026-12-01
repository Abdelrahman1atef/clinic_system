import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PatientsList from '../../pages/PatientsList';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { Route } from 'react-router-dom';
import { adminUser, doctorUser } from '../mocks/api';

vi.mock('../../api/patients');

const sara: patientsApi.Patient = { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' };

const page = (items: patientsApi.Patient[], total = items.length): patientsApi.Page<patientsApi.Patient> => ({ items, total, skip: 0, take: 20 });

describe('<PatientsList>', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.advancedSearch).mockReset();
  });

  it('lists patients for the current branch', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([sara]));
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    expect(await screen.findByText('P-00001')).toBeInTheDocument();
    expect(patientsApi.advancedSearch).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 20 }));
  });

  it('opens patient details when a list row is clicked', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([sara]));
    const user = userEvent.setup();
    renderPage(<PatientsList />, { route: '/patients', path: '/patients', extraRoutes: <Route path="/patients/:id" element={<p>Patient details</p>} /> });
    await user.click((await screen.findByText('P-00001')).closest('tr')!);
    expect(await screen.findByText('Patient details')).toBeInTheDocument();
  });

  it('069: coming back to the list shows the last page at once, without asking again while it is fresh', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([sara]));
    const first = renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    expect(await screen.findByText('P-00001')).toBeInTheDocument();
    first.unmount();
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    expect(screen.getByText('P-00001')).toBeInTheDocument();
    expect(patientsApi.advancedSearch).toHaveBeenCalledTimes(1);
  });

  it('shows the empty state', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([]));
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    expect(await screen.findByText('No patients found')).toBeInTheDocument();
  });

  it('searches through the design-system Input', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValueOnce(page([])).mockResolvedValueOnce(page([sara]));
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    await screen.findByText('No patients found');
    await userEvent.type(screen.getByRole('searchbox'), 'sara');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(patientsApi.advancedSearch).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'sara' })));
    expect(await screen.findByText('Sara Ali')).toBeInTheDocument();
  });

  it('offers male and female filters and keeps all patients available', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([sara]));
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    await screen.findByText('P-00001');
    const gender = screen.getByLabelText<HTMLSelectElement>('Gender');
    expect(Array.from(gender.options, (option) => option.value)).toEqual(['', 'male', 'female']);
  });

  it('loads existing tags on focus and searches by the selected tags', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([sara]));
    vi.mocked(patientsApi.listTags).mockResolvedValue(['VIP', 'تقويم']);
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    await screen.findByText('P-00001');
    const field = screen.getByRole('combobox', { name: 'Tags' });
    await userEvent.click(field);
    await userEvent.click(await screen.findByRole('option', { name: 'VIP' }));
    await userEvent.type(field, 'تق');
    await userEvent.click(await screen.findByRole('option', { name: 'تقويم' }));
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(patientsApi.advancedSearch).toHaveBeenLastCalledWith(
      expect.objectContaining({ tags: ['VIP', 'تقويم'] })
    ));
    expect(patientsApi.listTags).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Remove tag VIP' }));
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(patientsApi.advancedSearch).toHaveBeenLastCalledWith(expect.objectContaining({ tags: ['تقويم'] })));
  });

  it('filters by gender and status', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([sara]));
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    await screen.findByText('P-00001');
    await userEvent.selectOptions(screen.getByLabelText('Gender'), 'female');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'inactive');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() =>
      expect(patientsApi.advancedSearch).toHaveBeenLastCalledWith(expect.objectContaining({ gender: 'female', status: 'inactive' }))
    );
  });

  it('offers "Add patient" only with patients:create', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([sara]));
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    expect(await screen.findByRole('link', { name: /Add Patient/i })).toBeInTheDocument();
  });

  it('links to Segments with Segmentation Read only (024 contracts/ui.md)', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([sara]));
    const marketer = { ...adminUser, permissions: [...adminUser.permissions, 'segmentation:read'] };
    const { unmount } = renderPage(<PatientsList />, { route: '/patients', path: '/patients', user: marketer });
    expect(await screen.findByRole('link', { name: 'Segments' })).toHaveAttribute('href', '/marketing/segments');
    unmount();
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    await screen.findByText('P-00001');
    expect(screen.queryByRole('link', { name: 'Segments' })).toBeNull();
  });

  it('hides "Add patient" for a doctor', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([sara]));
    renderPage(<PatientsList />, { route: '/patients', path: '/patients', user: doctorUser });
    await screen.findByText('P-00001');
    expect(screen.queryByRole('link', { name: /Add Patient/i })).toBeNull();
  });

  it('starts on Active and sends status=all for All (013 B008-4)', async () => {
    vi.mocked(patientsApi.advancedSearch).mockResolvedValue(page([sara]));
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    await screen.findByText('P-00001');
    expect(patientsApi.advancedSearch).toHaveBeenCalledWith(expect.objectContaining({ status: 'active' }));
    expect(screen.getByLabelText('Status')).toHaveValue('active');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'all');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(patientsApi.advancedSearch).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'all' })));
  });

  it('applies the gender and status filters as soon as they change (014 S008-8)', async () => {
    renderPage(<PatientsList />, { route: '/patients', path: '/patients' });
    await waitFor(() => expect(patientsApi.advancedSearch).toHaveBeenCalledTimes(1));
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'inactive');
    await waitFor(() => expect(patientsApi.advancedSearch).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'inactive', skip: 0 })));
    await userEvent.selectOptions(screen.getByLabelText('Gender'), 'female');
    await waitFor(() => expect(patientsApi.advancedSearch).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'inactive', gender: 'female' })));
  });
});
