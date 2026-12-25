/**
 * The channel the product uses to ask the service for something: a directory of request documents, not a port.
 *
 * The shape is chosen for what it does not need. A local HTTP surface would need a listener, a port that is free, a firewall rule and a way for the
 * product to authenticate itself to it; a directory needs a file and an atomic rename. The product publishes a request by writing a temporary file and
 * renaming it to its final name, so a half-written request can never be read as a request, and the service consumes it by renaming it into `claimed/`,
 * which is the claim: two consumers cannot both win a rename.
 *
 * Two identifiers, and they must not be confused:
 *
 *   - the **request id** identifies a thing the product asked for. It may be refused, it may be applied with no backup run at all, or it may be
 *     claimed and then fail. It is minted by the product and it correlates the request with the reply;
 *   - the **attempt id** identifies a backup that actually ran. It is minted by the service before the run starts, and it correlates the service state,
 *     the `backup_runs` row and the manifest inside the artifact.
 *
 * They look alike if nobody says otherwise, and two identifiers that mean different things and look the same are how a reader ends up matching a
 * request to the wrong backup. Nothing here ever uses one as the other.
 *
 * The directory is also the reason the API's write grant has to be narrow: creating a file there is the whole of what the product may do. It cannot
 * delete a request, cannot change one after it is published, and cannot write the service's settings document. See `docs/operations/clinic-recovery.md`
 * for the grant, and `recovery/requests.ts` tests for the behaviour that does not depend on it.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const REQUEST_VERSION = 1;

/** How many unclaimed requests may sit in the queue. Above this, publishing is refused rather than allowed to fill a disk. */
export const MAX_UNCLAIMED_REQUESTS = 32;

/**
 * How long an unclaimed request stays visible before the service expires it. Fifteen minutes is long enough for a service that is between runs, and
 * short enough that a request the service never picked up does not read as pending a day later. An expired request keeps its file, in `expired/`, so
 * the reason it was never answered is still there to read.
 */
export const REQUEST_TTL_MS = 15 * 60 * 1000;

export const OPERATIONS = ['set_destination', 'backup_now', 'restore'] as const;
export type RequestOperation = (typeof OPERATIONS)[number];

export interface RecoveryRequest {
  version: number;
  request_id: string;
  operation: RequestOperation;
  /**
   * The new destination for `set_destination`, the archive for `restore` (`hourly/<stamp>Z.dump.age`), and null for anything that takes no argument.
   */
  value: string | null;
  requested_at: string;
  /** The operator who asked, as the product knows them. Recorded, never trusted as authority on its own. */
  requested_by: string | null;
  /**
   * T092 (#600): who to record as the operator of a restore, and why - the two strings `recovery-arm` and `recovery-activate` write into
   * `installation_states`, and the ones the restore record keeps. Required for `restore` and absent for everything else; a restore that cannot say
   * who made it is not a request this service will carry out.
   */
  operator?: string | null;
  reason?: string | null;
}

/** The archive reference a restore may name: the two directories the backup writes, and a dump name - never a path. */
export const RESTORE_ARTIFACT_PATTERN = /^(hourly|daily)\/\d{8}T\d{6}Z\.dump\.age$/;

export type RequestState = 'applied' | 'refused';

export interface RequestResult {
  version: number;
  request_id: string;
  operation: RequestOperation;
  state: RequestState;
  /** A code, so a screen can group refusals without parsing prose. */
  reason: string | null;
  /** What failed, in a sentence. */
  detail: string | null;
  /** What the operator does next. A refusal that says only "rejected" is not an answer, and the product's rule is that every refusal carries this. */
  next_step: string | null;
  decided_at: string;
  /** The backup attempt this request produced, when it produced one. Never the request id. */
  attempt_id: string | null;
  /** The destination in force after the decision. */
  target: string | null;
}

export const requestsDir = (recoveryDir: string): string => path.join(recoveryDir, 'requests');
export const claimedDir = (recoveryDir: string): string => path.join(requestsDir(recoveryDir), 'claimed');
export const resultsDir = (recoveryDir: string): string => path.join(requestsDir(recoveryDir), 'results');
export const expiredDir = (recoveryDir: string): string => path.join(requestsDir(recoveryDir), 'expired');

export const ensureRequestDirs = (recoveryDir: string): void => {
  for (const dir of [requestsDir(recoveryDir), claimedDir(recoveryDir), resultsDir(recoveryDir), expiredDir(recoveryDir)]) {
    fs.mkdirSync(dir, { recursive: true });
  }
};

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A request id the product may use. Exported so the publisher and the reader cannot disagree about what a valid id is. */
export const newRequestId = (): string => crypto.randomUUID();

