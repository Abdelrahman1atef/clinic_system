import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { TimelineTab } from '../../../../components/patients/hub/TimelineTab';
import * as patientsApi from '../../../../api/patients';
import { renderPage } from '../../../render';
import { doctorUser } from '../../../mocks/api';
import { switchLanguage } from '../../../setup';

vi.mock('../../../../api/patients');

type Item = patientsApi.TimelineItemData;

const appointmentItem: Item = {
  id: 'a1', type: 'appointment', date: '2026-09-20T09:00:00.000Z', title_key: 'timeline.appointment', title_params: { number: 'APT-1', time: '09:00', type: 'follow_up' },
  status: 'scheduled', ref: { entity_type: 'appointment', id: 'a1' },
};
const visitItem = (params: Record<string, unknown> = {}): Item => ({
  id: 'e1', type: 'encounter', date: '2026-09-19T00:00:00.000Z', title_key: 'timeline.encounter', title_params: { number: 'ENC-00007', ...params }, status: 'completed',
  description: 'Pain', ref: { entity_type: 'encounter', id: 'e1' },
});
const planItem: Item = {
  id: 'tp1', type: 'treatment_plan', date: '2026-09-18T09:00:00.000Z', title_key: 'timeline.treatment_plan', title_params: { number: 'TP-00001', title: 'Full mouth plan' },
  status: 'draft', ref: { entity_type: 'treatment_plan', id: 'tp1' },
};
const perioItem: Item = {
  id: 'x1', type: 'perio_exam', date: '2026-09-17T09:00:00.000Z', title_key: 'timeline.perio_exam', title_params: { date: '2026-09-17', bop_pct: 20, sites_4mm: 5 },
  status: 'completed', ref: { entity_type: 'perio_exam', id: 'x1' },
};
const documentItem: Item = {
  id: 'd1', type: 'document', date: '2026-09-16T09:00:00.000Z', title_key: 'timeline.document', title_params: { title: 'X-ray scan' }, status: 'xray',
  ref: { entity_type: 'document', id: 'd1' },
};
const auditItem: Item = {
  id: 'l1', type: 'audit', date: '2026-09-15T09:00:00.000Z', title_key: 'timeline.audit_update', status: 'update', description: 'city', ref: { entity_type: 'audit_log', id: 'l1' },
};

const TYPES = ['appointment', 'audit', 'encounter', 'treatment_plan', 'perio_exam', 'document'];
const page = (items: Item[], next_cursor: string | null = null): patientsApi.Timeline => ({ items, types: TYPES, next_cursor });

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}{location.search}</p>;
};

const render = ({ user, ...props }: Partial<Parameters<typeof TimelineTab>[0]> & { user?: typeof doctorUser } = {}) =>
  renderPage(<TimelineTab patientId="p1" onOpenAppointment={vi.fn()} onOpenDocument={vi.fn()} {...props} />, {
    route: '/patients/p1?tab=timeline',
    path: '/patients/:id',
    ...(user ? { user } : {}),
    extraRoutes: (
      <>
        <Route path="/encounters/:id" element={<Where />} />
        <Route path="/treatment-plans/:id" element={<Where />} />
        <Route path="/patients/:patientId/perio/:examId" element={<Where />} />
      </>
    ),
  });

/** The row of the item whose title is `title`. */
const itemOf = async (title: string | RegExp) => (await screen.findByText(title)).closest('li') as HTMLElement;

