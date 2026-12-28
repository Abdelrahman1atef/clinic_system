import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as dentalApi from '../../../api/dental';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import * as servicesApi from '../../../api/services';
import { PresetsMenu, type PresetsMenuProps } from '../../../components/dental/PresetsMenu';
import { DECIDUOUS_TEETH } from '../../../components/dental/teeth';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adultTeeth, conditionFor, toothFor, workFor } from './fixtures';

vi.mock('../../../api/dental');
vi.mock('../../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/treatment-plans')>();
  return { ...actual, listForPatient: vi.fn(), get: vi.fn(), create: vi.fn(), addPhase: vi.fn(), addItemsForTeeth: vi.fn() };
});
vi.mock('../../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/services')>();
  return { ...actual, list: vi.fn() };
});

const ADULT: dentalApi.DentalChart = { id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' };
const CHILD: dentalApi.DentalChart = { ...ADULT, chart_type: 'child' };

const renderMenu = (props: Partial<PresetsMenuProps> = {}) => {
  const onChanged = vi.fn();
  renderPage(
    <PresetsMenu chart={ADULT} teeth={adultTeeth()} patientId="p1" labelMode="fdi" canWriteChart canPlan onChanged={onChanged} {...props} />
  );
  return { onChanged };
};

const openPreset = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(screen.getByRole('button', { name: 'Presets' }));
  await user.click(within(screen.getByRole('dialog', { name: 'Presets' })).getByRole('button', { name }));
  return screen.findByRole('dialog', { name });
};

const listed = (dialog: HTMLElement, name: string) => within(within(dialog).getByRole('list', { name })).getAllByRole('listitem').map((li) => li.textContent);

/**
 * 021 US8 (FR-053, MVP v1.16 §10 rule 20, research R17): one-click presets run the existing actions after a confirmation
 * that lists the affected teeth — primary / mixed dentition through the chart type, an edentulous jaw through the bulk
 * status (teeth with work listed for review first), prosthetic spans as planned items of a draft plan through §11's bulk
 * planning. Nothing is deleted.
 */
