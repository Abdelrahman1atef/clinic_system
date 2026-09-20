import { Router } from 'express';
import { login, refresh, logout, forgotPassword, resetPassword } from './auth.controller';
import { validateLogin, validateResetPassword } from './auth.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticate } from '../../middleware/auth.middleware';

const router = Router();

router.post('/login', validateLogin, validateRequest, login);
router.post('/refresh', refresh);
router.post('/logout', authenticate, logout);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', validateResetPassword, validateRequest, resetPassword);

export default router;
