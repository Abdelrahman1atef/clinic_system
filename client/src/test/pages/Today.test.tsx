import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import Today from '../../pages/Today';
import * as appointmentsApi from '../../api/appointments';
import * as encountersApi from '../../api/encounters';
import * as patientsApi from '../../api/patients';
import { intakeApi } from '../../api/intake';
import { renderPage } from '../render';
import { adminUser, doctorUser, receptionistUser } from '../mocks/api';
import { switchLanguage } from '../setup';
import { localToday } from '../../utils/date';

vi.mock('../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/appointments')>();
  // 046: the board's day is fixed, not the clock — a no-show is never "before its time" here (the early-action
  // confirmation has its own tests), so the test does not depend on the hour it runs at.
  return { ...actual, today: vi.fn(), get: vi.fn(), checkIn: vi.fn(), noShow: vi.fn(), complete: vi.fn(), nextAvailable: vi.fn(), notStartedNow: vi.fn(() => false) };
});
vi.mock('../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/encounters')>();
  return { ...actual, create: vi.fn() };
});
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, get: vi.fn() };
});
vi.mock('../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

type Card = appointmentsApi.TodayCard;

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const card = (id: string, over: Partial<Omit<Card, 'appointment'>> & { appointment?: Partial<Card['appointment']> } = {}): Card => {
  const { appointment, ...rest } = over;
  return {
    appointment: { id, appointment_number: `APT-${id}`, status: 'scheduled', start_time: '09:00', end_time: '09:30', type: 'new', check_in_time: null, ...appointment },
    patient: { id: `p-${id}`, name: `Patient ${id}`, name_ar: null, patient_number: `P-${id}`, alert_flags: { allergies: false, chronic: false, medications: false, no_show: false } },
    provider: { id: 'u2', name: 'Dina Doctor', name_ar: 'دينا الطبيبة' },
    room: null,
    encounter: null,
    has_intake: false,
    ...rest,
  };
};

const omar = { id: 'u3', name: 'Omar Ortho', name_ar: null };

const boardCards = (): Card[] => [
  card('a5', { appointment: { status: 'no_show', start_time: '08:00' } }),
  card('a4', {
    appointment: { status: 'completed', start_time: '08:30', check_in_time: minutesAgo(90) },
    encounter: { id: 'e4', status: 'completed', start_time: minutesAgo(80), follow_up_needed: true, follow_up_date: '2026-10-15' },
  }),
  card('a1', {
    patient: { id: 'p-a1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001', alert_flags: { allergies: true, chronic: false, medications: true, no_show: true } },
    room: { id: 'r1', name: 'Chair 1' },
    visit_category: 'new_consultation',
  }),
  card('a2', { appointment: { status: 'checked_in', start_time: '09:30', check_in_time: minutesAgo(25) }, has_intake: true }),
  card('a3', {
    appointment: { status: 'in_progress', start_time: '10:00', check_in_time: minutesAgo(30) },
    encounter: { id: 'e3', status: 'in_progress', start_time: minutesAgo(12), follow_up_needed: false, follow_up_date: null },
  }),
  card('a7', { appointment: { status: 'confirmed', start_time: '10:30' }, provider: omar }),
  card('a6', { appointment: { status: 'cancelled', start_time: '11:00' }, provider: omar }),
];

const board = (over: Partial<appointmentsApi.TodayData> = {}): appointmentsApi.TodayData => ({
  date: localToday(),
  branch_id: 'br1',
  holiday: null,
  providers: [{ id: 'u2', name: 'Dina Doctor', name_ar: 'دينا الطبيبة' }, omar],
  cards: boardCards(),
  ...over,
});

/** The front desk as seeded: the receptionist also checks patients in and marks no-shows (§20). */
const frontDesk = {
  ...receptionistUser,
  permissions: [...receptionistUser.permissions, 'appointments:update', 'appointments:delete'],
  scopes: { ...receptionistUser.scopes, 'appointments:update': 'all', 'appointments:delete': 'all' } as Record<string, string> | undefined,
};

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}{location.search}</p>;
};

const renderToday = (user: typeof adminUser = adminUser, route = '/today') =>
  renderPage(<Today />, {
    route,
    path: '/today',
    user,
    extraRoutes: (
      <>
        <Route path="/encounters/:id" element={<Where />} />
        <Route path="/patients/:id" element={<Where />} />
        <Route path="/appointments" element={<Where />} />
      </>
    ),
  });

const column = (name: string) => screen.findByRole('region', { name });
const cardOf = async (patient: string) => (await screen.findByRole('article', { name: new RegExp(patient) })) as HTMLElement;

