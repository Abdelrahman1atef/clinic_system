import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlanTeethDialog from '../../../components/treatment-plans/PlanTeethDialog';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import * as servicesApi from '../../../api/services';
import { ToastProvider } from '../../../components/ui/Toast';
import { toothFor } from '../dental/fixtures';

vi.mock('../../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/treatment-plans')>();
  return { ...actual, create: vi.fn(), addPhase: vi.fn(), addItemsForTeeth: vi.fn(), listForPatient: vi.fn(), get: vi.fn() };
});
vi.mock('../../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/services')>();
  return { ...actual, list: vi.fn() };
});

const service: servicesApi.Service = { id: 's1', name: 'Fissure sealant', duration: 20, default_price: '60.00', status: 'active', dental_kind: 'sealant' };

const draftPlan = (over: Partial<treatmentPlansApi.PlanSummary> = {}): treatmentPlansApi.PlanSummary => ({
  id: 'p1', plan_number: 'TP-00001', title: 'Existing draft', status: 'draft',
  patient: { id: 'pt1', first_name: 'Sara', last_name: 'Ali', patient_number: 'P-00001' },
  provider: { id: 'u1', first_name: 'Dina', last_name: 'Doctor' },
  progress: { completed: 0, total: 0 },
  created_at: '2026-01-01T00:00:00.000Z', presented_at: null, accepted_at: null, completed_at: null, cancelled_at: null, amends_plan_id: null,
  total_estimated: '0.00', total_discount: '0.00', total_final: '0.00',
  ...over,
});

const teeth = [toothFor(2), toothFor(3)];

const renderDialog = (onSaved = vi.fn(), onClose = vi.fn()) => {
  render(
    <ToastProvider>
      <PlanTeethDialog open patientId="pt1" teeth={teeth} onClose={onClose} onSaved={onSaved} />
    </ToastProvider>,
  );
  return { onSaved, onClose };
};

