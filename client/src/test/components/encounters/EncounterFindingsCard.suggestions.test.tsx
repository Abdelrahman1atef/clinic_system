import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EncounterFindingsCard } from '../../../components/encounters/findings/EncounterFindingsCard';
import * as encountersApi from '../../../api/encounters';
import * as catalogApi from '../../../api/clinical-catalog';
import { renderPage } from '../../render';
import { adminUser, assistantUser, doctorUser, makeApiError } from '../../mocks/api';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/clinical-catalog');
vi.mock('../../../api/dental');
vi.mock('../../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/encounters')>();
  return { ...actual, addDiagnosis: vi.fn(), updateDiagnosis: vi.fn(), findingSuggestions: vi.fn(), dismissFindingSuggestion: vi.fn() };
});

const charting = { ...doctorUser, permissions: [...doctorUser.permissions, 'dental_chart:read', 'dental_chart:write'], scopes: { ...doctorUser.scopes, 'dental_chart:read': 'all', 'dental_chart:write': 'all' } };

const suggestion = (over: Partial<encountersApi.FindingSuggestion> = {}): encountersApi.FindingSuggestion => ({
  rule_key: 'caries_dentin_pit',
  tooth_number: 3,
  catalog_item: { id: 'c52', code: 'K02.52', name: 'Dental caries on pit and fissure surface penetrating into dentin', name_ar: 'تسوس الأسنان على سطح الحفر والشقوق، يخترق العاج', kind: 'diagnosis' },
  ...over,
});

const finding = (over: Partial<encountersApi.Diagnosis> = {}): encountersApi.Diagnosis => ({
  id: 'd1', encounter_id: 'e1', patient_id: 'p1', kind: 'diagnosis', name: 'Caries', name_ar: null, code: 'K02.52', type: 'primary', certainty: 'confirmed',
  catalog_item_id: 'c52', catalog_item: null, tooth_numbers: [3], severity: null, description: null, notes: null, created_at: '', ...over,
});

const baseEncounter = {
  id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-04', status: 'in_progress',
  patient: { id: 'p1', patient_number: 'P-1', first_name: 'Sara', last_name: 'Ali', date_of_birth: null, gender: 'female', phone: '+966500000001', alerts: {} },
} as unknown as encountersApi.EncounterDetail;

function Harness({ initial = [], status = 'in_progress' }: { initial?: encountersApi.Diagnosis[]; status?: encountersApi.EncounterStatus }) {
  const [diagnoses, setDiagnoses] = useState(initial);
  return <EncounterFindingsCard encounter={{ ...baseEncounter, status, diagnoses }} onChange={(update) => setDiagnoses(update)} onRemove={() => undefined} />;
}

const group = async () => {
  if (!screen.queryByRole('dialog')) await userEvent.click(await screen.findByRole('button', { name: /^(Add|إضافة)$/ }));
  return screen.findByRole('region', { name: /^(Suggested from the chart|مقترح من المخطط)$/ });
};

/**
 * 021 US8 (FR-055, MVP v1.16 §9 rule 22, research R12): the Findings step offers the chart's coded suggestions — the rule,
 * the tooth, the code and name — and the clinician adds one (an ordinary finding with that code and tooth) or dismisses it
 * for the visit. Nothing is added by itself.
 */
