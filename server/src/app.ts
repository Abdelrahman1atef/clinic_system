import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

dotenv.config();

const app = express();

import i18next, { i18nMiddleware } from './config/i18n';
import { auditLog } from './middleware/audit.middleware';

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(i18nMiddleware.handle(i18next));
app.use(auditLog);

// Basic Health Check Route
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'OK', timestamp: new Date() });
});

import authRoutes from './modules/auth/auth.routes';
import orgRoutes from './modules/organization/organization.routes';
import branchRoutes from './modules/branch/branch.routes';
import userRoutes from './modules/user/user.routes';
import roleRoutes from './modules/role/role.routes';
import patientRoutes from './modules/patient/patient.routes';

// Module routes
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/organizations', orgRoutes);
app.use('/api/v1/branches', branchRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/roles', roleRoutes);
app.use('/api/v1/patients', patientRoutes);

import { errorHandler } from './middleware/error.middleware';

// Global Error Handler
app.use(errorHandler);

export default app;
