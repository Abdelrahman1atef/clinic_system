import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import app from '../../src/app';
import { disconnectDb } from '../setup/db';
import { prisma } from '../setup/db';
import * as db from '../../src/config/db';
import redis from '../../src/config/redis';
import { setStorage, type FileStorage } from '../../src/shared/storage';
import { setHealthCheckTimeout, setReadinessCacheMs } from '../../src/shared/health';
import { captureLogs } from '../setup/log-capture';

/**
 * 026 (FR-017, contracts/endpoints.md *Health*): `GET /health/ready` — public, not rate-limited, not audited.
 * Answers ready only when the database, Redis and file storage all respond within the timeout; otherwise 503,
 * naming only the failing dependency (never more than it has to).
 */
describe('GET /health/ready (FR-017)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    setStorage(null);
    setHealthCheckTimeout(2000);
    setReadinessCacheMs(0);
  });

  afterAll(disconnectDb);

  it('answers ready when every dependency responds', async () => {
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'success', data: { status: 'ready' } });
  });

  // T036-02 (079 WP-05): the backup's freshness is reported beside the dependencies and never as one of them. A stale or unreadable backup must
  // not turn the clinic's app into a 503 - these two cases are what pin that, so nobody can make a backup alert into an outage later.
  it('reports a stale backup as a detail and still answers 200', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ready-heartbeat-'));
    const file = path.join(dir, 'last-success');
    fs.writeFileSync(file, JSON.stringify({ outcome: 'success', finished_at: new Date(Date.now() - 10 * 3600 * 1000).toISOString() }));
    process.env.BACKUP_HEARTBEAT_FILE = file;
    try {
      const res = await request(app).get('/health/ready');
      expect(res.status).toBe(200);
      expect(res.body.data.backup).toMatchObject({ state: 'stale' });
    } finally {
      delete process.env.BACKUP_HEARTBEAT_FILE;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('says never-run on an installation whose first backup is still ahead of it, and still answers 200 (#547)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ready-heartbeat-'));
    process.env.BACKUP_HEARTBEAT_FILE = path.join(dir, 'last-success');
    try {
      const res = await request(app).get('/health/ready');
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: 'ready', backup: { state: 'never-run', reason: null } });
    } finally {
      delete process.env.BACKUP_HEARTBEAT_FILE;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports an unreadable backup file as a detail and still answers 200', async () => {
    process.env.BACKUP_HEARTBEAT_FILE = '/nonexistent/clinic/last-success';
    try {
      const res = await request(app).get('/health/ready');
      expect(res.status).toBe(200);
      expect(res.body.data.backup).toMatchObject({ state: 'unreadable', reason: 'directory-missing' });
    } finally {
      delete process.env.BACKUP_HEARTBEAT_FILE;
    }
  });

  // Finish plan B3 (audit C3-04): a public endpoint that pings three dependencies is answered from a short cache.
  it('C3-04: answers a repeat probe within the cache window without pinging the database again', async () => {
    setReadinessCacheMs(3000);
    const ping = jest.spyOn(db, 'pingDatabase');
    expect((await request(app).get('/health/ready')).status).toBe(200);
    expect((await request(app).get('/health/ready')).status).toBe(200);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it('is public — no Authorization header needed', async () => {
    const res = await request(app).get('/health/ready');
    expect(res.status).not.toBe(401);
  });

  it('is not audited (no audit_logs row is written)', async () => {
    const before = await prisma.auditLog.count();
    await request(app).get('/health/ready');
    const after = await prisma.auditLog.count();
    expect(after).toBe(before);
  });

  it('503s naming only the database when it fails', async () => {
    jest.spyOn(db, 'pingDatabase').mockResolvedValue(false);
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('error');
    expect(res.body.error).toMatchObject({ status: 'not_ready', failing: ['database'] });
    expect(res.body.reference).toMatch(/^[0-9A-Z]{8}$/);
  });

  it('logs health.not_ready with the failing dependency, for the obs-not-ready alert (043, audit OPS-01)', async () => {
    const capture = captureLogs();
    try {
      jest.spyOn(db, 'pingDatabase').mockResolvedValue(false);
      await request(app).get('/health/ready');
      expect(capture.events('health.not_ready')).toEqual([expect.objectContaining({ level: 'warn', failing: ['database'] })]);
      jest.restoreAllMocks();
      await request(app).get('/health/ready');
      expect(capture.events('health.not_ready')).toHaveLength(1);
    } finally {
      capture.restore();
    }
  });

  it('503s naming only redis when it fails', async () => {
    jest.spyOn(redis, 'ping').mockRejectedValue(new Error('ECONNREFUSED'));
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({ status: 'not_ready', failing: ['redis'] });
  });

  it('503s naming only storage when it is not writable', async () => {
    const fake: FileStorage = { put: async () => undefined, open: async () => null, remove: async () => undefined, ready: async () => false };
    setStorage(fake);
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({ status: 'not_ready', failing: ['storage'] });
  });

  it('503s naming every failing dependency, never the healthy ones', async () => {
    jest.spyOn(db, 'pingDatabase').mockResolvedValue(false);
    jest.spyOn(redis, 'ping').mockRejectedValue(new Error('ECONNREFUSED'));
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.error.failing.sort()).toEqual(['database', 'redis']);
  });

  it('503s when a dependency is slower than the timeout, instead of hanging', async () => {
    setHealthCheckTimeout(50);
    jest.spyOn(db, 'pingDatabase').mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(true), 1000)));
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.error.failing).toContain('database');
  });

  it('is never rate-limited, even many calls in a row', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await request(app).get('/health/ready');
      expect(res.status).not.toBe(429);
    }
  });
});
