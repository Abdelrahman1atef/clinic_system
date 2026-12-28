import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DentalChartSection from '../../../components/dental/DentalChartSection';
import * as dentalApi from '../../../api/dental';
import { ToastProvider } from '../../../components/ui/Toast';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { adultTeeth, conditionFor, workFor } from './fixtures';
import { blankTeeth } from '../../../components/dental/teeth';
import * as documentsApi from '../../../api/documents';
import * as usersApi from '../../../api/users';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import * as servicesApi from '../../../api/services';
import { makeApiError } from '../../mocks/api';
import { DocumentsRefreshProvider } from '../../../components/documents/DocumentsRefresh';
import { useDocumentsRefresh } from '../../../components/documents/documents-refresh';
import { flushPreferences, getPreference } from '../../../preferences/store';
import * as patientsApi from '../../../api/patients';
import * as reportEventsApi from '../../../api/report-events';
import { printPdf } from '../../../components/billing/reportHeaders';

vi.mock('../../../api/dental');
vi.mock('../../../api/documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/documents')>();
  return { ...actual, list: vi.fn(), get: vi.fn(), fetchFile: vi.fn(), toothCounts: vi.fn() };
});
vi.mock('../../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/treatment-plans')>();
  return { ...actual, listForPatient: vi.fn(), get: vi.fn(), create: vi.fn(), addPhase: vi.fn(), addItemsForTeeth: vi.fn() };
});
vi.mock('../../../api/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/services')>();
  return { ...actual, list: vi.fn() };
});
vi.mock('../../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/patients')>();
  return { ...actual, get: vi.fn() };
});
vi.mock('../../../api/report-events');
vi.mock('../../../components/billing/reportHeaders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../components/billing/reportHeaders')>()),
  printPdf: vi.fn(async () => undefined),
}));

