import { Router } from 'express';
import './dental.hooks';
import './dental.summary';
import './dental.history';
import './dental.suggestions';
import * as c from './dental.controller';
import {
  validateBulkConditions, validateBulkToothStatus, validateCreateChart, validateCreateCondition, validatePatientIdParam, validateUpdateChart, validateUpdateCondition, validateUpdateTooth, uuidParam,
} from './dental.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';

// Spec §10 endpoints, guarded per the §20 Dental Chart rows.

export const patientDentalChartRoutes = (() => {
  const router = Router({ mergeParams: true, caseSensitive: true });
  router.use(authenticate);
  router.get('/', requirePermission('dental_chart', 'read'), validatePatientIdParam, validateRequest, c.getChart);
  router.post('/', requirePermission('dental_chart', 'write'), [...validatePatientIdParam, ...validateCreateChart], validateRequest, c.createChart);
  return router;
})();

export const dentalChartRoutes = (() => {
  const router = Router({ caseSensitive: true });
  router.use(authenticate);
  router.put('/:id', requirePermission('dental_chart', 'write'), validateUpdateChart, validateRequest, c.updateChart);
  router.get('/:id/teeth', requirePermission('dental_chart', 'read'), [uuidParam('id')], validateRequest, c.listTeeth);
  router.post('/:id/conditions/bulk', requirePermission('dental_chart', 'write'), validateBulkConditions, validateRequest, c.addConditionsBulk);
  router.post('/:id/teeth/status/bulk', requirePermission('dental_chart', 'write'), validateBulkToothStatus, validateRequest, c.setStatusBulk);
  return router;
})();

export const teethRoutes = (() => {
  const router = Router({ caseSensitive: true });
  router.use(authenticate);
  router.put('/:id', requirePermission('dental_chart', 'write'), validateUpdateTooth, validateRequest, c.updateTooth);
  router.post('/:id/conditions', requirePermission('dental_chart', 'write'), validateCreateCondition, validateRequest, c.addCondition);
  router.get('/:id/procedures', requirePermission('dental_chart', 'read'), [uuidParam('id')], validateRequest, c.listToothProcedures);
  return router;
})();

export const toothConditionRoutes = (() => {
  const router = Router({ caseSensitive: true });
  router.use(authenticate);
  router.put('/:id', requirePermission('dental_chart', 'write'), validateUpdateCondition, validateRequest, c.updateCondition);
  return router;
})();
