import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { TodayCard } from '../../../components/appointments/TodayCard';
import type * as appointmentsApi from '../../../api/appointments';
import * as encountersApi from '../../../api/encounters';
import { renderPage } from '../../render';
import { adminUser, doctorUser, makeApiError, receptionistUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { addDays, localToday } from '../../../utils/date';

vi.mock('../../../api/encounters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/encounters')>()),
  create: vi.fn(),
  complete: vi.fn(),
  reopen: vi.fn(),
}));
vi.mock('../../../api/invoices');

type Card = appointmentsApi.TodayCard;
type Status = Card['appointment']['status'];

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

const card = (id: string, status: Status, over: Partial<Card> = {}): Card => ({
  appointment: { id, appointment_number: `APT-${id}`, status, start_time: '09:00', end_time: '09:30', type: 'new', check_in_time: minutesAgo(20) },
  patient: { id: `p-${id}`, name: `Patient ${id}`, name_ar: null, patient_number: `P-${id}`, alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } },
  provider: { id: 'u2', name: 'Dina Doctor', name_ar: null },
  room: null,
  encounter:
    status === 'in_progress' || status === 'completed'
      ? { id: `e-${id}`, status: status === 'in_progress' ? 'in_progress' : 'completed', start_time: minutesAgo(10), follow_up_needed: false, follow_up_date: null }
      : null,
  has_intake: false,
  ...over,
});

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}{location.search}</p>;
};

const renderCard = (c: Card, { user = doctorUser as typeof adminUser, readOnly = false, boardDate = localToday(), onChanged = vi.fn() } = {}) => {
  const rendered = renderPage(<TodayCard card={c} boardDate={boardDate} now={Date.now()} onChanged={onChanged} readOnly={readOnly} />, {
    route: '/today',
    path: '/today',
    user,
    extraRoutes: <Route path="/encounters/:id" element={<Where />} />,
  });
  return { onChanged, unmount: rendered.unmount };
};

const actions = () => within(screen.getByRole('article'));

/**
 * 051 (MVP v1.49 §8 rule 27, §9 rule 8; spec US1, US2, FR-001, FR-002): one *Open visit* — it starts or resumes the visit of a
 * checked-in patient, opens one in the chair and opens a closed one read-only — and *Close visit* on the doctor's own row.
 */
