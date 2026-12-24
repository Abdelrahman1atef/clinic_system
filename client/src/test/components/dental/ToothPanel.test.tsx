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

  it('shows the dash for a recorder and a provider with no name, as it does for none (#451)', async () => {
    const { conditionFor } = await import('./fixtures');
    const nobody = { id: 'u9', first_name: '', last_name: '' };
    vi.mocked(dentalApi.toothProcedures).mockResolvedValue([
      { id: 't1', surfaces: ['M'], procedure: { id: 'pr1', name: 'Filling', status: 'completed', performed_at: '2026-10-01', provider: nobody, encounter: { id: 'e1', encounter_number: 'ENC-1' } } },
    ] as never);
    renderPanel(toothFor(14, { conditions: [conditionFor({ id: 'c1', recorder: nobody, encounter: { id: 'e1', encounter_number: 'ENC-1' } } as never)] }));
    const blanks = (row: Element) => Array.from(row.querySelectorAll('td')).map((cell) => cell.textContent?.trim()).filter((text) => text === '');
    expect(blanks((await screen.findByText('Filling')).closest('tr')!)).toEqual([]);
    expect(blanks(screen.getByText('Visit ENC-1').closest('tr')!)).toEqual([]);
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

/** 014 US2 — S010-2a: status buttons save on click (clarified: no confirmation). */
describe('<ToothPanel> — one-click status', () => {
  beforeEach(() => {
    vi.mocked(dentalApi.toothProcedures).mockReset().mockResolvedValue([]);
    vi.mocked(dentalApi.updateTooth).mockReset();
  });

  const renderWriter = (onUpdated = vi.fn(), canWrite = true, encounterId?: string) =>
    render(
      <MemoryRouter>
        <ToastProvider>
          <ToothPanel tooth={toothFor(3)} encounterId={encounterId} canWrite={canWrite} onUpdated={onUpdated} onAddCondition={() => {}} onEditCondition={() => {}} />
        </ToastProvider>
      </MemoryRouter>,
    );

  it('saves the clicked status at once, once, and confirms it', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const onUpdated = vi.fn();
    vi.mocked(dentalApi.updateTooth).mockImplementation(async (_id, body) => ({ ...toothFor(3), ...body }) as dentalApi.Tooth);
    renderWriter(onUpdated);
    const missing = screen.getByRole('radio', { name: 'Missing' });
    await userEvent.dblClick(missing);
    expect(dentalApi.updateTooth).toHaveBeenCalledTimes(1);
    expect(dentalApi.updateTooth).toHaveBeenCalledWith(toothFor(3).id, { status: 'missing' });
    expect(await screen.findByText('Tooth 3: Missing')).toBeInTheDocument();
    expect(onUpdated).toHaveBeenCalledWith(expect.objectContaining({ status: 'missing' }));
    expect(missing).toHaveAttribute('aria-checked', 'true');
  });

  it('includes the encounter context when saving visit chart status', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    vi.mocked(dentalApi.updateTooth).mockImplementation(async (_id, body) => ({ ...toothFor(3), ...body }) as dentalApi.Tooth);
    renderWriter(vi.fn(), true, 'e1');
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Missing' }));
    expect(dentalApi.updateTooth).toHaveBeenCalledWith(toothFor(3).id, { status: 'missing', encounter_id: 'e1' });
  });

  it('puts the previous status back and shows the reason when refused', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const { makeApiError } = await import('../../mocks/api');
    vi.mocked(dentalApi.updateTooth).mockRejectedValue(makeApiError(409, 'Tooth has open work'));
    renderWriter();
    await userEvent.click(screen.getByRole('radio', { name: 'Implant' }));
    expect(await screen.findByText('Tooth has open work')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Present' })).toHaveAttribute('aria-checked', 'true');
  });

  it('is read-only for readers', () => {
    renderWriter(vi.fn(), false);
    expect(screen.getByRole('radio', { name: 'Missing' })).toBeDisabled();
  });
});

/** 015 R13/R14 — *Treat* on an untreated condition and *Plan procedure* on one tooth. */
describe('<ToothPanel> — Treat and Plan procedure', () => {
  beforeEach(() => {
    vi.mocked(dentalApi.toothProcedures).mockReset().mockResolvedValue([]);
  });

  const renderWith = async (props: Partial<Parameters<typeof ToothPanel>[0]> = {}) => {
    const { conditionFor } = await import('./fixtures');
    const tooth = toothFor(14, {
      conditions: [
        conditionFor({ id: 'c-active', condition: 'caries', surfaces: ['O'], status: 'active' }),
        conditionFor({ id: 'c-watch', condition: 'calculus', status: 'monitoring' }),
        conditionFor({ id: 'c-done', condition: 'pulpitis', status: 'treated' }),
      ],
    });
    render(
      <MemoryRouter>
        <ToastProvider>
          <ToothPanel tooth={tooth} canWrite onUpdated={() => {}} onAddCondition={() => {}} onEditCondition={() => {}} {...props} />
        </ToastProvider>
      </MemoryRouter>,
    );
    await screen.findByText('Conditions');
  };

  it('shows Treat only when onTreat is given, and only on untreated conditions', async () => {
    const onTreat = vi.fn();
    await renderWith({ onTreat });
    const buttons = screen.getAllByRole('button', { name: 'Treat' });
    expect(buttons).toHaveLength(2);
    const { default: userEvent } = await import('@testing-library/user-event');
    await userEvent.setup().click(buttons[0]);
    expect(onTreat).toHaveBeenCalledWith(expect.objectContaining({ id: 'c-active' }));
  });

  it('shows no Treat without onTreat', async () => {
    await renderWith();
    expect(screen.queryByRole('button', { name: 'Treat' })).not.toBeInTheDocument();
  });

  it('shows Plan procedure only when onPlan is given', async () => {
    const onPlan = vi.fn();
    await renderWith({ onPlan });
    const { default: userEvent } = await import('@testing-library/user-event');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Plan procedure' }));
    expect(onPlan).toHaveBeenCalled();
  });

  it('hides Plan procedure without onPlan', async () => {
    await renderWith();
    expect(screen.queryByRole('button', { name: 'Plan procedure' })).not.toBeInTheDocument();
  });
});
