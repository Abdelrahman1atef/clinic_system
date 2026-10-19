import multer from 'multer';
import type { Request, Response, NextFunction } from 'express';
import { env } from '../../config/env';
import { AppError, badRequest } from '../../shared/errors';
import { MULTIPART_FIELD_LIMITS } from '../../shared/multipart';

/** Research R2 — memory storage; the buffer feeds the signature check (R3) and the storage port (R4). */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_FILE_SIZE, files: 1, fields: 20, fieldSize: 64 * 1024, ...MULTIPART_FIELD_LIMITS },
}).single('file');

/** Wraps multer so its errors become `AppError`s the global handler already knows how to render. */
export const uploadSingle = (req: Request, res: Response, next: NextFunction) => {
  upload(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(
          new AppError(413, 'errors.document_too_large', undefined, { max_mb: Math.round(env.MAX_FILE_SIZE / 1048576) })
        );
      }
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
        return next(badRequest('errors.document_single_file'));
      }
      return next(badRequest('errors.validation_error'));
    }
    return next(err);
  });
};
