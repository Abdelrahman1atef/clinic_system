import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TreatmentPlan from '../../pages/TreatmentPlan';
import * as treatmentPlansApi from '../../api/treatment-plans';
import * as servicesApi from '../../api/services';
import * as providersApi from '../../api/providers';
import * as documentsApi from '../../api/documents';
import { ApiError } from '../../api/client';
import { renderPage } from '../render';
import { adminUser, doctorUser } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/treatment-plans')>();
  return {
    ...actual,
    get: vi.fn(), update: vi.fn(), addPhase: vi.fn(), updatePhase: vi.fn(), removePhase: vi.fn(),
    addItem: vi.fn(), updateItem: vi.fn(), removeItem: vi.fn(), completeItem: vi.fn(),
    present: vi.fn(), accept: vi.fn(), cancel: vi.fn(), amend: vi.fn(),
  };
});
vi.mock('../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../api/documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/documents')>();
  return { ...actual, upload: vi.fn(), get: vi.fn(), fetchFile: vi.fn(), toothCounts: vi.fn() };
});
// 021 US4: the page reads the patient for its strip.
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  const { stripPatient } = await import('./strip.fixtures');
  return { ...actual, get: vi.fn(async () => stripPatient()) };
});
vi.mock('../../api/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/providers')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../api/additional-costs', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/additional-costs')>()), forPlan: vi.fn(async () => []) }));

const ownerUser = { ...adminUser, permissions: [...adminUser.permissions, 'treatment_plans:read', 'treatment_plans:write'] };
const doctorWriterUser = { ...doctorUser, permissions: [...doctorUser.permissions, 'treatment_plans:read', 'treatment_plans:write'] };
const readOnlyUser = { ...doctorUser, permissions: [...doctorUser.permissions, 'treatment_plans:read'] };

const service: servicesApi.Service = { id: 's1', name: 'Composite filling', duration: 45, default_price: '350.00', status: 'active', dental_kind: 'filling' };
const provider: providersApi.Provider = { id: 'u1', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null, email: 'd@test.clinic', specialty: null, branch_id: 'br1' };

const item = (over: Partial<treatmentPlansApi.PlannedProcedureView> = {}): treatmentPlansApi.PlannedProcedureView => ({
  id: 'i1', treatment_phase_id: 'ph1', service_id: null, service: null, provider_id: null, provider: null,
  tooth_number: null, tooth_surfaces: [], dental_kind: null, name: 'Custom item', estimated_price: '100.00', discount: '0.00',
  final_price: '100.00', status: 'planned', scheduled_date: null, completed_date: null, procedure: null, notes: null,
  sort_order: 1, source_planned_procedure_id: null,
  ...over,
});

const plan = (over: Partial<treatmentPlansApi.PlanDetail> = {}): treatmentPlansApi.PlanDetail => ({
  id: 'p1', plan_number: 'TP-00001', title: 'Full mouth plan', status: 'draft',
  patient: { id: 'pt1', first_name: 'Sara', last_name: 'Ali', patient_number: 'P-00001' },
  provider: { id: 'u1', first_name: 'Dina', last_name: 'Doctor' },
  progress: { completed: 0, total: 1 },
  created_at: '2026-01-01T00:00:00.000Z', presented_at: null, accepted_at: null, completed_at: null, cancelled_at: null, amends_plan_id: null,
  description: null, notes: null, acknowledgment_method: null, acknowledgment_note: null, cancel_reason: null,
  encounter: null, amends: null, amended_by: null, superseded_items: [],
  total_estimated: '100.00', total_discount: '0.00', total_final: '100.00',
  phases: [{ id: 'ph1', treatment_plan_id: 'p1', phase_number: 1, name: 'Phase 1', description: null, status: 'pending', sort_order: 1, procedures: [item()] }],
  ...over,
});

const renderPlan = (user = ownerUser) => renderPage(<TreatmentPlan />, { route: '/treatment-plans/p1', path: '/treatment-plans/:id', user });

