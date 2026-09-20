import { Router } from 'express';
import { createUser, getUsers, getUser, updateUser, deleteUser } from './user.controller';
import { validateUserId, validateCreateUser, validateUpdateUser } from './user.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

const router = Router();

router.use(authenticate);

router.post('/', validateCreateUser, validateRequest, createUser);
router.get('/', getUsers);
router.get('/:id', validateUserId, validateRequest, getUser);
router.put('/:id', validateUpdateUser, validateRequest, updateUser);
router.delete('/:id', validateUserId, validateRequest, deleteUser);

export default router;
