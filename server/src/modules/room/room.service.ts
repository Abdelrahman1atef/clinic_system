import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as roomRepository from './room.repository';
import * as branchService from '../branch/branch.service';
import { ROOM_FIELDS } from './room.constants';

const assertCodeFree = async (branch_id: string, code: unknown, excludeId?: string) => {
  if (typeof code !== 'string' || code.trim() === '') return;
  const clash = await roomRepository.findByBranchAndCode(branch_id, code, excludeId);
  // 013 B006-3: a deleted (inactive) room keeps its code — point to reactivating it instead of a dead end.
  if (clash) throw conflict(clash.status === 'inactive' ? 'errors.room_code_inactive' : 'errors.room_code_taken');
};

/** Spec §5 Room: rooms belong to a branch of the caller's organisation; codes are unique per branch. */
export const createRoom = async (branch_id: string, body: Record<string, unknown>, organization_id: string) => {
  await branchService.getBranch(branch_id, organization_id);
  const data = pick(body, ROOM_FIELDS) as Prisma.RoomUncheckedCreateInput;
  await assertCodeFree(branch_id, data.code);
  return roomRepository.create({ ...data, branch_id });
};

export const listRooms = async (branch_id: string, organization_id: string, includeInactive = false) => {
  await branchService.getBranch(branch_id, organization_id);
  return roomRepository.findManyByBranch(branch_id, includeInactive);
};

export const getRoom = async (id: string, organization_id: string) => {
  const room = await roomRepository.findById(id, organization_id);
  if (!room) throw notFound('errors.room_not_found');
  return room;
};

export const updateRoom = async (id: string, body: Record<string, unknown>, organization_id: string) => {
  const existing = await getRoom(id, organization_id);
  const data = pick(body, ROOM_FIELDS) as Prisma.RoomUncheckedUpdateInput;
  if (typeof data.code === 'string' && data.code !== existing.code) await assertCodeFree(existing.branch_id, data.code, id);
  return roomRepository.update(id, data);
};

/** Spec §5 "Soft-delete room": status → inactive; the row (and its appointment history) stays. */
export const deleteRoom = async (id: string, organization_id: string) => {
  await getRoom(id, organization_id);
  return roomRepository.softDelete(id);
};
