import { Router } from 'express';
import './appointment.summary';
import './appointment.alerts';
import * as c from './appointment.controller';
import {
  validateAdmitUnpaid, validateAppointmentId, validateBulkReschedule, validateEarlyAction, validateCalendar, validateCancel, validateCreateAppointment, validateListAppointments, validateNextAvailable, validateReschedule, validateSlots,
  validateCalls, validateCheckIn, validateToday, validateUpdateAppointment, validateWalkInCheckIn,
} from './appointment.validator';
import { authenticate } from '../../middleware/auth.middleware';
import { requirePermission, requirePermissions } from '../../middleware/role.middleware';
import { validateRequest } from '../../middleware/validate.middleware';
import { optionalString } from '../../shared/validation';
import { authenticateDisplay } from '../waiting-display/waiting-display.auth';

const router = Router({ caseSensitive: true });

// 044 (MVP v1.42 §8 rule 26; audit TEN-01): a hall screen's display link reads the calls feed — and nothing else. Any other
// Authorization falls through (next('route')) to the staff routes below.
router.get('/calls', authenticateDisplay, c.displayCalls);

router.use(authenticate);

// Spec §8 endpoints, guarded per the §20 Appointments rows (read/create/update/delete).
router.get('/calendar', requirePermission('appointments', 'read'), validateCalendar, validateRequest, c.calendar);
router.get('/slots', requirePermission('appointments', 'read'), validateSlots, validateRequest, c.slots);
router.get('/next-available', requirePermission('appointments', 'read'), validateNextAvailable, validateRequest, c.nextAvailable);
// 021 research R10 (MVP v1.16 §8 rule 18): the Today board — own scope for doctors.
router.get('/today', requirePermission('appointments', 'read'), validateToday, validateRequest, c.today);
// 041 (MVP v1.40 §8 rule 26): the calls feed — no patient field; Appointments Read (own scope narrows).
router.get('/calls', requirePermission('appointments', 'read'), validateCalls, validateRequest, c.calls);
// 021 research R37 (MVP v1.16 §8 rule 19): the dashboard's statistics — the same query and scope as the board.
router.get('/today/stats', requirePermission('appointments', 'read'), validateToday, validateRequest, c.todayStatistics);
router.get('/', requirePermission('appointments', 'read'), validateListAppointments, validateRequest, c.listAppointments);
router.post('/', requirePermission('appointments', 'create'), validateCreateAppointment, validateRequest, c.createAppointment);
// Owner 2026-10-23 (MVP v1.37 §8 rule 23): walk-in check-in — Appointments Update (its scope) and Create, like booking then checking in.
router.post('/walk-in', requirePermissions(['appointments', 'update'], ['appointments', 'create']), validateWalkInCheckIn, validateRequest, c.walkInCheckIn);
// 046 (MVP v1.44 §8 rule 30): a doctor's day in one go — Appointments Update with full scope (checked by the service).
router.post('/bulk-reschedule', requirePermission('appointments', 'update'), validateBulkReschedule, validateRequest, c.bulkReschedule);
router.get('/:id', requirePermission('appointments', 'read'), validateAppointmentId, validateRequest, c.getAppointment);
router.put('/:id', requirePermission('appointments', 'update'), validateUpdateAppointment, validateRequest, c.updateAppointment);
router.delete('/:id', requirePermission('appointments', 'delete'), validateCancel, validateRequest, c.cancelAppointment);
router.post('/:id/check-in', requirePermission('appointments', 'update'), validateCheckIn, validateRequest, c.checkIn);
// 039 (MVP v1.35 §8 rule 22, §20 v1.35 note): *Let in without payment* — Appointments Update, like the check-in.
// 041 (MVP v1.40 §8 rule 26): *Call patient* — Appointments Update with its scope (a doctor's own patients).
router.post('/:id/call', requirePermission('appointments', 'update'), validateAppointmentId, validateRequest, c.callPatient);
router.post('/:id/admit-unpaid', requirePermission('appointments', 'update'), validateAdmitUnpaid, validateRequest, c.admitUnpaid);
router.post('/:id/start', requirePermission('appointments', 'update'), validateAppointmentId, validateRequest, c.start);
router.post('/:id/complete', requirePermission('appointments', 'update'), validateAppointmentId, optionalString('reason', 300), validateRequest, c.complete);
router.post('/:id/no-show', requirePermission('appointments', 'update'), validateEarlyAction, validateRequest, c.noShow);
// 046 (MVP v1.44 §8 rule 29): *Undo no-show* — Appointments Update with its scope.
router.post('/:id/undo-no-show', requirePermission('appointments', 'update'), validateAppointmentId, validateRequest, c.undoNoShow);
router.post('/:id/reschedule', requirePermission('appointments', 'update'), validateReschedule, validateRequest, c.rescheduleAppointment);

export default router;
