import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as companyService from './insurance-company.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

const orgOf = (req: Request) => currentUser(req).organization_id;

export const listCompanies = async (req: Request, res: Response) => {
  const { include_inactive } = matchedData(req, { locations: ['query'] }) as { include_inactive?: boolean };
  return successResponse(res, await companyService.list(orgOf(req), include_inactive === true));
};

export const createCompany = async (req: Request, res: Response) =>
  createdResponse(res, await companyService.createCompany(req.body, orgOf(req)), 'messages.insurance_company_added');

export const updateCompany = async (req: Request, res: Response) =>
  successResponse(res, await companyService.updateCompany(req.params.id as string, req.body, orgOf(req)), 'messages.insurance_company_updated');
