// 028: global key / value table — the audited bypass client, like every platform repository.
import type { Prisma } from '@prisma/client';
// The audited bypass client: its queries are NOT filtered by the row-level policies, which is why it is not named `prisma` here.
import { bypassDb as bypassPrisma } from '../../config/db-bypass';

export const find = (key: string) => bypassPrisma.platformSetting.findUnique({ where: { key } });

export const upsert = (key: string, value: Prisma.InputJsonValue, updatedBy: string) =>
  bypassPrisma.platformSetting.upsert({ where: { key }, create: { key, value, updated_by: updatedBy }, update: { value, updated_by: updatedBy } });
