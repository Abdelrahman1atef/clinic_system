import { body, query } from 'express-validator';
import { enumIn, msg, optionalBoolean, optionalString, pagination, reasonText, timeString, uuidArray, uuidBody, uuidParam } from '../../shared/validation';
import {
  APPOINTMENT_PRIORITIES, APPOINTMENT_SOURCES, APPOINTMENT_STATUSES, APPOINTMENT_TYPES, PUT_STATUSES, UNPAID_REASON_MAX, UNPAID_REASON_MIN,
} from './appointment.constants';

const isoDate = (field: string, optional: boolean) => {
  const chain = body(field);
  return (optional ? chain.optional({ values: 'null' }) : chain.notEmpty().withMessage(msg('validation.required', field)).bail())
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage(msg('validation.invalid_date', field));
};

const duration = body('duration').optional({ values: 'null' }).isInt({ min: 5, max: 480 }).withMessage(msg('validation.invalid_value', 'duration')).toInt();

export const validateAppointmentId = [uuidParam('id')];

/** 046 (MVP v1.44 §8 rules 28–29): check-in on another day and no-show before its time need `{ early: true }`. */
export const validateEarlyAction = [uuidParam('id'), optionalBoolean('early')];
/** 067 (MVP v1.66 §8 rule 33): the check-in also takes `confirm_second_arrival`. */
export const validateCheckIn = [...validateEarlyAction, optionalBoolean('confirm_second_arrival')];

const BULK_ACTIONS = ['move', 'cancel'] as const;

/** 046 (MVP v1.44 §8 rule 30): a doctor's day moved or cancelled in one go. */
export const validateBulkReschedule = [
  uuidBody('provider_id'),
  isoDate('date', false),
  uuidArray('appointment_ids'),
  body('appointment_ids').isArray({ max: 100 }).withMessage(msg('validation.invalid_value', 'appointment_ids')),
  enumIn('action', BULK_ACTIONS, false),
  uuidBody('target_provider_id', true),
  isoDate('target_date', true),
  body('target_provider_id')
    .custom((value, { req }) => req.body?.action !== 'move' || Boolean(value) || Boolean(req.body?.target_date))
    .withMessage(msg('validation.required', 'target_provider_id')),
  body('reason').if(body('action').equals('cancel')).custom((v) => typeof v === 'string').withMessage(msg('validation.required', 'reason')).bail(),
  reasonText('reason', 3, 300).optional({ values: 'undefined' }),
  body('reason').custom((v, { req }) => req.body?.action !== 'cancel' || (typeof v === 'string' && v.trim().length >= 3)).withMessage(msg('validation.required', 'reason')),
  optionalBoolean('notify'),
  optionalBoolean('preview'),
  optionalString('message', 1000),
  body('message')
    .custom((v, { req }) => !(req.body?.notify === true && req.body?.action === 'cancel') || (typeof v === 'string' && v.trim() !== ''))
    .withMessage(msg('validation.required', 'message')),
];

export const validateCreateAppointment = [
  uuidBody('branch_id', true),
  uuidBody('patient_id'),
  uuidBody('provider_id'),
  uuidBody('room_id', true),
  uuidBody('service_id', true),
  uuidBody('waitlist_id', true),
  // 021 research R9 (MVP v1.16 §8 rule 17): the past no-show or cancelled appointment this booking replaces.
  uuidBody('rebooked_from', true),
  // 056 (MVP v1.56 §8): the open treatment plan this booking is a session of.
  uuidBody('treatment_plan_id', true),
  isoDate('date', false),
  timeString('start_time'),
  duration,
  enumIn('type', APPOINTMENT_TYPES),
  enumIn('priority', APPOINTMENT_PRIORITIES),
  enumIn('source', APPOINTMENT_SOURCES),
  optionalString('chief_complaint', 2000),
  optionalString('notes', 2000),
  optionalBoolean('override_conflicts'),
];

/** Owner 2026-10-23 (MVP v1.37 §8 rule 23): no date, time or duration — the walk-in is booked at the clinic's current minute. */
export const validateWalkInCheckIn = [
  uuidBody('branch_id', true),
  uuidBody('patient_id'),
  uuidBody('provider_id'),
  enumIn('type', APPOINTMENT_TYPES),
  optionalString('chief_complaint', 2000),
  // 056: the desk's walk-in dialog - *This is a session of TP-...*.
  uuidBody('treatment_plan_id', true),
  // 067 (rule 33): the desk confirmed a second arrival of a patient already checked in today.
  optionalBoolean('confirm_second_arrival'),
];

