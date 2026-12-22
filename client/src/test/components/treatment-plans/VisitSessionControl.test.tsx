import type { ComponentProps } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VisitSessionControl } from '../../../components/treatment-plans/VisitSessionControl';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import * as encountersApi from '../../../api/encounters';
import { ToastProvider } from '../../../components/ui/Toast';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser, makeApiError } from '../../mocks/api';

vi.mock('../../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/treatment-plans')>();
  return { ...actual, get: vi.fn(), listForPatient: vi.fn() };
});
vi.mock('../../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/encounters')>();
  return { ...actual, setTreatmentPlan: vi.fn() };
});

const summary = (over: Partial<treatmentPlansApi.PlanSummary> = {}) =>
  ({ id: 'tp1', plan_number: 'TP-00001', title: 'Crowns', status: 'accepted', ...over }) as treatmentPlansApi.PlanSummary;

const detail = (over: Partial<treatmentPlansApi.PlanDetail> = {}) =>
  ({
    id: 'tp1', plan_number: 'TP-00001', title: 'Crowns', status: 'accepted', sessions_total: 3,
    sessions: [{ number: 1, state: 'completed', appointment: null, encounter: { id: 'e1', encounter_number: 'ENC-1', status: 'in_progress' }, provider: null, procedures: [] }],
    ...over,
  }) as unknown as treatmentPlansApi.PlanDetail;

const renderControl = (over: Partial<ComponentProps<typeof VisitSessionControl>> = {}) =>
  renderPage(
    <ToastProvider>
    <VisitSessionControl
      encounterId="e1"
      patientId="p1"
      planId={null}
      canChange
      plans={[summary()]}
      onChanged={vi.fn()}
      expectedUpdatedAt="2026-10-04T09:00:00.000Z"
      onStale={vi.fn()}
      {...over}
    />
    </ToastProvider>,
    { route: '/x', path: '/x', user: adminUser },
  );

/**
 * Audit CLN-04 / T127 (#146): the visit's treatment-plan link is a write on the visit, so it names the version it was made from and a
 * refusal because someone else changed the visit is handed to the page (the reload), never a toast over a stale version.
 */
describe('<VisitSessionControl>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(treatmentPlansApi.get).mockReset().mockResolvedValue(detail());
    vi.mocked(encountersApi.setTreatmentPlan).mockReset();
  });

  it('links the visit to a plan at the version the page read', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    vi.mocked(encountersApi.setTreatmentPlan).mockResolvedValue({ id: 'e1', treatment_plan_id: 'tp1' } as never);
    renderControl({ onChanged });

    await user.click(await screen.findByRole('button', { name: 'Session of TP-00001' }));
    await waitFor(() => expect(encountersApi.setTreatmentPlan).toHaveBeenCalledWith('e1', 'tp1', '2026-10-04T09:00:00.000Z'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('hands a stale refusal to the page instead of showing a toast, and changes nothing', async () => {
    const user = userEvent.setup();
    const onStale = vi.fn();
    const onChanged = vi.fn();
    vi.mocked(encountersApi.setTreatmentPlan).mockRejectedValue(makeApiError(409, 'This record was changed by someone else', {}, { code: 'stale_write' }));
    renderControl({ onStale, onChanged });

    await user.click(await screen.findByRole('button', { name: 'Session of TP-00001' }));
    await waitFor(() => expect(onStale).toHaveBeenCalled());
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('unlinks at the version too, and a refusal that is not stale still shows its message', async () => {
    const user = userEvent.setup();
    const onStale = vi.fn();
    vi.mocked(encountersApi.setTreatmentPlan).mockRejectedValueOnce(makeApiError(409, 'This visit has work of that plan'));
    renderControl({ planId: 'tp1', onStale });

    await user.click(await screen.findByRole('button', { name: 'Not a session' }));
    await waitFor(() => expect(encountersApi.setTreatmentPlan).toHaveBeenCalledWith('e1', null, '2026-10-04T09:00:00.000Z'));
    expect(await screen.findByText('This visit has work of that plan')).toBeInTheDocument();
    expect(onStale).not.toHaveBeenCalled();
  });
});
