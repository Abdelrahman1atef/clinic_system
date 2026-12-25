import { Request, Response } from 'express';
import * as branchService from './branch.service';
import * as specialtyService from '../specialty/specialty.service';
import { clientIp, userAgent } from '../../shared/request-meta';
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

/**
 * 079 WP-12 T079-01: what this branch offers, and whether that is its own set or the clinic's inherited one. The logic is
 * the specialty module's; the URL is the branch's, because a branch's specialties are asked for by branch.
 */
export const getBranchSpecialties = async (req: Request, res: Response) =>
  successResponse(res, await specialtyService.branchAssignments(currentUser(req).organization_id, req.params.branchId as string));

export const setBranchSpecialties = async (req: Request, res: Response) => {
  const user = currentUser(req);
  const specialties = await specialtyService.setBranchAssignments(
    user.organization_id,
    req.params.branchId as string,
    req.body.specialty_ids as string[],
    { id: user.id, organization_id: user.organization_id },
    { ip_address: clientIp(req), user_agent: userAgent(req) }
  );
  return successResponse(res, specialties, 'messages.branch_specialties_updated');
};
