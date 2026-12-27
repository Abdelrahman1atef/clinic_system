import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RestoreCard } from '../../components/RestoreCard';
import * as backupApi from '../../api/backups';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/backups');

/**
 * T092 (#600): the restore card.
 *
 * The only screen in the product where one click can take a clinic's records away, so what is asserted here is what the screen *refuses* to do: offer a
 * button that cannot work, read as "nothing to restore" on a hosted installation, reach the decision before the facts, or send a phrase that was not the
 * one it asked for.
 */

const ARTIFACT = 'hourly/20261223T100000Z.dump.age';

const backup = (over: Partial<backupApi.RestoreCandidate> = {}): backupApi.RestoreCandidate => ({
  artifact: ARTIFACT,
  kind: 'hourly',
  taken_at: '2026-12-23T10:00:00.000Z',
  age_seconds: 3600,
  scope: 'database_and_documents',
  documents: 12,
  bytes: 1024,
  manifest: true,
  ...over,
});

const options = (over: Partial<backupApi.RestoreOptions> = {}): backupApi.RestoreOptions => ({
  service: 'ok',
  error: null,
  target: 'D:\\clinic-backup',
  truncated: false,
  blockers: [],
  backups: [backup()],
  ...over,
});

const preview = (): backupApi.RestorePreview => ({
  backup: backup(),
  blockers: [],
  confirmation: { token: 'token-abc', phrase: 'RESTORE', expires_at: '2026-12-25T21:10:00.000Z' },
});

const show = (given: backupApi.RestoreOptions, view: backupApi.RestoreView | null = null) =>
  renderPage(<RestoreCard options={given} view={view} onChanged={vi.fn()} />);

beforeEach(async () => {
  await switchLanguage('en');
  vi.clearAllMocks();
});

