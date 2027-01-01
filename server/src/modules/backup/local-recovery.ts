/**
 * What the product knows about the local backup service, and how it asks it for something.
 *
 * The API never runs a backup, never writes a settings file and never touches `.env`. It reads one published status document and it creates request files
 * in a directory it may only create files in. Everything else is the service's, which is the boundary the two sides agreed.
 *
 * The four states below are the whole reason this file exists. "There is no local backup service", "there is one and it has not published anything yet",
 * "there is one and its status cannot be read", and "here is the status" are four different sentences on a screen, and three of them are routinely
 * collapsed into an empty card that reads like a clinic with no backups.
 */

import fs from 'fs';
import path from 'path';

import { backupIndexPath, readBackupIndex, type BackupIndex } from '../../recovery/backup-index';
import { newRequestId, publishRequestFile, REQUEST_VERSION, RequestQueueFullError, type RecoveryRequest } from '../../recovery/requests';
import { readProductStatus, type ProductStatus } from '../../recovery/statusfile';

export type LocalServiceState = 'ok' | 'not-installed' | 'not-started' | 'unreadable';

export interface LocalServiceView {
  state: LocalServiceState;
  /** True when this installation is meant to have a local service at all: both paths are configured. */
  configured: boolean;
  /** True when the installer recorded that it registered the service. Only the installer can tell this apart from "never installed". */
  installed: boolean;
  status: ProductStatus | null;
  /** Why the status could not be read. Never rendered as a failure of the backups: a permission problem proves nothing about them. */
  error: string | null;
}

const env = (key: string): string | null => {
  const value = (process.env[key] ?? '').trim();
  return value === '' ? null : value;
};

export const statusFile = (): string | null => env('BACKUP_STATUS_FILE');
export const requestsDirectory = (): string | null => env('RECOVERY_REQUESTS_DIR');
/**
 * The install marker, written by the installer when it registers the service. Without it a missing status file means "there is no local backup service on
 * this machine"; with it, the same missing file means "installed, and it has not published anything yet".
 *
 * It lives in `Recovery\published` since 2027-01-01, and that is not a detail: `Recovery` itself is the service's own directory, the API is granted
 * nothing on it, and `fs.existsSync` answers *false* for a file the process may not stat. At the root of `Recovery` this marker therefore made every
 * installation report "no backup service" on a machine whose service was registered and running - a false statement about the clinic's own data, on
 * its own screen (`deploy/windows/install-artefacts.md`, row 13a). `published` is the one directory under `Recovery` the API may read, so the file is
 * inside a grant that already exists rather than carrying one of its own.
 */
export const installedMarker = (): string | null => env('RECOVERY_INSTALLED_FILE');

/**
 * The marker the installer wrote before it moved: `<data>\Recovery\installed.json`, one directory above the one this version writes.
 *
 * Kept for one release, for an installation whose `.env` still names the old path - one that has not been through the setup since the move, or one
 * restored from a backup taken before it. **It cannot be the whole answer**: the old file sits in the directory the API may not stat, so on a machine
 * that has not been migrated this returns a path that `existsSync` will refuse, which is the defect the move repairs. What migrates such a machine is
 * the setup, which runs on every install and on an update's `replacing` phase (`apply-update.ps1` starts the package's own installer, which runs
 * `install-host.ps1`, which runs the recovery installer that writes the new marker and removes the old one). This branch covers the rest: a machine
 * whose old marker a person or a repair has made readable again, and a joined machine, where the data root inherits the machine's own read for `Users`.
 *
 * It comes out in the release after this one, with the branch below it. **It is not the migration**: an installation that has not been through the
 * setup since the move is migrated by the setup that an update runs - the package's installer, then `install-host.ps1`, then
 * `install-recovery-service.ps1`, which writes the new marker, rewrites this key and removes the old file - and the fallback is what answers for a
 * machine a person migrated by hand, or one whose old marker a repair made readable again.
 */
export const legacyInstalledMarker = (): string | null => {
  const marker = installedMarker();
  if (!marker) return null;
  const published = path.dirname(marker);
  if (path.basename(published).toLowerCase() !== 'published') return null;
  return path.join(path.dirname(published), path.basename(marker));
};

