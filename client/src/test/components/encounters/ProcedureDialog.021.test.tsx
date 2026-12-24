import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProcedureDialog from '../../../components/encounters/ProcedureDialog';
import PlannedProcedureDialog from '../../../components/treatment-plans/PlannedProcedureDialog';
import * as encountersApi from '../../../api/encounters';
import * as dentalApi from '../../../api/dental';
import * as servicesApi from '../../../api/services';
import * as providersApi from '../../../api/providers';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import { materialsFor } from '../../../components/dental/rules';
import { DENTAL_PROCEDURE_KINDS } from '../../../components/dental/work';
import { ApiError } from '../../../api/client';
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
vi.mock('../../../api/treatment-plans', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/treatment-plans')>()), listForPatient: vi.fn() }));

const user = {
  ...adminUser,
  permissions: [...adminUser.permissions, 'dental_chart:read', 'dental_chart:write'],
  scopes: { ...adminUser.scopes, 'dental_chart:read': 'all', 'dental_chart:write': 'all' },
  preferences: { tooth_label_mode: 'universal' } as Record<string, unknown>,
};

const saved = (dental: Partial<NonNullable<encountersApi.Procedure['dental']>>, extra: Record<string, unknown> = {}) =>
  ({
    id: 'proc1', encounter_id: 'e1', patient_id: 'p1', service_id: null, provider: { id: 'u1', first_name: 'A', last_name: 'B' }, name: 'Work',
    description: null, tooth_number: 3, tooth_surface: [], quantity: 1, unit_price: '100.00', discount: '0.00', total_price: '100.00', status: 'completed',
    treatment_plan_id: null, planned_procedure_id: null, notes: null, performed_at: '2026-10-02T09:00:00.000Z',
    dental: { tooth_procedure_id: 'tp1', kind: 'crown', material: null, shade: null, notes: null, material_code: null, parapulpal_pin: false, covered_teeth: [], ...dental },
    ...extra,
  }) as encountersApi.Procedure;

const optionValues = (select: HTMLElement) => Array.from((select as HTMLSelectElement).options).map((o) => o.value);
const tooth = (n: number) => document.querySelector(`[data-testid="tooth-picker"] g[data-tooth-number="${n}"]`) as SVGGElement;
const unitPrice = () => screen.getByRole('spinbutton', { name: 'Unit price' });

/** Fills the required fields and the tooth, then waits for the chart's teeth (tooth state drives the kinds offered). */
const start = async (u: ReturnType<typeof userEvent.setup>, toothNumber: string) => {
  await u.type(await screen.findByLabelText(/^Name/), 'Work');
  await u.type(unitPrice(), '100');
  await u.type(screen.getByLabelText(/^Tooth numbers/), toothNumber);
  await waitFor(() => expect(dentalApi.listTeeth).toHaveBeenCalled());
};
const kindSelect = () => screen.getByLabelText(/^Kind of work/);

beforeEach(() => {
  vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
  vi.mocked(providersApi.list).mockReset().mockResolvedValue([] as never);
  vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 } as never);
  vi.mocked(dentalApi.getChart).mockReset().mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
  vi.mocked(dentalApi.listTeeth).mockReset().mockResolvedValue(adultTeeth({ 4: { status: 'missing' }, 5: { status: 'missing' }, 12: { status: 'missing' }, 30: { status: 'implant' } }));
  vi.mocked(encountersApi.addProcedure).mockReset().mockImplementation(async (_id, input) => saved({ ...input.dental } as never));
  vi.mocked(encountersApi.updateProcedure).mockReset().mockImplementation(async (_id, input) => saved({ ...input.dental } as never));
});

/**
 * 079 #146 (T127, §6.4): a save whose answer never arrives is unconfirmed, and the retry carries the same key so the line that may already
 * be recorded is replayed rather than billed a second time. A new submission gets a new key.
 */
