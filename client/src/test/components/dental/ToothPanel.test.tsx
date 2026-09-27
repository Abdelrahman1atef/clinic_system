import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ToothPanel from '../../../components/dental/ToothPanel';
import * as dentalApi from '../../../api/dental';
import { ToastProvider } from '../../../components/ui/Toast';
import { toothFor } from './fixtures';

vi.mock('../../../api/dental');

/** 011 US5 (T056) — the *Planned work* card on the tooth panel. */
describe('<ToothPanel> — planned work card', () => {
  beforeEach(() => {
    vi.mocked(dentalApi.toothProcedures).mockReset().mockResolvedValue([]);
  });

  const renderPanel = (tooth: dentalApi.Tooth) =>
    render(
      <MemoryRouter>
        <ToastProvider>
          <ToothPanel tooth={tooth} canWrite={false} onUpdated={() => {}} onAddCondition={() => {}} onEditCondition={() => {}} />
        </ToastProvider>
      </MemoryRouter>,
    );

  it('lists planned items with a link to their plan when present', async () => {
    renderPanel(
      toothFor(14, {
        planned: [
          { id: 'pp1', plan_id: 'plan1', plan_number: 'TP-00001', name: 'MOD filling', dental_kind: 'filling', surfaces: ['M', 'O'], status: 'planned', scheduled_date: null },
        ],
      }),
    );
    expect(await screen.findByText('Planned work')).toBeInTheDocument();
    expect(screen.getByText('MOD filling')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'TP-00001' });
    expect(link).toHaveAttribute('href', '/treatment-plans/plan1');
  });

  it('is absent when the tooth has no planned items', async () => {
    renderPanel(toothFor(14, { planned: [] }));
    await screen.findByText('Conditions');
    expect(screen.queryByText('Planned work')).not.toBeInTheDocument();
  });

  it('shows the server reason when a status change is refused (013 B010-4)', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const { makeApiError } = await import('../../mocks/api');
    vi.mocked(dentalApi.updateCondition).mockRejectedValue(makeApiError(409, 'Cannot change a treated condition'));
    const { conditionFor } = await import('./fixtures');
    render(
      <MemoryRouter>
        <ToastProvider>
          <ToothPanel tooth={toothFor(14, { conditions: [conditionFor({ id: 'c1', status: 'active' })] })} canWrite onUpdated={() => {}} onAddCondition={() => {}} onEditCondition={() => {}} />
        </ToastProvider>
      </MemoryRouter>,
    );
    const statusSelect = (await screen.findAllByRole('combobox')).find((el) => el.getAttribute('name') !== 'tooth_status')!;
    await userEvent.setup().selectOptions(statusSelect, 'monitoring');
    expect(await screen.findByText('Cannot change a treated condition')).toBeInTheDocument();
    expect(screen.queryByText('An unexpected error occurred.')).toBeNull();
  });
});
