import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EncounterFindingsCard } from '../../../components/encounters/findings/EncounterFindingsCard';
import * as encountersApi from '../../../api/encounters';
import * as catalogApi from '../../../api/clinical-catalog';
import * as dentalApi from '../../../api/dental';
import { renderPage } from '../../render';
import { adminUser, assistantUser, doctorUser, makeApiError } from '../../mocks/api';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/clinical-catalog');
vi.mock('../../../api/dental');
vi.mock('../../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/encounters')>();
  return { ...actual, addDiagnosis: vi.fn(), updateDiagnosis: vi.fn(), findingSuggestions: vi.fn(async () => []) };
});
// The real picker draws the chart; here it only reports the teeth the test "picks".
vi.mock('../../../components/dental/picker/ToothPickerDialog', () => ({
  ToothPickerDialog: (p: { open: boolean; value: number[]; onConfirm: (teeth: number[]) => void }) =>
    p.open ? (
      <div role="dialog" aria-label="picker">
        <button type="button" onClick={() => p.onConfirm([3, 14])}>confirm-teeth</button>
      </div>
    ) : null,
}));

const finding = (over: Partial<encountersApi.Diagnosis> = {}): encountersApi.Diagnosis => ({
  id: 'd1', encounter_id: 'e1', patient_id: 'p1', kind: 'diagnosis', name: 'Pulpitis', name_ar: null, code: null, type: 'primary', certainty: 'confirmed',
  catalog_item_id: null, catalog_item: null, tooth_numbers: [], severity: null, description: null, notes: null, created_at: '', ...over,
});

const item = (over: Partial<catalogApi.CatalogItem> = {}): catalogApi.CatalogItem => ({
  id: 'c1', kind: 'diagnosis', code_system: 'icd10_cm', code: 'K04.01', name: 'Reversible pulpitis', name_ar: 'التهاب اللب القابل للعكس',
  synonyms: [], dental_condition: 'pulpitis', tooth_status: null, is_system: true, is_active: true, ...over,
});

const mockCatalogue = (items: catalogApi.CatalogItem[]) => {
  vi.mocked(catalogApi.list).mockImplementation(async ({ kind } = {}) => {
    const matched = items.filter((entry) => !kind || entry.kind === kind);
    return { items: matched, total: matched.length, page: 1, limit: 100 } as never;
  });
};

const baseEncounter = {
  id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-04', status: 'in_progress',
  patient: { id: 'p1', patient_number: 'P-1', first_name: 'Sara', last_name: 'Ali', date_of_birth: null, gender: 'female', phone: '+966500000001', alerts: {} },
} as unknown as encountersApi.EncounterDetail;

interface HarnessProps {
  initial?: encountersApi.Diagnosis[];
  status?: encountersApi.EncounterStatus;
  onRemove?: (f: encountersApi.Diagnosis) => void;
  onChronicSaved?: () => void;
  /** 051: the kinds the card holds, its title and its search box's name. */
  kinds?: encountersApi.FindingKind[];
  title?: string;
  searchLabel?: string;
}

function Harness({ initial = [], status = 'in_progress', onRemove = () => undefined, onChronicSaved, kinds, title, searchLabel }: HarnessProps) {
  const [diagnoses, setDiagnoses] = useState(initial);
  return (
    <EncounterFindingsCard
      encounter={{ ...baseEncounter, status, diagnoses }}
      onChange={(update) => setDiagnoses(update)}
      onRemove={onRemove}
      onChronicSaved={onChronicSaved}
      kinds={kinds}
      title={title}
      searchLabel={searchLabel}
    />
  );
}

const renderCard = (props: HarnessProps = {}, user: typeof adminUser = doctorUser) => renderPage(<Harness {...props} />, { user });

const openManager = async (user: ReturnType<typeof userEvent.setup>) => {
  const existing = screen.queryByRole('dialog');
  if (existing) return within(existing);
  const card = document.querySelector('[data-section="findings"]') as HTMLElement;
  await user.click(within(card).getByRole('button', { name: /^(Manage|Add)$/ }));
  return within(await screen.findByRole('dialog'));
};

