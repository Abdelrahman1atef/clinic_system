import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import * as authRepository from './auth.repository';
import * as permissionService from '../permission/permission.service';
import { AuthUser } from '../../middleware/auth.middleware';

export const loginUser = async (email: string, password: string) => {
  const user = await authRepository.findUserByEmail(email);
  if (!user) {
    throw new AppError(401, 'errors.invalid_credentials');
  }
  if (user.status !== 'active') {
    throw new AppError(403, 'errors.account_inactive');
  }

  const matches = await bcrypt.compare(password, user.password_hash);
  if (!matches) {
    throw new AppError(401, 'errors.invalid_credentials');
  }

  await authRepository.updateLastLogin(user.id);

  // Spec §6: role slugs travel in the token; the effective permissions let the client shape its UI
  // without a second request (the API re-resolves grants on every call — research R1).
  const roles = await permissionService.rolesOfUser(user.id);
  const permissions = permissionService.permissionKeys((await permissionService.effectivePermissions(user.id)) ?? []);

  const payload: AuthUser = {
    id: user.id,
    email: user.email,
    branch_id: user.branch_id,
    organization_id: user.organization_id,
    roles,
  };
  const token = jwt.sign(payload, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] });

  const { password_hash: _omitted, ...safeUser } = user;
  return { user: { ...safeUser, roles, permissions }, token };
};

export const resetUserPassword = async (email: string, newPassword: string) => {
  const password_hash = await bcrypt.hash(newPassword, 10);
  await authRepository.updatePasswordByEmail(email, password_hash);
};
