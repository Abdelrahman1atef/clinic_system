import { Request, Response } from 'express';
import * as categoryService from './service-category.service';
import { createdResponse, successResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

const orgOf = (req: Request) => currentUser(req).organization_id;

export const listCategories = async (req: Request, res: Response) => successResponse(res, await categoryService.list(orgOf(req)));

export const createCategory = async (req: Request, res: Response) =>
  createdResponse(res, await categoryService.create(req.body, orgOf(req)), 'messages.service_category_saved');

export const updateCategory = async (req: Request, res: Response) =>
  successResponse(res, await categoryService.update(req.params.id as string, req.body, orgOf(req)), 'messages.service_category_saved');