describe('<PlanTeethDialog> (011 US7, T063/T064)', () => {
  beforeEach(() => {
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [draftPlan()], total: 1, skip: 0, take: 20 });
    vi.mocked(treatmentPlansApi.get).mockReset().mockResolvedValue({} as never);
    vi.mocked(treatmentPlansApi.create).mockReset();
    vi.mocked(treatmentPlansApi.addPhase).mockReset();
    vi.mocked(treatmentPlansApi.addItemsForTeeth).mockReset();
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [service] });
  });

  it('chains create plan -> add phase -> addItemsForTeeth for a new plan and a new phase', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.create).mockResolvedValue({ id: 'newplan' } as treatmentPlansApi.PlanDetail);
    vi.mocked(treatmentPlansApi.addPhase).mockResolvedValue({ id: 'newphase' } as treatmentPlansApi.TreatmentPhase);
    vi.mocked(treatmentPlansApi.addItemsForTeeth).mockResolvedValue({} as treatmentPlansApi.PlanDetail);
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    const { onSaved } = renderDialog();

    await screen.findByLabelText(/New plan title/);
    await user.type(screen.getByLabelText(/New plan title/), 'My new plan');
    await user.type(screen.getByLabelText(/New phase name/), 'Phase 1');
    await user.selectOptions(screen.getByLabelText(/Service/), 's1');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(treatmentPlansApi.create).toHaveBeenCalledWith({ patient_id: 'pt1', title: 'My new plan' }));
    expect(treatmentPlansApi.addPhase).toHaveBeenCalledWith('newplan', { name: 'Phase 1' });
    expect(treatmentPlansApi.addItemsForTeeth).toHaveBeenCalledWith('newphase', expect.objectContaining({ service_id: 's1', tooth_numbers: [2, 3] }));
    expect(onSaved).toHaveBeenCalled();
  });

  it('sends the visit on a plan it creates when given an encounterId (018)', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.create).mockResolvedValue({ id: 'newplan' } as treatmentPlansApi.PlanDetail);
    vi.mocked(treatmentPlansApi.addPhase).mockResolvedValue({ id: 'newphase' } as treatmentPlansApi.TreatmentPhase);
    vi.mocked(treatmentPlansApi.addItemsForTeeth).mockResolvedValue({} as treatmentPlansApi.PlanDetail);
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    render(
      <ToastProvider>
        <PlanTeethDialog open patientId="pt1" teeth={teeth} encounterId="e1" onClose={vi.fn()} onSaved={vi.fn()} />
      </ToastProvider>,
    );
    await user.type(await screen.findByLabelText(/New plan title/), 'From visit');
    await user.type(screen.getByLabelText(/New phase name/), 'Phase 1');
    await user.selectOptions(screen.getByLabelText(/Service/), 's1');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(treatmentPlansApi.create).toHaveBeenCalledWith({ patient_id: 'pt1', title: 'From visit', encounter_id: 'e1' }));
  });

  it('uses an existing draft plan when chosen', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue({ phases: [{ id: 'ph1', phase_number: 1, name: 'Phase A' }] } as unknown as treatmentPlansApi.PlanDetail);
    vi.mocked(treatmentPlansApi.addItemsForTeeth).mockResolvedValue({} as treatmentPlansApi.PlanDetail);
    renderDialog();

    await screen.findByLabelText('Plan');
    await user.selectOptions(screen.getByLabelText('Plan'), 'p1');
    await screen.findByText('1. Phase A');
    await user.selectOptions(screen.getByLabelText('Phase'), 'ph1');
    await user.selectOptions(screen.getByLabelText(/Service/), 's1');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(treatmentPlansApi.addItemsForTeeth).toHaveBeenCalledWith('ph1', expect.objectContaining({ service_id: 's1' })));
    expect(treatmentPlansApi.create).not.toHaveBeenCalled();
  });

  it('keeps the dialog open on a failed bulk call, and a retry calls create/addPhase once in total', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.create).mockResolvedValue({ id: 'newplan' } as treatmentPlansApi.PlanDetail);
    vi.mocked(treatmentPlansApi.addPhase).mockResolvedValue({ id: 'newphase' } as treatmentPlansApi.TreatmentPhase);
    vi.mocked(treatmentPlansApi.addItemsForTeeth)
      .mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 400 }))
      .mockResolvedValueOnce({} as treatmentPlansApi.PlanDetail);
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    const { onSaved } = renderDialog();

    await screen.findByLabelText(/New plan title/);
    await user.type(screen.getByLabelText(/New plan title/), 'Retry plan');
    await user.type(screen.getByLabelText(/New phase name/), 'Retry phase');
    await user.selectOptions(screen.getByLabelText(/Service/), 's1');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(treatmentPlansApi.addItemsForTeeth).toHaveBeenCalledTimes(1));
    expect(onSaved).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(treatmentPlansApi.addItemsForTeeth).toHaveBeenCalledTimes(2));
    expect(treatmentPlansApi.create).toHaveBeenCalledTimes(1);
    expect(treatmentPlansApi.addPhase).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalled();
  });

  it("preselects the patient's only draft plan and its last phase (014 S011-5)", async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue({
      phases: [
        { id: 'ph2', phase_number: 2, name: 'Phase B', sort_order: 2 },
        { id: 'ph1', phase_number: 1, name: 'Phase A', sort_order: 1 },
      ],
    } as unknown as treatmentPlansApi.PlanDetail);
    vi.mocked(treatmentPlansApi.addItemsForTeeth).mockResolvedValue({} as treatmentPlansApi.PlanDetail);
    renderDialog();
    await waitFor(() => expect(screen.getByLabelText('Plan')).toHaveValue('p1'));
    await waitFor(() => expect(screen.getByLabelText('Phase')).toHaveValue('ph2'));
    await user.selectOptions(screen.getByLabelText(/Service/), 's1');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(treatmentPlansApi.addItemsForTeeth).toHaveBeenCalledWith('ph2', expect.objectContaining({ service_id: 's1' })));
  });

  it('keeps New plan when there are several drafts (014 S011-5)', async () => {
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [draftPlan(), { ...draftPlan(), id: 'p2', plan_number: 'TP-00002' }], total: 2, skip: 0, take: 20 });
    renderDialog();
    await screen.findByRole('option', { name: /TP-00002/ });
    expect(screen.getByLabelText('Plan')).toHaveValue('__new__');
  });
});
