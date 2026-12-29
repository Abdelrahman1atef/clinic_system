import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ClinicData from '../../pages/ClinicData';
import * as lifecycleApi from '../../api/lifecycle';
import * as backupApi from '../../api/backups';
import * as custodyApi from '../../api/backup-key';
import * as navigationApi from '../../utils/navigateExternal';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser } from '../mocks/api';
import { visibleSections } from '../../layout/navigation';

vi.mock('../../api/lifecycle', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../api/lifecycle')>();
  return { ...original, listExports: vi.fn(), requestExport: vi.fn(), downloadLink: vi.fn(), getDeletion: vi.fn(), confirmDeletion: vi.fn(), withdrawDeletion: vi.fn() };
});
vi.mock('../../utils/navigateExternal', () => ({ navigateExternal: vi.fn() }));
// T071-02: the backup card is its own request, so it is its own mock.
// T092 (#600): the restore card is a third request on this page - its options, the preview, and the request itself.
vi.mock('../../api/backups', () => ({ getStatus: vi.fn(), changeDestination: vi.fn(), runNow: vi.fn(), getRestoreOptions: vi.fn(), previewRestore: vi.fn(), startRestore: vi.fn() }));
// T038-02: the custody record is its own request too.
vi.mock('../../api/backup-key', () => ({ getCustody: vi.fn() }));
// T029 (079 WP-06): the pairing card is a fourth request on this page. The repo's guard fails every case in a suite that makes an unanswered request,
// which is how the card's first CI run found it - one mock, and the page's own cases stay about the page.
vi.mock('../../api/devices', () => ({ listDevices: vi.fn().mockResolvedValue([]), mintPairingCode: vi.fn() }));

const row = (over: Partial<lifecycleApi.TenantExport> = {}): lifecycleApi.TenantExport => ({
  id: 'e1', status: 'ready', progress: 100, size_bytes: 5_242_880, counts: {}, requested_by: 'owner',
  created_at: '2026-10-20T09:00:00.000Z', ready_at: '2026-10-20T09:05:00.000Z', expires_at: '2026-10-21T09:05:00.000Z',
  removed_at: null, download_count: 0, last_downloaded_at: null, error: null, ...over,
});

const owner = { ...adminUser, permissions: [...adminUser.permissions, 'tenant_data:export', 'tenant_data:delete_confirm'] };
const render = () => renderPage(<ClinicData />, { route: '/admin/clinic-data', path: '/admin/clinic-data', user: owner });