const CHART: dentalApi.DentalChart = { id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' };
const writer = { ...adminUser, roles: ['doctor'], permissions: [...adminUser.permissions, 'dental_chart:read', 'dental_chart:write'] };
const reader = { ...adminUser, roles: ['assistant'], permissions: ['patients:read', 'dental_chart:read'] };

beforeEach(() => {
  vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
});

const toothButton = (n: number) => document.querySelector(`g[data-tooth-number="${n}"]`) as SVGGElement;
const pressedTeeth = () => Array.from(document.querySelectorAll('g[data-tooth-number][aria-pressed="true"]')).map((g) => Number(g.getAttribute('data-tooth-number')));

const renderSection = async (teeth: dentalApi.Tooth[], user = writer, options: { encounterId?: string | null; responsibilityMode?: 'legacy' | 'strict' | 'unknown' } = {}) => {
  vi.mocked(dentalApi.getChart).mockResolvedValue(CHART);
  vi.mocked(dentalApi.listTeeth).mockResolvedValue(teeth);
  vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
  if (vi.mocked(documentsApi.list).mock.calls.length === 0 && !vi.mocked(documentsApi.list).getMockImplementation()) {
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
  }
  const encounterId = options.encounterId === undefined ? 'e1' : options.encounterId ?? undefined;
  renderPage(<ToastProvider><DentalChartSection patientId="p1" encounterId={encounterId} responsibilityMode={options.responsibilityMode} /></ToastProvider>, { user });
  await screen.findByTestId((user as { preferences?: { chart_style?: string } }).preferences?.chart_style === 'advanced' ? 'anatomical-chart' : 'odontogram');
};

describe('<DentalChartSection> — amendment A', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(dentalApi.getChart).mockReset();
    vi.mocked(dentalApi.listTeeth).mockReset();
    vi.mocked(dentalApi.addConditionsBulk).mockReset().mockResolvedValue([]);
  });

  it.each(['basic', 'advanced'] as const)('shows both dentitions in the %s visit chart without writing records', async (chart_style) => {
    const primary = blankTeeth('deciduous').map((tooth) => ({ ...tooth, id: `record-${tooth.tooth_number}` }));
    await renderSection(chart_style === 'basic' ? adultTeeth() : primary, { ...reader, preferences: { chart_style } });

    const unrecorded = chart_style === 'basic' ? toothButton(51) : toothButton(11);
    const recorded = chart_style === 'basic' ? toothButton(11) : toothButton(51);
    expect(recorded).toHaveAttribute('role', 'button');
    expect(unrecorded).toHaveAttribute('aria-label', expect.stringContaining('unrecorded'));
    expect(unrecorded).not.toHaveAttribute('tabindex');
    await userEvent.click(unrecorded.querySelector('[data-cross-surface]') ?? unrecorded);
    expect(pressedTeeth()).toEqual([]);
    expect(dentalApi.updateChart).not.toHaveBeenCalled();
  });

  it('selects the lower anterior teeth with two quick filters and shows the selection card (FR-028/FR-029)', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth({ 24: { status: 'missing' } }));

    await user.click(screen.getByRole('button', { name: 'Lower' }));
    await user.click(screen.getByRole('button', { name: 'Anterior' }));

    expect(screen.getByRole('button', { name: 'Anterior' })).toHaveAttribute('aria-pressed', 'true');
    expect(pressedTeeth().sort((a, b) => a - b)).toEqual([22, 23, 25, 26, 27]); // missing 24 skipped
    const card = screen.getByTestId('selection-card');
    expect(within(card).getByText('5 teeth selected')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Add condition to selected' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(pressedTeeth()).toEqual([]);
    expect(screen.queryByTestId('selection-card')).not.toBeInTheDocument();
  });

  it('adds teeth with Ctrl-click, accepts a missing tooth, and keeps the selection across a label-mode switch', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth({ 30: { status: 'missing' } }));

    await user.click(toothButton(3));
    await user.keyboard('{Control>}');
    await user.click(toothButton(14));
    await user.click(toothButton(30));
    await user.keyboard('{/Control}');
    expect(pressedTeeth().sort((a, b) => a - b)).toEqual([3, 14, 30]);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Numbering' }), 'palmer');
    expect(pressedTeeth().sort((a, b) => a - b)).toEqual([3, 14, 30]);
    expect(within(screen.getByTestId('selection-card')).getByText('└6')).toBeInTheDocument();

    await user.keyboard('{Control>}');
    await user.click(toothButton(14));
    await user.keyboard('{/Control}');
    expect(pressedTeeth().sort((a, b) => a - b)).toEqual([3, 30]);
  });

  it('adds one whole-tooth condition to every selected tooth through the bulk endpoint (FR-030)', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth());

    await user.click(screen.getByRole('button', { name: 'Lower' }));
    await user.click(screen.getByRole('button', { name: 'Anterior' }));
    await user.click(screen.getByRole('button', { name: 'Add condition to selected' }));

    expect(await screen.findByText('Add condition to 6 teeth')).toBeInTheDocument();
    expect(screen.getByTestId('bulk-whole-tooth')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Condition' }), 'calculus');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(dentalApi.addConditionsBulk).toHaveBeenCalledWith('chart1', {
        tooth_ids: ['t22', 't23', 't24', 't25', 't26', 't27'].sort(),
        condition: 'calculus',
        severity: 'mild',
        description: undefined,
        encounter_id: 'e1',
      }),
    );
    await waitFor(() => expect(dentalApi.listTeeth).toHaveBeenCalledTimes(2));
    expect(pressedTeeth()).toEqual([]);
  });

  it('shows no add action to a reader', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth(), reader);
    await user.click(screen.getByRole('button', { name: 'Upper' }));
    expect(screen.getByTestId('selection-card')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add condition to selected' })).not.toBeInTheDocument();
  });

  it('summarises the chart and refreshes after the teeth reload (FR-027)', async () => {
    await renderSection(adultTeeth({
      1: { status: 'missing' },
      19: { status: 'implant' },
      3: { conditions: [conditionFor({ id: 'a', condition: 'caries' })] },
      14: { conditions: [conditionFor({ id: 'b', condition: 'caries' })] },
    }));
    expect(screen.getByText('Chart summary')).toBeInTheDocument();
    expect(within(screen.getByTestId('summary-by-type')).getByText('Caries · 2')).toBeInTheDocument();
    expect(screen.getByText('Teeth with open findings').nextElementSibling).toHaveTextContent('2');
    expect(screen.getByText('Present').nextElementSibling).toHaveTextContent('30');
  });

  it('remembers the Palmer label mode for the user (FR-026, 014 FR-046)', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth());
    await user.selectOptions(screen.getByRole('combobox', { name: 'Numbering' }), 'palmer');
    expect(getPreference('tooth_label_mode')).toBe('palmer');
    await flushPreferences();
    expect(usersApi.updateMyPreferences).toHaveBeenLastCalledWith({ tooth_label_mode: 'palmer' });
  });

  it("reads the user's Palmer label mode back", async () => {
    await renderSection(adultTeeth(), { ...writer, preferences: { tooth_label_mode: 'palmer' } });
    expect(screen.getByRole('combobox', { name: 'Numbering' })).toHaveValue('palmer');
    expect(Array.from(document.querySelectorAll('svg text[aria-hidden="true"]')).map((el) => el.textContent)).toContain('6┘');
  });

  it('moves a notation chosen on this browser before 014 to the account (014 R5)', async () => {
    localStorage.setItem('dental.labelMode', 'palmer');
    await renderSection(adultTeeth());
    expect(screen.getByRole('combobox', { name: 'Numbering' })).toHaveValue('palmer');
    expect(localStorage.getItem('dental.labelMode')).toBeNull();
    await flushPreferences();
    expect(usersApi.updateMyPreferences).toHaveBeenLastCalledWith({ tooth_label_mode: 'palmer' });
  });
});

