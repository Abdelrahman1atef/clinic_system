import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SessionsCard } from '../../../components/treatment-plans/SessionsCard';
import * as treatmentPlansApi from '../../../api/treatment-plans';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser } from '../../mocks/api';

vi.mock('../../../api/treatment-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/treatment-plans')>();
  return { ...actual, setSessionCount: vi.fn(), get: vi.fn() };
});

const provider = { id: 'd1', first_name: 'Dina', last_name: 'Doctor', first_name_ar: null, last_name_ar: null };

const plan = (over: Partial<treatmentPlansApi.PlanDetail> = {}) =>
  ({
    id: 'p1', plan_number: 'TP-2026-00012', status: 'accepted', expected_session_count: 3, session_count_reason: null, sessions_total: 3, sessions_done: 1, sessions_booked: 1,
    sessions: [
      { number: 1, state: 'completed', appointment: null, encounter: { id: 'e1', encounter_number: 'ENC-1', status: 'completed' }, provider, procedures: [{ id: 'x', name: 'Root canal', tooth_number: 16, status: 'completed' }] },
      { number: 2, state: 'booked', appointment: { id: 'a2', date: '2026-11-05', start_time: '10:00' }, encounter: null, provider, procedures: [] },
      { number: null, state: 'cancelled', appointment: { id: 'a3', date: '2026-11-08', start_time: '10:00' }, encounter: null, provider, procedures: [] },
    ],
    ...over,
  }) as unknown as treatmentPlansApi.PlanDetail;

const renderCard = (p = plan(), onBook = vi.fn(), onChanged = vi.fn()) =>
  renderPage(<SessionsCard plan={p} canWrite canBook onChanged={onChanged} onBook={onBook} />, { route: '/x', path: '/x', user: adminUser });

/**
 * 056 (MVP v1.56 §11, FR-006): the plan's sessions card — the estimate, the computed list (numbered, greyed cancelled), *Book session*,
 * and the edit dialog that asks for a medical reason only when raising the number after acceptance.
 */
describe('<SessionsCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(treatmentPlansApi.setSessionCount).mockReset().mockResolvedValue(plan());
    vi.mocked(treatmentPlansApi.get).mockReset().mockResolvedValue(plan({ expected_session_count: 4, sessions_total: 4 }));
  });

  it('reads Sessions 1 of 3 done · 1 booked, lists the sessions and greys the cancelled one', () => {
    renderCard();
    expect(screen.getByTestId('sessions-summary')).toHaveTextContent('Sessions 1 of 3 done · 1 booked');
    expect(screen.getByText('Session 1 of 3 planned')).toBeInTheDocument();
    expect(screen.getByText('Session 2 of 3 planned')).toBeInTheDocument();
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
  });

  it('says when the plan was never estimated, and labels the sessions without a total', () => {
    renderCard(plan({ expected_session_count: null, sessions_total: null }));
    expect(screen.getByText('The number of sessions was not estimated yet.')).toBeInTheDocument();
    expect(screen.getByText('Session 1')).toBeInTheDocument();
  });

  it('Book session hands over to the page', async () => {
    const onBook = vi.fn();
    renderCard(plan(), onBook);
    await userEvent.click(screen.getByRole('button', { name: 'Book session' }));
    expect(onBook).toHaveBeenCalled();
  });

  it('raising the number after acceptance asks for the reason; lowering does not', async () => {
    const onChanged = vi.fn();
    renderCard(plan(), vi.fn(), onChanged);
    await userEvent.click(screen.getByRole('button', { name: 'Expected sessions' }));
    const count = screen.getByRole('spinbutton', { name: /Expected sessions/ }) as HTMLInputElement;

    fireEvent.change(count, { target: { value: '4' } });
    expect(await screen.findByLabelText(/^Medical reason/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Give the medical reason for raising the number of sessions')).toBeInTheDocument();
    expect(treatmentPlansApi.setSessionCount).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText(/^Medical reason/), 'One more visit for the canal');
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(treatmentPlansApi.setSessionCount).toHaveBeenCalledWith('p1', { expected_session_count: 4, reason: 'One more visit for the canal' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('refuses a number outside 1–50 before sending, and lowering needs no reason', async () => {
    renderCard();
    await userEvent.click(screen.getByRole('button', { name: 'Expected sessions' }));
    const count = screen.getByRole('spinbutton', { name: /Expected sessions/ }) as HTMLInputElement;
    fireEvent.change(count, { target: { value: '51' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Enter a whole number from 1 to 50, or leave it empty')).toBeInTheDocument();
    fireEvent.change(count, { target: { value: '2' } });
    expect(screen.queryByLabelText(/^Medical reason/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(treatmentPlansApi.setSessionCount).toHaveBeenCalledWith('p1', { expected_session_count: 2 }));
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderCard();
    expect(screen.getByText('الجلسة 1 من 3 مخططة')).toBeInTheDocument();
  });
});
