import { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import { createdResponse, successResponse } from '../../utils/response';
import * as permissionService from '../permission/permission.service';
import * as service from './visit-document.service';
import type { TemplateKind } from './visit-document.constants';

/** v1.63.14 (MVP §29.3): thin handlers - every rule lives in `visit-document.service.ts`. */

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id, sid } = currentUser(req);
  return { id, organization_id, branch_id, sid };
};

const metaOf = (req: Request): service.RequestMeta => ({ ip_address: clientIp(req), user_agent: userAgent(req) });

/** §20 (a): the Doctor's Visit Documents Write reaches the visits they provide. */
const writeScopeOf = (req: Request): service.Scope => (resolvedPermission(req)?.scope === 'own' ? 'own' : 'all');

/** The visit list follows the visit's own read (017 research R3, as the prescription controller). */
const visitAccessOf = async (req: Request): Promise<service.VisitAccess> => {
  const held = (await permissionService.effectivePermissions(currentUser(req).id)) ?? [];
  const grant = (action: string) => held.find((p) => p.resource === 'encounters' && p.action === action)?.scope;
  const own = grant('read') === 'own' || grant('read') === undefined;
  return { scope: own ? 'own' : 'all', widen: own && grant('record_findings') === 'all' };
};

export const listForEncounter = async (req: Request, res: Response) =>
  successResponse(res, await service.listForEncounter(req.params.encounterId as string, actorOf(req), await visitAccessOf(req)));

export const issue = async (req: Request, res: Response) =>
  createdResponse(res, await service.issue(req.params.encounterId as string, req.body, actorOf(req), writeScopeOf(req)), 'messages.visit_document_issued');

export const listForPatient = async (req: Request, res: Response) => successResponse(res, await service.listForPatient(req.params.patientId as string, actorOf(req)));

/** The reach of a single document: Read (its scope), else Print only (the Receptionist: today's issued ones). */
export const getOne = async (req: Request, res: Response) => {
  const held = (await permissionService.effectivePermissions(currentUser(req).id)) ?? [];
  const read = held.find((p) => p.resource === 'visit_documents' && p.action === 'read');
  const print = held.find((p) => p.resource === 'visit_documents' && p.action === 'print');
  const grant = read ?? print;
  successResponse(res, await service.getOne(req.params.id as string, actorOf(req), grant?.scope === 'all' ? 'all' : 'own', !!read));
};

export const cancel = async (req: Request, res: Response) =>
  successResponse(res, await service.cancel(req.params.id as string, req.body, actorOf(req), writeScopeOf(req), metaOf(req)), 'messages.visit_document_cancelled');

export const correct = async (req: Request, res: Response) =>
  successResponse(res, await service.correct(req.params.id as string, req.body, actorOf(req), writeScopeOf(req), metaOf(req)), 'messages.visit_document_cancelled');

export const reviewNotice = async (req: Request, res: Response) =>
  successResponse(res, await service.reviewNotice(req.params.encounterId as string, actorOf(req), await visitAccessOf(req)));

export const detailedReport = async (req: Request, res: Response) =>
  successResponse(res, await service.detailedReport(req.params.encounterId as string, actorOf(req), await visitAccessOf(req), currentUser(req)));

export const listTemplates = async (req: Request, res: Response) => successResponse(res, await service.listTemplates(actorOf(req)));

export const updateTemplate = async (req: Request, res: Response) =>
  successResponse(res, await service.updateTemplate(req.params.kind as TemplateKind, req.body, actorOf(req), metaOf(req)), 'messages.visit_document_wording_saved');

export const confirmTemplate = async (req: Request, res: Response) =>
  successResponse(res, await service.confirmTemplate(req.params.kind as TemplateKind, actorOf(req), metaOf(req)), 'messages.visit_document_wording_confirmed');

export const listMedicalRestTemplates = async (req: Request, res: Response) =>
  successResponse(res, await service.listMedicalRestTemplates(actorOf(req)));

export const selectMedicalRestTemplate = async (req: Request, res: Response) =>
  successResponse(res, await service.selectMedicalRestTemplate(req.body.template_id, actorOf(req), metaOf(req)), 'messages.visit_document_wording_saved');