describe('<DentalChartSection> — amendment B', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(dentalApi.getChart).mockReset();
    vi.mocked(dentalApi.listTeeth).mockReset();
  });

  it('summarises existing work by kind (FR-038)', async () => {
    await renderSection(adultTeeth({ 3: { procedures: [workFor('crown')], procedure_count: 1 }, 14: { procedures: [workFor('filling', ['O'])], procedure_count: 1 } }));
    const chips = within(screen.getByTestId('summary-by-kind'));
    expect(chips.getByText('Filling · 1')).toBeInTheDocument();
    expect(chips.getByText('Crown · 1')).toBeInTheDocument();
  });

  it('says so when no work is recorded', async () => {
    await renderSection(adultTeeth());
    expect(screen.getByText('No recorded work')).toBeInTheDocument();
  });

  it('hides the work-view selector without treatment_plans:read (011 US5, T056)', async () => {
    const noPlanRead = { ...writer, permissions: ['dental_chart:read', 'dental_chart:write'] };
    await renderSection(adultTeeth(), noPlanRead);
    expect(screen.queryByRole('group', { name: 'Work view' })).not.toBeInTheDocument();
  });

  it('saves the chosen work view for the user and restores it from the account (011 US5, 014 FR-046)', async () => {
    const user = userEvent.setup();
    const withPlanRead = { ...writer, permissions: [...writer.permissions, 'treatment_plans:read'] };
    await renderSection(adultTeeth(), withPlanRead);
    const group = screen.getByRole('group', { name: 'Work view' });
    await user.click(within(group).getByRole('button', { name: 'Planned' }));
    expect(within(group).getByRole('button', { name: 'Planned' })).toHaveAttribute('aria-pressed', 'true');
    await flushPreferences();
    expect(usersApi.updateMyPreferences).toHaveBeenLastCalledWith({ chart_work_view: 'planned' });

    cleanup();
    await renderSection(adultTeeth(), { ...withPlanRead, preferences: { chart_work_view: 'planned' } });
    const group2 = screen.getByRole('group', { name: 'Work view' });
    expect(within(group2).getByRole('button', { name: 'Planned' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('falls back to Both on a corrupt stored work view (011 US5, T056)', async () => {
    const withPlanRead = { ...writer, permissions: [...writer.permissions, 'treatment_plans:read'] };
    localStorage.setItem('dental.workView', 'not-a-real-view');
    await renderSection(adultTeeth(), { ...withPlanRead, preferences: { chart_work_view: 'sideways' } });
    const group = screen.getByRole('group', { name: 'Work view' });
    expect(within(group).getByRole('button', { name: 'Both' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows the kind of each entry in the tooth procedure history (FR-036)', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth({ 3: { procedures: [workFor('crown')], procedure_count: 1 } }));
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([
      {
        id: 'tp1', kind: 'crown', surfaces: [], material: 'zirconia', shade: 'A2', notes: null, performed_at: '2026-09-23T10:00:00.000Z',
        procedure: { id: 'pr1', name: 'Porcelain crown', status: 'completed', performed_at: '2026-09-23T10:00:00.000Z', encounter: null, provider: null },
      },
    ]);
    await user.click(toothButton(3));
    const history = (await screen.findByText('Porcelain crown')).closest('tr')!;
    expect(within(history).getByText('Crown')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Kind' })).toBeInTheDocument();
  });
});

describe('<DentalChartSection> — tooth documents (012 US6)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(dentalApi.getChart).mockReset();
    vi.mocked(dentalApi.listTeeth).mockReset();
    vi.mocked(documentsApi.list).mockReset();
  });

  it('shows the tooth documents card with one tooth selected and calls list with the tooth number', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.list).mockResolvedValue({
      items: [{
        id: 'd1', patient_id: 'p1', branch_id: 'b1', encounter_id: null, uploaded_by: 'u1',
        file_name: 'xray.jpg', file_size: 2048, mime_type: 'image/jpeg', category: 'xray',
        title: null, description: null, tooth_numbers: [3], is_private: false,
        archived_at: null, archived_by: null,
        created_at: new Date('2026-02-01').toISOString(), updated_at: new Date('2026-02-01').toISOString(),
        uploader: { id: 'u1', first_name: 'Admin', last_name: 'User', first_name_ar: null, last_name_ar: null },
        archiver: null, encounter: null, previewable: true,
      }],
      total: 1, skip: 0, take: 20,
    });
    await renderSection(adultTeeth());

    await user.click(toothButton(3));

    expect(await screen.findByText('X-rays & photos')).toBeInTheDocument();
    await waitFor(() =>
      expect(documentsApi.list).toHaveBeenCalledWith('p1', expect.objectContaining({ tooth: 3 }))
    );
    expect(await screen.findByText('xray.jpg')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload X-ray or photo' })).toBeInTheDocument();
  });

  it('is absent when several teeth are selected', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    await renderSection(adultTeeth());

    await user.click(screen.getByRole('button', { name: 'Upper' }));
    expect(screen.getByTestId('selection-card')).toBeInTheDocument();
    expect(screen.queryByText('X-rays & photos')).not.toBeInTheDocument();
  });

  it('is absent without documents grants', async () => {
    const user = userEvent.setup();
    const noDocs = { ...writer, permissions: ['dental_chart:read', 'dental_chart:write'] };
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    await renderSection(adultTeeth(), noDocs);

    await user.click(toothButton(3));

    expect(screen.queryByText('X-rays & photos')).not.toBeInTheDocument();
    expect(documentsApi.list).not.toHaveBeenCalled();
  });

  it('keeps the tooth selected and its panel open after a single-tooth save (013 B010-2)', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(dentalApi.addCondition).mockReset().mockResolvedValue(conditionFor({ id: 'n1', tooth_record_id: 't14' }));
    await renderSection(adultTeeth());
    await user.click(toothButton(14));
    expect(await screen.findByText('Tooth 14')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add condition' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dentalApi.addCondition).toHaveBeenCalledWith('t14', expect.objectContaining({ encounter_id: 'e1' })));
    await waitFor(() => expect(dentalApi.listTeeth).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Tooth 14')).toBeInTheDocument();
    expect(screen.getByText('X-rays & photos')).toBeInTheDocument();
    expect(screen.getByTestId('odontogram')).toBeInTheDocument();
    expect(pressedTeeth()).toEqual([14]);
    expect(dentalApi.getChart).toHaveBeenCalledTimes(1);
  });

  it('brings the selection card into view after a region filter (014 S010-4)', async () => {
    const user = userEvent.setup();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    await renderSection(adultTeeth());
    scrollIntoView.mockClear();
    await user.click(screen.getByRole('button', { name: 'Lower' }));
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    const target = scrollIntoView.mock.contexts.at(-1) as HTMLElement;
    expect(within(target).getByRole('button', { name: 'Add condition to selected' })).toBeInTheDocument();
  });
});

describe('<DentalChartSection> — responsibility context', () => {
  it('sends the active encounter when saving shared chart settings from the visit', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth());
    await user.click(screen.getByRole('button', { name: 'Chart settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Chart settings' });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dentalApi.updateChart).toHaveBeenCalledWith('chart1', { chart_type: 'adult', expected_updated_at: CHART.last_updated_at, encounter_id: 'e1' }));
  });

  it('does not offer chart initialization without a visit context in strict mode', async () => {
    vi.mocked(dentalApi.getChart).mockResolvedValue(null);
    renderPage(<ToastProvider><DentalChartSection patientId="p1" responsibilityMode="strict" /></ToastProvider>, { user: writer });

    expect(await screen.findByText('Open the active visit to edit this chart.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Initialise chart' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Chart type' })).not.toBeInTheDocument();
    expect(dentalApi.initChart).not.toHaveBeenCalled();
  });

  it('sends the active encounter when initializing a chart from the visit', async () => {
    vi.mocked(dentalApi.getChart).mockResolvedValue(null);
    vi.mocked(dentalApi.initChart).mockReset().mockResolvedValue(CHART);
    renderPage(<ToastProvider><DentalChartSection patientId="p1" encounterId="e1" responsibilityMode="strict" /></ToastProvider>, { user: writer });
    await userEvent.click(await screen.findByRole('button', { name: 'Initialise chart' }));

    await waitFor(() => expect(dentalApi.initChart).toHaveBeenCalledWith('p1', { chart_type: 'adult', encounter_id: 'e1' }));
  });

  it('keeps shared chart settings read-only without a visit context in strict mode', async () => {
    await renderSection(adultTeeth(), writer, { encounterId: null, responsibilityMode: 'strict' });
    await userEvent.click(screen.getByRole('button', { name: 'Chart settings' }));

    const dialog = await screen.findByRole('dialog', { name: 'Chart settings' });
    expect(within(dialog).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(within(dialog).getAllByRole('button', { name: 'Close' })).toHaveLength(2);
    expect(dentalApi.updateChart).not.toHaveBeenCalled();
  });

  it('fails closed when responsibility policy cannot be verified', async () => {
    vi.mocked(dentalApi.getChart).mockResolvedValue(null);
    renderPage(<ToastProvider><DentalChartSection patientId="p1" responsibilityMode="unknown" /></ToastProvider>, { user: writer });

    expect(await screen.findByText('Edit access could not be verified. Chart changes are disabled.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Initialise chart' })).not.toBeInTheDocument();
    expect(dentalApi.initChart).not.toHaveBeenCalled();
  });
});

/** 015 US3 — bulk status, single-tooth planning, documents markers. */
describe('<DentalChartSection> — 015 US3', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(dentalApi.getChart).mockReset();
    vi.mocked(dentalApi.listTeeth).mockReset();
    vi.mocked(dentalApi.setStatusBulk).mockReset().mockResolvedValue({ updated: [], unchanged: 0 });
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(treatmentPlansApi.listForPatient).mockReset().mockResolvedValue({ items: [] } as never);
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
  });

  it('sets one status for every selected tooth in one request and keeps the selection (S010-2b)', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth());
    await user.click(screen.getByRole('button', { name: 'Lower' }));
    const selected = pressedTeeth();
    expect(selected.length).toBeGreaterThan(1);

    await user.click(within(screen.getByTestId('selection-card')).getByRole('radio', { name: 'Missing' }));

    await waitFor(() => expect(dentalApi.setStatusBulk).toHaveBeenCalledTimes(1));
    const [chartId, ids, status] = vi.mocked(dentalApi.setStatusBulk).mock.calls[0];
    expect(vi.mocked(dentalApi.setStatusBulk).mock.calls[0][3]).toBe('e1');
    expect(chartId).toBe('chart1');
    expect(status).toBe('missing');
    expect([...ids].sort()).toEqual(selected.map((n) => `t${n}`).sort());
    expect(await screen.findByText(`${selected.length} teeth set to Missing`)).toBeInTheDocument();
    await waitFor(() => expect(dentalApi.listTeeth).toHaveBeenCalledTimes(2));
    expect(pressedTeeth()).toEqual(selected);
    expect(screen.getByTestId('selection-card')).toBeInTheDocument();
  });

  it('shows the refusal message and keeps the selection when the request fails', async () => {
    const user = userEvent.setup();
    vi.mocked(dentalApi.setStatusBulk).mockRejectedValue(makeApiError(409, 'Patient is inactive'));
    await renderSection(adultTeeth());
    await user.click(screen.getByRole('button', { name: 'Upper' }));
    await user.click(within(screen.getByTestId('selection-card')).getByRole('radio', { name: 'Implant' }));
    expect(await screen.findByText('Patient is inactive')).toBeInTheDocument();
    expect(pressedTeeth().length).toBeGreaterThan(1);
  });

  it('offers no Set status to a reader', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth(), reader);
    await user.click(screen.getByRole('button', { name: 'Upper' }));
    expect(within(screen.getByTestId('selection-card')).queryByText('Set status')).not.toBeInTheDocument();
  });

  const renderPlanning = async (user: typeof writer, allowPlan: boolean) => {
    vi.mocked(dentalApi.getChart).mockResolvedValue(CHART);
    vi.mocked(dentalApi.listTeeth).mockResolvedValue(adultTeeth());
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
    renderPage(<ToastProvider><DentalChartSection patientId="p1" allowPlan={allowPlan} /></ToastProvider>, { user });
    await screen.findByTestId('odontogram');
  };
  const planner = { ...writer, permissions: [...writer.permissions, 'treatment_plans:write'] };

  it('plans a procedure for the one selected tooth (S011-4)', async () => {
    const user = userEvent.setup();
    await renderPlanning(planner, true);
    await user.click(toothButton(14));
    await user.click(await screen.findByRole('button', { name: 'Plan procedure' }));
    expect(await screen.findByRole('dialog', { name: 'Plan procedure for 1 tooth' })).toBeInTheDocument();
  });

  it('hides Plan procedure in the encounter modal (allowPlan off) and without treatment_plans:write', async () => {
    const user = userEvent.setup();
    await renderPlanning(planner, false);
    await user.click(toothButton(14));
    await screen.findByText('Tooth 14');
    expect(screen.queryByRole('button', { name: 'Plan procedure' })).not.toBeInTheDocument();
    cleanup();

    await renderPlanning(writer, true);
    await user.click(toothButton(14));
    await screen.findByText('Tooth 14');
    expect(screen.queryByRole('button', { name: 'Plan procedure' })).not.toBeInTheDocument();
  });

  it('marks teeth that have X-rays or photos and puts their documents card before the panel (S012-12)', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.toothCounts).mockResolvedValue({ '14': 2 });
    await renderSection(adultTeeth());
    await waitFor(() => expect(toothButton(14).querySelector('[data-marker="docs"]')).not.toBeNull());
    expect(toothButton(3).querySelector('[data-marker="docs"]')).toBeNull();

    await user.click(toothButton(14));
    const card = await screen.findByText('X-rays & photos');
    const panel = await screen.findByText('Tooth 14');
    expect(card.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('does not ask for tooth counts without documents:read', async () => {
    const noDocs = { ...writer, permissions: ['dental_chart:read', 'dental_chart:write'] };
    await renderSection(adultTeeth(), noDocs);
    expect(documentsApi.toothCounts).not.toHaveBeenCalled();
  });

  it('asks again when a document of the patient changes', async () => {
    const user = userEvent.setup();
    function Bump() {
      const { bump } = useDocumentsRefresh();
      return <button onClick={bump}>bump-documents</button>;
    }
    vi.mocked(dentalApi.getChart).mockResolvedValue(CHART);
    vi.mocked(dentalApi.listTeeth).mockResolvedValue(adultTeeth());
    renderPage(
      <ToastProvider>
        <DocumentsRefreshProvider>
          <Bump />
          <DentalChartSection patientId="p1" />
        </DocumentsRefreshProvider>
      </ToastProvider>,
      { user: writer },
    );
    await screen.findByTestId('odontogram');
    await waitFor(() => expect(documentsApi.toothCounts).toHaveBeenCalledTimes(1));
    await user.click(screen.getByText('bump-documents'));
    await waitFor(() => expect(documentsApi.toothCounts).toHaveBeenCalledTimes(2));
  });
});