describe('ProcedureDialog — a lost answer', () => {
  it('keeps one key across the retries of one submission, says it is unconfirmed, and uses a new key for the next one', async () => {
    const u = userEvent.setup();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={() => {}} />, { user });
    await start(u, '14');

    // The client's own shape for a lost answer: an ApiError with status 0, not a bare Error.
    vi.mocked(encountersApi.addProcedure).mockRejectedValueOnce(new ApiError(0, 'errors.network'));
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    const firstKey = vi.mocked(encountersApi.addProcedure).mock.calls.at(-1)?.[2] as string;
    expect(firstKey).toBeTruthy();
    expect(await screen.findByText(/We could not confirm this was saved/)).toBeInTheDocument();

    // The retry of the same submission carries the same key: the server replays the line instead of recording a second one.
    // The client's own shape for a lost answer: an ApiError with status 0, not a bare Error.
    vi.mocked(encountersApi.addProcedure).mockRejectedValueOnce(new ApiError(0, 'errors.network'));
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(vi.mocked(encountersApi.addProcedure).mock.calls.at(-1)?.[2]).toBe(firstKey);

    // Once it lands, the submission is over - the key rotates, so the next submission is a new request and not a retry of this one.
    vi.mocked(encountersApi.addProcedure).mockImplementation(async (_id, input) => saved({ ...input.dental } as never));
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledTimes(3));
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalledTimes(4));
    expect(vi.mocked(encountersApi.addProcedure).mock.calls.at(-1)?.[2]).toBeTruthy();
    expect(vi.mocked(encountersApi.addProcedure).mock.calls.at(-1)?.[2]).not.toBe(firstKey);
  });
});

