import { Request, Response } from 'express';
import * as procurementService from './procurement.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

/** 079 WP-18 T108/T109: thin handlers. The organisation comes from the authenticated user, never from the body. */
const orgOf = (req: Request) => currentUser(req).organization_id;
const actorOf = (req: Request) => currentUser(req).id;

export const listRequests = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.list(orgOf(req), req.query.status as string | undefined));

export const getRequest = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.get(req.params.id as string, orgOf(req)));

export const createRequest = async (req: Request, res: Response) =>
  createdResponse(res, await procurementService.create(req.body, orgOf(req), actorOf(req)), 'messages.procurement_request_saved');

export const submitRequest = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.submit(req.params.id as string, orgOf(req), actorOf(req)), 'messages.procurement_request_saved');

export const recordQuote = async (req: Request, res: Response) =>
  createdResponse(res, await procurementService.recordQuote(req.params.id as string, req.body, orgOf(req), actorOf(req)), 'messages.procurement_quote_saved');

export const createOrder = async (req: Request, res: Response) =>
  createdResponse(res, await procurementService.createOrder(req.params.id as string, req.body, orgOf(req), actorOf(req)), 'messages.procurement_order_created');

export const compareQuotes = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.compare(req.params.id as string, orgOf(req)));

export const approveRevision = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.approveRevision(req.params.id as string, req.body, orgOf(req), actorOf(req)), 'messages.procurement_order_approved');

export const commitOrder = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.commit(req.params.id as string, orgOf(req), actorOf(req)), 'messages.procurement_order_committed');

export const startRevision = async (req: Request, res: Response) =>
  createdResponse(res, await procurementService.startRevision(req.params.id as string, req.body, orgOf(req), actorOf(req)), 'messages.procurement_order_revision_saved');

export const listOrders = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.listOrders(orgOf(req), req.query.status as string | undefined));

export const getOrder = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.getOrder(req.params.id as string, orgOf(req)));

export const cancelRequest = async (req: Request, res: Response) =>
  successResponse(res, await procurementService.cancel(req.params.id as string, orgOf(req), actorOf(req)), 'messages.procurement_request_cancelled');
