import { body, query } from 'express-validator';
import { enumIn, msg, optionalString, requiredString, uuidParam } from '../../shared/validation';
import { ROOM_STATUSES, ROOM_TYPES } from './room.constants';

const capacity = (optional: boolean) => {
  const chain = body('capacity');
  return (optional ? chain.optional({ values: 'null' }) : chain.optional({ values: 'null' }))
    .isInt({ min: 1, max: 100 })
    .withMessage(msg('validation.invalid_value', 'capacity'))
    .toInt();
};

export const validateRoomId = [uuidParam('id')];

export const validateBranchParam = [uuidParam('branchId')];

export const validateListRooms = [
  uuidParam('branchId'),
  query('include_inactive').optional().isBoolean().withMessage(msg('validation.invalid_value', 'include_inactive')).toBoolean(),
];

export const validateCreateRoom = [
  uuidParam('branchId'),
  requiredString('name', 100),
  optionalString('code', 20),
  enumIn('type', ROOM_TYPES),
  capacity(true),
  enumIn('status', ROOM_STATUSES),
  optionalString('notes', 1000),
];

export const validateUpdateRoom = [
  uuidParam('id'),
  body('name').optional().trim().isLength({ min: 1, max: 100 }).withMessage(msg('validation.max_length', 'name', { max: 100 })),
  optionalString('code', 20),
  enumIn('type', ROOM_TYPES),
  capacity(true),
  enumIn('status', ROOM_STATUSES),
  optionalString('notes', 1000),
];
