/**
 * The request channel: a directory, an atomic rename, and a queue with a limit.
 *
 * The behaviour worth testing is what happens when two consumers reach for the same request, when a request is not a request at all, and when nobody
 * ever picks one up - because those are the three ways a channel between two processes fails quietly.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import {
  MAX_UNCLAIMED_REQUESTS,
  RequestQueueFullError,
  claimRequest,
  countExpired,
  expireUnclaimed,
  latestResult,
  listPending,
  newRequestId,
  parseRequest,
  publishRequest,
  readRequestFile,
  retireClaimed,
  requestsDir,
  writeResult,
  type RecoveryRequest,
} from '../../src/recovery/requests';

let root = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-requests-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const request = (over: Partial<RecoveryRequest> = {}): RecoveryRequest => ({
  version: 1,
  request_id: newRequestId(),
  operation: 'set_destination',
  value: 'D:/clinic-backup',
  requested_at: '2026-12-23T10:00:00.000Z',
  requested_by: 'Dr. Sami',
  ...over,
});

describe('publishing', () => {
  it('publishes atomically: the request appears complete, and no temporary file is left behind', () => {
    const published = publishRequest(root, request());
    expect(fs.existsSync(published)).toBe(true);
    expect(fs.readdirSync(requestsDir(root)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    expect(listPending(root)).toHaveLength(1);
  });

  it('refuses a second request with the same id rather than replacing the first', () => {
    const first = request();
    publishRequest(root, first);
    expect(() => publishRequest(root, first)).toThrow(/already published/);
  });

  it('refuses to publish past the queue limit, so a directory cannot be filled by a loop', () => {
    for (let index = 0; index < MAX_UNCLAIMED_REQUESTS; index += 1) publishRequest(root, request());
    expect(() => publishRequest(root, request())).toThrow(RequestQueueFullError);
  });

  it('lists the oldest first, so a queue is answered in the order it was asked', () => {
    const later = request({ requested_at: '2026-12-23T10:05:00.000Z' });
    const earlier = request({ requested_at: '2026-12-23T10:00:00.000Z' });
    publishRequest(root, later);
    publishRequest(root, earlier);
    expect(listPending(root).map((entry) => entry.request.request_id)).toEqual([earlier.request_id, later.request_id]);
  });
});

describe('parsing', () => {
  it('refuses an operation it does not know', () => {
    expect(parseRequest({ ...request(), operation: 'restore_everything' }).error).toBe('unknown-operation');
  });

  it('refuses a destination request with no destination', () => {
    expect(parseRequest({ ...request(), value: '' }).error).toBe('missing-value');
  });

  it('refuses a backup request that carries a value, rather than ignoring it', () => {
    expect(parseRequest({ ...request(), operation: 'backup_now', value: 'D:/x' }).error).toBe('unexpected-value');
  });

  it('refuses an id that is not a UUID, so a filename can never be a path', () => {
    expect(parseRequest({ ...request(), request_id: '../../etc/passwd' }).error).toBe('bad-request-id');
  });

  it('refuses a document that is not a document', () => {
    const file = path.join(requestsDir(root), 'x.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'not json');
    expect(readRequestFile(file).request).toBeNull();
    expect(readRequestFile(file).error).toContain('could not parse');
  });
});

describe('claiming', () => {
  it('gives a request to exactly one consumer', () => {
    publishRequest(root, request());
    const [pending] = listPending(root);
    const first = claimRequest(root, pending);
    const second = claimRequest(root, pending);
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(listPending(root)).toHaveLength(0);
  });

  it('moves the claimed request out of the queue rather than deleting it', () => {
    publishRequest(root, request());
    const [pending] = listPending(root);
    claimRequest(root, pending);
    expect(fs.existsSync(pending.file)).toBe(false);
    expect(fs.readdirSync(path.join(requestsDir(root), 'claimed'))).toHaveLength(1);
  });
});

describe('expiry', () => {
  it('expires a request nobody claimed, and keeps the file so the silence has a record', () => {
    const old = request({ requested_at: '2026-12-23T09:00:00.000Z' });
    publishRequest(root, old);
    const expired = expireUnclaimed(root, new Date('2026-12-23T10:00:00Z'));
    expect(expired).toBe(1);
    expect(listPending(root)).toHaveLength(0);
    expect(countExpired(root)).toBe(1);
  });

  it('leaves a request that is still fresh alone', () => {
    publishRequest(root, request({ requested_at: '2026-12-23T09:59:00.000Z' }));
    expect(expireUnclaimed(root, new Date('2026-12-23T10:00:00Z'))).toBe(0);
    expect(listPending(root)).toHaveLength(1);
  });

  it('does not expire a request that was already claimed, whatever its age', () => {
    publishRequest(root, request({ requested_at: '2026-12-23T09:00:00.000Z' }));
    const [pending] = listPending(root);
    claimRequest(root, pending);
    expect(expireUnclaimed(root, new Date('2026-12-23T10:00:00Z'))).toBe(0);
  });
});

describe('results', () => {
  const result = (over: Partial<Parameters<typeof writeResult>[1]> = {}) => ({
    version: 1 as const,
    request_id: newRequestId(),
    operation: 'backup_now' as const,
    state: 'applied' as const,
    reason: null,
    detail: 'the run it asked for finished success',
    next_step: null,
    decided_at: '2026-12-23T10:00:00.000Z',
    attempt_id: 'attempt-1',
    target: 'D:/clinic-backup',
    ...over,
  });

  it('keeps one result per request, and reports the newest for a status answer', () => {
    writeResult(root, result({ decided_at: '2026-12-23T09:00:00.000Z' }));
    const newest = result({ decided_at: '2026-12-23T10:00:00.000Z', state: 'refused', reason: 'target-missing' });
    writeResult(root, newest);
    expect(latestResult(root)?.request_id).toBe(newest.request_id);
  });

  it('retires a claimed request after it is answered', () => {
    publishRequest(root, request());
    const [pending] = listPending(root);
    const claimed = claimRequest(root, pending);
    writeResult(root, result({ request_id: claimed!.request_id }));
    retireClaimed(root, claimed!.request_id);
    expect(fs.readdirSync(path.join(requestsDir(root), 'claimed'))).toHaveLength(0);
  });
});
