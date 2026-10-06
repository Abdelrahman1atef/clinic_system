import { query } from 'express-validator';
import { msg, uuidParam } from '../../shared/validation';

export const validateSurfaceAreas = [uuidParam('id')];

const uuidQuery = (field: string) => query(field).isUUID().withMessage(msg('validation.invalid_uuid', field));

export const validateTwoExamsQuery = [uuidQuery('exam_a'), uuidQuery('exam_b')];
