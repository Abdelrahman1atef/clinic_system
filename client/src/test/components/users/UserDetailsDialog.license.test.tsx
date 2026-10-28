import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UserDetailsDialog from '../../../components/users/UserDetailsDialog';
import * as usersApi from '../../../api/users';
import * as branchesApi from '../../../api/branches';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/users');
vi.mock('../../../api/branches');

const MAIN = '11111111-1111-4111-8111-111111111111';
const branch = { id: MAIN, name: 'Main', name_ar: null, organization_id: 'org1', status: 'active' } as unknown as branchesApi.Branch;
const doctor: usersApi.User = {
  id: 'u2', email: 'dina@clinic.com', first_name: 'Dina', last_name: 'Doctor', branch_id: MAIN, branch_ids: [MAIN], is_provider: true, status: 'active',
  created_at: '2026-10-01T00:00:00.000Z', roles: [{ id: 'r2', name: 'Doctor', slug: 'doctor' }],
};

/** 053 (MVP v1.51 §6, §28 RX3): a provider's specialty and licence number, edited in the staff details. */
describe('<UserDetailsDialog> licence and specialty', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(branchesApi.list).mockResolvedValue([branch]);
    vi.mocked(branchesApi.listRooms).mockResolvedValue([]);
    vi.mocked(usersApi.update).mockReset().mockResolvedValue(doctor);
  });

  it('says why a provider needs the licence, and sends only the changed specialty and licence', async () => {
    const user = userEvent.setup();
    renderPage(<UserDetailsDialog user={doctor} onClose={() => undefined} onSaved={() => undefined} />);
    const licence = await screen.findByLabelText(/^Licence number/);
    expect(licence).toHaveAccessibleDescription(/needs it to issue prescriptions/);
    await user.type(screen.getByLabelText(/^Specialty/), 'Endodontics');
    await user.type(licence, 'SCFHS-12345');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(usersApi.update).toHaveBeenCalledWith('u2', { specialty: 'Endodontics', license_number: 'SCFHS-12345' }));
  });

  it('clears a licence as none', async () => {
    const withLicence = { ...doctor, license_number: 'SCFHS-12345' } as usersApi.User;
    const user = userEvent.setup();
    renderPage(<UserDetailsDialog user={withLicence} onClose={() => undefined} onSaved={() => undefined} />);
    const licence = await screen.findByLabelText(/^Licence number/);
    expect(licence).toHaveValue('SCFHS-12345');
    await user.clear(licence);
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(usersApi.update).toHaveBeenCalledWith('u2', { license_number: null }));
  });
});
