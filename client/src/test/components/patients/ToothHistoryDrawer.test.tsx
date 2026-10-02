import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, useLocation } from 'react-router-dom';
import { ToothHistoryDrawer } from '../../../components/patients/ToothHistoryDrawer';
import ToothPanel from '../../../components/dental/ToothPanel';
import DentalChartSection from '../../../components/dental/DentalChartSection';
import { PerioEntryGrid } from '../../../components/perio/PerioEntryGrid';
import { OverviewTab } from '../../../components/patients/hub/OverviewTab';
import * as patientsApi from '../../../api/patients';
import * as dentalApi from '../../../api/dental';
import * as documentsApi from '../../../api/documents';
import type { PerioExamDetail, PerioTooth } from '../../../api/perio';
import { ToastProvider } from '../../../components/ui/Toast';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
import { adultTeeth, toothFor } from '../dental/fixtures';
import { summaryFor } from './hub/fixtures';

vi.mock('../../../api/patients');
vi.mock('../../../api/dental');
vi.mock('../../../api/documents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/documents')>();
  return { ...actual, list: vi.fn(), get: vi.fn(), fetchFile: vi.fn(), toothCounts: vi.fn() };
});

type Entry = patientsApi.ToothHistoryEntry;

const KINDS: patientsApi.ToothHistoryKind[] = ['status', 'conditions', 'procedures', 'findings', 'plans', 'perio', 'documents'];
const doctor = { id: 'u2', name: 'Dina Doctor', name_ar: null };

/** One record of every kind for tooth 3, newest first, as the API sends them. */
const ENTRIES: Entry[] = [
  {
    kind: 'perio', occurred_at: '2026-03-05T12:00:00.000Z', source: { type: 'perio_exam', id: 'x2' }, trend: 'worse',
    data: {
      tooth_number: 3, exam_date: '2026-03-05', implant: false, max_pd: 6, bleeding_sites: 2, measured_sites: 6, suppuration_sites: 0, mobility: 1, furcation: 2,
      max_recession: 2, previous: { exam_id: 'x1', exam_date: '2026-01-05', max_pd: 4, bleeding_sites: 0 },
    },
  },
  {
    kind: 'plans', occurred_at: '2026-03-01T08:00:00.000Z', source: { type: 'treatment_plan', id: 'tp1', number: 'TP-00001' },
    data: { tooth_number: 3, item_id: 'pp1', name: 'Zirconia crown', dental_kind: 'crown', surfaces: [], status: 'planned', scheduled_date: null, completed_date: null, plan_title: 'Upper arch', plan_status: 'accepted' },
  },
  {
    kind: 'documents', occurred_at: '2026-02-01T12:00:00.000Z', source: { type: 'document', id: 'd1' },
    data: { tooth_number: 3, title: 'Bitewing right', file_name: 'bw.png', category: 'xray', mime_type: 'image/png', is_private: false, archived: true, tooth_numbers: [3] },
  },
  {
    kind: 'procedures', occurred_at: '2026-02-01T10:00:00.000Z', source: { type: 'encounter', id: 'e2', number: 'ENC-00002' },
    data: { tooth_number: 3, procedure_id: 'pr1', name: 'Composite filling', kind: 'filling', surfaces: ['O'], material: 'Composite', shade: null, status: 'completed', provider: doctor, covered: false },
  },
  {
    kind: 'findings', occurred_at: '2026-01-10T09:05:00.000Z', source: { type: 'encounter', id: 'e1', number: 'ENC-00001' },
    data: { tooth_number: 3, finding_id: 'f1', finding_kind: 'diagnosis', name: 'Dentine caries', name_ar: 'تسوس العاج', code: 'K02.52', certainty: 'confirmed', tooth_numbers: [3, 14], encounter_status: 'completed' },
  },
  {
    kind: 'conditions', occurred_at: '2026-01-10T09:00:00.000Z', source: { type: 'encounter', id: 'e1', number: 'ENC-00001' },
    data: { tooth_number: 3, condition_id: 'c1', event: 'recorded', condition: 'caries', surfaces: ['O'], severity: 'moderate', status: 'treated', description: null },
  },
  {
    kind: 'status', occurred_at: '2025-12-01T10:00:00.000Z', source: { type: 'tooth', id: 't3' },
    data: { tooth_number: 3, changes: { status: { before: 'present', after: 'impacted' } }, by: doctor },
  },
];

