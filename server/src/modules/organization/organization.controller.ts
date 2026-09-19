import { Request, Response, NextFunction } from 'express';
import prisma from '../../config/db';

export const createOrganization = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, name_ar, email, phone } = req.body;
    const org = await prisma.organization.create({
      data: { name, name_ar, email, phone }
    });
    res.status(201).json(org);
  } catch (error) {
    next(error);
  }
};

export const getOrganization = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const org = await prisma.organization.findUnique({ where: { id } });
    if (!org) {
      return res.status(404).json({ message: 'Organization not found' });
    }
    res.status(200).json(org);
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
    res.status(200).json(org);
  } catch (error) {
    next(error);
  }
};
