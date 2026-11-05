import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DataRequests from '../../pages/DataRequests';
import * as lifecycleApi from '../../api/lifecycle';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser } from '../mocks/api';
import { visibleSections } from '../../layout/navigation';

vi.mock('../../api/lifecycle', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../api/lifecycle')>();
  return { ...original, listDataRequests: vi.fn(), getDataRequest: vi.fn(), createDataRequest: vi.fn(), updateDataRequest: vi.fn(), extendDataRequest: vi.fn(), downloadPatientRecord: vi.fn() };
});

const row = (over: Partial<lifecycleApi.DataRequest> = {}): lifecycleApi.DataRequest => ({
  id: 'r1', patient_id: null, patient_name: null, patient_name_ar: null, patient_file_number: null, requester_name: 'R. Caller', type: 'access', channel: 'phone',
  received_at: '2026-10-10', due_at: '2026-11-09', extended_at: null, extension_reason: null, status: 'received', decision_reason: null,
  notes: null, decided_at: null, created_at: '2026-10-10T09:00:00.000Z', overdue: false, days_left: 5, can_extend: true, retention_note: false,
  events: [{ action: 'created', from_status: null, to_status: 'received', reason: null, user_id: 'u1', created_at: '2026-10-10T09:00:00.000Z' }],
  ...over,
});

const manager = { ...adminUser, permissions: [...adminUser.permissions, 'data_requests:read', 'data_requests:write'] };
const render = () => renderPage(<DataRequests />, { route: '/admin/data-requests', path: '/admin/data-requests', user: manager });

/** 034 (T015; MVP v1.30 §25 L11): the register of patients' data requests. */
describe('<DataRequests>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    for (const fn of Object.values(lifecycleApi)) if (vi.isMockFunction(fn)) fn.mockReset();
    vi.mocked(lifecycleApi.listDataRequests).mockResolvedValue([row(), row({ id: 'r2', requester_name: 'Late', overdue: true, days_left: -3 })]);
    vi.mocked(lifecycleApi.getDataRequest).mockResolvedValue(row());
  });

  it('is in the Administration menu for those who can read the register', () => {
    const items = (user: typeof manager) => visibleSections((pairs) => pairs.some((pair) => user.permissions.includes(pair))).flatMap((s) => s.items.map((i) => i.to));
    expect(items(manager)).toContain('/admin/data-requests');
    expect(items({ ...manager, permissions: manager.permissions.filter((p) => !p.startsWith('data_requests')) })).not.toContain('/admin/data-requests');
  });

  it('lists requests with the soon-due and overdue flags, and filters overdue ones', async () => {
    render();
    expect(await screen.findByText('5 days left')).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Overdue only'));
    await waitFor(() => expect(lifecycleApi.listDataRequests).toHaveBeenLastCalledWith({ overdue: true }));
  });

  it('records a request from someone who is not a patient, with the erasure note', async () => {
    vi.mocked(lifecycleApi.createDataRequest).mockResolvedValue(row({ id: 'r3' }));
    render();
    await userEvent.click(await screen.findByRole('button', { name: 'Record a request' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Requester name/), 'A visitor');
    await userEvent.selectOptions(within(dialog).getByLabelText('Type'), 'erasure');
    expect(within(dialog).getByText(/Medical records are kept/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(lifecycleApi.createDataRequest).toHaveBeenCalledWith(expect.objectContaining({ requester_name: 'A visitor', type: 'erasure', patient_id: null })));
  });

  it('refuses only with a reason', async () => {
    vi.mocked(lifecycleApi.updateDataRequest).mockResolvedValue(row({ status: 'refused', decision_reason: 'Identity not confirmed', can_extend: false, days_left: null }));
    render();
    await userEvent.click((await screen.findAllByRole('button', { name: 'View' }))[0]);
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Refuse' }));
    const submit = within(dialog).getAllByRole('button', { name: 'Refuse' }).at(-1)!;
    expect(submit).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Why is it refused?'), 'Identity not confirmed');
    await userEvent.click(submit);
    await waitFor(() => expect(lifecycleApi.updateDataRequest).toHaveBeenCalledWith('r1', { status: 'refused', decision_reason: 'Identity not confirmed' }));
  });

  it('asks before closing a request as completed (it is closed for good)', async () => {
    vi.mocked(lifecycleApi.updateDataRequest).mockResolvedValue(row({ status: 'completed', can_extend: false, days_left: null }));
    render();
    await userEvent.click((await screen.findAllByRole('button', { name: 'View' }))[0]);
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Mark as completed' }));
    expect(lifecycleApi.updateDataRequest).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/closed for good/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark as completed' }));
    await waitFor(() => expect(lifecycleApi.updateDataRequest).toHaveBeenCalledWith('r1', { status: 'completed' }));
  });

  it('speaks Arabic', async () => {
    await switchLanguage('ar');
    render();
    expect(await screen.findByRole('heading', { name: 'طلبات البيانات' })).toBeInTheDocument();
  });

  it('names the patient in the page language (walk 2026-10-22: the Arabic page showed the English name)', async () => {
    vi.mocked(lifecycleApi.listDataRequests).mockResolvedValue([row({ patient_id: 'p1', patient_name: 'Sara Ali', patient_name_ar: 'سارة علي', patient_file_number: 'P-0007', requester_name: null })]);
    await switchLanguage('ar');
    render();
    expect(await screen.findByText('سارة علي · P-0007')).toBeInTheDocument();
    expect(screen.queryByText(/Sara Ali/)).toBeNull();
  });

  /** Audit CLN-11: an access request that names a patient offers the whole record; no other request does. */
  it('offers the patient record for an access request that names a patient, and downloads it', async () => {
    const saved = vi.fn();
    URL.createObjectURL = vi.fn(() => 'blob:record');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(saved);
    vi.mocked(lifecycleApi.getDataRequest).mockResolvedValue(row({ patient_id: 'p1', patient_name: 'Sara Ali', patient_file_number: 'P-0007', requester_name: null }));
    vi.mocked(lifecycleApi.downloadPatientRecord).mockResolvedValue(new Blob(['archive']));
    render();
    await userEvent.click((await screen.findAllByRole('button', { name: 'View' }))[0]);
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Download the patient record' }));
    await waitFor(() => expect(lifecycleApi.downloadPatientRecord).toHaveBeenCalledWith('r1'));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    click.mockRestore();
  });

  it('offers no record download without a named patient or for another kind of request', async () => {
    vi.mocked(lifecycleApi.getDataRequest).mockResolvedValue(row());
    render();
    await userEvent.click((await screen.findAllByRole('button', { name: 'View' }))[0]);
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('button', { name: 'Refuse' });
    expect(within(dialog).queryByRole('button', { name: 'Download the patient record' })).toBeNull();
  });
});
