import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProcedureDialog from '../../../components/encounters/ProcedureDialog';
import PlannedProcedureDialog from '../../../components/treatment-plans/PlannedProcedureDialog';
import * as encountersApi from '../../../api/encounters';
import * as dentalApi from '../../../api/dental';
import * as servicesApi from '../../../api/services';
import * as providersApi from '../../../api/providers';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import { ApiError } from '../../../api/client';
import { parseToothList, surfacesOnTooth } from '../../../components/dental/teeth';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { adultTeeth } from '../dental/fixtures';

vi.mock('../../../api/dental');
vi.mock('../../../api/encounters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/encounters')>()),
  addProcedure: vi.fn(),
  updateProcedure: vi.fn(),
}));
vi.mock('../../../api/services', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/services')>()), list: vi.fn() }));
vi.mock('../../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/providers')>()), list: vi.fn() }));
vi.mock('../../../api/treatment-plans', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/treatment-plans')>()),
  listForPatient: vi.fn(),
  addItem: vi.fn(),
  updateItem: vi.fn(),
}));

const user = {
  ...adminUser,
  permissions: [...adminUser.permissions, 'dental_chart:read', 'dental_chart:write'],
  scopes: { ...adminUser.scopes, 'dental_chart:read': 'all', 'dental_chart:write': 'all' },
  preferences: { tooth_label_mode: 'universal' } as Record<string, unknown>,
};

const procedureOn = (tooth_number: number | null, extra: Record<string, unknown> = {}) =>
  ({
    id: `proc-${tooth_number}`, encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u1', first_name: 'A', last_name: 'B' }, name: 'Filling',
    description: null, tooth_number, tooth_surface: [], quantity: 1, unit_price: '100.00', discount: '0.00', total_price: '100.00', status: 'completed',
    treatment_plan_id: null, planned_procedure_id: null, notes: null, performed_at: '2026-10-23T09:00:00.000Z', dental: null,
    ...extra,
  }) as encountersApi.Procedure;

const tooth = (n: number) => document.querySelector(`[data-testid="tooth-picker"] g[data-tooth-number="${n}"]`) as SVGGElement;

beforeEach(() => {
  vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
  vi.mocked(providersApi.list).mockReset().mockResolvedValue([] as never);
  vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
  vi.mocked(treatmentPlansApi.addItem).mockReset().mockResolvedValue({} as never);
  vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
  vi.mocked(dentalApi.listTeeth).mockReset().mockResolvedValue(adultTeeth());
  vi.mocked(encountersApi.addProcedure).mockReset().mockImplementation(async (_id, input) => procedureOn(input.tooth_number ?? null));
  vi.mocked(encountersApi.updateProcedure).mockReset().mockImplementation(async (_id, input) => procedureOn(input.tooth_number ?? null));
});

describe('parseToothList / surfacesOnTooth (owner 2026-10-23)', () => {
  it('reads teeth separated by commas, an Arabic comma or spaces, once each, in the order typed', () => {
    // FDI 14, 15, 16 are the stored (Universal) 5, 4, 3.
    expect(parseToothList('14, 15،16;14', 'fdi')).toEqual({ teeth: [5, 4, 3], invalid: false });
    expect(parseToothList('3 4  5', 'universal')).toEqual({ teeth: [3, 4, 5], invalid: false });
    expect(parseToothList('٣، ٨', 'universal')).toEqual({ teeth: [3, 8], invalid: false });
    expect(parseToothList('', 'universal')).toEqual({ teeth: [], invalid: false });
  });

  it('keeps a Palmer tooth written with a space as one tooth, and flags a part that is not a tooth', () => {
    expect(parseToothList('UL D, UR6', 'palmer').teeth).toHaveLength(2);
    expect(parseToothList('3, 99', 'universal')).toEqual({ teeth: [3], invalid: true });
  });

  it('applies surfaces to each tooth: the biting surface is occlusal on a molar and incisal on an incisor', () => {
    expect(surfacesOnTooth(3, ['O', 'M'])).toEqual(['O', 'M']);
    expect(surfacesOnTooth(8, ['O', 'M'])).toEqual(['I', 'M']);
    expect(surfacesOnTooth(3, ['I'])).toEqual(['O']);
  });
});

const unitPrice = () => screen.getByRole('spinbutton', { name: 'Unit price' });

