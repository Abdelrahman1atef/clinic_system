import { Request, Response } from 'express';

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
}

export type ApiEnvelope<T, E = unknown> = SuccessEnvelope<T> | ErrorEnvelope<E>;

type Translate = (key: string, options?: Record<string, unknown>) => string;

const translator = (res: Response): Translate | undefined => {
  const req = res.req as Request & { t?: Translate };
  return req?.t;
};

const translate = (res: Response, key: string | undefined, params?: Record<string, string | number>): string | undefined => {
  if (!key) return undefined;
  const t = translator(res);
  return t ? t(key, { defaultValue: key, ...(params ?? {}) }) : key;
};

export const successResponse = <T>(res: Response, data: T, messageKey?: string, params?: Record<string, string | number>) => {
  const body: SuccessEnvelope<T> = { status: 'success', message: translate(res, messageKey, params), data };
  return res.status(200).json(body);
};

export const createdResponse = <T>(res: Response, data: T, messageKey?: string, params?: Record<string, string | number>) => {
  const body: SuccessEnvelope<T> = { status: 'success', message: translate(res, messageKey, params), data };
  return res.status(201).json(body);
};

export const errorResponse = <E = unknown>(
  res: Response,
  status: number,
  messageKey: string,
  errorDetails?: E,
  params?: Record<string, string | number>
) => {
  const body: ErrorEnvelope<E> = {
    status: 'error',
    message: translate(res, messageKey, params) ?? messageKey,
    error: errorDetails,
  };
  return res.status(status).json(body);
};