const advanced = { ...writer, preferences: { chart_style: 'advanced' } };

describe('<DentalChartSection> — 016 chart style', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(dentalApi.getChart).mockReset();
    vi.mocked(dentalApi.listTeeth).mockReset();
  });

  it('shows Basic by default and switches to Advanced through the preference (FR-001, FR-002, FR-027)', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth());
    const style = screen.getByRole('radiogroup', { name: 'Chart style' });
    expect(within(style).getByRole('radio', { name: 'Basic' })).toBeChecked();
    expect(screen.queryByTestId('anatomical-chart')).not.toBeInTheDocument();

    await user.click(within(style).getByRole('radio', { name: 'Advanced' }));
    expect(getPreference('chart_style')).toBe('advanced');
    expect(await screen.findByTestId('anatomical-chart')).toBeInTheDocument();
    expect(screen.queryByTestId('odontogram')).not.toBeInTheDocument();
    await flushPreferences();
    expect(usersApi.updateMyPreferences).toHaveBeenLastCalledWith({ chart_style: 'advanced' });
  });

  it('renders Advanced directly when the account says so', async () => {
    await renderSection(adultTeeth(), advanced);
    expect(screen.getByRole('radio', { name: 'Advanced' })).toBeChecked();
  });

  it('selects, multi-selects, filters and keeps the selection after a save on Advanced (FR-015)', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth(), advanced);
    await user.click(toothButton(3));
    expect(pressedTeeth()).toEqual([3]);
    await user.keyboard('{Control>}');
    await user.click(toothButton(14));
    await user.click(toothButton(20));
    await user.keyboard('{/Control}');
    const card = screen.getByTestId('selection-card');
    expect(within(card).getByRole('button', { name: 'Add condition to selected' })).toBeInTheDocument();
    expect(within(card).getByLabelText('Set status')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Upper' }));
    expect(pressedTeeth()).toHaveLength(16);

    toothButton(30).focus();
    await user.keyboard('{Enter}');
    expect(pressedTeeth()).toEqual([30]);
  });

  it('pre-fills Add condition with the surface clicked on the top view, and drops it when the selection moves (FR-016)', async () => {
    const user = userEvent.setup();
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
    await renderSection(adultTeeth(), advanced);
    // Universal 19 is FDI 36 — a molar, so its surfaces are M, D, B, L and O.
    await user.click(document.querySelector('g[data-tooth-number="19"] [data-cross-surface="D"]')!);
    expect(pressedTeeth()).toEqual([19]);
    await user.click(await screen.findByRole('button', { name: 'Add condition' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('[data-surface="D"]')).toHaveAttribute('aria-pressed', 'true');
  });
  // ---- 018 (guided visit, research R4): refreshKey / onTeethChange / onPlanChange ---------------------------------
  it('reloads the teeth in place when refreshKey changes, keeping the selection, and reports the teeth (018)', async () => {
    const user = userEvent.setup();
    vi.mocked(dentalApi.getChart).mockResolvedValue(CHART);
    vi.mocked(dentalApi.listTeeth).mockResolvedValue(adultTeeth());
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
    const onTeethChange = vi.fn();
    const Host = () => {
      const [key, setKey] = useState(0);
      return (
        <>
          <button onClick={() => setKey((k) => k + 1)}>bump</button>
          <DentalChartSection patientId="p1" encounterId="e1" refreshKey={key} onTeethChange={onTeethChange} />
        </>
      );
    };
    renderPage(<ToastProvider><Host /></ToastProvider>, { user: writer });
    await screen.findByTestId('odontogram');
    await waitFor(() => expect(onTeethChange).toHaveBeenCalledTimes(1));
    expect(onTeethChange.mock.calls[0][0]).toHaveLength(32);
    await user.click(toothButton(14));
    expect(pressedTeeth()).toEqual([14]);

    const withCaries = adultTeeth({ 14: { conditions: [conditionFor({ id: 'c9', condition: 'caries', encounter_id: 'e1' })] } });
    vi.mocked(dentalApi.listTeeth).mockResolvedValue(withCaries);
    await user.click(screen.getByRole('button', { name: 'bump' }));
    await waitFor(() => expect(dentalApi.listTeeth).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onTeethChange).toHaveBeenCalledTimes(2));
    expect(onTeethChange.mock.calls[1][0].find((t: dentalApi.Tooth) => t.tooth_number === 14).conditions).toHaveLength(1);
    expect(pressedTeeth()).toEqual([14]);
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  it('calls onPlanChange after planning a tooth, and a plan it creates carries the visit (018)', async () => {
    const user = userEvent.setup();
    vi.mocked(dentalApi.getChart).mockResolvedValue(CHART);
    vi.mocked(dentalApi.listTeeth).mockResolvedValue(adultTeeth());
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([]);
    vi.mocked(treatmentPlansApi.listForPatient).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    vi.mocked(treatmentPlansApi.create).mockReset().mockResolvedValue({ id: 'newplan' } as treatmentPlansApi.PlanDetail);
    vi.mocked(treatmentPlansApi.addPhase).mockReset().mockResolvedValue({ id: 'newphase' } as treatmentPlansApi.TreatmentPhase);
    vi.mocked(treatmentPlansApi.addItemsForTeeth).mockReset().mockResolvedValue({} as treatmentPlansApi.PlanDetail);
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [{ id: 's1', name: 'Fissure sealant', duration: 20, default_price: '60.00', status: 'active', dental_kind: 'sealant' }] });
    const onPlanChange = vi.fn();
    const planningUser = { ...writer, permissions: [...writer.permissions, 'treatment_plans:write'] };
    renderPage(<ToastProvider><DentalChartSection patientId="p1" encounterId="e1" allowPlan onPlanChange={onPlanChange} /></ToastProvider>, { user: planningUser });
    await screen.findByTestId('odontogram');
    await user.click(toothButton(14));
    await user.click(await screen.findByRole('button', { name: 'Plan procedure' }));
    await user.type(await screen.findByLabelText(/New plan title/), 'From the chart');
    await user.type(screen.getByLabelText(/New phase name/), 'Phase 1');
    await user.selectOptions(screen.getByLabelText(/Service/), 's1');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onPlanChange).toHaveBeenCalledTimes(1));
    expect(treatmentPlansApi.create).toHaveBeenCalledWith({ patient_id: 'p1', title: 'From the chart', encounter_id: 'e1' });
  });
});