describe('ProcedureDialog — several teeth at once (owner 2026-10-23)', () => {
  const fill = async (u: ReturnType<typeof userEvent.setup>, teeth: string) => {
    await u.type(await screen.findByLabelText(/^Name/), 'Filling');
    await u.type(unitPrice(), '100');
    await u.type(screen.getByLabelText(/^Tooth numbers/), teeth);
  };

  it('saves one procedure per typed tooth, with the surfaces as each tooth has them, and shows the total for all', async () => {
    const u = userEvent.setup();
    const onSaved = vi.fn();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={onSaved} />, { user });
    await fill(u, '3, 8');
    expect(screen.getByText('Teeth: 2 — one entry per tooth')).toBeInTheDocument();
    await u.click(await screen.findByRole('button', { name: 'Occlusal' }));
    expect(screen.getByTestId('procedure-total')).toHaveTextContent('Total: 200.00 (2 × 100.00)');
    // 051 (MVP v1.49 §9 rule 27): the quantity follows the teeth — one per tooth, not a box to type in.
    expect(screen.getByLabelText(/^Quantity/)).toHaveValue('2 (one per tooth)');

    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledTimes(2));
    const calls = vi.mocked(encountersApi.addProcedure).mock.calls.map(([, input]) => input);
    expect(calls.map((c) => [c.tooth_number, c.tooth_surface])).toEqual([[3, ['O']], [8, ['I']]]);
    expect(calls.every((c) => c.name === 'Filling' && c.unit_price === '100' && c.quantity === 1)).toBe(true);
    // The page sees the first tooth at once; the last one closes the dialog.
    expect(onSaved.mock.calls.map(([saved, options]) => [saved.tooth_number, options])).toEqual([[3, { partial: true }], [8, { again: false }]]);
  });

  it('picks several teeth on the chart', async () => {
    const u = userEvent.setup();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={() => {}} />, { user });
    await u.type(await screen.findByLabelText(/^Name/), 'Filling');
    await u.click(screen.getByRole('button', { name: 'Pick on chart' }));
    expect(await screen.findByText('Pick teeth')).toBeInTheDocument();
    await waitFor(() => expect(tooth(14)).not.toBeNull());
    await u.click(tooth(14));
    await u.click(tooth(15));
    await u.click(screen.getByRole('button', { name: 'Use selection' }));
    expect(screen.getByLabelText(/^Tooth numbers/)).toHaveValue('14, 15');
  });

  it('keeps the saved teeth when a later one fails, and leaves only the rest in the field', async () => {
    const u = userEvent.setup();
    const onSaved = vi.fn();
    vi.mocked(encountersApi.addProcedure)
      .mockResolvedValueOnce(procedureOn(3))
      .mockRejectedValueOnce(new ApiError(422, 'The tooth is missing'));
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={onSaved} />, { user });
    await fill(u, '3, 8');
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByText(/^Saved for 3\./)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Tooth numbers/)).toHaveValue('8');
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved.mock.calls[0][1]).toEqual({ partial: true });
  });

  it('keeps one tooth when editing a recorded procedure', async () => {
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={procedureOn(3)} onClose={() => {}} onSaved={() => {}} />, { user });
    expect(await screen.findByLabelText('Tooth number', { selector: 'input' })).toHaveValue('3');
    expect(screen.queryByLabelText(/^Tooth numbers/)).not.toBeInTheDocument();
  });

  it('shows the duplicate service error above the save actions', async () => {
    const u = userEvent.setup();
    const message = 'This service is already recorded for this tooth in this visit.';
    vi.mocked(encountersApi.addProcedure).mockRejectedValueOnce(new ApiError(409, message));
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={() => {}} />, { user });
    await fill(u, '3');
    const save = screen.getByRole('button', { name: 'Save Changes' });
    await u.click(save);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(alert.parentElement).toContainElement(save);
    expect(alert.compareDocumentPosition(save)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

describe('PlannedProcedureDialog — several teeth at once (owner 2026-10-23)', () => {
  it('adds one planned procedure per tooth', async () => {
    const u = userEvent.setup();
    const onSaved = vi.fn();
    renderPage(<PlannedProcedureDialog open phaseId="ph1" patientId="p1" item={null} onClose={() => {}} onSaved={onSaved} />, { user });
    await u.type(await screen.findByLabelText(/^Name/), 'Crown');
    await u.type(unitPrice(), '900');
    await u.type(screen.getByLabelText(/^Tooth numbers/), '3, 8, 14');
    expect(screen.getByTestId('item-final-price')).toHaveTextContent('2700.00 (3 × 900.00)');
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(treatmentPlansApi.addItem).toHaveBeenCalledTimes(3));
    expect(vi.mocked(treatmentPlansApi.addItem).mock.calls.map(([phase, input]) => [phase, input.tooth_number, input.estimated_price])).toEqual([
      ['ph1', 3, 900],
      ['ph1', 8, 900],
      ['ph1', 14, 900],
    ]);
    expect(onSaved).toHaveBeenCalledWith({ again: false });
  });
});
