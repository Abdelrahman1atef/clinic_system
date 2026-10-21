import type { Request, Response } from 'express';
import { htmlResponse, redirectResponse, successResponse } from '../../utils/response';
import { clientIp } from '../../shared/request-meta';
import * as billingWebhookService from './billing-webhook.service';
import { renderSandboxPage } from './billing-webhook.page';

type Translate = (key: string, options?: Record<string, unknown>) => string;

const languageOf = (req: Request): 'en' | 'ar' => ((req as Request & { language?: string }).language?.startsWith('en') ? 'en' : 'ar');

/** `POST /webhooks/payments/:provider` — a signed gateway callback (contracts/gateway.md). */
export const receive = async (req: Request, res: Response) =>
  successResponse(res, { status: await billingWebhookService.handleCallback(String(req.params.provider), req.body as Buffer, req.headers, new Date(), clientIp(req)) });

/** `GET /webhooks/payments/sandbox/pay/:session?sig=` — the sandbox gateway's page. */
export const sandboxPage = async (req: Request, res: Response) => {
  const page = await billingWebhookService.sandboxPage(String(req.params.session), req.query.sig);
  const action = `${req.baseUrl}${req.path}?sig=${encodeURIComponent(String(req.query.sig))}`;
  return htmlResponse(res, renderSandboxPage(page, (req as Request & { t: Translate }).t, languageOf(req), action), page.expired ? 410 : 200);
};

/** `POST /webhooks/payments/sandbox/pay/:session?sig=` — the page's choice, then back to the clinic app. */
export const sandboxChoose = async (req: Request, res: Response) =>
  redirectResponse(res, await billingWebhookService.sandboxChoose(String(req.params.session), req.query.sig, (req.body as { card: string }).card));
