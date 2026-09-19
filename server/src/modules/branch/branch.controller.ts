import { Request, Response, NextFunction } from 'express';
import prisma from '../../config/db';

export const createBranch = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = req.body;
    const branch = await prisma.branch.create({ data });
    res.status(201).json(branch);
  } catch (error) {
    next(error);
  }
};

export const getBranches = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // In a real app, filter by req.user.organization_id
    const branches = await prisma.branch.findMany();
    res.status(200).json(branches);
  } catch (error) {
    next(error);
  }
};

export const getBranch = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const branch = await prisma.branch.findUnique({ where: { id } });
    if (!branch) {
      return res.status(404).json({ message: 'Branch not found' });
    }
    res.status(200).json(branch);
  } catch (error) {
    next(error);
  }
};

export const updateBranch = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const data = req.body;
    const branch = await prisma.branch.update({ where: { id }, data });
    res.status(200).json(branch);
  } catch (error) {
    next(error);
  }
};

export const deleteBranch = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    // Soft delete per spec
    const branch = await prisma.branch.update({
      where: { id },
      data: { status: 'inactive' }
    });
    res.status(200).json(branch);
  } catch (error) {
    next(error);
  }
};
