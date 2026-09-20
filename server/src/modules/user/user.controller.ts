import { Request, Response, NextFunction } from 'express';
import prisma from '../../config/db';
import bcrypt from 'bcryptjs';
import { successResponse, createdResponse, errorResponse } from '../../utils/response';

export const createUser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { password, ...data } = req.body;
    const password_hash = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: { ...data, password_hash }
    });
    const { password_hash: _, ...userResponse } = user;
    return createdResponse(res, userResponse, 'messages.user_created');
  } catch (error) {
    next(error);
  }
};

export const getUsers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const users = await prisma.user.findMany({
      select: {
        id: true, email: true, first_name: true, last_name: true,
        is_provider: true, specialty: true, status: true, created_at: true
      }
    });
    return successResponse(res, users);
  } catch (error) {
    next(error);
  }
};

export const getUser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true, email: true, first_name: true, last_name: true,
        is_provider: true, specialty: true, status: true, created_at: true
      }
    });
    if (!user) {
      return errorResponse(res, 404, 'errors.user_not_found');
    }
    return successResponse(res, user);
  } catch (error) {
    next(error);
  }
};

export const updateUser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const { password, ...data } = req.body;
    let updateData = { ...data };
    
    if (password) {
      updateData.password_hash = await bcrypt.hash(password, 10);
    }

    const user = await prisma.user.update({
      where: { id },
      data: updateData,
      select: {
        id: true, email: true, first_name: true, last_name: true, status: true
      }
    });
    return successResponse(res, user);
  } catch (error) {
    next(error);
  }
};

export const deleteUser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const user = await prisma.user.update({
      where: { id },
      data: { status: 'inactive' },
      select: { id: true, status: true }
    });
    return successResponse(res, user, 'messages.user_deleted');
  } catch (error) {
    next(error);
  }
};
