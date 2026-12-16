import type { Response } from 'express';
import { requireAnyPermission, type PermissionRequest } from '../../src/middleware/role.middleware';
import * as permissionService from '../../src/modules/permission/permission.service';

const run = async (held: Awaited<ReturnType<typeof permissionService.effectivePermissions>>, user = true) => {
  jest.spyOn(permissionService, 'effectivePermissions').mockResolvedValue(held);
  // 028/#115: the gate asks why an entitlement removed a pair; null = not an entitlement refusal at all.
  jest.spyOn(permissionService, 'withheldReason').mockResolvedValue(null);
  const req = (user ? { user: { id: 'u1' } } : {}) as PermissionRequest;
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() } as unknown as Response;
  const next = jest.fn();
  await requireAnyPermission(['encounters', 'update'], ['encounters', 'record_findings'])(req, res, next);
  return { req, res, next };
};

describe('requireAnyPermission', () => {
  afterEach(() => jest.restoreAllMocks());

  it('passes on a single matching pair and sets req.permission / req.permissions', async () => {
    const { req, next } = await run([{ resource: 'encounters', action: 'record_findings', scope: 'all' }]);
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.permission).toEqual({ resource: 'encounters', action: 'record_findings', scope: 'all' });
    expect(req.permissions).toHaveLength(1);
  });

  it('records every matched grant and picks the most permissive as req.permission', async () => {
    const { req, next } = await run([
      { resource: 'encounters', action: 'update', scope: 'own' },
      { resource: 'encounters', action: 'record_findings', scope: 'all' },
    ]);
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.permissions).toHaveLength(2);
    expect(req.permission?.action).toBe('record_findings');
  });

  // #115: the reason lookup runs with the id from the token claim, so a malformed or legacy claim must be refused as "no such
  // user" (401) rather than reach Prisma and answer 500 on an authorisation path.
  it('answers 401 rather than throwing when the user id is not a UUID', async () => {
    const req = { user: { id: 'u1' } } as PermissionRequest;
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() } as unknown as Response;
    const next = jest.fn();
    await requireAnyPermission(['encounters', 'update'])(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(401);
  });

  it('answers 403 errors.forbidden when no pair is held', async () => {
    const { res, next } = await run([{ resource: 'encounters', action: 'read', scope: 'all' }]);
    expect(next).not.toHaveBeenCalled();
    expect((res.status as jest.Mock).mock.calls[0][0]).toBe(403);
  });

  it('answers 401 for an inactive account and for a missing user', async () => {
    const inactive = await run(null);
    expect((inactive.res.status as jest.Mock).mock.calls[0][0]).toBe(401);
    const anon = await run([], false);
    expect((anon.res.status as jest.Mock).mock.calls[0][0]).toBe(401);
  });
});
