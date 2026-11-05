import prisma from '../../config/db';

/**
 * 034: the one question the clinic status check asks of a deletion. It lives apart from tenant-deletion.repository.ts, which also holds the removal
 * that reaches the bypass role (063 hardening: signed e-invoice documents), so shared/tenant-status.ts never reaches a bypass-backed file.
 * Runs inside the organisation's context (`runAsOrganization`) through the application role.
 */
export const isRunning = async (organization_id: string): Promise<boolean> =>
  (await prisma.tenantDeletion.count({ where: { organization_id, status: 'running' } })) > 0;
