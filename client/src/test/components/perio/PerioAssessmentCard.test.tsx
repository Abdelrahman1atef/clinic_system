import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PerioAssessmentCard } from '../../../components/perio/PerioAssessmentCard';
import * as perioApi from '../../../api/perio';
import * as encountersApi from '../../../api/encounters';
import * as catalogApi from '../../../api/clinical-catalog';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/perio');
vi.mock('../../../api/encounters');
vi.mock('../../../api/clinical-catalog');

const suggested = (over: Partial<perioApi.PerioAssessmentSuggested> = {}): perioApi.PerioAssessmentSuggested => ({
  diagnosis: 'periodontitis', stage: 'stage_2', extent: 'localized', grade: 'grade_b', recall_interval_months: 6,
  reasons: [
    { field: 'stage', rule: 'Worst interdental attachment loss is 3-4mm (tooth 4).' },
    { field: 'grade', rule: 'Bone loss / age ratio is 0.4.' },
  ],
  missing: [],
  ...over,
});

const assessment = (over: Partial<perioApi.PerioAssessment> = {}): perioApi.PerioAssessment => ({
  status: 'suggested', suggested: suggested(), diagnosis: null, stage: null, extent: null, grade: null,
  override_reasons: null, smoking: null, diabetes: null, hba1c: null, hba1c_date: null, teeth_lost_perio: null,
  bone_loss_pct: null, recall_interval_months: null, next_recall_date: null, confirmed_at: null, confirmed_by: null,
  ...over,
});

