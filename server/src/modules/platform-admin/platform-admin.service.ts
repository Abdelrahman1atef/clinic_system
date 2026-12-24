import type { PlatformAdminStatus, PlatformRole } from '@prisma/client';
import { AppError, conflict, notFound } from '../../shared/errors';
import { logger } from '../../config/logger';
import { sendMail } from '../../shared/mailer';
import * as repo from './platform-admin.repository';
import * as authService from '../platform-auth/platform-auth.service';
import { SECOND_FACTOR } from '../platform-auth/platform-auth.constants';
import * as supportSessionService from '../support-session/support-session.service';

type Translate = (key: string, options?: Record<string, unknown>) => string;
type Admin = repo.PlatformAdminRow;

/** 027 (contracts/platform-api.md *Platform*): the administrator as the console lists them — no hash, secret or code. */
export const present = (admin: Admin) => ({
  id: admin.id,
  name: admin.name,
  email: admin.email,
  role: admin.role,
  status: admin.status,
  last_login_at: admin.last_login_at,
  factor_enrolled_at: admin.factor_enrolled_at,
});

export const listAdmins = async () => ({ items: (await repo.list()).map(present) });

export interface InviteInput {
  name: string;
  email: string;
  role: PlatformRole;
}

export const inviteAdmin = async (input: InviteInput, actorId: string, t: Translate) => {
  if (await repo.findByEmail(input.email)) throw new AppError(409, 'errors.email_taken', [{ field: 'email', key: 'errors.email_taken' }]);
  const admin = await repo.create({
    name: input.name.trim(),
    email: input.email.trim().toLowerCase(),
    role: input.role,
    status: 'invited',
    created_by: actorId,
  });
  await authService.sendInvitation(admin, t);
  return present(admin);
};

/** The last active owner cannot be deactivated or demoted: someone must always be able to run the platform. */
const assertNotLastOwner = async (target: Admin): Promise<void> => {
  if (target.role !== 'platform_owner' || target.status !== 'active') return;
  if ((await repo.countByRoleAndStatus('platform_owner', 'active')) <= 1) throw conflict('errors.last_platform_owner');
};

export interface UpdateInput {
  role?: PlatformRole;
  status?: Extract<PlatformAdminStatus, 'active' | 'deactivated'>;
}

export const updateAdmin = async (id: string, input: UpdateInput) => {
  const target = await repo.findById(id);
  if (!target) throw notFound('errors.not_found');

  const demoting = input.role !== undefined && input.role !== target.role && target.role === 'platform_owner';
  const deactivating = input.status === 'deactivated' && target.status !== 'deactivated';
  if (demoting || deactivating) await assertNotLastOwner(target);

  const data: Parameters<typeof repo.update>[1] = {};
  if (input.role !== undefined) data.role = input.role;
  // deactivated → reactivate goes back through the factor set-up (data-model.md state machine); anything else is a no-op. #694: with no second step
  // there is no set-up to go back through, so a reactivated administrator is simply active again - and one who never chose a password is still invited.
  if (deactivating) data.status = 'deactivated';
  else if (input.status === 'active' && target.status === 'deactivated')
    data.status = SECOND_FACTOR ? (target.factor_enrolled_at ? 'pending_factor' : 'invited') : target.factor_enrolled_at ? 'active' : 'invited';
  const updated = Object.keys(data).length ? await repo.update(id, data) : target;

  // A role change or a deactivation applies at once: sessions end, the next request re-reads the role.
  if (deactivating || (input.role !== undefined && input.role !== target.role)) {
    await authService.revokeAllSessions(id);
    // 028 (P48): the clinic sessions this administrator holds end with the change.
    await supportSessionService.endAllFor({ platform_admin_id: id }, 'operator_changed');
  }
  return present(updated);
};

/** Another owner (or the CLI) resets an administrator's authenticator: the next sign-in sets a new one up. */
export const resetFactor = async (id: string, actorId: string, t: Translate) => {
  if (id === actorId) throw conflict('errors.cannot_reset_own_factor');
  const target = await repo.findById(id);
  if (!target) throw notFound('errors.not_found');
  const updated = await repo.resetFactor(id, SECOND_FACTOR && target.status === 'active' ? 'pending_factor' : target.status);
  await authService.revokeAllSessions(id);
  await sendMail({ to: target.email, subject: t('platform_mail.factor_reset_subject'), text: t('platform_mail.factor_reset_body'), kind: 'platform_factor_reset' }).catch((err: unknown) =>
    logger.warn('Could not send the factor-reset e-mail', { error: (err as Error).message })
  );
  return present(updated);
};