export const validateUpdateAppointment = [
  uuidParam('id'),
  uuidBody('treatment_plan_id', true),
  uuidBody('provider_id', true),
  uuidBody('room_id', true),
  uuidBody('service_id', true),
  isoDate('date', true),
  timeString('start_time', true),
  duration,
  enumIn('type', APPOINTMENT_TYPES),
  enumIn('priority', APPOINTMENT_PRIORITIES),
  enumIn('source', APPOINTMENT_SOURCES),
  enumIn('status', PUT_STATUSES),
  optionalString('chief_complaint', 2000),
  optionalString('notes', 2000),
  optionalBoolean('override_conflicts'),
  body('updated_at').optional({ values: 'null' }).isISO8601().withMessage(msg('validation.invalid_date', 'updated_at')),
];

export const validateCancel = [uuidParam('id'), body('cancellation_reason').trim().notEmpty().withMessage(msg('validation.required', 'cancellation_reason')).isLength({ max: 1000 })];

/** 039 (MVP v1.35 §8 rule 22): *Let in without payment* needs the desk's reason. */
export const validateAdmitUnpaid = [uuidParam('id'), reasonText('reason', UNPAID_REASON_MIN, UNPAID_REASON_MAX)];

export const validateReschedule = [
  uuidParam('id'),
  isoDate('date', true),
  timeString('start_time', true),
  uuidBody('provider_id', true),
  uuidBody('room_id', true),
  duration,
  optionalString('reason', 1000),
  optionalBoolean('override_conflicts'),
];

const optionalUuidQuery = (field: string) => query(field).optional({ values: 'null' }).isUUID().withMessage(msg('validation.invalid_uuid', field));
const optionalDateQuery = (field: string) => query(field).optional({ values: 'null' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', field));

export const validateListAppointments = [
  optionalUuidQuery('branch_id'),
  optionalUuidQuery('provider_id'),
  optionalUuidQuery('room_id'),
  optionalUuidQuery('patient_id'),
  query('status').optional({ values: 'null' }).isIn(APPOINTMENT_STATUSES as string[]).withMessage(msg('validation.invalid_value', 'status')),
  optionalDateQuery('date'),
  optionalDateQuery('from'),
  optionalDateQuery('to'),
  // 021 (FR-007): the hub's past appointments are listed newest first.
  query('order').optional({ values: 'null' }).isIn(['asc', 'desc']).withMessage(msg('validation.invalid_value', 'order')),
  ...pagination(),
];

export const validateCalendar = [
  query('view').optional({ values: 'null' }).isIn(['day', 'week']).withMessage(msg('validation.invalid_value', 'view')),
  query('date').notEmpty().withMessage(msg('validation.required', 'date')).bail().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', 'date')),
  optionalUuidQuery('branch_id'),
  optionalUuidQuery('provider_id'),
  optionalUuidQuery('room_id'),
  query('group_by').optional({ values: 'null' }).isIn(['provider', 'room']).withMessage(msg('validation.invalid_value', 'group_by')),
];

export const validateSlots = [
  query('provider_id').notEmpty().withMessage(msg('validation.required', 'provider_id')).bail().isUUID().withMessage(msg('validation.invalid_uuid', 'provider_id')),
  query('date').notEmpty().withMessage(msg('validation.required', 'date')).bail().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(msg('validation.invalid_date', 'date')),
  optionalUuidQuery('branch_id'),
  optionalUuidQuery('service_id'),
  query('duration').optional({ values: 'null' }).isInt({ min: 5, max: 480 }).withMessage(msg('validation.invalid_value', 'duration')).toInt(),
];

/** 021 research R10 — GET /appointments/today (the date defaults to the clinic's today, the branch to the caller's). */
export const validateToday = [optionalDateQuery('date'), optionalUuidQuery('branch_id'), optionalUuidQuery('provider_id')];

/** 041 (MVP v1.40 §8 rule 26) — GET /appointments/calls. */
export const validateCalls = [optionalDateQuery('date'), optionalUuidQuery('branch_id')];

/** 015 R6 — GET /appointments/next-available. */
export const validateNextAvailable = [
  query('provider_id').notEmpty().withMessage(msg('validation.required', 'provider_id')).bail().isUUID().withMessage(msg('validation.invalid_uuid', 'provider_id')),
  optionalDateQuery('from'),
  optionalUuidQuery('branch_id'),
  optionalUuidQuery('service_id'),
  query('duration').optional({ values: 'null' }).isInt({ min: 5, max: 480 }).withMessage(msg('validation.invalid_value', 'duration')).toInt(),
];