/** 034 (T010; MVP v1.30 §25 L1–L8): the Owner's *Clinic data* — export, download, and the deletion confirmation. */
describe('<ClinicData>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    for (const fn of Object.values(lifecycleApi)) if (vi.isMockFunction(fn)) fn.mockReset();
    for (const fn of Object.values(backupApi)) if (vi.isMockFunction(fn)) fn.mockReset();
    // The restore card reads its options on mount; a service with no backups and no blocker is the quiet state, and it keeps every case here
    // about the export list and the deletion card rather than about the restore.
    vi.mocked(backupApi.getRestoreOptions).mockResolvedValue({ service: 'ok', error: null, target: 'D:\\clinic-backup', truncated: false, blockers: [], backups: [] });
    vi.mocked(lifecycleApi.listExports).mockResolvedValue([row()]);
    vi.mocked(lifecycleApi.getDeletion).mockResolvedValue({ deletion: null, slug: 'smile', export_downloaded: false });
    vi.mocked(navigationApi.navigateExternal).mockReset();
    vi.mocked(custodyApi.getCustody).mockResolvedValue({
      state: 'held',
      proven: { recipient: 'age1recipient', recipient_matches_backup_env: true, recovery_performed_at: '2026-10-20T07:00:00.000Z' },
      attested: {
        second_copy: true,
        second_copy_place: 'the clinic safe',
        holder_primary: 'Dr A',
        holder_second: 'Dr B',
        checked_at: '2026-10-20T07:00:00.000Z',
      },
      last_change_at: '2026-10-01T07:00:00.000Z',
      last_drill_at: '2026-10-20T07:00:00.000Z',
      lost_reason: null,
    });
    vi.mocked(backupApi.getStatus).mockResolvedValue({
      health: 'ok',
      last_success: { finished_at: '2026-10-20T08:00:00.000Z', age_seconds: 3600, target_kind: 'remote' },
      last_failure: null,
      runs_recorded: 12,
      expected_interval_hours: 1,
      stale_after_hours: 2,
      rpo_seconds: 600,
      rpo_target_seconds: 3600,
      rpo_within_target: true,
      clock_skew: false,
    });
  });

  it('is in the Administration menu for Owners only', () => {
    const items = (user: typeof owner) =>
      visibleSections((pairs) => pairs.some((pair) => user.permissions.includes(pair))).flatMap((s) => s.items.map((i) => i.to));
    expect(items(owner)).toContain('/admin/clinic-data');
    expect(items({ ...owner, permissions: owner.permissions.filter((p) => !p.startsWith('tenant_data')) })).not.toContain('/admin/clinic-data');
  });

  it('lists exports and asks for a new one', async () => {
    vi.mocked(lifecycleApi.requestExport).mockResolvedValue(row({ id: 'e2', status: 'queued', progress: 0 }));
    render();
    expect(await screen.findByText('Ready')).toBeInTheDocument();
    expect(screen.getByText(/5 MB/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Export everything' }));
    await waitFor(() => expect(lifecycleApi.requestExport).toHaveBeenCalled());
  });

  it('downloads through a single-use link', async () => {
    vi.mocked(lifecycleApi.downloadLink).mockResolvedValue({ url: '/api/v1/tenant-exports/download?token=abc', expires_in: 300 });
    render();
    await userEvent.click(await screen.findByRole('button', { name: 'Download' }));
    await waitFor(() => expect(navigationApi.navigateExternal).toHaveBeenCalledWith(expect.stringContaining('/api/v1/tenant-exports/download?token=abc')));
  });

  it('learns of the download shortly after it starts (the deletion card then knows a copy was taken)', async () => {
    const scheduled = { id: 'd1', status: 'scheduled' as const, scheduled_for: '2027-01-20', retention_ends_at: '2027-01-18T00:00:00.000Z', owner_confirmed_at: null, owner_copy: null };
    vi.mocked(lifecycleApi.getDeletion)
      .mockResolvedValueOnce({ deletion: scheduled, slug: 'smile', export_downloaded: false })
      .mockResolvedValueOnce({ deletion: scheduled, slug: 'smile', export_downloaded: false })
      .mockResolvedValue({ deletion: scheduled, slug: 'smile', export_downloaded: true });
    vi.mocked(lifecycleApi.downloadLink).mockResolvedValue({ url: '/api/v1/tenant-exports/download?token=abc', expires_in: 300 });
    render();
    expect(await screen.findByLabelText('The clinic keeps its records elsewhere')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(await screen.findByText(/You have downloaded/, {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it('confirms a scheduled deletion only with the address name and a copy', async () => {
    vi.mocked(lifecycleApi.getDeletion).mockResolvedValue({
      deletion: { id: 'd1', status: 'scheduled', scheduled_for: '2027-01-20', retention_ends_at: '2027-01-18T00:00:00.000Z', owner_confirmed_at: null, owner_copy: null },
      slug: 'smile',
      export_downloaded: false,
    });
    vi.mocked(lifecycleApi.confirmDeletion).mockResolvedValue({ deletion: null, slug: 'smile', export_downloaded: false });
    render();
    const confirm = await screen.findByRole('button', { name: 'Confirm deletion' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/address name/), 'smile');
    expect(confirm).toBeDisabled();
    await userEvent.click(screen.getByLabelText('The clinic keeps its records elsewhere'));
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await waitFor(() => expect(lifecycleApi.confirmDeletion).toHaveBeenCalledWith({ slug: 'smile', copy: 'kept_elsewhere' }));
  });

  it('offers to withdraw a confirmed deletion', async () => {
    vi.mocked(lifecycleApi.getDeletion).mockResolvedValue({
      deletion: { id: 'd1', status: 'confirmed', scheduled_for: '2027-01-20', retention_ends_at: '2027-01-18T00:00:00.000Z', owner_confirmed_at: '2026-12-01T10:00:00.000Z', owner_copy: 'export_downloaded' },
      slug: 'smile',
      export_downloaded: true,
    });
    vi.mocked(lifecycleApi.withdrawDeletion).mockResolvedValue({ deletion: null, slug: 'smile', export_downloaded: true });
    render();
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw confirmation' }));
    await waitFor(() => expect(lifecycleApi.withdrawDeletion).toHaveBeenCalled());
  });

  it('speaks Arabic', async () => {
    await switchLanguage('ar');
    render();
    expect(await screen.findByRole('heading', { name: 'بيانات العيادة' })).toBeInTheDocument();
  });

  /** T071-02: "no backup has ever run" and "the last one failed" are different situations and the screen must not let an owner conflate them. */
  it('says that no backup has ever run, and that this is not a failure', async () => {
    vi.mocked(backupApi.getStatus).mockResolvedValue({
      health: 'unknown', last_success: null, last_failure: null, runs_recorded: 0, expected_interval_hours: 1, stale_after_hours: 2,
      rpo_seconds: null,
      rpo_target_seconds: 3600,
      rpo_within_target: null,
      clock_skew: false,
    });
    render();
    expect(await screen.findByText('No backup recorded')).toBeInTheDocument();
    expect(screen.getByText(/No backup has ever run for this clinic\. This is not a failed backup/)).toBeInTheDocument();
    expect(screen.getByText('No backup has ever been recorded for this clinic')).toBeInTheDocument();
  });

  it('names the reason the last attempt failed, and what that costs a restore', async () => {
    vi.mocked(backupApi.getStatus).mockResolvedValue({
      health: 'failing',
      last_success: { finished_at: '2026-10-19T08:00:00.000Z', age_seconds: 90_000, target_kind: 'remote' },
      last_failure: { finished_at: '2026-10-20T08:00:00.000Z', age_seconds: 3_600, reason: 'target-full', detail: 'no space left on device' },
      runs_recorded: 12,
      expected_interval_hours: 1,
      stale_after_hours: 2,
      rpo_seconds: 600,
      rpo_target_seconds: 3600,
      rpo_within_target: true,
      clock_skew: false,
    });
    render();
    expect(await screen.findByText('Last attempt failed')).toBeInTheDocument();
    expect(screen.getByText(/The last attempt failed\. The copy from before it/)).toBeInTheDocument();
    // The reason code is translated when there is a translation, and the container's own message is kept beside it.
    expect(screen.getByText(/target-full/)).toBeInTheDocument();
    expect(screen.getByText(/no space left on device/)).toBeInTheDocument();
  });

  it('names a known failure reason in the clinic\'s words, not as a code', async () => {
    vi.mocked(backupApi.getStatus).mockResolvedValue({
      health: 'failing',
      last_success: { finished_at: '2026-10-19T08:00:00.000Z', age_seconds: 90_000, target_kind: 'remote' },
      last_failure: { finished_at: '2026-10-20T08:00:00.000Z', age_seconds: 3_600, reason: 'files-unencrypted', detail: null },
      runs_recorded: 12,
      expected_interval_hours: 1,
      stale_after_hours: 2,
      rpo_seconds: 600,
      rpo_target_seconds: 3600,
      rpo_within_target: true,
      clock_skew: false,
    });
    render();
    expect(await screen.findByText(/the backup holds files that are not encrypted/i)).toBeInTheDocument();
  });

  it('says minutes for a backup that just ran, not "0.0 hours"', async () => {
    vi.mocked(backupApi.getStatus).mockResolvedValue({
      health: 'ok',
      last_success: { finished_at: '2026-10-20T08:00:00.000Z', age_seconds: 240, target_kind: 'remote' },
      last_failure: null,
      runs_recorded: 3,
      expected_interval_hours: 1,
      stale_after_hours: 2,
      rpo_seconds: 600,
      rpo_target_seconds: 3600,
      rpo_within_target: true,
      clock_skew: false,
    });
    render();
    expect(await screen.findByText('4 minutes ago')).toBeInTheDocument();
    expect(screen.queryByText('0.0 hours ago')).not.toBeInTheDocument();
    // One minute is the most common case, and "1 minutes ago" is what it used to say.
    expect(screen.queryByText('1 minutes ago')).not.toBeInTheDocument();
  });

  it('renders the page when the backup status never answers', async () => {
    // T071-02 review: a readout must not be able to hold up the page. The request never settles here, and everything an owner came for still
    // renders: the export action, the history table and the deletion card. The card itself stays on its loading state, which is honest.
    vi.mocked(backupApi.getStatus).mockReturnValue(new Promise(() => {}));
    render();
    expect(await screen.findByRole('button', { name: /Export everything/ })).toBeInTheDocument();
    expect(screen.getByText('Exports')).toBeInTheDocument();
    expect(screen.queryByText('No backup recorded')).not.toBeInTheDocument();
    expect(screen.queryByText(/The backup record could not be read just now/)).not.toBeInTheDocument();
  });

  it('says one minute, not 1 minutes', async () => {
    vi.mocked(backupApi.getStatus).mockResolvedValue({
      health: 'ok',
      last_success: { finished_at: '2026-10-20T08:00:00.000Z', age_seconds: 60, target_kind: 'remote' },
      last_failure: null,
      runs_recorded: 1,
      expected_interval_hours: 1,
      stale_after_hours: 2,
      rpo_seconds: 600,
      rpo_target_seconds: 3600,
      rpo_within_target: true,
      clock_skew: false,
    });
    render();
    expect(await screen.findByText('1 minute ago')).toBeInTheDocument();
  });

  // T071-02 review (224): one failed read used to stay failed for the life of the page. The retry runs on the page's own poll cadence, only in the error state.
  it('recovers from a status read that failed, without a reload', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(backupApi.getStatus)
        .mockRejectedValueOnce(new Error('nope'))
        .mockResolvedValue({
          health: 'ok',
          last_success: { finished_at: '2026-10-20T08:00:00.000Z', age_seconds: 3600, target_kind: 'remote' },
          last_failure: null,
          runs_recorded: 12,
          expected_interval_hours: 1,
          stale_after_hours: 2,
          rpo_seconds: 600,
          rpo_target_seconds: 3600,
          rpo_within_target: true,
          clock_skew: false,
        });
      render();
      await vi.waitFor(() => expect(screen.getByText(/The backup record could not be read just now/)).toBeInTheDocument());
      expect(vi.mocked(backupApi.getStatus)).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      await vi.waitFor(() => expect(vi.mocked(backupApi.getStatus)).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(screen.queryByText(/The backup record could not be read just now/)).not.toBeInTheDocument());
      // And it stops once it succeeds: a healthy page makes one request, not one every five seconds.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(vi.mocked(backupApi.getStatus)).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not poll while the tab is hidden, and resumes when it is shown', async () => {
    // The retry respects `document.hidden` the way this page's other polls do. Without this test, deleting that guard left the suite green - the claim
    // was in the comment and nothing checked it.
    vi.useFakeTimers();
    const own = Object.getOwnPropertyDescriptor(document, 'hidden');
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      vi.mocked(backupApi.getStatus).mockRejectedValue(new Error('nope'));
      render();
      // The alert is what proves the error state rendered, which is what starts the interval - advancing timers before that would advance nothing.
      await vi.waitFor(() => expect(screen.getByText(/The backup record could not be read just now/)).toBeInTheDocument());
      expect(vi.mocked(backupApi.getStatus)).toHaveBeenCalledTimes(1);
      hidden = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      // Three poll intervals went by in a hidden tab and none of them asked the API anything.
      expect(vi.mocked(backupApi.getStatus)).toHaveBeenCalledTimes(1);
      hidden = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      await vi.waitFor(() => expect(vi.mocked(backupApi.getStatus)).toHaveBeenCalledTimes(2));
    } finally {
      if (own) Object.defineProperty(document, 'hidden', own);
      else delete (document as unknown as Record<string, unknown>).hidden;
      vi.useRealTimers();
    }
  });

  it('keeps the export list when the backup record cannot be read', async () => {
    vi.mocked(backupApi.getStatus).mockRejectedValue(new Error('nope'));
    render();
    expect(await screen.findByText(/The backup record could not be read just now/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Export everything/ })).toBeInTheDocument();
    expect(vi.mocked(lifecycleApi.listExports)).toHaveBeenCalled();
  });

  /** T038-02: the two headings are the whole design, and a null must read as "not checked" or "not said", never as a no. */
  it('keeps what the installation proves apart from what the clinic says', async () => {
    vi.mocked(custodyApi.getCustody).mockResolvedValue({
      state: 'unverified',
      proven: { recipient: 'age1recipient', recipient_matches_backup_env: null, recovery_performed_at: null },
      attested: { second_copy: null, second_copy_place: null, holder_primary: 'Dr A', holder_second: null, checked_at: null },
      last_change_at: null,
      last_drill_at: null,
      lost_reason: null,
    });
    render();
    expect(await screen.findByText('What this installation can prove')).toBeInTheDocument();
    expect(screen.getByText('What your clinic is telling it')).toBeInTheDocument();
    // Not checked is not a no, and not said is not a no.
    expect(screen.getByText('Not checked')).toBeInTheDocument();
    expect(screen.getAllByText('Not said').length).toBeGreaterThan(0);
    expect(screen.queryByText('No')).not.toBeInTheDocument();
    // The unverified state says the backups are encrypted but nobody has proved they open.
    expect(screen.getByText(/No recovery has been performed with this key yet/)).toBeInTheDocument();
  });

  it('says plainly that a lost key means the backups cannot be opened', async () => {
    vi.mocked(custodyApi.getCustody).mockResolvedValue({
      state: 'lost',
      proven: { recipient: 'age1recipient', recipient_matches_backup_env: true, recovery_performed_at: null },
      attested: { second_copy: false, second_copy_place: null, holder_primary: null, holder_second: null, checked_at: null },
      last_change_at: null,
      last_drill_at: null,
      lost_reason: 'both copies destroyed in a fire',
    });
    render();
    expect(await screen.findByText(/Every copy of this key is recorded as lost/)).toBeInTheDocument();
    expect(screen.getByText(/Your last export is the newest data you can still read/)).toBeInTheDocument();
  });

  it('renders the page when the custody record never answers', async () => {
    vi.mocked(custodyApi.getCustody).mockReturnValue(new Promise(() => {}));
    render();
    expect(await screen.findByRole('button', { name: /Export everything/ })).toBeInTheDocument();
    expect(screen.queryByText('What this installation can prove')).not.toBeInTheDocument();
  });

  /** T036-02: the recovery point as a sentence, and the clock-skew case that must not read as a perfect backup. */
  it('says how much a restore would lose, and when the age cannot be trusted', async () => {
    vi.mocked(backupApi.getStatus).mockResolvedValue({
      health: 'ok',
      last_success: { finished_at: '2026-10-20T08:00:00.000Z', age_seconds: 5400, target_kind: 'remote' },
      last_failure: null,
      runs_recorded: 5,
      expected_interval_hours: 1,
      stale_after_hours: 2,
      rpo_seconds: 5400,
      rpo_target_seconds: 3600,
      rpo_within_target: false,
      clock_skew: false,
    });
    render();
    expect(await screen.findByText(/A restore right now would lose up to 1\.5 hours/)).toBeInTheDocument();
    expect(screen.getByText(/past the one-hour target/)).toBeInTheDocument();

    vi.mocked(backupApi.getStatus).mockResolvedValue({
      health: 'ok',
      last_success: { finished_at: '2030-01-01T00:00:00.000Z', age_seconds: 0, target_kind: 'remote' },
      last_failure: null,
      runs_recorded: 5,
      expected_interval_hours: 1,
      stale_after_hours: 2,
      rpo_seconds: null,
      rpo_target_seconds: 3600,
      rpo_within_target: null,
      clock_skew: true,
    });
    render();
    expect(await screen.findByText(/dated in the future, so how old it is cannot be trusted/)).toBeInTheDocument();
    // And the age line does not contradict it by printing a clamped "1 minute ago" above.
    expect(screen.queryByText(/minutes ago/)).not.toBeInTheDocument();
  });

  /**
   * T092: the local service's four states. "No service", "installed and silent" and "cannot be read" are different sentences, and only the last one is
   * about the backups - a permission problem must never render as "your backups are failing".
   */
  describe('the local backup service', () => {
    const serviceStatus = (over: Partial<backupApi.ServiceStatus> = {}): backupApi.ServiceStatus => ({
      written_at: '2026-10-20T08:05:00.000Z',
      verdict: 'ok',
      reasons: ['the newest backup is 5 minutes old'],
      service: { started_at: '2026-10-20T07:00:00.000Z', last_tick_at: '2026-10-20T08:00:00.000Z', account: 'nt service\\clinic-recovery' },
      settings: { path: 'D:/clinic-backup', source: 'config.json', updated_at: '2026-10-20T07:00:00.000Z', error: null },
      last_attempt: null,
      last_success: {
        attempt_id: 'a-1', scope: 'database_and_documents', target: 'D:/clinic-backup', started_at: '2026-10-20T08:00:00.000Z',
        finished_at: '2026-10-20T08:00:30.000Z', outcome: 'success', reason: null, detail: null, documents: 4, duration_seconds: 30,
      },
      last_failure: null,
      next_due_at: '2026-10-20T09:00:00.000Z',
      requests: { pending: 0, expired: 0, last: null },
      ...over,
    });

    const withLocal = (local: backupApi.LocalServiceView) => {
      vi.mocked(backupApi.getStatus).mockResolvedValue({
        health: 'ok',
        last_success: { finished_at: '2026-10-20T08:00:00.000Z', age_seconds: 300, target_kind: 'local' },
        last_failure: null,
        runs_recorded: 4,
        expected_interval_hours: 1,
        stale_after_hours: 2,
        rpo_seconds: 300,
        rpo_target_seconds: 3600,
        rpo_within_target: true,
        clock_skew: false,
        local,
      });
    };

    it('says the service is not installed, and does not claim anything about the backups', async () => {
      withLocal({ state: 'not-installed', configured: false, installed: false, status: null, error: null });
      render();
      expect(await screen.findByText(/Backup service is not installed on this device/)).toBeInTheDocument();
    });

    it('says the status could not be read, which is neither a failure nor a success', async () => {
      withLocal({ state: 'unreadable', configured: true, installed: true, status: null, error: 'EACCES' });
      render();
      expect(await screen.findByText(/could not be read just now/)).toBeInTheDocument();
    });

    it('does not call a new destination covered until a backup has been written to it', async () => {
      withLocal({
        state: 'ok',
        configured: true,
        installed: true,
        error: null,
        status: serviceStatus({ settings: { path: 'E:/new-disk', source: 'config.json', updated_at: '2026-10-20T08:04:00.000Z', error: null } }),
      });
      render();
      // The last success is on the old disk: the destination in force has no backup yet, and the card says so rather than showing a green line.
      expect(await screen.findByText(/Nothing has been backed up to E:\/new-disk yet/)).toBeInTheDocument();
      expect(screen.getByText('E:/new-disk')).toBeInTheDocument();
    });

    it('asks the service for a backup and reports that the request was recorded, not that one ran', async () => {
      withLocal({ state: 'ok', configured: true, installed: true, error: null, status: serviceStatus() });
      vi.mocked(backupApi.runNow).mockResolvedValue({ request_id: 'r-1', state: 'requested' });
      render();
      await userEvent.click(await screen.findByRole('button', { name: 'Back up now' }));
      await waitFor(() => expect(backupApi.runNow).toHaveBeenCalled());
      expect(await screen.findByText(/The request is recorded/)).toBeInTheDocument();
    });
  });
});
