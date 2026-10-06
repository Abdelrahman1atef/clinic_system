import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import ToothPanel from '../../../components/dental/ToothPanel';
import * as dentalApi from '../../../api/dental';
import { ToastProvider } from '../../../components/ui/Toast';
import { toothFor } from './fixtures';

vi.mock('../../../api/dental');

const procedure = (overrides: Partial<dentalApi.ToothProcedureItem>): dentalApi.ToothProcedureItem => ({
  id: 'tp1', kind: 'filling', surfaces: ['O'], material: null, material_code: null, parapulpal_pin: false, covered_teeth: [], shade: null, notes: null,
  performed_at: '2026-10-01T09:00:00.000Z',
  procedure: { id: 'p1', name: 'Work', status: 'completed', performed_at: '2026-10-01T09:00:00.000Z', encounter: null, provider: null },
  ...overrides,
});

const renderPanel = (tooth: dentalApi.Tooth, onUpdated = vi.fn(), canWrite = true) =>
  render(
    <MemoryRouter>
      <ToastProvider>
        <ToothPanel tooth={tooth} canWrite={canWrite} onUpdated={onUpdated} onAddCondition={() => {}} onEditCondition={() => {}} />
      </ToastProvider>
    </MemoryRouter>,
  );

/** 021 US6 (FR-038, FR-041, MVP v1.16 §10): the tooth panel names the material and records a missing tooth's detail. */
describe('<ToothPanel> — materials and missing-tooth detail (021 US6)', () => {
  beforeEach(() => {
    vi.mocked(dentalApi.toothProcedures).mockReset().mockResolvedValue([]);
    vi.mocked(dentalApi.updateTooth).mockReset();
  });

  it('names the listed material, keeps free text as recorded, notes the pin and the teeth a denture covers', async () => {
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([
      procedure({ id: 'a', material_code: 'composite', parapulpal_pin: true }),
      procedure({ id: 'b', kind: 'crown', material: 'Porcelain fused to metal' }),
      procedure({ id: 'c', kind: 'removable_partial_denture', material_code: 'acrylic', covered_teeth: [4, 5, 12] }),
      procedure({ id: 'd', kind: 'endo_dressing' }),
    ]);
    renderPanel(toothFor(4, { status: 'missing' }));
    expect(await screen.findByTestId('procedure-material-a')).toHaveTextContent('CompositeParapulpal pin');
    expect(screen.getByTestId('procedure-material-b')).toHaveTextContent('Porcelain fused to metal');
    expect(screen.getByTestId('procedure-material-c')).toHaveTextContent('Acrylic');
    expect(screen.getByText('Covers 4, 5, 12')).toBeInTheDocument();
    expect(screen.getByText('Root canal in progress')).toBeInTheDocument();
  });

  it('records a socket or closed gap on a missing tooth in one click, and offers none on a present tooth', async () => {
    const u = userEvent.setup();
    const onUpdated = vi.fn();
    vi.mocked(dentalApi.updateTooth).mockResolvedValue({ ...toothFor(30, { status: 'missing' }), missing_detail: 'fresh_socket', warnings: [] });
    renderPanel(toothFor(30, { status: 'missing' }), onUpdated);
    await u.click(await screen.findByRole('radio', { name: 'Fresh extraction socket' }));
    await waitFor(() => expect(dentalApi.updateTooth).toHaveBeenCalledWith('t30', { missing_detail: 'fresh_socket' }));
    expect(onUpdated).toHaveBeenCalledWith(expect.objectContaining({ missing_detail: 'fresh_socket' }));

    renderPanel(toothFor(31));
    await screen.findAllByText('Conditions');
    expect(screen.queryAllByRole('radio', { name: 'Closed gap' })).toHaveLength(1); // the first panel only
  });
});