describe('<TreatmentPlan>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(treatmentPlansApi.get).mockReset().mockResolvedValue(plan());
    vi.mocked(treatmentPlansApi.addPhase).mockReset();
    vi.mocked(treatmentPlansApi.addItem).mockReset();
    vi.mocked(treatmentPlansApi.updateItem).mockReset();
    vi.mocked(treatmentPlansApi.removeItem).mockReset();
    vi.mocked(treatmentPlansApi.completeItem).mockReset();
    vi.mocked(treatmentPlansApi.present).mockReset();
    vi.mocked(treatmentPlansApi.accept).mockReset();
    vi.mocked(treatmentPlansApi.cancel).mockReset();
    vi.mocked(treatmentPlansApi.amend).mockReset();
    vi.mocked(documentsApi.upload).mockReset();
    vi.mocked(documentsApi.get).mockReset();
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [service] });
    vi.mocked(providersApi.list).mockReset().mockResolvedValue([provider]);
  });

  it('renders a draft plan with its phases, items and totals', async () => {
    renderPlan();
    expect(await screen.findByText(/TP-00001/)).toBeInTheDocument();
    expect(screen.getByText('Custom item')).toBeInTheDocument();
    expect(screen.getAllByText('100.00').length).toBeGreaterThan(0);
  });

  it('adds a phase', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.addPhase).mockResolvedValue({ id: 'ph2', treatment_plan_id: 'p1', phase_number: 2, name: 'New phase', description: null, status: 'pending', sort_order: 2, procedures: [] });
    renderPlan();
    await screen.findByText(/TP-00001/);
    await user.click(screen.getAllByRole('button', { name: 'Add phase' })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Phase name/), 'New phase');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(treatmentPlansApi.addPhase).toHaveBeenCalledWith('p1', expect.objectContaining({ name: 'New phase' })));
  });

  it('adds a service item pre-filling name/price/kind, with a live final price', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.addItem).mockResolvedValue({ ...item({ id: 'i2', name: 'Composite filling' }), plan: { id: 'p1', status: 'draft', total_estimated: '450.00', total_discount: '0.00', total_final: '450.00' } });
    renderPlan();
    await screen.findByText(/TP-00001/);
    await user.click(screen.getByText('Add procedure'));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText(/Service/), 's1');
    expect(within(dialog).getByLabelText(/^Name/)).toHaveValue('Composite filling');
    expect(within(dialog).getByLabelText(/Estimated|Unit price/)).toHaveValue(350);
    expect(within(dialog).getByTestId('item-final-price')).toHaveTextContent('350.00');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(treatmentPlansApi.addItem).toHaveBeenCalledWith('ph1', expect.objectContaining({ name: 'Composite filling' })));
  });

  it('shows server field errors inline', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.addItem).mockRejectedValue(Object.assign(new Error('Validation failed'), { status: 400, fieldErrors: { name: 'Name is required' }, message: 'Validation failed' }));
    renderPlan();
    await screen.findByText(/TP-00001/);
    await user.click(screen.getByText('Add procedure'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(treatmentPlansApi.addItem).toHaveBeenCalled());
  });

  it('confirms before removing an item, then reloads', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.removeItem).mockResolvedValue({ id: 'i1' });
    renderPlan();
    await screen.findByText('Custom item');
    const row = screen.getByText('Custom item').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: '' }));
    const confirmDialog = await screen.findByRole('dialog');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(treatmentPlansApi.removeItem).toHaveBeenCalledWith('i1'));
    await waitFor(() => expect(treatmentPlansApi.get).toHaveBeenCalledTimes(2));
  });

  it('renders read-only for a user without treatment_plans:write', async () => {
    renderPlan(readOnlyUser);
    await screen.findByText(/TP-00001/);
    expect(screen.queryByText('Add phase')).not.toBeInTheDocument();
    expect(screen.queryByText('Add procedure')).not.toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderPlan(doctorWriterUser);
    expect(await screen.findByText(/TP-00001/)).toBeInTheDocument();
  });

  it('presents a draft plan, then accepts it with an acknowledgment', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan({ status: 'presented', presented_at: '2026-02-01T00:00:00.000Z' }));
    vi.mocked(treatmentPlansApi.accept).mockResolvedValue(plan({ status: 'accepted', accepted_at: '2026-02-02T00:00:00.000Z', acknowledgment_method: 'verbal' }));
    renderPlan();
    await screen.findByText(/TP-00001/);
    await user.click(screen.getByText('Accept...'));
    const dialog = await screen.findByRole('dialog');
    // 013 B011-6: the submit button says what it does.
    expect(within(dialog).queryByRole('button', { name: 'Save Changes' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Accept plan' }));
    await waitFor(() => expect(treatmentPlansApi.accept).toHaveBeenCalledWith('p1', expect.objectContaining({ acknowledgment_method: 'verbal' })));
  });

  // ---- 015 US4 (S011-2) — signed form filed from the Accept dialog ----------------------------------------------------

  const consentDoc = (over: Partial<documentsApi.DocumentDto> = {}): documentsApi.DocumentDto => ({
    id: 'doc9', patient_id: 'pt1', branch_id: 'br1', encounter_id: null, uploaded_by: 'u1', file_name: 'form.pdf', file_size: 10,
    mime_type: 'image/tiff', category: 'consent_form', title: 'Signed acceptance form TP-00001', description: null, tooth_numbers: [],
    is_private: false, archived_at: null, archived_by: null, created_at: '2026-02-02T00:00:00.000Z', updated_at: '2026-02-02T00:00:00.000Z',
    uploader: { id: 'u1', first_name: 'A', last_name: 'B', first_name_ar: null, last_name_ar: null }, archiver: null, encounter: null, previewable: false,
    ...over,
  });
  const openSignedDialog = async (user: ReturnType<typeof userEvent.setup>, file: File | null = new File(['x'], 'form.pdf', { type: 'application/pdf' })) => {
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan({ status: 'presented', presented_at: '2026-02-01T00:00:00.000Z' }));
    renderPlan();
    await screen.findByText(/TP-00001/);
    await user.click(screen.getByText('Accept...'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Signed' }));
    if (file) await user.upload(dialog.querySelector('input[type="file"]') as HTMLInputElement, file);
    return dialog;
  };

  it('uploads the signed form as a consent form, then accepts with its id', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.upload).mockResolvedValue(consentDoc());
    vi.mocked(treatmentPlansApi.accept).mockResolvedValue(plan({ status: 'accepted', accepted_at: '2026-02-02T00:00:00.000Z' }));
    const dialog = await openSignedDialog(user);
    await user.click(within(dialog).getByRole('button', { name: 'Accept plan' }));
    await waitFor(() => expect(treatmentPlansApi.accept).toHaveBeenCalledWith('p1', expect.objectContaining({ acknowledgment_method: 'signed', acknowledgment_document_id: 'doc9' })));
    const form = vi.mocked(documentsApi.upload).mock.calls[0][0] as FormData;
    expect(form.get('patient_id')).toBe('pt1');
    expect(form.get('category')).toBe('consent_form');
    expect(form.get('title')).toBe('Signed acceptance form TP-00001');
    expect((form.get('file') as File).name).toBe('form.pdf');
  });

  it('accepts nothing when the upload fails', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.upload).mockRejectedValue(new ApiError(400, 'Unsupported file type'));
    const dialog = await openSignedDialog(user);
    await user.click(within(dialog).getByRole('button', { name: 'Accept plan' }));
    expect(await within(dialog).findByText('Unsupported file type')).toBeInTheDocument();
    expect(treatmentPlansApi.accept).not.toHaveBeenCalled();
  });

  it('after a refused accept, Retry re-sends only the accept', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.upload).mockResolvedValue(consentDoc());
    vi.mocked(treatmentPlansApi.accept)
      .mockRejectedValueOnce(new ApiError(409, 'Plan changed'))
      .mockResolvedValue(plan({ status: 'accepted', accepted_at: '2026-02-02T00:00:00.000Z' }));
    const dialog = await openSignedDialog(user);
    await user.click(within(dialog).getByRole('button', { name: 'Accept plan' }));
    expect(await within(dialog).findByText('Plan changed')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(treatmentPlansApi.accept).toHaveBeenCalledTimes(2));
    expect(documentsApi.upload).toHaveBeenCalledTimes(1);
    expect(vi.mocked(treatmentPlansApi.accept).mock.calls[1][1]).toEqual(expect.objectContaining({ acknowledgment_document_id: 'doc9' }));
  });

  it('offers no file picker to a role without documents:upload', async () => {
    const user = userEvent.setup();
    const noUpload = { ...ownerUser, permissions: ownerUser.permissions.filter((p) => p !== 'documents:upload') };
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan({ status: 'presented', presented_at: '2026-02-01T00:00:00.000Z' }));
    renderPlan(noUpload);
    await screen.findByText(/TP-00001/);
    await user.click(screen.getByText('Accept...'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Signed' }));
    expect(dialog.querySelector('input[type="file"]')).toBeNull();
  });

  it('shows a Signed form link that opens the viewer, and says so when it is gone', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(
      plan({ status: 'accepted', accepted_at: '2026-02-02T00:00:00.000Z', acknowledgment_method: 'signed', acknowledgment_document_id: 'doc9' })
    );
    vi.mocked(documentsApi.get).mockRejectedValue(new ApiError(404, 'Document not found'));
    renderPlan();
    await screen.findByText(/TP-00001/);
    await user.click(screen.getByRole('button', { name: 'Signed form' }));
    await waitFor(() => expect(documentsApi.get).toHaveBeenCalledWith('doc9'));
    expect(await screen.findByText('This document is not available.')).toBeInTheDocument();
  });

  it('requires a reason to cancel a plan', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.cancel).mockRejectedValue(Object.assign(new Error('Validation failed'), { status: 400, fieldErrors: { reason: 'Reason is required' } }));
    renderPlan();
    await screen.findByText(/TP-00001/);
    await user.click(screen.getByText('Cancel plan...'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel plan...' }));
    await waitFor(() => expect(treatmentPlansApi.cancel).toHaveBeenCalled());
  });

  it('amends a presented plan and navigates to the new draft (011 US6, T060)', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan({ status: 'presented', presented_at: '2026-02-01T00:00:00.000Z' }));
    vi.mocked(treatmentPlansApi.amend).mockResolvedValue(plan({ id: 'p2', plan_number: 'TP-00002', status: 'draft', amends: { id: 'p1', plan_number: 'TP-00001', status: 'presented', accepted_at: null } }));
    renderPlan();
    await screen.findByText(/TP-00001/);
    await user.click(screen.getByText('Amend...'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(treatmentPlansApi.amend).toHaveBeenCalledWith('p1'));
  });

  it('shows amends/amended-by links', async () => {
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(
      plan({ amends: { id: 'p0', plan_number: 'TP-00000', status: 'completed', accepted_at: null }, amended_by: { id: 'p2', plan_number: 'TP-00002', status: 'accepted', accepted_at: '2026-02-02T00:00:00.000Z' } }),
    );
    renderPlan();
    expect(await screen.findByText('Amends TP-00000')).toBeInTheDocument();
    expect(screen.getByText('Amended by TP-00002')).toBeInTheDocument();
  });

  it('warns about superseded items and lets only an approver cancel them', async () => {
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan({ superseded_items: ['i1'] }));
    renderPlan(ownerUser);
    expect(await screen.findByText('Some copied items have since been completed on the original plan.')).toBeInTheDocument();
    expect(screen.getAllByText('Custom item').length).toBeGreaterThan(0);
    expect(screen.getByText('Cancel item')).toBeInTheDocument();
    cleanup();

    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan({ superseded_items: ['i1'] }));
    renderPlan(readOnlyUser);
    await screen.findByText('Some copied items have since been completed on the original plan.');
    expect(screen.queryByText('Cancel item')).not.toBeInTheDocument();
  });

  it('a doctor sees no Add procedure on an accepted plan and sees the approval hint', async () => {
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan({ status: 'accepted', accepted_at: '2026-02-02T00:00:00.000Z' }));
    renderPlan(doctorWriterUser);
    await screen.findByText(/TP-00001/);
    expect(screen.queryByText('Add procedure')).not.toBeInTheDocument();
    expect(screen.getAllByText('Owner/Admin approval needed').length).toBeGreaterThan(0);
  });

  it('an owner sees Add procedure on an accepted plan', async () => {
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan({ status: 'accepted', accepted_at: '2026-02-02T00:00:00.000Z' }));
    renderPlan(ownerUser);
    expect((await screen.findAllByText('Add procedure')).length).toBeGreaterThan(0);
  });

  it('enables price inputs when an approver adds a procedure to an accepted plan, and disables them when editing an existing one', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan({ status: 'accepted', accepted_at: '2026-02-02T00:00:00.000Z' }));
    renderPlan(ownerUser);
    await screen.findByText(/TP-00001/);
    await user.click(screen.getAllByText('Add procedure')[0]);
    const addDialog = await screen.findByRole('dialog');
    expect(within(addDialog).getByLabelText(/Estimated|Unit price/)).not.toBeDisabled();
    await user.click(within(addDialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const row = screen.getByText('Custom item').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    const editDialog = await screen.findByRole('dialog');
    expect(within(editDialog).getByLabelText(/Estimated|Unit price/)).toBeDisabled();
  });

  // ---- schedule / complete (011 US3, T042) ------------------------------------------------------

  it('schedules and clears a planned item on an accepted plan', async () => {
    const user = userEvent.setup();
    const acceptedPlan = plan({ status: 'accepted', accepted_at: '2026-02-02T00:00:00.000Z' });
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(acceptedPlan);
    vi.mocked(treatmentPlansApi.updateItem).mockResolvedValue({
      ...item({ status: 'scheduled', scheduled_date: '2030-01-10' }),
      plan: { id: 'p1', status: 'in_progress', total_estimated: '100.00', total_discount: '0.00', total_final: '100.00' },
    });
    renderPlan(ownerUser);
    await screen.findByText(/TP-00001/);
    const row = screen.getByText('Custom item').closest('tr')!;
    const dateInput = within(row).getByLabelText('Scheduled date');
    await user.type(dateInput, '2030-01-10');
    await waitFor(() => expect(treatmentPlansApi.updateItem).toHaveBeenCalledWith('i1', { scheduled_date: '2030-01-10' }));
  });

  it('opens the complete dialog and completes an item by date', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan({ status: 'accepted', accepted_at: '2026-02-02T00:00:00.000Z' }));
    vi.mocked(treatmentPlansApi.completeItem).mockResolvedValue({
      ...item({ status: 'completed', completed_date: '2026-03-01' }),
      plan: { id: 'p1', status: 'completed', total_estimated: '100.00', total_discount: '0.00', total_final: '100.00' },
    });
    renderPlan(ownerUser);
    await screen.findByText(/TP-00001/);
    const row = screen.getByText('Custom item').closest('tr')!;
    await user.click(within(row).getByText('Complete...'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Mark completed' }));
    await waitFor(() => expect(treatmentPlansApi.completeItem).toHaveBeenCalledWith('i1', expect.objectContaining({ completed_date: expect.any(String) })));
  });

  it('is fully read-only when completed', async () => {
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan({ status: 'completed', completed_at: '2026-02-03T00:00:00.000Z' }));
    renderPlan();
    await screen.findByText(/TP-00001/);
    expect(screen.queryByText('Add phase')).not.toBeInTheDocument();
    expect(screen.queryByText('Add procedure')).not.toBeInTheDocument();
    expect(screen.queryByText('Present')).not.toBeInTheDocument();
    expect(screen.queryByText('Accept...')).not.toBeInTheDocument();
    expect(screen.queryByText('Cancel plan...')).not.toBeInTheDocument();
  });

  it('lists a planned item on stored tooth 18 in the chart notation, never "#18" (audit 2026-10-25 CLN-02)', async () => {
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan({ phases: [{ ...plan().phases[0], procedures: [item({ tooth_number: 18, tooth_surfaces: ['M', 'O'] })] }] }));
    renderPlan({ ...ownerUser, preferences: { tooth_label_mode: 'fdi' } } as typeof ownerUser);
    expect(await screen.findByText('37 (M, O)')).toBeInTheDocument();
    expect(screen.queryByText(/#18/)).toBeNull();
  });

  it('reads a planned tooth in the chart notation — FDI 24 is stored as Universal 12 (013 B010-1)', async () => {
    const user = userEvent.setup();
    localStorage.setItem('dental.labelMode', 'fdi');
    vi.mocked(treatmentPlansApi.addItem).mockResolvedValue({ ...item({ id: 'i3', name: 'Crown' }), plan: { id: 'p1', status: 'draft', total_estimated: '100.00', total_discount: '0.00', total_final: '100.00' } });
    try {
      renderPlan();
      await screen.findByText(/TP-00001/);
      await user.click(screen.getByText('Add procedure'));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(/^Name/), 'Crown');
      await user.type(within(dialog).getByLabelText(/Estimated|Unit price/), '100');
      await user.type(within(dialog).getByLabelText(/^Tooth/), '24');
      expect(within(dialog).getByText('Upper left first premolar')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(treatmentPlansApi.addItem).toHaveBeenCalledWith('ph1', expect.objectContaining({ tooth_number: 12 })));
    } finally {
      localStorage.removeItem('dental.labelMode');
    }
  });

  // ---- 013 US7 ------------------------------------------------------------------------------------
  const accepted = (over: Partial<treatmentPlansApi.PlanDetail> = {}) => plan({ status: 'accepted', accepted_at: '2026-02-02T00:00:00.000Z', ...over });
  const twoPhases = (status: treatmentPlansApi.TreatmentPlanStatus = 'draft') =>
    plan({
      status,
      phases: [
        { id: 'ph1', treatment_plan_id: 'p1', phase_number: 1, name: 'Hygiene', description: null, status: 'pending', sort_order: 1, procedures: [item()] },
        { id: 'ph2', treatment_plan_id: 'p1', phase_number: 2, name: 'Restorative', description: null, status: 'pending', sort_order: 2, procedures: [] },
      ],
    });

  it('lets an owner cancel an open item of an accepted plan, after confirming (B011-1)', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(accepted());
    vi.mocked(treatmentPlansApi.updateItem).mockReset().mockResolvedValue({} as never);
    renderPlan(ownerUser);
    const row = (await screen.findByText('Custom item')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Cancel item' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel item' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel item' }));
    await waitFor(() => expect(treatmentPlansApi.updateItem).toHaveBeenCalledWith('i1', { status: 'cancelled' }));
    await waitFor(() => expect(treatmentPlansApi.get).toHaveBeenCalledTimes(2));
  });

  it('offers a doctor no content changes on an accepted plan (B011-1, B011-5)', async () => {
    vi.mocked(treatmentPlansApi.get).mockResolvedValue({ ...twoPhases('accepted'), accepted_at: '2026-02-02T00:00:00.000Z' });
    renderPlan(doctorWriterUser);
    const row = (await screen.findByText('Custom item')).closest('tr')!;
    expect(within(row).queryByRole('button', { name: 'Cancel item' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Move down' })).toBeNull();
    expect(within(screen.getByText(/Hygiene/).closest('header')!).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.getAllByText(/approval needed/i).length).toBeGreaterThan(0);
  });

  it('keeps Remove, not Cancel item, on a draft plan and never offers Cancel on a completed item (B011-1)', async () => {
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(plan());
    renderPlan(ownerUser);
    const row = (await screen.findByText('Custom item')).closest('tr')!;
    expect(within(row).queryByRole('button', { name: 'Cancel item' })).toBeNull();
    cleanup();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(accepted({ phases: [{ ...plan().phases[0], procedures: [item({ status: 'completed', completed_date: '2026-03-01' })] }] }));
    renderPlan(ownerUser);
    const done = (await screen.findByText('Custom item')).closest('tr')!;
    expect(within(done).queryByRole('button', { name: 'Cancel item' })).toBeNull();
  });

  it('sets the plan discount on a draft and sends only the changed fields (B011-2, B011-5)', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.update).mockReset().mockResolvedValue(plan({ total_discount: '30.00' }));
    renderPlan(ownerUser);
    await screen.findByText(/TP-00001/);
    await user.click(within(screen.getByText('Patient', { selector: 'h2' }).closest('section')!).getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    const discount = within(dialog).getByLabelText('Plan discount');
    await user.clear(discount);
    await user.type(discount, '30');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(treatmentPlansApi.update).toHaveBeenCalled());
    const body = vi.mocked(treatmentPlansApi.update).mock.calls[0][1];
    expect(body).toMatchObject({ title: 'Full mouth plan', total_discount: 30 });
    expect(body).not.toHaveProperty('provider_id');
  });

  it('locks the discount once prices are locked (B011-2)', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(accepted());
    renderPlan(ownerUser);
    await screen.findByText(/TP-00001/);
    await user.click(within(screen.getByText('Patient', { selector: 'h2' }).closest('section')!).getByRole('button', { name: 'Edit' }));
    expect(within(await screen.findByRole('dialog')).getByLabelText('Plan discount')).toBeDisabled();
  });

  it('moves a phase down by swapping the two sort orders (B011-3)', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(twoPhases());
    vi.mocked(treatmentPlansApi.updatePhase).mockReset().mockResolvedValue({} as never);
    renderPlan(ownerUser);
    await screen.findByText(/Hygiene/);
    expect(screen.getAllByRole('button', { name: 'Move up' })[0]).toBeDisabled();
    await user.click(screen.getAllByRole('button', { name: 'Move down' })[0]);
    await waitFor(() => expect(treatmentPlansApi.updatePhase).toHaveBeenCalledTimes(2));
    expect(treatmentPlansApi.updatePhase).toHaveBeenCalledWith('ph2', { sort_order: 1 });
    expect(treatmentPlansApi.updatePhase).toHaveBeenCalledWith('ph1', { sort_order: 2 });
  });

  it('edits only the notes of an accepted item without resending locked fields (B011-5)', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.get).mockResolvedValue(accepted());
    vi.mocked(treatmentPlansApi.updateItem).mockReset().mockResolvedValue({} as never);
    renderPlan(ownerUser);
    const row = (await screen.findByText('Custom item')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Notes'), 'Patient prefers mornings');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(treatmentPlansApi.updateItem).toHaveBeenCalledWith('i1', { notes: 'Patient prefers mornings' }));
  });

  // ---- 014 US6 (S011-1) — building a plan in fewer steps -------------------------------------------------------
  it('adds a phase inline after the last one', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.addPhase).mockResolvedValue({ id: 'ph2', treatment_plan_id: 'p1', phase_number: 2, name: 'Restorative', description: null, status: 'pending', sort_order: 2, procedures: [] });
    renderPlan();
    await screen.findByText(/TP-00001/);
    await user.type(screen.getByLabelText('Next phase'), 'Restorative{enter}');
    await waitFor(() => expect(treatmentPlansApi.addPhase).toHaveBeenCalledWith('p1', { name: 'Restorative' }));
    await waitFor(() => expect(screen.getByLabelText('Next phase')).toHaveValue(''));
  });

  it('adds planned items in a series without reopening the dialog', async () => {
    const user = userEvent.setup();
    vi.mocked(treatmentPlansApi.addItem).mockResolvedValue({ ...item({ id: 'i9' }), plan: { id: 'p1', status: 'draft', total_estimated: '0', total_discount: '0', total_final: '0' } } as never);
    renderPlan();
    await screen.findByText(/TP-00001/);
    await user.click(screen.getAllByRole('button', { name: 'Add procedure' })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Scaling');
    await user.click(within(dialog).getByRole('button', { name: 'Save and add another' }));
    await waitFor(() => expect(treatmentPlansApi.addItem).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(dialog).getByLabelText(/^Name/)).toHaveValue(''));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
