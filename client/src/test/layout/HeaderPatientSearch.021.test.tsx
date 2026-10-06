import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HeaderPatientSearch from '../../layout/HeaderPatientSearch';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { adminUser } from '../mocks/api';

vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, search: vi.fn() };
});

const patient = (id: string, first: string, extra: Partial<patientsApi.Patient> = {}) =>
  ({ id, patient_number: `P-0000${id}`, first_name: first, last_name: 'Patient', phone: `+96650000000${id}`, status: 'active', ...extra }) as patientsApi.Patient;

const renderSearch = () => renderPage(<HeaderPatientSearch />, { route: '/appointments', path: '/appointments', user: adminUser });

/** 021 US21 (FR-128–FR-130, §7 rule 14): the header search's results carry the new identifiers — age, national ID
 * and (through `ImageAvatar`) the photo. */
describe('<HeaderPatientSearch> — 021 US21 result fields', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.search).mockReset();
  });

  it('shows the age next to the name when the server gives one', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([patient('1', 'Sara', { age: 34 })]);
    renderSearch();
    await userEvent.type(screen.getByRole('combobox', { name: 'Find a patient' }), 'Sa');
    expect(await screen.findByText('34y')).toBeInTheDocument();
  });

  it('shows the national ID under the number and phone when there is one', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([patient('1', 'Sara', { national_id: '1099988877' })]);
    renderSearch();
    await userEvent.type(screen.getByRole('combobox', { name: 'Find a patient' }), 'Sa');
    expect(await screen.findByText('ID 1099988877')).toBeInTheDocument();
  });

  it('omits the age and national ID rows when the server gives none', async () => {
    vi.mocked(patientsApi.search).mockResolvedValue([patient('1', 'Sara')]);
    renderSearch();
    await userEvent.type(screen.getByRole('combobox', { name: 'Find a patient' }), 'Sa');
    await screen.findByRole('option', { name: /Sara Patient/ });
    expect(screen.queryByText(/^ID /)).toBeNull();
    expect(screen.queryByText(/y$/)).toBeNull();
  });
});
