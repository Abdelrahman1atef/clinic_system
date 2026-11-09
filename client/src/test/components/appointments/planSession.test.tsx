import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { CalendarGrid } from '../../../components/appointments/CalendarGrid';
import AppointmentList from '../../../components/appointments/AppointmentList';
import { planSessionText } from '../../../components/treatment-plans/sessionText';
import * as appointmentsApi from '../../../api/appointments';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { appointmentRow } from '../patients/hub/fixtures';

/**
 * todo-later 475 (056, MVP v1.56 FR-006): an appointment that is a session of an open treatment plan says which one - *Session 2 of 3 planned* - in the appointment list and on a
 * calendar card, as the Today card and the appointment dialog already did. The server attaches `plan_session` to every list and calendar in one batched read.
 */
vi.mock('../../../api/appointments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/appointments')>();
  return { ...actual, list: vi.fn() };
});

const SESSION = { plan_id: 'pl1', plan_number: 'PLAN-0007', number: 2, of: 3 };

const calendarOf = (items: appointmentsApi.Appointment[]): appointmentsApi.CalendarData => ({
  view: 'day',
  from: '2099-03-01',
  to: '2099-03-01',
  days: ['2099-03-01'],
  group_by: 'provider',
  groups: [{ key: 'u2', label: 'Dina Doctor', label_ar: null, items }],
  availability: [],
  total: items.length,
});

const grid = (items: appointmentsApi.Appointment[]) =>
  renderPage(<CalendarGrid data={calendarOf(items)} startMinutes={9 * 60} endMinutes={13 * 60} step={30} onSelect={vi.fn()} now={{ date: '2099-01-01', minutes: 0 }} />);

describe('planSessionText', () => {
  const t = ((key: string, o?: Record<string, unknown>) => `${key}:${o?.number ?? ''}/${o?.total ?? ''}`) as never;
  it('is null without a session or without its number, and picks the plain wording without an estimate', () => {
    expect(planSessionText(null, t)).toBeNull();
    expect(planSessionText(undefined, t)).toBeNull();
    expect(planSessionText({ ...SESSION, number: null }, t)).toBeNull();
    expect(planSessionText({ ...SESSION, of: null }, t)).toBe('treatmentSessions.chip_plain:2/');
    expect(planSessionText(SESSION, t)).toBe('treatmentSessions.chip:2/3');
  });
});

describe('<CalendarGrid> plan sessions', () => {
  beforeEach(() => switchLanguage('en'));

  it('adds the session line to a card tall enough for it (an hour or more), and the card names it for the screen reader and the hover', () => {
    const tall = appointmentRow({ id: 'tall', start_time: '09:00', end_time: '10:00', plan_session: SESSION } as never);
    grid([tall]);
    expect(screen.getByTestId('plan-session')).toHaveTextContent('Session 2 of 3 planned');
    expect(screen.getByRole('button', { name: /Sara Ali .*Session 2 of 3 planned/ })).toBeInTheDocument();
  });

  it('keeps a short card to its own lines (the label is still in its name and title)', () => {
    const short = appointmentRow({ id: 'short', start_time: '09:00', end_time: '09:30', plan_session: SESSION } as never);
    grid([short]);
    expect(screen.queryByTestId('plan-session')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Session 2 of 3 planned/ })).toBeInTheDocument();
  });

  it('shows nothing on a card of no plan', () => {
    grid([appointmentRow({ id: 'plain', start_time: '09:00', end_time: '10:00' })]);
    expect(screen.queryByTestId('plan-session')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Session/ })).not.toBeInTheDocument();
  });
});

describe('<AppointmentList> plan sessions', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(appointmentsApi.list).mockReset();
  });

  it('puts a badge with the session beside the type of an appointment of a plan, and only there', async () => {
    vi.mocked(appointmentsApi.list).mockResolvedValue({
      items: [appointmentRow({ id: 'a1', appointment_number: 'APT-1', plan_session: SESSION } as never), appointmentRow({ id: 'a2', appointment_number: 'APT-2' })],
      total: 2,
      skip: 0,
      take: 20,
    } as never);
    renderPage(<AppointmentList startDate="2099-03-01" providers={[]} rooms={[]} onSelect={vi.fn()} reloadKey={0} />);
    await waitFor(() => expect(screen.getByText('APT-1')).toBeInTheDocument());
    const badges = screen.getAllByTestId('plan-session');
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent('Session 2 of 3 planned');
    expect(badges[0]).toHaveAttribute('title', 'PLAN-0007');
    expect(screen.getByText('APT-1').closest('tr')).toContainElement(badges[0]);
  });
});
