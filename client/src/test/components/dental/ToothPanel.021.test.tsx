import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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