/** Whether a file is there, asked the way the API has to ask it: a path it may not stat answers *false*, and that is the answer this whole file turns on. */
const fileExists = (file: string): boolean => {
  try {
    return fs.existsSync(file);
  } catch {
    return false;
  }
};

export const serviceInstalled = (): boolean => {
  const marker = installedMarker();
  if (!marker) return false;
  if (fileExists(marker)) return true;
  const legacy = legacyInstalledMarker();
  if (legacy !== null && fileExists(legacy)) return true;
  return false;
};

export const readLocalService = (): LocalServiceView => {
  const file = statusFile();
  const configured = file !== null && requestsDirectory() !== null;
  const installed = serviceInstalled();
  if (!configured || !installed) {
    return { state: 'not-installed', configured, installed, status: null, error: null };
  }
  const read = readProductStatus(file as string);
  if (read.missing) return { state: 'not-started', configured: true, installed, status: null, error: null };
  if (!read.readable || !read.status) return { state: 'unreadable', configured: true, installed, status: null, error: read.error };
  return { state: 'ok', configured: true, installed, status: read.status, error: null };
};

export class LocalServiceUnavailableError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'LocalServiceUnavailableError';
  }
}

/**
 * T092 (#600): the backups the service published, so the product can offer a restore without reading the backup disk itself and without the key. Three
 * answers, kept apart the way the status document's are: the service is not installed, it has not published an index yet, or here it is.
 */
export interface PublishedBackups {
  state: 'ok' | 'not-installed' | 'not-published' | 'unreadable';
  index: BackupIndex | null;
  error: string | null;
}

export const readPublishedBackups = (): PublishedBackups => {
  const directory = requestsDirectory();
  if (!directory || !serviceInstalled()) return { state: 'not-installed', index: null, error: null };
  // The index sits beside the status document, in the one directory the API is granted read on.
  const file = backupIndexPath(path.dirname(path.dirname(directory)));
  const read = readBackupIndex(file);
  if (read.missing) return { state: 'not-published', index: null, error: null };
  if (!read.readable || !read.index) return { state: 'unreadable', index: null, error: read.error };
  return { state: 'ok', index: read.index, error: null };
};

const publish = (
  operation: 'set_destination' | 'backup_now' | 'restore',
  value: string | null,
  requestedBy: string | null,
  extra: { operator?: string; reason?: string } = {},
): { request_id: string } => {
  const directory = requestsDirectory();
  if (!directory || !serviceInstalled()) throw new LocalServiceUnavailableError('this installation has no local backup service, so there is nothing to ask');
  const request: RecoveryRequest = {
    version: REQUEST_VERSION,
    request_id: newRequestId(),
    operation,
    value,
    requested_at: new Date().toISOString(),
    requested_by: requestedBy,
    ...(extra.operator !== undefined ? { operator: extra.operator } : {}),
    ...(extra.reason !== undefined ? { reason: extra.reason } : {}),
  };
  try {
    publishRequestFile(directory, request);
  } catch (error) {
    if (error instanceof RequestQueueFullError) throw new LocalServiceUnavailableError('the backup service has not answered recent requests yet; try again once it has');
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new LocalServiceUnavailableError('the backup service is not running: it creates the request queue when it starts');
    if (code === 'EACCES' || code === 'EPERM') throw new LocalServiceUnavailableError('the backup service queue is not writable by this application; the installation permissions need to be repaired');
    throw error;
  }
  return { request_id: request.request_id };
};

/** Ask the service to move the backup destination. The service decides: it validates the path and it is the only writer of the settings document. */
export const requestDestination = (target: string, requestedBy: string | null): { request_id: string } => publish('set_destination', target, requestedBy);

/** Ask the service for a backup now. It runs it between runs, never during one, and answers with the run it produced. */
export const requestBackupNow = (requestedBy: string | null): { request_id: string } => publish('backup_now', null, requestedBy);

/**
 * Ask the service to restore an installation from one of its own backups. The service does the work and records it; this only publishes the request,
 * with the operator and the reason that go into `installation_states` and into the restore's own record.
 */
export const requestRestore = (input: { artifact: string; operator: string; reason: string; requestedBy: string | null }): { request_id: string } =>
  publish('restore', input.artifact, input.requestedBy, { operator: input.operator, reason: input.reason });
