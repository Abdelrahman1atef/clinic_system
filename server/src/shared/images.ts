import { randomUUID } from 'crypto';
import multer from 'multer';
import type { NextFunction, Request, Response } from 'express';
import type { Readable } from 'stream';
import { logger } from '../config/logger';
import { AppError, badRequest } from './errors';
import { detectFileType } from './file-signature';
import { storage } from './storage';
import { MULTIPART_FIELD_LIMITS } from './multipart';

/**
 * 021 research R33 (MVP v1.16 §5 `logo`, §6 rule 13, §7 photo, §21 edge case 8): pictures of people and of the
 * organisation — the logo, a staff photo, a patient photo — are JPEG or PNG of at most 2 MB, recognised from their own
 * bytes (§16 rule 13), kept through the storage port under `images/{organisation}/{kind}/…`. Images are not medical
 * records: replacing one removes the previous file once the new key is saved.
 */
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;

/** Who the image belongs to: the organisation's logo, a user's photo (`avatar`) or a patient's photo. */
export type ImageKind = 'logo' | 'avatar' | 'photo';

const IMAGE_MIME = { '.jpg': 'image/jpeg', '.png': 'image/png' } as const;
type ImageExt = keyof typeof IMAGE_MIME;

const KEY_PREFIX = 'images/';

/** A fresh key per upload, so the old file stays until the new key is committed. */
export const imageKey = (p: { organizationId: string; kind: ImageKind; ownerId: string; ext: string }) =>
  `${KEY_PREFIX}${p.organizationId}/${p.kind}/${p.ownerId}-${randomUUID()}${p.ext}`;

/** Before v1.16 the `logo` / `avatar` columns held free text (a URL): only keys this helper wrote are images. */
export const isImageKey = (value: string | null | undefined): value is string =>
  typeof value === 'string' && value.startsWith(KEY_PREFIX) && !value.includes('..') && value.slice(value.lastIndexOf('.')) in IMAGE_MIME;

/**
 * 021 US18: where an owner's image is read (relative to the API base), or `null` without one. The `v` parameter comes
 * from the key — each upload writes a new key — so a replaced photo has a new address and no viewer keeps the old one.
 */
export const imageUrl = (path: string, key: string | null | undefined): string | null => {
  if (!isImageKey(key)) return null;
  const name = key.slice(key.lastIndexOf('/') + 1, key.lastIndexOf('.'));
  return `${path}?v=${name.slice(-12)}`;
};

const refusal = (key: 'image.invalid_type' | 'image.too_large') => new AppError(422, key, [{ field: 'file', key }]);

/** The image's own format, or a 422 refusal (`image.invalid_type` / `image.too_large`). */
export const checkImage = (buffer: Buffer): { ext: ImageExt; mime: string } => {
  if (buffer.length > IMAGE_MAX_BYTES) throw refusal('image.too_large');
  const detected = detectFileType(buffer);
  if (!detected || !(detected.ext in IMAGE_MIME)) throw refusal('image.invalid_type');
  return { ext: detected.ext as ImageExt, mime: detected.mime };
};

/** Checks and writes the image; returns its storage key (the caller saves it on the owner record). */
export const storeImage = async (p: { organizationId: string; kind: ImageKind; ownerId: string; file: { buffer: Buffer } }): Promise<string> => {
  const { ext, mime } = checkImage(p.file.buffer);
  const key = imageKey({ organizationId: p.organizationId, kind: p.kind, ownerId: p.ownerId, ext });
  await storage().put(key, p.file.buffer, mime);
  return key;
};

/** Opens a stored image for streaming (`fileResponse`); `null` when the key is not an image or the file is gone. */
export const readImage = async (key: string | null | undefined, organizationId?: string): Promise<{ stream: Readable; size: number; mimeType: string; fileName: string } | null> => {
  if (!isImageKey(key)) return null;
  const opened = await storage().open(key, organizationId ? { organizationId } : undefined);
  if (!opened) return null;
  const ext = key.slice(key.lastIndexOf('.')) as ImageExt;
  return { ...opened, mimeType: IMAGE_MIME[ext], fileName: key.slice(key.lastIndexOf('/') + 1) };
};

/** Best effort: a file that cannot be removed is logged, never an error for the caller (the new key is already saved). */
export const removeImage = async (key: string | null | undefined): Promise<void> => {
  if (!isImageKey(key)) return;
  try {
    await storage().remove(key);
  } catch (error) {
    logger.error('image file could not be removed', { key, error: (error as Error).message });
  }
};

/** How long a browser may reuse an image it fetched (research R33); private — it needs the session. */
export const IMAGE_CACHE_CONTROL = 'private, max-age=300';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMAGE_MAX_BYTES, files: 1, fields: 5, fieldSize: 1024, ...MULTIPART_FIELD_LIMITS },
}).single('file');

/** The multipart `file` of an image upload (memory storage, one file, 2 MB) — multer errors become `AppError`s. */
export const uploadImage = (req: Request, res: Response, next: NextFunction) => {
  upload(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return next(refusal('image.too_large'));
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return next(badRequest('errors.document_single_file'));
      return next(badRequest('errors.validation_error'));
    }
    return next(err);
  });
};