const historyOf = (tooth_number: number, entries: Entry[] = ENTRIES, kinds = KINDS): patientsApi.ToothHistory => ({ tooth_number, kinds, entries });

const clinician = { ...adminUser, permissions: [...adminUser.permissions, 'dental_chart:read', 'dental_chart:write', 'treatment_plans:read'] };

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}</p>;
};

const renderDrawer = (toothNumber = 3, user = clinician) =>
  renderPage(<ToothHistoryDrawer open patientId="p1" toothNumber={toothNumber} onClose={vi.fn()} />, {
    user,
    extraRoutes: (
      <>
        <Route path="/encounters/:id" element={<Where />} />
        <Route path="/treatment-plans/:id" element={<Where />} />
        <Route path="/patients/:patientId/perio/:examId" element={<Where />} />
      </>
    ),
  });

/** The list item of the entry whose text matches `text`. */
const entryOf = async (text: string | RegExp) => (await screen.findByText(text)).closest('li') as HTMLElement;

/** 021 US2 (FR-012–FR-015, ui §3): the tooth history side sheet and the places it opens from. */
describe('<ToothHistoryDrawer>', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.toothHistory).mockReset().mockResolvedValue(historyOf(3));
    vi.mocked(documentsApi.get).mockReset();
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
  });

  it('is a side sheet titled with the tooth in the user\'s notation, reading the history of that tooth', async () => {
    renderDrawer(3, { ...clinician, preferences: { tooth_label_mode: 'fdi' } });
    const sheet = await screen.findByRole('dialog', { name: 'Tooth 16 history' });
    expect(sheet).toHaveAttribute('data-variant', 'sheet');
    expect(patientsApi.toothHistory).toHaveBeenCalledWith('p1', 3);
    // The finding names its teeth in the same notation.
    expect(await within(sheet).findByText('Teeth 16, 26')).toBeInTheDocument();
  });

  it('describes every entry in one line, grouped by date, newest first', async () => {
    renderDrawer();
    const sheet = await screen.findByRole('dialog', { name: 'Tooth 3 history' });
    expect(await within(sheet).findByText('PD max 6 mm · BOP 2/6 · M1 · F2 · Rec 2 mm')).toBeInTheDocument();
    expect(within(await entryOf('PD max 6 mm · BOP 2/6 · M1 · F2 · Rec 2 mm')).getByText('Worse')).toBeInTheDocument();
    expect(within(sheet).getByText('Zirconia crown')).toBeInTheDocument();
    expect(within(await entryOf('Bitewing right')).getByText('Archived')).toBeInTheDocument();
    expect(within(await entryOf('Composite filling')).getByText('Filling · Composite · O')).toBeInTheDocument();
    expect(within(await entryOf('Dentine caries')).getByText('Confirmed')).toBeInTheDocument();
    expect(within(sheet).getByText('Caries recorded')).toBeInTheDocument();
    expect(within(sheet).getByText('Status: Present → Impacted')).toBeInTheDocument();

    // One heading per day, in order; records of the same day share theirs.
    const days = within(sheet).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(days).toHaveLength(5);
    const order = within(sheet).getAllByRole('listitem').map((li) => li.getAttribute('data-kind'));
    expect(order).toEqual(['perio', 'plans', 'documents', 'procedures', 'findings', 'conditions', 'status']);
  });

  it('links each entry to its visit, plan or exam', async () => {
    const user = userEvent.setup();
    renderDrawer();
    expect(within(await entryOf('Composite filling')).getByRole('link', { name: 'Visit ENC-00002' })).toHaveAttribute('href', '/encounters/e2');
    expect(within(await entryOf('Zirconia crown')).getByRole('link', { name: 'Plan TP-00001' })).toHaveAttribute('href', '/treatment-plans/tp1');
    const exam = within(await entryOf('PD max 6 mm · BOP 2/6 · M1 · F2 · Rec 2 mm')).getByRole('link', { name: /^Exam of / });
    expect(exam).toHaveAttribute('href', '/patients/p1/perio/x2');
    expect(within(await entryOf('Status: Present → Impacted')).queryByRole('link')).toBeNull();
    await user.click(within(await entryOf('Dentine caries')).getByRole('link', { name: 'Visit ENC-00001' }));
    expect(await screen.findByText('target /encounters/e1')).toBeInTheDocument();
  });

  it('opens a document in the viewer', async () => {
    const user = userEvent.setup();
    vi.mocked(documentsApi.get).mockReturnValue(new Promise(() => {}));
    renderDrawer();
    await user.click(within(await entryOf('Bitewing right')).getByRole('button', { name: 'Open document' }));
    expect(documentsApi.get).toHaveBeenCalledWith('d1');
  });

  it('shows a visit number without a link to a user who may not open visits', async () => {
    renderDrawer(3, { ...clinician, permissions: clinician.permissions.filter((p) => p !== 'encounters:read') });
    const row = await entryOf('Composite filling');
    expect(within(row).queryByRole('link')).toBeNull();
    expect(within(row).getByText('Visit ENC-00002')).toBeInTheDocument();
  });

  it('filters by kind with chips — only the kinds the user may read are offered', async () => {
    const user = userEvent.setup();
    vi.mocked(patientsApi.toothHistory).mockResolvedValue(historyOf(3, ENTRIES, ['status', 'conditions', 'procedures', 'findings', 'perio']));
    renderDrawer();
    const sheet = await screen.findByRole('dialog', { name: 'Tooth 3 history' });
    const filters = within(sheet).getByRole('group', { name: 'Filter by kind' });
    expect(within(filters).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Status', 'Conditions', 'Procedures', 'Findings', 'Periodontal']);

    await user.click(within(filters).getByRole('button', { name: 'Periodontal' }));
    expect(within(filters).getByRole('button', { name: 'Periodontal' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(sheet).getAllByRole('listitem').map((li) => li.getAttribute('data-kind'))).toEqual(['perio']);

    await user.click(within(filters).getByRole('button', { name: 'Procedures' }));
    expect(within(sheet).getAllByRole('listitem').map((li) => li.getAttribute('data-kind'))).toEqual(['perio', 'procedures']);

    await user.click(within(filters).getByRole('button', { name: 'All' }));
    expect(within(sheet).getAllByRole('listitem')).toHaveLength(ENTRIES.length);
  });

  it('labels the records of the primary tooth at the same site, in the user\'s notation', async () => {
    const primary: Entry = {
      kind: 'procedures', occurred_at: '2019-06-01T10:00:00.000Z', source: { type: 'encounter', id: 'e0', number: 'ENC-00000' },
      data: { tooth_number: 55, procedure_id: 'pr0', name: 'Simple extraction', kind: 'extraction', surfaces: [], material: null, shade: null, status: 'completed', provider: doctor, covered: false },
    };
    vi.mocked(patientsApi.toothHistory).mockResolvedValue(historyOf(4, [primary]));
    renderDrawer(4);
    const sheet = await screen.findByRole('dialog', { name: 'Tooth 4 history' });
    expect(within(sheet).getByText('Includes primary tooth A')).toBeInTheDocument();
    expect(within(await entryOf('Simple extraction')).getByText('Tooth A')).toBeInTheDocument();
  });

  it('shows an empty state, and another one when the chosen kinds have nothing', async () => {
    const user = userEvent.setup();
    vi.mocked(patientsApi.toothHistory).mockResolvedValue(historyOf(30, []));
    renderDrawer(30);
    expect(await screen.findByText('Nothing recorded for this tooth yet')).toBeInTheDocument();

    vi.mocked(patientsApi.toothHistory).mockResolvedValue(historyOf(3, [ENTRIES[0]]));
    renderDrawer(3);
    const sheet = await screen.findByRole('dialog', { name: 'Tooth 3 history' });
    await user.click(within(within(sheet).getByRole('group', { name: 'Filter by kind' })).getByRole('button', { name: 'Documents & images' }));
    expect(within(sheet).getByText('Nothing of the chosen kinds')).toBeInTheDocument();
  });
});

describe('opening the tooth history', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.toothHistory).mockReset().mockResolvedValue(historyOf(3));
    vi.mocked(dentalApi.toothProcedures).mockReset().mockResolvedValue([]);
    vi.mocked(documentsApi.toothCounts).mockReset().mockResolvedValue({});
    vi.mocked(documentsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
  });

  it('offers History on the tooth panel only when the host can open it', async () => {
    const user = userEvent.setup();
    const onHistory = vi.fn();
    const panel = (extra: Partial<Parameters<typeof ToothPanel>[0]> = {}) => (
      <MemoryRouter>
        <ToastProvider>
          <ToothPanel tooth={toothFor(3)} canWrite={false} onUpdated={() => {}} onAddCondition={() => {}} onEditCondition={() => {}} {...extra} />
        </ToastProvider>
      </MemoryRouter>
    );
    const { unmount } = rtlRender(panel());
    await screen.findByText('Conditions');
    expect(screen.queryByRole('button', { name: 'History' })).toBeNull();
    unmount();
    rtlRender(panel({ onHistory }));
    await user.click(await screen.findByRole('button', { name: 'History' }));
    expect(onHistory).toHaveBeenCalled();
  });

  it('opens from the chart\'s tooth panel (hub Chart tab and the visit chart)', async () => {
    const user = userEvent.setup();
    vi.mocked(dentalApi.getChart).mockResolvedValue({ id: 'chart1', patient_id: 'p1', chart_type: 'adult', notes: null, last_updated_at: '', created_at: '' });
    vi.mocked(dentalApi.listTeeth).mockResolvedValue(adultTeeth());
    renderPage(<DentalChartSection patientId="p1" encounterId="e1" />, { user: clinician });
    await screen.findByTestId('odontogram');
    await user.click(document.querySelector('g[data-tooth-number="3"]') as SVGGElement);
    await user.click(await screen.findByRole('button', { name: 'History' }));
    expect(await screen.findByRole('dialog', { name: 'Tooth 3 history' })).toBeInTheDocument();
    expect(patientsApi.toothHistory).toHaveBeenCalledWith('p1', 3);
  });

  it('opens from a tooth on the hub\'s Conditions by type card', async () => {
    const user = userEvent.setup();
    renderPage(
      <OverviewTab summary={summaryFor({ conditions_by_type: { caries: 2 }, condition_teeth: { caries: [3, 14] } })} onOpenTab={vi.fn()} onOpenAppointment={vi.fn()} onOpenDocument={vi.fn()} />,
      { user: clinician },
    );
    await user.click(await screen.findByRole('button', { name: 'History of tooth 14' }));
    expect(await screen.findByRole('dialog', { name: 'Tooth 14 history' })).toBeInTheDocument();
    expect(patientsApi.toothHistory).toHaveBeenCalledWith('p1', 14);
  });

  describe('from the perio grid', () => {
    const tooth = (n: number): PerioTooth => ({
      tooth_number: n, skipped: false, implant: false, implant_status: null, mobility: null,
      furcation: { b: null, l: null, m: null, d: null },
      phenotype: null, ktw_b: null, ktw_l: null, miller_b: null, miller_l: null,
      cej_visible_b: null, cej_visible_l: null, step_b: null, step_l: null, cairo_b: null, cairo_l: null, copied_layers: [],
      notes: null, updated_at: '2026-09-30T08:00:00.000Z', sites: {},
    });
    const exam: PerioExamDetail = {
      id: 'x1', exam_date: '2026-09-30', status: 'completed', exam_type: 'initial', exam_type_label: null,
      examiner: { id: 'u2', name: 'Dina Doctor', name_ar: null }, encounter_id: null, summary: null, indices: [], completed_at: null,
      branch_id: 'b1', patient_id: 'p1', examiner_id: 'u2', notes: null, was_completed: true, completed_by: null, created_at: '', updated_at: '',
      teeth: Array.from({ length: 32 }, (_, i) => tooth(i + 1)),
    };

    const Grid = ({ onToothHistory }: { onToothHistory?: (n: number) => void }) => {
      const [opened, setOpened] = useState<number | null>(null);
      return (
        <>
          <PerioEntryGrid exam={exam} readOnly labelMode="universal" onSaveTooth={vi.fn()} onToothHistory={onToothHistory ?? setOpened} />
          <p>opened {opened ?? '-'}</p>
        </>
      );
    };

    it('has a History action in each tooth header, outside the grid\'s tab order', async () => {
      const user = userEvent.setup();
      rtlRender(<Grid />);
      const header = document.querySelector('[data-tooth-header="14"]') as HTMLElement;
      const action = within(header).getByRole('button', { name: 'History of tooth 14' });
      expect(action).toHaveAttribute('tabindex', '-1');
      await user.click(action);
      expect(screen.getByText('opened 14')).toBeInTheDocument();
      // The grid keeps one tab stop: its current cell.
      expect(within(screen.getByRole('grid')).getAllByRole('gridcell').filter((c) => c.getAttribute('tabindex') === '0')).toHaveLength(1);
    });

    it('opens the history of the tooth under the cursor with H, also in a read-only exam', () => {
      rtlRender(<Grid />);
      const cell = document.querySelector('[data-cell="5:pd:b"]') as HTMLElement;
      cell.focus();
      fireEvent.keyDown(cell, { code: 'KeyH', key: 'h' });
      expect(screen.getByText('opened 5')).toBeInTheDocument();
    });

    it('has no History action without a handler', () => {
      rtlRender(<PerioEntryGrid exam={exam} readOnly labelMode="universal" onSaveTooth={vi.fn()} />);
      expect(screen.queryByRole('button', { name: /History of tooth/ })).toBeNull();
    });
  });
});

