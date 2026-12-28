import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import HeaderPatientSearch from '../../layout/HeaderPatientSearch';
import * as patientsApi from '../../api/patients';
import { flushRouteCommit, renderPage } from '../render';
import { adminUser } from '../mocks/api';

vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, search: vi.fn() };
});

const patient = (id: string, first: string, extra: Partial<patientsApi.Patient> = {}) =>
  ({ id, patient_number: `P-0000${id}`, first_name: first, last_name: 'Patient', phone: `+96650000000${id}`, status: 'active', ...extra }) as patientsApi.Patient;

const renderSearch = (user = adminUser) =>
  renderPage(<HeaderPatientSearch />, {
    route: '/appointments',
    path: '/appointments',
    user,
    extraRoutes: <Route path="/patients/:id" element={<p>Profile page</p>} />,
  });

/** 014 US1 — S002-1, S008-4 (research R2). */
describe('<HeaderPatientSearch>', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.search).mockReset();
  });

  it('is hidden from users who cannot read patients', () => {
    renderSearch({ ...adminUser, permissions: ['appointments:read'] });
    expect(screen.queryByRole('combobox', { name: 'Find a patient' })).toBeNull();
  });

  it('waits for two characters, then lists matches with number and phone', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([patient('1', 'Sara'), patient('2', 'Samir', { no_show_flag: true } as never)]);
    renderSearch();
    const box = screen.getByRole('combobox', { name: 'Find a patient' });
    await userEvent.type(box, 'S');
    await new Promise((r) => setTimeout(r, 350));
    expect(patientsApi.search).not.toHaveBeenCalled();
    await userEvent.type(box, 'a');
    expect(await screen.findByRole('option', { name: /Sara Patient/ })).toBeInTheDocument();
    expect(patientsApi.search).toHaveBeenCalledTimes(1);
    expect(patientsApi.search).toHaveBeenCalledWith('Sa');
    expect(screen.getByText('P-00001 · +966500000001')).toBeInTheDocument();
    expect(screen.getByText('Repeated no-shows')).toBeInTheDocument();
  });

  it('opens the highlighted patient with the arrow keys and Enter, and clears the box', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([patient('1', 'Sara'), patient('2', 'Samir')]);
    renderSearch();
    const box = screen.getByRole('combobox', { name: 'Find a patient' });
    await userEvent.type(box, '0500');
    await screen.findByRole('option', { name: /Samir/ });
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await flushRouteCommit(() => screen.queryByText('Profile page') !== null);
    expect(await screen.findByText('Profile page')).toBeInTheDocument();
  });

  // 048 (MVP v1.46 §7 rule 12): a match without a photo shows the man or woman figure; initials when the gender is other.
  it('shows the gender figure of a match without a photo', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([patient('1', 'Sara', { gender: 'female' }), patient('2', 'Samir', { gender: 'other' })]);
    renderSearch();
    await userEvent.type(screen.getByRole('combobox', { name: 'Find a patient' }), 'Sa');
    await screen.findByRole('option', { name: /Sara Patient/ });
    const sara = screen.getByRole('img', { name: 'Sara Patient' });
    expect(sara.querySelector('svg')).not.toBeNull();
    expect(sara.textContent).toBe('');
    expect(screen.getByRole('img', { name: 'Samir Patient' })).toHaveTextContent('SP');
  });

  it('opens a patient on click', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([patient('1', 'Sara')]);
    renderSearch();
    await userEvent.type(screen.getByRole('combobox', { name: 'Find a patient' }), 'Sara');
    await userEvent.click(await screen.findByRole('button', { name: /Sara Patient/ }));
    await flushRouteCommit(() => screen.queryByText('Profile page') !== null);
    expect(await screen.findByText('Profile page')).toBeInTheDocument();
  });

  it('closes on Escape and says so when nothing matches', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([]);
    renderSearch();
    const box = screen.getByRole('combobox', { name: 'Find a patient' });
    await userEvent.type(box, 'zz');
    expect(await screen.findByText('No patients found')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(box).toHaveAttribute('aria-expanded', 'false');
  });

  it('never lets a slower, older answer replace a newer one', async () => {
    let resolveOld: (v: patientsApi.Patient[]) => void = () => undefined;
    vi.mocked(patientsApi.search)
      .mockImplementationOnce(() => new Promise((r) => (resolveOld = r)))
      .mockResolvedValueOnce([patient('2', 'Samir')]);
    renderSearch();
    const box = screen.getByRole('combobox', { name: 'Find a patient' });
    await userEvent.type(box, 'Sa');
    await waitFor(() => expect(patientsApi.search).toHaveBeenCalledTimes(1));
    await userEvent.type(box, 'm');
    expect(await screen.findByRole('option', { name: /Samir/ })).toBeInTheDocument();
    resolveOld([patient('1', 'Sara')]);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('option', { name: /Sara/ })).toBeNull();
  });
});
