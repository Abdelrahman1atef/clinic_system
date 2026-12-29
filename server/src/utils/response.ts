import { Request, Response } from 'express';
import type { Readable } from 'stream';
import { PREVIEWABLE_MIME } from '../shared/file-signature';
import { logger } from '../config/logger';
import { currentContext } from '../shared/request-context';
import { countServerError } from '../shared/platform-errors';
import { logEvent } from '../shared/log/events';
import { routeOf } from '../shared/log/route';

/**
 * The single response envelope used by every endpoint and middleware.
 * Contract: specs/001-foundation-hardening/contracts/api-envelope.md
 */
export interface SuccessEnvelope<T> {
  status: 'success';
  message?: string;
  data: T;
}

export interface ErrorEnvelope<E = unknown> {
  status: 'error';
  message: string;
  error?: E;
  /** 026 (R13, FR-018): the same id carried in the `X-Request-Id` header — shown to the user on unexpected errors. */
  reference?: string;
}

export type ApiEnvelope<T, E = unknown> = SuccessEnvelope<T> | ErrorEnvelope<E>;

type Translate = (key: string, options?: Record<string, unknown>) => string;

const translator = (res: Response): Translate | undefined => {
  const req = res.req as Request & { t?: Translate };
  return req?.t;
};

/**
 * The request reference as the client shows it: `'7F3KQ92M'` -> `'7F3K-Q92M'`, and anything that is not eight characters
 * left alone. The client formats it in `utils/reference.ts` for its 5xx path; this keeps a 4xx message and a 5xx message
 * reading the same, so support hears one shape of id from either.
 */
const formatReference = (reference: string | undefined): string | undefined => {
  if (!reference) return undefined;
  return reference.length === 8 ? `${reference.slice(0, 4)}-${reference.slice(4)}` : reference;
};

const translate = (res: Response, key: string | undefined, params?: Record<string, string | number>): string | undefined => {
  if (!key) return undefined;
  const t = translator(res);
  if (!t) return key;
  // A key the catalogue does not have must never reach a screen as an internal code. `defaultValue: key` did exactly that:
  // `accounting.book_not_activated` was rendered to a dentist as the code itself. The code still goes to the log, so an
  // operator keeps it, and the caller reads a sentence instead. The catalogue is held complete by
  // tests/architecture/error-locale-coverage.test.ts, so this is the net under a key that slips in later.
  // `escapeValue: false` because the sentence leaves in a JSON body: i18next escapes for HTML unless told not to, and a person read `O&#39;Brien` (#1112).
  const message = t(key, { ...(params ?? {}), defaultValue: '', interpolation: { escapeValue: false } });
  if (message) return message;
  logger.warn('translation key missing from the catalogue', { key });
  // The reference goes into the sentence, not only into the envelope: the client renders `reference` for a 5xx alone, and
  // most of these refusals are 4xx (book_not_activated is a 409), so without it the person reading the screen has nothing
  // to quote while the log line has the key, the reference, the organisation and the user.
  const reference = formatReference(currentContext()?.requestId);
  return reference
    ? t('errors.unexpected_with_reference', { reference, defaultValue: `An unexpected error occurred. Reference: ${reference}` })
    : t('errors.unexpected', { defaultValue: 'An unexpected error occurred.' });
};

/**
 * 079 (#888, #857): the one place a JSON body leaves the API, with a replacer that cannot leak a `BigInt`.
 *
 * Prisma returns a `BigInt` column as a JavaScript `BigInt`, and `JSON.stringify` refuses one - so the route answers **500 with an empty body**, which a
 * client reads as a missing row and a support engineer reads as nothing at all. It bit twice: the procurement request detail and quote comparison
 * (#857), then an invoice detail whose row spread carried a money column (#888). Both were fixed at the route; this closes the class instead, because a
 * fix per route only holds until the next select adds a column.
 *
 * A money column is a decimal string by convention here, so that is what a `BigInt` becomes. Every envelope goes through this, and
 * `tests/architecture/envelope.test.ts` keeps every other `res.*` call inside this file - so there is no second way out.
 */
export const bigintSafe = (_key: string, value: unknown): unknown => (typeof value === 'bigint' ? value.toString() : value);

/**
 * The body leaves through `res.json`, not through `res.send` of a string I built: `audit.middleware.ts` wraps `res.json` to capture the envelope and diff it,
 * and a serialiser that bypassed that hook would record `changes: null` on every audited route - a 500 on one route traded for the silent loss of what
 * changed on all of them. The replacer is installed once, on the app (`app.set('json replacer', bigintSafe)`), so it reaches every `res.json` including a
 * route that bypasses the envelope.
 */
export const jsonBody = (res: Response, status: number, body: unknown) => res.status(status).json(body);

export const successResponse = <T>(res: Response, data: T, messageKey?: string, params?: Record<string, string | number>) => {
  const body: SuccessEnvelope<T> = { status: 'success', message: translate(res, messageKey, params), data };
  return jsonBody(res, 200, body);
};

/**
 * 033 (MVP v1.28 §26 G27): a public read that shared caches and browsers may keep briefly (`Cache-Control: public`) —
 * Express adds a weak ETag, so an unchanged answer revalidates as 304. Only for answers the same for every visitor.
 */
export const publicCachedResponse = <T>(res: Response, data: T, maxAgeSeconds: number, staleWhileRevalidateSeconds: number) => {
  res.set('Cache-Control', `public, max-age=${maxAgeSeconds}, stale-while-revalidate=${staleWhileRevalidateSeconds}`);
  return successResponse(res, data);
};

export const createdResponse = <T>(res: Response, data: T, messageKey?: string, params?: Record<string, string | number>) => {
  const body: SuccessEnvelope<T> = { status: 'success', message: translate(res, messageKey, params), data };
  return jsonBody(res, 201, body);
};

