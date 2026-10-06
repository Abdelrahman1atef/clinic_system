import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Encounters from '../../pages/Encounters';
import * as encountersApi from '../../api/encounters';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { ownerNonProvider } from '../mocks/api';
import { localToday } from '../../utils/date';
import { useLocation } from 'react-router-dom';
import * as patientsApi from '../../api/patients';

vi.mock('../../api/patients');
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
    expect((await screen.findAllByText('قيد التنفيذ')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'اليوم' })).toBeInTheDocument();
  });

  // ---- 014 US2 (S009-8) -----------------------------------------------------------------------------
  it("opens on a provider's open visits of today", async () => {
    renderPage(<Encounters />, { route: '/encounters', path: '/encounters' });
    await screen.findByText('ENC-00001');
    const today = localToday();
    expect(encountersApi.list).toHaveBeenCalledWith(expect.objectContaining({ status: 'in_progress', from: today, to: today }));
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'In progress' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens on every visit for someone who is not a provider', async () => {
    renderPage(<Encounters />, { route: '/encounters', path: '/encounters', user: ownerNonProvider });
    await screen.findByText('ENC-00001');
    expect(encountersApi.list).toHaveBeenCalledWith(expect.objectContaining({ status: undefined, from: undefined, to: undefined }));
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('widens the list when a chip is turned off', async () => {
    const user = userEvent.setup();
    renderPage(<Encounters />, { route: '/encounters', path: '/encounters' });
    await screen.findByText('ENC-00001');
    await user.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(encountersApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'in_progress', from: undefined, to: undefined })));
  });

  // ---- 021 US1 (FR-024) -----------------------------------------------------------------------------
  describe('patient filter', () => {
    const Where = () => {
      const location = useLocation();
      return <p data-testid="location">{`${location.pathname}${location.search}`}</p>;
    };

    beforeEach(() => {
      vi.mocked(patientsApi.get).mockReset().mockResolvedValue({ id: 'p1', patient_number: 'P-00001', first_name: 'Sara', last_name: 'Ali', phone: '+966500000001', status: 'active' });
    });

    it('lists only the visits of the patient in ?patient_id=, all of them, with a removable chip', async () => {
      const user = userEvent.setup();
      renderPage(
        <>
          <Encounters />
          <Where />
        </>,
        { route: '/encounters?patient_id=p1', path: '/encounters' }
      );
      await screen.findByText('ENC-00001');
      // A provider's today / in-progress defaults do not hide the patient's earlier visits.
      expect(encountersApi.list).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p1', status: undefined, from: undefined, to: undefined }));
      const chip = await screen.findByRole('button', { name: 'Remove the patient filter: Sara Ali' });
      expect(chip).toHaveTextContent('Patient: Sara Ali');
      await user.click(chip);
      await waitFor(() => expect(encountersApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ patient_id: undefined })));
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/encounters$/);
      expect(screen.queryByRole('button', { name: /Remove the patient filter/ })).toBeNull();
    });

    it('shows no chip without the filter', async () => {
      renderPage(<Encounters />, { route: '/encounters', path: '/encounters' });
      await screen.findByText('ENC-00001');
      expect(screen.queryByRole('button', { name: /Remove the patient filter/ })).toBeNull();
      expect(patientsApi.get).not.toHaveBeenCalled();
    });
  });
});
