import { body } from 'express-validator';
import { enumIn, expectedUpdatedAt, msg, optionalString, uuidParam } from '../../shared/validation';
import { GLUCOSE_TIMINGS, INTAKE_FIELDS, INTAKE_FIELD_NAMES, MAX_INTAKE_NOTES, isValidIntakeValue, type IntakeFieldName } from '../../shared/intake';

/** A JSON number, or a numeric string; anything else is `NaN` and fails the range rule. */
const toNumber = (value: unknown): number =>
  typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;

/**
 * One intake value (020 research R5): optional and nullable (`null` clears it); a present value must be a number in
 * the field's range with at most its allowed decimals — the message names the field and the range (SC-005).
 */
const intakeNumber = (field: IntakeFieldName) => {
  const { min, max } = INTAKE_FIELDS[field];
  return body(field)
    .optional({ values: 'null' })
    .custom((value: unknown) => isValidIntakeValue(field, toNumber(value)))
    .withMessage(msg('validation.out_of_range', field, { min, max }))
    .bail()
    .customSanitizer(toNumber);
};

/** MVP §9 `VisitIntake`: diastolic is lower than systolic when both are recorded. */
const diastolicBelowSystolic = () =>
  body('diastolic')
    .optional({ values: 'null' })
    .custom((value: unknown, { req }) => {
      const systolic = (req.body as Record<string, unknown>).systolic;
      if (systolic === null || systolic === undefined) return true;
      const s = toNumber(systolic);
      return !Number.isFinite(s) || toNumber(value) < s;
    })
    .withMessage(msg('validation.diastolic_below_systolic', 'diastolic'));

const intakeBody = [
  ...INTAKE_FIELD_NAMES.map(intakeNumber),
  diastolicBelowSystolic(),
  enumIn('glucose_timing', GLUCOSE_TIMINGS),
  optionalString('notes', MAX_INTAKE_NOTES),
];

export const validateAppointmentIntake = [uuidParam('appointmentId')];
export const validateSaveAppointmentIntake = [uuidParam('appointmentId'), expectedUpdatedAt(), ...intakeBody];

export const validateEncounterIntake = [uuidParam('encounterId')];
export const validateSaveEncounterIntake = [uuidParam('encounterId'), expectedUpdatedAt(), ...intakeBody];
