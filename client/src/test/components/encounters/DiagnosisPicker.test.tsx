import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DiagnosisPicker, autoPickDiagnosis, type DiagnosisPickerProps } from '../../../components/encounters/DiagnosisPicker';
import * as encountersApi from '../../../api/encounters';
import * as catalogApi from '../../../api/clinical-catalog';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/clinical-catalog');
vi.mock('../../../api/encounters', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/encounters')>()), addDiagnosis: vi.fn() }));

const dx = (id: string, teeth: number[], over: Partial<encountersApi.Diagnosis> = {}): encountersApi.Diagnosis => ({
  id, encounter_id: 'e1', patient_id: 'p1', kind: 'diagnosis', name: `Diagnosis ${id}`, name_ar: `تشخيص ${id}`, code: null, type: 'secondary', certainty: 'confirmed',
  catalog_item_id: null, catalog_item: null, tooth_numbers: teeth, severity: null, description: null, notes: null, created_at: '', ...over,
});

const earlier = (id: string, teeth: number[]): encountersApi.EarlierDiagnosis => ({
  id, code: 'K04.02', name: `Earlier ${id}`, name_ar: null, tooth_numbers: teeth, encounter_id: 'e0', encounter_number: 'ENC-00007', encounter_date: '2026-10-01T00:00:00.000Z',
});

function Harness(props: Partial<DiagnosisPickerProps> & { initial?: string }) {
  const { initial = '', ...rest } = props;
  const [value, setValue] = useState(initial);
  return (
    <DiagnosisPicker
      encounterId="e1"
      visitDiagnoses={[]}
      earlierDiagnoses={[]}
      value={value}
      onChange={setValue}
      required={false}
      canAdd
      onAdded={vi.fn()}
      {...rest}
    />
  );
}

/** 051 (MVP v1.49 §9 rule 26; spec FR-015): *For diagnosis* on the service form. */
describe('autoPickDiagnosis (051)', () => {
  it("picks the diagnosis whose teeth include the service's tooth — this visit's before an earlier one", () => {
    expect(autoPickDiagnosis([dx('a', [3]), dx('b', [30])], [earlier('c', [30])], 30)).toBe('b');
    expect(autoPickDiagnosis([dx('a', [3])], [earlier('c', [30])], 30)).toBe('c');
  });

  it("else this visit's only diagnosis, else the only one offered, else none", () => {
    expect(autoPickDiagnosis([dx('a', [])], [earlier('c', [])], 14)).toBe('a');
    expect(autoPickDiagnosis([], [earlier('c', [])], null)).toBe('c');
    expect(autoPickDiagnosis([dx('a', []), dx('b', [])], [], null)).toBe('');
    expect(autoPickDiagnosis([], [], 14)).toBe('');
  });
});

describe('<DiagnosisPicker> (051)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.addDiagnosis).mockReset();
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
  });

  it("lists this visit's diagnoses first, then the earlier visits' under their own heading", () => {
    renderPage(<Harness visitDiagnoses={[dx('a', [30], { code: 'K04.5' })]} earlierDiagnoses={[earlier('c', [30])]} />);
    const select = screen.getByLabelText(/^For diagnosis/);
    const groups = within(select).getAllByRole('group').map((g) => g.getAttribute('label'));
    expect(groups).toEqual(['This visit', 'Earlier visits']);
    expect(within(select).getByRole('option', { name: /^K04\.5 · Diagnosis a · 30$/ })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: /Earlier c · 30 — ENC-00007/ })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: 'No diagnosis' })).toBeInTheDocument();
    // This visit has a diagnosis: no reminder.
    expect(screen.queryByTestId('diagnosis-reminder')).toBeNull();
  });

  it('names a diagnosis in Arabic for an Arabic reader', async () => {
    await switchLanguage('ar');
    // The API localizes diagnosis.name for the current reader before returning it.
    renderPage(<Harness visitDiagnoses={[dx('a', [], { name: 'تشخيص a' })]} />);
    expect(within(screen.getByLabelText(/^للتشخيص/)).getByRole('option', { name: 'تشخيص a' })).toBeInTheDocument();
  });

  it('with no diagnosis on this visit: the reminder, Open Diagnosis and an inline Add diagnosis — a warning when required', async () => {
    const user = userEvent.setup();
    const onOpenDiagnosis = vi.fn();
    const { unmount } = renderPage(<Harness onOpenDiagnosis={onOpenDiagnosis} />);
    const reminder = within(screen.getByTestId('diagnosis-reminder'));
    expect(reminder.getByText(/This visit has no diagnosis yet/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^For diagnosis/)).toBeNull();
    await user.click(reminder.getByRole('button', { name: 'Open Diagnosis' }));
    expect(onOpenDiagnosis).toHaveBeenCalledTimes(1);
    expect(reminder.getByRole('combobox', { name: 'Add diagnosis' })).toBeInTheDocument();
    unmount();

    renderPage(<Harness required error="Choose the diagnosis this service treats" />);
    expect(screen.getByText(/Record a diagnosis first/)).toBeInTheDocument();
    expect(screen.getByText('Choose the diagnosis this service treats')).toBeInTheDocument();
  });

  it('records a catalogue diagnosis in place — Primary as the visit’s first — and picks it', async () => {
    const user = userEvent.setup();
    const onAdded = vi.fn();
    vi.mocked(catalogApi.mostUsed).mockResolvedValue([
      { id: 'cat1', kind: 'diagnosis', code_system: 'icd10_cm', code: 'K04.7', name: 'Periapical abscess', name_ar: 'خراج حول الذروة', synonyms: [], dental_condition: null, tooth_status: null, is_system: true, is_active: true },
    ]);
    vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(dx('new', [], { name: 'Periapical abscess', code: 'K04.7', type: 'primary' }));
    function Wrapper() {
      const [visit, setVisit] = useState<encountersApi.Diagnosis[]>([]);
      return <Harness visitDiagnoses={visit} onAdded={(d) => { onAdded(d); setVisit((v) => [...v, d]); }} />;
    }
    renderPage(<Wrapper />);
    await user.click(screen.getByRole('combobox', { name: 'Add diagnosis' }));
    await user.click(await screen.findByRole('option', { name: /Periapical abscess/ }));
    await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', { catalog_item_id: 'cat1', kind: 'diagnosis', type: 'primary' }));
    expect(catalogApi.mostUsed).toHaveBeenCalledWith('diagnosis');
    expect(onAdded).toHaveBeenCalledTimes(1);
    expect(await screen.findByLabelText(/^For diagnosis/)).toHaveValue('new');
  });

  it('offers no inline add without Encounters Update', () => {
    renderPage(<Harness canAdd={false} />);
    expect(screen.queryByRole('combobox', { name: 'Add diagnosis' })).toBeNull();
  });

  it('keeps an edited service’s link that is no longer offered', () => {
    renderPage(
      <Harness
        visitDiagnoses={[dx('a', [])]}
        current={{ id: 'gone', code: 'K05.1', name: 'Gingivitis', name_ar: null, encounter_id: 'e-cancelled' }}
        initial="gone"
      />
    );
    expect(screen.getByLabelText(/^For diagnosis/)).toHaveValue('gone');
  });
});
