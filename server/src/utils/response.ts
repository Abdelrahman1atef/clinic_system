import { Response, Request } from 'express';

export const successResponse = (res: Response, data: any, messageKey?: string) => {
  const req = res.req as any;
  const message = messageKey && req.t ? req.t(messageKey) : undefined;
  
  return res.status(200).json({
    status: 'success',
    message,
    data
  });
};

export const createdResponse = (res: Response, data: any, messageKey?: string) => {
  const req = res.req as any;
  const message = messageKey && req.t ? req.t(messageKey) : undefined;
  
  return res.status(201).json({
    status: 'success',
    message,
    data
  });
};

export const errorResponse = (res: Response, status: number, messageKey: string, errorDetails?: any) => {
  const req = res.req as any;
  const message = req.t ? req.t(messageKey, { defaultValue: messageKey }) : messageKey;
  
  return res.status(status).json({
    status: 'error',
    message,
    error: errorDetails
  });
};
