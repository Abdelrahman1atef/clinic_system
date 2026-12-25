import type { Request, Response } from 'express';
import * as service from './backup.service';
import { LocalServiceUnavailableError } from './local-recovery';
import { errorResponse, successResponse } from '../../utils/response';

/**
 * `GET /backups/status` (clinic owner and admin): the last success, its age, the last failure's reason, and what the local recovery service published
 * about itself. The two are reported side by side and never merged.
 */
export const status = async (_req: Request, res: Response) => successResponse(res, await service.statusWithLocalService());

const requestedBy = (req: Request): string | null => {
  const user = (req as Request & { user?: { id?: string } }).user;
  return user?.id ?? null;
};

/** The person, as the record will name them. The email is what the installation can prove about who pressed the button; a typed name is not. */
const operatorOf = (req: Request): { id: string; organization_id: string; email: string } => {
  const user = (req as Request & { user?: { id?: string; organization_id?: string; email?: string } }).user;
  return { id: user?.id ?? '', organization_id: user?.organization_id ?? '', email: user?.email ?? '' };
};

/** `GET /backups/restore` (owner): the backups this installation may be restored from, and what would stop a restore right now. */
export const restoreOptions = async (_req: Request, res: Response) => successResponse(res, service.restoreCandidates());

/** `POST /backups/restore/preview` (owner): the facts of one backup, and the confirmation that must come back with the request. */
export const restorePreview = async (req: Request, res: Response) => {
  const who = operatorOf(req);
  return successResponse(res, service.previewRestore({ artifact: String(req.body.artifact), user_id: who.id, organization_id: who.organization_id }));
};

/** `POST /backups/restore` (owner): publishes the request. The service does the restore; this answers that it was asked, never that it was done. */
export const restoreStart = async (req: Request, res: Response) => {
  const who = operatorOf(req);
  try {
    return successResponse(
      res,
      {
        ...service.startRestore({
          artifact: String(req.body.artifact),
          token: String(req.body.token),
          phrase: String(req.body.phrase),
          operator: who.email,
          reason: typeof req.body.reason === 'string' ? req.body.reason : '',
          user_id: who.id,
          organization_id: who.organization_id,
        }),
        state: 'requested' as const,
      },
    );
  } catch (error) {
    if (error instanceof LocalServiceUnavailableError) {
      return errorResponse(res, 409, 'errors.backup_service_unavailable', { code: 'local_backup_service_unavailable', reason: error.message });
    }
    throw error;
  }
};

/**
 * `PUT /backups/destination` (owner and admin): asks the recovery service to move the backup destination.
 *
 * The answer is that the request was published, not that the destination changed. It has not: the service validates the path and writes its own settings
 * document, and until it does, the screen shows the request as requested rather than applied.
 */
export const destination = async (req: Request, res: Response) => {
  try {
    return successResponse(res, { ...service.changeDestination(String(req.body.target), requestedBy(req)), state: 'requested' as const });
  } catch (error) {
    if (error instanceof LocalServiceUnavailableError) {
      return errorResponse(res, 409, 'errors.backup_service_unavailable', { code: 'local_backup_service_unavailable', reason: error.message });
    }
    throw error;
  }
};

/** `POST /backups/run` (owner and admin): asks the recovery service for a backup now, between its scheduled runs. */
export const runNow = async (req: Request, res: Response) => {
  try {
    return successResponse(res, { ...service.runNow(requestedBy(req)), state: 'requested' as const });
  } catch (error) {
    if (error instanceof LocalServiceUnavailableError) {
      return errorResponse(res, 409, 'errors.backup_service_unavailable', { code: 'local_backup_service_unavailable', reason: error.message });
    }
    throw error;
  }
};