describe('<PresetsMenu>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(dentalApi.setStatusBulk).mockReset().mockResolvedValue({ updated: [], unchanged: 0 });
    vi.mocked(dentalApi.updateChart).mockReset().mockImplementation(async (_id, body) => ({ ...ADULT, ...body }) as dentalApi.DentalChart);
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({
      items: [
        { id: 'plan-draft', plan_number: 'TP-00001', title: 'Prosthetics', status: 'draft' },
        { id: 'plan-accepted', plan_number: 'TP-00002', title: 'Done deal', status: 'accepted' },
      ] as treatmentPlansApi.PlanSummary[],
      total: 2, skip: 0, take: 20,
    });
    vi.mocked(treatmentPlansApi.get).mockReset().mockResolvedValue({ id: 'plan-draft', phases: [{ id: 'ph1', phase_number: 1, name: 'Phase 1', sort_order: 1 }] } as unknown as treatmentPlansApi.PlanDetail);
    vi.mocked(treatmentPlansApi.addItemsForTeeth).mockReset().mockResolvedValue({} as treatmentPlansApi.PlanDetail);
    vi.mocked(treatmentPlansApi.addPhase).mockReset();
    vi.mocked(treatmentPlansApi.create).mockReset();
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({
      items: [
        { id: 's-crown', name: 'Porcelain crown', duration: 90, default_price: '1500', status: 'active', dental_kind: 'crown' },
        { id: 's-unit', name: 'Bridge unit', duration: 90, default_price: '1400', status: 'active', dental_kind: 'bridge_abutment' },
        { id: 's-pontic', name: 'Pontic', duration: 60, default_price: '900', status: 'active', dental_kind: 'bridge_pontic' },
      ],
    });
  });

  it('sets an edentulous upper jaw missing in one bulk change, listing the teeth first and those with records for review', async () => {
    const user = userEvent.setup();
    const teeth = adultTeeth({
      4: { status: 'implant' },
      5: { status: 'missing' },
      3: { procedures: [workFor('crown')] },
      2: { conditions: [conditionFor({ tooth_record_id: 't2', condition: 'caries' })] },
    });
    const { onChanged } = renderMenu({ teeth, encounterId: 'e1' });
    const dialog = await openPreset(user, 'Edentulous upper');

    // FDI: every upper tooth except the implant (14) and the tooth already missing (15).
    expect(listed(dialog, 'Teeth that change')).toEqual(['18', '17', '16', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28']);
    expect(listed(dialog, 'Check these first')).toEqual(['17 — Caries', '16 — Crown']);
    expect(dentalApi.setStatusBulk).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(dentalApi.setStatusBulk).toHaveBeenCalledTimes(1));
    const [chartId, ids, status] = vi.mocked(dentalApi.setStatusBulk).mock.calls[0];
    expect(vi.mocked(dentalApi.setStatusBulk).mock.calls[0][3]).toBe('e1');
    expect([chartId, status]).toEqual(['chart1', 'missing']);
    expect([...ids].sort()).toEqual(['t1', 't2', 't3', 't6', 't7', 't8', 't9', 't10', 't11', 't12', 't13', 't14', 't15', 't16'].sort());
    expect(onChanged).toHaveBeenCalledWith('teeth');
  });

  it('does nothing until confirmed — Cancel leaves the chart as it is', async () => {
    const user = userEvent.setup();
    renderMenu();
    const dialog = await openPreset(user, 'Edentulous lower');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(dentalApi.setStatusBulk).not.toHaveBeenCalled();
  });

  it('turns an adult chart to primary dentition through the chart type, listing the primary teeth it adds', async () => {
    const user = userEvent.setup();
    const { onChanged } = renderMenu({ encounterId: 'e1' });
    const dialog = await openPreset(user, 'Primary dentition');
    expect(listed(dialog, 'Teeth that change')).toHaveLength(20);
    expect(listed(dialog, 'Teeth that change')[0]).toBe('55');
    expect(within(dialog).getByText('The teeth already on the chart stay — nothing is deleted.')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(dentalApi.updateChart).toHaveBeenCalledWith('chart1', { chart_type: 'child', expected_updated_at: ADULT.last_updated_at, encounter_id: 'e1' }));
    expect(dentalApi.updateChart).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledWith('chart');
  });

  it('adds the permanent teeth to a primary chart for mixed dentition and keeps it a child chart', async () => {
    const user = userEvent.setup();
    const teeth = DECIDUOUS_TEETH.map((info) => toothFor(info.number));
    renderMenu({ chart: CHILD, teeth, encounterId: 'e1' });
    const dialog = await openPreset(user, 'Mixed dentition');
    expect(listed(dialog, 'Teeth that change')).toHaveLength(32);

    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(dentalApi.updateChart).toHaveBeenCalledTimes(2));
    expect(vi.mocked(dentalApi.updateChart).mock.calls.map((call) => call[1])).toEqual([
      { chart_type: 'adult', expected_updated_at: ADULT.last_updated_at, encounter_id: 'e1' },
      { chart_type: 'child', expected_updated_at: ADULT.last_updated_at, encounter_id: 'e1' },
    ]);
  });

  it('plans a front bridge 13–23 in a chosen draft plan: abutments on present teeth, a pontic over the gap', async () => {
    const user = userEvent.setup();
    const teeth = adultTeeth({ 8: { status: 'missing' } });
    const { onChanged } = renderMenu({ teeth });
    const dialog = await openPreset(user, 'Bridge 13–23');

    expect(listed(dialog, 'Abutments')).toEqual(['13', '12', '21', '22', '23']);
    expect(listed(dialog, 'Pontics')).toEqual(['11']);
    // Draft plans only.
    const plan = within(dialog).getByRole('combobox', { name: 'Draft plan' });
    await waitFor(() => expect(within(plan).getByRole('option', { name: 'TP-00001 — Prosthetics' })).toBeInTheDocument());
    expect(within(plan).queryByRole('option', { name: /TP-00002/ })).toBeNull();
    await user.selectOptions(plan, 'plan-draft');
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Abutment service' })).toHaveValue('s-unit'));
    expect(within(dialog).getByRole('combobox', { name: 'Pontic service' })).toHaveValue('s-pontic');

    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(treatmentPlansApi.addItemsForTeeth).toHaveBeenCalledTimes(2));
    expect(treatmentPlansApi.addItemsForTeeth).toHaveBeenCalledWith('ph1', { service_id: 's-unit', tooth_numbers: [6, 7, 9, 10, 11] });
    expect(treatmentPlansApi.addItemsForTeeth).toHaveBeenCalledWith('ph1', { service_id: 's-pontic', tooth_numbers: [8] });
    expect(treatmentPlansApi.create).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledWith('plan');
  });

  it('offers only what the user may do', async () => {
    const user = userEvent.setup();
    renderMenu({ canPlan: false });
    await user.click(screen.getByRole('button', { name: 'Presets' }));
    const menu = screen.getByRole('dialog', { name: 'Presets' });
    expect(within(menu).getByRole('button', { name: 'Edentulous upper' })).toBeInTheDocument();
    expect(within(menu).queryByRole('button', { name: 'Bridge 13–23' })).toBeNull();
  });

  it('is not shown to a user who may neither write the chart nor plan', () => {
    renderMenu({ canWriteChart: false, canPlan: false });
    expect(screen.queryByRole('button', { name: 'Presets' })).toBeNull();
  });
});
