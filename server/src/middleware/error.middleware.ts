import { Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { errorResponse } from '../utils/response';
import { isAppError, isFieldFailureList } from '../shared/errors';
import { isDevelopment } from '../config/env';
import { reportError } from '../shared/error-tracking';
import { currentContext } from '../shared/request-context';
import { stripQuery } from '../shared/redact';
import { logEvent } from '../shared/log/events';
import { errorFields } from '../shared/log/error-fields';
import { routeOf } from '../shared/log/route';

interface HttpishError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

/** 404 envelope for any URL that no router claimed. */
export const notFoundHandler = (_req: Request, res: Response) => {
  return errorResponse(res, 404, 'errors.route_not_found');
};

/**
 * Global error handler — the only place unexpected errors become responses.
 * Maps AppError, Prisma known errors and body-parser failures onto the
 * standard envelope; everything else is a 500 that never leaks internals
 * outside development (FR-009).
 */
type Translate = (key: string, options?: Record<string, unknown>) => string;

export const errorHandler = (err: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (isAppError(err)) {
    if (isFieldFailureList(err.details)) {
      // Same shape the validate middleware produces: [{ field, message }] with localised messages.
      const t = (req as Request & { t?: Translate }).t;
      const fields = err.details.map((d) => ({
        field: d.field,
        message: t ? t(d.key, { field: t(`fields.${d.field}`, { defaultValue: d.field }), ...(d.params ?? {}), defaultValue: d.key }) : d.key,
      }));
      return errorResponse(res, err.status, err.messageKey, fields, err.params);
    }
    return errorResponse(res, err.status, err.messageKey, err.details, err.params);
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002':
        return errorResponse(res, 409, 'errors.conflict');
      case 'P2025':
        return errorResponse(res, 404, 'errors.not_found');
      case 'P2003':
        return errorResponse(res, 400, 'errors.invalid_reference');
      // #20: two concurrent transactions that deadlock, or one that outlives its budget. Both used to fall through to a
      // bare 500 with no key, so a client could not tell a transient conflict from a real failure.
      // A write conflict is retryable and the retry is the caller's: 409, and deliberately not a 5xx, because contention
      // is not the API being broken and must not feed the 5xx ratio the error-rate alert watches.
      case 'P2034':
        return errorResponse(res, 409, 'errors.write_conflict');
      // A transaction that ran past its budget is a server-side resource condition: nothing was saved, and it belongs in
      // the 5xx ratio. Its own key, because the caller's move is to wait rather than to re-read and retry at once.
      case 'P2028':
        return errorResponse(res, 503, 'errors.transaction_timeout');
      default:
        break;
    }
  }

  // Audit 2026-10-19 (AUD-21): a malformed `%`-escape in a path parameter (`/patients/%E0%A4%A`) makes the router throw a
  // URIError before any route runs — the caller's mistake, so 400 rather than a 500 and an error-tracking event anyone
  // could raise at will.
  if (err instanceof URIError) {
    return errorResponse(res, 400, 'errors.malformed_url');
  }

  const httpish = err as HttpishError;
  if (httpish?.type === 'entity.parse.failed') {
    return errorResponse(res, 400, 'errors.invalid_json');
  }
  if (httpish?.type === 'entity.too.large') {
    // 026 (R12, FR-012): a JSON/form body over MAX_JSON_BODY (or a route's own stricter limit).
    return errorResponse(res, 413, 'errors.payload_too_large');
  }

  // 029 (R10, FR-013, FR-017): method, route pattern and status only — never the request body, query values or
  // headers; the error itself is reduced to its class, a scrubbed first message line and stack frames.
  logEvent('http.error', { method: req.method, route: routeOf(req), status: 500, ...errorFields(err) });
  // 026 (D7, FR-020): a truly unexpected 500 is also forwarded to error tracking when one is configured, tagged
  // with the same reference the response and the log line carry.
  const ctx = currentContext();
  const authReq = req as Request & { user?: { id?: string; organization_id?: string } };
  void reportError(err instanceof Error ? err : new Error(String(err)), {
    reference: ctx?.requestId,
    route: stripQuery(req.originalUrl),
    organizationId: authReq.user?.organization_id,
    userId: authReq.user?.id,
  });
  return errorResponse(res, 500, 'errors.internal_server_error', isDevelopment ? httpish?.stack : undefined);
};
