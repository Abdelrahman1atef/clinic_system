import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toothWithSurfacesOf, printLabelMode } from '../../../components/dental/teeth';
import { VisitSummaryCard } from '../../../components/encounters/VisitSummaryCard';
import { EncounterPlansCard } from '../../../components/treatment-plans/EncounterPlansCard';
import { PerioAssessmentCard } from '../../../components/perio/PerioAssessmentCard';
import { InvoiceLineDialog } from '../../../components/billing/InvoiceLineDialog';
import { perioReadingLines } from '../../../reports/builders';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import * as perioApi from '../../../api/perio';
import * as encountersApi from '../../../api/encounters';
import * as catalogApi from '../../../api/clinical-catalog';
import * as invoicesApi from '../../../api/invoices';
import * as servicesApi from '../../../api/services';
import type { EncounterDetail, Procedure } from '../../../api/encounters';
import { resetPreferences, setPreferenceLocally } from '../../../preferences/store';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/treatment-plans', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/treatment-plans')>()),
  listForPatient: vi.fn(),
}));
vi.mock('../../../api/perio');
vi.mock('../../../api/encounters', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/encounters')>()), list: vi.fn(), addDiagnosis: vi.fn() }));
vi.mock('../../../api/clinical-catalog');
vi.mock('../../../api/invoices', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/invoices')>()), addItem: vi.fn(), updateItem: vi.fn() }));
vi.mock('../../../api/services', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/services')>()), list: vi.fn() }));

/**
 * Audit 2026-10-25 CLN-02 (P1, wrong-tooth risk): teeth are stored in Universal numbering and every view shows them in
 * the reader's notation — but the plan items, the visit's open plan items and procedures, the perio assessment line, the
 * invoice lines and the printed perio readings printed the stored number ("#18" is FDI 37). Stored 18 is the lower-left
 * second molar: Universal 18, FDI 37, Palmer ┌7.
 */
const asUser = (mode: 'universal' | 'fdi' | 'palmer') => ({ ...adminUser, preferences: { ...(adminUser as { preferences?: object }).preferences, tooth_label_mode: mode } });

describe('tooth notation helpers (CLN-02)', () => {
  it('labels a stored tooth with its surfaces in the reader notation', () => {
    expect(toothWithSurfacesOf(18, ['M', 'O'], 'universal')).toBe('18 (M, O)');
    expect(toothWithSurfacesOf(18, ['M', 'O'], 'fdi')).toBe('37 (M, O)');
    expect(toothWithSurfacesOf(18, [], 'palmer')).toContain('┌7');
    expect(toothWithSurfacesOf(55, [], 'universal')).toBe('A');
  });

  it('prints Palmer as FDI — the report font has no quadrant brackets — and keeps the other notations', () => {
    expect(printLabelMode('palmer')).toBe('fdi');
    expect(printLabelMode('fdi')).toBe('fdi');
    expect(printLabelMode('universal')).toBe('universal');
  });

  it('prints perio readings in the print notation, never "#n"', () => {
    const teeth = [{ tooth_number: 18, sites: { db: {}, b: {} } }];
    expect(perioReadingLines(teeth, 'fdi')).toEqual([{ label: '37', value: '2' }]);
    expect(perioReadingLines(teeth, 'palmer')).toEqual([{ label: '37', value: '2' }]);
    expect(perioReadingLines(teeth, 'universal')).toEqual([{ label: '18', value: '2' }]);
  });
});

describe('screens read teeth in the reader notation (CLN-02)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });
  afterEach(() => {
    resetPreferences();
  });

  it('VisitSummaryCard lists a procedure on stored tooth 14 as FDI 26', () => {
    setPreferenceLocally('tooth_label_mode', 'fdi');
    const procedure = {
      id: 'pr1', encounter_id: 'e1', name: 'Filling', tooth_number: 14, quantity: 1, unit_price: '100.00', discount: '0.00', total_price: '100.00',
      status: 'completed', treatment_plan_id: null, planned_procedure_id: null,
    } as Procedure;
    const encounter = { id: 'e1', status: 'in_progress', chief_complaint: 'x', clinical_notes: null, follow_up_needed: false, follow_up_date: null, diagnoses: [], procedures: [procedure] } as unknown as EncounterDetail;
    render(
      <VisitSummaryCard
        encounter={encounter} findings={[]} teeth={[]} plans={[]} documents={[]} notesDirty={false}
        followUp={{ follow_up_needed: false, follow_up_date: '' }} upcomingAppointments={[]} followUpCard={null}
        canComplete onComplete={vi.fn()} onGoTo={vi.fn()}
      />,
    );
    const row = screen.getByText('Filling').closest('li') as HTMLElement;
    expect(row.textContent).toContain('· 26');
    expect(row.textContent).not.toContain('· 14');
  });

  it.each([
    ['fdi', '37 (M, O)'],
    ['palmer', '┌7'],
  ] as const)('EncounterPlansCard shows an open plan item on stored tooth 18 in %s', async (mode, expected) => {
    const openItem = { id: 'i1', name: 'Composite filling', tooth_number: 18, tooth_surfaces: ['M', 'O'] } as unknown as treatmentPlansApi.PlannedProcedureView;
    const plan = { id: 'tp1', plan_number: 'TP-00001', title: 'Plan', status: 'accepted', progress: { completed: 0, total: 1 } } as unknown as treatmentPlansApi.PlanSummary;
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [{ ...plan, open_items: [openItem] }], total: 1 } as never);
    renderPage(<EncounterPlansCard plans={[plan]} patientId="p1" canRecord onRecord={vi.fn()} />, { user: asUser(mode) as typeof adminUser });
    const name = await screen.findByText('Composite filling', { exact: false });
    const row = name.closest('li') as HTMLElement;
    expect(row.textContent).toContain(expected);
    expect(row.textContent).not.toContain('#18');
  });

  it('PerioAssessmentCard explains the worst attachment loss on stored tooth 18 as FDI 37', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [], total: 0 } as never);
    vi.mocked(catalogApi.search).mockResolvedValue([]);
    vi.mocked(perioApi.getAssessment).mockResolvedValue({
      status: 'suggested',
      suggested: {
        diagnosis: 'periodontitis', stage: 'stage_3', extent: 'localized', grade: 'grade_b', recall_interval_months: 3, missing: [],
        reasons: [{ field: 'stage', rule: 'P19.cal', values: { worst_cal: 5, tooth: 18 } }],
      },
      diagnosis: null, stage: null, extent: null, grade: null, override_reasons: null, smoking: null, diabetes: null, hba1c: null, hba1c_date: null,
      teeth_lost_perio: null, bone_loss_pct: null, recall_interval_months: null, next_recall_date: null, confirmed_at: null, confirmed_by: null,
    } as perioApi.PerioAssessment);
    renderPage(<PerioAssessmentCard examId="exam1" patientId="p1" />, { user: asUser('fdi') as typeof adminUser });
    await screen.findByRole('heading', { name: 'Periodontal assessment' });
    await userEvent.click(screen.getByRole('button', { name: 'Why this suggestion' }));
    expect(await screen.findByText(/\(tooth 37\)/)).toBeInTheDocument();
    expect(screen.queryByText(/\(tooth 18\)/)).toBeNull();
  });

  it('InvoiceLineDialog takes the tooth in the reader notation — FDI 37 is saved as stored 18', async () => {
    vi.mocked(servicesApi.list).mockResolvedValue({ items: [], total: 0 } as never);
    vi.mocked(invoicesApi.addItem).mockResolvedValue({} as never);
    const onSaved = vi.fn();
    renderPage(<InvoiceLineDialog open invoiceId="inv1" item={null} onClose={vi.fn()} onSaved={onSaved} />, { user: asUser('fdi') as typeof adminUser });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/^Description/), 'Extraction');
    await user.type(screen.getByLabelText(/^Tooth/), '37');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(invoicesApi.addItem).toHaveBeenCalledWith('inv1', expect.objectContaining({ tooth_number: 18 })));
  });

  it('InvoiceLineDialog shows a stored line tooth in the reader notation when editing', async () => {
    vi.mocked(servicesApi.list).mockResolvedValue({ items: [], total: 0 } as never);
    const item = { id: 'li1', service_id: null, description: 'Extraction', quantity: 1, unit_price: '100.00', discount: '0.00', line_kind: 'procedure', tooth_number: 18, vat_exempt: false } as unknown as invoicesApi.InvoiceItem;
    renderPage(<InvoiceLineDialog open invoiceId="inv1" item={item} onClose={vi.fn()} onSaved={vi.fn()} />, { user: asUser('fdi') as typeof adminUser });
    expect(await screen.findByLabelText(/^Tooth/)).toHaveValue('37');
  });
});
