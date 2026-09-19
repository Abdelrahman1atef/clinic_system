import { Request, Response, NextFunction } from 'express';
import prisma from '../../config/db';

export const createRole = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = req.body;
    const role = await prisma.role.create({ data });
    res.status(201).json(role);
  } catch (error) {
    next(error);
  }
};

export const getRoles = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const roles = await prisma.role.findMany();
    res.status(200).json(roles);
  } catch (error) {
    next(error);
  }
};

export const updateRole = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const data = req.body;
    const role = await prisma.role.update({ where: { id }, data });
    res.status(200).json(role);
  } catch (error) {
    next(error);
  }
};

export const deleteRole = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    // Real system might check for dependencies or soft delete
    const role = await prisma.role.delete({ where: { id } });
    res.status(200).json({ message: 'Role deleted', role });
  } catch (error) {
    next(error);
  }
};
