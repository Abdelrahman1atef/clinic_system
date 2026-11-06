import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { PatientHubHeader } from '../../../../components/patients/hub/PatientHubHeader';
import { renderPage } from '../../../render';
import { switchLanguage } from '../../../setup';
import { PATIENT, summaryFor } from './fixtures';

vi.mock('../../../../api/images', () => ({ fetchImage: vi.fn() }));

/**
 * The tester's note of 2026-11-05 (*clearer alerts on the patient page*): the clinical alerts had one look - every chip red, cut to 280 px - so an allergy
 * and "takes vitamins" read alike and a long allergy list was cut. Now an allergy is red and the rest amber (the icon and the label carry the meaning too),
 * the full header shows every item on as many lines as it needs, and the alerts have a row of their own that screen readers name.
 */
const ALLERGIES = ['Penicillin (rash and swelling)', 'Latex', 'Ibuprofen', 'Local anaesthetic with adrenaline'];
const patientWith = (over: Record<string, unknown> = {}) => ({ ...PATIENT, ...over }) as typeof PATIENT;

const renderHeader = (patient = PATIENT, condensed = false) =>
  renderPage(
    <PatientHubHeader
      summary={summaryFor({ patient, coverage: null })}
      actions={[]}
      condensed={condensed}
      onOpenAppointment={vi.fn()}
      onOpenPerio={vi.fn()}
      onOpenCoverage={vi.fn()}
    />,
    { route: '/patients/p1', path: '/patients/:id' }
  );

describe('<PatientHubHeader> — the clinical alerts', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });
  afterEach(async () => {
    await switchLanguage('en');
  });

  it('puts the alerts in one named group, red for an allergy and amber for everything else', () => {
    renderHeader(
      patientWith({ allergies: ALLERGIES, chronic_conditions: ['Diabetes'], current_medications: ['Warfarin'], medical_notes: 'Needs antibiotic cover', no_show_flag: true })
    );
    const group = screen.getByRole('group', { name: 'Patient alerts' });
    const tone = (label: RegExp) => within(group).getByRole('button', { name: label }).getAttribute('data-tone');
    expect(tone(/^Allergies/)).toBe('danger');
    expect(tone(/^Chronic conditions/)).toBe('warning');
    expect(tone(/^Current medications/)).toBe('warning');
    expect(tone(/^Medical notes/)).toBe('warning');
    expect(tone(/^Repeated no-shows/)).toBe('warning');
    // the tone's colours stand alone: a neutral background beside them would win or lose by stylesheet order (the allergy chip showed white)
    const allergy = within(group).getByRole('button', { name: /^Allergies/ }).className;
    expect(allergy).toMatch(/bg-danger-bg/);
    expect(allergy).not.toMatch(/bg-surface/);
    const chronic = within(group).getByRole('button', { name: /^Chronic conditions/ }).className;
    expect(chronic).toMatch(/bg-warning-bg/);
    expect(chronic).not.toMatch(/bg-surface/);
  });

  it('shows every allergy in full in the full header - wrapped, not cut', () => {
    renderHeader(patientWith({ allergies: ALLERGIES }));
    const chip = within(screen.getByRole('group', { name: 'Patient alerts' })).getByRole('button', { name: /^Allergies/ });
    expect(chip).toHaveTextContent(ALLERGIES.join(', '));
    expect(chip.className).toMatch(/whitespace-normal/);
    expect(chip.querySelector('.truncate')).toBeNull();
  });

  it('keeps the one-line header to one line: the same chips are cut to fit, and the group is still named', () => {
    renderHeader(patientWith({ allergies: ALLERGIES }), true);
    const chip = within(screen.getByRole('group', { name: 'Patient alerts' })).getByRole('button', { name: /^Allergies/ });
    expect(chip.querySelector('.truncate')).not.toBeNull();
    expect(chip.className).not.toMatch(/whitespace-normal/);
  });

  it('has no alerts group for a patient with nothing to warn about', () => {
    renderHeader(patientWith({ allergies: [], chronic_conditions: [], current_medications: [], medical_notes: null, no_show_flag: false }));
    expect(screen.queryByRole('group', { name: 'Patient alerts' })).not.toBeInTheDocument();
  });

  it('names the group in Arabic', async () => {
    await switchLanguage('ar');
    renderHeader(patientWith({ allergies: ['البنسلين'] }));
    expect(screen.getByRole('group', { name: 'تنبيهات المريض' })).toHaveTextContent('البنسلين');
  });

  // the same override bug as the allergy chip: the expired card's red was a class stacked on the chip's neutral colours
  it.each([
    ['expired', 'bg-danger-bg'],
    ['expiring', 'bg-warning-bg'],
  ] as const)('shows a %s insurance card in the tone of its status, with no neutral background beside it', (status, expected) => {
    renderPage(
      <PatientHubHeader
        summary={summaryFor({
          patient: PATIENT,
          coverage: { file_type: 'insured', discount_pct: null, insurance_company: { id: 'c1', name: 'Bupa', name_ar: null }, card_expiry: '2026-09-30', status } as never,
        })}
        actions={[]}
        onOpenAppointment={vi.fn()}
        onOpenPerio={vi.fn()}
        onOpenCoverage={vi.fn()}
      />,
      { route: '/patients/p1', path: '/patients/:id' }
    );
    const chip = screen.getByRole('button', { name: /^File type/ });
    expect(chip.className).toMatch(new RegExp(expected));
    expect(chip.className).not.toMatch(/bg-surface/);
  });
});
