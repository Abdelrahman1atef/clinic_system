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
