import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/**
 * 027 (data-model.md *PlatformAuditLog*): the immutable platform audit trail — the table's trigger refuses UPDATE and
 * DELETE, so this repository only creates and reads.
 */
export const create = (data: Prisma.PlatformAuditLogUncheckedCreateInput) => prisma.platformAuditLog.create({ data });
