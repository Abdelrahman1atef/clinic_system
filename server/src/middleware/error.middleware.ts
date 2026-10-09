import { Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { errorResponse } from '../utils/response';
import { isAppError, isFieldFailureList } from '../shared/errors';
import { isDevelopment } from '../config/env';
import { logger } from '../config/logger';
import { reportError } from '../shared/error-tracking';
import { currentContext } from '../shared/request-context';
import { stripQuery } from '../shared/redact';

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
      default:
        break;
    }
  }

  const httpish = err as HttpishError;
  if (httpish?.type === 'entity.parse.failed') {
    return errorResponse(res, 400, 'errors.invalid_json');
  }
  if (httpish?.type === 'entity.too.large') {
    // 026 (R12, FR-012): a JSON/form body over MAX_JSON_BODY (or a route's own stricter limit).
    return errorResponse(res, 413, 'errors.payload_too_large');
  }

  // 026 (R14, FR-019): request metadata that helps diagnose the failure travels through the logger's redaction
  // format (config/logger.ts) — nothing sensitive in the body, query or headers ever reaches the transport.
  logger.error('Unhandled request error', {
    error: httpish?.message ?? String(err),
    stack: httpish?.stack,
    method: req.method,
    path: req.originalUrl,
    body: req.body,
    query: req.query,
    headers: { cookie: req.get('cookie'), authorization: req.get('authorization') },
  });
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
