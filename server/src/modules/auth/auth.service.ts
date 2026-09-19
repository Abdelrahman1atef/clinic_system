import prisma from '../../config/db';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'supersecretjwtkey_please_change';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '15m';

export const loginUser = async (email: string, password: string) => {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    throw new Error('Invalid email or password');
  }

  if (user.status !== 'active') {
    throw new Error('User account is not active');
  }

  const isMatch = await bcrypt.compare(password, user.password_hash);
  if (!isMatch) {
    throw new Error('Invalid email or password');
  }

  // Update last login
  await prisma.user.update({
    where: { id: user.id },
    data: { last_login_at: new Date() },
  });

  const token = jwt.sign(
    { id: user.id, email: user.email, branch_id: user.branch_id, organization_id: user.organization_id },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN as any }
  );

  return { user, token };
};

export const resetUserPassword = async (email: string, newPassword: string) => {
  const hashedPassword = await bcrypt.hash(newPassword, 10);
  await prisma.user.update({
    where: { email },
    data: { password_hash: hashedPassword }
  });
};
