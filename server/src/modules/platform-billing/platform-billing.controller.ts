import type { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as service from './platform-billing.service';
import { Readable } from 'stream';
import { fileResponse, successResponse } from '../../utils/response';
import * as revenueReport from './platform-billing.revenue';
import { setAuditContext } from '../platform-audit/platform-audit.service';
import { currentAdmin } from '../../middleware/platform-auth.middleware';
import type { Cycle } from '../../shared/subscription-math';

/** 032 (contracts/platform-api.md): the console's billing routes — each change names its clinic in the platform audit. */
const idOf = (req: Request) => req.params.id as string;

export const listSubscriptions = async (req: Request, res: Response) =>
  successResponse(res, await service.listSubscriptions(matchedData(req, { locations: ['query'] }) as service.SubscriptionQuery));

export const getSubscription = async (req: Request, res: Response) => {
  const detail = await service.subscriptionDetail(idOf(req));
  setAuditContext(res, { organization_id: detail.organization.id });
  return successResponse(res, detail);
};

export const listInvoices = async (req: Request, res: Response) =>
  successResponse(res, await service.listInvoices(matchedData(req, { locations: ['query'] }) as Parameters<typeof service.listInvoices>[0]));

export const getInvoice = async (req: Request, res: Response) => {
  const detail = await service.invoiceDetail(idOf(req));
  setAuditContext(res, { organization_id: detail.organization_id });
  return successResponse(res, detail);
};

export const setBankTransfer = async (req: Request, res: Response) => {
  const result = await service.setBankTransfer(idOf(req), { plan_id: req.body.plan_id, cycle: req.body.cycle as Cycle }, currentAdmin(req).id);
  setAuditContext(res, { organization_id: idOf(req), target_id: result.subscription_id, changes: { plan_id: req.body.plan_id, cycle: req.body.cycle, method: 'bank_transfer' } });
  return successResponse(res, result, 'messages.platform_billing_saved');
};

/** The finance actions answer `{ organization_id, result }` from the service; the clinic goes into the audit entry. */
const action =
  (run: (req: Request) => Promise<{ organization_id: string; result: unknown }>, changes?: (req: Request) => Record<string, unknown>) =>
  async (req: Request, res: Response) => {
    const { organization_id, result } = await run(req);
    setAuditContext(res, { organization_id, ...(changes ? { changes: changes(req) } : {}) });
    return successResponse(res, result, 'messages.platform_billing_saved');
  };

export const changePlan = action(
  (req) => service.changePlan(idOf(req), { plan_id: req.body.plan_id, cycle: req.body.cycle, effective: req.body.effective }, currentAdmin(req).id),
  (req) => ({ plan_id: req.body.plan_id, cycle: req.body.cycle, effective: req.body.effective })
);
export const retry = action((req) => service.retry(idOf(req)));
export const markPaid = action(
  (req) => service.markPaid(idOf(req), { reference: String(req.body.reference), received_at: req.body.received_at as Date | undefined }, currentAdmin(req).id),
  (req) => ({ reference: String(req.body.reference) })
);
export const voidInvoice = action((req) => service.voidInvoice(idOf(req), String(req.body.reason)));
export const resend = action((req) => service.resend(idOf(req)));
export const retryEInvoice = action((req) => service.retryEInvoice(idOf(req)));
export const refund = action(
  (req) => service.refund(idOf(req), { amount: String(req.body.amount), reason: String(req.body.reason) }, currentAdmin(req).id),
  (req) => ({ amount: String(req.body.amount) })
);

/** T140-01 for the console: `GET /tenants/:id/store` - what the clinic holds, what it could buy, and what a purchase would not fix. */
export const store = async (req: Request, res: Response) => successResponse(res, { modules: await service.store(idOf(req)) });

/** T141-01: `POST /tenants/:id/store/sales` - the assisted sale. The audit entry carries who sold it, to whom, and for how much. */
export const storeSale = action(
  (req) => service.storeSale(idOf(req), matchedData(req, { locations: ['body'] }) as unknown as Parameters<typeof service.storeSale>[1], currentAdmin(req)),
  (req) => ({ support_session_id: req.body.support_session_id, accepted_by: req.body.accepted_by, proof: req.body.proof, lines: req.body.lines })
);

/** T141-01: `POST /platform-invoice-lines/:id/refund` - one line's money back, and exactly that line's capability revoked. */
export const refundLine = action(
  (req) => service.refundLine(idOf(req), { reason: String(req.body.reason) }, currentAdmin(req)),
  (req) => ({ reason: String(req.body.reason) })
);

/** `GET /revenue` (revenue:read) — the months and the latest MRR by plan (research R11). */
export const revenue = async (req: Request, res: Response) =>
  successResponse(res, await revenueReport.report(matchedData(req, { locations: ['query'] }) as { from?: string; to?: string; plan?: string }));

/** `GET /revenue/export` — the same months as a CSV file. */
export const revenueExport = async (req: Request, res: Response) => {
  const buffer = await revenueReport.exportCsv(matchedData(req, { locations: ['query'] }) as { from?: string; to?: string; plan?: string }, req.t);
  return fileResponse(res, { stream: Readable.from(buffer), size: buffer.length, mimeType: 'text/csv; charset=utf-8', fileName: 'revenue.csv' });
};