/** 021 US1 (FR-008, MVP v1.16 §7 rule 11, ui §2): the timeline inside the hub — type chips, *Load more*, every item opens its source. */
describe('<TimelineTab>', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.timeline).mockReset().mockResolvedValue(page([appointmentItem, visitItem(), planItem, perioItem, documentItem, auditItem]));
  });

  it('lists the items of every type, newest first, with their status', async () => {
    render();
    expect(await screen.findByText('Appointment APT-1 at 09:00 (Follow-up)')).toBeInTheDocument();
    expect(patientsApi.timeline).toHaveBeenCalledWith('p1', { limit: 50 });
    expect(screen.getByText('Document uploaded: X-ray scan')).toBeInTheDocument();
    expect(within(await itemOf('Document uploaded: X-ray scan')).getByText('X-ray')).toBeInTheDocument();
    expect(within(await itemOf('Record updated')).queryByRole('button', { name: 'Open' })).toBeNull();
  });

  // Smoke walk 1 (pre-existing since 008): "Appointment APT-00001 at 17:00 (new)" — the time in the user's time format
  // and the type by its label.
  it("words an appointment item with the user's time format and the type's label", async () => {
    vi.mocked(patientsApi.timeline).mockResolvedValue(page([{ ...appointmentItem, title_params: { number: 'APT-00001', time: '17:00', type: 'new' } }]));
    const twelveHours = { ...doctorUser, preferences: { time_format: '12h' } };
    const first = render({ user: twelveHours });
    expect(await screen.findByText('Appointment APT-00001 at 5:00 PM (New)')).toBeInTheDocument();
    first.unmount();
    await switchLanguage('ar');
    render({ user: twelveHours });
    expect(await screen.findByText(/APT-00001.*5:00 م.*\(جديد\)/)).toBeInTheDocument();
    await switchLanguage('en');
  });

  it('names the diagnoses in a visit title, in Arabic in Arabic (017 R10)', async () => {
    vi.mocked(patientsApi.timeline).mockResolvedValue(page([visitItem({ diagnoses: 'Pulpitis, Caries', diagnoses_ar: 'التهاب اللب، تسوس' })]));
    render();
    expect(await screen.findByText(/Visit ENC-00007 . Pulpitis, Caries/)).toBeInTheDocument();
  });

  it('keeps the plain title of a visit without diagnoses, and uses the Arabic names in Arabic', async () => {
    vi.mocked(patientsApi.timeline).mockResolvedValue(page([visitItem({ diagnoses: '', diagnoses_ar: '' })]));
    const first = render();
    expect(await screen.findByText('Visit ENC-00007')).toBeInTheDocument();
    first.unmount();
    await switchLanguage('ar');
    vi.mocked(patientsApi.timeline).mockResolvedValue(page([visitItem({ diagnoses: 'Pulpitis, Caries', diagnoses_ar: 'التهاب اللب، تسوس' })]));
    render();
    expect(await screen.findByText(/التهاب اللب، تسوس/)).toBeInTheDocument();
  });

  it('filters by type with chips and goes back to every type', async () => {
    const user = userEvent.setup();
    render();
    await screen.findByText('Appointment APT-1 at 09:00 (Follow-up)');
    await user.click(screen.getByRole('button', { name: 'Appointments' }));
    await waitFor(() => expect(patientsApi.timeline).toHaveBeenLastCalledWith('p1', { types: ['appointment'], limit: 50 }));
    expect(screen.getByRole('button', { name: 'Appointments' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Documents' }));
    await waitFor(() => expect(patientsApi.timeline).toHaveBeenLastCalledWith('p1', { types: ['appointment', 'document'], limit: 50 }));
    await user.click(screen.getByRole('button', { name: 'All types' }));
    await waitFor(() => expect(patientsApi.timeline).toHaveBeenLastCalledWith('p1', { limit: 50 }));
  });

  it('loads more with the cursor, appending the next page, until there is none', async () => {
    const user = userEvent.setup();
    vi.mocked(patientsApi.timeline)
      .mockResolvedValueOnce(page([appointmentItem], 'cursor-1'))
      .mockResolvedValueOnce(page([{ ...auditItem, id: 'l2', ref: { entity_type: 'audit_log', id: 'l2' } }], null));
    render();
    await screen.findByText('Appointment APT-1 at 09:00 (Follow-up)');
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Record updated')).toBeInTheDocument();
    expect(patientsApi.timeline).toHaveBeenLastCalledWith('p1', { limit: 50, before: 'cursor-1' });
    expect(screen.getByText('Appointment APT-1 at 09:00 (Follow-up)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('opens an appointment item in the appointment dialog and a document in the viewer', async () => {
    const user = userEvent.setup();
    const onOpenAppointment = vi.fn();
    const onOpenDocument = vi.fn();
    render({ onOpenAppointment, onOpenDocument });
    await user.click(within(await itemOf('Appointment APT-1 at 09:00 (Follow-up)')).getByRole('button', { name: 'Open' }));
    expect(onOpenAppointment).toHaveBeenCalledWith('a1');
    await user.click(within(await itemOf('Document uploaded: X-ray scan')).getByRole('button', { name: 'Open' }));
    expect(onOpenDocument).toHaveBeenCalledWith('d1');
  });

  it('keeps another provider\'s appointment as history for a doctor with own scope, without offering to open it (021 US3)', async () => {
    const user = userEvent.setup();
    const onOpenAppointment = vi.fn();
    const own = { ...appointmentItem, id: 'a2', title_params: { number: 'APT-2', time: '10:00', type: 'new' }, actor: { id: doctorUser.id, name: 'Dina Doctor' }, ref: { entity_type: 'appointment', id: 'a2' } };
    const foreign = { ...appointmentItem, actor: { id: 'u9', name: 'Omar Ortho' } };
    vi.mocked(patientsApi.timeline).mockResolvedValue(page([own, foreign]));
    render({ onOpenAppointment, user: doctorUser });
    expect(within(await itemOf('Appointment APT-1 at 09:00 (Follow-up)')).queryByRole('button', { name: 'Open' })).toBeNull();
    await user.click(within(await itemOf('Appointment APT-2 at 10:00 (New)')).getByRole('button', { name: 'Open' }));
    expect(onOpenAppointment).toHaveBeenCalledWith('a2');
  });

  it('lists another provider\'s visit for a doctor with own scope without opening it; their own and an open visit open (audit AUD-20)', async () => {
    const user = userEvent.setup();
    const foreign = { ...visitItem(), actor: { id: 'u9', name: 'Omar Ortho' } };
    const own = { ...visitItem({ number: 'ENC-00008' }), id: 'e2', actor: { id: doctorUser.id, name: 'Dina Doctor' }, ref: { entity_type: 'encounter', id: 'e2' } };
    const open = { ...visitItem({ number: 'ENC-00009' }), id: 'e3', status: 'in_progress', actor: { id: 'u9', name: 'Omar Ortho' }, ref: { entity_type: 'encounter', id: 'e3' } };
    vi.mocked(patientsApi.timeline).mockResolvedValue(page([foreign, own, open]));
    render({ user: doctorUser });
    expect(within(await itemOf(/ENC-00007/)).queryByRole('button', { name: 'Open' })).toBeNull();
    expect(within(await itemOf(/ENC-00009/)).getByRole('button', { name: 'Open' })).toBeInTheDocument();
    await user.click(within(await itemOf(/ENC-00008/)).getByRole('button', { name: 'Open' }));
    expect(await screen.findByText('target /encounters/e2?from=timeline')).toBeInTheDocument();
  });

  it.each([
    ['Visit ENC-00007', 'target /encounters/e1?from=timeline'],
    ['Treatment plan TP-00001 - Full mouth plan', 'target /treatment-plans/tp1?from=timeline'],
    [/^Periodontal exam 2026-09-17/, 'target /patients/p1/perio/x1?from=timeline'],
  ])('opens %s at its source', async (title, target) => {
    const user = userEvent.setup();
    render();
    await user.click(within(await itemOf(title)).getByRole('button', { name: 'Open' }));
    expect(await screen.findByText(target)).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    vi.mocked(patientsApi.timeline).mockResolvedValue(page([]));
    render();
    expect(await screen.findByText('No timeline events')).toBeInTheDocument();
  });
});
