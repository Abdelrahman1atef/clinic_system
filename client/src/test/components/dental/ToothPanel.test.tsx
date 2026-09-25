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
});
