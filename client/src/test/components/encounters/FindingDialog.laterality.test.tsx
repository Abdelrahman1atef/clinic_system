import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import FindingDialog from '../../../components/encounters/FindingDialog';
import { FindingRow } from '../../../components/encounters/findings/FindingRow';
import { ToastProvider } from '../../../components/ui/Toast';
import * as encountersApi from '../../../api/encounters';
import { makeApiError } from '../../mocks/api';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/dental');
vi.mock('../../../api/encounters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/encounters')>();
  return { ...actual, addDiagnosis: vi.fn(), updateDiagnosis: vi.fn() };
});

const finding = (over: Partial<encountersApi.Diagnosis> = {}): encountersApi.Diagnosis => ({
  id: 'd1', encounter_id: 'e1', patient_id: 'p1', kind: 'diagnosis', name: 'Temporomandibular joint disorder', name_ar: null, code: null, type: 'secondary',
  certainty: 'confirmed', catalog_item_id: null, catalog_item: null, tooth_numbers: [], laterality: null, severity: null, description: null, notes: null, created_at: '',
  ...over,
});

const open = (props: Partial<Parameters<typeof FindingDialog>[0]> = {}) =>
  render(
    <MemoryRouter>
      <ToastProvider>
        <FindingDialog open encounterId="e1" patientId="p1" finding={null} kind="diagnosis" onClose={() => {}} onSaved={() => {}} {...props} />
      </ToastProvider>
    </MemoryRouter>,
  );

const sides = () => screen.getByRole('radiogroup', { name: 'Side' });

/** 021 US7 (FR-048, MVP v1.16 §9 Diagnosis `laterality`): a finding without teeth carries its side. */
describe('<FindingDialog> — side of a finding without teeth (021 US7)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(encountersApi.addDiagnosis).mockReset().mockImplementation(async (_e, input) => finding({ ...input, id: 'new' } as Partial<encountersApi.Diagnosis>));
    vi.mocked(encountersApi.updateDiagnosis).mockReset().mockImplementation(async (id, input) => finding({ id, ...input } as Partial<encountersApi.Diagnosis>));
  });

  it('offers left, right, both and not specified, and saves the chosen side', async () => {
    const u = userEvent.setup();
    const onSaved = vi.fn();
    open({ initialName: 'TMJ disorder', onSaved });
    const group = sides();
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Left', 'Right', 'Both sides', 'Not specified']);
    await u.click(within(group).getByRole('radio', { name: 'Left' }));
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('e1', expect.objectContaining({ name: 'TMJ disorder', tooth_numbers: [], laterality: 'left' }), expect.any(String)));
    expect(onSaved).toHaveBeenCalled();
  });

  it('turns the side off and clears it once teeth are chosen', async () => {
    const u = userEvent.setup();
    open({ initialName: 'Pericoronitis' });
    await u.click(within(sides()).getByRole('radio', { name: 'Right' }));
    await u.click(screen.getByRole('button', { name: '32', pressed: false }));
    for (const radio of within(sides()).getAllByRole('radio')) {
      expect(radio).toBeDisabled();
      expect(radio).toHaveAttribute('aria-checked', 'false');
    }
    expect(screen.getByText('A side is recorded only for a finding without teeth.')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalled());
    const sent = vi.mocked(encountersApi.addDiagnosis).mock.calls[0][1];
    expect(sent.tooth_numbers).toEqual([32]);
    expect(sent.laterality ?? null).toBeNull();
  });

  it('edits the side of an existing finding, and clears it by choosing it again', async () => {
    const u = userEvent.setup();
    open({ finding: finding({ laterality: 'right' }) });
    const right = within(sides()).getByRole('radio', { name: 'Right' });
    expect(right).toHaveAttribute('aria-checked', 'true');
    await u.click(right);
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(encountersApi.updateDiagnosis).toHaveBeenCalledWith('d1', expect.objectContaining({ laterality: null })));
  });

  it("shows the server's refusal under the side", async () => {
    const u = userEvent.setup();
    vi.mocked(encountersApi.addDiagnosis).mockRejectedValue(
      makeApiError(422, 'A side is recorded only for a finding without teeth', { laterality: 'A side is recorded only for a finding without teeth' }),
    );
    open({ initialName: 'Sialadenitis' });
    await u.click(within(sides()).getByRole('radio', { name: 'Both sides' }));
    await u.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findAllByText('A side is recorded only for a finding without teeth')).not.toHaveLength(0);
    expect(sides()).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('<FindingRow> — the side shown with the finding (021 US7)', () => {
  const row = (laterality: encountersApi.Diagnosis['laterality']) =>
    render(
      <MemoryRouter>
        <ul>
          <FindingRow
            finding={finding({ laterality })}
            editable={false}
            saving={false}
            canAddToChart={false}
            addingToChart={false}
            addedToChart={false}
            onRole={() => {}}
            onCertainty={() => {}}
            onPickTeeth={() => {}}
            onAddToChart={() => {}}
            onEdit={() => {}}
            onRemove={() => {}}
          />
        </ul>
      </MemoryRouter>,
    );

  it('names the side next to the finding, in English and Arabic', async () => {
    row('left');
    expect(screen.getByTestId('finding-side')).toHaveTextContent('Left side');
    await switchLanguage('ar');
    row('bilateral');
    expect(screen.getAllByTestId('finding-side')[1]).toHaveTextContent('الجانبان');
    await switchLanguage('en');
  });

  it('shows nothing when no side was recorded', () => {
    row(null);
    expect(screen.queryByTestId('finding-side')).toBeNull();
  });
});