/**
 * Strict on the way in, because this file is written by another process and is therefore input. An operation that is not in the list is not a
 * request, and a `set_destination` without a value is a request that cannot be carried out - both are refused with a reason rather than guessed at.
 */
export const parseRequest = (raw: unknown): { request: RecoveryRequest | null; error: string | null } => {
  if (!raw || typeof raw !== 'object') return { request: null, error: 'not-a-document' };
  const value = raw as Partial<RecoveryRequest>;
  if (value.version !== REQUEST_VERSION) return { request: null, error: 'unknown-version' };
  if (typeof value.request_id !== 'string' || !ID_PATTERN.test(value.request_id)) return { request: null, error: 'bad-request-id' };
  if (typeof value.operation !== 'string' || !(OPERATIONS as readonly string[]).includes(value.operation)) return { request: null, error: 'unknown-operation' };
  if (typeof value.requested_at !== 'string' || Number.isNaN(new Date(value.requested_at).getTime())) return { request: null, error: 'bad-requested-at' };
  const operation = value.operation as RequestOperation;
  if (operation === 'set_destination' && !(typeof value.value === 'string' && value.value.trim() !== '')) {
    return { request: null, error: 'missing-value' };
  }
  if (operation === 'backup_now' && value.value !== null && value.value !== undefined && value.value !== '') {
    return { request: null, error: 'unexpected-value' };
  }
  if (operation === 'restore') {
    if (typeof value.value !== 'string' || !RESTORE_ARTIFACT_PATTERN.test(value.value)) return { request: null, error: 'bad-artifact' };
    const operator = typeof value.operator === 'string' ? value.operator.trim() : '';
    const reason = typeof value.reason === 'string' ? value.reason.trim() : '';
    // The two strings end up in `installation_states` and in the record a clinic keeps of what happened to its data; an empty one is a restore nobody
    // can be asked about afterwards.
    if (operator === '' || operator.length > 120) return { request: null, error: 'bad-operator' };
    if (reason === '' || reason.length > 400) return { request: null, error: 'bad-reason' };
  }
  return {
    request: {
      version: REQUEST_VERSION,
      request_id: value.request_id,
      operation,
      value: typeof value.value === 'string' && value.value.trim() !== '' ? value.value.trim() : null,
      requested_at: value.requested_at,
      requested_by: typeof value.requested_by === 'string' && value.requested_by !== '' ? value.requested_by : null,
      operator: typeof value.operator === 'string' && value.operator.trim() !== '' ? value.operator.trim() : null,
      reason: typeof value.reason === 'string' && value.reason.trim() !== '' ? value.reason.trim() : null,
    },
    error: null,
  };
};

export class RequestQueueFullError extends Error {
  constructor(count: number) {
    super(`the recovery request queue already holds ${count} unclaimed requests (the limit is ${MAX_UNCLAIMED_REQUESTS})`);
    this.name = 'RequestQueueFullError';
  }
}

/**
 * Publish one request: write it under a temporary name and rename it into place.
 *
 * The temporary file is named for the request id plus `.tmp`, so a reader that lists the directory cannot mistake it for a request, and the rename is
 * the moment it becomes one. Publishing over an existing id would replace somebody's request, so it is refused: the id is a UUID and a collision means
 * a bug, not a retry.
 */
export const publishRequest = (recoveryDir: string, request: RecoveryRequest, options: { maxUnclaimed?: number } = {}): string => {
  ensureRequestDirs(recoveryDir);
  return publishRequestFile(requestsDir(recoveryDir), request, options);
};

/**
 * Publish into a directory that already exists, without creating anything.
 *
 * This is the form the product uses. It is granted permission to create a file in `Recovery\requests` and nothing else - not to create the directory, not
 * to touch its siblings - so a publisher that made the directory would be a publisher that needs a wider grant than the one the boundary document
 * allows. A missing directory is therefore an error here rather than something to fix by creating it: it means the service has not started yet, which
 * the caller reports as exactly that.
 */