/** 021 US6 (FR-038–FR-043, contracts/ui.md §5): the procedure form records materials, the pin, covered teeth and shows warnings. */
describe('ProcedureDialog — restorations, prosthetics and endodontics', () => {
  it('offers only the materials of the kind and sends the chosen code (scenario 1)', async () => {
    const u = userEvent.setup();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={() => {}} />, { user });
    await start(u, '3');
    await u.selectOptions(kindSelect(), 'crown');
    const material = screen.getByLabelText(/^Material/);
    expect(optionValues(material)).toEqual(['', ...materialsFor('crown')]);
    expect(within(material).getByRole('option', { name: 'Zirconia' })).toBeInTheDocument();
    await u.selectOptions(material, 'zirconia');

    await u.selectOptions(kindSelect(), 'veneer');
    expect(optionValues(screen.getByLabelText(/^Material/))).toEqual(['', ...materialsFor('veneer')]);
    // A code the new kind does not take is dropped.
    expect(screen.getByLabelText(/^Material/)).toHaveValue('zirconia');
    await u.selectOptions(kindSelect(), 'post_core');
    expect(screen.getByLabelText(/^Material/)).toHaveValue('');
    await u.selectOptions(kindSelect(), 'crown');
    await u.selectOptions(screen.getByLabelText(/^Material/), 'gold');

    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalled());
    expect(vi.mocked(encountersApi.addProcedure).mock.calls[0][1].dental).toMatchObject({ kind: 'crown', material_code: 'gold' });
  });

  it('offers free-text material only for other, and no material field for kinds without one', async () => {
    const u = userEvent.setup();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={() => {}} />, { user });
    await start(u, '3');
    await u.selectOptions(kindSelect(), 'other');
    const text = screen.getByRole('textbox', { name: /^Material/ });
    await u.type(text, 'Splint wire');
    await u.selectOptions(kindSelect(), 'root_canal');
    expect(screen.queryByLabelText(/^Material/)).not.toBeInTheDocument();
    await u.selectOptions(kindSelect(), 'filling');
    expect(screen.getByRole('combobox', { name: /^Material/ })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /^Material/ })).not.toBeInTheDocument();
  });

  it('shows a free-text material recorded before 021 as recorded and keeps it on save (scenario 5)', async () => {
    const u = userEvent.setup();
    const legacy = saved({ kind: 'crown', material: 'Porcelain fused to metal' });
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={legacy} onClose={() => {}} onSaved={() => {}} />, { user });
    expect(await screen.findByTestId('legacy-material')).toHaveTextContent('Porcelain fused to metal');
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.updateProcedure).toHaveBeenCalled());
    expect(vi.mocked(encountersApi.updateProcedure).mock.calls[0][1].dental).toMatchObject({ kind: 'crown', material: 'Porcelain fused to metal' });
  });

  it('notes a parapulpal pin on a filling only', async () => {
    const u = userEvent.setup();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={() => {}} />, { user });
    await start(u, '3');
    await u.selectOptions(kindSelect(), 'crown');
    expect(screen.queryByRole('checkbox', { name: 'Parapulpal pin' })).not.toBeInTheDocument();
    await u.selectOptions(kindSelect(), 'filling');
    await u.click(screen.getByRole('checkbox', { name: 'Parapulpal pin' }));
    await u.selectOptions(screen.getByLabelText(/^Material/), 'amalgam');
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalled());
    expect(vi.mocked(encountersApi.addProcedure).mock.calls[0][1].dental).toMatchObject({ kind: 'filling', material_code: 'amalgam', parapulpal_pin: true });
  });

  it('offers only the kinds the tooth takes (A.3): a gap takes a pontic, dentures and overdentures, an implant its prosthetics', async () => {
    const u = userEvent.setup();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={() => {}} />, { user });
    await start(u, '4');
    const onGap = optionValues(kindSelect());
    expect(onGap).toEqual(expect.arrayContaining(['bridge_pontic', 'removable_partial_denture', 'locator_overdenture', 'bar_attachment', 'implant', 'root_canal']));
    expect(onGap).not.toContain('crown');
    expect(onGap).not.toContain('veneer');

    await u.clear(screen.getByLabelText(/^Tooth numbers/));
    await u.type(screen.getByLabelText(/^Tooth numbers/), '30');
    await waitFor(() => expect(optionValues(kindSelect())).toContain('healing_abutment'));
    expect(optionValues(kindSelect())).not.toContain('veneer');
    expect(optionValues(kindSelect())).not.toContain('removable_partial_denture');
  });

  it('chooses covered teeth on the chart for a denture and sends them (FR-040, scenario 2)', async () => {
    const u = userEvent.setup();
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={() => {}} />, { user });
    await start(u, '4');
    await u.selectOptions(kindSelect(), 'removable_partial_denture');
    expect(optionValues(screen.getByLabelText(/^Material/))).toEqual(['', 'acrylic', 'metal_framework']);
    const covered = screen.getByTestId('covered-teeth');
    expect(within(covered).getByText('4')).toBeInTheDocument(); // the procedure's tooth is covered from the start

    await u.click(within(covered).getByRole('button', { name: 'Choose on chart' }));
    expect(await screen.findByText('Pick teeth')).toBeInTheDocument();
    await waitFor(() => expect(tooth(5)).not.toBeNull());
    await u.click(tooth(5));
    await u.click(tooth(12));
    await u.click(screen.getByRole('button', { name: 'Use selection' }));
    expect(screen.queryByTestId('tooth-picker')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('covered-teeth')).getAllByText(/^(4|5|12)$/)).toHaveLength(3);

    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addProcedure).toHaveBeenCalled());
    const sent = vi.mocked(encountersApi.addProcedure).mock.calls[0][1];
    expect(sent.tooth_number).toBe(4);
    expect(sent.dental).toMatchObject({ kind: 'removable_partial_denture', covered_teeth: [4, 5, 12] });
  });

  it('shows the save warnings in an alert and hands the procedure back on Close (rule 19, scenario 6)', async () => {
    const u = userEvent.setup();
    const onSaved = vi.fn();
    vi.mocked(encountersApi.addProcedure).mockResolvedValue({ ...saved({ kind: 'root_canal' }), warnings: ['dental.warn_work_on_missing'] } as never);
    renderPage(<ProcedureDialog open encounterId="e1" patientId="p1" procedure={null} onClose={() => {}} onSaved={onSaved} />, { user });
    await start(u, '4');
    await u.selectOptions(kindSelect(), 'root_canal');
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    const alert = await screen.findByTestId('procedure-warnings');
    expect(alert).toHaveTextContent('Note: this tooth is recorded as missing.');
    expect(onSaved).not.toHaveBeenCalled();
    // The footer's Close (the header's x does the same), taken by the word it carries and not by being the last Close on the page:
    // a notice portalled into an open dialog brings an icon-only Close of its own (#536), and "last on the page" would then pick it.
    const closes = within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Close' });
    await u.click(closes.find((button) => button.textContent?.trim() === 'Close') as HTMLElement);
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'proc1' }), { again: false });
  });
});

describe('PlannedProcedureDialog — planned work is checked only for a valid kind (MVP §10 rule 15)', () => {
  it('offers every kind, whatever the tooth state, and no material', async () => {
    renderPage(<PlannedProcedureDialog open phaseId="ph1" patientId="p1" item={null} onClose={() => {}} onSaved={() => {}} />, { user });
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText(/^Tooth numbers/), '4');
    const kinds = optionValues(await screen.findByLabelText(/^Kind of work/)).filter(Boolean);
    expect(kinds).toEqual([...DENTAL_PROCEDURE_KINDS]);
    expect(kinds).toHaveLength(24);
    expect(screen.queryByLabelText(/^Material/)).not.toBeInTheDocument();
  });
});
