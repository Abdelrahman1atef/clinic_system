import multer from 'multer';
import type { Request, Response, NextFunction } from 'express';
import { AppError, badRequest } from '../../shared/errors';
import { MAX_IMPORT_FILE_SIZE } from './clinical-exchange.constants';
import { MULTIPART_FIELD_LIMITS } from '../../shared/multipart';

/** 021 US14 (clinical_exchange) T135 — JSON file upload for `POST /patients/:id/clinical-imports`
 * (memory storage, ≤5MB, mirrors document.upload.ts). */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMPORT_FILE_SIZE, files: 1, fields: 20, fieldSize: 64 * 1024, ...MULTIPART_FIELD_LIMITS },
}).single('file');

export const uploadImportFile = (req: Request, res: Response, next: NextFunction) => {
  upload(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(new AppError(413, 'errors.document_too_large', undefined, { max_mb: Math.round(MAX_IMPORT_FILE_SIZE / 1048576) }));
      }
      return next(badRequest('errors.validation_error'));
    }
    return next(err);
  });
};