/** 021 US11 (T108, FR-071-078): risk fields, reasons popovers, override reason, recall choice, Add to findings. */
describe('<PerioAssessmentCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(perioApi.getAssessment).mockReset().mockResolvedValue(assessment());
    vi.mocked(perioApi.updateAssessment).mockReset().mockResolvedValue(assessment());
    vi.mocked(encountersApi.list).mockReset().mockResolvedValue({ items: [], total: 0 } as never);
    vi.mocked(encountersApi.addDiagnosis).mockReset();
    vi.mocked(catalogApi.search).mockReset().mockResolvedValue([]);
  });

  const render = () => renderPage(<PerioAssessmentCard examId="exam1" patientId="p1" />);

  it('renders the risk-factor fields and saves a change', async () => {
    render();
    await screen.findByRole('heading', { name: 'Periodontal assessment' });
    await userEvent.click(screen.getByRole('radio', { name: '10 or more a day' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(perioApi.updateAssessment).toHaveBeenCalledWith('exam1', expect.objectContaining({ smoking: 'ten_or_more' })));
  });

  // Live walk 2026-10-20: with too few measurements nothing is suggested and the API names what is missing — the card
  // said "Suggested: This assessment has not been confirmed yet." under every field and showed the API's rule codes
  // ("P19.extent") in the *Why* popover.
  it('names what is missing when nothing is suggested, and explains a reason in words', async () => {
    vi.mocked(perioApi.getAssessment).mockResolvedValue(assessment({
      suggested: suggested({
        diagnosis: null, stage: null, extent: null, grade: null, missing: ['measured_teeth', 'gingival_margin'],
        reasons: [{ field: 'diagnosis', rule: 'P19.undetermined', values: { bop_pct: 5, max_pd: 6 } }],
      }),
    }));
    render();
    await screen.findByRole('heading', { name: 'Periodontal assessment' });
    expect(screen.getByText('Too few teeth were measured for a diagnosis.')).toBeInTheDocument();
    expect(screen.getByText(/Gingival margins were not recorded/)).toBeInTheDocument();
    expect(screen.getAllByText('Suggested: Nothing suggested').length).toBe(4);
    expect(screen.queryByText(/has not been confirmed yet/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Why this suggestion' }));
    expect(await screen.findByText(/deepest pocket 6 mm/)).toBeInTheDocument();
    expect(screen.queryByText('P19.undetermined')).toBeNull();
  });

  it('shows the suggested value and a reason in a popover', async () => {
    render();
    await screen.findByRole('heading', { name: 'Periodontal assessment' });
    expect(screen.getByText(/Suggested: Stage II/)).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: 'Why this suggestion' });
    await userEvent.click(buttons[0]);
    expect(await screen.findByText(/Worst interdental attachment loss/)).toBeInTheDocument();
  });

  it('requires an override reason when a confirmed value differs from the suggestion, then confirms with it', async () => {
    vi.mocked(perioApi.updateAssessment).mockResolvedValue(assessment({ status: 'confirmed', diagnosis: 'periodontitis', stage: 'stage_3', extent: 'localized', grade: 'grade_b', confirmed_at: '2026-10-02' }));
    render();
    await screen.findByRole('heading', { name: 'Periodontal assessment' });

    const stageSelect = screen.getByLabelText('Stage');
    await userEvent.selectOptions(stageSelect, 'Stage III');
    expect(await screen.findByLabelText('Reason for overriding the suggested value')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Confirm assessment' }));
    expect(perioApi.updateAssessment).not.toHaveBeenCalledWith('exam1', expect.objectContaining({ confirm: true }));

    await userEvent.type(screen.getByLabelText('Reason for overriding the suggested value'), 'Deeper pockets found on recheck');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm assessment' }));
    await waitFor(() =>
      expect(perioApi.updateAssessment).toHaveBeenCalledWith(
        'exam1',
        expect.objectContaining({ confirm: true, stage: 'stage_3', override_reasons: { stage: 'Deeper pockets found on recheck' } })
      )
    );
  });

  it('lets the clinician choose the recall interval', async () => {
    render();
    await screen.findByRole('heading', { name: 'Periodontal assessment' });
    await userEvent.click(screen.getByRole('radio', { name: '12 months' }));
    expect(screen.getByRole('radio', { name: '12 months' })).toBeChecked();
  });

  it('adds a confirmed diagnosis to the one open visit\'s findings', async () => {
    vi.mocked(perioApi.getAssessment).mockResolvedValue(
      assessment({ status: 'confirmed', diagnosis: 'periodontitis', stage: 'stage_2', extent: 'localized', grade: 'grade_b', confirmed_at: '2026-10-01' })
    );
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [{ id: 'enc1', encounter_number: 'ENC-1' }] } as never);
    vi.mocked(catalogApi.search).mockResolvedValue([{ id: 'cat1', code: 'K05.312' } as never]);
    render();
    await screen.findByRole('heading', { name: 'Periodontal assessment' });

    await userEvent.click(screen.getByRole('button', { name: 'Add to findings' }));
    await waitFor(() => expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('enc1', expect.objectContaining({ catalog_item_id: 'cat1' })));
    expect(await screen.findByText("Added to the visit's findings.")).toBeInTheDocument();
  });

  it('asks which visit when there is more than one open one', async () => {
    vi.mocked(perioApi.getAssessment).mockResolvedValue(
      assessment({ status: 'confirmed', diagnosis: 'periodontitis', stage: 'stage_2', extent: 'localized', grade: 'grade_b' })
    );
    vi.mocked(encountersApi.list).mockResolvedValue({ items: [{ id: 'enc1', encounter_number: 'ENC-1' }, { id: 'enc2', encounter_number: 'ENC-2' }] } as never);
    render();
    await screen.findByRole('heading', { name: 'Periodontal assessment' });
    await userEvent.click(screen.getByRole('button', { name: 'Add to findings' }));
    expect(await screen.findByLabelText('Pick the visit to add this finding to')).toBeInTheDocument();
  });

  // #427: the add reads the open visits and the catalogue before it writes, so there is time for a second press. Both presses used to write, and the
  // visit held the same diagnosis twice.
  describe('a second press while the add is in flight', () => {
    const confirmed = () => assessment({ status: 'confirmed', diagnosis: 'periodontitis', stage: 'stage_2', extent: 'localized', grade: 'grade_b' });
    /** Holds every catalogue search open until the test lets them answer. */
    const heldSearch = () => {
      const waiting: (() => void)[] = [];
      vi.mocked(catalogApi.search).mockImplementation(() => new Promise((resolve) => { waiting.push(() => resolve([{ id: 'cat1', code: 'K05.312' } as never])); }));
      return () => waiting.forEach((answer) => answer());
    };

    beforeEach(() => {
      vi.mocked(perioApi.getAssessment).mockResolvedValue(confirmed());
    });

    it('records the finding once, and gives the button back', async () => {
      vi.mocked(encountersApi.list).mockResolvedValue({ items: [{ id: 'enc1', encounter_number: 'ENC-1' }] } as never);
      const answer = heldSearch();
      render();
      const button = await screen.findByRole('button', { name: 'Add to findings' });

      await userEvent.dblClick(button);
      await waitFor(() => expect(catalogApi.search).toHaveBeenCalled());
      answer();

      await screen.findAllByText("Added to the visit's findings.");
      expect(encountersApi.addDiagnosis).toHaveBeenCalledTimes(1);
      expect(button).toBeEnabled();
    });

    it('records it once from the visit picker too', async () => {
      vi.mocked(encountersApi.list).mockResolvedValue({ items: [{ id: 'enc1', encounter_number: 'ENC-1' }, { id: 'enc2', encounter_number: 'ENC-2' }] } as never);
      const answer = heldSearch();
      render();
      await userEvent.click(await screen.findByRole('button', { name: 'Add to findings' }));
      await userEvent.selectOptions(await screen.findByLabelText('Pick the visit to add this finding to'), 'ENC-2');

      const [, fromPicker] = screen.getAllByRole('button', { name: 'Add to findings' });
      await userEvent.dblClick(fromPicker);
      await waitFor(() => expect(catalogApi.search).toHaveBeenCalled());
      answer();

      await screen.findAllByText("Added to the visit's findings.");
      expect(encountersApi.addDiagnosis).toHaveBeenCalledTimes(1);
      expect(encountersApi.addDiagnosis).toHaveBeenCalledWith('enc2', expect.anything());
    });
  });

  it('calls the stability-report hook when given one', async () => {
    const onStabilityReport = vi.fn();
    renderPage(<PerioAssessmentCard examId="exam1" patientId="p1" onStabilityReport={onStabilityReport} />);
    await screen.findByRole('heading', { name: 'Periodontal assessment' });
    await userEvent.click(screen.getByRole('button', { name: 'Stability report' }));
    expect(onStabilityReport).toHaveBeenCalledTimes(1);
  });
});