/** 021 US7 (FR-046, FR-047): chart mobility and the orthodontic markers are listed in words, ortho layer hidden or not. */
describe('<ToothHistoryDrawer> — mobility and orthodontic markers (021 US7)', () => {
  it('names each changed field and its values', async () => {
    vi.mocked(patientsApi.toothHistory).mockReset().mockResolvedValue(
      historyOf(8, [
        {
          kind: 'status', occurred_at: '2026-10-02T10:00:00.000Z', source: { type: 'tooth', id: 't8' },
          data: { tooth_number: 8, changes: { ortho_appliance: { before: null, after: 'bracket' }, ortho_rotated: { before: false, after: true } }, by: doctor },
        },
        {
          kind: 'status', occurred_at: '2026-10-01T10:00:00.000Z', source: { type: 'tooth', id: 't8' },
          data: { tooth_number: 8, changes: { mobility: { before: null, after: 2 }, missing_detail: { before: 'fresh_socket', after: null } }, by: doctor },
        },
      ]),
    );
    renderDrawer(8);
    const sheet = await screen.findByRole('dialog', { name: 'Tooth 8 history' });
    expect(await within(sheet).findByText('Appliance: — → Bracket · Rotated: No → Yes')).toBeInTheDocument();
    expect(within(sheet).getByText('Mobility: — → 2 · Missing tooth: Fresh extraction socket → —')).toBeInTheDocument();
  });
});