export const publishRequestFile = (directory: string, request: RecoveryRequest, options: { maxUnclaimed?: number } = {}): string => {
  const limit = options.maxUnclaimed ?? MAX_UNCLAIMED_REQUESTS;
  const pending = listPendingIn(directory).length;
  if (pending >= limit) throw new RequestQueueFullError(pending);
  const file = path.join(directory, `${request.request_id}.json`);
  if (fs.existsSync(file)) throw new Error(`a request with id ${request.request_id} is already published`);
  const temporary = path.join(directory, `${request.request_id}.tmp`);
  fs.writeFileSync(temporary, `${JSON.stringify(request, null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, file);
  return file;
};

export interface PendingRequest {
  file: string;
  request: RecoveryRequest;
}

/** The unclaimed requests, oldest first. A file that does not parse is left alone and reported by `status`, not deleted here. */
export const listPending = (recoveryDir: string): PendingRequest[] => listPendingIn(requestsDir(recoveryDir));

/** The unclaimed requests in one directory, oldest first. Split from `listPending` so a reader can be pointed at the queue itself. */
export const listPendingIn = (directory: string): PendingRequest[] => {
  let names: string[];
  try {
    names = fs.readdirSync(directory);
  } catch {
    return [];
  }
  const pending: PendingRequest[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(directory, name);
    const read = readRequestFile(file);
    if (read.request) pending.push({ file, request: read.request });
  }
  return pending.sort((a, b) => a.request.requested_at.localeCompare(b.request.requested_at) || a.request.request_id.localeCompare(b.request.request_id));
};

export const readRequestFile = (file: string): { request: RecoveryRequest | null; error: string | null } => {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return { request: null, error: `could not read ${file}: ${(error as Error).message}` };
  }
  try {
    return parseRequest(JSON.parse(raw));
  } catch (error) {
    return { request: null, error: `could not parse ${file}: ${(error as Error).message}` };
  }
};

/**
 * Take a request. The rename is the claim: whichever process renames first owns it, and the loser gets `ENOENT` rather than a second run of the same
 * request. Returns the request it claimed, or null when somebody else got there first.
 */
export const claimRequest = (recoveryDir: string, pending: PendingRequest): RecoveryRequest | null => {
  const target = path.join(claimedDir(recoveryDir), path.basename(pending.file));
  try {
    fs.renameSync(pending.file, target);
  } catch {
    return null;
  }
  return pending.request;
};

/** Move a claimed request out of the way once it has been answered. The result file is the record; this keeps the queue from filling with history. */
export const retireClaimed = (recoveryDir: string, requestId: string): void => {
  const file = path.join(claimedDir(recoveryDir), `${requestId}.json`);
  const done = path.join(expiredDir(recoveryDir), `${requestId}.json`);
  try {
    fs.renameSync(file, done);
  } catch {
    // Already gone: a second pass over the same request is not an error.
  }
};

export const writeResult = (recoveryDir: string, result: RequestResult): string => {
  ensureRequestDirs(recoveryDir);
  const file = path.join(resultsDir(recoveryDir), `${result.request_id}.json`);
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, file);
  return file;
};

export const readResult = (recoveryDir: string, requestId: string): RequestResult | null => {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(resultsDir(recoveryDir), `${requestId}.json`), 'utf8')) as RequestResult;
    return parsed && parsed.version === REQUEST_VERSION && parsed.request_id === requestId ? parsed : null;
  } catch {
    return null;
  }
};

/** The newest result, for a status answer that wants to say what happened to the last thing the product asked for. */
export const latestResult = (recoveryDir: string): RequestResult | null => {
  let names: string[];
  try {
    names = fs.readdirSync(resultsDir(recoveryDir)).filter((name) => name.endsWith('.json'));
  } catch {
    return null;
  }
  let newest: RequestResult | null = null;
  for (const name of names) {
    const result = readResult(recoveryDir, name.slice(0, -'.json'.length));
    if (!result) continue;
    if (!newest || result.decided_at > newest.decided_at) newest = result;
  }
  return newest;
};

/**
 * Expire requests nobody claimed. They are moved rather than deleted, so "why was my request never answered" has a file with a date in it instead of a
 * shrug. Returns how many were expired.
 */
export const expireUnclaimed = (recoveryDir: string, now: Date, ttlMs: number = REQUEST_TTL_MS): number => {
  let expired = 0;
  for (const pending of listPending(recoveryDir)) {
    const requested = new Date(pending.request.requested_at).getTime();
    if (Number.isNaN(requested) || now.getTime() - requested < ttlMs) continue;
    try {
      fs.renameSync(pending.file, path.join(expiredDir(recoveryDir), path.basename(pending.file)));
      expired += 1;
    } catch {
      // Somebody claimed it between the listing and the rename, which is the outcome this was trying to avoid anyway.
    }
  }
  return expired;
};

export const countExpired = (recoveryDir: string): number => {
  try {
    return fs.readdirSync(expiredDir(recoveryDir)).filter((name) => name.endsWith('.json')).length;
  } catch {
    return 0;
  }
};
