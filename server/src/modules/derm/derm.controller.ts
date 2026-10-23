import { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { clientIp, userAgent } from '../../shared/request-meta';
import { createdResponse, successResponse } from '../../utils/response';
import * as service from './derm.service';

/** 038 (MVP v1.34 §27.4): thin handlers — every rule lives in `derm.service.ts`. */

const actorOf = (req: Request): service.Actor => {
  const { id, organization_id, branch_id, sid } = currentUser(req);
  return { id, organization_id, branch_id, sid };
};

const metaOf = (req: Request): service.RequestMeta => ({ ip_address: clientIp(req), user_agent: userAgent(req) });

const bodyOf = (req: Request) => (req.body ?? {}) as Record<string, unknown>;

export const skin = async (req: Request, res: Response) => successResponse(res, await service.skinOf(req.params.patientId as string, actorOf(req)));

export const createLesion = async (req: Request, res: Response) =>
  createdResponse(res, await service.createLesion(req.params.patientId as string, bodyOf(req), actorOf(req)), 'messages.derm_lesion_saved');

export const getLesion = async (req: Request, res: Response) => successResponse(res, await service.getLesion(req.params.id as string, actorOf(req)));

export const updateLesion = async (req: Request, res: Response) =>
  successResponse(res, await service.updateLesion(req.params.id as string, bodyOf(req), actorOf(req)), 'messages.derm_lesion_saved');

export const deleteLesion = async (req: Request, res: Response) => {
  await service.deleteLesion(req.params.id as string, actorOf(req));
  return successResponse(res, null, 'messages.derm_lesion_deleted');
};

export const addObservation = async (req: Request, res: Response) =>
  createdResponse(res, await service.addObservation(req.params.id as string, bodyOf(req), actorOf(req), metaOf(req)), 'messages.derm_observation_saved');

export const addPhoto = async (req: Request, res: Response) =>
  createdResponse(res, await service.addPhoto(req.params.id as string, bodyOf(req), req.file, currentUser(req), metaOf(req)), 'messages.derm_photo_saved');

export const removePhoto = async (req: Request, res: Response) => {
  await service.removePhoto(req.params.id as string, req.params.photoId as string, actorOf(req), metaOf(req));
  return successResponse(res, null, 'messages.derm_photo_removed');
};

export const addBiopsy = async (req: Request, res: Response) =>
  createdResponse(res, await service.addBiopsy(req.params.id as string, bodyOf(req), actorOf(req)), 'messages.derm_biopsy_saved');

export const recordResult = async (req: Request, res: Response) =>
  successResponse(res, await service.recordResult(req.params.id as string, bodyOf(req), actorOf(req), metaOf(req)), 'messages.derm_biopsy_resulted');

export const recordNotified = async (req: Request, res: Response) =>
  successResponse(res, await service.recordNotified(req.params.id as string, bodyOf(req), actorOf(req)), 'messages.derm_biopsy_notified');

export const cancelBiopsy = async (req: Request, res: Response) =>
  successResponse(res, await service.cancelBiopsy(req.params.id as string, bodyOf(req), actorOf(req)), 'messages.derm_biopsy_cancelled');

export const getSettings = async (req: Request, res: Response) => successResponse(res, await service.getSettings(req.params.procedureId as string, actorOf(req)));

export const putSettings = async (req: Request, res: Response) =>
  successResponse(res, await service.putSettings(req.params.procedureId as string, bodyOf(req), actorOf(req), metaOf(req)), 'messages.derm_settings_saved');

export const listConsents = async (req: Request, res: Response) => successResponse(res, await service.listConsents(req.params.patientId as string, actorOf(req)));

export const createConsent = async (req: Request, res: Response) =>
  createdResponse(res, await service.createConsent(req.params.patientId as string, bodyOf(req), actorOf(req)), 'messages.derm_consent_saved');

export const withdrawConsent = async (req: Request, res: Response) =>
  successResponse(res, await service.withdrawConsent(req.params.id as string, bodyOf(req), actorOf(req)), 'messages.derm_consent_withdrawn');
