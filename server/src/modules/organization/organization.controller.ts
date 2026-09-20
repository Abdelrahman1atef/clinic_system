import { Request, Response, NextFunction } from 'express';
import prisma from '../../config/db';
import { successResponse, createdResponse, errorResponse } from '../../utils/response';

export const createOrganization = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, name_ar, email, phone } = req.body;
    const org = await prisma.organization.create({
      data: { name, name_ar, email, phone }
    });
    return createdResponse(res, org, 'messages.organization_created');
  } catch (error) {
    next(error);
  }
};

export const getOrganization = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const org = await prisma.organization.findUnique({ where: { id } });
    if (!org) {
      return errorResponse(res, 404, 'errors.organization_not_found');
    }
    return successResponse(res, org);
  } catch (error) {
    next(error);
  }
};

export const updateOrganization = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const updates = req.body;
    const org = await prisma.organization.update({
      where: { id },
      data: updates
    });
    return successResponse(res, org, 'messages.organization_updated');
  } catch (error) {
    next(error);
  }
};
