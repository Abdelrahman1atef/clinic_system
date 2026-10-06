import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { MicrobiologyCard } from '../../../components/perio/MicrobiologyCard';
import { microbiologyApi, type MicrobiologySample } from '../../../api/microbiology';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/microbiology');

const sample = (over: Partial<MicrobiologySample> = {}): MicrobiologySample => ({
  id: 's1',
  patient_id: 'p1',
  branch_id: 'br1',
  sample_date: '2024-01-01',
  sites: '19, 30',
  laboratory: 'Ref Lab',
  counts: { aa: 0, pg: 4, tf: 2, total: 6 },
  notes: null,
  recorded_by: { id: 'u1', name: 'Admin User' },
  created_at: '2024-01-01T00:00:00.000Z',
  updated_at: '2024-01-01T00:00:00.000Z',
  ...over,
});

/** 021 US15 (FR-096, research R25): radar chart points, a two-sample comparison mode. */
describe('<MicrobiologyCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(microbiologyApi.listForPatient).mockReset().mockResolvedValue([sample()]);
  });

  it('renders the radar chart for the selected sample', async () => {
    renderPage(<MicrobiologyCard patientId="p1" />);
    const radar = await screen.findByTestId('microbiology-radar');
    expect(radar).toBeInTheDocument();
    expect(screen.getByTestId('microbiology-radar-primary')).toBeInTheDocument();
    expect(screen.queryByTestId('microbiology-radar-compare')).not.toBeInTheDocument();
  });

  it('shows an empty state when there are no samples', async () => {
    vi.mocked(microbiologyApi.listForPatient).mockResolvedValue([]);
    renderPage(<MicrobiologyCard patientId="p1" />);
    await waitFor(() => expect(microbiologyApi.listForPatient).toHaveBeenCalled());
    expect(screen.getByText('No microbiology samples recorded')).toBeInTheDocument();
  });

  it('overlays a second sample once a comparison is chosen', async () => {
    vi.mocked(microbiologyApi.listForPatient).mockResolvedValue([sample(), sample({ id: 's2', sample_date: '2024-02-01', counts: { aa: 3 } })]);
    renderPage(<MicrobiologyCard patientId="p1" />);
    await screen.findByTestId('microbiology-radar');

    const compareSelect = screen.getByRole('combobox', { name: /compare with/i });
    await import('@testing-library/user-event').then(({ default: userEvent }) => userEvent.selectOptions(compareSelect, 's2'));

    await waitFor(() => expect(screen.getByTestId('microbiology-radar-compare')).toBeInTheDocument());
  });
});
