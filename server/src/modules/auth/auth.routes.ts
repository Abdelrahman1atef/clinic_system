import { Router } from 'express';
import { login, refresh, logout, forgotPassword, resetPassword } from './auth.controller';
import { validateLogin, validateResetPassword } from './auth.validator';

const router = Router();

router.post('/login', validateLogin, login);
router.post('/refresh', refresh);
router.post('/logout', logout);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);

export default router;
