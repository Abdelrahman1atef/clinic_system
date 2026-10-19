import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import Demand from '../pages/Demand';
import Funnel from '../pages/Funnel';
import * as demandApi from '../api/demand';
import * as registryApi from '../api/registry';

vi.mock('../api/demand');
vi.mock('../api/registry');

const viewer = { ...owner, id: 'v-1', role: 'platform_viewer' as const };

const rowOf = (slug: string, over: Partial<demandApi.DemandRow> = {}): demandApi.DemandRow => ({
  specialty: { id: `id-${slug}`, slug, name: `Name ${slug}`, name_ar: `اسم ${slug}`, status: 'requested' },
  requests_30d: 3, requests_total: 7, qualified: 2, design_partners: 1, countries: ['AE', 'SA'],
  trend: { last_30: 3, previous_30: 1, direction: 'up' }, score: 64.5, unrated: [], ...over,
});

const demand: demandApi.Demand = {
  specialties: [rowOf('ortho'), rowOf('derm', { score: 27.5, unrated: ['fit', 'risk'], trend: { last_30: 0, previous_30: 2, direction: 'down' } })],
  free_text_requests: [{ id: 'r-1', lead_id: 'l-1', free_text: 'Pediatric ENT', country: 'SA', created_at: '2026-10-10T10:00:00.000Z' }],
};

/** 028 T102 (FR-060–FR-062): the demand table with score and "not rated" markers, the free-text list with *Map*, and the funnel. */
describe('<Demand>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(demandApi.demand).mockResolvedValue(demand);
    vi.mocked(registryApi.specialties).mockResolvedValue([{ id: 'id-ortho', name: 'Orthodontics', name_ar: 'تقويم' }] as never);
  });

  it('ranks specialties with counts, countries, trend and score, and marks unrated factors', async () => {
    renderPage(<Demand />);
    const ortho = await screen.findByTestId('demand-ortho');
    expect(within(ortho).getByText('64.5')).toBeInTheDocument();
    expect(within(ortho).getByText('AE, SA')).toBeInTheDocument();
    expect(within(ortho).getByRole('link', { name: 'Name ortho' })).toHaveAttribute('href', '/leads?specialty=id-ortho');
    const derm = screen.getByTestId('demand-derm');
    expect(within(derm).getByText('Fit: not rated')).toBeInTheDocument();
    expect(within(derm).getByText('Risk: not rated')).toBeInTheDocument();
    expect(within(derm).queryByText('Market: not rated')).toBeNull();
  });

  it('maps a free-text request to a specialty in two clicks and reloads', async () => {
    vi.mocked(demandApi.mapRequest).mockResolvedValue();
    const user = userEvent.setup();
    renderPage(<Demand />);
    const row = await screen.findByTestId('free-r-1');
    await user.click(within(row).getByRole('button', { name: 'Map to specialty' }));
    await user.selectOptions(await screen.findByLabelText('Specialty'), 'id-ortho');
    await user.click(screen.getAllByRole('button', { name: 'Map to specialty' }).at(-1) as HTMLElement);
    await waitFor(() => expect(demandApi.mapRequest).toHaveBeenCalledWith('r-1', 'id-ortho'));
    await waitFor(() => expect(demandApi.demand).toHaveBeenCalledTimes(2));
  });

  it('hides the Map action from a viewer', async () => {
    renderPage(<Demand />, { admin: viewer });
    await screen.findByTestId('free-r-1');
    expect(screen.queryByRole('button', { name: 'Map to specialty' })).toBeNull();
  });

  it('shows the Arabic names and labels in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<Demand />);
    expect(await screen.findByText('اسم ortho')).toBeInTheDocument();
    expect(screen.getAllByText('ربط بتخصص').length).toBeGreaterThan(0);
  });
});

