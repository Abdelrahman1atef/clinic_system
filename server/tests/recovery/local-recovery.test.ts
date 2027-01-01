/**
 * What the product may know, and what it may ask for.
 *
 * The four states are the point: "no local service", "installed and silent", "cannot be read" and "here it is" are different sentences on a screen, and
 * three of them are routinely collapsed into an empty card that reads like a clinic with no backups. The publishing tests prove the API only ever creates
 * a request file and never writes anything the service owns.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import { LocalServiceUnavailableError, readLocalService, requestBackupNow, requestDestination } from '../../src/modules/backup/local-recovery';
import { listPendingIn, requestsDir } from '../../src/recovery/requests';
import { productStatusDirectory, productStatusPath, PRODUCT_STATUS_VERSION } from '../../src/recovery/statusfile';

let root = '';
let dataRoot = '';
let requestsPath = '';
let statusPath = '';
let markerPath = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'local-recovery-'));
  dataRoot = path.join(root, 'Kelancare');
  const recovery = path.join(dataRoot, 'Recovery');
  fs.mkdirSync(recovery, { recursive: true });
  requestsPath = requestsDir(recovery);
  fs.mkdirSync(requestsPath, { recursive: true });
  statusPath = productStatusPath(recovery);
  fs.mkdirSync(productStatusDirectory(recovery), { recursive: true });
  markerPath = path.join(recovery, 'installed.json');
  process.env.BACKUP_STATUS_FILE = statusPath;
  process.env.RECOVERY_REQUESTS_DIR = requestsPath;
  process.env.RECOVERY_INSTALLED_FILE = markerPath;
});

afterEach(() => {
  delete process.env.BACKUP_STATUS_FILE;
  delete process.env.RECOVERY_REQUESTS_DIR;
  delete process.env.RECOVERY_INSTALLED_FILE;
  fs.rmSync(root, { recursive: true, force: true });
});

const publishStatus = (over: Record<string, unknown> = {}) =>
  fs.writeFileSync(
    statusPath,
    JSON.stringify({
      version: PRODUCT_STATUS_VERSION,
      written_at: '2026-12-23T10:00:00.000Z',
      installation_id: 'inst-1',
      service: { started_at: '2026-12-23T09:00:00.000Z', last_tick_at: '2026-12-23T10:00:00.000Z', account: 'nt service\\clinic-recovery' },
      verdict: 'ok',
      reasons: ['the newest backup is 12 minutes old'],
      settings: { path: 'D:/clinic-backup', source: 'config.json', updated_at: '2026-12-23T09:00:00.000Z', error: null, same_device: false },
      last_attempt: null,
      last_success: { attempt_id: 'a-1', scope: 'database_and_documents', target: 'D:/clinic-backup', documents: 3 },
      last_failure: null,
      consecutive_failures: 0,
      key: null,
      rehearsal: null,
      next_due_at: '2026-12-23T11:00:00.000Z',
      requests: { pending: 0, expired: 0, last: null },
      ...over,
    }),
  );

describe('reading the local service', () => {
  it('says there is no local service when the installation has none', () => {
    delete process.env.BACKUP_STATUS_FILE;
    const view = readLocalService();
    expect(view.state).toBe('not-installed');
    expect(view.configured).toBe(false);
  });

  it('says there is no local service when the installer never registered one, even if the paths are set', () => {
    publishStatus();
    const view = readLocalService();
    expect(view.state).toBe('not-installed');
    expect(view.installed).toBe(false);
  });

  it('says installed on the layout the installer writes now: the marker inside published, where the API may read', () => {
    // The 2026-12-31 audit, row 13a. What the clinic's screen says is this function's answer, so the case asks for the answer rather than for the file:
    // a marker at the root of `Recovery` was there and the screen said "no backup service" anyway, because the API could not stat it.
    const published = path.join(dataRoot, 'Recovery', 'published');
    fs.mkdirSync(published, { recursive: true });
    const marker = path.join(published, 'installed.json');
    process.env.RECOVERY_INSTALLED_FILE = marker;
    fs.writeFileSync(marker, '{}');
    publishStatus();
    const view = readLocalService();
    expect(view.installed).toBe(true);
    expect(view.state).toBe('ok');
  });

  it('accepts the old marker for one release, when the settings name the new path and the old file is still there', () => {
    const published = path.join(dataRoot, 'Recovery', 'published');
    process.env.RECOVERY_INSTALLED_FILE = path.join(published, 'installed.json');
    fs.writeFileSync(markerPath, '{}');
    const view = readLocalService();
    expect(view.installed).toBe(true);
    expect(view.state).toBe('not-started');
  });

  it('does not invent a service from the old path when neither marker is there', () => {
    const published = path.join(dataRoot, 'Recovery', 'published');
    process.env.RECOVERY_INSTALLED_FILE = path.join(published, 'installed.json');
    publishStatus();
    const view = readLocalService();
    expect(view.installed).toBe(false);
    expect(view.state).toBe('not-installed');
  });

  it('says installed-and-silent, not "no backups", when the marker exists and the status has never been published', () => {
    fs.writeFileSync(markerPath, '{}');
    const view = readLocalService();
    expect(view.state).toBe('not-started');
    expect(view.installed).toBe(true);
  });

  it('reports an unreadable status as unreadable, with the reason and no verdict', () => {
    fs.writeFileSync(markerPath, '{}');
    fs.writeFileSync(statusPath, '{ not json');
    const view = readLocalService();
    expect(view.state).toBe('unreadable');
    expect(view.status).toBeNull();
    expect(view.error).toContain('could not be parsed');
  });

  it('returns the published document as it is, including the account the service runs as', () => {
    fs.writeFileSync(markerPath, '{}');
    publishStatus();
    const view = readLocalService();
    expect(view.state).toBe('ok');
    expect(view.status?.service.account).toBe('nt service\\clinic-recovery');
    expect(view.status?.last_success?.scope).toBe('database_and_documents');
  });
});

describe('asking the service for something', () => {
  it('publishes a destination request and writes nothing else', () => {
    fs.writeFileSync(markerPath, '{}');
    const asked = requestDestination('E:/other-disk', 'user-1');
    const pending = listPendingIn(requestsPath);
    expect(pending).toHaveLength(1);
    expect(pending[0].request.request_id).toBe(asked.request_id);
    expect(pending[0].request.operation).toBe('set_destination');
    expect(pending[0].request.value).toBe('E:/other-disk');
    expect(pending[0].request.requested_by).toBe('user-1');
    // Nothing the service owns was touched: no settings document, no status, no results.
    expect(fs.existsSync(path.join(dataRoot, 'Recovery', 'config.json'))).toBe(false);
  });

  it('publishes a backup request with no value', () => {
    fs.writeFileSync(markerPath, '{}');
    requestBackupNow(null);
    const [pending] = listPendingIn(requestsPath);
    expect(pending.request.operation).toBe('backup_now');
    expect(pending.request.value).toBeNull();
  });

  it('refuses to ask when there is no local service, rather than writing into a directory that may be something else', () => {
    delete process.env.RECOVERY_REQUESTS_DIR;
    expect(() => requestBackupNow(null)).toThrow(LocalServiceUnavailableError);
  });

  it('says the service is not running when its queue directory is missing', () => {
    fs.writeFileSync(markerPath, '{}');
    fs.rmSync(requestsPath, { recursive: true, force: true });
    expect(() => requestBackupNow(null)).toThrow(/not running/);
  });
});
