import { Request, Response, NextFunction } from 'express';
import prisma from '../../config/db';
import { successResponse, createdResponse, errorResponse } from '../../utils/response';

export const createRole = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = req.body;
    const role = await prisma.role.create({ data });
    return createdResponse(res, role, 'messages.role_created');
  } catch (error) {
    next(error);
  }
};

export const getRoles = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const roles = await prisma.role.findMany();
    return successResponse(res, roles);
  } catch (error) {
    next(error);
  }
};

export const updateRole = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const data = req.body;
    const role = await prisma.role.update({ where: { id }, data });
    return successResponse(res, role, 'messages.role_updated');
  } catch (error) {
    next(error);
  }
};

export const deleteRole = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const role = await prisma.role.delete({ where: { id } });
    return successResponse(res, role, 'messages.role_deleted');
  } catch (error) {
    next(error);
  }
};