describe('<EncounterFindingsCard> — suggested from the chart', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(catalogApi.mostUsed).mockReset().mockResolvedValue([]);
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
    vi.mocked(encountersApi.addDiagnosis).mockReset();
    vi.mocked(encountersApi.findingSuggestions).mockReset().mockResolvedValue([
      suggestion(),
      suggestion({ rule_key: 'pulpitis_irreversible', tooth_number: 14, catalog_item: { id: 'c402', code: 'K04.02', name: 'Irreversible pulpitis', name_ar: 'التهاب اللب غير العكوس', kind: 'diagnosis' } }),
    ]);
    vi.mocked(encountersApi.dismissFindingSuggestion).mockReset().mockResolvedValue({ id: 'x' } as never);
  });

  it('lists each suggestion with its rule, tooth, code and name, and adds nothing by itself', async () => {
    renderPage(<Harness />, { user: charting });
    const region = await group();
    expect(encountersApi.findingSuggestions).toHaveBeenCalledWith('e1');
    const rows = await within(region).findAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Dentine caries, pit and fissure');
    expect(rows[0]).toHaveTextContent('Tooth 3');
    expect(within(rows[0]).getByText('K02.52')).toBeInTheDocument();
    expect(rows[0]).toHaveTextContent('Dental caries on pit and fissure surface penetrating into dentin');
    expect(rows[1]).toHaveTextContent('Irreversible pulpitis');
    expect(encountersApi.addDiagnosis).not.toHaveBeenCalled();
  });

  it('adds one as a finding with its code and tooth — the first diagnosis as Primary — and takes it off the list', async () => {
    vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(finding({ id: 'd9' }));
    const user = userEvent.setup();
    renderPage(<Harness />, { user: charting });
    const region = await group();
    const [first] = await within(region).findAllByRole('listitem');
    await user.click(within(first).getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', { kind: 'diagnosis', catalog_item_id: 'c52', tooth_numbers: [3], type: 'primary' }));
    await waitFor(() => expect(within(region).getAllByRole('listitem')).toHaveLength(1));
    // The finding now shows among the visit's diagnoses.
    expect(await screen.findByRole('heading', { name: 'Diagnoses' })).toBeInTheDocument();
  });

  it('sends no role when the visit already has a primary diagnosis', async () => {
    vi.mocked(encountersApi.addDiagnosis).mockResolvedValue(finding({ id: 'd9', type: 'secondary', code: 'K04.02', tooth_numbers: [14] }));
    const user = userEvent.setup();
    renderPage(<Harness initial={[finding({ id: 'd0', code: 'K05.10', tooth_numbers: [] })]} />, { user: charting });
    const region = await group();
    const rows = await within(region).findAllByRole('listitem');
    await user.click(within(rows[1]).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', { kind: 'diagnosis', catalog_item_id: 'c402', tooth_numbers: [14] }));
  });

  it('adds a newly suggested tooth to the existing finding', async () => {
    const existing = finding({ tooth_numbers: [2], updated_at: '2026-11-27T09:00:00.000Z' });
    vi.mocked(encountersApi.updateDiagnosis).mockResolvedValueOnce({ ...existing, tooth_numbers: [2, 3] });
    renderPage(<Harness initial={[existing]} />, { user: charting });
    const [first] = await within(await group()).findAllByRole('listitem');
    await userEvent.click(within(first).getByRole('button', { name: 'Add' }));
    expect(encountersApi.updateDiagnosis).toHaveBeenCalledWith(existing.id, {
      tooth_numbers: [2, 3], expected_updated_at: existing.updated_at,
    });
    expect(encountersApi.addDiagnosis).not.toHaveBeenCalled();
    await waitFor(async () => expect(within(await group()).getAllByRole('listitem')).toHaveLength(1));
  });

  it('dismisses one for the visit and takes it off the list', async () => {
    const user = userEvent.setup();
    renderPage(<Harness />, { user: charting });
    const region = await group();
    const [first] = await within(region).findAllByRole('listitem');
    await user.click(within(first).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(encountersApi.dismissFindingSuggestion).toHaveBeenCalledWith('e1', { rule_key: 'caries_dentin_pit', tooth_number: 3 }));
    await waitFor(() => expect(within(region).getAllByRole('listitem')).toHaveLength(1));
    expect(encountersApi.addDiagnosis).not.toHaveBeenCalled();
  });

  it('keeps a suggestion whose add was refused and shows why', async () => {
    vi.mocked(encountersApi.addDiagnosis).mockRejectedValue(makeApiError(400, 'This catalogue entry is no longer active'));
    const user = userEvent.setup();
    renderPage(<Harness />, { user: charting });
    const region = await group();
    const [first] = await within(region).findAllByRole('listitem');
    await user.click(within(first).getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('This catalogue entry is no longer active')).toBeInTheDocument();
    expect(within(region).getAllByRole('listitem')).toHaveLength(2);
  });

  it('reads in Arabic with the Arabic name first', async () => {
    await switchLanguage('ar');
    vi.mocked(encountersApi.findingSuggestions).mockResolvedValue([
      suggestion({ catalog_item: { ...suggestion().catalog_item, name: 'تسوس الأسنان على سطح الحفر والشقوق، يخترق العاج' } }),
    ]);
    renderPage(<Harness />, { user: charting });
    const region = await group();
    const [first] = await within(region).findAllByRole('listitem');
    expect(first).toHaveTextContent('تسوس عاجي، الحفر والشقوق');
    expect(first).toHaveTextContent('السن 3');
    expect(first).toHaveTextContent('تسوس الأسنان على سطح الحفر والشقوق، يخترق العاج');
    expect(within(first).getByRole('button', { name: 'إضافة' })).toBeInTheDocument();
    expect(within(first).getByRole('button', { name: 'تجاهل' })).toBeInTheDocument();
  });

  it('is not offered on a completed visit, without the chart grant, or to a user who may not record diagnoses', async () => {
    const { unmount } = renderPage(<Harness status="completed" />, { user: charting });
    await screen.findByRole('heading', { name: 'Clinical findings' });
    expect(screen.queryByRole('region', { name: 'Suggested from the chart' })).toBeNull();
    unmount();

    // The fixture owner holds no dental_chart:read.
    const second = renderPage(<Harness />, { user: adminUser });
    await screen.findByRole('heading', { name: 'Clinical findings' });
    second.unmount();
    expect(encountersApi.findingSuggestions).not.toHaveBeenCalled();

    // An assistant records symptoms and signs only; every suggestion of the table is a diagnosis.
    renderPage(<Harness />, { user: assistantUser });
    await screen.findByRole('heading', { name: 'Clinical findings' });
    await waitFor(() => expect(encountersApi.findingSuggestions).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Suggested from the chart' })).toBeNull();
  });
});