describe('<RestoreCard>', () => {
  it('puts the key media in front of the person and offers no button that cannot work without it', () => {
    show(options({ blockers: ['key-absent'] }));

    expect(screen.getByText(/needs the offline key plugged into this machine/i)).toBeInTheDocument();
    expect(screen.getByText(/the offline key is not plugged in/i)).toBeInTheDocument();
    // The backup is listed - it exists - and the button that would start a restore is not usable.
    expect(screen.getByRole('button', { name: 'Restore this backup' })).toBeDisabled();
  });

  it('says why a hosted installation cannot restore, instead of showing an empty list', () => {
    show(options({ service: 'not-installed', backups: [], blockers: ['service-unavailable'] }));

    expect(screen.getByText(/Restore runs on the installed clinic machine/i)).toBeInTheDocument();
    expect(screen.getByText(/Your backups are still being taken/i)).toBeInTheDocument();
    // An empty list would read as "nothing to restore", which is a different and more dangerous statement.
    expect(screen.queryByText(/no backups it can restore from/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Restore this backup' })).not.toBeInTheDocument();
  });

  it('shows the facts and the disk cost before the decision, and does not offer the decision before them', async () => {
    vi.mocked(backupApi.previewRestore).mockResolvedValue(preview());
    show(options());

    // Before choosing: the list, and no confirmation control at all.
    expect(screen.getByRole('button', { name: 'Restore this backup' })).toBeEnabled();
    expect(screen.queryByLabelText(/Type RESTORE to confirm/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Everything since/i)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Restore this backup' }));

    expect(await screen.findByText(/Everything since .* will be gone/i)).toBeInTheDocument();
    expect(screen.getByText(/database and documents/i)).toBeInTheDocument();
    expect(screen.getByText(/12 document\(s\)/)).toBeInTheDocument();
    // The cost that is never mentioned until it matters: a full copy is kept, with no timer. It is said twice on purpose - once before the list and
    // once inside the confirmation, where the decision is actually made.
    expect(screen.getAllByText(/keeps a full copy of the clinic's data on the disk/i).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/Type RESTORE to confirm/i)).toBeInTheDocument();
  });

  it('sends the artifact, the token and the typed phrase, and nothing else', async () => {
    vi.mocked(backupApi.previewRestore).mockResolvedValue(preview());
    vi.mocked(backupApi.startRestore).mockResolvedValue({ request_id: 'req-1', state: 'requested' });
    show(options());

    await userEvent.click(screen.getByRole('button', { name: 'Restore this backup' }));
    await userEvent.type(await screen.findByLabelText(/Why \(optional, recorded\)/i), 'the database would not start');
    await userEvent.type(screen.getByLabelText(/Type RESTORE to confirm/i), 'restore');
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));

    await waitFor(() =>
      expect(backupApi.startRestore).toHaveBeenCalledWith({ artifact: ARTIFACT, token: 'token-abc', phrase: 'restore', reason: 'the database would not start' }),
    );
    expect(await screen.findByText(/The restore was requested/i)).toBeInTheDocument();
  });

  it('sends nothing when the phrase is not the one it asked for', async () => {
    vi.mocked(backupApi.previewRestore).mockResolvedValue(preview());
    show(options());

    await userEvent.click(screen.getByRole('button', { name: 'Restore this backup' }));
    await userEvent.type(await screen.findByLabelText(/Type RESTORE to confirm/i), 'RESTOER');

    // The server would refuse and consume the confirmation; the card does not spend it on a typo.
    expect(screen.getByRole('button', { name: 'Restore' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(backupApi.startRestore).not.toHaveBeenCalled();
  });

  it('does not let a second restore start while one is running', () => {
    const running: backupApi.RestoreView = {
      restore_id: 'restore-1',
      artifact: ARTIFACT,
      point_in_time: '2026-12-23T10:00:00.000Z',
      operator: 'owner@clinic.example',
      reason: 'restore',
      started_at: '2026-12-25T20:59:00.000Z',
      finished_at: null,
      phase: 'staging',
      outcome: null,
      reason_code: null,
      detail: null,
      next_step: null,
      aside_database: 'clinic_system__pre_restore_20261225t210000z',
      aside_uploads_dir: 'C:\\ProgramData\\Kelancare\\Uploads.pre-restore-20261225t210000z',
      documents_left_aside: null,
      documents_since_backup: null,
      api_ready: null,
      space: null,
      pre_restore_backup: null,
      in_progress: true,
    };
    show(options(), running);

    expect(screen.getByText(/Restore in progress: restoring and verifying the backup/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore this backup' })).toBeDisabled();
  });

  it('says the fresh backup started and never finished, instead of naming a failure reason nobody recorded', () => {
    // The state a killed restore leaves: the restore itself was resolved as failed by the next process, and its pre-restore backup still says `running`
    // with no `finished_at`. There is no reason line to show, and showing it as "could not be taken" would claim one.
    const interrupted: backupApi.RestoreView = {
      restore_id: 'restore-1',
      artifact: ARTIFACT,
      point_in_time: '2026-12-23T10:00:00.000Z',
      operator: 'owner@clinic.example',
      reason: 'restore',
      started_at: '2026-12-25T20:59:00.000Z',
      finished_at: '2026-12-25T21:04:00.000Z',
      phase: 'failed',
      outcome: 'failed',
      reason_code: 'interrupted',
      detail: 'the process that was restoring is no longer running',
      next_step: null,
      aside_database: 'clinic_system__pre_restore_20261225t210000z',
      aside_uploads_dir: 'C:\\ProgramData\\Kelancare\\Uploads.pre-restore-20261225t210000z',
      documents_left_aside: null,
      documents_since_backup: null,
      api_ready: null,
      space: null,
      pre_restore_backup: {
        attempt_id: '8f0d6f4e-1d7f-4a3e-9a3e-0b1c2d3e4f50',
        outcome: 'running',
        reason: null,
        detail: null,
        started_at: '2026-12-25T20:59:30.000Z',
        finished_at: null,
      },
      in_progress: false,
    };
    show(options(), interrupted);

    expect(screen.getByText(/started and never finished/i)).toBeInTheDocument();
    expect(screen.queryByText(/could not be taken/i)).not.toBeInTheDocument();
  });

  it('never says the clinic was put back as it was when the documents stayed aside', () => {
    // #905: the rollback puts the database back and does not move the documents. A card that reads "the clinic was put back as it was" over that state
    // sends someone looking for documents that are in a folder the screen never named.
    const aside = 'C:\\ProgramData\\Kelancare\\Uploads.pre-restore-20261225t210000z';
    const rolledBack: backupApi.RestoreView = {
      restore_id: 'restore-1',
      artifact: ARTIFACT,
      point_in_time: '2026-12-23T10:00:00.000Z',
      operator: 'owner@clinic.example',
      reason: 'restore',
      started_at: '2026-12-25T20:59:00.000Z',
      finished_at: '2026-12-25T21:00:00.000Z',
      phase: 'rolled-back',
      outcome: 'rolled-back',
      reason_code: 'app-role',
      detail: null,
      next_step: 'The database is back on the clinic\'s own data, but the clinic\'s own documents were NOT moved back: they are in ' + aside + '.',
      aside_database: 'clinic_system__pre_restore_20261225t210000z',
      aside_uploads_dir: aside,
      documents_left_aside: aside,
      documents_since_backup: null,
      api_ready: null,
      space: null,
      pre_restore_backup: null,
      in_progress: false,
    };
    const { container } = show(options(), rolledBack);

    expect(screen.queryByText(/put back as it was/i)).not.toBeInTheDocument();
    expect(screen.getByText(/the documents are not/i)).toBeInTheDocument();
    // The folder is asserted as a plain string against the rendered text, not as a regex built from the path: a Windows path is mostly backslashes, and
    // `\P`, `\K`, `\U` are identity escapes in a regex while `\D` is a character class - so a pattern built from this path can never match it (#905).
    expect(container.textContent).toContain(aside);
  });
});
