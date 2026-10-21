import { Router } from 'express';
import { createRoom, listRooms, updateRoom, deleteRoom } from './room.controller';
import { validateCreateRoom, validateListRooms, validateRoomId, validateUpdateRoom } from './room.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

/** Mounted at /api/v1/rooms (spec §5: PUT /rooms/:id, DELETE /rooms/:id). */
const router = Router({ caseSensitive: true });
router.use(authenticate);
router.put('/:id', requirePermission('branches', 'write'), validateUpdateRoom, validateRequest, updateRoom);
router.delete('/:id', requirePermission('branches', 'write'), validateRoomId, validateRequest, deleteRoom);

/** Mounted at /api/v1/branches/:branchId/rooms (spec §5: POST/GET). */
export const branchRoomRoutes = Router({ mergeParams: true, caseSensitive: true });
branchRoomRoutes.use(authenticate);
branchRoomRoutes.post('/', requirePermission('branches', 'write'), validateCreateRoom, validateRequest, createRoom);
branchRoomRoutes.get('/', requirePermission('branches', 'read'), validateListRooms, validateRequest, listRooms);

export default router;
