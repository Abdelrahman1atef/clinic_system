// 028: global key / value table — the audited bypass client, like every platform repository.
import type { Prisma } from '@prisma/client';
import prisma from '../../config/db-bypass';

export const find = (key: string) => prisma.platformSetting.findUnique({ where: { key } });

export const upsert = (key: string, value: Prisma.InputJsonValue, updatedBy: string) =>
  prisma.platformSetting.upsert({ where: { key }, create: { key, value, updated_by: updatedBy }, update: { value, updated_by: updatedBy } });
