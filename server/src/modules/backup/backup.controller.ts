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
