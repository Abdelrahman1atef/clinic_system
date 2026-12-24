import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as encountersApi from '../../../api/encounters';
import { FindingRow } from '../../../components/encounters/findings/FindingRow';
import { NextStepsPanel } from '../../../components/encounters/NextStepsPanel';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

const finding = (over: Partial<encountersApi.Diagnosis> = {}): encountersApi.Diagnosis => ({
  id: 'd1', encounter_id: 'e1', patient_id: 'p1', kind: 'diagnosis', name: 'Periapical abscess', name_ar: null, code: 'K04.7', type: 'primary', certainty: 'confirmed',
  catalog_item_id: null, catalog_item: null, tooth_numbers: [], severity: null, description: null, notes: null, created_at: '', ...over,
});

const row = (props: Partial<Parameters<typeof FindingRow>[0]> = {}) => (
  <ul>
    <FindingRow
      finding={finding()}
      editable={false}
      saving={false}
      canAddToChart={false}
      addingToChart={false}
      addedToChart={false}
      onRole={() => undefined}
      onCertainty={() => undefined}
      onPickTeeth={() => undefined}
      onAddToChart={() => undefined}
      onEdit={() => undefined}
      onRemove={() => undefined}
      {...props}
    />
  </ul>
);

/** 053 (MVP v1.51 §9 rules 16 and 21): *Prescribe* on a diagnosis row, *Print prescription* in Next steps. */
describe('prescribing from the visit', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('offers Prescribe on a diagnosis row when given, even to a reader who cannot edit the finding', async () => {
    const onPrescribe = vi.fn();
    renderPage(row({ onPrescribe }));
    await userEvent.click(screen.getByRole('button', { name: 'Prescribe' }));
    expect(onPrescribe).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });

  // #451: a recorder with no name is an object like any other, so the check has to be on the name.
  it('says who recorded a finding, and nothing at all when that person has no name', () => {
    const { unmount } = renderPage(row({ finding: finding({ recorder: { id: 'u1', first_name: 'Dina', last_name: 'Doctor' } }) }));
    expect(screen.getByTestId('finding-recorder')).toHaveTextContent('Dina Doctor');
    unmount();
    renderPage(row({ finding: finding({ recorder: { id: 'u1', first_name: '', last_name: '' } }) }));
    expect(screen.queryByTestId('finding-recorder')).not.toBeInTheDocument();
  });

  it('has no Prescribe without the action (no grant, closed visit, other kinds)', () => {
    renderPage(row({ editable: true, finding: finding({ kind: 'symptom', type: null, certainty: null }) }));
    expect(screen.queryByRole('button', { name: 'Prescribe' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });

  it('offers Print prescription in Next steps when the visit has an issued prescription', async () => {
    const onPrintPrescription = vi.fn();
    renderPage(<NextStepsPanel reportMenu={null} onDismiss={() => undefined} onPrintPrescription={onPrintPrescription} />);
    await userEvent.click(screen.getByRole('button', { name: 'Print prescription' }));
    expect(onPrintPrescription).toHaveBeenCalled();
    renderPage(<NextStepsPanel reportMenu={null} onDismiss={() => undefined} />);
    expect(screen.getAllByRole('button', { name: 'Print prescription' })).toHaveLength(1);
  });
});
