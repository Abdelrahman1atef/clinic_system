import { Request, Response, NextFunction } from 'express';
import prisma from '../../config/db';
import { successResponse, createdResponse, errorResponse } from '../../utils/response';

export const createBranch = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = req.body;
    const branch = await prisma.branch.create({ data });
    return createdResponse(res, branch, 'messages.branch_created');
  } catch (error) {
    next(error);
  }
};

export const getBranches = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const branches = await prisma.branch.findMany();
    return successResponse(res, branches);
  } catch (error) {
    next(error);
  }
};

export const getBranch = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const branch = await prisma.branch.findUnique({ where: { id } });
    if (!branch) {
      return errorResponse(res, 404, 'errors.branch_not_found');
    }
    return successResponse(res, branch);
  } catch (error) {
    next(error);
  }
};

export const updateBranch = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const data = req.body;
    const branch = await prisma.branch.update({ where: { id }, data });
    return successResponse(res, branch, 'messages.branch_updated');
  } catch (error) {
    next(error);
  }
};

export const deleteBranch = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const branch = await prisma.branch.update({
      where: { id },
      data: { status: 'inactive' }
    });
    return successResponse(res, branch, 'messages.branch_deleted');
  } catch (error) {
    next(error);
  }
};
