import { fireEvent, screen, within } from '@testing-library/react';

/**
 * The two fields a registration has always been refused without — `validateCreatePatient` in
 * server/src/modules/patient/patient.validator.ts requires `date_of_birth` (:92) and `gender` (:93) — filled in one call. A test that submits a
 * new patient uses this instead of repeating the two lines; a test about those two fields fills them itself.
 */
export const fillRequiredPatientFields = (dateOfBirth = '1990-05-01', gender = 'Female') => {
  fireEvent.change(screen.getByLabelText(/Date of Birth/), { target: { value: dateOfBirth } });
  fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Gender' })).getByRole('radio', { name: gender }));
};
