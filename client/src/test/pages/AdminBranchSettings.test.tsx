import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminBranchSettings from '../../pages/AdminBranchSettings';
import * as branchesApi from '../../api/branches';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { doctorUser, makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/branches');

const main: branchesApi.Branch = { id: 'br1', organization_id: 'org1', name: 'Riyadh Branch', name_ar: 'فرع الرياض', code: 'RUH-01', address: null, city: 'Riyadh', country: 'SA', phone: null, email: null, is_main: true, status: 'active' };
const north: branchesApi.Branch = { ...main, id: 'br2', name: 'North', name_ar: null, code: 'NORTH', is_main: false, city: null };
const rooms: branchesApi.Room[] = [
  { id: 'r1', branch_id: 'br1', name: 'Chair 1', code: 'C1', type: 'exam', capacity: 1, status: 'active', notes: null },
  { id: 'r2', branch_id: 'br1', name: 'Surgery', code: null, type: 'procedure', capacity: 2, status: 'maintenance', notes: null },
];
const hours: branchesApi.WorkingHours[] = [
  { id: 'h1', branch_id: 'br1', day_of_week: 0, start_time: '09:00', end_time: '13:00', is_open: true, break_start: '11:00', break_end: '11:30' },
  { id: 'h2', branch_id: 'br1', day_of_week: 0, start_time: '16:00', end_time: '20:00', is_open: true, break_start: null, break_end: null },
];
const holidays: branchesApi.Holiday[] = [{ id: 'd1', branch_id: 'br1', name: 'National Day', date: '2026-09-23T00:00:00.000Z', is_recurring: true, notes: null }];

const renderSettings = (user?: typeof doctorUser) =>
  renderPage(<ToastProvider><AdminBranchSettings /></ToastProvider>, { route: '/admin/branch', path: '/admin/branch', ...(user ? { user } : {}) });

describe('<AdminBranchSettings>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(branchesApi.list).mockReset().mockResolvedValue([main, north]);
    vi.mocked(branchesApi.listRooms).mockReset().mockResolvedValue(rooms);
    vi.mocked(branchesApi.listWorkingHours).mockReset().mockResolvedValue(hours);
    vi.mocked(branchesApi.listHolidays).mockReset().mockResolvedValue(holidays);
    vi.mocked(branchesApi.createRoom).mockReset();
    vi.mocked(branchesApi.createWorkingHours).mockReset();
    vi.mocked(branchesApi.createHoliday).mockReset();
    vi.mocked(branchesApi.removeHoliday).mockReset();
    vi.mocked(branchesApi.update).mockReset();
  });

  it('shows branches, rooms, the weekly hours and holidays of the current branch', async () => {
    renderSettings();
    expect(await screen.findByText('Riyadh Branch')).toBeInTheDocument();
    expect(screen.getByText('Main')).toBeInTheDocument();
    expect(await screen.findByText('Chair 1')).toBeInTheDocument();
    expect(screen.getByText('Maintenance')).toBeInTheDocument();
    expect(screen.getByText('09:00–13:00')).toBeInTheDocument();
    expect(screen.getByText(/break 11:00–11:30/)).toBeInTheDocument();
    expect(screen.getAllByText('Closed')).toHaveLength(6);
    expect(screen.getByText('National Day')).toBeInTheDocument();
    expect(branchesApi.listRooms).toHaveBeenCalledWith('br1');
  });

  it('creates a room from the modal', async () => {
    vi.mocked(branchesApi.createRoom).mockResolvedValue({ ...rooms[0], id: 'r3', name: 'Chair 2' });
    renderSettings();
    await screen.findByText('Chair 1');
    await userEvent.click(screen.getByRole('button', { name: 'Add room' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Room name/), 'Chair 2');
    await userEvent.selectOptions(within(dialog).getByLabelText(/^Type/), 'general');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(branchesApi.createRoom).toHaveBeenCalledWith('br1', expect.objectContaining({ name: 'Chair 2', type: 'general', capacity: 1, status: 'active' })));
    expect(await screen.findByText('Room created')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('adds a working-hours range and shows the server overlap error inline', async () => {
    vi.mocked(branchesApi.createWorkingHours).mockRejectedValueOnce(makeApiError(400, 'Validation failed', { start_time: 'This range overlaps an existing range on the same day' }));
    renderSettings();
    await screen.findByText('Chair 1');
    await userEvent.click(screen.getByRole('button', { name: 'Add hours: Sunday' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName('Add hours — Sunday');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(branchesApi.createWorkingHours).toHaveBeenCalledWith('br1', { day_of_week: 0, start_time: '09:00', end_time: '17:00', break_start: undefined, break_end: undefined }));
    expect(await within(dialog).findByText(/overlaps an existing range/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Opens/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('adds a holiday and deletes one after confirmation', async () => {
    vi.mocked(branchesApi.createHoliday).mockResolvedValue({ ...holidays[0], id: 'd2', name: 'Eid', date: '2027-03-20T00:00:00.000Z' });
    vi.mocked(branchesApi.removeHoliday).mockResolvedValue(holidays[0]);
    renderSettings();
    await screen.findByText('National Day');
    await userEvent.click(screen.getByRole('button', { name: 'Add holiday' }));
    let dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Holiday name/), 'Eid');
    await userEvent.type(within(dialog).getByLabelText(/^Date/), '2027-03-20');
    await userEvent.click(within(dialog).getByLabelText(/Repeats yearly/));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(branchesApi.createHoliday).toHaveBeenCalledWith('br1', { name: 'Eid', date: '2027-03-20', is_recurring: true }));
    expect(await screen.findByText('Holiday added')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Delete: National Day' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Remove "National Day"?')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(branchesApi.removeHoliday).toHaveBeenCalledWith('d1'));
    expect(await screen.findByText('Holiday removed')).toBeInTheDocument();
  });

  it('switches branch and edits a branch with the main flag', async () => {
    vi.mocked(branchesApi.update).mockResolvedValue({ ...north, is_main: true });
    renderSettings();
    await screen.findByText('Chair 1');
    await userEvent.selectOptions(screen.getByLabelText('Branch to configure'), 'br2');
    await waitFor(() => expect(branchesApi.listRooms).toHaveBeenLastCalledWith('br2'));

    const editButtons = screen.getAllByRole('button', { name: 'Edit' });
    await userEvent.click(editButtons[1]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Branch name/)).toHaveValue('North');
    await userEvent.click(within(dialog).getByLabelText(/Make this the main branch/));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(branchesApi.update).toHaveBeenCalledWith('br2', expect.objectContaining({ name: 'North', code: 'NORTH', is_main: true })));
    expect(await screen.findByText('Branch saved')).toBeInTheDocument();
  });

  it('hides every write control from a reader', async () => {
    renderSettings(doctorUser);
    await screen.findByText('Chair 1');
    expect(screen.queryByRole('button', { name: 'Add room' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add branch' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add hours/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderSettings();
    expect(await screen.findByRole('heading', { level: 1, name: /إعدادات الفرع/ })).toBeInTheDocument();
    expect(screen.getByText('فرع الرياض')).toBeInTheDocument();
    expect(await screen.findByText('صيانة')).toBeInTheDocument();
    expect(screen.getByText('الأحد')).toBeInTheDocument();
  });
});
