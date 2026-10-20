import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { BookAppointmentDialog } from '../../../components/appointments/BookAppointmentDialog';
import { WalkInCheckInDialog } from '../../../components/appointments/WalkInCheckInDialog';
import * as providersApi from '../../../api/providers';
import { adminUser, makeApiError } from '../../mocks/api';
import { renderPage } from '../../render';

vi.mock('../../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/providers')>();
  return { ...actual, list: vi.fn() };
});
// Audit A2-2: the booking dialog's Service select lists the branch's services.
vi.mock('../../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/services')>();
  return { ...actual, list: vi.fn(async () => ({ items: [] })) };
});

const receptionist = { ...adminUser, roles: ['receptionist'], permissions: adminUser.permissions.filter((p: string) => !p.startsWith('users:')) };

/** Reception walk (US-REC-03 / US-REC-04): an empty doctor list says why instead of staying silently empty. */
describe('no bookable doctor', () => {
  beforeEach(() => {
    vi.mocked(providersApi.list).mockReset();
  });

  it('booking explains the empty list and links admins to Users', () => {
    renderPage(<BookAppointmentDialog open onClose={vi.fn()} onBooked={vi.fn()} providers={[]} rooms={[]} />, { route: '/appointments', path: '/appointments' });
    expect(screen.getByText(/No doctor can be booked yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Users' })).toHaveAttribute('href', '/admin/users');
  });

  it('walk-in check-in explains the empty list; a receptionist gets no Users link', async () => {
    vi.mocked(providersApi.list).mockResolvedValue([]);
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} />, { user: receptionist as typeof adminUser });
    expect(await screen.findByText(/No doctor can be booked yet/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open Users' })).not.toBeInTheDocument();
  });

  it('walk-in check-in shows the error when the list cannot be loaded', async () => {
    vi.mocked(providersApi.list).mockRejectedValue(makeApiError(500, 'The doctor list could not be loaded'));
    renderPage(<WalkInCheckInDialog open patientId="p1" onClose={vi.fn()} onDone={vi.fn()} />);
    expect(await screen.findByText('The doctor list could not be loaded')).toBeInTheDocument();
  });
});