/** 202 Accepted — a write whose effect runs in the background (026 US5: `POST /patient-imports/:id/apply`). */
export const acceptedResponse = <T>(res: Response, data: T, messageKey?: string, params?: Record<string, string | number>) => {
  const body: SuccessEnvelope<T> = { status: 'success', message: translate(res, messageKey, params), data };
  return jsonBody(res, 202, body);
};

/** 204 No Content — spec contracts that answer with no envelope (e.g. `POST /report-events`). */
export const noContentResponse = (res: Response) => res.status(204).end();

/**
 * 023 research R13: the only plain-text reply — the WhatsApp webhook verification echoes `hub.challenge`, which the
 * provider reads as the raw body. `nosniff` keeps a browser from ever rendering the echoed text as HTML.
 */
export const textResponse = (res: Response, text: string, status = 200) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(status).type('text/plain').send(text);
};

/**
 * 032 (research R4): the sandbox payment gateway's own page — the only HTML the API serves. Its policy allows inline
 * styles and a form posting back to itself, nothing else (no scripts, no frames, no outside resources).
 */
export const htmlResponse = (res: Response, html: string, status = 200) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(status).type('text/html; charset=utf-8').send(html);
};

/** 303 See Other — the sandbox page sends the browser back to the clinic app after a choice (never to a caller's URL). */
export const redirectResponse = (res: Response, url: string) => res.redirect(303, url);

/** 029 (FR-011): `errors.<key>` → the `reason` an operator searches by. */
const DENIED_REASONS: Record<string, string> = {
  forbidden: 'permission',
  module_not_entitled: 'module_not_entitled',
  // #115: the same code, with the cause in the message - all three are an entitlement refusal in the audit log.
  module_not_in_plan: 'module_not_entitled',
  module_not_in_specialty: 'module_not_entitled',
  module_switched_off: 'module_not_entitled',
  feature_not_entitled: 'feature_not_entitled',
  organization_read_only: 'tenant_status',
  organization_cancelled: 'tenant_status',
  support_session_forbidden: 'support_session',
  support_session_read_only: 'support_session',
  platform_forbidden: 'platform_forbidden',
  step_up_required: 'step_up',
  cross_site_request: 'cross_site_request',
};

const logAccessDenied = (res: Response, messageKey: string): void => {
  const key = messageKey.replace(/^errors\./, '');
  const reason = DENIED_REASONS[key];
  if (!reason) return; // not every 403 is an access refusal (e.g. a business-rule AppError) — only the known keys count
  const req = res.req;
  logEvent('access.denied', { reason, key, method: req?.method ?? '', route: req ? routeOf(req) : '' });
};

/** 049 (MVP v1.47 §5 SR4): one line per `setup_required` refusal — the step and the route pattern, no ids or names. */
const logSetupRefusal = (res: Response, details: unknown): void => {
  if (!details || typeof details !== 'object' || (details as { code?: unknown }).code !== 'setup_required') return;
  const req = res.req;
  logEvent('setup.action_refused', { item: String((details as { item?: unknown }).item ?? ''), route: req ? routeOf(req) : '' });
};

export const errorResponse = <E = unknown>(
  res: Response,
  status: number,
  messageKey: string,
  errorDetails?: E,
  params?: Record<string, string | number>
) => {
  // 027: every server error answer is counted for the console's "errors in the last hour" tile.
  // #371: and the counter is fenced, because this line runs while an answer is being written: a counter that throws here rewrites the status the handler was
  // given, which on a clinic's machine turned every 4xx into a 500 with a reference. Whatever the counter does, this function answers what it was asked to.
  if (status >= 500) {
    try {
      countServerError();
    } catch (err) {
      logger.warn('Could not count a server error', { error: (err as Error).message });
    }
  }
  // 029 (FR-011): one place covers every 403 refusal as a named security event, whatever middleware or service
  // produced it — never a second event per refusal (role/entitlement/tenant-status/support/platform/step-up).
  if (status === 403) logAccessDenied(res, messageKey);
  if (status === 409) logSetupRefusal(res, errorDetails);
  const body: ErrorEnvelope<E> = {
    status: 'error',
    message: translate(res, messageKey, params) ?? messageKey,
    error: errorDetails,
    reference: currentContext()?.requestId,
  };
  return jsonBody(res, status, body);
};

/**
 * Serves a stored file (research R10). The only place outside a JSON envelope allowed to touch
 * `res` — `tests/architecture/envelope.test.ts` keeps every other `res.*` call confined here.
 */
export const fileResponse = (
  res: Response,
  opts: {
    stream: Readable;
    size: number;
    mimeType: string;
    fileName: string;
    inline?: boolean;
    /** Documents are never cached (`private, no-store`); 021 images may be reused for a few minutes (research R33). */
    cacheControl?: string;
  }
) => {
  const { stream, size, mimeType, fileName, inline, cacheControl = 'private, no-store' } = opts;
  const asciiFallback = fileName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
  const disposition = inline && PREVIEWABLE_MIME.includes(mimeType) ? 'inline' : 'attachment';

  res.setHeader('Content-Type', mimeType);
  res.setHeader('Content-Length', size);
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('Content-Security-Policy', 'sandbox');

  stream.on('error', (err) => {
    logger.error('file stream error', { error: (err as Error).message });
    res.destroy(err);
  });
  // A client that aborts a download must not leave the source open: `pipe` does not destroy it, and a source that owns a temporary file (the patient record,
  // the tenant export) removes that file only when it closes (CLN-11 review).
  res.on('close', () => {
    if (!stream.destroyed) stream.destroy();
  });
  stream.pipe(res);
};
