import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminBranchSettings from '../../pages/AdminBranchSettings';
import * as branchesApi from '../../api/branches';
import * as usersApi from '../../api/users';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { adminUser, doctorUser, makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';
import { chooseTime } from '../timeField';

// Network functions mocked; the pure branchName helper stays real (013 B006-5).
vi.mock('../../api/branches', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/branches')>();
  return Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, typeof value === 'function' && key !== 'branchName' ? vi.fn() : value]));
});

vi.mock('../../api/users', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../api/users')>(),
  list: vi.fn(),
}));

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

/** Owner 2026-10-23: each time of a range sits in its own <bdi>; match an element by its text and those of its <bdi> children. */
const timeText = (expected: string | RegExp) => (_: string, el: Element | null) => {
  if (!el || !Array.from(el.children).some((c) => c.tagName === 'BDI')) return false;
  const own = Array.from(el.childNodes)
    .filter((n) => n.nodeType === Node.TEXT_NODE || (n as Element).tagName === 'BDI')
    .map((n) => n.textContent)
    .join('');
  return typeof expected === 'string' ? own === expected : expected.test(own);
};

const renderSettings = (user?: typeof doctorUser) =>
  renderPage(<ToastProvider><AdminBranchSettings /></ToastProvider>, { route: '/admin/branch', path: '/admin/branch', ...(user ? { user } : {}) });

