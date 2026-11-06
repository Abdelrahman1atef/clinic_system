import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EncounterIntakeCard, type EncounterIntakeCardProps } from '../../../components/intake/EncounterIntakeCard';
import { intakeApi, type Intake } from '../../../api/intake';
import type { EncounterStatus } from '../../../api/encounters';
import { renderPage } from '../../render';
import { adminUser, assistantUser, doctorUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';
import { intake, partialIntake } from './fixtures';

vi.mock('../../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/intake')>();
  const fns = { getForAppointment: vi.fn(), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});

const visit = (status: EncounterStatus = 'in_progress'): EncounterIntakeCardProps['encounter'] => ({
  id: 'e1', status, patient: { id: 'p1', first_name: 'Sara', last_name: 'Ali' },
});

/** Reads visits but may not record an intake. */
const reader = { ...doctorUser, permissions: doctorUser.permissions.filter((p) => p !== 'encounters:record_intake') };

const onChange = vi.fn();

/** The page holds the intake (it also feeds the summary); the card loads it and reports every change. */
function Harness({ encounter, compact }: { encounter: EncounterIntakeCardProps['encounter']; compact?: boolean }) {
  const [value, setValue] = useState<Intake | null>(null);
  return (
    <EncounterIntakeCard
      encounter={encounter}
      compact={compact}
      intake={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  );
}

const renderCard = (encounter = visit(), user: typeof adminUser = doctorUser) => renderPage(<Harness encounter={encounter} />, { user });

/** contracts/ui.md §4 — the *Intake* card of the visit's *Complaint* step (020 US2). */
describe('<EncounterIntakeCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    onChange.mockReset();
    vi.mocked(intakeApi.getForEncounter).mockReset().mockResolvedValue(null);
    vi.mocked(intakeApi.saveForEncounter).mockReset();
  });

  it('loads the visit\'s intake and shows the values with Edit intake on an in-progress visit', async () => {
    vi.mocked(intakeApi.getForEncounter).mockResolvedValue(intake());
    renderCard();
    expect(screen.getByRole('heading', { name: 'Intake' })).toBeInTheDocument();
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(await screen.findByText('120/80')).toBeInTheDocument();
    expect(intakeApi.getForEncounter).toHaveBeenCalledWith('e1');
    expect(screen.getByText('Body-mass index').nextElementSibling).toHaveTextContent('25.2');
    expect(screen.getByRole('button', { name: 'Edit intake' })).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'in1' }));
  });

  it('says "No intake recorded" and offers Record intake when there is none', async () => {
    renderCard();
    expect(await screen.findByText('No intake recorded')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record intake' })).toBeInTheDocument();
  });

  it('offers Record intake to the assistant on an in-progress visit', async () => {
    renderCard(visit(), assistantUser);
    expect(await screen.findByRole('button', { name: 'Record intake' })).toBeInTheDocument();
  });

  it('shows the values without an action to a reader who may not record', async () => {
    vi.mocked(intakeApi.getForEncounter).mockResolvedValue(intake());
    renderCard(visit(), reader);
    expect(await screen.findByText('120/80')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit intake' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record intake' })).toBeNull();
  });

  it.each(['completed', 'cancelled'] as EncounterStatus[])('is read-only on a %s visit', async (status) => {
    vi.mocked(intakeApi.getForEncounter).mockResolvedValue(intake());
    const { unmount } = renderCard(visit(status));
    expect(await screen.findByText('120/80')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit intake' })).toBeNull();
    unmount();

    vi.mocked(intakeApi.getForEncounter).mockResolvedValue(null);
    renderCard(visit(status));
    expect(await screen.findByText('No intake recorded')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record intake' })).toBeNull();
  });

  it('records through the visit and shows the saved values', async () => {
    const user = userEvent.setup();
    const saved = partialIntake({ encounter_id: 'e1', appointment_id: null, pulse: 64 });
    vi.mocked(intakeApi.saveForEncounter).mockResolvedValue(saved);
    renderCard();
    await user.click(await screen.findByRole('button', { name: 'Record intake' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record intake' });
    expect(within(dialog).getByText('Sara Ali')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Pulse'), '64');
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(intakeApi.saveForEncounter).toHaveBeenCalledWith('e1', expect.objectContaining({ pulse: 64, weight: null })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('Pulse').nextElementSibling).toHaveTextContent('64 bpm');
    expect(screen.getByRole('button', { name: 'Edit intake' })).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith(saved);
    expect(intakeApi.getForEncounter).toHaveBeenCalledTimes(1);
  });

  it('shows the failure when the intake cannot be loaded', async () => {
    vi.mocked(intakeApi.getForEncounter).mockRejectedValue(new Error('offline'));
    renderCard();
    expect(await screen.findByRole('alert')).toHaveTextContent('The intake could not be loaded');
    expect(screen.queryByText('No intake recorded')).toBeNull();
  });

  // 064 (MVP v1.63.10 §9 rule 16): the visit's compact reading - the same loader and the same editor, the notes and recorder behind a disclosure.
  describe('compact', () => {
    it('reads the values compactly with one loader and one editor, and re-reads nothing when the disclosure opens', async () => {
      const user = userEvent.setup();
      vi.mocked(intakeApi.getForEncounter).mockResolvedValue(intake());
      renderPage(<Harness encounter={visit()} compact />, { user: doctorUser });
      expect(await screen.findByText('120/80')).toBeInTheDocument();
      expect(screen.getByText('Body-mass index').nextElementSibling).toHaveTextContent('25.2');
      expect(screen.queryByText('Calm, no complaints')).toBeNull();
      expect(screen.getAllByRole('button', { name: 'Edit intake' })).toHaveLength(1);

      await user.click(screen.getByRole('button', { name: 'Show notes and details' }));
      expect(screen.getByText('Calm, no complaints')).toBeInTheDocument();
      expect(intakeApi.getForEncounter).toHaveBeenCalledTimes(1);
    });

    it('records through the same dialog and says none recorded without a disclosure', async () => {
      const user = userEvent.setup();
      renderPage(<Harness encounter={visit()} compact />, { user: doctorUser });
      expect(await screen.findByText('No intake recorded')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Show notes and details' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Record intake' }));
      expect(await screen.findByRole('dialog', { name: 'Record intake' })).toBeInTheDocument();
    });

    it('stays read-only on a completed visit', async () => {
      vi.mocked(intakeApi.getForEncounter).mockResolvedValue(intake());
      renderPage(<Harness encounter={visit('completed')} compact />, { user: doctorUser });
      expect(await screen.findByText('120/80')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Edit intake' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Show notes and details' })).toBeInTheDocument();
    });
  });
});
