import type { PlatformAuditOutcome, PlatformRole, Prisma } from '@prisma/client';
import { logger } from '../../config/logger';
import * as repo from './platform-audit.repository';

/** One platform audit entry (MVP v1.22 §17 rule 8). `changes` never carries a secret, password or code. */
export interface PlatformAuditEntry {
  platform_admin_id?: string | null;
  role?: PlatformRole | null;
  action: string;
  target_type?: string | null;
  target_id?: string | null;
  organization_id?: string | null;
  reason?: string | null;
  outcome: PlatformAuditOutcome;
  changes?: Prisma.InputJsonValue | null;
  ip_address?: string | null;
  user_agent?: string | null;
}

const clip = (value: string | null | undefined, max: number): string | null => (value ? value.slice(0, max) : null);

/** Writes the entry; the caller awaits it only where the entry is the point (CLI), elsewhere failures are logged. */
export const record = async (entry: PlatformAuditEntry): Promise<void> => {
  await repo.create({
    platform_admin_id: entry.platform_admin_id ?? null,
    role: entry.role ?? null,
    action: entry.action.slice(0, 80),
    target_type: clip(entry.target_type, 40),
    target_id: clip(entry.target_id, 80),
    organization_id: entry.organization_id ?? null,
    reason: clip(entry.reason, 500),
    outcome: entry.outcome,
    changes: entry.changes ?? undefined,
    ip_address: clip(entry.ip_address, 45),
    user_agent: clip(entry.user_agent, 500),
  });
};

/** Fire-and-forget form for request paths: an audit failure is logged, never turned into a failed request. */
export const recordQuietly = (entry: PlatformAuditEntry): void => {
  record(entry).catch((err: unknown) => logger.error('Could not write a platform audit entry', { action: entry.action, error: (err as Error).message }));
};