describe('<AdminBranchSettings>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(usersApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(branchesApi.list).mockReset().mockResolvedValue([main, north]);
    vi.mocked(branchesApi.listRooms).mockReset().mockResolvedValue(rooms);
    vi.mocked(branchesApi.listWorkingHours).mockReset().mockResolvedValue(hours);
    vi.mocked(branchesApi.listHolidays).mockReset().mockResolvedValue(holidays);
    vi.mocked(branchesApi.createRoom).mockReset();
    vi.mocked(branchesApi.createWorkingHours).mockReset();
    vi.mocked(branchesApi.createHoliday).mockReset();
    vi.mocked(branchesApi.removeHoliday).mockReset();
    vi.mocked(branchesApi.update).mockReset();
    vi.mocked(branchesApi.updateRoom).mockReset();
    vi.mocked(branchesApi.removeRoom).mockReset();
    vi.mocked(branchesApi.updateWorkingHours).mockReset();
    vi.mocked(branchesApi.copyWorkingHours).mockReset();
    vi.mocked(branchesApi.createHolidayRange).mockReset();
    vi.mocked(branchesApi.copyHolidays).mockReset();
  });

  it('shows branches, rooms, the weekly hours and holidays of the current branch', async () => {
    renderSettings();
    expect(await screen.findByRole('button', { name: 'Riyadh Branch' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText('Main')).toBeInTheDocument();
    expect(await screen.findByText('Chair 1')).toBeInTheDocument();
    expect(screen.getByText('Maintenance')).toBeInTheDocument();
    expect(screen.getByText(timeText('09:00–13:00'))).toBeInTheDocument();
    expect(screen.getByText(timeText(/break 11:00–11:30/))).toBeInTheDocument();
    expect(screen.getAllByText('Closed')).toHaveLength(6);
    expect(screen.getByText('National Day')).toBeInTheDocument();
    expect(branchesApi.listRooms).toHaveBeenCalledWith('br1', false);
  });

  it('shows default and additional assignments as the selected branch changes', async () => {
    vi.mocked(usersApi.list).mockResolvedValue([{
      id: 'u1', email: 'nour@example.test', first_name: 'Nour', last_name: 'Ali',
      branch_id: 'br1', branch_ids: ['br1', 'br2'], is_provider: false, status: 'active',
      created_at: '', roles: [{ id: 'r1', name: 'Receptionist', slug: 'receptionist' }],
    }]);
    renderSettings({ ...adminUser, permissions: ['branches:read', 'users:read'] });
    expect(await screen.findByText('Nour Ali')).toBeVisible();
    expect(screen.getByText('Default branch')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Edit details' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'North' }));
    expect(await screen.findByText('Additional branch')).toBeVisible();
    expect(screen.queryByText('Default branch')).toBeNull();
  });

  it('suggests the selected branch and saves it through the existing staff editor', async () => {
    const member: usersApi.User = {
      id: 'u1', email: 'nour@example.test', first_name: 'Nour', last_name: 'Ali',
      branch_id: 'br1', branch_ids: ['br1'], is_provider: false, status: 'active', created_at: '', roles: [],
    };
    const assigned = { ...member, branch_ids: ['br1', 'br2'] };
    vi.mocked(usersApi.list).mockResolvedValue([member]);
    const update = vi.spyOn(usersApi, 'update').mockImplementation(async () => {
      vi.mocked(usersApi.list).mockResolvedValue([assigned]);
      return assigned;
    });

    renderSettings({ ...adminUser, permissions: ['branches:read', 'users:read', 'users:write'] });
    await userEvent.click(await screen.findByRole('button', { name: 'North' }));
    await userEvent.selectOptions(await screen.findByLabelText('Choose employee'), member.id);
    await userEvent.click(screen.getByRole('button', { name: 'Manage assignment' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('checkbox', { name: 'North' })).toBeChecked());
    expect(update).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Additional branch')).toBeVisible();
    expect(update).toHaveBeenCalledWith(member.id, { branch_ids: ['br1', 'br2'] });
    update.mockRestore();
  });

  it('shows working-hours pills in 12-hour time by default and 24-hour when set', async () => {
    const twelve = renderSettings({ ...doctorUser, preferences: {} });
    expect(await screen.findByText(timeText('9:00 AM–1:00 PM'))).toBeInTheDocument();
    expect(screen.getByText(timeText('4:00 PM–8:00 PM'))).toBeInTheDocument();
    twelve.unmount();
    renderSettings({ ...doctorUser, preferences: { time_format: '24h' } });
    expect(await screen.findByText(timeText('09:00–13:00'))).toBeInTheDocument();
  });

  it('owner 2026-10-23: a range follows the page direction with each time isolated (Arabic ص / م read in order)', async () => {
    renderSettings({ ...doctorUser, preferences: {} });
    const pill = (await screen.findByText(timeText('9:00 AM–1:00 PM'))).closest('span.rounded-pill') as HTMLElement;
    expect(pill).not.toHaveAttribute('dir');
    expect(Array.from(pill.querySelectorAll('bdi')).map((b) => b.textContent).slice(0, 2)).toEqual(['9:00 AM', '1:00 PM']);
  });

  // Codex 62206e3 (master): the Arabic check, editable and read-only — rewritten for the shared TimeRange (each time isolated,
  // the range follows the page direction so the start sits on the right in Arabic).
  it.each([true, false])('isolates Arabic working-hours endpoints when editable=%s', async (editable) => {
    await switchLanguage('ar');
    renderSettings({ ...(editable ? adminUser : doctorUser), preferences: {} });
    const start = await screen.findByText('9:00 ص');
    const end = screen.getByText('1:00 م');
    expect(start.tagName).toBe('BDI');
    expect(end.tagName).toBe('BDI');
    expect(start.parentElement).toBe(end.parentElement);
    expect(start.closest('[dir="ltr"]')).toBeNull();
    expect(start.parentElement).toHaveTextContent('9:00 ص–1:00 م');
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

  it('#1196: loads the branch printed identity, and sends a cleared field as null', async () => {
    vi.mocked(branchesApi.list).mockResolvedValue([
      { ...main, license_number: 'LIC-9', tax_id: '300', payment_instructions: 'Pay at the desk', payment_instructions_ar: 'ادفع', address_ar: 'شارع الرياض' },
      north,
    ]);
    vi.mocked(branchesApi.update).mockResolvedValue(main);
    renderSettings();
    await screen.findByText('Chair 1');
    // One Edit per branch in the list; the first is the main branch, whose row carries the values below.
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const dialog = await screen.findByRole('dialog');
    // A field the dialog cannot show is a field the next save wipes: the row's values have to come back with it.
    expect(within(dialog).getByLabelText('Licence number')).toHaveValue('LIC-9');
    expect(within(dialog).getByLabelText('Payment instructions (Arabic)')).toHaveValue('ادفع');
    await userEvent.clear(within(dialog).getByLabelText('Payment instructions'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(branchesApi.update).toHaveBeenCalledWith('br1', expect.objectContaining({
      license_number: 'LIC-9', tax_id: '300', payment_instructions: null, payment_instructions_ar: 'ادفع', address_ar: 'شارع الرياض',
    })));
  });

  it('#1196: clearing the city and the phone sends null, so the field really clears', async () => {
    // Both are printed (the prescription's branch line and the visit documents' letterhead), so clearing them is a behaviour change that has to be
    // pinned rather than assumed: `undefined` would leave the old value in place and the document would keep printing it.
    vi.mocked(branchesApi.list).mockResolvedValue([{ ...main, city: 'Riyadh', phone: '0112223333' }, north]);
    vi.mocked(branchesApi.update).mockResolvedValue(main);
    renderSettings();
    await screen.findByText('Chair 1');
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const dialog = await screen.findByRole('dialog');
    await userEvent.clear(within(dialog).getByLabelText('City'));
    await userEvent.clear(within(dialog).getByLabelText('Phone'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(branchesApi.update).toHaveBeenCalledWith('br1', expect.objectContaining({ city: null, phone: null })));
  });

  it('#1196: clear, save, reopen - the cleared field comes back empty and the rest survive', async () => {
    const withIdentity = { ...main, license_number: 'LIC-9', payment_instructions: 'Pay at the desk' };
    const cleared = { ...withIdentity, payment_instructions: null };
    // The first load carries the value; the reload after the save carries the cleared row, which is what the list really returns.
    vi.mocked(branchesApi.list).mockResolvedValueOnce([withIdentity, north]).mockResolvedValue([cleared, north]);
    vi.mocked(branchesApi.update).mockResolvedValue(cleared);
    renderSettings();
    await screen.findByText('Chair 1');
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const dialog = await screen.findByRole('dialog');
    await userEvent.clear(within(dialog).getByLabelText('Payment instructions'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(branchesApi.update).toHaveBeenCalled());

    // The round trip a person actually does: reopen after the save and the cleared field is empty, the licence intact.
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const reopened = await screen.findByRole('dialog');
    expect(within(reopened).getByLabelText('Payment instructions')).toHaveValue('');
    expect(within(reopened).getByLabelText('Licence number')).toHaveValue('LIC-9');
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
    // 014 S006-6: the branch row picks the managed branch.
    await userEvent.click(screen.getByRole('button', { name: 'North' }));
    await waitFor(() => expect(branchesApi.listRooms).toHaveBeenLastCalledWith('br2', false));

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
    expect(screen.getAllByText('فرع الرياض').length).toBeGreaterThan(0);
    expect(await screen.findByText('صيانة')).toBeInTheDocument();
    expect(screen.getByText('الأحد')).toBeInTheDocument();
  });

  // ---- 013 US9 ------------------------------------------------------------------------------------
  it('keeps the delete dialog open and shows why a delete failed (B006-1)', async () => {
    vi.mocked(branchesApi.removeHoliday).mockRejectedValue(makeApiError(404, 'Holiday not found'));
    renderSettings();
    await screen.findByText('National Day');
    await userEvent.click(screen.getByRole('button', { name: 'Delete: National Day' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await within(dialog).findByText('Holiday not found')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('lists upcoming holidays first, soonest first, then past ones (B006-2)', async () => {
    vi.mocked(branchesApi.listHolidays).mockResolvedValue([
      { id: 'old', branch_id: 'br1', name: 'Old closure', date: '2020-01-01T00:00:00.000Z', is_recurring: false, notes: null },
      { id: 'far', branch_id: 'br1', name: 'Far future', date: '2099-01-01T00:00:00.000Z', is_recurring: false, notes: null },
      { id: 'nd', branch_id: 'br1', name: 'National Day', date: '2019-09-23T00:00:00.000Z', is_recurring: true, notes: null },
    ]);
    renderSettings();
    await screen.findByText('Far future');
    const names = screen.getAllByText(/Old closure|Far future|National Day/).map((el) => el.textContent?.replace('Past', '').trim());
    expect(names).toEqual(['National Day', 'Far future', 'Old closure']);
    expect(within(screen.getByText('Old closure').closest('tr')!).getByText('Past')).toBeInTheDocument();
  });

  it('shows inactive rooms on request and reactivates one (B006-3)', async () => {
    vi.mocked(branchesApi.listRooms).mockImplementation(async (_id, includeInactive) =>
      includeInactive ? [...rooms, { id: 'rX', branch_id: 'br1', name: 'Old chair', code: 'S1', type: 'exam', capacity: 1, status: 'inactive', notes: null }] : rooms,
    );
    vi.mocked(branchesApi.updateRoom).mockResolvedValue({ ...rooms[0], id: 'rX', status: 'active' });
    renderSettings();
    await screen.findByText('Chair 1');
    await userEvent.click(screen.getByLabelText('Show inactive'));
    await waitFor(() => expect(branchesApi.listRooms).toHaveBeenLastCalledWith('br1', true));
    const row = (await screen.findByText('Old chair')).closest('tr')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Reactivate' }));
    await waitFor(() => expect(branchesApi.updateRoom).toHaveBeenCalledWith('rX', { status: 'active' }));
    expect(await screen.findByText('Room reactivated')).toBeInTheDocument();
  });

  it('locks the main flag of the main branch (B006-4)', async () => {
    renderSettings();
    await screen.findByText('Chair 1');
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const dialog = await screen.findByRole('dialog');
    const box = within(dialog).getByLabelText(/Make this the main branch/);
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(within(dialog).getByText(/To change it, make another branch the main branch/)).toBeInTheDocument();
  });

  it('names branches in Arabic in the rows and card titles (B006-5)', async () => {
    await switchLanguage('ar');
    renderSettings();
    expect(await screen.findByRole('button', { name: 'فرع الرياض' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'North' })).toBeInTheDocument();
    expect((await screen.findAllByText(/— فرع الرياض/)).length).toBeGreaterThan(0);
  });

  // ---- 014 US5 (S006-6) ------------------------------------------------------------------------------------
  it('switches the managed branch with one click on its row and names it in the card titles', async () => {
    renderSettings();
    await screen.findByText('Chair 1');
    expect(screen.getByRole('button', { name: 'Riyadh Branch' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText('Rooms — Riyadh Branch')).toBeInTheDocument();
    await userEvent.click(screen.getByText('NORTH'));
    await waitFor(() => expect(branchesApi.listRooms).toHaveBeenLastCalledWith('br2', false));
    expect(await screen.findByText('Rooms — North')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'North' })).toHaveAttribute('aria-current', 'true');
    expect(screen.queryByLabelText('Branch to configure')).toBeNull();
  });

  it('keeps old branch controls out of view while switching and ignores a late response', async () => {
    let finishNorth!: (value: branchesApi.Room[]) => void;
    const northRequest = new Promise<branchesApi.Room[]>((resolve) => { finishNorth = resolve; });
    vi.mocked(branchesApi.listRooms).mockImplementation((id) =>
      id === 'br2' ? northRequest : Promise.resolve(rooms));
    renderSettings();
    await screen.findByText('Chair 1');
    await userEvent.click(screen.getByRole('button', { name: 'North' }));
    expect(screen.queryByText('Chair 1')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add room' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Riyadh Branch' }));
    finishNorth([{ ...rooms[0], id: 'north-room', name: 'North chair', branch_id: 'br2' }]);
    expect(await screen.findByText('Chair 1')).toBeInTheDocument();
    expect(screen.queryByText('North chair')).not.toBeInTheDocument();
  });

  it('opens the branch the Finish setup list names, at the section it lacks (§5 SR10)', async () => {
    const scrolled = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled(this.id);
    };
    try {
      renderPage(<ToastProvider><AdminBranchSettings /></ToastProvider>, { route: '/admin/branch?branch=br2#hours', path: '/admin/branch' });
      expect(await screen.findByText('Rooms — North')).toBeInTheDocument();
      expect(branchesApi.listRooms).toHaveBeenLastCalledWith('br2', false);
      await waitFor(() => expect(scrolled).toHaveBeenCalledWith('hours'));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  // ---- 014 US6 (S006-5, S006-4a) — series entry -----------------------------------------------------------
  it('adds rooms in a series with the next name and code filled in', async () => {
    vi.mocked(branchesApi.createRoom).mockImplementation(async (_b, input) => ({ ...rooms[0], id: `r-${input.name}`, name: input.name, code: input.code ?? null }));
    renderSettings();
    await screen.findByText('Chair 1');
    await userEvent.click(screen.getByRole('button', { name: 'Add room' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Room name/), 'Chair 2');
    await userEvent.type(within(dialog).getByLabelText(/^Code/), 'C-09');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(branchesApi.createRoom).toHaveBeenCalledWith('br1', expect.objectContaining({ name: 'Chair 2', code: 'C-09' })));
    expect(within(dialog).getByLabelText(/Room name/)).toHaveValue('Chair 3');
    expect(within(dialog).getByLabelText(/^Code/)).toHaveValue('C-10');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(branchesApi.createRoom).toHaveBeenLastCalledWith('br1', expect.objectContaining({ name: 'Chair 3', code: 'C-10' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps the values and the dialog when a series save is refused', async () => {
    vi.mocked(branchesApi.createRoom).mockRejectedValue(makeApiError(409, 'A room with this code already exists in the branch'));
    renderSettings();
    await screen.findByText('Chair 1');
    await userEvent.click(screen.getByRole('button', { name: 'Add room' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Room name/), 'Chair 2');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save and add another' }));
    expect(await within(dialog).findByText(/already exists/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Room name/)).toHaveValue('Chair 2');
  });

  it('adds holidays in a series, keeping Repeats yearly', async () => {
    vi.mocked(branchesApi.createHoliday).mockResolvedValue({ ...holidays[0], id: 'd2' });
    renderSettings();
    await screen.findByText('National Day');
    await userEvent.click(screen.getByRole('button', { name: 'Add holiday' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Holiday name/), 'Eid day 1');
    await userEvent.type(within(dialog).getByLabelText(/^Date/), '2027-03-20');
    await userEvent.click(within(dialog).getByLabelText(/Repeats yearly/));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(branchesApi.createHoliday).toHaveBeenCalledWith('br1', { name: 'Eid day 1', date: '2027-03-20', is_recurring: true }));
    expect(within(dialog).getByLabelText(/Holiday name/)).toHaveValue('');
    expect(within(dialog).getByLabelText(/Repeats yearly/)).toBeChecked();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  // ---- 015 US5 (S006-1…S006-4b) — set up a branch in a few steps ----------------------------------------------
  describe('branch setup shortcuts (015 US5)', () => {
    const same = (id: string, day: number): branchesApi.WorkingHours => ({ id, branch_id: 'br1', day_of_week: day, start_time: '16:00', end_time: '21:00', is_open: true, break_start: null, break_end: null });

    it('edits a range from its pill and repeats it on matching days only when ticked (S006-2)', async () => {
      vi.mocked(branchesApi.listWorkingHours).mockResolvedValue([...hours, same('m1', 1), same('m2', 2)]);
      vi.mocked(branchesApi.updateWorkingHours).mockResolvedValue({ ...hours[1], end_time: '22:00' });
      renderSettings();
      await screen.findByText('Chair 1');
      await userEvent.click(screen.getByRole('button', { name: 'Edit hours: Sunday 16:00–20:00' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveAccessibleName('Edit hours — Sunday');
      // no other day has 16:00–20:00 — the checkbox is hidden
      expect(within(dialog).queryByLabelText(/Apply to every day with this range/)).toBeNull();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      await userEvent.click(screen.getByRole('button', { name: 'Edit hours: Monday 16:00–21:00' }));
      const monday = await screen.findByRole('dialog');
      await chooseTime(within(monday).getByLabelText(/Closes/), '22:00');
      await userEvent.click(within(monday).getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(branchesApi.updateWorkingHours).toHaveBeenCalledTimes(1));
      expect(vi.mocked(branchesApi.updateWorkingHours).mock.calls[0]).toEqual(['m1', { start_time: '16:00', end_time: '22:00', break_start: null, break_end: null }]);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

      await userEvent.click(screen.getByRole('button', { name: 'Edit hours: Tuesday 16:00–21:00' }));
      const tuesday = await screen.findByRole('dialog');
      await userEvent.click(within(tuesday).getByLabelText(/Apply to every day with this range/));
      await userEvent.click(within(tuesday).getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(branchesApi.updateWorkingHours).toHaveBeenCalledTimes(2));
      expect(vi.mocked(branchesApi.updateWorkingHours).mock.calls[1]).toEqual(['m2', { start_time: '16:00', end_time: '21:00', break_start: null, break_end: null, apply_to_matching: true }]);
    });

    it('shows a refused edit inline in the dialog', async () => {
      vi.mocked(branchesApi.updateWorkingHours).mockRejectedValue(makeApiError(400, 'Validation failed', { end_time: 'Closing time must be after opening time' }));
      renderSettings();
      await screen.findByText('Chair 1');
      await userEvent.click(screen.getByRole('button', { name: 'Edit hours: Sunday 09:00–13:00' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
      expect(await within(dialog).findByText(/Closing time must be after/)).toBeInTheDocument();
      expect(within(dialog).getByLabelText(/Closes/)).toHaveAttribute('aria-invalid', 'true');
    });

    it('copies a day to the chosen days, each showing what it has now (S006-1)', async () => {
      const copied = [...hours, same('m1', 1), same('m2', 2)];
      vi.mocked(branchesApi.listWorkingHours).mockResolvedValue([...hours, same('m1', 1)]);
      vi.mocked(branchesApi.copyWorkingHours).mockResolvedValue(copied);
      renderSettings();
      await screen.findByText('Chair 1');
      // a day without ranges has nothing to copy
      expect(screen.getAllByRole('button', { name: /^Copy to other days:/ })).toHaveLength(2);
      await userEvent.click(screen.getByRole('button', { name: 'Copy to other days: Sunday' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/Their current hours are replaced/)).toBeInTheDocument();
      expect(within(dialog).queryByRole('button', { name: /^Sunday/ })).toBeNull();
      expect(within(dialog).getByRole('button', { name: /^Monday.*16:00\s*–\s*21:00/ })).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: /^Tuesday.*Closed/ })).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: /^Monday/ }));
      await userEvent.click(within(dialog).getByRole('button', { name: /^Tuesday/ }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Copy' }));
      await waitFor(() => expect(branchesApi.copyWorkingHours).toHaveBeenCalledWith('br1', 0, [1, 2]));
      expect(await screen.findByText('Hours copied')).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('keeps Copy off until a target day is chosen and shows a server refusal', async () => {
      vi.mocked(branchesApi.copyWorkingHours).mockRejectedValue(makeApiError(422, 'The day you are copying from has no opening hours'));
      renderSettings();
      await screen.findByText('Chair 1');
      await userEvent.click(screen.getByRole('button', { name: 'Copy to other days: Sunday' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByRole('button', { name: 'Copy' })).toBeDisabled();
      await userEvent.click(within(dialog).getByRole('button', { name: /^Monday/ }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Copy' }));
      expect(await within(dialog).findByText(/no opening hours/)).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('saves a holiday range through the range route and a single date through the old one (S006-3)', async () => {
      vi.mocked(branchesApi.createHolidayRange).mockResolvedValue([]);
      vi.mocked(branchesApi.createHoliday).mockResolvedValue({ ...holidays[0], id: 'd2' });
      renderSettings();
      await screen.findByText('National Day');
      await userEvent.click(screen.getByRole('button', { name: 'Add holiday' }));
      let dialog = await screen.findByRole('dialog');
      await userEvent.type(within(dialog).getByLabelText(/Holiday name/), 'Eid');
      await userEvent.type(within(dialog).getByLabelText(/^Date/), '2027-03-20');
      await userEvent.type(within(dialog).getByLabelText(/^To/), '2027-03-23');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(branchesApi.createHolidayRange).toHaveBeenCalledWith('br1', { name: 'Eid', date: '2027-03-20', end_date: '2027-03-23', is_recurring: false }));
      expect(branchesApi.createHoliday).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

      await userEvent.click(screen.getByRole('button', { name: 'Add holiday' }));
      dialog = await screen.findByRole('dialog');
      await userEvent.type(within(dialog).getByLabelText(/Holiday name/), 'Founders');
      await userEvent.type(within(dialog).getByLabelText(/^Date/), '2027-05-01');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(branchesApi.createHoliday).toHaveBeenCalledWith('br1', { name: 'Founders', date: '2027-05-01', is_recurring: false }));
      expect(branchesApi.createHolidayRange).toHaveBeenCalledTimes(1);
    });

    it('names the clashing dates on the To field and keeps the dialog', async () => {
      vi.mocked(branchesApi.createHolidayRange).mockRejectedValue(makeApiError(409, 'Some days in this range already have a holiday', {}, { dates: ['2027-03-21', '2027-03-22'] }));
      renderSettings();
      await screen.findByText('National Day');
      await userEvent.click(screen.getByRole('button', { name: 'Add holiday' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.type(within(dialog).getByLabelText(/Holiday name/), 'Eid');
      await userEvent.type(within(dialog).getByLabelText(/^Date/), '2027-03-20');
      await userEvent.type(within(dialog).getByLabelText(/^To/), '2027-03-23');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
      expect(await within(dialog).findByText(/Already a holiday on:.*21.*22/)).toBeInTheDocument();
      expect(within(dialog).getByLabelText(/^To/)).toHaveAttribute('aria-invalid', 'true');
      expect(within(dialog).getByLabelText(/Holiday name/)).toHaveValue('Eid');
    });

    it('shows a range refusal on the To field and still supports Save and add another for a range', async () => {
      vi.mocked(branchesApi.createHolidayRange).mockRejectedValueOnce(makeApiError(422, 'The end date must be on or after the start date', { end_date: 'The end date must be on or after the start date' }));
      vi.mocked(branchesApi.createHolidayRange).mockResolvedValue([]);
      renderSettings();
      await screen.findByText('National Day');
      await userEvent.click(screen.getByRole('button', { name: 'Add holiday' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.type(within(dialog).getByLabelText(/Holiday name/), 'Eid');
      await userEvent.type(within(dialog).getByLabelText(/^Date/), '2027-03-20');
      await userEvent.type(within(dialog).getByLabelText(/^To/), '2027-03-10');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save and add another' }));
      expect((await within(dialog).findAllByText(/end date must be on or after/)).length).toBeGreaterThan(0);
      expect(within(dialog).getByLabelText(/^To/)).toHaveAttribute('aria-invalid', 'true');
      await userEvent.clear(within(dialog).getByLabelText(/^To/));
      await userEvent.type(within(dialog).getByLabelText(/^To/), '2027-03-23');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save and add another' }));
      await waitFor(() => expect(branchesApi.createHolidayRange).toHaveBeenCalledTimes(2));
      expect(within(dialog).getByLabelText(/Holiday name/)).toHaveValue('');
      expect(within(dialog).getByLabelText(/^To/)).toHaveValue('');
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('copies holidays from another branch and reports what was created and skipped (S006-4b)', async () => {
      vi.mocked(branchesApi.copyHolidays).mockResolvedValue({ created: [holidays[0], { ...holidays[0], id: 'd9' }], skipped: ['2027-01-01'] });
      renderSettings();
      await screen.findByText('National Day');
      await userEvent.click(screen.getByRole('button', { name: 'Copy holidays from…' }));
      const dialog = await screen.findByRole('dialog');
      // only the other branches are offered
      const select = within(dialog).getByLabelText(/Copy from branch/);
      expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['North']);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Copy' }));
      await waitFor(() => expect(branchesApi.copyHolidays).toHaveBeenCalledWith('br1', 'br2'));
      expect(await screen.findByText('2 holidays copied, 1 already there')).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('hides Copy holidays with a single branch and every new control from a reader', async () => {
      vi.mocked(branchesApi.list).mockResolvedValue([main]);
      const { unmount } = renderSettings();
      await screen.findByText('National Day');
      expect(screen.queryByRole('button', { name: 'Copy holidays from…' })).toBeNull();
      unmount();
      vi.mocked(branchesApi.list).mockResolvedValue([main, north]);
      renderSettings(doctorUser);
      await screen.findByText('National Day');
      expect(screen.queryByRole('button', { name: 'Copy holidays from…' })).toBeNull();
      expect(screen.queryByRole('button', { name: /^Copy to other days/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /^Edit hours/ })).toBeNull();
    });
  });

  // 041 (MVP v1.40 §8 rule 26; spec US5): how *Call patient* reaches the waiting room — the Owner's choice per branch.
  describe('Calling patients', () => {
    it('offers the three call modes and saves the chosen one for the branch', async () => {
      const user = userEvent.setup();
      vi.mocked(branchesApi.update).mockResolvedValue({ ...main, call_mode: 'display' });
      vi.mocked(branchesApi.listDisplays).mockResolvedValue([]);
      renderSettings();
      const card = await screen.findByRole('region', { name: 'Calling patients' });
      expect(within(card).getByRole('radio', { name: /^Table only/ })).toHaveAttribute('aria-checked', 'true');
      await user.click(within(card).getByRole('radio', { name: /^Table, sound and waiting-hall screen/ }));
      await waitFor(() => expect(branchesApi.update).toHaveBeenCalledWith('br1', { call_mode: 'display' }));
      // 044 (audit TEN-01): the hall screen opens with a link made here — no staff session on the TV.
      expect(await within(card).findByRole('region', { name: 'Hall screens' })).toBeInTheDocument();
      expect(within(card).getByRole('button', { name: 'Add screen' })).toBeInTheDocument();
      expect(within(card).queryByRole('link', { name: /waiting-hall screen/ })).toBeNull();
    });

    it('is read-only for a user who may not change the branch', async () => {
      renderSettings(doctorUser);
      const card = await screen.findByRole('region', { name: 'Calling patients' });
      expect(within(card).getByRole('radio', { name: /^Table only/ })).toBeDisabled();
    });
  });
});