/** 021 US7 (FR-046, FR-047, MVP v1.16 §10 rules 17–19): mobility with its source, set in one click; orthodontic markers. */
describe('<ToothPanel> — mobility and orthodontic markers (021 US7)', () => {
  beforeEach(() => {
    vi.mocked(dentalApi.toothProcedures).mockReset().mockResolvedValue([]);
    vi.mocked(dentalApi.updateTooth).mockReset();
  });

  const mobilityRow = () => screen.getByTestId('tooth-mobility');

  it('shows the latest mobility with its source and date — the chart (with who recorded it) or a perio exam', async () => {
    renderPanel(toothFor(3, { mobility: 2, mobility_latest: { value: 2, source: 'chart', at: '2026-10-01T09:00:00.000Z', by: { id: 'u1', name: 'Sara Ali', name_ar: null } } }));
    await screen.findAllByText('Conditions');
    expect(mobilityRow()).toHaveTextContent('Mobility 2');
    expect(mobilityRow()).toHaveTextContent('Recorded on the chart on 01/10/2026 by Sara Ali');
    cleanup();

    renderPanel(toothFor(14, { mobility_latest: { value: 1, source: 'perio', at: '2026-09-20T09:00:00.000Z', exam_id: 'e1', exam_date: '2026-09-20' } }));
    await screen.findAllByText('Conditions');
    expect(mobilityRow()).toHaveTextContent('Mobility 1');
    expect(mobilityRow()).toHaveTextContent('From the periodontal exam of 20/09/2026');
    cleanup();

    renderPanel(toothFor(19));
    await screen.findAllByText('Conditions');
    expect(mobilityRow()).toHaveTextContent('Not recorded');
  });

  it('sets mobility in one click and shows the warning a save returns (mobility 3 on an implant)', async () => {
    const u = userEvent.setup();
    const onUpdated = vi.fn();
    const latest = { value: 3, source: 'chart' as const, at: '2026-10-02T09:00:00.000Z', by: null };
    vi.mocked(dentalApi.updateTooth).mockResolvedValue({ ...toothFor(30, { status: 'implant' }), mobility: 3, mobility_latest: latest, warnings: ['dental.warn_implant_mobility'] });
    renderPanel(toothFor(30, { status: 'implant' }), onUpdated);
    const group = await screen.findByRole('radiogroup', { name: 'Set mobility' });
    await u.click(within(group).getByRole('radio', { name: '3' }));
    await waitFor(() => expect(dentalApi.updateTooth).toHaveBeenCalledWith('t30', { mobility: 3 }));
    expect(onUpdated).toHaveBeenCalledWith(expect.objectContaining({ mobility: 3, mobility_latest: latest }));
    expect(await screen.findByText('Note: mobility 3 is recorded on an implant.')).toBeInTheDocument();
  });

  it('offers no mobility on a missing tooth, and no controls without chart write', async () => {
    renderPanel(toothFor(1, { status: 'missing' }));
    await screen.findAllByText('Conditions');
    expect(screen.queryByRole('radiogroup', { name: 'Set mobility' })).toBeNull();
    cleanup();

    renderPanel(toothFor(3, { ortho_appliance: 'bracket' }), vi.fn(), false);
    await screen.findAllByText('Conditions');
    expect(screen.queryByRole('radiogroup', { name: 'Set mobility' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Orthodontics' })).toBeNull();
    expect(screen.getByTestId('tooth-ortho')).toHaveTextContent('Bracket');
  });

  it('lists the orthodontic markers and edits them in a popover', async () => {
    const u = userEvent.setup();
    const onUpdated = vi.fn();
    vi.mocked(dentalApi.updateTooth).mockResolvedValue({
      ...toothFor(8), ortho_appliance: 'bracket', ortho_drift: 'mesial', ortho_vertical: null, ortho_rotated: true, warnings: [],
    });
    renderPanel(toothFor(8, { ortho_appliance: null, ortho_drift: null, ortho_vertical: 'intrusion', ortho_rotated: false }), onUpdated);
    expect(await screen.findByTestId('tooth-ortho')).toHaveTextContent('Intrusion');

    await u.click(screen.getByRole('button', { name: 'Orthodontics' }));
    const popover = await screen.findByRole('dialog', { name: 'Orthodontic markers' });
    await u.selectOptions(within(popover).getByLabelText('Appliance'), 'bracket');
    await u.selectOptions(within(popover).getByLabelText('Drift'), 'mesial');
    await u.selectOptions(within(popover).getByLabelText('Extrusion / intrusion'), '');
    await u.click(within(popover).getByRole('checkbox', { name: 'Rotated' }));
    await u.click(within(popover).getByRole('button', { name: 'Save markers' }));

    await waitFor(() =>
      expect(dentalApi.updateTooth).toHaveBeenCalledWith('t8', { ortho_appliance: 'bracket', ortho_drift: 'mesial', ortho_vertical: null, ortho_rotated: true }),
    );
    expect(onUpdated).toHaveBeenCalledWith(expect.objectContaining({ ortho_appliance: 'bracket', ortho_rotated: true }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Orthodontic markers' })).toBeNull());
  });
});
