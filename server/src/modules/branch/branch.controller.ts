import { Request, Response } from 'express';
import * as branchService from './branch.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

export const createBranch = async (req: Request, res: Response) => {
  const branch = await branchService.createBranch(req.body, currentUser(req).organization_id);
  return createdResponse(res, branch, 'messages.branch_created');
};

export const getBranches = async (req: Request, res: Response) => {
  const branches = await branchService.listBranches(currentUser(req).organization_id);
  return successResponse(res, branches);
};

/** 079 WP-12 T078-01: what the branch screen asks before it offers the form - can this clinic grow, and if not, why. */
export const getBranchEligibility = async (req: Request, res: Response) =>
  successResponse(res, await branchService.branchCreationEligibility(currentUser(req).organization_id));

export const getBranch = async (req: Request, res: Response) => {
  const branch = await branchService.getBranch(req.params.id as string, currentUser(req).organization_id);
  return successResponse(res, branch);
};

export const updateBranch = async (req: Request, res: Response) => {
  const branch = await branchService.updateBranch(req.params.id as string, req.body, currentUser(req).organization_id);
  return successResponse(res, branch, 'messages.branch_updated');
};

export const deleteBranch = async (req: Request, res: Response) => {
  const branch = await branchService.deleteBranch(req.params.id as string, currentUser(req).organization_id);
  return successResponse(res, branch, 'messages.branch_deleted');
};