describe('useTodayActions — Open visit and Close visit (051)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.create).mockReset();
    vi.mocked(encountersApi.complete).mockReset();
    vi.mocked(encountersApi.reopen).mockReset();
  });

  describe('Open visit', () => {
    it('starts the visit of a checked-in patient with one click (the old Start visit)', async () => {
      vi.mocked(encountersApi.create).mockResolvedValue({ id: 'e9' } as encountersApi.EncounterDetail);
      renderCard(card('a1', 'checked_in'));
      expect(actions().queryByRole('button', { name: 'Start visit' })).toBeNull();
      await userEvent.click(actions().getByRole('button', { name: 'Open visit' }));
      expect(encountersApi.create).toHaveBeenCalledWith({ appointment_id: 'a1' });
      expect(await screen.findByText('target /encounters/e9?from=today')).toBeInTheDocument();
    });

    it('resumes the open visit when the server says one exists (409)', async () => {
      vi.mocked(encountersApi.create).mockRejectedValue(makeApiError(409, 'A visit is already open', {}, { encounter_id: 'e7' }));
      renderCard(card('a1', 'checked_in'));
      await userEvent.click(actions().getByRole('button', { name: 'Open visit' }));
      expect(await screen.findByText('target /encounters/e7?from=today')).toBeInTheDocument();
    });

    it('opens the visit in the chair without starting one', async () => {
      renderCard(card('a3', 'in_progress'));
      await userEvent.click(actions().getByRole('button', { name: 'Open visit' }));
      expect(await screen.findByText('target /encounters/e-a3?from=today')).toBeInTheDocument();
      expect(encountersApi.create).not.toHaveBeenCalled();
    });

    it('opens a closed visit (read-only) — it stays after the doctor has finished', async () => {
      renderCard(card('a4', 'completed'));
      await userEvent.click(actions().getByRole('button', { name: 'Open visit' }));
      expect(await screen.findByText('target /encounters/e-a4?from=today')).toBeInTheDocument();
      expect(encountersApi.create).not.toHaveBeenCalled();
    });

    it('is never offered while the patient pays at the desk, nor on a cancelled appointment', () => {
      renderCard(card('a5', 'awaiting_payment'));
      expect(actions().queryByRole('button', { name: 'Open visit' })).toBeNull();
    });

    it.each([['cancelled'], ['no_show']] as const)('is not offered on a %s appointment', (status) => {
      renderCard(card('a6', status));
      expect(actions().queryByRole('button', { name: 'Open visit' })).toBeNull();
    });

    // Owner report 2026-12-23: a visit that was not opened on its own day could not be opened afterwards. The board of that day
    // is the only screen a doctor works through, so an arrival that never got a visit is opened from it.
    it("opens the visit of an arrival that was never opened, from another day's board", async () => {
      vi.mocked(encountersApi.create).mockResolvedValue({ id: 'e-late' } as encountersApi.EncounterDetail);
      renderCard(card('a1', 'checked_in'), { readOnly: true, boardDate: addDays(localToday(), -1) });
      await userEvent.click(actions().getByRole('button', { name: 'Open visit' }));
      expect(encountersApi.create).toHaveBeenCalledWith({ appointment_id: 'a1' });
      expect(await screen.findByText('target /encounters/e-late?from=today')).toBeInTheDocument();
    });

    it("keeps everything else that is today's off another day's board", () => {
      renderCard(card('a1', 'checked_in'), { readOnly: true, boardDate: addDays(localToday(), -1) });
      expect(actions().queryByRole('button', { name: 'Call patient' })).toBeNull();
      expect(actions().queryByRole('button', { name: 'No-show' })).toBeNull();
    });

    // Clinic feedback 2026-10-30 (MVP v1.52 §8 rule 27): a visit left open on an earlier day is opened and closed from that day's list.
    it("opens and closes a visit left open on another day's board", async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.complete).mockResolvedValue({ id: 'e-a3', status: 'completed' } as encountersApi.EncounterDetail);
      const { onChanged } = renderCard(card('a3', 'in_progress'), { readOnly: true, boardDate: addDays(localToday(), -1) });
      expect(actions().getByRole('button', { name: 'Open visit' })).toBeInTheDocument();
      expect(actions().getByRole('button', { name: 'Open patient' })).toBeInTheDocument();
      await user.click(actions().getByRole('button', { name: 'Close visit' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close visit' }));
      await waitFor(() => expect(encountersApi.complete).toHaveBeenCalledWith('e-a3'));
      expect(onChanged).toHaveBeenCalled();
    });

    it("does not offer another doctor's closed visit to an own-scope doctor; the Owner opens it", () => {
      const others = card('a8', 'completed', { provider: { id: 'u7', name: 'Omar Ortho', name_ar: null } });
      const { onChanged } = renderCard(others);
      expect(actions().queryByRole('button', { name: 'Open visit' })).toBeNull();
      expect(onChanged).not.toHaveBeenCalled();
    });

    it('reads «فتح الزيارة» in Arabic', async () => {
      await switchLanguage('ar');
      renderCard(card('a1', 'checked_in'));
      expect(actions().getByRole('button', { name: 'فتح الزيارة' })).toBeInTheDocument();
    });
  });

  describe('Close visit', () => {
    it("closes the doctor's own visit after a confirmation that keeps it apart from Treatment finished", async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.complete).mockResolvedValue({ id: 'e-a3', status: 'completed' } as encountersApi.EncounterDetail);
      const { onChanged } = renderCard(card('a3', 'in_progress'));
      await user.click(actions().getByRole('button', { name: 'Close visit' }));
      const dialog = await screen.findByRole('dialog', { name: "Close Patient a3's visit?" });
      expect(dialog).toHaveTextContent('Treatment finished');
      expect(encountersApi.complete).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Close visit' }));
      await waitFor(() => expect(encountersApi.complete).toHaveBeenCalledWith('e-a3'));
      expect(await screen.findByText("Patient a3's visit is closed")).toBeInTheDocument();
      expect(onChanged).toHaveBeenCalled();
    });

    it('Cancel in the confirmation closes nothing', async () => {
      const user = userEvent.setup();
      renderCard(card('a3', 'in_progress'));
      await user.click(actions().getByRole('button', { name: 'Close visit' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
      expect(encountersApi.complete).not.toHaveBeenCalled();
    });

    it('shows the refusal of an empty visit and leaves the row as it is', async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.complete).mockRejectedValue(makeApiError(400, 'Record at least a complaint, note, diagnosis or procedure before closing the visit'));
      const { onChanged } = renderCard(card('a3', 'in_progress'));
      await user.click(actions().getByRole('button', { name: 'Close visit' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close visit' }));
      expect(await screen.findByText('Record at least a complaint, note, diagnosis or procedure before closing the visit')).toBeInTheDocument();
      expect(onChanged).not.toHaveBeenCalled();
    });

    it("is offered to providers only: not on another doctor's row (own scope), not to reception, not on a closed visit", () => {
      const others = renderCard(card('a8', 'in_progress', { provider: { id: 'u7', name: 'Omar Ortho', name_ar: null } }));
      expect(screen.queryByRole('button', { name: 'Close visit' })).toBeNull();
      others.unmount();
      const desk = renderCard(card('a3', 'in_progress'), { user: receptionistUser });
      expect(screen.queryByRole('button', { name: 'Close visit' })).toBeNull();
      desk.unmount();
      renderCard(card('a4', 'completed'));
      expect(screen.queryByRole('button', { name: 'Close visit' })).toBeNull();
    });

    it('lets a provider with full Encounters Update close any row (the Owner who treats)', () => {
      renderCard(card('a8', 'in_progress', { provider: { id: 'u7', name: 'Omar Ortho', name_ar: null } }), { user: adminUser });
      expect(actions().getByRole('button', { name: 'Close visit' })).toBeInTheDocument();
    });

    it('reads «إغلاق الزيارة» in Arabic', async () => {
      await switchLanguage('ar');
      renderCard(card('a3', 'in_progress'));
      expect(actions().getByRole('button', { name: 'إغلاق الزيارة' })).toBeInTheDocument();
    });
  });

  // 059 (MVP §9 rule 25): the visit's own doctor reopens it from a *Closed visits* row, after a confirmation.
  describe('Reopen visit (059)', () => {
    it("reopens the doctor's own closed visit after a confirmation", async () => {
      const user = userEvent.setup();
      vi.mocked(encountersApi.reopen).mockResolvedValue({ id: 'e-a4', status: 'in_progress' } as encountersApi.EncounterDetail);
      const { onChanged } = renderCard(card('a4', 'completed'));
      await user.click(actions().getByRole('button', { name: 'Reopen visit' }));
      const dialog = await screen.findByRole('dialog', { name: "Reopen Patient a4's visit?" });
      expect(dialog).toHaveTextContent('supplementary invoice');
      expect(encountersApi.reopen).not.toHaveBeenCalled();
      // Audit T2-4 (D21): the reason is required (3-300 characters) before the visit reopens.
      expect(within(dialog).getByRole('button', { name: 'Reopen visit' })).toBeDisabled();
      await user.type(within(dialog).getByLabelText(/Why is it being reopened/), 'ab');
      expect(within(dialog).getByRole('button', { name: 'Reopen visit' })).toBeDisabled();
      await user.type(within(dialog).getByLabelText(/Why is it being reopened/), 'c missed filling');
      await user.click(within(dialog).getByRole('button', { name: 'Reopen visit' }));
      await waitFor(() => expect(encountersApi.reopen).toHaveBeenCalledWith('e-a4', 'abc missed filling'));
      expect(onChanged).toHaveBeenCalled();
    });

    it("is not offered on another doctor's closed visit to an own-scope doctor, nor on an open visit", () => {
      renderCard(card('a8', 'completed', { provider: { id: 'u7', name: 'Omar Ortho', name_ar: null } }));
      expect(actions().queryByRole('button', { name: 'Reopen visit' })).toBeNull();
      cleanup();
      renderCard(card('a9', 'in_progress'));
      expect(actions().queryByRole('button', { name: 'Reopen visit' })).toBeNull();
    });
  });
});
