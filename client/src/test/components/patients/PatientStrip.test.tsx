import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { PatientStrip } from '../../../components/patients/PatientStrip';
import { stripPatientOf } from '../../../components/patients/stripPatient';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { PATIENT } from './hub/fixtures';

const renderStrip = () =>
  renderPage(<PatientStrip patient={stripPatientOf(PATIENT)} hubTab="visits" />, { route: '/encounters/e1', path: '/encounters/:id' });

/** 021 ui §5 (FR-026): the strip names the patient — and, since smoke walk 1, in the reader's language first. */
describe('<PatientStrip> — the patient name', () => {
  it('names the patient in English in the English interface, linking to the hub', () => {
    renderStrip();
    expect(screen.getByRole('link', { name: 'Sara Ali' })).toHaveAttribute('href', '/patients/p1?tab=visits');
  });

  it('names the patient in Arabic in the Arabic interface (English without an Arabic name)', async () => {
    await switchLanguage('ar');
    const { unmount } = renderStrip();
    expect(screen.getByRole('link', { name: 'سارة علي' })).toHaveAttribute('href', '/patients/p1?tab=visits');
    unmount();
    renderPage(<PatientStrip patient={stripPatientOf({ ...PATIENT, first_name_ar: null, last_name_ar: null })} />, { route: '/encounters/e1', path: '/encounters/:id' });
    expect(screen.getByRole('link', { name: 'Sara Ali' })).toBeInTheDocument();
    await switchLanguage('en');
  });
});

/** Audit C4-17: a long medical note wraps inside its chip - it is never cut with an ellipsis or capped to a fixed width. */
describe('<PatientStrip> - alert chips', () => {
  it('wraps a long medical note instead of truncating it', () => {
    const note = 'Takes blood thinners after the 2024 valve replacement; ask the cardiologist before any extraction or deep scaling';
    renderPage(<PatientStrip patient={stripPatientOf({ ...PATIENT, medical_notes: note })} hubTab="visits" />, { route: '/encounters/e1', path: '/encounters/:id' });
    const text = screen.getAllByTestId('strip-alert-text').find((el) => el.textContent?.includes('blood thinners'));
    expect(text).toBeDefined();
    expect(text).toHaveTextContent(note);
    expect(text?.className).toContain('break-words');
    expect(text?.className).not.toContain('truncate');
    expect(text?.closest('[title]')?.className).toContain('whitespace-normal');
  });
});

/**
 * 064 (MVP v1.63.10 §9 rule 16): the visit shows who the patient is, the appointment and the intake in its own cards, so its strip
 * is `contextOnly` - the clinical context stays, nothing is repeated; every other screen keeps the full strip.
 */
describe('<PatientStrip contextOnly>', () => {
  const route = { route: '/encounters/e1', path: '/encounters/:id' };
  const withAlerts = stripPatientOf({
    ...PATIENT, allergies: ['Penicillin'], chronic_conditions: ['Asthma'], current_medications: ['Metformin'], medical_notes: 'On warfarin', no_show_flag: true,
  });
  const course = [{ number: 'RX-00001', generic_name: 'Amoxicillin', ends_on: '2099-01-10' }];

  it('keeps the alerts, medical notes and no-show marker and drops the name, number, gender, intake and appointment', () => {
    renderPage(
      <PatientStrip
        contextOnly
        patient={withAlerts}
        hubTab="visits"
        intake={null}
        onRecordIntake={() => undefined}
        appointment={{ id: 'a1', appointment_number: 'APT-00009' }}
        onOpenAppointment={() => undefined}
      />,
      route
    );
    for (const text of ['Allergies: Penicillin', 'Chronic conditions: Asthma', 'Current medications: Metformin', 'Medical notes: On warfarin', 'Repeated no-shows']) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.getByRole('region', { name: 'Clinical alerts' })).toBe(screen.getByTestId('patient-strip'));
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText('P-00001')).toBeNull();
    expect(screen.queryByText('Female')).toBeNull();
    expect(screen.queryByText('No intake')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps the incomplete marker, the running courses and the notice', () => {
    renderPage(
      <PatientStrip contextOnly patient={stripPatientOf({ ...PATIENT, date_of_birth: null })} onCourse={course} notice="This visit is Completed and read-only." />,
      route
    );
    expect(screen.getByText('Incomplete')).toBeInTheDocument();
    expect(screen.getByText('This visit is Completed and read-only.')).toBeInTheDocument();
    expect(screen.getByTestId('on-course-chip')).toBeInTheDocument();
  });

  it('draws nothing when there is no clinical context to keep', () => {
    renderPage(<PatientStrip contextOnly patient={stripPatientOf(PATIENT)} />, route);
    expect(screen.queryByTestId('patient-strip')).toBeNull();
  });

  it('is unchanged by default: the full strip names the patient and shows the intake line and appointment', () => {
    renderPage(<PatientStrip patient={withAlerts} hubTab="visits" intake={null} appointment={{ id: 'a1', appointment_number: 'APT-00009' }} />, route);
    expect(screen.getByRole('link', { name: 'Sara Ali' })).toBeInTheDocument();
    expect(screen.getByText('P-00001')).toBeInTheDocument();
    expect(screen.getByText('No intake')).toBeInTheDocument();
    expect(screen.getByText('APT-00009')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Patient' })).toBe(screen.getByTestId('patient-strip'));
  });
});
