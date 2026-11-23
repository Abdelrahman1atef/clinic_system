import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import HeaderPatientSearch from '../../layout/HeaderPatientSearch';
import * as patientsApi from '../../api/patients';
import { forgetRecentPatients, prefillFromSearch } from '../../components/patients/searchHelpers';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';

vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, search: vi.fn() };
});

const SARA = { id: '1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Patient', phone: '+966500000001', status: 'active' } as patientsApi.Patient;

/** Shows where the search sent the user and the navigation state it carried. */
const Probe = ({ label }: { label: string }) => {
  const location = useLocation();
  return (
    <p>
      {label} {JSON.stringify(location.state)}
    </p>
  );
};

const renderSearch = (user = adminUser) =>
  renderPage(<HeaderPatientSearch />, {
    route: '/appointments',
    path: '/appointments',
    user,
    extraRoutes: (
      <>
        <Route path="/patients/:id" element={<Probe label="Profile page" />} />
        <Route path="/patients/new" element={<Probe label="Registration page" />} />
        <Route path="/patients" element={<Probe label="Patients list" />} />
      </>
    ),
  });

const box = () => screen.getByRole('combobox', { name: 'Find a patient' });

/** Owner's request 2026-11-23: a better search flow in the header. */
describe('<HeaderPatientSearch> — search flow', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.search).mockReset();
    forgetRecentPatients();
  });

  it('jumps to the search with / from the page, and not while typing in another field', async () => {
    renderSearch();
    expect(box()).not.toHaveFocus();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(box()).toHaveFocus();
    (box() as HTMLInputElement).blur();
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    expect(box()).toHaveFocus();
  });

  it('says it is searching while the answer is on its way, then marks the matched text', async () => {
    let answer: (v: patientsApi.Patient[]) => void = () => undefined;
    vi.mocked(patientsApi.search).mockImplementation(() => new Promise((r) => (answer = r)));
    renderSearch();
    await userEvent.type(box(), 'sar');
    expect(await screen.findByText('Searching…')).toBeInTheDocument();
    await waitFor(() => expect(patientsApi.search).toHaveBeenCalledWith('sar'));
    answer([SARA]);
    expect(await screen.findByRole('option', { name: /Sara Patient/ })).toBeInTheDocument();
    expect(screen.queryByText('Searching…')).toBeNull();
    expect(document.querySelector('mark')).toHaveTextContent('Sar');
  });

  it('offers Register new patient when nothing matches, with the typed name carried to the form', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([]);
    renderSearch();
    await userEvent.type(box(), 'Omar Khalid');
    expect(await screen.findByText('No patients found')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Register new patient' }));
    expect(await screen.findByText(/Registration page/)).toHaveTextContent('{"prefill":{"first_name":"Omar","last_name":"Khalid"}}');
  });

  it('opens the patients list on the same text with Show all results', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([SARA]);
    renderSearch();
    await userEvent.type(box(), 'Sara');
    await screen.findByRole('option', { name: /Sara Patient/ });
    await userEvent.click(screen.getByRole('button', { name: 'Show all results' }));
    expect(await screen.findByText(/Patients list/)).toHaveTextContent('{"q":"Sara"}');
  });

  it('hides Register new patient from a user who cannot register patients', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([]);
    renderSearch({ ...adminUser, permissions: ['patients:read'] });
    await userEvent.type(box(), 'zz');
    await screen.findByText('No patients found');
    expect(screen.queryByRole('button', { name: 'Register new patient' })).toBeNull();
  });

  it('lists the patients opened from a search this session when the box is empty', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([SARA]);
    const first = renderSearch();
    await userEvent.type(box(), 'Sara');
    await userEvent.click(await screen.findByRole('button', { name: /Sara Patient/ }));
    await screen.findByText(/Profile page/);
    first.unmount();

    renderSearch();
    await userEvent.click(box());
    expect(screen.getByRole('listbox', { name: 'Recently opened' })).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText(/Profile page/)).toBeInTheDocument();
  });
});

describe('prefillFromSearch', () => {
  it.each([
    ['0501234567', { phone: '0501234567' }],
    ['+966 50 123 4567', { phone: '+966 50 123 4567' }],
    ['٠٥٠١٢٣٤٥٦٧', { phone: '0501234567' }],
    ['P-00012', {}],
    ['1234', {}],
    ['Sara', { first_name: 'Sara', last_name: '' }],
    ['Sara Ali Hassan', { first_name: 'Sara', last_name: 'Ali Hassan' }],
    ['سارة علي', { first_name_ar: 'سارة', last_name_ar: 'علي' }],
    ['  ', {}],
  ])('%s', (typed, expected) => {
    expect(prefillFromSearch(typed)).toEqual(expected);
  });
});
