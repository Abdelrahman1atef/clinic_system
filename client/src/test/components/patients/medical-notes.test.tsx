import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PatientForm from '../../../components/patients/PatientForm';
import { PatientStrip } from '../../../components/patients/PatientStrip';
import { stripPatientOf } from '../../../components/patients/stripPatient';
import { EMPTY_PATIENT_FORM, changedFields, toCreateInput, toFormValues } from '../../../components/patients/form-values';
import { renderPage } from '../../render';
import { PATIENT } from './hub/fixtures';

vi.mock('../../../api/clinical-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/clinical-catalog')>()),
  patientOptions: vi.fn(async () => ({ items: [], total: 0, page: 1, limit: 100 })),
}));

/**
 * MVP v1.41 §7 rule 7 (audit 2026-10-25 CLN-01, P1): imported "Medical Notes" (anticoagulants, a pacemaker) were stored in
 * `patients.medical_notes` and shown nowhere. They are an alert wherever allergies are, and the patient form edits them.
 */
describe('medical notes (CLN-01)', () => {
  it('the pinned patient strip shows them as an alert, the full text on hover', () => {
    renderPage(<PatientStrip patient={stripPatientOf({ ...PATIENT, medical_notes: 'On warfarin; pacemaker' })} />, { route: '/encounters/e1', path: '/encounters/:id' });
    const alert = screen.getByText('Medical notes: On warfarin; pacemaker');
    expect(alert.closest('[title]')).toHaveAttribute('title', 'Medical notes: On warfarin; pacemaker');
  });

  it('a patient without notes (or blank notes) shows no such alert', () => {
    renderPage(<PatientStrip patient={stripPatientOf({ ...PATIENT, medical_notes: '  ' })} />, { route: '/encounters/e1', path: '/encounters/:id' });
    expect(screen.queryByText(/Medical notes/)).toBeNull();
  });

  it('the patient form reads, sends and clears them', () => {
    expect(toFormValues({ ...PATIENT, medical_notes: 'Pacemaker' }).medical_notes).toBe('Pacemaker');
    expect(toFormValues(PATIENT).medical_notes).toBe('');
    expect(toCreateInput({ ...EMPTY_PATIENT_FORM, first_name: 'A', last_name: 'B', phone: '1', medical_notes: ' Pacemaker ' }, 'b1').medical_notes).toBe('Pacemaker');
    expect(toCreateInput({ ...EMPTY_PATIENT_FORM, first_name: 'A', last_name: 'B', phone: '1' }, 'b1').medical_notes).toBeUndefined();
    const before = toFormValues({ ...PATIENT, medical_notes: 'Pacemaker' });
    expect(changedFields(before, { ...before, medical_notes: '' })).toEqual({ medical_notes: null });
    expect(changedFields(before, { ...before, medical_notes: 'Pacemaker; on warfarin' })).toEqual({ medical_notes: 'Pacemaker; on warfarin' });
  });

  it('the patient form offers them under Medical information and submits what was typed', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderPage(<PatientForm initialValues={toFormValues(PATIENT)} submitLabel="Save" onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText(/^Medical notes/), 'On warfarin');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ medical_notes: 'On warfarin' }), expect.anything()));
  });
});