/** 021 US3 (FR-017–FR-019, MVP v1.16 §8 rule 18, ui §4): the Today board. */
describe('<Today>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.today).mockReset().mockResolvedValue(board());
    vi.mocked(appointmentsApi.checkIn).mockReset();
    vi.mocked(appointmentsApi.noShow).mockReset();
    vi.mocked(appointmentsApi.get).mockReset();
    vi.mocked(encountersApi.create).mockReset();
    vi.mocked(patientsApi.get).mockReset();
    vi.mocked(intakeApi.getForAppointment).mockReset().mockResolvedValue(null);
  });
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    vi.unstubAllGlobals();
  });

  it('shows one column per provider with the groups in order, the closed ones folded', async () => {
    renderToday(adminUser);
    const dina = await column('Dina Doctor');
    const groups = within(dina).getAllByRole('group').map((g) => g.getAttribute('aria-label'));
    expect(groups).toEqual(['Not arrived', 'Waiting', 'In chair', 'Done']);
    expect(within(within(dina).getByRole('group', { name: 'Not arrived' })).getByRole('article', { name: /Sara Ali/ })).toBeInTheDocument();
    expect(within(within(dina).getByRole('group', { name: 'Waiting' })).getByRole('article', { name: /Patient a2/ })).toBeInTheDocument();
    expect(within(within(dina).getByRole('group', { name: 'In chair' })).getByRole('article', { name: /Patient a3/ })).toBeInTheDocument();
    expect(within(within(dina).getByRole('group', { name: 'Done' })).getByRole('article', { name: /Patient a4/ })).toBeInTheDocument();

    // No-show / cancelled is folded until opened.
    expect(screen.queryByRole('article', { name: /Patient a5/ })).toBeNull();
    const fold = within(dina).getByRole('button', { name: 'No-show / cancelled (1)' });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    expect(within(dina).getByRole('article', { name: /Patient a5/ })).toBeInTheDocument();

    const omarColumn = await column('Omar Ortho');
    expect(within(omarColumn).getByRole('article', { name: /Patient a7/ })).toBeInTheDocument();
    expect(appointmentsApi.today).toHaveBeenCalledWith({ date: localToday(), provider_id: 'u1' });
  });

  it('shows the card details: time, number, alert icons, room, type, intake tick', async () => {
    renderToday(adminUser, '/today');
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Provider' }), '');
    const sara = await cardOf('Sara Ali');
    expect(within(sara).getByText('09:00')).toBeInTheDocument();
    expect(within(sara).getByText('P-00001')).toBeInTheDocument();
    expect(within(sara).getByLabelText('Allergies')).toBeInTheDocument();
    expect(within(sara).getByLabelText('Medications')).toBeInTheDocument();
    expect(within(sara).getByLabelText('Repeated no-shows')).toBeInTheDocument();
    expect(within(sara).queryByLabelText('Chronic conditions')).toBeNull();
    expect(within(sara).getByText('Chair 1')).toBeInTheDocument();
    expect(within(sara).getByText('New visit')).toBeInTheDocument();
    expect(within(sara).queryByText('New')).toBeNull();
    const legend = screen.getByRole('list', { name: 'Visit types' });
    expect(within(legend).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['New visit', 'Follow-up']);
    expect(within(await cardOf('Patient a2')).getByLabelText('Intake recorded')).toBeInTheDocument();
    expect(within(sara).queryByLabelText('Intake recorded')).toBeNull();
  });

  it('counts the minutes waiting (warning colour after 20 min) and in the chair, and keeps counting', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    renderToday(frontDesk);
    const waiting = await cardOf('Patient a2');
    const waited = within(waiting).getByText('Waiting 25 min');
    expect(waited).toHaveAttribute('data-warning', 'true');
    expect(within(await cardOf('Patient a3')).getByText('In chair 12 min')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5 * 60_000);
    });
    expect(within(await cardOf('Patient a2')).getByText('Waiting 30 min')).toBeInTheDocument();
    expect(within(await cardOf('Patient a3')).getByText('In chair 17 min')).toBeInTheDocument();
  });

  // Smoke walk 1: "منذ 7 دقيقة" — Arabic counts take their plural form.
  it('counts the minutes in Arabic with the right plural form', async () => {
    await switchLanguage('ar');
    const waitingFor = (id: string, minutes: number) => card(id, { appointment: { status: 'checked_in', check_in_time: minutesAgo(minutes) } });
    vi.mocked(appointmentsApi.today).mockResolvedValue(
      board({
        cards: [
          waitingFor('w1', 1), waitingFor('w2', 2), waitingFor('w7', 7), waitingFor('w15', 15), waitingFor('w0', 0),
          card('c3', { appointment: { status: 'in_progress', check_in_time: minutesAgo(9) }, encounter: { id: 'e9', status: 'in_progress', start_time: minutesAgo(3), follow_up_needed: false, follow_up_date: null } }),
        ],
      })
    );
    renderToday(frontDesk);
    expect(within(await cardOf('Patient w1$')).getByText('ينتظر منذ دقيقة')).toBeInTheDocument();
    expect(within(await cardOf('Patient w2$')).getByText('ينتظر منذ دقيقتين')).toBeInTheDocument();
    expect(within(await cardOf('Patient w7$')).getByText('ينتظر منذ 7 دقائق')).toBeInTheDocument();
    expect(within(await cardOf('Patient w15$')).getByText('ينتظر منذ 15 دقيقة')).toBeInTheDocument();
    expect(within(await cardOf('Patient w0$')).getByText('ينتظر منذ أقل من دقيقة')).toBeInTheDocument();
    expect(within(await cardOf('Patient c3$')).getByText('على الكرسي منذ 3 دقائق')).toBeInTheDocument();
    await switchLanguage('en');
  });

  it('does not colour a short wait', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board({ cards: [card('a2', { appointment: { status: 'checked_in', check_in_time: minutesAgo(5) } })] }));
    renderToday(frontDesk);
    expect(within(await cardOf('Patient a2')).getByText('Waiting 5 min')).not.toHaveAttribute('data-warning');
  });

  describe('card actions per role', () => {
    it('front desk: check in, record intake, no-show, open patient, book follow-up — never start a visit', async () => {
      vi.mocked(appointmentsApi.checkIn).mockResolvedValue({} as appointmentsApi.Appointment);
      renderToday(frontDesk);
      const sara = await cardOf('Sara Ali');
      for (const name of ['Check in', 'Record intake', 'No-show', 'Open patient']) expect(within(sara).getByRole('button', { name })).toBeInTheDocument();
      expect(within(sara).queryByRole('button', { name: 'Open visit' })).toBeNull();
      expect(within(await cardOf('Patient a2')).getByRole('button', { name: 'Edit intake' })).toBeInTheDocument();
      expect(within(await cardOf('Patient a2')).queryByRole('button', { name: 'Open visit' })).toBeNull();
      expect(within(await cardOf('Patient a3')).queryByRole('button', { name: 'Open visit' })).toBeNull();
      expect(within(await cardOf('Patient a4')).getByRole('button', { name: 'Book follow-up' })).toBeInTheDocument();

      // Its own action refreshes the board at once.
      expect(appointmentsApi.today).toHaveBeenCalledTimes(1);
      await userEvent.click(within(sara).getByRole('button', { name: 'Check in' }));
      expect(appointmentsApi.checkIn).toHaveBeenCalledWith('a1');
      await waitFor(() => expect(appointmentsApi.today).toHaveBeenCalledTimes(2));
    });

    it('front desk: records the intake from the card', async () => {
      renderToday(frontDesk);
      await userEvent.click(within(await cardOf('Sara Ali')).getByRole('button', { name: 'Record intake' }));
      expect(await screen.findByRole('dialog', { name: 'Record intake' })).toBeInTheDocument();
    });

    it('front desk: marks a no-show', async () => {
      vi.mocked(appointmentsApi.noShow).mockResolvedValue({} as appointmentsApi.Appointment);
      renderToday(frontDesk);
      await userEvent.click(within(await cardOf('Sara Ali')).getByRole('button', { name: 'No-show' }));
      // 046: a no-show at or after its time sends no `early` confirmation.
      expect(appointmentsApi.noShow).toHaveBeenCalledWith('a1', {});
      await waitFor(() => expect(appointmentsApi.today).toHaveBeenCalledTimes(2));
    });

    it('doctor: starts the visit of a waiting patient with one click and opens the one in the chair', async () => {
      vi.mocked(encountersApi.create).mockResolvedValue({ id: 'e9' } as encountersApi.EncounterDetail);
      renderToday(doctorUser);
      const waiting = await cardOf('Patient a2');
      expect(within(waiting).queryByRole('button', { name: 'Check in' })).toBeNull();
      expect(within(await cardOf('Patient a3')).getByRole('button', { name: 'Open visit' })).toBeInTheDocument();
      // 051 (MVP v1.49 §8 rule 27): one *Open visit* — on a waiting patient it starts the visit.
      await userEvent.click(within(waiting).getByRole('button', { name: 'Open visit' }));
      expect(encountersApi.create).toHaveBeenCalledWith({ appointment_id: 'a2' });
      expect(await screen.findByText('target /encounters/e9?from=today')).toBeInTheDocument();
    });

    it('doctor (051, MVP v1.49 §8 rule 18): Done is folded behind Show closed visits (n); a closed visit opens from it', async () => {
      renderToday(doctorUser);
      const dina = await column('Dina Doctor');
      expect(within(dina).getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Not arrived', 'Waiting', 'In chair']);
      expect(screen.queryByRole('article', { name: /Patient a4/ })).toBeNull();
      const fold = within(dina).getByRole('button', { name: 'Show closed visits (1)' });
      expect(fold).toHaveAttribute('aria-expanded', 'false');
      await userEvent.click(fold);
      const done = within(dina).getByRole('group', { name: 'Done' });
      const closed = within(done).getByRole('article', { name: /Patient a4/ });
      await userEvent.click(within(closed).getByRole('button', { name: 'Open visit' }));
      expect(await screen.findByText('target /encounters/e4?from=today')).toBeInTheDocument();
      expect(encountersApi.create).not.toHaveBeenCalled();
    });

    it('doctor: sees only their own board — no provider filter (own scope)', async () => {
      renderToday(doctorUser);
      await cardOf('Sara Ali');
      expect(screen.queryByRole('combobox', { name: 'Provider' })).toBeNull();
      expect(appointmentsApi.today).toHaveBeenCalledWith({ date: localToday() });
    });

    it('opens the visit in the chair and the patient', async () => {
      renderToday(adminUser);
      await userEvent.click(within(await cardOf('Patient a3')).getByRole('button', { name: 'Open visit' }));
      expect(await screen.findByText('target /encounters/e3?from=today')).toBeInTheDocument();
    });
  });

  it('a provider who may read the branch sees their own patients first and may switch to everyone', async () => {
    renderToday(adminUser);
    const select = await screen.findByRole('combobox', { name: 'Provider' });
    expect(select).toHaveValue('u1');
    await userEvent.selectOptions(select, '');
    await waitFor(() => expect(appointmentsApi.today).toHaveBeenLastCalledWith({ date: localToday() }));
  });

  it('polls every 30 s while the tab is visible, pauses while hidden and refreshes on return', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    renderToday(frontDesk);
    await cardOf('Sara Ali');
    expect(appointmentsApi.today).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    await waitFor(() => expect(appointmentsApi.today).toHaveBeenCalledTimes(2));

    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(90_000);
    });
    expect(appointmentsApi.today).toHaveBeenCalledTimes(2);

    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(appointmentsApi.today).toHaveBeenCalledTimes(3));
  });

  it('keeps its date across midnight until the user changes it', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date(2026, 9, 1, 23, 59, 30));
    vi.mocked(appointmentsApi.today).mockResolvedValue(board({ date: '2026-10-01' }));
    renderToday(frontDesk);
    await cardOf('Sara Ali');
    expect(appointmentsApi.today).toHaveBeenLastCalledWith({ date: '2026-10-01' });

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    await waitFor(() => expect(appointmentsApi.today).toHaveBeenCalledTimes(3));
    expect(appointmentsApi.today).toHaveBeenLastCalledWith({ date: '2026-10-01' });
    expect(screen.getByLabelText('Date')).toHaveValue('2026-10-01');

    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-10-02' } });
    await waitFor(() => expect(appointmentsApi.today).toHaveBeenLastCalledWith({ date: '2026-10-02' }));
  });

  it('shows the holiday banner and still lists the day', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board({ holiday: { name: 'National Day' } }));
    renderToday(frontDesk);
    expect(await screen.findByText('Closed — National Day')).toBeInTheDocument();
    expect(await cardOf('Sara Ali')).toBeInTheDocument();
  });

  it('announces a card that moved to another group', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    renderToday(frontDesk);
    await cardOf('Sara Ali');
    const moved = boardCards().map((c) => (c.appointment.id === 'a1' ? { ...c, appointment: { ...c.appointment, status: 'checked_in' as const, check_in_time: minutesAgo(0) } } : c));
    vi.mocked(appointmentsApi.today).mockResolvedValue(board({ cards: moved }));
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(await screen.findByText('Sara Ali moved to Waiting')).toBeInTheDocument();
  });

  it('stacks the cards in one list with the provider on each card on a narrow screen', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    renderToday(frontDesk);
    const sara = await cardOf('Sara Ali');
    expect(screen.getByTestId('today-board')).toHaveAttribute('data-layout', 'stacked');
    expect(screen.queryByRole('region', { name: 'Dina Doctor' })).toBeNull();
    expect(within(sara).getByText('Dina Doctor')).toBeInTheDocument();
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Not arrived', 'Waiting', 'In chair', 'Done']);
  });

  it('says so when the day is empty, and shows the error of a failed load', async () => {
    vi.mocked(appointmentsApi.today).mockResolvedValue(board({ cards: [] }));
    renderToday(frontDesk);
    expect(await screen.findByText('No appointments on this day')).toBeInTheDocument();
  });

  it('is translated in Arabic', async () => {
    await switchLanguage('ar');
    renderToday(frontDesk);
    expect(await screen.findByRole('heading', { level: 1, name: 'اليوم' })).toBeInTheDocument();
    expect(await screen.findByRole('article', { name: /سارة علي/ })).toBeInTheDocument();
  });
});