describe('<DentalChartSection> — 021 US13 (T122/T123 fix): chart Image / Print-Save-PDF menus', () => {
  beforeEach(() => {
    vi.mocked(dentalApi.getChart).mockReset();
    vi.mocked(dentalApi.listTeeth).mockReset();
    vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
  });

  it('offers the Image and Print/Save menus next to the chart settings action', async () => {
    await renderSection(adultTeeth());
    expect(screen.getByRole('button', { name: 'Image' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /print \/ save/i })).toBeInTheDocument();
  });

  // 062 (FR-005): the chart prints as the same PDF as Save PDF (through printPdf) - the application page is never printed.
  it('prints the chart report as a PDF and records the report event, never window.print', async () => {
    const user = userEvent.setup();
    vi.mocked(printPdf).mockClear();
    await renderSection(adultTeeth());
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    await user.click(screen.getByRole('button', { name: /print \/ save/i }));
    await user.click(await screen.findByText(/^print$/i));
    await waitFor(() => expect(printPdf).toHaveBeenCalledTimes(1));
    expect(printSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'chart', format: 'pdf' })));
  });

  it('opens the Image popover with PNG/SVG choices', async () => {
    const user = userEvent.setup();
    await renderSection(adultTeeth());
    await user.click(screen.getByRole('button', { name: 'Image' }));
    expect(await screen.findByText('PNG')).toBeInTheDocument();
    expect(screen.getByText('SVG')).toBeInTheDocument();
  });

  it('reads the patient for the chart report when Save PDF is chosen (the lazy `reports/ChartReport` chunk and the patient fetch run together)', async () => {
    const user = userEvent.setup();
    vi.mocked(patientsApi.get).mockResolvedValue({ id: 'p1', patient_number: 'P-1', first_name: 'Sara', last_name: 'Ali' } as patientsApi.Patient);
    await renderSection(adultTeeth());
    await user.click(screen.getByRole('button', { name: /print \/ save/i }));
    await user.click(await screen.findByText(/save pdf/i));
    await waitFor(() => expect(patientsApi.get).toHaveBeenCalledWith('p1'));
  });
});