describe('<Funnel>', () => {
  const steps: demandApi.Funnel['steps'] = [
    { key: 'new', count: 100, conversion: null },
    { key: 'contacted', count: 60, conversion: 0.6 },
    { key: 'qualified', count: 12, conversion: 0.2 },
    { key: 'demo_scheduled', count: 10, conversion: 0.8333 },
    { key: 'trial', count: 8, conversion: 0.8 },
    { key: 'trial_started', count: 6, conversion: 0.75 },
    { key: 'first_appointment', count: 4, conversion: 0.6667 },
    { key: 'activated', count: 3, conversion: 0.75 },
    { key: 'won', count: 3, conversion: 1 },
  ];

  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(demandApi.funnel).mockResolvedValue({ period: { from: '2026-07-01T00:00:00.000Z', to: '2026-10-01T00:00:00.000Z' }, steps, biggest_drop: { from: 'contacted', to: 'qualified', lost: 48, conversion: 0.2 } });
  });

  it('shows the steps with conversions and highlights the biggest drop', async () => {
    renderPage(<Funnel />);
    expect(await screen.findByTestId('biggest-drop')).toHaveTextContent('Biggest drop: Contacted to Qualified (48 lost).');
    const qualified = screen.getByTestId('step-qualified');
    expect(within(qualified).getByText('12')).toBeInTheDocument();
    expect(within(qualified).getByText('20%')).toBeInTheDocument();
    expect(within(qualified).getByText('Biggest drop')).toBeInTheDocument();
    expect(within(screen.getByTestId('step-new')).getByText('—')).toBeInTheDocument();
  });

  it('031: shows the public site visitor steps and the median minutes to the first appointment', async () => {
    vi.mocked(demandApi.funnel).mockResolvedValue({
      period: { from: '2026-07-01T00:00:00.000Z', to: '2026-10-01T00:00:00.000Z' },
      steps,
      biggest_drop: null,
      visitor_steps: [
        { step: 'visit', sessions: 1200 }, { step: 'engaged', sessions: 600 }, { step: 'explored', sessions: 450 }, { step: 'specialty_chosen', sessions: 300 }, { step: 'fit_shown', sessions: 200 },
        { step: 'demand_captured', sessions: 40 }, { step: 'proof', sessions: 90 }, { step: 'proof_completed', sessions: 50 }, { step: 'intent', sessions: 30 },
      ],
      minutes_to_first_appointment: 14,
    });
    renderPage(<Funnel />);
    const visit = await screen.findByTestId('visitor-visit');
    expect(within(visit).getByText('Visited the site')).toBeInTheDocument();
    expect(within(visit).getByText('1,200')).toBeInTheDocument();
    expect(within(screen.getByTestId('visitor-intent')).getByText('Asked for a demo or started a trial')).toBeInTheDocument();
    // 033 (G30): the explorer and the finished tour
    expect(within(screen.getByTestId('visitor-explored')).getByText('Explored the body')).toBeInTheDocument();
    expect(within(screen.getByTestId('visitor-proof_completed')).getByText('Finished the demo tour')).toBeInTheDocument();
    expect(screen.getByTestId('minutes-to-first-appointment')).toHaveTextContent('after 14 minutes');
  });

  it('sends the filters set in the address', async () => {
    renderPage(<Funnel />, { path: '/funnel', route: '/funnel?country=SA&source=trial&language=ar&campaign=spring&from=2026-09-01' });
    await waitFor(() => expect(demandApi.funnel).toHaveBeenCalled());
    expect(demandApi.funnel).toHaveBeenLastCalledWith(expect.objectContaining({ country: 'SA', source: 'trial', language: 'ar', campaign: 'spring', from: '2026-09-01T00:00:00.000Z' }));
  });

  it('applies a new filter from the form', async () => {
    const user = userEvent.setup();
    renderPage(<Funnel />);
    await screen.findByTestId('step-new');
    await user.type(screen.getByLabelText('Campaign'), 'summer');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(demandApi.funnel).toHaveBeenLastCalledWith(expect.objectContaining({ campaign: 'summer' })));
  });
});

describe('<Overview> lead tiles', () => {
  it('shows new leads this week and leads due for anonymisation', async () => {
    await switchLanguage('en');
    const tenantsApi = await import('../api/tenants');
    vi.spyOn(tenantsApi, 'overview').mockResolvedValue({
      by_status: { active: 1 }, created_7d: 0, created_30d: 0, messages_today: { whatsapp: 0, sms: 0, email: 0 }, queues: {}, errors_last_hour: 0,
      leads: { new_7d: 4, due_anonymisation: 2 },
    } as never);
    const { default: Overview } = await import('../pages/Overview');
    renderPage(<Overview />);
    expect(await screen.findByText('New leads this week')).toBeInTheDocument();
    expect(screen.getByText('Leads due for anonymisation')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
  });
});