const focusSearch = async (user: ReturnType<typeof userEvent.setup>, label = 'Search findings') => {
  const manager = await openManager(user);
  const search = manager.getByRole('combobox', { name: label });
  await user.click(search);
  return search;
};

describe('<EncounterFindingsCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.list).mockReset().mockResolvedValue({ items: [], total: 0, page: 1, limit: 100 });
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.list).mockReset().mockResolvedValue({ items: [], total: 0, page: 1, limit: 100 });
    vi.mocked(encountersApi.addDiagnosis).mockReset();
    vi.mocked(encountersApi.updateDiagnosis).mockReset();
    vi.mocked(dentalApi.getChart).mockReset();
    vi.mocked(dentalApi.initChart).mockReset();
    vi.mocked(dentalApi.listTeeth).mockReset();
    vi.mocked(dentalApi.addConditionsBulk).mockReset();
    vi.mocked(dentalApi.setStatusBulk).mockReset();
  });

  describe('search and picking (US1)', () => {
    it('selects the sole available filter and hides All', async () => {
      const user = userEvent.setup();
      renderCard({ kinds: ['diagnosis'], title: 'Diagnosis' });
      const manager = await openManager(userEvent.setup());
      expect(manager.queryByRole('radiogroup', { name: 'Diagnosis' })).toBeNull();
      expect(manager.queryByRole('radio', { name: 'All' })).toBeNull();
    });

    it('offers All when multiple filters are available', async () => {
      const user = userEvent.setup();
      renderCard({ kinds: ['symptom', 'sign'] });
      expect((await openManager(userEvent.setup())).getByRole('radio', { name: 'All', checked: true })).toBeInTheDocument();
    });

    it('shows the clinic catalogue checklist in the management dialog', async () => {
      mockCatalogue([item()]);
      const user = userEvent.setup();
      renderCard();
      const manager = await openManager(user);
      expect(await manager.findByRole('checkbox', { name: /Reversible pulpitis/ })).toBeInTheDocument();
      expect(catalogApi.list).toHaveBeenCalledWith(expect.objectContaining({ kind: 'diagnosis', page: 1, limit: 100 }));
    });

    it('lists results for a query with the code, the name and the name in the other language', async () => {
      vi.mocked(catalogApi.search).mockResolvedValue([item({ code: 'K02.52', name: 'Caries into dentin', name_ar: 'تسوس يصل إلى العاج' })]);
      const user = userEvent.setup();
      renderCard();
      const search = await focusSearch(user);
      await user.type(search, 'k02');
      const option = await screen.findByRole('option', { name: /Caries into dentin/ });
      expect(within(option).getByText('K02.52')).toBeInTheDocument();
      expect(within(option).queryByText('تسوس يصل إلى العاج')).toBeNull();
      expect(catalogApi.search).toHaveBeenLastCalledWith('k02', undefined);
    });

    it('adds the picked entry as a diagnosis — the first one starts as Primary', async () => {
      mockCatalogue([item()]);
      vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(finding({ id: 'd9', name: 'Reversible pulpitis', code: 'K04.01', catalog_item_id: 'c1' }));
      const user = userEvent.setup();
      renderCard();
      const manager = await openManager(user);
      await user.click(await manager.findByRole('checkbox', { name: /Reversible pulpitis/ }));
      await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', { kind: 'diagnosis', catalog_item_id: 'c1', type: 'primary' }));
      const diagnosisRow = document.querySelector('[data-kind="diagnosis"]') as HTMLElement;
      expect(within(diagnosisRow).getByText('Reversible pulpitis')).toBeInTheDocument();
    });

    it('sends no role for the second diagnosis (the server makes it secondary)', async () => {
      mockCatalogue([item({ id: 'c2', code: 'K02.52', name: 'Caries' })]);
      vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(finding({ id: 'd2', type: 'secondary', name: 'Caries' }));
      const user = userEvent.setup();
      renderCard({ initial: [finding()] });
      await user.click(await (await openManager(user)).findByRole('checkbox', { name: /Caries/ }));
      await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', { kind: 'diagnosis', catalog_item_id: 'c2' }));
    });

    it('tags a result already on the visit', async () => {
      mockCatalogue([item()]);
      const user = userEvent.setup();
      renderCard({ initial: [finding({ name: 'Reversible pulpitis', catalog_item_id: 'c1' })] });
      const manager = await openManager(user);
      const checkbox = await manager.findByRole('checkbox', { name: /Reversible pulpitis/ });
      expect(checkbox).toBeChecked();
      expect(checkbox).toBeDisabled();
    });

    it('offers the typed text as a free-text finding and opens the dialog with it', async () => {
      const user = userEvent.setup();
      renderCard();
      const search = await focusSearch(user);
      await user.type(search, 'Odd swelling');
      await user.click(await screen.findByRole('option', { name: 'Add "Odd swelling" as free text' }));
      const dialogs = await screen.findAllByRole('dialog');
      const dialog = dialogs[dialogs.length - 1];
      expect(within(dialog).getByLabelText(/^Name \(English\)/)).toHaveValue('Odd swelling');
    });

    it('changes the role and keeps the server row', async () => {
      vi.mocked(encountersApi.updateDiagnosis).mockImplementation(async (_id, input) => finding({ ...input } as Partial<encountersApi.Diagnosis>));
      const user = userEvent.setup();
      renderCard({ initial: [finding()] });
      await user.click(await screen.findByRole('radio', { name: 'Secondary' }));
      await waitFor(() => expect(encountersApi.updateDiagnosis).toHaveBeenCalledWith('d1', { type: 'secondary' }));
      await waitFor(() => expect(screen.getByRole('radio', { name: 'Suspected' })).toBeEnabled());
      await user.click(screen.getByRole('radio', { name: 'Suspected' }));
      await waitFor(() => expect(encountersApi.updateDiagnosis).toHaveBeenCalledWith('d1', { certainty: 'suspected' }));
      await waitFor(() => expect(screen.getByRole('radio', { name: 'Suspected' })).toHaveAttribute('aria-checked', 'true'));
    });

    it('rolls a refused change back and shows the server message', async () => {
      vi.mocked(encountersApi.updateDiagnosis).mockRejectedValue(makeApiError(409, 'The visit is not editable'));
      const user = userEvent.setup();
      renderCard({ initial: [finding()] });
      await user.click(await screen.findByRole('radio', { name: 'Secondary' }));
      expect(await screen.findByText('The visit is not editable')).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Primary' })).toHaveAttribute('aria-checked', 'true');
    });

    it('is read-only on a closed visit: badges, no search and no controls', async () => {
      renderCard({ status: 'completed', initial: [finding({ certainty: 'provisional' })] });
      expect(await screen.findByText('Pulpitis')).toBeInTheDocument();
      expect(screen.getByText('Provisional')).toBeInTheDocument();
      expect(screen.queryByRole('combobox')).toBeNull();
      expect(screen.queryByRole('radio')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    });

    it('asks the page to remove a finding', async () => {
      const onRemove = vi.fn();
      const user = userEvent.setup();
      renderCard({ initial: [finding()], onRemove });
      await user.click(await screen.findByRole('button', { name: 'Delete' }));
      expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1' }));
    });
  });

  describe('kinds (US2)', () => {
    it('puts a symptom pick in the Symptoms group, without role or certainty', async () => {
      mockCatalogue([item({ id: 's1', kind: 'symptom', code: null, name: 'Toothache', dental_condition: null })]);
      vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(finding({ id: 'd5', kind: 'symptom', type: null, certainty: null, name: 'Toothache' }));
      const user = userEvent.setup();
      renderCard();
      const manager = await openManager(user);
      await user.click(manager.getByRole('radio', { name: 'Symptom' }));
      await user.click(await manager.findByRole('checkbox', { name: /Toothache/ }));
      await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', { kind: 'symptom', catalog_item_id: 's1' }));
      const group = (await screen.findByRole('heading', { name: 'Symptoms' })).closest('section') as HTMLElement;
      expect(within(group).getByText('Toothache')).toBeInTheDocument();
      expect(within(group).queryByRole('radio')).toBeNull();
    });

    it('shows the chronic hint when a chronic condition is typed, and reports a saved one', async () => {
      const onChronicSaved = vi.fn();
      vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(finding({ id: 'd7', kind: 'chronic_condition', type: null, certainty: null, name: 'Hypertension' }));
      const user = userEvent.setup();
      renderCard({ onChronicSaved });
      await user.click((await openManager(user)).getByRole('radio', { name: 'Chronic condition' }));
      const search = await focusSearch(user);
      await user.type(search, 'Hypertension');
      await user.click(await screen.findByRole('option', { name: 'Add "Hypertension" as free text' }));
      const dialogs = await screen.findAllByRole('dialog');
      const dialog = dialogs[dialogs.length - 1];
      expect(within(dialog).getByText("It will also be added to the patient's chronic conditions.")).toBeInTheDocument();
      expect(within(dialog).queryByRole('radio', { name: 'Primary' })).toBeNull();
      await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', expect.objectContaining({ kind: 'chronic_condition', name: 'Hypertension' })));
      await waitFor(() => expect(onChronicSaved).toHaveBeenCalledTimes(1));
    });

    it('does not report a chronic save for a symptom', async () => {
      const onChronicSaved = vi.fn();
      mockCatalogue([item({ id: 's1', kind: 'symptom', code: null, name: 'Toothache', dental_condition: null })]);
      vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(finding({ id: 'd5', kind: 'symptom', type: null, certainty: null, name: 'Toothache' }));
      const user = userEvent.setup();
      renderCard({ onChronicSaved });
      const manager = await openManager(user);
      await user.click(manager.getByRole('radio', { name: 'Symptom' }));
      await user.click(await manager.findByRole('checkbox', { name: /Toothache/ }));
      await screen.findByRole('heading', { name: 'Symptoms' });
      expect(onChronicSaved).not.toHaveBeenCalled();
    });

    it('offers an assistant only symptoms and signs, and no controls on a doctor diagnosis', async () => {
      mockCatalogue(['symptom', 'sign'].map((kind) => item({ id: `x-${kind}`, kind: kind as encountersApi.FindingKind, code: null, name: `Entry ${kind}` })));
      const user = userEvent.setup();
      renderCard({ initial: [finding(), finding({ id: 'd2', kind: 'symptom', type: null, certainty: null, name: 'Pain' })] }, assistantUser);
      const manager = await openManager(user);
      expect(manager.getByRole('radio', { name: 'All' })).toBeInTheDocument();
      expect(manager.getByRole('radio', { name: 'Symptom' })).toBeInTheDocument();
      expect(manager.getByRole('radio', { name: 'Sign' })).toBeInTheDocument();
      expect(manager.queryByRole('radio', { name: 'Diagnosis' })).toBeNull();
      expect(manager.queryByRole('radio', { name: 'Chronic condition' })).toBeNull();
      // The doctor's diagnosis shows as badges; only the symptom row has Edit/Delete.
      const diagnosisRow = document.querySelector('[data-kind="diagnosis"]') as HTMLElement;
      expect(within(diagnosisRow).queryByRole('button')).toBeNull();
      const symptomRow = document.querySelector('[data-kind="symptom"]') as HTMLElement;
      expect(within(symptomRow).getByRole('button', { name: 'Edit' })).toBeInTheDocument();
      // "All" for an assistant searches the two kinds it may record.
      await focusSearch(user);
      expect(await manager.findByRole('checkbox', { name: /Entry symptom/ })).toBeInTheDocument();
      expect(catalogApi.list).toHaveBeenCalledWith(expect.objectContaining({ kind: 'symptom' }));
      expect(catalogApi.list).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sign' }));
      expect(catalogApi.list).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'diagnosis' }));
    });

    it('shows nothing to write with when the user holds neither grant', async () => {
      renderCard({ initial: [finding()] }, { ...assistantUser, permissions: ['encounters:read'] });
      expect(await screen.findByText('Pulpitis')).toBeInTheDocument();
      expect(screen.queryByRole('combobox')).toBeNull();
    });
  });

  describe('teeth and Add to chart (US3)', () => {
    const chartUser = { ...doctorUser, permissions: [...doctorUser.permissions, 'dental_chart:read', 'dental_chart:write'] };
    const mapped = () => finding({ id: 'd3', name: 'Caries', catalog_item_id: 'c1', catalog_item: { dental_condition: 'caries', tooth_status: null }, tooth_numbers: [3, 14] });

    it('saves the teeth picked on the chart and shows chips in the notation', async () => {
      vi.mocked(encountersApi.updateDiagnosis).mockImplementation(async (_id, input) => finding({ ...input } as Partial<encountersApi.Diagnosis>));
      const user = userEvent.setup();
      renderCard({ initial: [finding()] });
      await user.click(await screen.findByRole('button', { name: 'Pick on chart' }));
      await user.click(await screen.findByRole('button', { name: 'confirm-teeth' }));
      await waitFor(() => expect(encountersApi.updateDiagnosis).toHaveBeenCalledWith('d1', { tooth_numbers: [3, 14] }));
      expect((await screen.findAllByTestId('finding-tooth')).map((c) => c.textContent)).toEqual(['3', '14']);
    });

    it('adds a mapped finding to the chart and then shows Added to chart', async () => {
      vi.mocked(dentalApi.getChart).mockResolvedValue({ id: 'ch1' } as never);
      vi.mocked(dentalApi.listTeeth).mockResolvedValue([{ id: 't3', tooth_number: 3 }, { id: 't14', tooth_number: 14 }] as never);
      vi.mocked(dentalApi.addConditionsBulk).mockResolvedValue([]);
      const user = userEvent.setup();
      renderCard({ initial: [mapped()] }, chartUser);
      await user.click(await screen.findByRole('button', { name: 'Add to chart' }));
      await waitFor(() =>
        expect(dentalApi.addConditionsBulk).toHaveBeenCalledWith('ch1', { tooth_ids: ['t3', 't14'], condition: 'caries', severity: 'moderate', encounter_id: 'e1' }),
      );
      expect(await screen.findByText('Added to chart')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add to chart' })).toBeNull();
    });

    it('names the missing teeth in the notation and sends nothing when the chart lacks them', async () => {
      vi.mocked(dentalApi.getChart).mockResolvedValue({ id: 'ch1' } as never);
      vi.mocked(dentalApi.listTeeth).mockResolvedValue([{ id: 't3', tooth_number: 3 }] as never);
      const user = userEvent.setup();
      renderCard({ initial: [mapped()] }, chartUser);
      await user.click(await screen.findByRole('button', { name: 'Add to chart' }));
      expect(await screen.findByText('These teeth are not on the chart: 14')).toBeInTheDocument();
      expect(dentalApi.addConditionsBulk).not.toHaveBeenCalled();
    });

    it.each([
      ['without dental_chart:write', doctorUser, mapped(), 'in_progress'],
      ['without teeth', chartUser, finding({ id: 'd4', catalog_item: { dental_condition: 'caries', tooth_status: null } }), 'in_progress'],
      ['without a chart mapping', chartUser, finding({ id: 'd5', tooth_numbers: [3] }), 'in_progress'],
      ['on a closed visit', chartUser, mapped(), 'completed'],
    ] as const)('hides Add to chart %s', async (_label, user, row, status) => {
      renderCard({ initial: [row], status }, user);
      await screen.findByText(row.name);
      expect(screen.queryByRole('button', { name: 'Add to chart' })).toBeNull();
    });
  });

  /** 051 (MVP v1.49 §9 rule 16; spec FR-006): the *Diagnosis* section shows two cards of this one, each limited to its kinds. */
  describe('kinds prop (051)', () => {
    const mixed = () => [
      finding(),
      finding({ id: 'd2', kind: 'symptom', name: 'Toothache', type: null, certainty: null }),
      finding({ id: 'd3', kind: 'chronic_condition', name: 'Diabetes', type: null, certainty: null }),
    ];
    const signs: encountersApi.FindingKind[] = ['symptom', 'sign'];
    const diagnoses: encountersApi.FindingKind[] = ['diagnosis', 'chronic_condition'];

    it('lists only its kinds, under its own title and search name', async () => {
      const user = userEvent.setup();
      vi.mocked(catalogApi.list).mockResolvedValue({ items: [item({ id: 's1', kind: 'symptom', name: 'Toothache' })], total: 1, page: 1, limit: 100 });
      renderCard({ initial: mixed(), kinds: signs, title: 'Signs and symptoms', searchLabel: 'Search signs and symptoms' });
      await openFindingManager(user);
      expect((await within(screen.getByRole('dialog', { name: 'Signs and symptoms' }).parentElement ?? document.body).findAllByText('Toothache')).length).toBeGreaterThan(0);
      expect(screen.queryByText('Pulpitis')).toBeNull();
      expect(screen.queryByText('Diabetes')).toBeNull();
      expect(screen.getByText('Signs and symptoms')).toBeInTheDocument();
      const manager = await openManager(userEvent.setup());
      expect(manager.getByRole('combobox', { name: 'Search signs and symptoms' })).toBeInTheDocument();
      expect(manager.queryByRole('radio', { name: 'Diagnosis' })).toBeNull();
      expect(manager.getByRole('radio', { name: 'Symptom' })).toBeInTheDocument();
    });

    it('searches its kinds only, one request per kind when all are chosen', async () => {
      const user = userEvent.setup();
      vi.mocked(catalogApi.list).mockResolvedValue({ items: [item()], total: 1, page: 1, limit: 100 });
      renderCard({ kinds: diagnoses, searchLabel: 'Search diagnoses' });
      await user.click((await openManager(user)).getByRole('combobox', { name: 'Search diagnoses' }));
      await waitFor(() => expect(catalogApi.list).toHaveBeenCalledWith(expect.objectContaining({ kind: 'diagnosis' })));
      expect(catalogApi.list).toHaveBeenCalledWith(expect.objectContaining({ kind: 'chronic_condition' }));
      expect(catalogApi.list).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'symptom' }));
    });

    it('records typed text as the card’s first kind — a symptom on the signs card, a diagnosis on the diagnosis card', async () => {
      const user = userEvent.setup();
      const { unmount } = renderCard({ kinds: signs, searchLabel: 'Search signs and symptoms' });
      await user.type(await focusSearch(user, 'Search signs and symptoms'), 'Throbbing');
      await user.click(await screen.findByRole('option', { name: 'Add "Throbbing" as free text' }));
      expect((await screen.findAllByRole('dialog')).at(-1)).toHaveTextContent('Add: Symptom');
      unmount();

      renderCard({ kinds: diagnoses, searchLabel: 'Search diagnoses' });
      await user.type(await focusSearch(user, 'Search diagnoses'), 'Abscess');
      await user.click(await screen.findByRole('option', { name: 'Add "Abscess" as free text' }));
      expect((await screen.findAllByRole('dialog')).at(-1)).toHaveTextContent('Add: Diagnosis');
    });

    it('gives an assistant a writable signs card and a read-only diagnosis card', async () => {
      const { unmount } = renderCard({ initial: mixed(), kinds: signs, searchLabel: 'Search signs and symptoms' }, assistantUser);
      expect((await openManager(userEvent.setup())).getByRole('combobox', { name: 'Search signs and symptoms' })).toBeInTheDocument();
      unmount();
      renderCard({ initial: mixed(), kinds: diagnoses, searchLabel: 'Search diagnoses' }, assistantUser);
      expect(await screen.findByText('Pulpitis')).toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: 'Search diagnoses' })).toBeNull();
    });
  });
});
