import { randomUUID } from 'crypto';
import multer from 'multer';
import sharp from 'sharp';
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

/**
 * What a phone may send us. A photograph taken on a phone is three to eight megabytes and the ceiling for a stored image
 * is two, so the bytes are brought down before anything measures or charges them: decoded once, resized to a bounded
 * longest edge, re-encoded. `IMAGE_MAX_BYTES` now describes what is stored and what the plan is charged for, not what a
 * clinic is allowed to choose in the camera app.
 */
export const IMAGE_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;

/** The longest edge an image keeps. A patient's face or a logo is legible well below a phone's native resolution. */
export const IMAGE_MAX_EDGE = 1600;

/** High enough that a resized photograph is not visibly worse than the original at the size it is printed or shown. */
const IMAGE_JPEG_QUALITY = 82;

/** The floor the edge is taken down to when a format cannot otherwise be brought under the ceiling (a large transparent PNG). */
export const IMAGE_MIN_EDGE = 480;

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

/** What the bytes are, decided from the bytes and never from the name or the declared type (`image.invalid_type` otherwise). */
const checkType = (buffer: Buffer): { ext: ImageExt; mime: string } => {
  const detected = detectFileType(buffer);
  if (!detected || !(detected.ext in IMAGE_MIME)) throw refusal('image.invalid_type');
  return { ext: detected.ext as ImageExt, mime: detected.mime };
};

/** The image's own format and its stored size, or a 422 refusal (`image.invalid_type` / `image.too_large`). */
export const checkImage = (buffer: Buffer): { ext: ImageExt; mime: string } => {
  if (buffer.length > IMAGE_MAX_BYTES) throw refusal('image.too_large');
  return checkType(buffer);
};

/** The decoded header, or the same 422 a file that will not decode gets: a truncated or corrupt file is not an image we can store. */
const readHeader = async (buffer: Buffer): Promise<{ width: number; height: number; hasAlpha: boolean }> => {
  try {
    const meta = await sharp(buffer).metadata();
    if (!meta.width || !meta.height) throw new Error('no dimensions');
    return { width: meta.width, height: meta.height, hasAlpha: meta.hasAlpha === true };
  } catch {
    throw refusal('image.invalid_type');
  }
};

/** Whether any pixel is actually see-through, which is the question the format rule asks; a PNG can carry an alpha channel and be fully opaque. */
const carriesTransparency = async (buffer: Buffer, hasAlpha: boolean): Promise<boolean> => {
  if (!hasAlpha) return false;
  try {
    const stats = await sharp(buffer).stats();
    return stats.channels.length > 3 && stats.channels[3].min < 255;
  } catch {
    throw refusal('image.invalid_type');
  }
};

/**
 * The bytes as they will be stored: recognised first, then brought under the stored ceiling if they are not already.
 *
 * Order matters and is the point of this function. The signature check runs on the bytes exactly as they arrived, so a file
 * that is not a JPEG or a PNG is refused before anything decodes it. Only then is the picture decoded, and it is decoded
 * only to be resized: an image already within both limits is returned untouched, so an existing logo keeps its exact bytes
 * and no upload that works today starts looking different.
 *
 * Format on re-encode: a JPEG stays a JPEG. A PNG keeps its format only when it carries transparency, because that is the
 * one thing a PNG does that a JPEG cannot; a PNG without it is a photograph in the wrong container, and writing it back as
 * a PNG would leave it as large as it started, which is the problem being solved. The key's extension follows the result,
 * so the stored file's name never lies about its format.
 *
 * "Carries transparency" means a pixel that is actually see-through, not a file that has an alpha channel: the two are not
 * the same question, and this library answers the second one with `hasAlpha`. Reading the channel's own range is what keeps
 * the behaviour the resize had before the library changed (#518) - a PNG written by a tool that always includes alpha, and
 * fully opaque, is still stored as a JPEG rather than kept as a several-megabyte PNG.
 */
export const prepareImage = async (buffer: Buffer): Promise<{ buffer: Buffer; ext: ImageExt; mime: string }> => {
  const detected = checkType(buffer);
  const header = await readHeader(buffer);
  const longest = Math.max(header.width, header.height);
  if (buffer.length <= IMAGE_MAX_BYTES && longest <= IMAGE_MAX_EDGE) {
    return { buffer, ext: detected.ext, mime: detected.mime };
  }
  const keepPng = detected.ext === '.png' && (await carriesTransparency(buffer, header.hasAlpha));
  // The longest edge is the bound, and `fit: 'inside'` scales the other one with it, so a portrait and a landscape photo
  // come out at the same bound rather than the same width.
  const encode = async (edge: number) => {
    // The camera's EXIF orientation is applied to the pixels before anything measures them. A phone held upright writes
    // its picture sideways and records the turn in the tag; a re-encode drops the tag, so a photograph that is only
    // turned by EXIF comes back lying on its side (#518: 4000x3000 at Orientation=6 stored as 1600x1200 instead of
    // 1200x1600). Turning the pixels first makes the stored file upright on its own, which is also why the tag is no
    // longer needed - and the edge bound is the same either way, because a turn only swaps the two dimensions.
    const resized = sharp(buffer)
      .autoOrient()
      .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true });
    try {
      return await (keepPng ? resized.png() : resized.jpeg({ quality: IMAGE_JPEG_QUALITY })).toBuffer();
    } catch {
      throw refusal('image.invalid_type');
    }
  };
  let edge = Math.min(longest, IMAGE_MAX_EDGE);
  let out = await encode(edge);
  // A PNG keeps its size in a way a JPEG does not: a transparent picture re-encoded at 1600 px can still be several
  // megabytes. Rather than refuse it, take the edge down until it fits - a logo at 900 px is still a logo - and only
  // refuse at the floor, where the picture would no longer be worth storing.
  while (out.length > IMAGE_MAX_BYTES && edge > IMAGE_MIN_EDGE) {
    edge = Math.max(IMAGE_MIN_EDGE, Math.floor(edge * 0.75));
    out = await encode(edge);
  }
  if (out.length > IMAGE_MAX_BYTES) throw refusal('image.too_large');
  return keepPng
    ? { buffer: out, ext: '.png', mime: 'image/png' }
    : { buffer: out, ext: '.jpg', mime: 'image/jpeg' };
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
  limits: { fileSize: IMAGE_UPLOAD_MAX_BYTES, files: 1, fields: 5, fieldSize: 1024, ...MULTIPART_FIELD_LIMITS },
}).single('file');

/** The multipart `file` of an image upload (memory storage, one file, 2 MB) — multer errors become `AppError`s. */
export const uploadImage = (req: Request, res: Response, next: NextFunction) => {
  upload(req, res, (err: unknown) => {
    if (!err) {
      // The bytes every caller downstream sees are the bytes that will be stored, so the plan's `storage_bytes` charge and
      // the record's `*_bytes` column both describe the file that exists rather than the one the camera produced.
      const file = req.file;
      if (!file) return next();
      prepareImage(file.buffer).then((prepared) => {
        file.buffer = prepared.buffer;
        file.size = prepared.buffer.length;
        file.mimetype = prepared.mime;
        next();
      }, next);
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return next(refusal('image.too_large'));
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return next(badRequest('errors.document_single_file'));
      return next(badRequest('errors.validation_error'));
    }
    return next(err);
  });
};
