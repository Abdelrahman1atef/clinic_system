import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Encounters from '../../pages/Encounters';
import * as encountersApi from '../../api/encounters';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/encounters')>();
  return { ...actual, list: vi.fn() };
});

const item = (over: Partial<encountersApi.EncounterListItem> = {}): encountersApi.EncounterListItem => ({
  id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-04', status: 'in_progress', chief_complaint: 'Toothache',
  follow_up_needed: false, follow_up_date: null,
  patient: { id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali' },
  provider: { id: 'u2', first_name: 'Dina', last_name: 'Doctor' },
  appointment: null, counts: { diagnoses: 1, procedures: 0 }, created_at: '', updated_at: '', ...over,
});

describe('<Encounters>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.list).mockReset().mockResolvedValue({ items: [item()], total: 1, skip: 0, take: 20 });
  });

  it('lists visits with number, patient and status', async () => {
    renderPage(<Encounters />, { route: '/encounters', path: '/encounters' });
    expect(await screen.findByText('ENC-00001')).toBeInTheDocument();
    expect(screen.getByText('Sara Ali')).toBeInTheDocument();
    expect(screen.getAllByText('In progress').length).toBeGreaterThan(0);
  });

  it('filters by status', async () => {
    const user = userEvent.setup();
    renderPage(<Encounters />, { route: '/encounters', path: '/encounters' });
    await screen.findByText('ENC-00001');
    await user.selectOptions(screen.getByLabelText('Status'), 'completed');
    await waitFor(() => expect(encountersApi.list).toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' })));
  });

  it('shows an empty state when there are no visits', async () => {
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [], total: 0, skip: 0, take: 20 });
    renderPage(<Encounters />, { route: '/encounters', path: '/encounters' });
    expect(await screen.findByText('No visits found')).toBeInTheDocument();
  });

  it('renders Arabic status labels', async () => {
    await switchLanguage('ar');
    renderPage(<Encounters />, { route: '/encounters', path: '/encounters' });
    expect(await screen.findByText('قيد التنفيذ')).toBeInTheDocument();
  });
});
