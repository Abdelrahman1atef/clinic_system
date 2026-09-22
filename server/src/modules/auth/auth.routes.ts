import { Router } from 'express';
import { login, refresh, logout, forgotPassword, resetPassword } from './auth.controller';
import { validateLogin, validateRefresh, validateLogout, validateForgotPassword, validateResetPassword } from './auth.validator';
import { validateRequest } from '../../middleware/validate.middleware';
import { authenticate } from '../../middleware/auth.middleware';

const router = Router();

// Spec §6 Authentication Flow + endpoints. login/refresh/forgot/reset are public by nature; logout needs the session.
router.post('/login', validateLogin, validateRequest, login);
router.post('/refresh', validateRefresh, validateRequest, refresh);
router.post('/logout', authenticate, validateLogout, validateRequest, logout);
router.post('/forgot-password', validateForgotPassword, validateRequest, forgotPassword);
router.post('/reset-password', validateResetPassword, validateRequest, resetPassword);

export default router;
