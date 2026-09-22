import { Request, Response } from 'express';
import { matchedData } from 'express-validator';
import * as roomService from './room.service';
import { successResponse, createdResponse } from '../../utils/response';
import { currentUser } from '../../middleware/auth.middleware';

export const createRoom = async (req: Request, res: Response) => {
  const room = await roomService.createRoom(req.params.branchId as string, req.body, currentUser(req).organization_id);
  return createdResponse(res, room, 'messages.room_created');
};

export const listRooms = async (req: Request, res: Response) => {
  const { include_inactive } = matchedData(req, { locations: ['query'] }) as { include_inactive?: boolean };
  const rooms = await roomService.listRooms(req.params.branchId as string, currentUser(req).organization_id, include_inactive === true);
  return successResponse(res, rooms);
};

export const updateRoom = async (req: Request, res: Response) => {
  const room = await roomService.updateRoom(req.params.id as string, req.body, currentUser(req).organization_id);
  return successResponse(res, room, 'messages.room_updated');
};

export const deleteRoom = async (req: Request, res: Response) => {
  const room = await roomService.deleteRoom(req.params.id as string, currentUser(req).organization_id);
  return successResponse(res, room, 'messages.room_deleted');
};
