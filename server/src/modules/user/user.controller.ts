import { Request, Response, NextFunction } from 'express';
import prisma from '../../config/db';
import bcrypt from 'bcryptjs';

export const createUser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { password, ...data } = req.body;
    const password_hash = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: { ...data, password_hash }
    });
    // Remove password hash from response
    const { password_hash: _, ...userResponse } = user;
    res.status(201).json(userResponse);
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
    res.status(200).json(users);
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
      return res.status(404).json({ message: 'User not found' });
    }
    res.status(200).json(user);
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
    res.status(200).json(user);
  } catch (error) {
    next(error);
  }
};

export const deleteUser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    // Soft delete
    const user = await prisma.user.update({
      where: { id },
      data: { status: 'inactive' },
      select: { id: true, status: true }
    });
    res.status(200).json(user);
  } catch (error) {
    next(error);
  }
};
