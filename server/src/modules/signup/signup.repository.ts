import type { Prisma } from '@prisma/client';
import prisma from '../../config/db';

/** 031 (MVP v1.26 §26 G21): pending sign-ups — platform-level rows (no organisation, no row-level policy). */
export const upsertPending = (data: Prisma.PendingSignupUncheckedCreateInput) =>
  prisma.pendingSignup.upsert({ where: { email_normalized: data.email_normalized }, create: data, update: { ...data, created_at: new Date() } });

export const findByTokenHash = (token_hash: string) => prisma.pendingSignup.findUnique({ where: { token_hash } });

export const findByEmail = (email_normalized: string) => prisma.pendingSignup.findUnique({ where: { email_normalized } });

export const replaceToken = (id: string, token_hash: string, expires_at: Date) => prisma.pendingSignup.update({ where: { id }, data: { token_hash, expires_at } });

export const remove = (id: string) => prisma.pendingSignup.delete({ where: { id } }).catch(() => undefined);

/** The daily job: sign-ups whose link ran out before `cutoff` — the retention horizon, not the link's own expiry (T138-01). */
export const deleteExpiredBefore = async (cutoff: Date): Promise<number> =>
  (await prisma.pendingSignup.deleteMany({ where: { expires_at: { lt: cutoff } } })).count;
