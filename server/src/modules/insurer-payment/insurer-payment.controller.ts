import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as insurerService from './insurer-payment.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';

const actorOf = (req: Request): insurerService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

/** A doctor's Invoices Read is `summary`. */
const scopeOf = (req: Request): insurerService.Scope => (resolvedPermission(req)?.scope === 'summary' ? 'summary' : 'all');

export const getReceivables = async (req: Request, res: Response) => successResponse(res, await insurerService.receivables(req.params.id as string, actorOf(req), scopeOf(req)));

export const createInsurerPayment = async (req: Request, res: Response) =>
  createdResponse(res, await insurerService.createInsurerPayment(req.body, actorOf(req)), 'messages.insurer_payment_recorded');

export const listInsurerPayments = async (req: Request, res: Response) =>
  successResponse(res, await insurerService.listInsurerPayments(matchedData(req, { locations: ['query'] }) as insurerService.ListQuery, actorOf(req), scopeOf(req)));
