import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MicrobiologyCard } from '../../../components/perio/MicrobiologyCard';
import { microbiologyApi, type MicrobiologySample } from '../../../api/microbiology';
import { renderPage } from '../../render';
import { adminUser } from '../../mocks/api';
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

/** Audit F-005 (D20, spec section 10 P23): a sample can be corrected and deleted from the card, by someone who may write. */
describe('<MicrobiologyCard> correct and delete (F-005)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(microbiologyApi.listForPatient).mockReset().mockResolvedValue([sample()]);
    vi.mocked(microbiologyApi.update).mockReset().mockResolvedValue(sample({ laboratory: 'New Lab' }));
    vi.mocked(microbiologyApi.remove).mockReset().mockResolvedValue(undefined);
  });

  it('opens the sample in the dialog filled in, and saves the correction as an update', async () => {
    const user = userEvent.setup();
    renderPage(<MicrobiologyCard patientId="p1" />);
    await user.click(await screen.findByRole('button', { name: /Correct/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Correct microbiology sample' });
    expect(within(dialog).getByLabelText('Laboratory')).toHaveValue('Ref Lab');
    expect(within(dialog).getByLabelText('Sites sampled')).toHaveValue('19, 30');
    await user.clear(within(dialog).getByLabelText('Laboratory'));
    await user.type(within(dialog).getByLabelText('Laboratory'), 'New Lab');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(microbiologyApi.update).toHaveBeenCalledWith('s1', expect.objectContaining({ sample_date: '2024-01-01', laboratory: 'New Lab', sites: '19, 30' })));
    expect(microbiologyApi.create).not.toHaveBeenCalled();
    await waitFor(() => expect(microbiologyApi.listForPatient).toHaveBeenCalledTimes(2));
  });

  it('deletes the selected sample only after a confirmation, then reloads the list', async () => {
    const user = userEvent.setup();
    renderPage(<MicrobiologyCard patientId="p1" />);
    await user.click(await screen.findByRole('button', { name: /Delete/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this sample?' });
    expect(dialog).toHaveTextContent('01/01/2024');
    expect(dialog).not.toHaveTextContent('2024-01-01');
    expect(microbiologyApi.remove).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Delete sample' }));
    await waitFor(() => expect(microbiologyApi.remove).toHaveBeenCalledWith('s1'));
    await waitFor(() => expect(microbiologyApi.listForPatient).toHaveBeenCalledTimes(2));
  });

  it('offers neither action to someone who can only read', async () => {
    const reader = { ...adminUser, permissions: adminUser.permissions.filter((p) => p !== 'microbiology:write') };
    renderPage(<MicrobiologyCard patientId="p1" />, { user: reader });
    await screen.findByTestId('microbiology-radar');
    expect(screen.queryByRole('button', { name: /Correct/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
  });
});
