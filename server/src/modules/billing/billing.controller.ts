import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as billingService from './billing.service';
import { successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';
import { resolvedPermission } from '../../middleware/role.middleware';

const actorOf = (req: Request): billingService.Actor => {
  const { id, organization_id, branch_id } = currentUser(req);
  return { id, organization_id, branch_id };
};

/** A doctor's Invoices Read is `summary`. */
const scopeOf = (req: Request): billingService.Scope => (resolvedPermission(req)?.scope === 'summary' ? 'summary' : 'all');

export const getCashSummary = async (req: Request, res: Response) =>
  successResponse(res, await billingService.cashSummary(matchedData(req, { locations: ['query'] }), actorOf(req)));

export const getVisitsToInvoice = async (req: Request, res: Response) =>
  successResponse(res, await billingService.visitsToInvoice(matchedData(req, { locations: ['query'] }) as billingService.VisitsQuery, actorOf(req), scopeOf(req)));

export const getProviderIncome = async (req: Request, res: Response) =>
  successResponse(res, await billingService.providerIncome(matchedData(req, { locations: ['query'] }) as billingService.IncomeQuery, actorOf(req), scopeOf(req)));
