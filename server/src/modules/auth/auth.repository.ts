import prisma from '../../config/db';

export const findUserByEmail = (email: string) => prisma.user.findUnique({ where: { email } });

export const updateLastLogin = (id: string) =>
  prisma.user.update({ where: { id }, data: { last_login_at: new Date() } });

export const updatePasswordByEmail = (email: string, password_hash: string) =>
  prisma.user.update({ where: { email }, data: { password_hash } });
