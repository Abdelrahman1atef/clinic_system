jest.mock('../../src/config/env', () => ({
  ...jest.requireActual('../../src/config/env'),
  CARE_EPISODE_POLICY_MODE: 'strict',
}));
jest.mock('../../src/modules/care-episode/care-episode.cache', () => ({ invalidateResponsibilityCaches: jest.fn() }));
jest.mock('../../src/config/db', () => ({ __esModule: true, default: { $transaction: jest.fn() } }));
jest.mock('../../src/modules/audit/audit.service', () => ({ recordWithin: jest.fn() }));
jest.mock('../../src/modules/identity/identity.repository', () => ({ hasActiveIdentity: jest.fn(async () => true) }));
jest.mock('../../src/modules/entitlement/entitlement.service', () => ({ resolve: jest.fn(async () => ({})) }));
jest.mock('../../src/modules/permission/permission.service', () => ({
  effectivePermissionsInTransaction: jest.fn(async () => [
    { resource: 'encounters', action: 'read', scope: 'own' },
    { resource: 'encounters', action: 'update', scope: 'own' },
    { resource: 'care_episodes', action: 'takeover', scope: 'all' },
  ]),
}));

import prisma from '../../src/config/db';
import { emergencyTakeover } from '../../src/modules/care-episode/care-episode.service';
import * as permissionService from '../../src/modules/permission/permission.service';
import type { Prisma } from '@prisma/client';

const actor = { id: '00000000-0000-4000-8000-000000000002', organization_id: '00000000-0000-4000-8000-000000000010', branch_id: '00000000-0000-4000-8000-000000000020' };
const encounterId = '00000000-0000-4000-8000-000000000030';
const episodeId = '00000000-0000-4000-8000-000000000040';
const key = 'takeover-retry-0001';
const reason = 'Emergency clinician coverage required';

describe('care episode emergency takeover idempotency', () => {
  const tx = { $queryRaw: jest.fn(), $executeRaw: jest.fn(), user: { findFirst: jest.fn() } };

  beforeEach(() => {
    jest.clearAllMocks();
    tx.user.findFirst.mockResolvedValue({ id: actor.id });
    (prisma.$transaction as jest.Mock).mockImplementation((callback: (client: Prisma.TransactionClient) => unknown) => callback(tx as unknown as Prisma.TransactionClient));
    tx.$executeRaw.mockResolvedValue(1);
  });

  it('returns the original takeover result on a matching retry without repeating writes', async () => {
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: episodeId }]) // find episode
      .mockResolvedValueOnce([{ id: episodeId }]) // lock episode
      .mockResolvedValueOnce([{ // current episode context
        id: episodeId, branch_id: actor.branch_id, revision: 2, status: 'active', responsible_provider_id: actor.id,
        appointment_status: 'in_progress', encounter_status: 'in_progress',
      }])
      .mockResolvedValueOnce([{ active: true }]) // locked active membership
      .mockResolvedValueOnce([]) // locked role grants
      .mockResolvedValueOnce([{ // immutable prior takeover
        mode: 'emergency_takeover', episode_id: episodeId, actor_id: actor.id, provider_after_id: actor.id,
        responsibility_revision: 2, reason,
      }]);

    await expect(emergencyTakeover(encounterId, actor, 1, reason, true, key)).resolves.toEqual({
      episode_id: episodeId, encounter_id: encounterId, responsible_provider_id: actor.id, revision: 2,
    });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('rejects a retry that changes the reason instead of executing it as a new takeover', async () => {
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: episodeId }])
      .mockResolvedValueOnce([{ id: episodeId }])
      .mockResolvedValueOnce([{
        id: episodeId, branch_id: actor.branch_id, revision: 2, status: 'active', responsible_provider_id: actor.id,
        appointment_status: 'in_progress', encounter_status: 'in_progress',
      }])
      .mockResolvedValueOnce([{ active: true }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        mode: 'emergency_takeover', episode_id: episodeId, actor_id: actor.id, provider_after_id: actor.id,
        responsibility_revision: 2, reason,
      }]);

    await expect(emergencyTakeover(encounterId, actor, 1, 'Different emergency reason', true, key)).rejects.toMatchObject({
      message: 'errors.idempotency_conflict',
    });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('requires the existing clinical update grant as well as the takeover grant', async () => {
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: episodeId }])
      .mockResolvedValueOnce([{ id: episodeId }])
      .mockResolvedValueOnce([{ id: episodeId, branch_id: actor.branch_id }])
      .mockResolvedValueOnce([{ active: true }])
      .mockResolvedValueOnce([]);
    jest.mocked(permissionService.effectivePermissionsInTransaction).mockResolvedValueOnce([
      { resource: 'encounters', action: 'read', scope: 'own' },
      { resource: 'care_episodes', action: 'takeover', scope: 'all' },
    ]);

    await expect(emergencyTakeover(encounterId, actor, 1, reason, true, key)).rejects.toMatchObject({
      status: 403, message: 'errors.care_episode_original_grant_required',
    });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
});
