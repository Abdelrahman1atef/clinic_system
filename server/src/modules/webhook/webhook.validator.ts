import { createHmac, timingSafeEqual } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../../config/env';
import { badRequest, notFound, unauthorized } from '../../shared/errors';
import * as channelService from '../channel/channel.service';
import { recordWebhookError } from '../../shared/platform-errors';
import { SIGNATURE_HEADER, SIGNATURE_PREFIX } from './webhook.constants';

/**
 * 023 US8 (MVP v1.18 §13 rule 22, research R13): what a status report must be before anything reads it — signed with
 * the app secret (HMAC-SHA256 of the exact bytes received, which is why the router gets the raw body: it is mounted
 * before `express.json()`), then a JSON object. An unsigned or wrongly signed report is refused (401) and changes
 * nothing; a signed body that is not a JSON object is refused (400).
 */

/** The signature Meta sends for these bytes: `sha256=<lowercase hex>`. */
export const signatureOf = (raw: Buffer, secret: string): string => `${SIGNATURE_PREFIX}${createHmac('sha256', secret).update(raw).digest('hex')}`;

/**
 * Whether `header` is the signature of `raw` — compared in constant time (`timingSafeEqual`, lengths checked first: it
 * throws on buffers of different lengths). No secret configured → nothing matches.
 */
export const signatureMatches = (raw: Buffer, header: string | undefined, secret: string | undefined): boolean => {
  if (!secret || typeof header !== 'string') return false;
  const expected = Buffer.from(signatureOf(raw, secret), 'utf8');
  const given = Buffer.from(header.trim().toLowerCase(), 'utf8');
  return given.length === expected.length && timingSafeEqual(given, expected);
};

/** The bytes `express.raw()` read (none when the request was not `application/json`). */
const rawBodyOf = (req: Request): Buffer => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));

/**
 * 401 `webhook.invalid_signature` unless `X-Hub-Signature-256` signs the raw body with a platform app secret
 * (`META_APP_SECRET` — Embedded Signup numbers — or the legacy `WHATSAPP_APP_SECRET`).
 */
export const verifySignature = (req: Request, _res: Response, next: NextFunction) => {
  const raw = rawBodyOf(req);
  const header = req.get(SIGNATURE_HEADER);
  if (!signatureMatches(raw, header, env.META_APP_SECRET) && !signatureMatches(raw, header, env.WHATSAPP_APP_SECRET)) return next(unauthorized('webhook.invalid_signature'));
  return next();
};

/**
 * A manually connected number posts to `/whatsapp/:endpointToken`: the token selects the setting, and the signature is
 * checked against THAT setting's app secret over the raw bytes. An unknown token looks like an unknown route (404).
 */
export const verifyTenantSignature = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const setting = await channelService.settingByEndpointToken(String(req.params.endpointToken ?? ''));
    const credentials = setting ? (channelService.credentialsOf(setting) as { app_secret?: string } | null) : null;
    // Audit 2026-10-19 (A11a-4, §14 rule 20): a disabled channel keeps its credentials, so its posts are still checked and
    // handled — a patient's STOP reply (and a late delivery report) must not be lost because the clinic stopped sending.
    if (!setting) return next(notFound('errors.route_not_found'));
    if (!signatureMatches(rawBodyOf(req), req.get(SIGNATURE_HEADER), credentials?.app_secret)) {
      // 044 (audit MSG-01): noted for the console's health view — a wrong app secret no longer fails silently.
      recordWebhookError(setting.whatsapp_phone_number_id, new Date(), 'invalid_signature', setting.organization_id);
      return next(unauthorized('webhook.invalid_signature'));
    }
    res.locals.webhookOrganizationId = setting.organization_id;
    return next();
  } catch (err) {
    return next(err);
  }
};

/** The payload guard, after the signature: the raw body parsed as a JSON object (400 `webhook.invalid_payload` otherwise). */
export const parseReport = (req: Request, _res: Response, next: NextFunction) => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBodyOf(req).toString('utf8'));
  } catch {
    return next(badRequest('webhook.invalid_payload'));
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return next(badRequest('webhook.invalid_payload'));
  req.body = parsed;
  return next();
};

export const validateReport = [verifySignature, parseReport];
export const validateTenantReport = [verifyTenantSignature, parseReport];
