import type { Request, Response } from 'express';
import { createdResponse, fileResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import * as service from './clinic-einvoice.service';

const actorOf = (req: Request): service.Actor => {
  const user = currentUser(req);
  return { id: user.id, organization_id: user.organization_id, branch_id: user.branch_id ?? null };
};
const metaOf = (req: Request): service.Meta => ({ ip_address: clientIp(req), user_agent: userAgent(req) });

export const status = async (req: Request, res: Response) => successResponse(res, await service.getStatus(actorOf(req)));

export const updateSettings = async (req: Request, res: Response) => successResponse(res, await service.updateSettings(actorOf(req), req.body, metaOf(req)), 'einvoicing.messages.settings_saved');

export const start = async (req: Request, res: Response) => createdResponse(res, await service.start(actorOf(req), metaOf(req)), 'einvoicing.messages.unit_created');

export const complianceCsid = async (req: Request, res: Response) => successResponse(res, await service.complianceCsid(actorOf(req), String(req.body.otp), metaOf(req)), 'einvoicing.messages.compliance_csid');

export const complianceChecks = async (req: Request, res: Response) => successResponse(res, await service.complianceChecks(actorOf(req), metaOf(req)));

export const productionCsid = async (req: Request, res: Response) => successResponse(res, await service.productionCsid(actorOf(req), metaOf(req)), 'einvoicing.messages.production_csid');

export const renew = async (req: Request, res: Response) => successResponse(res, await service.renew(actorOf(req), String(req.body.otp), metaOf(req)), 'einvoicing.messages.renewed');

export const revoke = async (req: Request, res: Response) => successResponse(res, await service.revoke(actorOf(req), String(req.body.reason), metaOf(req)), 'einvoicing.messages.revoked');

export const setSwitch = async (req: Request, res: Response) => successResponse(res, await service.setSwitch(actorOf(req), Boolean(req.body.enabled), metaOf(req)), 'einvoicing.messages.switch_saved');

export const setEmergency = async (req: Request, res: Response) => successResponse(res, await service.setEmergency(actorOf(req), Boolean(req.body.on), String(req.body.reason), metaOf(req)), 'einvoicing.messages.emergency_saved');

export const listDocuments = async (req: Request, res: Response) => {
  const q = req.query as Record<string, string | undefined>;
  const result = await service.listDocuments(actorOf(req), {
    status: q.status as never,
    kind: q.kind as never,
    invoice_id: q.invoice_id,
    from: q.from ? new Date(q.from) : undefined,
    to: q.to ? new Date(q.to) : undefined,
    skip: Number(q.skip ?? 0),
    take: Number(q.take ?? 25),
  });
  return successResponse(res, result);
};

export const getDocument = async (req: Request, res: Response) => successResponse(res, await service.getDocument(actorOf(req), String(req.params.id)));

export const downloadXml = async (req: Request, res: Response) => fileResponse(res, { ...(await service.downloadXml(actorOf(req), String(req.params.id), metaOf(req))) });

export const retry = async (req: Request, res: Response) => successResponse(res, await service.retryNow(actorOf(req), String(req.params.id), metaOf(req)));
