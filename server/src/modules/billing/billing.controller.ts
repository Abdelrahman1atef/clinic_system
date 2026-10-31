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

/**
 * 050 (MVP v1.48 §20 note, FR-004): the grant's scope mapped explicitly — only `all` reads everyone's; `own` (a), `summary` (b)
 * or anything else reads the caller's own (a doctor's Invoices Read and Income Read, a Receptionist's Payments Read). Before
 * 050 every scope but `summary` read as everyone's, which would have opened a doctor's (a) Income Read to all income.
 */
const scopeOf = (req: Request): billingService.Scope => (resolvedPermission(req)?.scope === 'all' ? 'all' : 'self');

export const getCashSummary = async (req: Request, res: Response) =>
  successResponse(res, await billingService.cashSummary(matchedData(req, { locations: ['query'] }), actorOf(req), scopeOf(req)));

export const getCollections = async (req: Request, res: Response) =>
  successResponse(res, await billingService.collections(matchedData(req, { locations: ['query'] }) as billingService.CollectionsQuery, actorOf(req), scopeOf(req)));

export const getVisitsToInvoice = async (req: Request, res: Response) =>
  successResponse(res, await billingService.visitsToInvoice(matchedData(req, { locations: ['query'] }) as billingService.VisitsQuery, actorOf(req), scopeOf(req)));

export const getProviderIncome = async (req: Request, res: Response) =>
  successResponse(res, await billingService.providerIncome(matchedData(req, { locations: ['query'] }) as billingService.IncomeQuery, actorOf(req), scopeOf(req)));

export const getToCollect = async (req: Request, res: Response) =>
  successResponse(res, await billingService.toCollect(matchedData(req, { locations: ['query'] }) as billingService.ToCollectQuery, actorOf(req)));
